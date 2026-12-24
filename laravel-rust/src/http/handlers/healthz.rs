//! Django's `healthz` (`gates/web/django/urls.py`), which the deploy's healthcheck polls: the
//! database answers `SELECT 1`, and the verdict is kept for five seconds so that a probe storm
//! costs one query. `{"status": "ok"}`, or `{"status": "error"}` with a 503, never cached.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use laravel::db;
use laravel::http::{Json, StatusCode, header};
use laravel::prelude::*;
use serde_json::json;

/// Django's `_HEALTHZ_INTERVAL`.
const INTERVAL: Duration = Duration::from_secs(5);
/// Django's `never_cache`.
const NEVER_CACHE: &str = "max-age=0, no-cache, no-store, must-revalidate, private";

/// When the database was last asked, and whether it answered.
static LAST: Mutex<Option<(Instant, bool)>> = Mutex::new(None);

async fn database_answers() -> bool {
    let cached = LAST.lock().ok().and_then(|last| *last);
    if let Some((asked, answered)) = cached
        && asked.elapsed() < INTERVAL
    {
        return answered;
    }
    let answered = match db::query!("SELECT 1").scalar::<i64>().await {
        Ok(_) => true,
        Err(error) => {
            // NOTE: at most once per interval, the cache answers the rest.
            tracing::error!(%error, "Health check failed: database unreachable");
            false
        }
    };
    if let Ok(mut last) = LAST.lock() {
        *last = Some((Instant::now(), answered));
    }
    answered
}

pub(crate) async fn show() -> Response {
    let (status, verdict) = if database_answers().await {
        (StatusCode::OK, "ok")
    } else {
        (StatusCode::SERVICE_UNAVAILABLE, "error")
    };
    (
        status,
        [(header::CACHE_CONTROL, NEVER_CACHE)],
        Json(json!({"status": verdict})),
    )
        .into_response()
}
