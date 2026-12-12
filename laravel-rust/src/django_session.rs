//! Reads the signed-in user from Django's `sessionid` cookie.
//!
//! The cookie names a row in `django_session` whose `session_data` Django signed
//! with `django.core.signing` (salted HMAC-SHA256 over `SECRET_KEY`) and, when it
//! saved space, zlib-compressed. The `_auth_user_hash` in the payload must match
//! the user's current password hash, the way `django.contrib.auth.get_user` checks it.

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use hmac::{Hmac, KeyInit, Mac};
use laravel::config::Section;
use laravel::db;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::io::Read;

/// The Django settings this app shares with the Django deployment it reads from.
#[derive(Clone, Section)]
pub(crate) struct Django {
    #[env("DJANGO_SECRET_KEY", required)]
    pub(crate) secret_key: String,
}

const SESSION_SALT: &str = "django.contrib.sessions.SessionStore";
const AUTH_HASH_SALT: &str = "django.contrib.auth.models.AbstractBaseUser.get_session_auth_hash";

/// HMAC takes a key of any length, so `new_from_slice` never refuses the digest; a refusal
/// still reads as a signature that cannot match.
fn keyed(key: &[u8]) -> Option<Hmac<Sha256>> {
    Hmac::<Sha256>::new_from_slice(key).ok()
}

fn salted_hmac(key_salt: &str, value: &[u8], secret: &str) -> Option<Vec<u8>> {
    let key = Sha256::digest(format!("{key_salt}{secret}").as_bytes());
    let mut mac = keyed(&key)?;
    mac.update(value);
    Some(mac.finalize().into_bytes().to_vec())
}

fn reject(rejection: Rejection, error: &dyn std::fmt::Display) -> Rejection {
    tracing::debug!(%error, ?rejection, "Django session cookie rejected");
    rejection
}

#[derive(Debug, Deserialize)]
struct Payload {
    #[serde(rename = "_auth_user_id")]
    user_id: Option<String>,
    #[serde(rename = "_auth_user_hash")]
    user_hash: Option<String>,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Rejection {
    NoSignature,
    BadSignature,
    NoTimestamp,
    Undecodable,
}

fn decode(session_data: &str, secret: &str) -> Result<Payload, Rejection> {
    let (signed, provided) = session_data.rsplit_once(':').ok_or(Rejection::NoSignature)?;
    let key = Sha256::digest(format!("{SESSION_SALT}signer{secret}").as_bytes());
    let mut mac = keyed(&key).ok_or(Rejection::BadSignature)?;
    mac.update(signed.as_bytes());
    let provided = URL_SAFE_NO_PAD
        .decode(provided)
        .map_err(|error| reject(Rejection::BadSignature, &error))?;
    mac.verify_slice(&provided)
        .map_err(|error| reject(Rejection::BadSignature, &error))?;

    let (encoded, _timestamp) = signed.rsplit_once(':').ok_or(Rejection::NoTimestamp)?;
    let (compressed, encoded) = encoded.strip_prefix('.').map_or((false, encoded), |rest| (true, rest));
    let raw = URL_SAFE_NO_PAD
        .decode(encoded)
        .map_err(|error| reject(Rejection::Undecodable, &error))?;
    let json = if compressed {
        let mut inflated = Vec::new();
        flate2::read::ZlibDecoder::new(raw.as_slice())
            .read_to_end(&mut inflated)
            .map_err(|error| reject(Rejection::Undecodable, &error))?;
        inflated
    } else {
        raw
    };

    serde_json::from_slice(&json).map_err(|error| reject(Rejection::Undecodable, &error))
}

#[derive(db::FromRow)]
struct SessionRow {
    session_data: String,
}

#[derive(db::FromRow)]
struct UserRow {
    id: i64,
    password: String,
}

/// The id of the active user the session cookie belongs to, if it is valid and unexpired.
pub(crate) async fn user_id(session_key: &str, secret: &str, now: &str) -> laravel::Result<Option<i64>> {
    let session: Option<SessionRow> =
        db::query!("SELECT session_data FROM django_session WHERE session_key = {session_key} AND expire_date > {now}")
            .select_one_as()
            .await?;

    let Some(session) = session else {
        return Ok(None);
    };

    let payload = match decode(&session.session_data, secret) {
        Ok(payload) => payload,
        Err(rejection) => {
            tracing::warn!(?rejection, "django session rejected");
            return Ok(None);
        }
    };

    let Some(user_id) = payload.user_id.and_then(|id| id.parse::<i64>().ok()) else {
        return Ok(None);
    };

    let user: Option<UserRow> = db::query!("SELECT id, password FROM user WHERE id = {user_id} AND is_active = 1")
        .select_one_as()
        .await?;

    Ok(user.and_then(|user| {
        let expected = salted_hmac(AUTH_HASH_SALT, user.password.as_bytes(), secret).map(|mac| hex(&mac));
        (expected.is_some() && payload.user_hash == expected).then_some(user.id)
    }))
}

const BASE62: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/// Django's `baseconv.base62` as `TimestampSigner` writes a timestamp.
fn base62(mut number: u64) -> String {
    let mut digits = Vec::new();
    loop {
        let index = usize::try_from(number % 62).unwrap_or_default();
        digits.push(BASE62.get(index).copied().unwrap_or(b'0'));
        number /= 62;
        if number == 0 {
            break;
        }
    }
    digits.reverse();
    String::from_utf8_lossy(&digits).into_owned()
}

/// Django's `signing.dumps` of an object already serialised as compact JSON, uncompressed:
/// `TimestampSigner(salt=salt)` over its URL-safe base64, so Django's `signing.loads` reads it.
#[must_use]
pub(crate) fn dumps(json: &str, salt: &str, secret: &str, timestamp: i64) -> String {
    let value = format!(
        "{}:{}",
        URL_SAFE_NO_PAD.encode(json),
        base62(u64::try_from(timestamp).unwrap_or_default())
    );
    let signature = salted_hmac(&format!("{salt}signer"), value.as_bytes(), secret).unwrap_or_default();
    format!("{value}:{}", URL_SAFE_NO_PAD.encode(signature))
}

fn unbase62(text: &str) -> Option<i64> {
    text.bytes().try_fold(0_i64, |number, digit| {
        let value = BASE62.iter().position(|known| *known == digit)?;
        number.checked_mul(62)?.checked_add(i64::try_from(value).ok()?)
    })
}

/// Django's `signing.loads(token, salt=salt, max_age=max_age)` of an uncompressed payload:
/// its JSON, or `None` for a bad signature, a lapsed one or a mangled token.
#[must_use]
pub(crate) fn loads(token: &str, salt: &str, secret: &str, now: i64, max_age: i64) -> Option<serde_json::Value> {
    let (value, provided) = token.rsplit_once(':')?;
    let key = Sha256::digest(format!("{salt}signer{secret}").as_bytes());
    let mut mac = keyed(&key)?;
    mac.update(value.as_bytes());
    mac.verify_slice(&URL_SAFE_NO_PAD.decode(provided).ok()?).ok()?;
    let (encoded, stamp) = value.rsplit_once(':')?;
    if now.saturating_sub(unbase62(stamp)?) > max_age || encoded.starts_with('.') {
        return None;
    }
    serde_json::from_slice(&URL_SAFE_NO_PAD.decode(encoded).ok()?).ok()
}

#[must_use]
pub(crate) fn hex(bytes: &[u8]) -> String {
    bytes
        .iter()
        .flat_map(|byte| [byte >> 4, byte & 0x0f])
        .filter_map(|nibble| char::from_digit(u32::from(nibble), 16))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sign(payload: &str, secret: &str) -> String {
        let value = format!("{}:1tUZ7a", URL_SAFE_NO_PAD.encode(payload));
        let signature =
            URL_SAFE_NO_PAD.encode(salted_hmac(&format!("{SESSION_SALT}signer"), value.as_bytes(), secret).unwrap());
        format!("{value}:{signature}")
    }

    #[test]
    fn a_signed_payload_decodes() {
        let data = sign(r#"{"_auth_user_id":"7","_auth_user_hash":"abc"}"#, "secret");
        let payload = decode(&data, "secret").expect("valid signature");
        assert_eq!(payload.user_id.as_deref(), Some("7"));
    }

    #[test]
    fn a_dumped_token_has_djangos_shape() {
        // NOTE: what Django's `signing.dumps({"a": 1}, key="secret", salt="s")` at 1_700_000_000.
        let token = dumps(r#"{"a":1}"#, "s", "secret", 1_700_000_000);
        assert_eq!(token, "eyJhIjoxfQ:1r31eq:5gyOXioKxRap6XDhO5Ih4R-uCTvkRfGXgWZVe6hSvBg");
        assert_eq!(base62(0), "0");
        assert_eq!(base62(61), "z");
        assert_eq!(base62(62), "10");
    }

    #[test]
    fn a_dumped_token_loads_until_it_lapses() {
        let token = dumps(r#"{"a":1}"#, "s", "secret", 1_700_000_000);
        assert_eq!(
            loads(&token, "s", "secret", 1_700_000_100, 3600),
            Some(serde_json::json!({"a": 1}))
        );
        assert_eq!(loads(&token, "s", "secret", 1_700_003_601, 3600), None);
        assert_eq!(loads(&token, "other", "secret", 1_700_000_100, 3600), None);
    }

    #[test]
    fn another_secret_is_rejected() {
        let data = sign(r#"{"_auth_user_id":"7"}"#, "secret");
        assert_eq!(decode(&data, "other").err(), Some(Rejection::BadSignature));
    }
}
