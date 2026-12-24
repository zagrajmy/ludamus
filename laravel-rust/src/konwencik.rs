//! Django's Konwencik agenda export (`mills/konwencik.py` over `links/google_sheets.py`): the
//! whole tab Konwencik reads, rebuilt from the event's current schedule.
//!
//! A run claims the lock held in the integration's settings blob, builds the rows, replaces
//! the tab through the connection's service account, then clears the lock and records the
//! outcome as `last_run_json`. The call to Google happens with no transaction open: the panel's
//! "Export now" queues it as a job and waits for what it ended with, and the periodic sweep
//! (Django's `konwencik_export_tick`, and the `export_konwencik` command) runs every
//! sync-enabled export of an event that is not long finished.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::task::Poll;

use laravel::db;
use laravel::http::client;
use laravel::time::tz::TimeZone;
use laravel::time::{SignedDuration, Timestamp, ToSpan};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::google;
use crate::http::context::{parse_stored, stored};
use crate::http::handlers::panel_konwencik::{KONWENCIK, Settings};
use crate::job_outcomes::Outcomes;
use crate::percent;
use crate::stamp::Stamp;
use crate::write;

/// Django's `TIME_ZONE`, the zone Konwencik's days and its one-midnight rule are read in.
pub(crate) const ZONE: &str = "Europe/Warsaw";
/// Django's `SHEETS_WRITE_SCOPES`.
const SCOPES: [&str; 1] = ["https://www.googleapis.com/auth/spreadsheets"];
/// Konwencik's column order: the machine key of row 1 and their own label of row 2, which is
/// part of their format and never translated.
const COLUMNS: [(&str, &str); 14] = [
    ("id", "Id"),
    ("day", "Dzień"),
    ("start", "Start"),
    ("end", "Koniec"),
    ("title", "Tytuł"),
    ("description", "Opis"),
    ("speaker", "Prowadzący"),
    ("room", "Sala"),
    ("room_position", "Sala - stanowisko"),
    ("block", "Blok"),
    ("type", "Rodzaj programu"),
    ("photo_url", "Link do zdjęcia"),
    ("icon", "Ikona"),
    ("icon_background_color", "Tło"),
];
const ADULT_MIN_AGE: i64 = 18;
const ADULT_TITLE_TAG: &str = "[18+]";
/// Django's `EXPORT_LOCK_TIMEOUT`: a younger lock is a run in flight, an older one a crashed
/// worker's.
const LOCK_TIMEOUT_SECONDS: i64 = 30 * 60;
/// Django's `_FINISHED_EVENT_GRACE`: a finished event stops pushing a day after its end.
const FINISHED_EVENT_GRACE_HOURS: i64 = 24;
/// Django's `ERROR_HINT_LIMIT` for a stored run, and `http_check`'s for a quoted answer.
const RUN_HINT_LIMIT: usize = 500;
const ANSWER_HINT_LIMIT: usize = 200;
const TOO_LONG: &str = "too_long";
const INTERNAL_TRACKS: &str = "internal_tracks";

/// Django's `KonwencikExportOutcome`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Exported {
    pub(crate) rows_written: usize,
    pub(crate) too_long: i64,
    pub(crate) internal_tracks: i64,
}

/// Why a run wrote no sheet.
#[derive(Debug)]
pub(crate) enum Failure {
    /// Django's `NotFoundError`: the integration or its event is gone.
    NotFound,
    /// Django's `ExportInProgressError`.
    InProgress,
    /// Django's `SheetExportError`, with the sentence the panel shows.
    Sheet(String),
    /// pydantic's `ValidationError` on the stored config or settings.
    Unreadable(String),
    /// Anything else, which Django lets through as a server error.
    Other(laravel::Error),
}

impl From<laravel::Error> for Failure {
    fn from(error: laravel::Error) -> Self {
        Self::Other(error)
    }
}

impl Failure {
    /// Python's `str(exc)`, which Django stores as the run's `error_hint`.
    fn hint(&self) -> String {
        match self {
            Self::NotFound | Self::InProgress => String::new(),
            Self::Sheet(hint) | Self::Unreadable(hint) => hint.clone(),
            Self::Other(error) => error.to_string(),
        }
    }
}

/// What "Export now" ended with, for the page that asked.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Outcome {
    Exported(Exported),
    NotFound,
    InProgress,
    Failed(String),
}

static OUTCOMES: Outcomes<Outcome> = Outcomes::new();

/// Queues the export and waits for its outcome (`None` while it is still running).
///
/// # Errors
///
/// Returns the database's error from queueing.
pub(crate) async fn export_now(event_id: i64, integration_id: i64) -> laravel::Result<Option<Outcome>> {
    let ticket = Outcomes::<Outcome>::ticket();
    let job = crate::jobs::Job::KonwencikExport {
        ticket: ticket.clone(),
        event_id,
        integration_id,
    };
    write::transaction(async |_| crate::jobs::dispatch(&job).await).await?;
    Ok(OUTCOMES.wait(&ticket).await)
}

/// The job's work. An export that failed in a way Django shows the organiser is this job done:
/// the run is recorded on the integration, and a retry would only repeat it.
///
/// # Errors
///
/// Returns the database's error, or a failure Django answers with a server error.
pub(crate) async fn perform(ticket: &str, event_id: i64, integration_id: i64) -> laravel::Result<()> {
    let outcome = match run(event_id, integration_id).await {
        Ok(exported) => Outcome::Exported(exported),
        Err(Failure::NotFound) => Outcome::NotFound,
        Err(Failure::InProgress) => Outcome::InProgress,
        Err(Failure::Sheet(hint)) => Outcome::Failed(hint),
        Err(Failure::Unreadable(hint)) => return Err(laravel::Error::msg(hint)),
        Err(Failure::Other(error)) => return Err(error),
    };
    crate::note!(event_id, integration_id, ?outcome, "konwencik export done");
    OUTCOMES.record(ticket, outcome);
    Ok(())
}

/// Django's `run_sweep`: every sync-enabled export of an event that ended no more than a day
/// ago; one export's refusal does not stop the rest.
///
/// # Errors
///
/// Returns the database's error, or a failure Django's sweep does not catch.
pub(crate) async fn run_sweep(now: Timestamp) -> laravel::Result<u64> {
    #[derive(db::FromRow)]
    struct Due {
        id: i64,
        event_id: i64,
        settings_json: String,
    }
    let cutoff = stored(
        now.saturating_sub(SignedDuration::from_hours(FINISHED_EVENT_GRACE_HOURS))
            .unwrap_or(now),
    );
    let due: Vec<Due> = db::query!(
        "SELECT i.id AS id, i.event_id AS event_id, i.settings_json AS settings_json
           FROM event_integration i JOIN event e ON e.id = i.event_id
          WHERE i.kind = 'export' AND i.implementation = {KONWENCIK} AND e.end_time >= {cutoff}
            AND e.deleted_at IS NULL
          ORDER BY i.event_id, i.display_name"
    )
    .select_as()
    .await?;
    let mut exported: u64 = 0;
    for integration in due {
        let id = integration.id;
        let outcome = match read_settings(&integration.settings_json) {
            Ok(settings) if !settings.sync_enabled => continue,
            Ok(_) => run(integration.event_id, id).await,
            Err(unreadable) => Err(unreadable),
        };
        match outcome {
            Ok(_) => exported = exported.saturating_add(1),
            Err(Failure::Other(error)) => return Err(error),
            Err(refused) => {
                tracing::warn!(integration = id, reason = %refused.hint(), "Konwencik sweep skipped integration");
            }
        }
    }
    Ok(exported)
}

/// Django's `KonwencikExportService.run`: the lock, the sheet, then the lock released and the
/// run recorded whichever way the sheet went.
async fn run(event_id: i64, integration_id: i64) -> Result<Exported, Failure> {
    let settings = claim_lock(event_id, integration_id).await?;
    let written = write_sheet(event_id, integration_id, &settings).await;
    let (exported, hint) = match &written {
        Ok(exported) => (Some(exported), String::new()),
        Err(failure) => (None, failure.hint()),
    };
    finish(event_id, integration_id, exported, &hint).await?;
    written
}

fn read_settings(raw: &str) -> Result<Settings, Failure> {
    let raw = if raw.trim().is_empty() { "{}" } else { raw };
    serde_json::from_str(raw).map_err(|error| Failure::Unreadable(format!("Export settings do not read: {error}")))
}

/// pydantic's JSON for an aware UTC datetime.
fn json_time(at: Timestamp) -> String {
    at.strftime("%Y-%m-%dT%H:%M:%S%.6fZ").to_string()
}

async fn locked_settings(
    tx: &mut db::AnyTransaction<'_>,
    event_id: i64,
    integration_id: i64,
) -> Result<Settings, Failure> {
    if tx.driver() == db::Driver::Postgres {
        db::query!(
            tx,
            "SELECT id FROM event_integration WHERE id = {integration_id} AND event_id = {event_id} FOR UPDATE"
        )
        .scalar::<i64>()
        .await?;
    }
    let raw: Option<String> = db::query!(
        tx,
        "SELECT settings_json FROM event_integration
          WHERE id = {integration_id} AND event_id = {event_id} AND implementation = {KONWENCIK}"
    )
    .scalar::<String>()
    .await?;
    read_settings(&raw.ok_or(Failure::NotFound)?)
}

async fn store_settings(
    tx: &mut db::AnyTransaction<'_>,
    event_id: i64,
    integration_id: i64,
    settings: &Settings,
) -> laravel::Result<()> {
    let json = serde_json::to_string(settings)?;
    db::query!(
        tx,
        "UPDATE event_integration SET settings_json = {json} WHERE id = {integration_id} AND event_id = {event_id}"
    )
    .update()
    .await?;
    Ok(())
}

/// A failure inside a transaction, carried out of it past the framework's error type.
async fn transact<T>(work: impl AsyncFnOnce(&mut db::AnyTransaction<'_>) -> Result<T, Failure>) -> Result<T, Failure> {
    let mut refused = None;
    let done = write::transaction(async |tx| match work(tx).await {
        Ok(done) => Ok(Some(done)),
        Err(Failure::Other(error)) => Err(error),
        Err(failure) => {
            refused = Some(failure);
            Ok(None)
        }
    })
    .await?;
    match (done, refused) {
        (Some(done), _) => Ok(done),
        (None, Some(failure)) => Err(failure),
        (None, None) => Err(Failure::NotFound),
    }
}

/// Django's `_claim_lock`: the manual button and a scheduled tick can overlap, and two full
/// rewrites racing means the loser's matrix wins.
async fn claim_lock(event_id: i64, integration_id: i64) -> Result<Settings, Failure> {
    let now = Timestamp::now();
    transact(async |tx| {
        let mut settings = locked_settings(tx, event_id, integration_id).await?;
        let held = settings.export_lock_time.as_deref().and_then(parse_stored);
        if held.is_some_and(|held| now.as_second().saturating_sub(held.as_second()) < LOCK_TIMEOUT_SECONDS) {
            return Err(Failure::InProgress);
        }
        settings.export_lock_time = Some(json_time(now));
        store_settings(tx, event_id, integration_id, &settings).await?;
        Ok(settings)
    })
    .await
}

/// Django's `_finish`: the lock cleared and the run recorded, together.
async fn finish(event_id: i64, integration_id: i64, exported: Option<&Exported>, hint: &str) -> Result<(), Failure> {
    let mut skipped = serde_json::Map::new();
    for (reason, count) in [
        (INTERNAL_TRACKS, exported.map_or(0, |run| run.internal_tracks)),
        (TOO_LONG, exported.map_or(0, |run| run.too_long)),
    ] {
        if count > 0 {
            skipped.insert(reason.to_owned(), json!(count));
        }
    }
    let last_run = json!({
        "time": json_time(Timestamp::now()),
        "ok": exported.is_some(),
        "rows_written": exported.map_or(0, |run| run.rows_written),
        "skipped": skipped,
        "error_hint": hint.chars().take(RUN_HINT_LIMIT).collect::<String>(),
    })
    .to_string();
    transact(async |tx| {
        let mut settings = locked_settings(tx, event_id, integration_id).await?;
        settings.export_lock_time = None;
        store_settings(tx, event_id, integration_id, &settings).await?;
        db::query!(
            tx,
            "UPDATE event_integration SET last_run_json = {last_run}
              WHERE id = {integration_id} AND event_id = {event_id}"
        )
        .update()
        .await?;
        Ok(())
    })
    .await
}

/// Django's `KonwencikSheetConfig`.
#[derive(Deserialize)]
struct SheetConfig {
    spreadsheet_id: String,
    #[serde(default = "default_tab")]
    tab: String,
}

fn default_tab() -> String {
    "harmonogram".to_owned()
}

/// Django's `_write_sheet`.
async fn write_sheet(event_id: i64, integration_id: i64, settings: &Settings) -> Result<Exported, Failure> {
    #[derive(db::FromRow)]
    struct Target {
        config_json: String,
        connection_id: i64,
        sphere_id: i64,
    }
    let target: Target = db::query!(
        "SELECT i.config_json AS config_json, i.connection_id AS connection_id, e.sphere_id AS sphere_id
           FROM event_integration i JOIN event e ON e.id = i.event_id
          WHERE i.id = {integration_id} AND i.event_id = {event_id} AND e.deleted_at IS NULL"
    )
    .select_one_as()
    .await?
    .ok_or(Failure::NotFound)?;
    let config: SheetConfig = serde_json::from_str(&target.config_json)
        .map_err(|error| Failure::Unreadable(format!("Export configuration does not read: {error}")))?;
    let (rows, exported) = build_rows(event_id, settings).await?;
    let mut matrix: Vec<Vec<String>> = vec![
        COLUMNS.iter().map(|(key, _)| (*key).to_owned()).collect(),
        COLUMNS.iter().map(|(_, label)| (*label).to_owned()).collect(),
    ];
    matrix.extend(rows);
    let secret = crate::http::handlers::sphere_connections::secret(target.sphere_id, target.connection_id)
        .await?
        .unwrap_or_default();
    write_rows(&secret, &config.spreadsheet_id, matrix, &config.tab)
        .await
        .map_err(Failure::Sheet)?;
    Ok(exported)
}

#[derive(db::FromRow)]
struct Item {
    session_id: i64,
    title: String,
    description: String,
    presenter: String,
    min_age: i64,
    category_id: Option<i64>,
    category_name: Option<String>,
    start_time: Stamp,
    end_time: Stamp,
    space_id: Option<i64>,
    space_name: Option<String>,
    room: Option<String>,
}

#[derive(db::FromRow)]
struct Track {
    id: i64,
    name: String,
    is_public: bool,
}

/// Django's `_local_span`: Konwencik reads an end earlier than the start as "ends the next
/// day", so one midnight is expressible and nothing beyond it.
fn local_span(item: &Item, zone: &TimeZone) -> Option<(laravel::time::ZonedDateTime, laravel::time::ZonedDateTime)> {
    let local = |stored: &str| parse_stored(stored).map(|at| at.to_zoned_datetime(zone.clone()));
    let (start, end) = (local(&item.start_time)?, local(&item.end_time)?);
    let (start_day, end_day) = (start.date(), end.date());
    let fits = end_day == start_day || (start_day.tomorrow().ok() == Some(end_day) && end.time() < start.time());
    fits.then_some((start, end))
}

/// Django's `_field_answers`: each session's plain-text answer to the two override fields, by
/// field. A checkbox or a multi-select is neither a photo link nor an icon name.
async fn field_answers(
    event_id: i64,
    sessions: &[i64],
    settings: &Settings,
) -> laravel::Result<HashMap<(i64, i64), String>> {
    #[derive(db::FromRow)]
    struct Answer {
        session_id: i64,
        field_id: i64,
        value: Option<String>,
    }
    let fields: Vec<i64> = [settings.photo_url_field_pk, settings.icon_field_pk]
        .into_iter()
        .flatten()
        .collect();
    if fields.is_empty() || sessions.is_empty() {
        return Ok(HashMap::new());
    }
    let answers: Vec<Answer> = db::query!(
        "SELECT v.session_id AS session_id, v.field_id AS field_id, CAST(v.value AS TEXT) AS value
           FROM session_field_value v JOIN session_field f ON f.id = v.field_id
          WHERE f.event_id = {event_id} AND v.session_id IN ({...sessions}) AND v.field_id IN ({...fields})"
    )
    .select_as()
    .await?;
    Ok(answers
        .into_iter()
        .filter_map(|answer| {
            let Ok(Value::String(text)) = serde_json::from_str::<Value>(answer.value.as_deref()?) else {
                return None;
            };
            Some(((answer.session_id, answer.field_id), text))
        })
        .collect())
}

/// The event's alive scheduled sessions in Django's `_order`: by start, room and id, so a
/// re-run writes an identical sheet.
async fn scheduled_items(event_id: i64) -> laravel::Result<Vec<Item>> {
    let mut items: Vec<Item> = db::query!(
        "SELECT a.session_id AS session_id, s.title AS title, s.description AS description,
                s.facilitator_name AS presenter, s.min_age AS min_age, s.category_id AS category_id,
                c.name AS category_name, a.start_time AS start_time, a.end_time AS end_time,
                a.space_id AS space_id, sp.name AS space_name,
                CASE WHEN sp.event_id <> {event_id} THEN sp.name
                     WHEN par.id IS NULL THEN sp.name
                     ELSE sp.name || ' (' || par.name || ')' END AS room
           FROM agenda_item a JOIN session s ON s.id = a.session_id
           LEFT JOIN proposal_category c ON c.id = s.category_id
           LEFT JOIN space sp ON sp.id = a.space_id
           LEFT JOIN space par ON par.id = sp.parent_id AND par.event_id = {event_id}
          WHERE s.event_id = {event_id} AND s.deleted_at IS NULL"
    )
    .select_as()
    .await?;
    items.sort_by(|left, right| {
        let key = |item: &Item| {
            (
                parse_stored(&item.start_time),
                item.space_name.clone().unwrap_or_default(),
                item.session_id,
            )
        };
        key(left).cmp(&key(right))
    });
    Ok(items)
}

/// Django's `list_track_names_by_session`: the tracks each session is in.
async fn tracks_by_session(sessions: &[i64]) -> laravel::Result<HashMap<i64, HashSet<i64>>> {
    #[derive(db::FromRow)]
    struct Membership {
        session_id: i64,
        track_id: i64,
    }
    let mut tracks_of: HashMap<i64, HashSet<i64>> = HashMap::new();
    if sessions.is_empty() {
        return Ok(tracks_of);
    }
    let memberships: Vec<Membership> =
        db::query!("SELECT session_id, track_id FROM session_tracks WHERE session_id IN ({...sessions})")
            .select_as()
            .await?;
    for membership in memberships {
        tracks_of
            .entry(membership.session_id)
            .or_default()
            .insert(membership.track_id);
    }
    Ok(tracks_of)
}

/// What a row takes from outside its agenda item.
struct RowContext<'a> {
    span: (laravel::time::ZonedDateTime, laravel::time::ZonedDateTime),
    block: Option<&'a Track>,
    settings: &'a Settings,
    answers: &'a HashMap<(i64, i64), String>,
}

/// Django's `_build_row`, as the cells of Konwencik's columns.
fn row_cells(item: &Item, context: &RowContext<'_>) -> Vec<String> {
    let (start, end) = &context.span;
    let settings = context.settings;
    let answer = |field: Option<i64>| {
        field
            .and_then(|field| context.answers.get(&(item.session_id, field)))
            .cloned()
            .unwrap_or_default()
    };
    let default_icon = item
        .category_id
        .and_then(|category| settings.category_icons.get(&category))
        .cloned()
        .unwrap_or_default();
    let icon = Some(answer(settings.icon_field_pk))
        .filter(|icon| !icon.is_empty())
        .unwrap_or(default_icon);
    let title = if item.min_age >= ADULT_MIN_AGE {
        format!("{ADULT_TITLE_TAG} {}", item.title)
    } else {
        item.title.clone()
    };
    let room = item.space_id.and_then(|_| item.room.clone()).unwrap_or_default();
    let colour = context
        .block
        .and_then(|track| settings.track_colors.get(&track.id))
        .cloned()
        .unwrap_or_default();
    let by_key: BTreeMap<&str, String> = BTreeMap::from([
        ("id", item.session_id.to_string()),
        ("day", start.strftime("%d.%m.%Y").to_string()),
        ("start", start.strftime("%H:%M").to_string()),
        ("end", end.strftime("%H:%M").to_string()),
        ("title", title),
        ("description", item.description.clone()),
        ("speaker", item.presenter.clone()),
        ("room", room),
        (
            "block",
            context.block.map_or_else(String::new, |track| track.name.clone()),
        ),
        ("type", item.category_name.clone().unwrap_or_default()),
        ("photo_url", answer(settings.photo_url_field_pk)),
        ("icon", icon),
        ("icon_background_color", colour),
    ]);
    COLUMNS
        .iter()
        .map(|(key, _)| by_key.get(key).cloned().unwrap_or_default())
        .collect()
}

/// Django's `_build_rows`: the alive scheduled sessions, less those whose every block is
/// internal and those longer than Konwencik can say.
async fn build_rows(event_id: i64, settings: &Settings) -> laravel::Result<(Vec<Vec<String>>, Exported)> {
    let items = scheduled_items(event_id).await?;
    let tracks: Vec<Track> =
        db::query!("SELECT id, name, is_public FROM track WHERE event_id = {event_id} ORDER BY name, id")
            .select_as()
            .await?;
    let sessions: Vec<i64> = items.iter().map(|item| item.session_id).collect();
    let tracks_of = tracks_by_session(&sessions).await?;
    let answers = field_answers(event_id, &sessions, settings).await?;
    let zone = TimeZone::get(ZONE).unwrap_or(TimeZone::UTC);
    let mut rows = Vec::new();
    let mut exported = Exported {
        rows_written: 0,
        too_long: 0,
        internal_tracks: 0,
    };
    for item in &items {
        let session_tracks = tracks_of.get(&item.session_id);
        let block =
            session_tracks.and_then(|held| tracks.iter().find(|track| track.is_public && held.contains(&track.id)));
        if session_tracks.is_some() && block.is_none() {
            exported.internal_tracks = exported.internal_tracks.saturating_add(1);
            tracing::warn!(session = item.session_id, title = %item.title, "Konwencik export skipped session: every block internal");
            continue;
        }
        let Some(span) = local_span(item, &zone) else {
            exported.too_long = exported.too_long.saturating_add(1);
            tracing::warn!(session = item.session_id, title = %item.title, "Konwencik export skipped session: longer than a day");
            continue;
        };
        let context = RowContext {
            span,
            block,
            settings,
            answers: &answers,
        };
        rows.push(row_cells(item, &context));
    }
    exported.rows_written = rows.len();
    Ok((rows, exported))
}

/// Django's `_call`: the answer, or the sentence that says which request failed and how.
async fn call(what: &str, request: client::PendingRequest) -> Result<client::Response, String> {
    let answer = request
        .await
        .map_err(|error| format!("{what} request failed: {error}"))?;
    if answer.successful() {
        return Ok(answer);
    }
    let body: String = answer.text().chars().take(ANSWER_HINT_LIMIT).collect();
    Err(format!(
        "{what} request failed with {}: {body}",
        answer.status().as_u16()
    ))
}

/// Django's `_a1_quote`: a bare title that parses as a cell reference or holds an apostrophe
/// would be read as a range.
fn a1_quote(title: &str) -> String {
    format!("'{}'", title.replace('\'', "''"))
}

/// Django's `_resolve_tab`: a blank tab means the first one.
fn resolve_tab(titles: &[String], tab: &str) -> Result<String, String> {
    if tab.is_empty() {
        return titles
            .first()
            .filter(|title| !title.is_empty())
            .cloned()
            .ok_or_else(|| "Spreadsheet has no sheet tab to write into.".to_owned());
    }
    if titles.iter().any(|title| title == tab) {
        Ok(tab.to_owned())
    } else {
        Err(format!("Spreadsheet has no tab named \"{tab}\"."))
    }
}

/// Django's `_pad_to_extent`: blanks out to the previous data's extent overwrite the stale
/// cells a longer or wider export left.
fn pad_to_extent(rows: Vec<Vec<String>>, height: usize, width: usize) -> Vec<Vec<String>> {
    let width = rows.iter().map(Vec::len).fold(width, usize::max);
    let mut padded: Vec<Vec<String>> = rows
        .into_iter()
        .map(|mut row| {
            row.resize(width, String::new());
            row
        })
        .collect();
    if padded.len() < height {
        padded.resize(height, vec![String::new(); width]);
    }
    padded
}

/// Both answers, the two asked for at once; the first is asked first.
async fn both<A, B>(first: impl Future<Output = A>, second: impl Future<Output = B>) -> (A, B) {
    let (mut first, mut second) = (std::pin::pin!(first), std::pin::pin!(second));
    let (mut left, mut right) = (None, None);
    std::future::poll_fn(|context| {
        if left.is_none()
            && let Poll::Ready(answer) = first.as_mut().poll(context)
        {
            left = Some(answer);
        }
        if right.is_none()
            && let Poll::Ready(answer) = second.as_mut().poll(context)
        {
            right = Some(answer);
        }
        match (left.take(), right.take()) {
            (Some(one), Some(other)) => Poll::Ready((one, other)),
            (one, other) => {
                (left, right) = (one, other);
                Poll::Pending
            }
        }
    })
    .await
}

/// Django's `GoogleSheetsWriter.write_rows`: one tab replaced in a single write, so a failed
/// request leaves the old data whole.
async fn write_rows(secret: &[u8], spreadsheet_id: &str, rows: Vec<Vec<String>>, tab: &str) -> Result<(), String> {
    let account = google::account_from_secret(secret).map_err(|error| error.0)?;
    // NOTE: google-auth fetches the token inside the first request, so its refusal reads as
    // that request's.
    let token = google::access_token(&account, &SCOPES)
        .await
        .map_err(|error| format!("Spreadsheet metadata request failed: {error}"))?;
    let sheet = format!("{}/v4/spreadsheets/{spreadsheet_id}", google::api_root("sheets"));
    let titles = call(
        "Spreadsheet metadata",
        client::get(format!("{sheet}?fields=sheets.properties.title"))
            .timeout(10.seconds())
            .token(&token),
    );
    let read = |title: &str| {
        call(
            "Spreadsheet read",
            client::get(format!("{sheet}/values/{}", percent::component(title)))
                .timeout(10.seconds())
                .token(&token),
        )
    };
    // NOTE: Django asks for the tabs, then for the old data. A named tab's data is asked for
    // while the tabs are, to save a round trip; the tabs' answer is still judged first, so a
    // tab that is not there reads as Django says it.
    let (meta, early) = if tab.is_empty() {
        (titles.await, None)
    } else {
        let (meta, old) = both(titles, read(&a1_quote(tab))).await;
        (meta, Some(old))
    };
    let meta: Value = meta?
        .json()
        .map_err(|error| format!("Spreadsheet metadata request failed: {error}"))?;
    let title = a1_quote(&resolve_tab(&crate::integrations::tab_titles(&meta), tab)?);
    let old = match early {
        Some(old) => old?,
        None => read(&title).await?,
    };
    let old: Value = old
        .json()
        .map_err(|error| format!("Spreadsheet read request failed: {error}"))?;
    let old_rows = old.get("values").and_then(Value::as_array);
    let height = old_rows.map_or(0, Vec::len);
    let width = old_rows.map_or(0, |values| {
        values
            .iter()
            .map(|row| row.as_array().map_or(0, Vec::len))
            .max()
            .unwrap_or(0)
    });
    call(
        "Spreadsheet write",
        client::put(format!(
            "{sheet}/values/{}?valueInputOption=RAW",
            percent::component(&format!("{title}!A1"))
        ))
        .timeout(30.seconds())
        .token(&token)
        .json(json!({ "values": pad_to_extent(rows, height, width) })),
    )
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(cells: &[&str]) -> Vec<String> {
        cells.iter().map(|cell| (*cell).to_owned()).collect()
    }

    #[test]
    fn a_shorter_export_blanks_what_the_longer_one_left() {
        let padded = pad_to_extent(vec![row(&["a", "b"]), row(&["c"])], 3, 3);
        assert_eq!(
            padded,
            vec![row(&["a", "b", ""]), row(&["c", "", ""]), row(&["", "", ""])]
        );
        assert_eq!(pad_to_extent(vec![row(&["a", "b"])], 0, 1), vec![row(&["a", "b"])]);
    }

    #[test]
    fn a_tab_is_named_or_the_first_and_quoted_for_a1() {
        let titles = row(&["Arkusz1", "harmo'nogram"]);
        assert_eq!(resolve_tab(&titles, ""), Ok("Arkusz1".to_owned()));
        assert_eq!(resolve_tab(&titles, "harmo'nogram"), Ok("harmo'nogram".to_owned()));
        assert_eq!(
            resolve_tab(&titles, "plan"),
            Err("Spreadsheet has no tab named \"plan\".".to_owned())
        );
        assert_eq!(
            resolve_tab(&[], ""),
            Err("Spreadsheet has no sheet tab to write into.".to_owned())
        );
        assert_eq!(a1_quote("harmo'nogram"), "'harmo''nogram'");
    }
}
