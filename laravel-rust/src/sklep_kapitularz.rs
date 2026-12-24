//! Sklep Kapitularz, the convention shop (Django's `links/sklep_kapitularz.py`): the only place
//! that knows its wire format. A GET on the configured `base_url` with `?email=` and the
//! connection's secret as a `Token` authorization header answers the count of memberships that
//! address holds, as the `membership_count` key of a JSON object (no key reads as none).
//!
//! `TICKETING_EMULATOR_HOST` sends these requests to another host, the way
//! `GOOGLE_APIS_EMULATOR_HOST` does for Google; tests run a local fake there. Django has no such
//! setting: its tests patch the session instead.

use laravel::config::Section;
use laravel::http::client;
use laravel::time::ToSpan;
use serde_json::{Map, Value};

use crate::google::{self, Checked, Outcome};
use crate::percent;

/// Django's `PROBE_EMAIL`: nobody's address, so the probe reads a real answer from the shop
/// without touching a real customer's record.
const PROBE_EMAIL: &str = "integration-check@example.invalid";
const PROBE_WHAT: &str = "membership endpoint";
/// Django's `SklepKapitularzConfig.timeout_seconds` default.
const TIMEOUT_SECONDS: i64 = 30;
/// Django's `mount_retries`: two more attempts after the first, on these answers or when no
/// answer came; the first retry at once, the second a second later.
const RETRYABLE_STATUSES: [u16; 4] = [500, 502, 503, 504];
const RETRY_PAUSES_MILLISECONDS: [u64; 2] = [0, 1000];

#[derive(Clone, Section)]
pub(crate) struct Ticketing {
    #[env("TICKETING_EMULATOR_HOST")]
    pub(crate) emulator_host: String,
}

/// Django's `SklepKapitularzConfig`, already validated by `Implementation::config_errors`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Config {
    pub(crate) base_url: String,
    pub(crate) timeout_seconds: i64,
}

impl Config {
    /// The fields of a config that passed validation.
    pub(crate) fn from_fields(config: &Map<String, Value>) -> Self {
        Self {
            base_url: config
                .get("base_url")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned(),
            timeout_seconds: config
                .get("timeout_seconds")
                .and_then(crate::integrations::lax_int)
                .unwrap_or(TIMEOUT_SECONDS),
        }
    }
}

/// Why the shop gave no count (Django's `MembershipAPIError`).
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct NoAnswer(pub(crate) String);

/// `base_url` with the emulator's scheme and authority in place of its own, when one is set.
fn routed(base_url: &str) -> String {
    let emulator = laravel::config().section::<Ticketing>().emulator_host.clone();
    let emulator = emulator.trim().trim_end_matches('/');
    if emulator.is_empty() {
        return base_url.to_owned();
    }
    let root = if emulator.contains("://") {
        emulator.to_owned()
    } else {
        format!("http://{emulator}")
    };
    let after_scheme = base_url.split_once("://").map_or(base_url, |(_, rest)| rest);
    let path = after_scheme
        .split_once('/')
        .map_or_else(String::new, |(_, path)| format!("/{path}"));
    format!("{root}{path}")
}

/// The shop's answer for `email`: its status and body, or why none came.
async fn get(secret: &[u8], config: &Config, email: &str) -> Result<(u16, String), String> {
    let base_url = routed(&config.base_url);
    let url = format!(
        "{base_url}{}email={}",
        if base_url.contains('?') { '&' } else { '?' },
        percent::component(email)
    );
    let authorization = format!("Token {}", String::from_utf8_lossy(secret));
    let mut pauses = RETRY_PAUSES_MILLISECONDS.into_iter();
    loop {
        let answer = client::get(url.clone())
            .timeout(config.timeout_seconds.max(1).seconds())
            .header("authorization", authorization.clone())
            .await
            .map(|answer| (answer.status().as_u16(), answer.text().into_owned()))
            .map_err(|error| error.to_string());
        let retryable = answer
            .as_ref()
            .map_or(true, |(status, _)| RETRYABLE_STATUSES.contains(status));
        match pauses.next() {
            Some(pause) if retryable => {
                tokio::time::sleep(std::time::Duration::from_millis(pause)).await;
            }
            _ => return answer,
        }
    }
}

/// `_MembershipResponse`: a JSON object whose `membership_count`, when there, is a whole number.
fn count_in(body: &str) -> Option<i64> {
    match serde_json::from_str::<Value>(body) {
        Ok(Value::Object(fields)) => fields
            .get("membership_count")
            .map_or(Some(0), crate::integrations::lax_int),
        Ok(_) | Err(_) => None,
    }
}

/// Django's `SklepKapitularzIntegration.check`: nobody's membership count, read for real.
pub(crate) async fn check(secret: &[u8], config: &Config) -> Checked {
    if secret.is_empty() {
        return Checked::failed(Outcome::AuthFailed, "Connection has no secret.");
    }
    let (status, body) = match get(secret, config, PROBE_EMAIL).await {
        Ok(answer) => answer,
        Err(error) => return google::probe_failed(&error, PROBE_WHAT),
    };
    let result = google::probe_result(status, &body, PROBE_WHAT);
    if result.outcome != Outcome::Ok {
        return result;
    }
    if count_in(&body).is_none() {
        // NOTE: a login wall or a wrong path answers 200 with HTML; only a body the enrollment
        // path can read means the wiring works.
        return Checked::failed(
            Outcome::NotFound,
            "Membership endpoint did not answer with a count: the body is not a JSON object with an integer membership_count",
        );
    }
    result
}

/// Django's `fetch_membership_count`: how many memberships the shop says `email` holds.
///
/// # Errors
///
/// Returns why the shop gave no count: no answer, a status that is not success, or a body that
/// is not a count.
pub(crate) async fn membership_count(secret: &[u8], config: &Config, email: &str) -> Result<i64, NoAnswer> {
    let (status, body) = get(secret, config, email).await.map_err(NoAnswer)?;
    if !(200..300).contains(&status) {
        return Err(NoAnswer(format!("the shop answered {status}")));
    }
    let count = count_in(&body).ok_or_else(|| NoAnswer("the body is not a membership count".to_owned()))?;
    tracing::info!(membership_count = count, "fetched membership count");
    Ok(count)
}

#[cfg(test)]
mod tests {
    use super::count_in;

    #[test]
    fn a_count_reads_as_pydantic_reads_it() {
        assert_eq!(count_in(r#"{"membership_count": 3}"#), Some(3));
        assert_eq!(count_in(r#"{"membership_count": "2"}"#), Some(2));
        assert_eq!(count_in("{}"), Some(0), "no key is no membership on record");
        assert_eq!(count_in(r#"{"membership_count": "many"}"#), None);
        assert_eq!(count_in("<html>login</html>"), None);
        assert_eq!(count_in("[3]"), None);
    }
}
