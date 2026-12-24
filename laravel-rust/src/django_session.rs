//! Reads the signed-in user from Django's `sessionid` cookie.
//!
//! The cookie names a row in `django_session` whose `session_data` Django signed
//! with `django.core.signing` (salted HMAC-SHA256 over `SECRET_KEY`) and, when it
//! saved space, zlib-compressed. The `_auth_user_hash` in the payload must match
//! the user's current password hash, the way `django.contrib.auth.get_user` checks it.

use crate::stamp::Stamp;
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

pub(crate) fn salted_hmac(key_salt: &str, value: &[u8], secret: &str) -> Option<Vec<u8>> {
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
    let json = decode_json(session_data, secret)?;
    serde_json::from_slice(&json).map_err(|error| reject(Rejection::Undecodable, &error))
}

fn decode_json(session_data: &str, secret: &str) -> Result<Vec<u8>, Rejection> {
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
    if compressed {
        let mut inflated = Vec::new();
        flate2::read::ZlibDecoder::new(raw.as_slice())
            .read_to_end(&mut inflated)
            .map_err(|error| reject(Rejection::Undecodable, &error))?;
        Ok(inflated)
    } else {
        Ok(raw)
    }
}

#[derive(db::FromRow)]
struct SessionRow {
    session_data: String,
}

#[derive(db::FromRow)]
struct UserRow {
    id: i64,
    password: String,
    age_band: String,
    privacy_revision: String,
}

/// The active user a session cookie belongs to, with what the browser's privacy cookie is
/// decided by.
pub(crate) struct Member {
    pub(crate) id: i64,
    pub(crate) age_band: String,
    pub(crate) privacy_revision: String,
}

/// The id of the active user the session cookie belongs to, if it is valid and unexpired.
pub(crate) async fn user_id(session_key: &str, secret: &str, now: &Stamp) -> laravel::Result<Option<i64>> {
    Ok(member(session_key, secret, now).await?.map(|member| member.id))
}

/// The active user the session cookie belongs to, if it is valid and unexpired.
pub(crate) async fn member(session_key: &str, secret: &str, now: &Stamp) -> laravel::Result<Option<Member>> {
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

    let user: Option<UserRow> = db::query!(
        "SELECT id, password, age_band, CAST(privacy_revision AS TEXT) AS privacy_revision
           FROM \"user\" WHERE id = {user_id} AND is_active = TRUE"
    )
    .select_one_as()
    .await?;

    Ok(user.and_then(|user| {
        let expected = auth_hash(&user.password, secret);
        (!expected.is_empty() && payload.user_hash.as_deref() == Some(expected.as_str())).then_some(Member {
            id: user.id,
            age_band: user.age_band,
            privacy_revision: user.privacy_revision,
        })
    }))
}

/// The `sessionid` cookie as Django's `parse_cookie` reads it: when the browser sends two (a
/// host-only one and one for `SESSION_COOKIE_DOMAIN`), the last one wins.
#[must_use]
pub(crate) fn session_key(request: &laravel::http::Request) -> Option<String> {
    cookie_value(request, "sessionid")
}

/// A cookie as Django's `parse_cookie` reads it: the last one of the name wins, and an empty
/// one is none.
#[must_use]
pub(crate) fn cookie_value(request: &laravel::http::Request, cookie: &str) -> Option<String> {
    request
        .headers()
        .get_all("cookie")
        .iter()
        .filter_map(|header| header.to_str().ok())
        .flat_map(|header| header.split(';'))
        .filter_map(|pair| pair.trim().split_once('='))
        .filter(|(name, _)| *name == cookie)
        .map(|(_, value)| value.trim_matches('"').to_owned())
        .fold(None, |_, value| Some(value))
        .filter(|value| !value.is_empty())
}

/// A session's whole payload, as Django's `SessionStore` keeps it.
pub(crate) type SessionData = serde_json::Map<String, serde_json::Value>;

/// Django's `SESSION_COOKIE_AGE`: 30 days in production, Django's two-week default elsewhere.
#[must_use]
pub(crate) fn cookie_age() -> i64 {
    if crate::deployment::is_production() {
        3600 * 24 * 30
    } else {
        1_209_600
    }
}

/// The payload of a valid, unexpired session, signed in or not.
pub(crate) async fn load(session_key: &str, secret: &str, now: &Stamp) -> laravel::Result<Option<SessionData>> {
    let session: Option<SessionRow> =
        db::query!("SELECT session_data FROM django_session WHERE session_key = {session_key} AND expire_date > {now}")
            .select_one_as()
            .await?;
    let Some(session) = session else {
        return Ok(None);
    };
    let Ok(json) = decode_json(&session.session_data, secret) else {
        tracing::warn!("django session rejected");
        return Ok(None);
    };
    Ok(serde_json::from_slice(&json).ok())
}

/// Django's `signing.dumps(data, salt=key_salt, compress=False)` of a session payload.
fn encode(data: &SessionData, secret: &str, now: i64) -> String {
    let json = serde_json::Value::Object(data.clone()).to_string();
    dumps(&json, SESSION_SALT, secret, now)
}

fn instant(second: i64) -> laravel::time::Timestamp {
    laravel::time::Timestamp::from_second(second).unwrap_or(laravel::time::Timestamp::MAX)
}

/// A moment as Django stores a `DateTimeField`.
fn stamp(second: i64) -> Stamp {
    Stamp::at(instant(second))
}

fn expiry(now: i64) -> Stamp {
    stamp(now.saturating_add(cookie_age()))
}

/// Django's `SessionStore.save()`: the row under `session_key` holds `data` and expires a
/// cookie age from now.
pub(crate) async fn save(session_key: &str, data: &SessionData, secret: &str, now: i64) -> laravel::Result<()> {
    let session_data = encode(data, secret, now);
    let expire_date = expiry(now);
    let updated = db::query!(
        "UPDATE django_session SET session_data = {session_data}, expire_date = {expire_date}
         WHERE session_key = {session_key}"
    )
    .update()
    .await?;
    if updated == 0 {
        db::query!(
            "INSERT INTO django_session (session_key, session_data, expire_date)
             VALUES ({session_key}, {session_data}, {expire_date})"
        )
        .insert()
        .await?;
    }
    Ok(())
}

/// Django's `get_new_session_key`: 32 characters of lowercase letters and digits.
#[must_use]
pub(crate) fn new_session_key() -> String {
    laravel::str::random(32).to_lowercase()
}

/// Django's `auth.login` onto a session holding `data` under `previous`: a session of another
/// user is flushed, any other keeps its data under a new key (`cycle_key`), and the old row
/// goes. Stamps `last_login` as Django's `user_logged_in` receiver does. Returns the new key.
pub(crate) async fn login(
    previous: Option<&str>,
    mut data: SessionData,
    user: &LoginUser<'_>,
    secret: &str,
    now: i64,
) -> laravel::Result<String> {
    let user_id = user.id;
    let same_user = data
        .get("_auth_user_id")
        .and_then(serde_json::Value::as_str)
        .is_none_or(|id| id == user_id.to_string());
    if !same_user {
        data.clear();
    }
    if let Some(key) = previous {
        flush(key).await?;
    }
    data.insert("_auth_user_id".to_owned(), user_id.to_string().into());
    data.insert("_auth_user_backend".to_owned(), BACKEND.into());
    data.insert("_auth_user_hash".to_owned(), auth_hash(user.password, secret).into());
    let key = new_session_key();
    save(&key, &data, secret, now).await?;
    let last_login = stamp(now);
    db::query!("UPDATE \"user\" SET last_login = {last_login} WHERE id = {user_id}")
        .update()
        .await?;
    Ok(key)
}

/// Who `login` signs in: the row's id and its password hash, which the session hash binds.
#[derive(Debug)]
pub(crate) struct LoginUser<'a> {
    pub(crate) id: i64,
    pub(crate) password: &'a str,
}

/// Django's `auth.logout`: the session row goes; the caller clears the cookie.
pub(crate) async fn flush(session_key: &str) -> laravel::Result<()> {
    db::query!("DELETE FROM django_session WHERE session_key = {session_key}")
        .delete()
        .await?;
    Ok(())
}

#[derive(db::FromRow)]
struct StoredSession {
    session_key: String,
    session_data: String,
}

/// Ends every session signed in as one of `user_ids`, and answers how many ended. A session
/// names its user only inside its signed data, so each one is read.
pub(crate) async fn flush_users(user_ids: &std::collections::BTreeSet<i64>) -> laravel::Result<u64> {
    let secret = laravel::config().section::<Django>().secret_key.clone();
    let stored = db::query!("SELECT session_key, session_data FROM django_session")
        .select_as::<StoredSession>()
        .await?;
    let mut ended: u64 = 0;
    for session in stored {
        let signed_in = decode(&session.session_data, &secret)
            .ok()
            .and_then(|payload| payload.user_id)
            .and_then(|id| id.parse::<i64>().ok());
        if signed_in.is_some_and(|id| user_ids.contains(&id)) {
            flush(&session.session_key).await?;
            ended = ended.saturating_add(1);
        }
    }
    Ok(ended)
}

const BACKEND: &str = "django.contrib.auth.backends.ModelBackend";

/// `AbstractBaseUser.get_session_auth_hash()` for a password hash.
#[must_use]
pub(crate) fn auth_hash(password: &str, secret: &str) -> String {
    salted_hmac(AUTH_HASH_SALT, password.as_bytes(), secret).map_or_default(|mac| hex(&mac))
}

/// Django's session cookie for `session_key`: `SESSION_COOKIE_DOMAIN`, and Secure in production.
#[must_use]
pub(crate) fn cookie(session_key: &str, now: i64) -> String {
    crate::django_cookie::header(
        "sessionid",
        session_key,
        &crate::django_cookie::Attributes {
            domain: crate::django_cookie::session_domain(),
            max_age: Some(cookie_age()),
            now,
            http_only: true,
            secure: crate::django_cookie::secure(),
        },
    )
}

/// The cookie Django's `delete_cookie` sends for the session: no `Secure`, since Django adds it
/// there only for `__Secure-` and `__Host-` names and `SameSite=None`.
#[must_use]
pub(crate) fn cleared_cookie() -> String {
    crate::django_cookie::header(
        "sessionid",
        "",
        &crate::django_cookie::Attributes {
            domain: crate::django_cookie::session_domain(),
            max_age: Some(0),
            ..crate::django_cookie::Attributes::default()
        },
    )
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
