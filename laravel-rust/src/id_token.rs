//! Authlib's `parse_id_token` for Auth0 (joserfc's `jwt.decode` and `CodeIDToken.validate`
//! with a 120-second leeway): the ID token the code bought must be signed with RS256 by a key
//! in the tenant's JWKS, issued by the tenant, for this client, unexpired, and carry the nonce
//! the sign-in started with. The JWKS is cached and fetched again when a token names a key it
//! does not hold, as Authlib does on `InvalidKeyIdError`.

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use laravel::http::client;
use laravel::time::ToSpan;
use ring::signature::{RSA_PKCS1_2048_8192_SHA256, RsaPublicKeyComponents};
use serde::Deserialize;
use serde_json::Value;
use sha2::{Digest, Sha256};

/// Authlib's default `leeway` for `exp`, `iat` and `nbf`.
const LEEWAY_SECONDS: i64 = 120;
/// How long a fetched key set is trusted before it is fetched again anyway.
const JWKS_CACHE_HOURS: i64 = 10;

/// Why an ID token was not taken.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Rejection {
    /// Not three base64url parts, or a header or payload that is not a JSON object.
    Malformed,
    /// Any algorithm but RS256, `none` included.
    Algorithm,
    /// No key in the tenant's set has the token's `kid`, even after fetching it again.
    UnknownKey,
    /// The key set could not be fetched.
    KeysUnreachable,
    Signature,
    Issuer,
    Audience,
    Expired,
    IssuedInFuture,
    NotYetValid,
    Nonce,
    AccessTokenHash,
}

/// What the token is checked against.
pub(crate) struct Expected<'a> {
    pub(crate) issuer: &'a str,
    pub(crate) client_id: &'a str,
    pub(crate) nonce: &'a str,
    pub(crate) access_token: &'a str,
    pub(crate) now: i64,
}

#[derive(Deserialize)]
struct Header {
    alg: String,
    #[serde(default)]
    kid: Option<String>,
}

#[derive(Clone, Deserialize, serde::Serialize)]
struct Jwk {
    #[serde(default)]
    kid: Option<String>,
    #[serde(default)]
    kty: String,
    #[serde(default)]
    n: String,
    #[serde(default)]
    e: String,
}

#[derive(Clone, Default, Deserialize, serde::Serialize)]
struct KeySet {
    #[serde(default)]
    keys: Vec<Jwk>,
}

fn decode_json(part: &str) -> Result<Value, Rejection> {
    let bytes = URL_SAFE_NO_PAD
        .decode(part)
        .map_err(|_undecodable| Rejection::Malformed)?;
    serde_json::from_slice::<Value>(&bytes)
        .ok()
        .filter(Value::is_object)
        .ok_or(Rejection::Malformed)
}

fn cache_key(jwks_uri: &str) -> String {
    format!("laravel-rust:auth0-jwks:{jwks_uri}")
}

async fn fetch_keys(jwks_uri: &str) -> Result<KeySet, Rejection> {
    let answer = client::get(jwks_uri).accept_json().await.map_err(|error| {
        tracing::warn!(%error, "Auth0 JWKS unreachable");
        Rejection::KeysUnreachable
    })?;
    if !answer.successful() {
        tracing::warn!(status = answer.status().as_u16(), "Auth0 JWKS request failed");
        return Err(Rejection::KeysUnreachable);
    }
    let keys: KeySet = answer.json().map_err(|error| {
        tracing::warn!(%error, "Auth0 JWKS is malformed");
        Rejection::KeysUnreachable
    })?;
    if let Err(error) = laravel::cache::put(&cache_key(jwks_uri), &keys, JWKS_CACHE_HOURS.hours()).await {
        tracing::warn!(%error, "Auth0 JWKS not cached");
    }
    tracing::info!(keys = keys.keys.len(), "Auth0 JWKS fetched");
    Ok(keys)
}

async fn cached_keys(jwks_uri: &str) -> Option<KeySet> {
    laravel::cache::get::<KeySet>(&cache_key(jwks_uri)).await.ok().flatten()
}

fn find(keys: &KeySet, kid: Option<&str>) -> Option<Jwk> {
    let mut rsa = keys.keys.iter().filter(|key| key.kty == "RSA");
    if let Some(kid) = kid {
        return rsa.find(|key| key.kid.as_deref() == Some(kid)).cloned();
    }
    // NOTE: joserfc picks the only key when the token names none.
    let only = rsa.next().cloned();
    if rsa.next().is_some() { None } else { only }
}

/// The key the token names: from the cached set, else from a set fetched now.
async fn key_for(jwks_uri: &str, kid: Option<&str>) -> Result<Jwk, Rejection> {
    if let Some(keys) = cached_keys(jwks_uri).await
        && let Some(key) = find(&keys, kid)
    {
        return Ok(key);
    }
    let keys = fetch_keys(jwks_uri).await?;
    find(&keys, kid).ok_or(Rejection::UnknownKey)
}

fn signature_holds(key: &Jwk, signed: &[u8], signature: &[u8]) -> bool {
    let (Ok(n), Ok(e)) = (URL_SAFE_NO_PAD.decode(&key.n), URL_SAFE_NO_PAD.decode(&key.e)) else {
        return false;
    };
    RsaPublicKeyComponents { n, e }
        .verify(&RSA_PKCS1_2048_8192_SHA256, signed, signature)
        .is_ok()
}

fn number(claims: &Value, name: &str) -> Option<i64> {
    claims.get(name).and_then(Value::as_i64)
}

/// `CodeIDToken.validate_aud` and `validate_azp`: this client among the audiences, and named
/// as the authorized party when it is not the only one.
fn audience_holds(claims: &Value, client_id: &str) -> bool {
    let audiences: Vec<&str> = match claims.get("aud") {
        Some(Value::String(one)) => vec![one.as_str()],
        Some(Value::Array(many)) => many.iter().filter_map(Value::as_str).collect(),
        _ => return false,
    };
    if !audiences.contains(&client_id) {
        return false;
    }
    claims
        .get("azp")
        .and_then(Value::as_str)
        .map_or(audiences.len() == 1, |azp| azp == client_id)
}

/// `CodeIDToken.validate_at_hash`: the left half of the access token's SHA-256, when present.
fn access_token_hash_holds(claims: &Value, access_token: &str) -> bool {
    let Some(at_hash) = claims.get("at_hash") else {
        return true;
    };
    let digest = Sha256::digest(access_token.as_bytes());
    let half = digest.get(..digest.len() / 2).unwrap_or_default();
    at_hash.as_str() == Some(URL_SAFE_NO_PAD.encode(half).as_str())
}

/// The claims of a checked ID token.
pub(crate) async fn verify(id_token: &str, jwks_uri: &str, expected: &Expected<'_>) -> Result<Value, Rejection> {
    let mut parts = id_token.split('.');
    let (Some(header), Some(payload), Some(signature), None) = (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return Err(Rejection::Malformed);
    };
    let header: Header = serde_json::from_value(decode_json(header)?).map_err(|_unreadable| Rejection::Malformed)?;
    if header.alg != "RS256" {
        return Err(Rejection::Algorithm);
    }
    let signature = URL_SAFE_NO_PAD
        .decode(signature)
        .map_err(|_undecodable| Rejection::Malformed)?;
    let signed = id_token
        .rsplit_once('.')
        .map(|(signed, _)| signed.as_bytes())
        .ok_or(Rejection::Malformed)?;
    let key = key_for(jwks_uri, header.kid.as_deref()).await?;
    if !signature_holds(&key, signed, &signature) {
        return Err(Rejection::Signature);
    }
    let claims = decode_json(payload)?;
    if claims.get("iss").and_then(Value::as_str) != Some(expected.issuer) {
        return Err(Rejection::Issuer);
    }
    if !audience_holds(&claims, expected.client_id) {
        return Err(Rejection::Audience);
    }
    let now = expected.now;
    match number(&claims, "exp") {
        Some(exp) if exp.saturating_add(LEEWAY_SECONDS) >= now => {}
        _ => return Err(Rejection::Expired),
    }
    match number(&claims, "iat") {
        Some(iat) if iat <= now.saturating_add(LEEWAY_SECONDS) => {}
        _ => return Err(Rejection::IssuedInFuture),
    }
    if number(&claims, "nbf").is_some_and(|nbf| nbf > now.saturating_add(LEEWAY_SECONDS)) {
        return Err(Rejection::NotYetValid);
    }
    if expected.nonce.is_empty() || claims.get("nonce").and_then(Value::as_str) != Some(expected.nonce) {
        return Err(Rejection::Nonce);
    }
    if !access_token_hash_holds(&claims, expected.access_token) {
        return Err(Rejection::AccessTokenHash);
    }
    Ok(claims)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_second_audience_needs_this_client_as_the_authorized_party() {
        assert!(audience_holds(&json!({"aud": "me"}), "me"));
        assert!(audience_holds(&json!({"aud": ["me"]}), "me"));
        assert!(!audience_holds(&json!({"aud": ["me", "api"]}), "me"));
        assert!(audience_holds(&json!({"aud": ["me", "api"], "azp": "me"}), "me"));
        assert!(!audience_holds(&json!({"aud": "me", "azp": "other"}), "me"));
        assert!(!audience_holds(&json!({"aud": "other"}), "me"));
        assert!(!audience_holds(&json!({}), "me"));
    }

    #[test]
    fn the_access_token_hash_is_its_digests_left_half() {
        let half = URL_SAFE_NO_PAD.encode(Sha256::digest(b"access").get(..16).unwrap_or_default());
        assert!(access_token_hash_holds(&json!({"at_hash": half}), "access"));
        assert!(!access_token_hash_holds(&json!({"at_hash": half}), "another"));
        assert!(access_token_hash_holds(&json!({}), "access"));
    }
}
