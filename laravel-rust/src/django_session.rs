//! Reads the signed-in user from Django's `sessionid` cookie.
//!
//! The cookie names a row in `django_session` whose `session_data` Django signed
//! with `django.core.signing` (salted HMAC-SHA256 over SECRET_KEY) and, when it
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
pub struct Django {
    #[env("DJANGO_SECRET_KEY", required)]
    pub secret_key: String,
}

const SESSION_SALT: &str = "django.contrib.sessions.SessionStore";
const AUTH_HASH_SALT: &str = "django.contrib.auth.models.AbstractBaseUser.get_session_auth_hash";

fn salted_hmac(key_salt: &str, value: &[u8], secret: &str) -> Vec<u8> {
    let key = Sha256::digest(format!("{key_salt}{secret}").as_bytes());
    let mut mac = Hmac::<Sha256>::new_from_slice(&key).expect("HMAC takes a key of any length");
    mac.update(value);
    mac.finalize().into_bytes().to_vec()
}

#[derive(Debug, Deserialize)]
struct Payload {
    #[serde(rename = "_auth_user_id")]
    user_id: Option<String>,
    #[serde(rename = "_auth_user_hash")]
    user_hash: Option<String>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Rejection {
    NoSignature,
    BadSignature,
    NoTimestamp,
    Undecodable,
}

fn decode(session_data: &str, secret: &str) -> Result<Payload, Rejection> {
    let (signed, provided) = session_data.rsplit_once(':').ok_or(Rejection::NoSignature)?;
    let key = Sha256::digest(format!("{SESSION_SALT}signer{secret}").as_bytes());
    let mut mac = Hmac::<Sha256>::new_from_slice(&key).expect("HMAC takes a key of any length");
    mac.update(signed.as_bytes());
    let provided = URL_SAFE_NO_PAD
        .decode(provided)
        .map_err(|_| Rejection::BadSignature)?;
    mac.verify_slice(&provided).map_err(|_| Rejection::BadSignature)?;

    let (encoded, _timestamp) = signed.rsplit_once(':').ok_or(Rejection::NoTimestamp)?;
    let (compressed, encoded) = match encoded.strip_prefix('.') {
        Some(rest) => (true, rest),
        None => (false, encoded),
    };
    let raw = URL_SAFE_NO_PAD.decode(encoded).map_err(|_| Rejection::Undecodable)?;
    let json = if compressed {
        let mut inflated = Vec::new();
        flate2::read::ZlibDecoder::new(raw.as_slice())
            .read_to_end(&mut inflated)
            .map_err(|_| Rejection::Undecodable)?;
        inflated
    } else {
        raw
    };

    serde_json::from_slice(&json).map_err(|_| Rejection::Undecodable)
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
pub async fn user_id(session_key: &str, secret: &str, now: &str) -> laravel::Result<Option<i64>> {
    let session: Option<SessionRow> = db::query!(
        "SELECT session_data FROM django_session WHERE session_key = {session_key} AND expire_date > {now}"
    )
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

    let user: Option<UserRow> =
        db::query!("SELECT id, password FROM user WHERE id = {user_id} AND is_active = 1")
            .select_one_as()
            .await?;

    Ok(user.and_then(|user| {
        let expected = hex(&salted_hmac(AUTH_HASH_SALT, user.password.as_bytes(), secret));
        (payload.user_hash.as_deref() == Some(expected.as_str())).then_some(user.id)
    }))
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sign(payload: &str, secret: &str) -> String {
        let value = format!("{}:1tUZ7a", URL_SAFE_NO_PAD.encode(payload));
        let signature = URL_SAFE_NO_PAD.encode(salted_hmac(&format!("{SESSION_SALT}signer"), value.as_bytes(), secret));
        format!("{value}:{signature}")
    }

    #[test]
    fn a_signed_payload_decodes() {
        let data = sign(r#"{"_auth_user_id":"7","_auth_user_hash":"abc"}"#, "secret");
        let payload = decode(&data, "secret").expect("valid signature");
        assert_eq!(payload.user_id.as_deref(), Some("7"));
    }

    #[test]
    fn another_secret_is_rejected() {
        let data = sign(r#"{"_auth_user_id":"7"}"#, "secret");
        assert_eq!(decode(&data, "other").err(), Some(Rejection::BadSignature));
    }
}
