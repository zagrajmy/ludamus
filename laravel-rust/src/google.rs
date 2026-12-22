//! A Google service account's access token (google-auth's `service_account.Credentials` with
//! the JWT-bearer grant), shared by the media bucket and the connection-backed integrations
//! (Django's `links/google_auth.py`), and the probe ladder every integration check reads
//! (`links/http_check.py`).
//!
//! `GOOGLE_APIS_EMULATOR_HOST` points the Sheets and Forms APIs elsewhere, the way
//! `STORAGE_EMULATOR_HOST` does for the bucket; tests run a local fake there. Django has no such
//! setting: its tests patch the session instead.

use std::collections::HashMap;
use std::sync::Mutex;

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use laravel::config::Section;
use laravel::http::client;
use laravel::time::{Timestamp, ToSpan};
use ring::rand::SystemRandom;
use ring::signature::{RSA_PKCS1_SHA256, RsaKeyPair};
use serde::{Deserialize, Serialize};

const TOKEN_URI: &str = "https://oauth2.googleapis.com/token";
const TIMEOUT_SECONDS: i64 = 30;
/// A token is used until a minute before Google says it lapses.
const TOKEN_MARGIN_SECONDS: i64 = 60;
/// Django's `ERROR_HINT_LIMIT`.
const ERROR_HINT_LIMIT: usize = 200;

/// Where the Sheets and Forms APIs are answered from.
#[derive(Clone, Section)]
pub(crate) struct GoogleApis {
    #[env("GOOGLE_APIS_EMULATOR_HOST")]
    pub(crate) emulator_host: String,
}

/// `https://<service>.googleapis.com`, or the emulator.
pub(crate) fn api_root(service: &str) -> String {
    let emulator = laravel::config().section::<GoogleApis>().emulator_host.clone();
    let emulator = emulator.trim().trim_end_matches('/');
    if emulator.is_empty() {
        format!("https://{service}.googleapis.com")
    } else if emulator.contains("://") {
        emulator.to_owned()
    } else {
        format!("http://{emulator}")
    }
}

/// Google's token endpoints, as its key files name them.
const TOKEN_ENDPOINTS: [&str; 2] = [TOKEN_URI, "https://accounts.google.com/o/oauth2/token"];

/// Whether an uploaded key may name `token_uri` as where its signed grant is posted.
///
/// SAFETY: the key is a sphere manager's upload, and the server posts to this address. Any other
/// address would let a manager make the server call a host of their choosing.
fn is_token_endpoint(token_uri: &str, emulator: &str) -> bool {
    if TOKEN_ENDPOINTS.contains(&token_uri) {
        return true;
    }
    let emulator = emulator.trim().trim_end_matches('/');
    let emulator = emulator.split_once("://").map_or(emulator, |(_, host)| host);
    !emulator.is_empty()
        && token_uri
            .strip_prefix("http://")
            .and_then(|rest| rest.strip_prefix(emulator))
            .is_some_and(|path| path.starts_with('/'))
}

/// A service-account key, the fields the token exchange needs.
#[derive(Clone, Deserialize)]
pub(crate) struct ServiceAccount {
    pub(crate) client_email: String,
    pub(crate) private_key: String,
    #[serde(default)]
    pub(crate) token_uri: Option<String>,
}

impl std::fmt::Debug for ServiceAccount {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ServiceAccount")
            .field("client_email", &self.client_email)
            .finish_non_exhaustive()
    }
}

/// Django's `CredentialsError`: why a connection's secret builds no session. The text is
/// Django's, since the panel shows it as the check's hint.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct CredentialsError(pub(crate) String);

/// Django's `build_session`, up to the point the key is known to sign.
///
/// # Errors
///
/// Returns Django's message for an empty, non-JSON, non-object or unusable secret.
pub(crate) fn account_from_secret(secret: &[u8]) -> Result<ServiceAccount, CredentialsError> {
    if secret.is_empty() {
        return Err(CredentialsError(
            "Connection has no service-account credentials.".to_owned(),
        ));
    }
    let info: serde_json::Value = serde_json::from_slice(secret)
        .map_err(|error| CredentialsError(format!("Connection secret is not valid JSON: {error}")))?;
    if !info.is_object() {
        return Err(CredentialsError(
            "Connection secret must be a JSON object (service-account key).".to_owned(),
        ));
    }
    let account: ServiceAccount = serde_json::from_value(info)
        .map_err(|error| CredentialsError(format!("Invalid service-account credentials: {error}")))?;
    let emulator = laravel::config().section::<GoogleApis>().emulator_host.clone();
    if let Some(token_uri) = &account.token_uri
        && !is_token_endpoint(token_uri, &emulator)
    {
        return Err(CredentialsError(
            "Invalid service-account credentials: the token address is not Google's.".to_owned(),
        ));
    }
    crate::parley_push::load_key(&account.private_key)
        .map_err(|error| CredentialsError(format!("Invalid service-account credentials: {error}")))?;
    Ok(account)
}

/// A token had: the token and the second it lapses.
type Held = (String, i64);

/// Tokens had, by account, token endpoint and scopes.
static TOKENS: Mutex<Option<HashMap<String, Held>>> = Mutex::new(None);

#[derive(Serialize)]
struct Claims<'a> {
    iss: &'a str,
    scope: &'a str,
    aud: &'a str,
    iat: i64,
    exp: i64,
}

#[derive(Deserialize)]
struct Grant {
    access_token: String,
    #[serde(default)]
    expires_in: Option<i64>,
}

/// An OAuth access token for the account and scopes, from the JWT-bearer grant.
///
/// # Errors
///
/// Returns why the key did not sign or Google refused the grant.
pub(crate) async fn access_token(account: &ServiceAccount, scopes: &[&str]) -> laravel::Result<String> {
    let now = Timestamp::now().as_second();
    let token_uri = account.token_uri.as_deref().unwrap_or(TOKEN_URI);
    let scope = scopes.join(" ");
    let holder = format!("{} {token_uri} {scope}", account.client_email);
    if let Ok(cached) = TOKENS.lock()
        && let Some((token, lapses)) = cached.as_ref().and_then(|tokens| tokens.get(&holder))
        && *lapses > now
    {
        return Ok(token.clone());
    }
    let key = crate::parley_push::load_key(&account.private_key)?;
    let assertion = sign(
        &key,
        &Claims {
            iss: &account.client_email,
            scope: &scope,
            // NOTE: google-auth names Google's endpoint as the audience wherever the token is asked.
            aud: TOKEN_URI,
            iat: now,
            exp: now.saturating_add(3600),
        },
    )?;
    let answer = client::post(token_uri)
        .timeout(TIMEOUT_SECONDS.seconds())
        .form([
            ("grant_type", "urn:ietf:params:oauth:grant-type:jwt-bearer"),
            ("assertion", assertion.as_str()),
        ])
        .await?;
    if !answer.successful() {
        return Err(laravel::Error::msg(format!(
            "Google refused the access token: {}",
            answer.status().as_u16()
        )));
    }
    let grant: Grant = answer.json()?;
    let lapses = now
        .saturating_add(grant.expires_in.unwrap_or(3600))
        .saturating_sub(TOKEN_MARGIN_SECONDS);
    if let Ok(mut cached) = TOKENS.lock() {
        cached
            .get_or_insert_with(HashMap::new)
            .insert(holder, (grant.access_token.clone(), lapses));
    }
    Ok(grant.access_token)
}

/// An RS256 JWT, as Google's `service_account.Credentials` signs its assertion.
fn sign(key: &RsaKeyPair, claims: &impl Serialize) -> laravel::Result<String> {
    let header = URL_SAFE_NO_PAD.encode(br#"{"alg":"RS256","typ":"JWT"}"#);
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

/// Django's `CheckOutcome`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Outcome {
    Ok,
    AuthFailed,
    Forbidden,
    NotFound,
}

/// Django's `CheckResult`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Checked {
    pub(crate) outcome: Outcome,
    pub(crate) hint: String,
}

impl Checked {
    pub(crate) const fn passed() -> Self {
        Self {
            outcome: Outcome::Ok,
            hint: String::new(),
        }
    }

    pub(crate) fn failed(outcome: Outcome, hint: impl Into<String>) -> Self {
        Self {
            outcome,
            hint: hint.into(),
        }
    }
}

fn capitalized(what: &str) -> String {
    let mut chars = what.chars();
    chars
        .next()
        .map_or_else(String::new, |first| first.to_uppercase().chain(chars).collect())
}

/// Django's `probe_result`: what a probe's answer means to the panel.
pub(crate) fn probe_result(status: u16, body: &str, what: &str) -> Checked {
    if (200..300).contains(&status) {
        return Checked::passed();
    }
    let body: String = body.chars().take(ERROR_HINT_LIMIT).collect();
    match status {
        401 => Checked::failed(Outcome::AuthFailed, body),
        403 => Checked::failed(
            Outcome::Forbidden,
            format!("Credentials cannot access this {what}: {body}"),
        ),
        404 => Checked::failed(Outcome::NotFound, format!("{} not found: {body}", capitalized(what))),
        _ => Checked::failed(
            Outcome::AuthFailed,
            format!("Unexpected {status} reading the {what}: {body}"),
        ),
    }
}

/// Django's `probe_failed`: the request never got an answer.
pub(crate) fn probe_failed(error: &dyn std::fmt::Display, what: &str) -> Checked {
    Checked::failed(
        Outcome::AuthFailed,
        format!("{} request failed: {error}", capitalized(what)),
    )
}

/// A GET with the account's token, read as a probe.
pub(crate) async fn probe_get(token: &str, url: &str, what: &str) -> Checked {
    match client::get(url).timeout(10.seconds()).token(token).await {
        Ok(answer) => probe_result(answer.status().as_u16(), &answer.text(), what),
        Err(error) => probe_failed(&error, what),
    }
}

/// A GET with the account's token whose JSON body is wanted, or `None` when the request fails
/// or is refused (Django's `_get`, which logs and falls back to empty).
pub(crate) async fn get_json(token: &str, url: &str, what: &str, timeout: i64) -> Option<serde_json::Value> {
    match client::get(url).timeout(timeout.seconds()).token(token).await {
        Ok(answer) if answer.successful() => answer.json().ok(),
        Ok(answer) => {
            tracing::warn!(what, status = answer.status().as_u16(), "Google request refused");
            None
        }
        Err(error) => {
            tracing::warn!(what, %error, "Google request failed");
            None
        }
    }
}

/// `urllib.parse.quote(value, safe="")`.
pub(crate) fn quote(value: &str) -> String {
    percent_encoding::utf8_percent_encode(value, QUOTE).to_string()
}

const QUOTE: &percent_encoding::AsciiSet = &percent_encoding::NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'.')
    .remove(b'_')
    .remove(b'~');

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_uploaded_key_may_only_name_googles_token_address() {
        assert!(is_token_endpoint("https://oauth2.googleapis.com/token", ""));
        assert!(is_token_endpoint("https://accounts.google.com/o/oauth2/token", ""));
        assert!(!is_token_endpoint("http://169.254.169.254/latest/meta-data", ""));
        assert!(!is_token_endpoint(
            "https://oauth2.googleapis.com.evil.example/token",
            ""
        ));
        assert!(!is_token_endpoint("http://127.0.0.1:9000/token", ""));
    }

    #[test]
    fn the_emulator_a_test_runs_is_a_token_address_too() {
        assert!(is_token_endpoint("http://127.0.0.1:9000/token", "127.0.0.1:9000"));
        assert!(is_token_endpoint(
            "http://127.0.0.1:9000/token",
            "http://127.0.0.1:9000/"
        ));
        assert!(!is_token_endpoint("http://127.0.0.1:90001/token", "127.0.0.1:9000"));
        assert!(!is_token_endpoint("http://10.0.0.1/token", "127.0.0.1:9000"));
    }

    #[test]
    fn probes_read_as_django_reads_them() {
        assert_eq!(probe_result(200, "x", "form"), Checked::passed());
        assert_eq!(probe_result(401, "nope", "form").hint, "nope");
        assert_eq!(
            probe_result(403, "denied", "spreadsheet").hint,
            "Credentials cannot access this spreadsheet: denied"
        );
        assert_eq!(probe_result(404, "gone", "form").hint, "Form not found: gone");
        assert_eq!(
            probe_result(500, "boom", "membership endpoint").hint,
            "Unexpected 500 reading the membership endpoint: boom"
        );
        assert_eq!(quote("Form Responses 1!1:1"), "Form%20Responses%201%211%3A1");
    }

    #[test]
    fn a_secret_that_is_no_key_says_why_as_django_does() {
        assert_eq!(
            account_from_secret(b"").err(),
            Some(CredentialsError(
                "Connection has no service-account credentials.".to_owned()
            ))
        );
        assert_eq!(
            account_from_secret(b"[1]").err(),
            Some(CredentialsError(
                "Connection secret must be a JSON object (service-account key).".to_owned()
            ))
        );
        assert!(
            account_from_secret(b"{").is_err_and(|error| error.0.starts_with("Connection secret is not valid JSON: "))
        );
    }
}
