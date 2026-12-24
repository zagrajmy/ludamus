//! Signed JSON web tokens.

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use ring::rand::SystemRandom;
use ring::signature::{RSA_PKCS1_SHA256, RsaKeyPair};
use serde::Serialize;

/// `claims` under `header`, whose exact bytes the reader may compare, signed with RS256.
pub(crate) fn sign(key: &RsaKeyPair, header: &[u8], claims: &impl Serialize) -> laravel::Result<String> {
    let header = URL_SAFE_NO_PAD.encode(header);
    let payload =
        URL_SAFE_NO_PAD.encode(serde_json::to_vec(claims).map_err(|error| laravel::Error::msg(error.to_string()))?);
    let unsigned = format!("{header}.{payload}");
    let mut signature = vec![0; key.public().modulus_len()];
    key.sign(
        &RSA_PKCS1_SHA256,
        &SystemRandom::new(),
        unsigned.as_bytes(),
        &mut signature,
    )
    .map_err(|error| laravel::Error::msg(format!("RSA signing failed: {error}")))?;
    Ok(format!("{unsigned}.{}", URL_SAFE_NO_PAD.encode(signature)))
}
