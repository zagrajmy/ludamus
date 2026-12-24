//! Django's `links.analytics.log_shipping`: INFO and up shipped to `PostHog` Logs over OTLP/HTTP.
//!
//! It posts to `{POSTHOG_HOST}/i/v1/logs` with the project key as a bearer token and protobuf as
//! Django's exporter sends it, and does nothing without `POSTHOG_API_KEY`.
//!
//! Records wait in a bounded queue (Django's `BatchLogRecordProcessor`: 2048, then the newest are
//! dropped) and the `log-shipping` tick posts them in batches of 512 with a 5-second timeout, and
//! once more on shutdown. A request only ever pushes onto the queue, so a dead endpoint costs it
//! nothing. What the exporter itself logs, and what is logged while it exports, never joins the
//! queue: a failed export would otherwise feed the next one.
//!
//! Unlike Django, the request's and the job's wide events are tail-sampled before they ship
//! ([`keep`]): errors, refusals, warnings, slow requests, staff, flagged people and money always
//! go; the rest at `LOG_SAMPLE_RATE`, decided by the request id so one request's records go or stay
//! together. Standard output keeps every wide event.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

use laravel::http::client;
use laravel::prelude::*;
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use tracing::field::{Field, Visit};
use tracing_subscriber::Layer;
use tracing_subscriber::layer::Context as LayerContext;

use crate::otlp::{Record, Scalar, export_request};

/// Django's `BatchLogRecordProcessor` defaults.
const MAX_QUEUE: usize = 2048;
const MAX_BATCH: usize = 512;
/// Batches a tick posts at most, so a backlog cannot hold the tick for long.
const BATCHES_PER_TICK: usize = 4;
/// Django's `_EXPORT_TIMEOUT_SECONDS`.
const EXPORT_TIMEOUT_SECONDS: i64 = 5;
/// The targets whose records never ship: this module's own (an export failure), the wide
/// events (shipped by [`ship_event`], already sampled), and the framework's access line.
const OWN_TARGETS: [&str; 3] = ["app::log_shipping", "wide_event", "laravel::request"];
/// The header that asks for one request's wide event to be kept whatever the sample says.
pub(crate) const DEBUG_HEADER: &str = "x-debug-log";

static ENABLED: AtomicBool = AtomicBool::new(false);
/// OTLP's severity number of ERROR.
const ERROR_SEVERITY: u64 = 17;
static QUEUE: Mutex<VecDeque<Record>> = Mutex::new(VecDeque::new());
static DROPPED: AtomicU64 = AtomicU64::new(0);

tokio::task_local! {
    /// Set while a batch is posted: whatever the HTTP client logs then would feed the next export.
    static EXPORTING: ();
}

/// What the tail sampling keeps, from `LOG_SAMPLE_RATE`, `LOG_SLOW_MS`, `LOG_KEEP_USER_IDS` and
/// `LOG_KEEP_SPHERE_IDS` (checked at boot by `django_env::check`).
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Policy {
    pub(crate) sample_rate: f64,
    pub(crate) slow_ms: f64,
    pub(crate) user_ids: Vec<i64>,
    pub(crate) sphere_ids: Vec<i64>,
}

/// The default share of ordinary events kept: 1 in 20 in production, all of them elsewhere.
const PRODUCTION_SAMPLE_RATE: f64 = 0.05;
const SLOW_MS: f64 = 2000.0;

/// `LOG_SAMPLE_RATE`: a number from 0 to 1.
///
/// # Errors
///
/// What is wrong with the value, for the boot check.
pub(crate) fn parse_rate(value: &str) -> Result<f64, String> {
    value
        .trim()
        .parse::<f64>()
        .ok()
        .filter(|rate| (0.0..=1.0).contains(rate))
        .ok_or_else(|| format!("LOG_SAMPLE_RATE must be a number from 0 to 1, not `{value}`"))
}

/// `LOG_SLOW_MS`: milliseconds, a whole positive number.
///
/// # Errors
///
/// What is wrong with the value, for the boot check.
pub(crate) fn parse_slow_ms(value: &str) -> Result<f64, String> {
    value
        .trim()
        .parse::<u32>()
        .ok()
        .filter(|ms| *ms > 0)
        .map(f64::from)
        .ok_or_else(|| format!("LOG_SLOW_MS must be a whole number of milliseconds above 0, not `{value}`"))
}

/// `LOG_KEEP_USER_IDS` and `LOG_KEEP_SPHERE_IDS`: ids separated by commas.
///
/// # Errors
///
/// What is wrong with the value, for the boot check.
pub(crate) fn parse_ids(name: &str, value: &str) -> Result<Vec<i64>, String> {
    value
        .split(',')
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .map(|id| {
            id.parse::<i64>()
                .map_err(|_unparsed| format!("{name} must be ids separated by commas, not `{value}`"))
        })
        .collect()
}

#[derive(Clone, laravel::config::Section)]
struct Sampling {
    #[env("LOG_SAMPLE_RATE")]
    sample_rate: String,
    #[env("LOG_SLOW_MS")]
    slow_ms: String,
    #[env("LOG_KEEP_USER_IDS")]
    user_ids: String,
    #[env("LOG_KEEP_SPHERE_IDS")]
    sphere_ids: String,
}

impl Policy {
    /// The policy the configuration names; a value the boot check let through always parses.
    pub(crate) fn from_config() -> Self {
        let sampling = laravel::config().section::<Sampling>().clone();
        let default_rate = if crate::deployment::is_production() {
            PRODUCTION_SAMPLE_RATE
        } else {
            1.0
        };
        Self {
            sample_rate: if sampling.sample_rate.trim().is_empty() {
                default_rate
            } else {
                parse_rate(&sampling.sample_rate).unwrap_or(default_rate)
            },
            slow_ms: if sampling.slow_ms.trim().is_empty() {
                SLOW_MS
            } else {
                parse_slow_ms(&sampling.slow_ms).unwrap_or(SLOW_MS)
            },
            user_ids: parse_ids("LOG_KEEP_USER_IDS", &sampling.user_ids).unwrap_or_default(),
            sphere_ids: parse_ids("LOG_KEEP_SPHERE_IDS", &sampling.sphere_ids).unwrap_or_default(),
        }
    }
}

/// Whether a finished wide event ships, and why: the rule that kept or dropped it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Verdict {
    pub(crate) keep: bool,
    pub(crate) reason: &'static str,
    // The rate the event was kept at: 1 for a rule, the sample rate for the dice, so counts
    // scale back up in PostHog as `count / sample_rate`.
    pub(crate) sample_rate: f64,
}

const fn always(reason: &'static str) -> Verdict {
    Verdict {
        keep: true,
        reason,
        sample_rate: 1.0,
    }
}

fn flag(event: &Map<String, Value>, key: &str) -> bool {
    event.get(key).and_then(Value::as_bool) == Some(true)
}

fn number(event: &Map<String, Value>, key: &str) -> Option<f64> {
    event.get(key).and_then(Value::as_f64)
}

fn present(event: &Map<String, Value>, key: &str) -> bool {
    event
        .get(key)
        .is_some_and(|value| !value.is_null() && value.as_str() != Some(""))
}

/// The die for `id`: the first 32 bits of its SHA-256, so every record of one request or job
/// rolls the same number.
fn roll(id: &str) -> u32 {
    let digest = Sha256::digest(id.as_bytes());
    digest.first_chunk::<4>().map_or(0, |first| u32::from_be_bytes(*first))
}

/// The tail sampling rule (loggingsucks.com): decided once the request or job has finished, from
/// its finished event. `id` is the request's or the job's id.
pub(crate) fn keep(event: &Map<String, Value>, id: &str, policy: &Policy) -> Verdict {
    let status = number(event, "status").unwrap_or(0.0);
    if status >= 500.0 {
        return always("server_error");
    }
    if present(event, "error_type") || present(event, "error") || flag(event, "panic") {
        return always("error");
    }
    if event.get("outcome").and_then(Value::as_str) == Some("error") {
        return always("error");
    }
    if present(event, "job") && number(event, "attempts").is_some_and(|attempts| attempts > 1.0) {
        return always("job_retried");
    }
    if (status - 401.0).abs() < f64::EPSILON || (status - 403.0).abs() < f64::EPSILON || flag(event, "refused") {
        return always("refused");
    }
    if flag(event, "warned") {
        return always("warning");
    }
    if event.get("job").and_then(Value::as_str) == Some("fault_report") {
        return always("fault_report");
    }
    if flag(event, "money") {
        return always("money");
    }
    if number(event, "duration_ms").is_some_and(|ms| ms > policy.slow_ms) {
        return always("slow");
    }
    if flag(event, "user_staff") {
        return always("staff");
    }
    if flag(event, "debug") {
        return always("debug");
    }
    let named = |key: &str, ids: &[i64]| {
        event
            .get(key)
            .and_then(Value::as_i64)
            .is_some_and(|named_id| ids.contains(&named_id))
    };
    if named("user_id", &policy.user_ids) || named("sphere_id", &policy.sphere_ids) {
        return always("flagged");
    }
    let keep = policy.sample_rate >= 1.0 || f64::from(roll(id)) < policy.sample_rate * 4_294_967_296.0;
    Verdict {
        keep,
        reason: if keep { "sampled" } else { "sampled_out" },
        sample_rate: policy.sample_rate,
    }
}

/// Turns shipping on (a project key is configured) or off; read by the logging layer, which runs
/// where no configuration is at hand.
pub(crate) fn enable(enabled: bool) {
    ENABLED.store(enabled, Ordering::Relaxed);
}

pub(crate) fn enabled() -> bool {
    ENABLED.load(Ordering::Relaxed)
}

/// An error: a record logged at ERROR, or the finished event of a request or job that failed.
/// These are the records the sampling promises never to drop.
fn is_error(record: &Record) -> bool {
    record.severity_number >= ERROR_SEVERITY
        || record.attributes.iter().any(|(key, value)| {
            key == "keep_reason"
                && matches!(value, Scalar::Text(reason) if reason == "server_error" || reason == "error")
        })
}

/// Makes room in a full queue for an error by giving up the oldest record that is not one.
/// False when the queue holds nothing but errors.
fn make_room(queue: &mut VecDeque<Record>) -> bool {
    let Some(spare) = queue.iter().position(|held| !is_error(held)) else {
        return false;
    };
    drop(queue.remove(spare));
    true
}

/// Queues records for the next tick. Past the queue's bound the newest are dropped and counted,
/// except an error, which takes the place of the oldest record that is not one.
pub(crate) fn enqueue(records: impl IntoIterator<Item = Record>) {
    if !enabled() {
        return;
    }
    let Ok(mut queue) = QUEUE.lock() else {
        return;
    };
    for record in records {
        if queue.len() < MAX_QUEUE {
            queue.push_back(record);
            continue;
        }
        DROPPED.fetch_add(1, Ordering::Relaxed);
        if is_error(&record) && make_room(&mut queue) {
            queue.push_back(record);
        }
    }
}

/// The errors of a batch `PostHog` did not take go back to the head of the queue, oldest first,
/// for the next tick; within the queue's bound, as [`enqueue`] keeps it.
fn keep_errors(batch: Vec<Record>) {
    let Ok(mut queue) = QUEUE.lock() else {
        return;
    };
    for record in batch.into_iter().rev().filter(is_error) {
        if queue.len() < MAX_QUEUE || make_room(&mut queue) {
            queue.push_front(record);
        } else {
            DROPPED.fetch_add(1, Ordering::Relaxed);
        }
    }
}

/// The wall clock, not the application's: the logging layer runs where no application is.
fn now_nanos() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |since| u64::try_from(since.as_nanos()).unwrap_or(u64::MAX))
}

/// Django's `short_name`: the logger's last two segments, `app::http::handlers::enroll` as
/// `handlers::enroll`.
fn short_name(target: &str) -> String {
    let parts: Vec<&str> = target.rsplitn(3, "::").collect();
    parts.iter().take(2).rev().copied().collect::<Vec<_>>().join("::")
}

/// A JSON value as Django's exporter keeps it: scalars, strings redacted; `None` and the rest
/// dropped.
fn scalar(value: &Value) -> Option<Scalar> {
    match value {
        Value::String(text) => Some(Scalar::Text(crate::analytics::safe_path(text))),
        Value::Bool(flag) => Some(Scalar::Bool(*flag)),
        Value::Number(number) => number
            .as_i64()
            .map(Scalar::Int)
            .or_else(|| number.as_f64().map(Scalar::Float)),
        Value::Null | Value::Array(_) | Value::Object(_) => None,
    }
}

/// A finished wide event (`wide_event` or `job_event`) as one INFO record.
pub(crate) fn event_record(logger: &str, message: &str, event: &Map<String, Value>) -> Record {
    let now = now_nanos();
    Record {
        scope: logger.to_owned(),
        time_unix_nano: now,
        observed_time_unix_nano: now,
        severity_number: 9,
        severity_text: "INFO",
        body: crate::analytics::safe_path(message),
        attributes: event
            .iter()
            .filter_map(|(key, value)| scalar(value).map(|kept| (key.clone(), kept)))
            .collect(),
    }
}

/// Django's `_SEVERITIES`.
const fn severity(level: tracing::Level) -> (u64, &'static str) {
    match level {
        tracing::Level::ERROR => (ERROR_SEVERITY, "ERROR"),
        tracing::Level::WARN => (13, "WARNING"),
        tracing::Level::INFO => (9, "INFO"),
        tracing::Level::DEBUG => (5, "DEBUG"),
        tracing::Level::TRACE => (1, "TRACE"),
    }
}

#[derive(Default)]
struct Fields {
    message: String,
    attributes: Vec<(String, Scalar)>,
}

impl Visit for Fields {
    fn record_str(&mut self, field: &Field, value: &str) {
        if field.name() == "message" {
            value.clone_into(&mut self.message);
        } else {
            self.attributes.push((
                field.name().to_owned(),
                Scalar::Text(crate::analytics::safe_path(value)),
            ));
        }
    }

    fn record_i64(&mut self, field: &Field, value: i64) {
        self.attributes.push((field.name().to_owned(), Scalar::Int(value)));
    }

    fn record_u64(&mut self, field: &Field, value: u64) {
        self.attributes.push((
            field.name().to_owned(),
            Scalar::Int(i64::try_from(value).unwrap_or(i64::MAX)),
        ));
    }

    fn record_f64(&mut self, field: &Field, value: f64) {
        self.attributes.push((field.name().to_owned(), Scalar::Float(value)));
    }

    fn record_bool(&mut self, field: &Field, value: bool) {
        self.attributes.push((field.name().to_owned(), Scalar::Bool(value)));
    }

    fn record_debug(&mut self, field: &Field, value: &dyn std::fmt::Debug) {
        self.record_str(field, &format!("{value:?}"));
    }
}

/// The logging layer: every INFO-and-up record outside the wide events. Inside a request or a job
/// it waits for that one's sampling verdict (`wide_event`), and a warning or error there keeps
/// the wide event; anywhere else it is queued at once.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct ShippingLayer;

impl<S: tracing::Subscriber> Layer<S> for ShippingLayer {
    fn on_event(&self, event: &tracing::Event<'_>, _context: LayerContext<'_, S>) {
        let metadata = event.metadata();
        if !enabled()
            || *metadata.level() > tracing::Level::INFO
            || OWN_TARGETS.iter().any(|own| metadata.target().starts_with(own))
            || EXPORTING.try_with(|()| ()).is_ok()
        {
            return;
        }
        let mut fields = Fields::default();
        event.record(&mut fields);
        let (severity_number, severity_text) = severity(*metadata.level());
        let now = now_nanos();
        let record = Record {
            scope: short_name(metadata.target()),
            time_unix_nano: now,
            observed_time_unix_nano: now,
            severity_number,
            severity_text,
            body: crate::analytics::safe_path(&fields.message),
            attributes: fields.attributes,
        };
        let warned = *metadata.level() <= tracing::Level::WARN;
        if let Some(record) = crate::wide_event::hold(record, warned) {
            enqueue([record]);
        }
    }
}

fn instance_id() -> &'static str {
    static ID: OnceLock<String> = OnceLock::new();
    ID.get_or_init(|| laravel::str::uuid().to_string())
}

/// Django's `Resource.create(...)`, the SDK's own keys included.
fn resource() -> Vec<(&'static str, Scalar)> {
    vec![
        ("telemetry.sdk.language", Scalar::Text("rust".to_owned())),
        ("telemetry.sdk.name", Scalar::Text("zagrajmy-rust".to_owned())),
        (
            "telemetry.sdk.version",
            Scalar::Text(env!("CARGO_PKG_VERSION").to_owned()),
        ),
        ("service.instance.id", Scalar::Text(instance_id().to_owned())),
        ("service.name", Scalar::Text("ludamus".to_owned())),
        ("service.version", Scalar::Text(crate::deployment::commit())),
        ("deployment.environment", Scalar::Text(crate::analytics::environment())),
    ]
}

fn take_batch() -> Vec<Record> {
    QUEUE.lock().map_or_else(
        |_poisoned| Vec::new(),
        |mut queue| {
            let count = queue.len().min(MAX_BATCH);
            queue.drain(..count).collect()
        },
    )
}

async fn export(batch: &[Record]) -> Result<(), String> {
    let deployment = crate::deployment::settings();
    let body = export_request(&resource(), batch);
    let answer = client::post(format!("{}/i/v1/logs", deployment.posthog_host.trim_end_matches('/')))
        .timeout(EXPORT_TIMEOUT_SECONDS.seconds())
        .header("authorization", format!("Bearer {}", deployment.posthog_api_key))
        .body(body, "application/x-protobuf")
        .await
        .map_err(|error| error.to_string())?;
    if answer.successful() {
        Ok(())
    } else {
        Err(format!("PostHog answered {}", answer.status().as_u16()))
    }
}

/// The exporter: posts what the queue holds, a batch at a time. Of a failed batch the errors
/// are kept for the next tick and the rest is dropped, as Django's processor drops it.
///
/// # Errors
///
/// Never: an export failure is written to the server's own log, not returned, so the tick keeps
/// running.
pub async fn tick() -> laravel::Result<()> {
    if !enabled() {
        return Ok(());
    }
    for _ in 0..BATCHES_PER_TICK {
        let batch = take_batch();
        if batch.is_empty() {
            break;
        }
        if let Err(error) = EXPORTING.scope((), export(&batch)).await {
            tracing::warn!(records = batch.len(), error, "log export to PostHog failed");
            keep_errors(batch);
            // The next tick tries again; another batch now would only fail the same way.
            break;
        }
    }
    let dropped = DROPPED.swap(0, Ordering::Relaxed);
    if dropped > 0 {
        tracing::warn!(dropped, "log records dropped: the export queue was full");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn policy(sample_rate: f64) -> Policy {
        Policy {
            sample_rate,
            slow_ms: 2000.0,
            user_ids: vec![7],
            sphere_ids: vec![9],
        }
    }

    fn event(fields: &Value) -> Map<String, Value> {
        let mut event = json!({"status": 200, "duration_ms": 12.0, "outcome": "success", "user_id": 1, "sphere_id": 1})
            .as_object()
            .cloned()
            .unwrap_or_default();
        if let Some(extra) = fields.as_object() {
            event.extend(extra.clone());
        }
        event
    }

    /// Every failure an event can carry, and the rates that would drop anything else.
    #[test]
    fn no_error_is_ever_dropped_at_any_rate() {
        let failures = [
            json!({"status": 500}),
            json!({"status": 503, "outcome": "error"}),
            json!({"error_type": "DatabaseError"}),
            json!({"panic": true}),
            json!({"job": "mail", "outcome": "error", "error": "smtp refused", "status": null}),
            json!({"job": "mail", "attempts": 3}),
            json!({"status": 401}),
            json!({"status": 403}),
            json!({"status": 400, "refused": true}),
            json!({"warned": true}),
            json!({"job": "fault_report"}),
        ];
        for rate in [0.0, 0.000_001, 0.05, 0.5, 1.0] {
            for (index, failure) in failures.iter().enumerate() {
                for id in ["a", "b", "c", "request-1", "request-2"] {
                    let verdict = keep(&event(failure), id, &policy(rate));
                    assert!(verdict.keep, "failure {index} dropped at rate {rate}: {failure}");
                    assert!((verdict.sample_rate - 1.0).abs() < f64::EPSILON);
                }
            }
        }
    }

    #[test]
    fn slow_staff_debug_flagged_and_money_are_always_kept() {
        for (fields, reason) in [
            (json!({"duration_ms": 2500.0}), "slow"),
            (json!({"user_staff": true}), "staff"),
            (json!({"debug": true}), "debug"),
            (json!({"user_id": 7}), "flagged"),
            (json!({"sphere_id": 9}), "flagged"),
            (json!({"money": true}), "money"),
        ] {
            assert_eq!(keep(&event(&fields), "x", &policy(0.0)), always(reason));
        }
    }

    #[test]
    fn the_rest_is_kept_at_the_rate_by_request_id() {
        let ordinary = event(&json!({}));
        assert!(
            !keep(&ordinary, "x", &policy(0.0)).keep,
            "rate 0 keeps nothing ordinary"
        );
        assert!(keep(&ordinary, "x", &policy(1.0)).keep);
        let kept = (0..10_000)
            .filter(|n| keep(&ordinary, &format!("request-{n}"), &policy(0.05)).keep)
            .count();
        assert!((400..=600).contains(&kept), "about 1 in 20 kept: {kept}");
        let first = keep(&ordinary, "request-42", &policy(0.05));
        assert_eq!(
            first,
            keep(&ordinary, "request-42", &policy(0.05)),
            "one request, one verdict"
        );
        assert!(
            (first.sample_rate - 0.05).abs() < f64::EPSILON,
            "carries the rate it was kept at"
        );
    }

    #[test]
    fn malformed_settings_are_refused() {
        assert!(parse_rate("1.5").is_err());
        assert!(parse_rate("lots").is_err());
        assert_eq!(parse_rate(" 0.1 "), Ok(0.1));
        assert!(parse_slow_ms("0").is_err());
        assert!(parse_slow_ms("-5").is_err());
        assert!(parse_ids("LOG_KEEP_USER_IDS", "1, x").is_err());
        assert_eq!(parse_ids("LOG_KEEP_USER_IDS", "1, 2,"), Ok(vec![1, 2]));
    }

    fn finished(reason: &str) -> Record {
        event_record(
            "wide_event",
            "GET /",
            &json!({"keep_reason": reason}).as_object().cloned().unwrap_or_default(),
        )
    }

    #[test]
    fn a_full_queue_gives_up_an_ordinary_record_for_an_error_and_never_an_error() {
        assert!(is_error(&finished("server_error")), "a failed request");
        assert!(is_error(&finished("error")), "a failed job");
        assert!(!is_error(&finished("sampled")), "an ordinary request");

        let mut queue: VecDeque<Record> = [finished("error"), finished("sampled"), finished("slow")].into();
        assert!(make_room(&mut queue), "there is a record to give up");
        let kept: Vec<bool> = queue.iter().map(is_error).collect();
        assert_eq!(kept, [true, false], "the oldest ordinary record went, the error stayed");

        let mut errors: VecDeque<Record> = [finished("error"), finished("server_error")].into();
        assert!(!make_room(&mut errors), "errors are not given up for one another");
        assert_eq!(errors.len(), 2);
    }

    #[test]
    fn a_logger_reads_as_its_last_two_segments() {
        assert_eq!(short_name("app::http::handlers::enroll"), "handlers::enroll");
        assert_eq!(short_name("wide_event"), "wide_event");
    }

    #[test]
    fn only_scalars_ship_and_strings_are_redacted() {
        let token = "A".repeat(64);
        let record = event_record(
            "wide_event",
            "GET /",
            &json!({"path": format!("/crowd/claim/{token}/"), "user_id": null, "nested": {"a": 1}, "n": 3, "f": 1.5, "b": true})
                .as_object()
                .cloned()
                .unwrap_or_default(),
        );
        let keys: Vec<&str> = record.attributes.iter().map(|(key, _)| key.as_str()).collect();
        assert_eq!(
            keys,
            ["path", "n", "f", "b"],
            "in the event's order, as Django's extra= keeps it"
        );
        assert_eq!(
            record.attributes.first().map(|(_, value)| value.clone()),
            Some(Scalar::Text("/crowd/claim/:token/".to_owned()))
        );
    }
}
