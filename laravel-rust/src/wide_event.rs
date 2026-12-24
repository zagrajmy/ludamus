//! Django's `WideEventMiddleware` (`inits/wide_event.py`): one context-rich event per request —
//! who, on which sphere, which route, how long, how many queries, and if it failed, what kind —
//! instead of a trail of narration. In production it is one JSON line on stdout in the shape
//! Django's `JsonFormatter` writes (`ts`, `level`, `logger`, `message`, then every field at the top
//! level), so the queries Coolify and the dashboards run on Django's lines keep working; elsewhere
//! it is a log line for a person.
//!
//! [`job`] writes the same kind of event for each job run, and [`command`] one for each console
//! command. Code deeper than the handler adds its facts with [`note!`](crate::note) instead of a
//! log line of its own. Once the event is finished it is tail-sampled for `PostHog`
//! (`crate::log_shipping::keep`), with the records logged while it ran; standard output keeps
//! every event.

use std::cell::{Cell, RefCell};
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

/// The event under construction for the request or job this task serves, as Django's
/// `_event` context variable holds it: its queries, the facts code added on the way, and the
/// records logged meanwhile, which ship or not with the event.
#[derive(Debug, Default)]
pub(crate) struct Meter {
    queries: Cell<u64>,
    micros: Cell<u64>,
    fields: RefCell<Map<String, Value>>,
    actions: RefCell<Vec<String>>,
    warned: Cell<bool>,
    records: RefCell<Vec<crate::otlp::Record>>,
}

tokio::task_local! {
    static METER: Meter;
}

/// Adds a fact to the running request's or job's event; `false` when none is running.
pub(crate) fn add(key: &str, value: impl Into<Value>) -> bool {
    let value = value.into();
    METER
        .try_with(|meter| {
            meter.fields.borrow_mut().insert(key.to_owned(), value);
        })
        .is_ok()
}

/// Names what the running request or job did (the message a log line would have carried); the
/// event lists them in order as `actions`. `false` when none is running.
pub(crate) fn act(action: &str) -> bool {
    METER
        .try_with(|meter| meter.actions.borrow_mut().push(action.to_owned()))
        .is_ok()
}

/// Keeps a record logged while a request or job runs, to ship with its event's verdict; a warning
/// or worse keeps the event. Gives the record back when no event is running.
pub(crate) fn hold(record: crate::otlp::Record, warned: bool) -> Option<crate::otlp::Record> {
    let mut record = Some(record);
    let held = METER.try_with(|meter| {
        if warned {
            meter.warned.set(true);
        }
        if let Some(record) = record.take() {
            meter.records.borrow_mut().push(record);
        }
    });
    if held.is_err() { record } else { None }
}

/// Facts for the running request's or job's wide event, in `tracing`'s field syntax.
///
/// What happened comes last: `note!(order_id, tickets = n, "ticket order paid")`. Outside a
/// request or job (a tick, a command's setup) it is an INFO line, so nothing is lost.
#[macro_export]
macro_rules! note {
    (@munch [$($done:tt)*] [$($all:tt)*] $message:literal $(,)?) => {{
        if $crate::wide_event::act($message) {
            $($done)*
        } else {
            ::tracing::info!($($all)*);
        }
    }};
    (@munch [$($done:tt)*] [$($all:tt)*] $key:ident = % $value:expr, $($rest:tt)+) => {
        $crate::note!(@munch [$($done)* $crate::wide_event::add(stringify!($key), ($value).to_string());] [$($all)*] $($rest)+)
    };
    (@munch [$($done:tt)*] [$($all:tt)*] $key:ident = ? $value:expr, $($rest:tt)+) => {
        $crate::note!(@munch [$($done)* $crate::wide_event::add(stringify!($key), format!("{:?}", $value));] [$($all)*] $($rest)+)
    };
    (@munch [$($done:tt)*] [$($all:tt)*] $key:ident = $value:expr, $($rest:tt)+) => {
        $crate::note!(@munch [$($done)* $crate::wide_event::add(stringify!($key), ::serde_json::json!($value));] [$($all)*] $($rest)+)
    };
    (@munch [$($done:tt)*] [$($all:tt)*] % $key:ident, $($rest:tt)+) => {
        $crate::note!(@munch [$($done)* $crate::wide_event::add(stringify!($key), $key.to_string());] [$($all)*] $($rest)+)
    };
    (@munch [$($done:tt)*] [$($all:tt)*] ? $key:ident, $($rest:tt)+) => {
        $crate::note!(@munch [$($done)* $crate::wide_event::add(stringify!($key), format!("{:?}", $key));] [$($all)*] $($rest)+)
    };
    (@munch [$($done:tt)*] [$($all:tt)*] $key:ident, $($rest:tt)+) => {
        $crate::note!(@munch [$($done)* $crate::wide_event::add(stringify!($key), ::serde_json::json!($key));] [$($all)*] $($rest)+)
    };
    ($($all:tt)+) => {
        $crate::note!(@munch [] [$($all)+] $($all)+)
    };
}

/// Runs `work` with an event of its own under construction, and hands the meter back with its
/// output: a job's or a command's facts and held records.
pub(crate) async fn scoped<T>(work: impl Future<Output = T>) -> (T, Meter) {
    listen();
    METER
        .scope(Meter::default(), async {
            let output = work.await;
            (output, METER.with(Meter::drain))
        })
        .await
}

impl Meter {
    fn drain(&self) -> Self {
        Self {
            queries: Cell::new(self.queries.get()),
            micros: Cell::new(self.micros.get()),
            fields: RefCell::new(self.fields.take()),
            actions: RefCell::new(self.actions.take()),
            warned: Cell::new(self.warned.get()),
            records: RefCell::new(self.records.take()),
        }
    }

    /// Folds what code added while the work ran into its event.
    fn fold_into(self, event: &mut Map<String, Value>) -> Vec<crate::otlp::Record> {
        for (key, value) in self.fields.take() {
            event.entry(key).or_insert(value);
        }
        let actions = self.actions.take();
        if !actions.is_empty() {
            event.insert("actions".to_owned(), json!(actions.join("; ")));
        }
        if self.warned.get() {
            event.insert("warned".to_owned(), json!(true));
        }
        self.records.take()
    }
}

/// The end of a request's or job's event: sampled for `PostHog`, written to standard output
/// whatever the verdict, and shipped with its held records when kept.
fn finish(logger: &str, message: &str, mut event: Map<String, Value>, id: &str, held: Vec<crate::otlp::Record>) {
    let verdict = crate::log_shipping::keep(&event, id, &crate::log_shipping::Policy::from_config());
    event.insert("sample_rate".to_owned(), json!(verdict.sample_rate));
    event.insert("keep_reason".to_owned(), json!(verdict.reason));
    if verdict.keep && crate::log_shipping::enabled() {
        let record = crate::log_shipping::event_record(logger, message, &event);
        crate::log_shipping::enqueue(held.into_iter().chain([record]));
    }
    emit(logger, message, event);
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
        // Cloudflare stamps every proxied request; its id is what the edge's error page shows.
        let ray = request
            .header("cf-ray")
            .map_or_else(|| laravel::str::uuid().simple().to_string(), str::to_owned);
        let mut event = Map::new();
        event.insert("ray_id".to_owned(), json!(ray));
        event.extend(base());
        event.insert("request_id".to_owned(), json!(request.id()));
        // NOTE: the die every record of this request rolls; the ray id when the framework gave none.
        let request_id = request.id().map_or_else(|| ray.clone(), str::to_owned);
        if request
            .header(crate::log_shipping::DEBUG_HEADER)
            .is_some_and(|value| !value.is_empty())
        {
            event.insert("debug".to_owned(), json!(true));
        }
        let method = request.method().as_str().to_owned();
        let safe_path = crate::analytics::safe_path(&path);
        event.insert("method".to_owned(), json!(method));
        event.insert("path".to_owned(), json!(safe_path));
        event.insert("htmx".to_owned(), json!(request.header("hx-request") == Some("true")));
        let started = std::time::Instant::now();
        let (response, meter) = scoped(next.run(request)).await;
        let (queries, micros) = (meter.queries.get(), meter.micros.get());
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
        let held = meter.fold_into(&mut event);
        for key in ["route", "view", "language", "sphere_id", "user_id"] {
            event.entry(key.to_owned()).or_insert(Value::Null);
        }
        if response.status().is_server_error() {
            // NOTE: the type only, as Django logs it: a message can echo the value that failed.
            event.entry("error_type".to_owned()).or_insert(json!("ServerError"));
        }
        let message = format!("{method} {safe_path} {status} {}ms", tenths(elapsed));
        finish("wide_event", &message, event, &request_id, held);
        Ok(response)
    }
}

/// Notes the matched route, which only exists once routing has run: Django's `route` (the
/// pattern) and `view` (the handler).
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct NoteRoute;

impl Middleware for NoteRoute {
    async fn handle(&self, request: Request, next: Next) -> laravel::Result<Response> {
        // NOTE: Django names no route or view for a path none matches.
        if let Some(route) = request
            .current_route()
            .filter(|route| !route.uri().contains("{fallback}"))
        {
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

/// What every event carries about where it ran: the deployment, the build, the host and the
/// process.
fn base() -> Map<String, Value> {
    let mut event = Map::new();
    event.insert("environment".to_owned(), json!(crate::analytics::environment()));
    event.insert("commit".to_owned(), json!(crate::deployment::commit()));
    event.insert("worker".to_owned(), json!(std::process::id()));
    event.insert("version".to_owned(), json!(env!("CARGO_PKG_VERSION")));
    event.insert(
        "instance".to_owned(),
        json!(std::env::var("HOSTNAME").unwrap_or_default()),
    );
    event
}

/// How a job run went, for its event.
#[derive(Debug)]
pub(crate) struct JobRun<'a> {
    pub(crate) id: i64,
    pub(crate) kind: &'a str,
    pub(crate) attempts: i64,
    pub(crate) elapsed: std::time::Duration,
    pub(crate) error: Option<&'a str>,
}

/// The event for one job run: its kind, how it ended, how long it took, how many attempts, and
/// what the job noted on the way.
pub(crate) fn job(run: &JobRun<'_>, meter: Meter) {
    let outcome = if run.error.is_some() { "error" } else { "success" };
    let elapsed = run.elapsed.as_micros();
    let mut event = base();
    event.insert("job".to_owned(), json!(run.kind));
    event.insert("job_id".to_owned(), json!(run.id));
    event.insert("outcome".to_owned(), json!(outcome));
    event.insert("attempts".to_owned(), json!(run.attempts));
    event.insert("duration_ms".to_owned(), json!(tenths(elapsed)));
    event.insert("db_queries".to_owned(), json!(meter.queries.get()));
    event.insert("db_ms".to_owned(), json!(tenths(u128::from(meter.micros.get()))));
    event.insert("error".to_owned(), json!(run.error));
    if run.kind == "stripe_refund" {
        event.insert("money".to_owned(), json!(true));
    }
    let held = meter.fold_into(&mut event);
    finish(
        "job_event",
        &format!("job {} {outcome} {}ms", run.kind, tenths(elapsed)),
        event,
        &format!("job-{}", run.id),
        held,
    );
}

/// The event for one console command: its name, how it ended and what it noted.
pub(crate) fn command(name: &str, elapsed: std::time::Duration, error: Option<&str>, meter: Meter) {
    let outcome = if error.is_some() { "error" } else { "success" };
    let elapsed = elapsed.as_micros();
    let mut event = base();
    event.insert("command".to_owned(), json!(name));
    event.insert("outcome".to_owned(), json!(outcome));
    event.insert("duration_ms".to_owned(), json!(tenths(elapsed)));
    event.insert("error".to_owned(), json!(error));
    let held = meter.fold_into(&mut event);
    finish(
        "command_event",
        &format!("command {name} {outcome} {}ms", tenths(elapsed)),
        event,
        &laravel::str::uuid().to_string(),
        held,
    );
}
