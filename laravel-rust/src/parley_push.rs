//! Pushes to the chat Worker: Django's `ParleyWorkerClient` (`links/parley_worker.py`) with the
//! `JwtSigner` (`links/encryption.py`) that signs what it sends.
//!
//! Revocations are pushed: a sphere's chat switched off, or an account disabled, takes back the
//! passes already issued. The same key signs the pass `/parley/bootstrap/` hands out.

use base64::Engine;
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use laravel::config::Section;
use laravel::db;
use laravel::http::client;
use laravel::time::{Timestamp, ToSpan};
use ring::rand::{SecureRandom, SystemRandom};
use ring::signature::{RSA_PKCS1_SHA256, RsaKeyPair};
use serde::Serialize;

use crate::jobs::{self, Job};

/// Django's `REVOKE_EVERYONE`: the revocation's subject when every pass on the sphere goes.
pub const REVOKE_EVERYONE: &str = "*";
/// Django's `PARLEY_TOKEN_LIFETIME`: a pass lives this long, so a revocation need not outlive it.
const TOKEN_LIFETIME_SECONDS: i64 = 12 * 60 * 60;
/// Django's `_TIMEOUT_SECONDS`.
const TIMEOUT_SECONDS: i64 = 10;
/// Django's `token_urlsafe(18)`.
const JTI_BYTES: usize = 18;

/// Django's `PARLEY_AGENT_HOST` and `PARLEY_SIGNING_PRIVATE_KEY`.
#[derive(Clone, Section)]
pub(crate) struct ParleyWorker {
    #[env("PARLEY_AGENT_HOST")]
    pub(crate) agent_host: String,
    #[env("PARLEY_SIGNING_PRIVATE_KEY")]
    pub(crate) signing_private_key: String,
}

/// Django's `ParleyRevocationClaims`, in its field order.
#[derive(Serialize)]
struct RevocationClaims<'a> {
    iss: &'a str,
    aud: &'a str,
    sphere: String,
    sub: &'a str,
    revoked_before: i64,
    iat: i64,
    exp: i64,
    jti: String,
}

/// Why a push was not sent, for the log line Django writes as "parley not configured".
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Unconfigured {
    NoAgentHost,
    NoSigningKey,
}

impl Unconfigured {
    const fn reason(self) -> &'static str {
        match self {
            Self::NoAgentHost => "PARLEY_AGENT_HOST is not set",
            Self::NoSigningKey => "PARLEY_SIGNING_PRIVATE_KEY is not set",
        }
    }
}

/// Django's `is_local`: the Worker on this machine speaks plain HTTP.
fn is_local(agent_host: &str) -> bool {
    let hostname = agent_host.strip_prefix('[').map_or_else(
        || agent_host.split(':').next().unwrap_or_default(),
        |bracketed| bracketed.split(']').next().unwrap_or_default(),
    );
    matches!(hostname, "localhost" | "127.0.0.1" | "::1") || hostname.ends_with(".localhost")
}

fn base_url(agent_host: &str) -> String {
    let scheme = if is_local(agent_host) { "http" } else { "https" };
    format!("{scheme}://{agent_host}")
}

/// `JwtSigner.__init__`: the setting may carry its line breaks escaped. Django's
/// `load_pem_private_key` takes a PKCS#8 key and a PKCS#1 one, whose PEM label names RSA.
fn load_key(pem: &str) -> laravel::Result<RsaKeyPair> {
    let pem = pem.replace("\\n", "\n");
    let pkcs1 = pem.lines().next().is_some_and(|label| label.contains("RSA"));
    let body: String = pem
        .lines()
        .filter(|line| !line.starts_with("-----"))
        .flat_map(|line| line.trim().chars())
        .collect();
    let der = STANDARD
        .decode(body)
        .map_err(|error| laravel::Error::msg(format!("Parley signing key is not PEM: {error}")))?;
    let loaded = if pkcs1 {
        RsaKeyPair::from_der(&der)
    } else {
        RsaKeyPair::from_pkcs8(&der)
    };
    loaded.map_err(|error| laravel::Error::msg(format!("Parley signing key must be an RSA private key: {error}")))
}

/// `JwtSigner.sign`: RS256 over Django's own header bytes.
fn sign(key: &RsaKeyPair, claims: &impl Serialize) -> laravel::Result<String> {
    let header = URL_SAFE_NO_PAD.encode(br#"{"alg": "RS256", "typ": "JWT"}"#);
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

/// Django's `JwtSigner` with the Worker's address: what signs a pass, where the chat is set up.
pub(crate) struct Signer {
    key: RsaKeyPair,
    pub(crate) agent_host: String,
}

impl Signer {
    /// The configured signer, or nothing where the chat has no Worker or no key.
    ///
    /// # Errors
    ///
    /// Returns why a configured key does not load.
    pub(crate) fn configured() -> laravel::Result<Option<Self>> {
        let Ok(settings) = configured() else {
            return Ok(None);
        };
        Ok(Some(Self {
            key: load_key(&settings.signing_private_key)?,
            agent_host: settings.agent_host.trim().to_owned(),
        }))
    }

    /// # Errors
    ///
    /// Returns why the claims could not be signed.
    pub(crate) fn sign(&self, claims: &impl Serialize) -> laravel::Result<String> {
        sign(&self.key, claims)
    }
}

/// Django's `token_urlsafe(18)`, a token's own id.
///
/// # Errors
///
/// Returns why no randomness was had.
pub(crate) fn jti() -> laravel::Result<String> {
    let mut bytes = [0; JTI_BYTES];
    SystemRandom::new()
        .fill(&mut bytes)
        .map_err(|error| laravel::Error::msg(format!("no randomness for the token id: {error}")))?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

/// The Worker's address and the key, or why there is none.
fn configured() -> Result<ParleyWorker, Unconfigured> {
    let settings = laravel::config().section::<ParleyWorker>().clone();
    if settings.agent_host.trim().is_empty() {
        return Err(Unconfigured::NoAgentHost);
    }
    if settings.signing_private_key.trim().is_empty() {
        return Err(Unconfigured::NoSigningKey);
    }
    Ok(settings)
}

/// Django's `deliver_revocations` for one sphere: a signed revocation posted to `/revoke`.
/// Unconfigured, it is skipped with the reason logged, as Django's
/// `DisabledParleyRevocationOutbox` drops it.
///
/// # Errors
///
/// Returns why the Worker could not be told, so the job runner retries.
pub async fn revoke(sphere_id: i64, subject: &str, now: Timestamp) -> laravel::Result<bool> {
    let settings = match configured() {
        Ok(settings) => settings,
        Err(missing) => {
            tracing::info!(
                sphere_id,
                subject,
                reason = missing.reason(),
                "parley revocation skipped"
            );
            return Ok(false);
        }
    };
    let key = load_key(&settings.signing_private_key)?;
    let cutoff = now.as_second();
    let claims = RevocationClaims {
        iss: "ludamus",
        aud: "parley-revocation",
        sphere: sphere_id.to_string(),
        sub: subject,
        revoked_before: cutoff,
        iat: cutoff,
        exp: cutoff.saturating_add(TOKEN_LIFETIME_SECONDS),
        jti: jti()?,
    };
    let token = sign(&key, &claims)?;
    let answer = client::post(format!("{}/revoke", base_url(settings.agent_host.trim())))
        .timeout(TIMEOUT_SECONDS.seconds())
        .json(serde_json::json!({ "token": token }))
        .await?;
    if !answer.successful() {
        return Err(laravel::Error::msg(format!(
            "the chat Worker refused the revocation: {}",
            answer.status().as_u16()
        )));
    }
    Ok(true)
}

/// Django's `ParleyService.revoke_sphere`, queued in the caller's transaction.
///
/// # Errors
///
/// Returns the database's error.
pub(crate) async fn revoke_sphere(sphere_id: i64) -> laravel::Result<()> {
    tracing::info!(sphere_id, "parley sphere chat closed: revocation queued");
    jobs::dispatch(&Job::ParleyRevocation {
        sphere_id,
        subject: REVOKE_EVERYONE.to_owned(),
    })
    .await
}

#[derive(db::FromRow)]
struct SphereId {
    id: i64,
}

/// Django's `ParleyService.revoke_user`: every sphere with a chat takes back this person's pass.
///
/// # Errors
///
/// Returns the database's error.
pub(crate) async fn revoke_user(user_id: i64) -> laravel::Result<()> {
    let spheres = db::query!("SELECT id FROM sphere WHERE parley_enabled ORDER BY id")
        .select_as::<SphereId>()
        .await?;
    for SphereId { id: sphere_id } in spheres {
        jobs::dispatch(&Job::ParleyRevocation {
            sphere_id,
            subject: user_id.to_string(),
        })
        .await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{base_url, is_local};

    #[test]
    fn a_local_worker_is_reached_over_plain_http() {
        assert_eq!(base_url("localhost:8787"), "http://localhost:8787");
        assert_eq!(base_url("chat.localhost"), "http://chat.localhost");
        assert_eq!(base_url("[::1]:8787"), "http://[::1]:8787");
        assert_eq!(
            base_url("parley.example.workers.dev"),
            "https://parley.example.workers.dev"
        );
        assert!(!is_local("localhost.example.com"));
    }
}
