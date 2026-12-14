//! Django's Google Docs proposal import: the recipe ([`settings`]), the mapping of a response
//! row ([`mapping`]), the form and sheet reads ([`source`]), the writer ([`engine`]) and the
//! field-layout reconciliation ([`layout`]). The panel's import pages and the MCP import tools
//! both write sessions through [`engine`].
//!
//! Every action that reads Google is an [`ImportAction`] run as a job that leaves the
//! database: the read happens with no transaction open, then the writes commit in one. The
//! page that asked waits for the outcome a short while, so it can say what Django says.

pub(crate) mod blake2b;
pub(crate) mod engine;
pub(crate) mod layout;
pub(crate) mod mapping;
pub(crate) mod session;
pub(crate) mod settings;
pub(crate) mod source;

use std::sync::Mutex;

use laravel::db;
use serde::{Deserialize, Serialize};

use crate::import::engine::{ImportResult, LogEntry, MissingKeyColumns, Status};
use crate::import::mapping::{ImportRow, extract_identity, locate_row};
use crate::import::settings::{ImportSettings, SourceQuestion, dump_questions, read_questions};
use crate::stamp::Stamp;

/// How long a page waits for its import job before saying it is still running.
const WAIT_MILLISECONDS: u64 = 25_000;
const POLL_MILLISECONDS: u64 = 100;
/// Outcomes nobody collected are dropped past this many.
const KEPT_OUTCOMES: usize = 64;

/// What an import job does.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ImportAction {
    /// Django's `populate_questions_snapshot`: the form read into the cache, confirmations kept.
    Snapshot,
    /// Django's `refetch_questions`.
    Refetch,
    /// Django's `import_missing_questions`.
    MissingFields,
    /// Django's `ProposalImportService.run`.
    Run,
    /// Django's `ProposalImportService.run_sample`.
    Sample,
    /// Django's `ImportLogService.retry_entry`.
    Retry { entry_id: i64 },
    /// Django's `ImportLogService.reimport_entry`.
    Reimport { entry_id: i64 },
}

/// What an import job ended with, for the page that asked.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Outcome {
    Questions(usize),
    Missing(usize),
    Imported(ImportResult),
    MissingColumns(Vec<String>),
    Entry(bool),
}

static OUTCOMES: Mutex<Vec<(String, Outcome)>> = Mutex::new(Vec::new());

fn record(ticket: &str, outcome: Outcome) {
    if let Ok(mut outcomes) = OUTCOMES.lock() {
        if outcomes.len() >= KEPT_OUTCOMES {
            outcomes.remove(0);
        }
        outcomes.push((ticket.to_owned(), outcome));
    }
}

fn collect(ticket: &str) -> Option<Outcome> {
    let mut outcomes = OUTCOMES.lock().ok()?;
    let index = outcomes.iter().position(|(held, _)| held == ticket)?;
    Some(outcomes.remove(index).1)
}

/// Queues the action and, in a serving process whose worker runs it at once, waits for what
/// it ended with; `None` once the wait is over or where no worker runs.
///
/// # Errors
///
/// Returns the database's error from queueing.
pub(crate) async fn run(
    sphere_id: i64,
    event_id: i64,
    integration_id: i64,
    action: ImportAction,
) -> laravel::Result<Option<Outcome>> {
    let ticket = laravel::str::random(32);
    let job = crate::jobs::Job::Import {
        ticket: ticket.clone(),
        sphere_id,
        event_id,
        integration_id,
        action,
    };
    crate::write::transaction(async |_| crate::jobs::dispatch(&job).await).await?;
    if !laravel::foundation::host().is_some_and(|host| host.is_server()) {
        return Ok(None);
    }
    let mut waited = 0;
    while waited < WAIT_MILLISECONDS {
        if let Some(outcome) = collect(&ticket) {
            return Ok(Some(outcome));
        }
        tokio::time::sleep(std::time::Duration::from_millis(POLL_MILLISECONDS)).await;
        waited = waited.saturating_add(POLL_MILLISECONDS);
    }
    Ok(None)
}

/// The job's work: Google read with no transaction open, then the writes.
///
/// # Errors
///
/// Returns the database's error, or Google's form refusing to read as Django's does.
pub(crate) async fn perform(
    ticket: &str,
    (sphere_id, event_id, integration_id): (i64, i64, i64),
    action: &ImportAction,
) -> laravel::Result<()> {
    let ids = (sphere_id, event_id, integration_id);
    let outcome = match action {
        ImportAction::Snapshot => Outcome::Questions(populate_snapshot(ids).await?.len()),
        ImportAction::Refetch => Outcome::Questions(refetch(ids).await?),
        ImportAction::MissingFields => Outcome::Missing(missing_fields(ids).await?),
        ImportAction::Run => match import(ids, false).await? {
            Ok(result) => Outcome::Imported(result),
            Err(MissingKeyColumns(columns)) => Outcome::MissingColumns(columns),
        },
        ImportAction::Sample => match import(ids, true).await? {
            Ok(result) => Outcome::Imported(result),
            Err(MissingKeyColumns(columns)) => Outcome::MissingColumns(columns),
        },
        ImportAction::Retry { entry_id } => Outcome::Entry(retry(ids, *entry_id).await?),
        ImportAction::Reimport { entry_id } => Outcome::Entry(reimport(ids, *entry_id).await?),
    };
    tracing::info!(event_id, integration_id, ?action, ?outcome, "import job done");
    record(ticket, outcome);
    Ok(())
}

fn now() -> Stamp {
    crate::http::context::stored(laravel::now().timestamp())
}

async fn stored_settings(event_id: i64, integration_id: i64) -> laravel::Result<Option<String>> {
    db::query!("SELECT settings_json FROM event_integration WHERE id = {integration_id} AND event_id = {event_id}")
        .scalar::<String>()
        .await
}

/// Django's `populate_questions_snapshot`: the form's questions cached, and the sheet's header
/// row when it was read.
///
/// # Errors
///
/// Returns the database's error.
pub(crate) async fn populate_snapshot(
    (sphere_id, event_id, integration_id): (i64, i64, i64),
) -> laravel::Result<Vec<SourceQuestion>> {
    let Some(bound) = source::bind(sphere_id, event_id, integration_id).await? else {
        return Ok(Vec::new());
    };
    let questions = source::fetch_questions(&bound).await?;
    let headers = source::fetch_headers(&bound).await;
    let snapshot = dump_questions(&questions);
    crate::write::transaction(async |tx| {
        db::query!(
            tx,
            "UPDATE event_integration SET questions_snapshot_json = {snapshot}
              WHERE id = {integration_id} AND event_id = {event_id}"
        )
        .update()
        .await?;
        let raw = db::query!(
            tx,
            "SELECT settings_json FROM event_integration WHERE id = {integration_id} AND event_id = {event_id}"
        )
        .scalar::<String>()
        .await?
        .unwrap_or_default();
        let mut settings = ImportSettings::read(&raw);
        if !headers.is_empty() && headers != settings.sheet_headers {
            settings.sheet_headers = headers;
            let dumped = settings.dump();
            db::query!(
                tx,
                "UPDATE event_integration SET settings_json = {dumped} WHERE id = {integration_id} AND event_id = {event_id}"
            )
            .update()
            .await?;
        }
        Ok(())
    })
    .await?;
    Ok(questions)
}

/// Django's `refetch_questions`: the snapshot refreshed, every confirmation dropped, questions
/// the form no longer has removed from the recipe.
async fn refetch(ids: (i64, i64, i64)) -> laravel::Result<usize> {
    let (_, event_id, integration_id) = ids;
    let questions = populate_snapshot(ids).await?;
    let raw = stored_settings(event_id, integration_id).await?.unwrap_or_default();
    let mut settings = ImportSettings::read(&raw);
    settings
        .questions
        .retain(|title, _| questions.iter().any(|question| &question.title == title));
    for target in settings.questions.values_mut() {
        target.confirmed = false;
    }
    save_settings(event_id, integration_id, &settings.dump()).await?;
    Ok(questions.len())
}

/// Django's `import_missing_questions`: the snapshot refreshed, how many of its questions the
/// recipe had not mapped yet.
async fn missing_fields(ids: (i64, i64, i64)) -> laravel::Result<usize> {
    let (_, event_id, integration_id) = ids;
    let before = ImportSettings::read(&stored_settings(event_id, integration_id).await?.unwrap_or_default());
    let questions = populate_snapshot(ids).await?;
    Ok(questions
        .iter()
        .filter(|question| !before.questions.contains_key(&question.title))
        .count())
}

/// Django's `save_settings`.
///
/// # Errors
///
/// Returns the database's error.
pub(crate) async fn save_settings(event_id: i64, integration_id: i64, settings_json: &str) -> laravel::Result<()> {
    crate::write::transaction(async |tx| {
        db::query!(
            tx,
            "UPDATE event_integration SET settings_json = {settings_json} WHERE id = {integration_id} AND event_id = {event_id}"
        )
        .update()
        .await?;
        Ok(())
    })
    .await
}

/// Django's `get_cached_questions`.
///
/// # Errors
///
/// Returns the database's error.
pub(crate) async fn cached_questions(event_id: i64, integration_id: i64) -> laravel::Result<Vec<SourceQuestion>> {
    let raw = db::query!(
        "SELECT questions_snapshot_json FROM event_integration WHERE id = {integration_id} AND event_id = {event_id}"
    )
    .scalar::<String>()
    .await?
    .unwrap_or_default();
    Ok(read_questions(&raw))
}

/// Django's `ProposalImportService.run` and `run_sample`.
async fn import(
    (sphere_id, event_id, integration_id): (i64, i64, i64),
    sample: bool,
) -> laravel::Result<Result<ImportResult, MissingKeyColumns>> {
    let Some(bound) = source::bind(sphere_id, event_id, integration_id).await? else {
        return Ok(Ok(ImportResult::default()));
    };
    let rows = source::fetch_responses(&bound).await;
    let indexed: Vec<(usize, ImportRow)> = if sample {
        if rows.is_empty() {
            return Ok(Ok(ImportResult::default()));
        }
        let pick = random_below(rows.len());
        rows.into_iter().enumerate().skip(pick).take(1).collect()
    } else {
        rows.into_iter().enumerate().collect()
    };
    let settings = ImportSettings::read(&stored_settings(event_id, integration_id).await?.unwrap_or_default());
    let now = now();
    crate::write::transaction(async |tx| {
        engine::import_rows(tx, (event_id, integration_id), &settings, &indexed, &now).await
    })
    .await
}

/// Python's `secrets.choice(range(n))`.
fn random_below(n: usize) -> usize {
    use ring::rand::SecureRandom;
    let mut bytes = [0_u8; 8];
    if ring::rand::SystemRandom::new().fill(&mut bytes).is_err() {
        return 0;
    }
    let n = u64::try_from(n.max(1)).unwrap_or(1);
    usize::try_from(u64::from_le_bytes(bytes).checked_rem(n).unwrap_or_default()).unwrap_or_default()
}

#[derive(db::FromRow)]
struct Entry {
    integration_id: i64,
    row_index: i64,
    response_json: String,
    title: String,
    display_name: String,
    session_id: Option<i64>,
}

/// The log entry, when its integration is one of the event's.
async fn entry_in_event(event_id: i64, entry_id: i64) -> laravel::Result<Option<Entry>> {
    db::query!(
        "SELECT l.integration_id, l.row_index, l.response_json, l.title, l.display_name, l.session_id
           FROM import_log_entry l JOIN event_integration i ON i.id = l.integration_id
          WHERE l.id = {entry_id} AND i.event_id = {event_id}"
    )
    .select_one_as()
    .await
}

async fn mark_gone(entry: &Entry, keep_session: bool) -> laravel::Result<()> {
    let now = now();
    crate::write::transaction(async |tx| {
        engine::upsert_log(
            tx,
            &LogEntry {
                integration_id: entry.integration_id,
                row_index: entry.row_index,
                status: Status::Skipped,
                reason: "row no longer present in source",
                response_json: &entry.response_json,
                title: &entry.title,
                display_name: &entry.display_name,
                session_id: if keep_session { entry.session_id } else { None },
            },
            &now,
        )
        .await
    })
    .await
}

/// Django's `retry_entry`: the row found again and imported, or counted as the duplicate it is.
async fn retry((sphere_id, event_id, _): (i64, i64, i64), entry_id: i64) -> laravel::Result<bool> {
    let Some(entry) = entry_in_event(event_id, entry_id).await? else {
        return Ok(false);
    };
    let Some(bound) = source::bind(sphere_id, event_id, entry.integration_id).await? else {
        return Ok(false);
    };
    let rows = source::fetch_responses(&bound).await;
    let settings = ImportSettings::read(
        &stored_settings(event_id, entry.integration_id)
            .await?
            .unwrap_or_default(),
    );
    let original = ImportRow::decode(&entry.response_json);
    let fallback = usize::try_from(entry.row_index).unwrap_or(usize::MAX);
    let Some(located) = locate_row(&rows, &original, &settings, fallback) else {
        mark_gone(&entry, false).await?;
        return Ok(false);
    };
    let now = now();
    let integration_id = entry.integration_id;
    let result = crate::write::transaction(async |tx| {
        engine::import_rows(tx, (event_id, integration_id), &settings, &[located], &now).await
    })
    .await?;
    Ok(result.is_ok_and(|result| result.created.saturating_add(result.duplicates) == 1))
}

/// Django's `reimport_entry`: the row's answers filled into the session it made, or a retry
/// when that session is gone.
async fn reimport(ids: (i64, i64, i64), entry_id: i64) -> laravel::Result<bool> {
    let (sphere_id, event_id, _) = ids;
    let Some(entry) = entry_in_event(event_id, entry_id).await? else {
        return Ok(false);
    };
    let Some(session_id) = entry.session_id else {
        return retry(ids, entry_id).await;
    };
    let Some(bound) = source::bind(sphere_id, event_id, entry.integration_id).await? else {
        return Ok(false);
    };
    let rows = source::fetch_responses(&bound).await;
    let settings = ImportSettings::read(
        &stored_settings(event_id, entry.integration_id)
            .await?
            .unwrap_or_default(),
    );
    let original = ImportRow::decode(&entry.response_json);
    let fallback = usize::try_from(entry.row_index).unwrap_or(usize::MAX);
    let Some((index, row)) = locate_row(&rows, &original, &settings, fallback) else {
        mark_gone(&entry, true).await?;
        return Ok(false);
    };
    let (title, display_name) = extract_identity(&settings, &row);
    let response_json = row.encode();
    let now = now();
    let integration_id = entry.integration_id;
    crate::write::transaction(async |tx| {
        let (field_ids, _) = engine::provision_fields(tx, event_id, &settings).await?;
        db::query!(tx, "SAVEPOINT import_row").update().await?;
        let applied = engine::update_proposal(tx, (event_id, session_id), (&settings, &row), &field_ids, &now).await;
        let reason = match &applied {
            Ok(()) => {
                db::query!(tx, "RELEASE SAVEPOINT import_row").update().await?;
                String::new()
            }
            Err(why) => {
                db::query!(tx, "ROLLBACK TO SAVEPOINT import_row").update().await?;
                db::query!(tx, "RELEASE SAVEPOINT import_row").update().await?;
                why.clone()
            }
        };
        let logged = LogEntry {
            integration_id,
            row_index: i64::try_from(index).unwrap_or_default(),
            status: if applied.is_ok() {
                Status::Success
            } else {
                Status::Skipped
            },
            reason: &reason,
            response_json: &response_json,
            title: &title,
            display_name: &display_name,
            session_id: Some(session_id),
        };
        engine::upsert_log(tx, &logged, &now).await?;
        Ok(applied.is_ok())
    })
    .await
}

/// Django's `_load_questions`: the cached snapshot, or a first read of the form when there
/// is none yet.
///
/// # Errors
///
/// Returns the database's error.
pub(crate) async fn load_questions(
    sphere_id: i64,
    event_id: i64,
    integration_id: i64,
    snapshot_json: &str,
) -> laravel::Result<Vec<SourceQuestion>> {
    let cached = read_questions(snapshot_json);
    if !cached.is_empty() || (!snapshot_json.is_empty() && snapshot_json != "[]") {
        return Ok(cached);
    }
    run(sphere_id, event_id, integration_id, ImportAction::Snapshot).await?;
    cached_questions(event_id, integration_id).await
}
