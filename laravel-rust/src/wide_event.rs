//! Django's `WideEventMiddleware` (`inits/wide_event.py`): one context-rich event per request —
//! who, on which sphere, which route, how long, how many queries, and if it failed, what kind —
//! instead of a trail of narration. In production it is one JSON line on stdout in the shape
//! Django's `JsonFormatter` writes (`ts`, `level`, `logger`, `message`, then every field at the top
//! level), so the queries Coolify and the dashboards run on Django's lines keep working; elsewhere
//! it is a log line for a person.
//!
//! [`job`] writes the same kind of event for each job run.

use std::cell::Cell;
use std::io::Write as _;
use std::sync::{Arc, Mutex, Once};

use laravel::http::{Middleware, Next};
use laravel::prelude::*;
use serde_json::{Map, Value, json};

/// What a handler learns about the request that the middleware cannot see: the sphere and the
/// person, filled in by `Context::load`.
#[derive(Debug, Clone, Default)]
pub(crate) struct Annotations(Arc<Mutex<Map<String, Value>>>);

impl Annotations {
    pub(crate) fn set(&self, key: &str, value: impl Into<Value>) {
        if let Ok(mut fields) = self.0.lock() {
            fields.insert(key.to_owned(), value.into());
        }
    }
}

/// Adds a field to the event of the request `request` belongs to.
pub(crate) fn annotate(request: &Request, key: &str, value: impl Into<Value>) {
    if let Some(annotations) = request.extension::<Annotations>() {
        annotations.set(key, value);
    }
}

#[derive(Debug, Default)]
struct Meter {
    queries: Cell<u64>,
    micros: Cell<u64>,
}

tokio::task_local! {
    static METER: Meter;
}

static LISTENING: Once = Once::new();

/// Django's `_QueryMeter`: every query the request's task runs, counted and timed.
fn listen() {
    LISTENING.call_once(|| {
        laravel::db::listen(|query| {
            let micros = u64::try_from(query.elapsed.as_micros()).unwrap_or(u64::MAX);
            // NOTE: a query outside a request (a job, a tick) has no meter to count it.
            METER
                .try_with(|meter| {
                    meter.queries.set(meter.queries.get().saturating_add(1));
                    meter.micros.set(meter.micros.get().saturating_add(micros));
                })
                .unwrap_or_default();
        });
    });
}

/// Django's `SKIPPED_PREFIXES`: static files and the health check say nothing.
const SKIPPED: [&str; 3] = ["/static/", "/build/", "/healthz/"];

/// The outermost middleware: the clock covers the whole stack.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct WideEvent;

impl Middleware for WideEvent {
    async fn handle(&self, mut request: Request, next: Next) -> laravel::Result<Response> {
        let path = request.uri().path().to_owned();
        if SKIPPED.iter().any(|prefix| path.starts_with(prefix)) || path == "/up" {
            return Ok(next.run(request).await);
        }
        listen();
        let annotations = Annotations::default();
        request.extensions_mut().insert(annotations.clone());
        let mut event = Map::new();
        // Cloudflare stamps every proxied request; its id is what the edge's error page shows.
        let ray = request
            .header("cf-ray")
            .map_or_else(|| laravel::str::uuid().simple().to_string(), str::to_owned);
        event.insert("ray_id".to_owned(), json!(ray));
        event.insert("request_id".to_owned(), json!(request.id()));
        event.insert("environment".to_owned(), json!(crate::analytics::environment()));
        event.insert("commit".to_owned(), json!(crate::deployment::commit()));
        event.insert("worker".to_owned(), json!(std::process::id()));
        let method = request.method().as_str().to_owned();
        let safe_path = crate::analytics::safe_path(&path);
        event.insert("method".to_owned(), json!(method));
        event.insert("path".to_owned(), json!(safe_path));
        event.insert("htmx".to_owned(), json!(request.header("hx-request") == Some("true")));
        let started = std::time::Instant::now();
        let (response, queries, micros) = METER
            .scope(Meter::default(), async {
                let response = next.run(request).await;
                METER.with(|meter| (response, meter.queries.get(), meter.micros.get()))
            })
            .await;
        let elapsed = started.elapsed().as_micros();
        event.insert("duration_ms".to_owned(), json!(tenths(elapsed)));
        event.insert("db_queries".to_owned(), json!(queries));
        event.insert("db_ms".to_owned(), json!(tenths(u128::from(micros))));
        let status = response.status().as_u16();
        event.insert("status".to_owned(), json!(status));
        event.insert(
            "outcome".to_owned(),
            json!(if response.status().is_server_error() {
                "error"
            } else {
                "success"
            }),
        );
        if let Ok(fields) = annotations.0.lock() {
            for (key, value) in fields.iter() {
                event.insert(key.clone(), value.clone());
            }
        }
        for key in ["route", "view", "language", "sphere_id", "user_id"] {
            event.entry(key.to_owned()).or_insert(Value::Null);
        }
        if response.status().is_server_error() {
            // NOTE: the type only, as Django logs it: a message can echo the value that failed.
            event.entry("error_type".to_owned()).or_insert(json!("ServerError"));
        }
        let message = format!("{method} {safe_path} {status} {}ms", tenths(elapsed));
        emit("wide_event", &message, event);
        Ok(response)
    }
}

/// Notes the matched route, which only exists once routing has run: Django's `route` (the
/// pattern) and `view` (the handler).
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct NoteRoute;

impl Middleware for NoteRoute {
    async fn handle(&self, request: Request, next: Next) -> laravel::Result<Response> {
        if let Some(route) = request.current_route() {
            annotate(&request, "route", route.uri());
            annotate(&request, "view", route.handler());
        }
        Ok(next.run(request).await)
    }
}

/// Microseconds as milliseconds to one decimal, as Django rounds them.
fn tenths(micros: u128) -> f64 {
    let tenths = u32::try_from(micros.saturating_add(50) / 100).unwrap_or(u32::MAX);
    f64::from(tenths) / 10.0
}

/// One event: Django's JSON line in production, a log line elsewhere.
fn emit(logger: &str, message: &str, fields: Map<String, Value>) {
    if crate::deployment::is_production() {
        let mut line = Map::new();
        line.insert("ts".to_owned(), json!(laravel::time::Timestamp::now().to_string()));
        line.insert("level".to_owned(), json!("INFO"));
        line.insert("logger".to_owned(), json!(logger));
        line.insert("message".to_owned(), json!(message));
        line.extend(fields);
        let mut stdout = std::io::stdout().lock();
        drop(writeln!(stdout, "{}", Value::Object(line)));
    } else {
        let fields = Value::Object(fields);
        tracing::info!(target: "wide_event", %fields, "{message}");
    }
}

/// The event for one job run: its kind, how it ended, how long it took and how many attempts.
pub(crate) fn job(kind: &str, attempts: i64, elapsed: std::time::Duration, error: Option<&str>) {
    let outcome = if error.is_some() { "error" } else { "success" };
    let elapsed = elapsed.as_micros();
    let mut event = Map::new();
    event.insert("environment".to_owned(), json!(crate::analytics::environment()));
    event.insert("commit".to_owned(), json!(crate::deployment::commit()));
    event.insert("worker".to_owned(), json!(std::process::id()));
    event.insert("job".to_owned(), json!(kind));
    event.insert("outcome".to_owned(), json!(outcome));
    event.insert("attempts".to_owned(), json!(attempts));
    event.insert("duration_ms".to_owned(), json!(tenths(elapsed)));
    event.insert("error".to_owned(), json!(error));
    emit(
        "job_event",
        &format!("job {kind} {outcome} {}ms", tenths(elapsed)),
        event,
    );
}
