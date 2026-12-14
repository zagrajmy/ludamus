//! Django's `FernetEncryptor` and `FernetDecryptor` (`links/encryption.py`) over
//! `CREDENTIALS_ENCRYPTION_KEY`: a connection's secret is stored as a Fernet token, so a row
//! either server wrote, the other reads.
//!
//! A Fernet token is `0x80`, the 64-bit big-endian time it was made, a 16-byte IV, the
//! AES-128-CBC ciphertext (PKCS#7) and an HMAC-SHA256 over all of that, the whole URL-safe
//! base64. The key's first half signs, its second half encrypts. Django never reads the time
//! (no TTL), so neither does this.

use aes::cipher::{BlockModeDecrypt, BlockModeEncrypt, KeyIvInit, block_padding::Pkcs7};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE;
use hmac::{Hmac, KeyInit, Mac};
use laravel::config::Section;
use ring::rand::{SecureRandom, SystemRandom};
use sha2::Sha256;

const VERSION: u8 = 0x80;
const HALF: usize = 16;
const HEADER: usize = 1 + 8 + HALF;
const MAC: usize = 32;

/// Django's `CREDENTIALS_ENCRYPTION_KEY`: URL-safe base64 of 32 bytes, kept apart from
/// `SECRET_KEY` so it can rotate on its own.
#[derive(Clone, Section)]
pub(crate) struct Credentials {
    #[env("CREDENTIALS_ENCRYPTION_KEY")]
    pub(crate) key: String,
}

/// Why a secret could not be sealed or opened. Django's `DecryptionError` covers a rotated key
/// and a truncated column alike; the caller decides whether that is fatal.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum CipherError {
    /// `CREDENTIALS_ENCRYPTION_KEY` is unset or not 32 bytes of URL-safe base64.
    Key,
    /// The token is not one this key made.
    Token,
    /// No randomness for the IV.
    Random,
}

impl std::fmt::Display for CipherError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::Key => "CREDENTIALS_ENCRYPTION_KEY is not a Fernet key",
            Self::Token => "the secret does not decrypt under CREDENTIALS_ENCRYPTION_KEY",
            Self::Random => "no randomness for the secret's IV",
        })
    }
}

struct Key {
    signing: [u8; HALF],
    encryption: [u8; HALF],
}

fn key(raw: &str) -> Result<Key, CipherError> {
    let bytes = URL_SAFE.decode(raw.trim()).map_err(|_bad_key| CipherError::Key)?;
    let (signing, encryption) = bytes.split_at_checked(HALF).ok_or(CipherError::Key)?;
    Ok(Key {
        signing: signing.try_into().map_err(|_bad_key| CipherError::Key)?,
        encryption: encryption.try_into().map_err(|_bad_key| CipherError::Key)?,
    })
}

fn configured() -> Result<Key, CipherError> {
    key(&laravel::config().section::<Credentials>().key)
}

fn signed(key: &Key, body: &[u8]) -> Result<Vec<u8>, CipherError> {
    let mut mac = Hmac::<Sha256>::new_from_slice(&key.signing).map_err(|_bad_key| CipherError::Key)?;
    mac.update(body);
    Ok(mac.finalize().into_bytes().to_vec())
}

fn seal_with(key: &Key, plaintext: &[u8], made_at: i64, iv: [u8; HALF]) -> Result<Vec<u8>, CipherError> {
    let ciphertext =
        cbc::Encryptor::<aes::Aes128>::new(&key.encryption.into(), &iv.into()).encrypt_padded_vec::<Pkcs7>(plaintext);
    let mut body = Vec::with_capacity(HEADER.saturating_add(ciphertext.len()).saturating_add(MAC));
    body.push(VERSION);
    body.extend_from_slice(&u64::try_from(made_at).unwrap_or_default().to_be_bytes());
    body.extend_from_slice(&iv);
    body.extend_from_slice(&ciphertext);
    let mac = signed(key, &body)?;
    body.extend_from_slice(&mac);
    Ok(URL_SAFE.encode(body).into_bytes())
}

fn open_with(key: &Key, token: &[u8]) -> Result<Vec<u8>, CipherError> {
    let raw = URL_SAFE
        .decode(token.trim_ascii())
        .map_err(|_bad_token| CipherError::Token)?;
    let (body, mac) = raw
        .split_at_checked(raw.len().saturating_sub(MAC))
        .ok_or(CipherError::Token)?;
    if body.len() < HEADER || body.first() != Some(&VERSION) {
        return Err(CipherError::Token);
    }
    let mut check = Hmac::<Sha256>::new_from_slice(&key.signing).map_err(|_bad_key| CipherError::Key)?;
    check.update(body);
    check.verify_slice(mac).map_err(|_bad_token| CipherError::Token)?;
    let (header, ciphertext) = body.split_at_checked(HEADER).ok_or(CipherError::Token)?;
    let iv: [u8; HALF] = header
        .get(9..)
        .and_then(|iv| iv.try_into().ok())
        .ok_or(CipherError::Token)?;
    cbc::Decryptor::<aes::Aes128>::new(&key.encryption.into(), &iv.into())
        .decrypt_padded_vec::<Pkcs7>(ciphertext)
        .map_err(|_bad_token| CipherError::Token)
}

/// Django's `FernetEncryptor.encrypt`: the token to store in `connection.secret`.
///
/// # Errors
///
/// Returns why the key or the IV was not to be had.
pub(crate) fn seal(plaintext: &[u8]) -> Result<Vec<u8>, CipherError> {
    let key = configured()?;
    let mut iv = [0; HALF];
    SystemRandom::new()
        .fill(&mut iv)
        .map_err(|_no_randomness| CipherError::Random)?;
    seal_with(&key, plaintext, laravel::now().timestamp().as_second(), iv)
}

/// Django's `FernetDecryptor.decrypt`: the plaintext of a stored token.
///
/// # Errors
///
/// Returns [`CipherError::Token`] for a token this key did not make.
pub(crate) fn open(token: &[u8]) -> Result<Vec<u8>, CipherError> {
    open_with(&configured()?, token)
}

#[cfg(test)]
mod tests {
    use super::*;

    // .env.test's key, under which Django's `FernetEncryptor` made `DJANGO_TOKEN`.
    const KEY: &str = "gWc408f8j3ZQUm5Ly4EXQC2EwFRf50AhePkmZKL5N9E=";
    const DJANGO_TOKEN: &str = "gAAAAABrH1bQYYU1GmNKmfEXfZjfFtNjndeDvpElqz5bY5mX5wNhemJly_RKEdAYvlOEz9Pa_gga-Wuq2iIn17Vav18pkwVrRIRiT1TZ_bMZPPC-1dbHpQ0xkiNdrm4FeaIo6yqM4W6ZMjUBVfDMTvjtjiB-Rs5P0mPr1mySCEnrAZP8AlOrMSs=";

    #[test]
    fn a_token_django_made_opens() {
        let key = key(KEY).unwrap_or_else(|error| panic!("{error}"));
        assert_eq!(
            open_with(&key, DJANGO_TOKEN.as_bytes()),
            Ok(br#"{"type": "service_account", "client_email": "django@example.iam"}"#.to_vec())
        );
    }

    #[test]
    fn a_sealed_secret_is_a_fernet_token_that_opens_again() {
        let key = key(KEY).unwrap_or_else(|error| panic!("{error}"));
        let token = seal_with(&key, b"rust secret", 1_700_000_000, [7; HALF]).unwrap_or_default();
        // Django's `Fernet._encrypt_from_parts(b"rust secret", 1700000000, bytes([7] * 16))`.
        assert_eq!(
            String::from_utf8_lossy(&token),
            "gAAAAABlU_EABwcHBwcHBwcHBwcHBwcHByM9zq3ECooaP8zPv2mtgjiO3XrNT9jNXoJBt77ahwTt7zrCACvXzB6crL2XeIODzQ==",
            "byte for byte the token Django makes from the same time and IV"
        );
        assert_eq!(open_with(&key, &token), Ok(b"rust secret".to_vec()));
    }

    #[test]
    fn a_tampered_token_or_another_key_does_not_open() {
        let ours = key(KEY).unwrap_or_else(|error| panic!("{error}"));
        let mut token = seal_with(&ours, b"rust secret", 1_700_000_000, [7; HALF]).unwrap_or_default();
        if let Some(byte) = token.get_mut(40) {
            *byte = if *byte == b'A' { b'B' } else { b'A' };
        }
        assert_eq!(open_with(&ours, &token), Err(CipherError::Token));
        let other = key("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=").unwrap_or_else(|error| panic!("{error}"));
        assert_eq!(open_with(&other, DJANGO_TOKEN.as_bytes()), Err(CipherError::Token));
        assert!(matches!(key("short"), Err(CipherError::Key)));
    }
}
