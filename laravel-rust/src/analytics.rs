//! Django's Prologue analytics: the `PostHog` configuration a page ships to a signed-in person aged
//! 16 or older (`inits/context_processors.analytics`), and the `ludamus.privacy` cookie that tells
//! the browser whose consent a stored choice is (`inits/browser_privacy`).

use laravel::db;
use laravel::http::{Middleware, Next};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::django_session;
use crate::http::context::stored;

const COOKIE: &str = "ludamus.privacy";
const OPTIONAL_FEATURES_BAND: &str = "16_plus";

/// Django's `redaction.client_patterns()` for this `URLconf`: path segments that are credentials,
/// never locations, as `[source, replacement]` pairs the browser compiles.
const REDACTION_RULES: [(&str, &str); 15] = [
    (
        "/dashboard/unsubscribe/(?<p1>[^/?#]+)/?",
        "/dashboard/unsubscribe/:token/",
    ),
    (
        "/dashboard/unsubscribe/(?<p1>[^/?#]+)/do/unsubscribe/?",
        "/dashboard/unsubscribe/:token/do/unsubscribe",
    ),
    ("/offer/(?<p1>[^/?#]+)/claim/?", "/offer/:token/claim/"),
    ("/offer/(?<p1>[^/?#]+)/decline/?", "/offer/:token/decline/"),
    (
        "/event/(?<p1>[^/?#]+)/tickets/orders/(?<p2>[^/?#]+)/?",
        "/event/$<p1>/tickets/orders/:reference/",
    ),
    (
        "/event/(?<p1>[^/?#]+)/tickets/orders/(?<p2>[^/?#]+)/do/cancel/?",
        "/event/$<p1>/tickets/orders/:reference/do/cancel",
    ),
    (
        "/event/(?<p1>[^/?#]+)/tickets/orders/(?<p2>[^/?#]+)/do/claim/?",
        "/event/$<p1>/tickets/orders/:reference/do/claim",
    ),
    (
        "/event/(?<p1>[^/?#]+)/tickets/orders/(?<p2>[^/?#]+)/claim/(?<p3>[^/?#]+)/?",
        "/event/$<p1>/tickets/orders/:reference/claim/:token/",
    ),
    ("/crowd/parties/join/(?<p1>[^/?#]+)/?", "/crowd/parties/join/:token/"),
    ("/crowd/claim/(?<p1>[^/?#]+)/?", "/crowd/claim/:token/"),
    ("/crowd/email/link/(?<p1>[^/?#]+)/?", "/crowd/email/link/:token/"),
    ("/multiverse/join/(?<p1>[^/?#]+)/?", "/multiverse/join/:token/"),
    (
        "/parley/mentions/unsubscribe/(?<p1>[^/?#]+)/?",
        "/parley/mentions/unsubscribe/:token/",
    ),
    (
        "/parley/mentions/unsubscribe/(?<p1>[^/?#]+)/do/unsubscribe/?",
        "/parley/mentions/unsubscribe/:token/do/unsubscribe",
    ),
    ("/(?![0-9a-f]{56,}(?=[/?#]|$))[A-Za-z0-9_-]{56,}(?=[/?#]|$)", "/:token"),
];

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
pub(crate) struct PosthogConfig {
    api_key: String,
    environment: String,
    host: String,
    privacy_revision: String,
    redaction_rules: Vec<(String, String)>,
    user_id: String,
}

fn setting(name: &str) -> String {
    std::env::var(name).unwrap_or_default()
}

/// Django's `identity.environment()`: staging runs production-shaped, so only `IS_STAGING` tells.
pub(crate) fn environment() -> String {
    if matches!(setting("IS_STAGING").to_lowercase().as_str(), "1" | "true" | "yes") {
        return "staging".to_owned();
    }
    let env = setting("ENV");
    if env.is_empty() { setting("APP_ENV") } else { env }
}

/// Django stores a `UUIDField` on SQLite as 32 hex digits; `str(uuid)` adds the dashes.
fn dashed(hex: &str) -> String {
    if hex.len() != 32 || !hex.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return hex.to_owned();
    }
    let mut dashed = String::with_capacity(36);
    for (index, digit) in hex.chars().enumerate() {
        if matches!(index, 8 | 12 | 16 | 20) {
            dashed.push('-');
        }
        dashed.push(digit);
    }
    dashed
}

/// The configuration for an active person whose age band allows optional features, when the
/// deployment has a `PostHog` key at all.
#[must_use]
pub(crate) fn config(user_id: i64, age_band: &str, privacy_revision: &str) -> Option<PosthogConfig> {
    let api_key = setting("POSTHOG_API_KEY");
    if api_key.is_empty() || age_band != OPTIONAL_FEATURES_BAND {
        return None;
    }
    let environment = environment();
    let distinct_id = if environment == "production" {
        user_id.to_string()
    } else {
        format!("{environment}:{user_id}")
    };
    Some(PosthogConfig {
        api_key,
        host: crate::deployment::settings().posthog_host,
        privacy_revision: dashed(privacy_revision),
        redaction_rules: REDACTION_RULES
            .iter()
            .map(|(source, replacement)| ((*source).to_owned(), (*replacement).to_owned()))
            .collect(),
        user_id: distinct_id,
        environment,
    })
}

#[derive(db::FromRow)]
struct Standing {
    is_active: bool,
    age_band: String,
    privacy_revision: String,
}

/// The revision the browser may hold consent under: the person's own when they are active and
/// 16 or older, else `off`.
async fn revision(session_key: Option<String>) -> laravel::Result<String> {
    let Some(key) = session_key else {
        return Ok("off".to_owned());
    };
    let secret = laravel::config().section::<django_session::Django>().secret_key.clone();
    let Some(user_id) = django_session::user_id(&key, &secret, &stored(laravel::now().timestamp())).await? else {
        return Ok("off".to_owned());
    };
    let row: Option<Standing> =
        db::query!("SELECT is_active, age_band, privacy_revision FROM \"user\" WHERE id = {user_id}")
            .select_one_as()
            .await?;
    Ok(match row {
        Some(row) if row.is_active && row.age_band == OPTIONAL_FEATURES_BAND => dashed(&row.privacy_revision),
        _ => "off".to_owned(),
    })
}

/// Django's `BrowserPrivacyMiddleware`, read after the handler so a write that changed the age
/// band or withdrew consent is what the cookie says.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct BrowserPrivacy;

impl Middleware for BrowserPrivacy {
    async fn handle(&self, request: Request, next: Next) -> laravel::Result<Response> {
        let current = request.cookie(COOKIE);
        let session_key = django_session::session_key(&request);
        let mut response = next.run(request).await;
        let revision = revision(session_key).await?;
        if current.as_deref() == Some(revision.as_str()) {
            return Ok(response);
        }
        // NOTE: Django falls back to `ROOT_DOMAIN`'s host name, so the cookie always names a domain.
        let domain = crate::django_cookie::session_domain().or_else(|| {
            let root = crate::deployment::settings().root_domain;
            let host = root.split(':').next().unwrap_or_default();
            (!host.is_empty()).then(|| host.to_owned())
        });
        let cookie = crate::django_cookie::header(
            COOKIE,
            &revision,
            &crate::django_cookie::Attributes {
                domain,
                secure: crate::django_cookie::secure(),
                ..crate::django_cookie::Attributes::default()
            },
        );
        if let Ok(value) = cookie.parse() {
            response.headers_mut().append("set-cookie", value);
        }
        Ok(response)
    }
}

/// Django's `redaction.safe_path` for this `URLconf`: a path whose segments are credentials (a
/// claim, offer, order or unsubscribe token) keeps its shape with the token named, never shown.
#[must_use]
pub(crate) fn safe_path(path: &str) -> String {
    const TOKEN_SEGMENTS: [(&[&str], usize, &str); 8] = [
        (&["dashboard", "unsubscribe"], 2, ":token"),
        (&["offer"], 1, ":token"),
        (&["crowd", "parties", "join"], 3, ":token"),
        (&["crowd", "claim"], 2, ":token"),
        (&["crowd", "email", "link"], 3, ":token"),
        (&["multiverse", "join"], 2, ":token"),
        (&["parley", "mentions", "unsubscribe"], 3, ":token"),
        (&["event", "*", "tickets", "orders"], 4, ":reference"),
    ];
    let mut segments: Vec<String> = path.split('/').map(str::to_owned).collect();
    // The leading slash makes an empty first segment; the route's own start at index one.
    let route: Vec<&str> = path.split('/').skip(1).collect();
    for (prefix, index, name) in TOKEN_SEGMENTS {
        let matches = prefix
            .iter()
            .zip(&route)
            .all(|(expected, actual)| *expected == "*" || expected == actual);
        if matches && route.len() > index {
            if let Some(segment) = segments.get_mut(index.saturating_add(1)) {
                name.clone_into(segment);
            }
            if prefix.first() == Some(&"event")
                && route.get(5) == Some(&"claim")
                && let Some(segment) = segments.get_mut(7)
            {
                ":token".clone_into(segment);
            }
        }
    }
    for segment in &mut segments {
        let long = segment.len() >= 56
            && segment
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_');
        let digest = segment.bytes().all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'));
        if long && !digest {
            ":token".clone_into(segment);
        }
    }
    segments.join("/")
}

/// Django's `reporting.report_exception` on `got_request_exception`: a request that ended in a
/// server error is reported to `PostHog` from a job, tagged with the account (or `anonymous`), the
/// redacted path and the environment, never building a person profile.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct ReportFaults;

impl Middleware for ReportFaults {
    async fn handle(&self, request: Request, next: Next) -> laravel::Result<Response> {
        let path = request.uri().path().to_owned();
        let session_key = django_session::session_key(&request);
        let (response, exceptions) = FAULT
            .scope(std::cell::RefCell::default(), async {
                let response = next.run(request).await;
                (response, FAULT.with(std::cell::RefCell::take))
            })
            .await;
        if response.status().is_server_error() && !crate::deployment::settings().posthog_api_key.is_empty() {
            let status = response.status().as_u16();
            // NOTE: the database may be what failed; the report is best-effort and never
            // replaces the error page.
            if let Err(error) = enqueue_fault(session_key, path, status, exceptions).await {
                tracing::warn!(%error, "Could not report an exception to PostHog");
            }
        }
        Ok(response)
    }
}

tokio::task_local! {
    /// The failure the request's error handler reported, kept for the fault report.
    static FAULT: std::cell::RefCell<Vec<crate::jobs::Exception>>;
}

/// The longest error message a report carries.
const MAX_VALUE_LENGTH: usize = 1024;

/// Keeps a failure for the request's fault report: posthog-python's `$exception_list`, the
/// raised error first and each cause after it.
pub(crate) fn keep_fault(error: &laravel::Error) {
    let name = error.type_name();
    let (module, kind) = name.rsplit_once("::").unwrap_or(("", name));
    let location = error.location();
    let exceptions = error
        .chain()
        .enumerate()
        .map(|(index, cause)| {
            let raised = index == 0;
            crate::jobs::Exception {
                module: if raised { module.to_owned() } else { String::new() },
                kind: if raised { kind.to_owned() } else { "Error".to_owned() },
                value: cause.to_string().chars().take(MAX_VALUE_LENGTH).collect(),
                file: location.filter(|_| raised).map(|at| at.file().to_owned()),
                line: location.filter(|_| raised).map(std::panic::Location::line),
            }
        })
        .collect();
    // NOTE: a failure outside a request (a job, a command) has no report to join.
    FAULT
        .try_with(|slot| *slot.borrow_mut() = exceptions)
        .unwrap_or_default();
}

async fn enqueue_fault(
    session_key: Option<String>,
    path: String,
    status: u16,
    exceptions: Vec<crate::jobs::Exception>,
) -> laravel::Result<()> {
    let now = laravel::now().timestamp();
    let user_id = match session_key {
        Some(key) => {
            let secret = laravel::config().section::<django_session::Django>().secret_key.clone();
            django_session::user_id(&key, &secret, &stored(now)).await?
        }
        None => None,
    };
    let environment = environment();
    let distinct_id = match user_id {
        Some(user_id) if environment == "production" => user_id.to_string(),
        Some(user_id) => format!("{environment}:{user_id}"),
        None => "anonymous".to_owned(),
    };
    let job = crate::jobs::Job::FaultReport {
        distinct_id,
        path: safe_path(&path),
        status,
        exceptions,
    };
    crate::write::transaction(async |_| crate::jobs::dispatch(&job).await).await
}

/// posthog-python's `$exception_list`: each error with its mechanism, a cause linked to the
/// error it caused, and the raised one's frame. Without the handler's error, the status.
fn exception_list(status: u16, exceptions: &[crate::jobs::Exception]) -> serde_json::Value {
    if exceptions.is_empty() {
        return serde_json::json!([{
            "type": "ServerError",
            "value": format!("HTTP {status}"),
            "mechanism": { "type": "generic", "handled": true, "synthetic": false, "exception_id": 0 },
        }]);
    }
    exceptions
        .iter()
        .enumerate()
        .map(|(index, exception)| {
            let mut mechanism = serde_json::Map::new();
            mechanism.insert("type".to_owned(), "generic".into());
            mechanism.insert("handled".to_owned(), true.into());
            mechanism.insert("synthetic".to_owned(), false.into());
            mechanism.insert("exception_id".to_owned(), index.into());
            if let Some(parent) = index.checked_sub(1) {
                mechanism.insert("parent_id".to_owned(), parent.into());
                mechanism.insert("source".to_owned(), "__cause__".into());
            }
            let mut entry = serde_json::Map::new();
            entry.insert("mechanism".to_owned(), mechanism.into());
            entry.insert("module".to_owned(), exception.module.clone().into());
            entry.insert("type".to_owned(), exception.kind.clone().into());
            entry.insert("value".to_owned(), exception.value.clone().into());
            if let (Some(file), Some(line)) = (&exception.file, exception.line) {
                entry.insert(
                    "stacktrace".to_owned(),
                    serde_json::json!({
                        "type": "raw",
                        "frames": [{
                            "platform": "custom",
                            "lang": "rust",
                            "filename": file,
                            "lineno": line,
                            "in_app": true,
                            "resolved": true,
                        }],
                    }),
                );
            }
            serde_json::Value::Object(entry)
        })
        .collect()
}

/// The `$exception` event Django's `capture_exception` sends: the error, its causes and where it
/// was raised, or, when the handler's error was not seen, the status it answered.
///
/// # Errors
///
/// Returns the HTTP client's error, or `PostHog`'s refusal, so the job retries.
pub(crate) async fn capture_fault(
    distinct_id: &str,
    path: &str,
    status: u16,
    exceptions: &[crate::jobs::Exception],
) -> laravel::Result<bool> {
    let settings = crate::deployment::settings();
    let (api_key, host) = (settings.posthog_api_key, settings.posthog_host);
    if api_key.is_empty() {
        return Ok(false);
    }
    let body = serde_json::json!({
        "api_key": api_key,
        "event": "$exception",
        "distinct_id": distinct_id,
        "properties": {
            "$process_person_profile": false,
            "$geoip_disable": true,
            "path": path,
            "environment": environment(),
            "$exception_list": exception_list(status, exceptions),
            "$exception_level": "error",
        },
    });
    let answer = laravel::http::client::post(format!("{}/i/v0/e/", host.trim_end_matches('/')))
        .timeout(laravel::time::SignedDuration::from_secs(10))
        .json(body)
        .await?;
    if !answer.successful() {
        return Err(laravel::Error::msg(format!(
            "PostHog refused the fault report: {}",
            answer.status().as_u16()
        )));
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_token_in_a_path_is_named_not_shown() {
        for (path, safe) in [
            ("/offer/abc123/claim/", "/offer/:token/claim/"),
            (
                "/dashboard/unsubscribe/eyJ1c2VyX2lkIjoxfQ:1t:sig/",
                "/dashboard/unsubscribe/:token/",
            ),
            ("/crowd/email/link/token/", "/crowd/email/link/:token/"),
            (
                "/event/con/tickets/orders/R-1/claim/secret/",
                "/event/con/tickets/orders/:reference/claim/:token/",
            ),
            (
                "/event/con/tickets/orders/R-1/",
                "/event/con/tickets/orders/:reference/",
            ),
            (
                "/event/ogolnopolski-konwent-fantastyki-i-gier-bachanalia/",
                "/event/ogolnopolski-konwent-fantastyki-i-gier-bachanalia/",
            ),
        ] {
            assert_eq!(safe_path(path), safe, "{path}");
        }
    }

    #[test]
    fn a_long_opaque_segment_is_a_token_but_a_digest_is_not() {
        let token = "A".repeat(64);
        let digest = "a".repeat(64);
        assert_eq!(safe_path(&format!("/x/{token}/")), "/x/:token/", "a bearer token");
        assert_eq!(
            safe_path(&format!("/x/{digest}")),
            format!("/x/{digest}"),
            "a sha256 digest stays"
        );
    }
}
