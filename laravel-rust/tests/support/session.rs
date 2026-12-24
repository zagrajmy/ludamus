//! Signing as Django signs, for the tests that send requests as someone signed in.

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use hmac::{Hmac, KeyInit, Mac};
use sha2::{Digest, Sha256};

/// The stored password of the tests' accounts, which their session hash is made from.
pub(crate) const PASSWORD: &str = "pbkdf2_sha256$1$salt$hash";

/// Django's `salted_hmac` with SHA-256 under the app's secret key.
pub(crate) fn salted_hmac(secret: &str, salt: &str, value: &[u8]) -> Vec<u8> {
    let key = Sha256::digest(format!("{salt}{secret}").as_bytes());
    let mut mac = Hmac::<Sha256>::new_from_slice(&key).expect("HMAC takes a key of any length");
    mac.update(value);
    mac.finalize().into_bytes().to_vec()
}

fn hex(bytes: &[u8]) -> String {
    bytes
        .iter()
        .flat_map(|byte| [byte >> 4, byte & 0x0f])
        .filter_map(|nibble| char::from_digit(u32::from(nibble), 16))
        .collect()
}

/// What `django.contrib.sessions` stores for a signed-in user whose password is [`PASSWORD`].
pub(crate) fn session_data(secret: &str, user_id: i64) -> String {
    let auth_hash = hex(&salted_hmac(
        secret,
        "django.contrib.auth.models.AbstractBaseUser.get_session_auth_hash",
        PASSWORD.as_bytes(),
    ));
    let payload = format!(r#"{{"_auth_user_id":"{user_id}","_auth_user_hash":"{auth_hash}"}}"#);
    let value = format!("{}:1tUZ7a", URL_SAFE_NO_PAD.encode(payload));
    let signature = URL_SAFE_NO_PAD.encode(salted_hmac(
        secret,
        "django.contrib.sessions.SessionStoresigner",
        value.as_bytes(),
    ));
    format!("{value}:{signature}")
}
