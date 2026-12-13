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
fn environment() -> String {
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
        host: setting("POSTHOG_HOST"),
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
        let domain = setting("SESSION_COOKIE_DOMAIN");
        let domain = if domain.is_empty() {
            String::new()
        } else {
            format!("; Domain={domain}")
        };
        let secure = if setting("SESSION_COOKIE_SECURE").eq_ignore_ascii_case("true") {
            "; Secure"
        } else {
            ""
        };
        let cookie = format!("{COOKIE}={revision}; Path=/; SameSite=Lax{domain}{secure}");
        if let Ok(value) = cookie.parse() {
            response.headers_mut().append("set-cookie", value);
        }
        Ok(response)
    }
}
