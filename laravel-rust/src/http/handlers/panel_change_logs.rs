//! Django's content change logs: a proposal's history tab (`ProposalHistoryPageView`), a
//! facilitator's (`FacilitatorHistoryPageView`), the event's proposals log
//! (`ContentLogPageView`) and its Revert of a session's latest change
//! (`ContentLogRevertActionView`). Every id the URL names is read within the URL's event.

use std::collections::{HashMap, HashSet};

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use serde_json::{Value, json};
use ts_rs::TS;

use crate::http::context::Context;
use crate::http::handlers::enroll;
use crate::http::handlers::panel_proposal_answers as answers;
use crate::http::handlers::panel_proposal_form::resize;
use crate::http::panel::{Panel, panel};
use crate::stamp::Stamp;
use crate::write;

#[derive(db::FromRow)]
struct LogRow {
    id: i64,
    item_id: i64,
    item_name: String,
    user_name: Option<String>,
    creation_time: Stamp,
    changes: String,
}

/// One logged field change as `_change-log-table.html` prints it.
#[derive(Serialize, TS)]
#[ts(export, rename = "ChangeLogLine")]
struct Line {
    label: String,
    old: String,
    new: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ChangeLogEntry")]
struct Entry {
    id: i64,
    time: String,
    user: String,
    item: String,
    changes: Vec<Line>,
    revertible: bool,
}

/// Django's `content_field_label`: the core columns by their form label.
fn field_label(context: &Context, field: &str) -> String {
    let msgid = match field {
        "title" => "Title",
        "display_name" => "Display name",
        "facilitator_name" => "Presenter name",
        "description" => "Description",
        "contact_email" => "Contact email",
        "participants_limit" => "Participants limit",
        "min_age" => "Minimum age",
        "duration" => "Duration",
        "cover_image" => "Cover image",
        "category" => "Category",
        "facilitators" => "Facilitators",
        "tracks" => "Tracks",
        "accreditation_type" => "Accreditation type",
        "deleted" => "Deleted",
        "internal_comment" => "Internal comment",
        "is_collective" => "Runs program points in parallel",
        "merged_from" => "Merged from",
        other => return other.to_owned(),
    };
    context.locale.t(msgid)
}

/// Python's `repr` of a logged value inside a list, as Django prints a list.
fn python_repr(value: &Value) -> String {
    match value {
        Value::String(text) => format!("'{}'", text.replace('\\', "\\\\").replace('\'', "\\'")),
        Value::Bool(true) => "True".to_owned(),
        Value::Bool(false) => "False".to_owned(),
        Value::Null => "None".to_owned(),
        Value::Array(items) => format!("[{}]", items.iter().map(python_repr).collect::<Vec<_>>().join(", ")),
        Value::Number(_) | Value::Object(_) => value.to_string(),
    }
}

/// Django's `{{ value|default:"—" }}`: anything Python finds false prints as a dash.
fn shown(value: Option<&Value>) -> String {
    match value {
        None | Some(Value::Null | Value::Bool(false)) => "—".to_owned(),
        Some(Value::String(text)) if text.is_empty() => "—".to_owned(),
        Some(Value::Array(items)) if items.is_empty() => "—".to_owned(),
        Some(Value::Number(number)) if number.as_f64() == Some(0.0) => "—".to_owned(),
        Some(Value::Object(map)) if map.is_empty() => "—".to_owned(),
        Some(Value::String(text)) => text.clone(),
        Some(Value::Bool(true)) => "True".to_owned(),
        Some(other @ Value::Array(_)) => python_repr(other),
        Some(other) => other.to_string(),
    }
}

fn parsed(row: &LogRow) -> Vec<Value> {
    serde_json::from_str::<Value>(&row.changes)
        .ok()
        .and_then(|changes| changes.as_array().cloned())
        .unwrap_or_default()
}

fn entry(context: &Context, row: &LogRow, field_names: &HashMap<i64, String>, revertible: bool) -> Entry {
    let changes = parsed(row)
        .iter()
        .map(|change| {
            let label = change.get("field_id").and_then(Value::as_i64).map_or_else(
                || field_label(context, change.get("field").and_then(Value::as_str).unwrap_or_default()),
                |field_id| {
                    field_names
                        .get(&field_id)
                        .cloned()
                        .unwrap_or_else(|| context.locale.t("Field"))
                },
            );
            Line {
                label,
                old: shown(change.get("old")),
                new: shown(change.get("new")),
            }
        })
        .collect();
    Entry {
        id: row.id,
        time: context
            .local(&row.creation_time)
            .map_or_default(|at| crate::dates::render(context.locale, &at, "d.m H:i:s")),
        user: row
            .user_name
            .clone()
            .filter(|name| !name.is_empty())
            .unwrap_or_else(|| "—".to_owned()),
        item: row.item_name.clone(),
        changes,
        revertible,
    }
}

async fn content_logs(event_id: i64, session_id: Option<i64>) -> laravel::Result<Vec<LogRow>> {
    db::query!(
        "SELECT l.id AS id, l.session_id AS item_id, s.title AS item_name, u.name AS user_name,
                l.creation_time AS creation_time, CAST(l.changes AS TEXT) AS changes
           FROM content_change_log l
           JOIN session s ON s.id = l.session_id
           LEFT JOIN \"user\" u ON u.id = l.user_id
          WHERE l.event_id = {event_id} AND ({session_id} IS NULL OR l.session_id = {session_id})
          ORDER BY l.creation_time DESC, l.id DESC"
    )
    .select_as()
    .await
}

async fn facilitator_logs(event_id: i64, facilitator_id: Option<i64>) -> laravel::Result<Vec<LogRow>> {
    db::query!(
        "SELECT l.id AS id, l.facilitator_id AS item_id, f.display_name AS item_name, u.name AS user_name,
                l.creation_time AS creation_time, CAST(l.changes AS TEXT) AS changes
           FROM facilitator_change_log l
           JOIN facilitator f ON f.id = l.facilitator_id
           LEFT JOIN \"user\" u ON u.id = l.user_id
          WHERE l.event_id = {event_id} AND ({facilitator_id} IS NULL OR l.facilitator_id = {facilitator_id})
          ORDER BY l.creation_time DESC, l.id DESC"
    )
    .select_as()
    .await
}

#[derive(db::FromRow)]
struct FieldName {
    id: i64,
    name: String,
}

async fn session_field_names(event_id: i64) -> laravel::Result<HashMap<i64, String>> {
    let rows: Vec<FieldName> = db::query!("SELECT id, name FROM session_field WHERE event_id = {event_id}")
        .select_as()
        .await?;
    Ok(rows.into_iter().map(|row| (row.id, row.name)).collect())
}

async fn personal_field_names(event_id: i64) -> laravel::Result<HashMap<i64, String>> {
    let rows: Vec<FieldName> = db::query!("SELECT id, name FROM personal_data_field WHERE event_id = {event_id}")
        .select_as()
        .await?;
    Ok(rows.into_iter().map(|row| (row.id, row.name)).collect())
}

/// The session's own columns to set, by the logged field name.
type CoreValues = Vec<(String, Value)>;

/// Django's `_inverse_changes`: each logged change set back to its `old` value, the core
/// columns by name and the session-field answers by field id.
fn inverse(changes: &[Value]) -> (CoreValues, Vec<(i64, Value)>) {
    let mut update: CoreValues = Vec::new();
    let mut restores = Vec::new();
    for change in changes {
        let old = change.get("old").cloned().unwrap_or(Value::Null);
        if let Some(field_id) = change.get("field_id").and_then(Value::as_i64) {
            let value = if old.is_null() { json!("") } else { old };
            if !value.is_i64() && !value.is_u64() {
                restores.push((field_id, value));
            }
            continue;
        }
        let field = change.get("field").and_then(Value::as_str).unwrap_or_default();
        let fits = match field {
            "title" | "facilitator_name" | "description" | "contact_email" | "duration" => old.is_string(),
            "category" => old.is_null() || old.is_i64(),
            "participants_limit" | "min_age" => old.is_i64(),
            _ => false,
        };
        if fits {
            update.retain(|(name, _)| name != field);
            update.push((field.to_owned(), old));
        }
    }
    (update, restores)
}

fn revertible(changes: &[Value]) -> bool {
    let (update, restores) = inverse(changes);
    !update.is_empty() || !restores.is_empty()
}

async fn history_page(panel: &Panel, kind: &str, item: String, entries: Vec<Entry>) -> laravel::Result<Response> {
    let back_label = if kind == "proposal" {
        "Proposals"
    } else {
        "Facilitators"
    };
    panel.set_title_text(&format!("{item} - {}", panel.t(back_label)));
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/ItemHistory", props! { shell, chrome, kind, item, entries }).into_response())
}

pub(crate) async fn proposal_history(
    Params((slug, proposal_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let event_id = panel.event.id;
    let title = db::query!("SELECT title FROM session WHERE id = {proposal_id} AND event_id = {event_id}")
        .scalar::<String>()
        .await?;
    let Some(title) = title else {
        inertia::flash("error", panel.t("Proposal not found."))?;
        return Ok(Redirect::to(panel.url("proposals/")).into_response());
    };
    let names = session_field_names(event_id).await?;
    let entries = content_logs(event_id, Some(proposal_id))
        .await?
        .iter()
        .map(|row| entry(&panel.context, row, &names, false))
        .collect();
    history_page(&panel, "proposal", title, entries).await
}

pub(crate) async fn facilitator_history(
    Params((slug, facilitator)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let event_id = panel.event.id;
    // A deleted facilitator's history is read too: who deleted them is what it is opened for.
    let found: Option<FieldName> = db::query!(
        "SELECT id, display_name AS name FROM facilitator WHERE event_id = {event_id} AND slug = {facilitator}"
    )
    .select_one_as()
    .await?;
    let Some(found) = found else {
        inertia::flash("error", panel.t("Facilitator not found."))?;
        return Ok(Redirect::to(panel.url("facilitators/")).into_response());
    };
    let names = personal_field_names(event_id).await?;
    let entries = facilitator_logs(event_id, Some(found.id))
        .await?
        .iter()
        .map(|row| entry(&panel.context, row, &names, false))
        .collect();
    history_page(&panel, "facilitator", found.name, entries).await
}

pub(crate) async fn content_log(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let event_id = panel.event.id;
    let rows = content_logs(event_id, None).await?;
    // Rows come newest first, so the first of each session is its latest change.
    let mut seen = HashSet::new();
    let latest: HashSet<i64> = rows
        .iter()
        .filter(|row| seen.insert(row.item_id))
        .map(|row| row.id)
        .collect();
    let session_fields = session_field_names(event_id).await?;
    let sessions: Vec<Entry> = rows
        .iter()
        .map(|row| {
            let undoable = latest.contains(&row.id) && revertible(&parsed(row));
            entry(&panel.context, row, &session_fields, undoable)
        })
        .collect();
    let personal_fields = personal_field_names(event_id).await?;
    let facilitators: Vec<Entry> = facilitator_logs(event_id, None)
        .await?
        .iter()
        .map(|row| entry(&panel.context, row, &personal_fields, false))
        .collect();
    panel.set_title("Content Activity Log");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/ContentLog", props! { shell, chrome, sessions, facilitators }).into_response())
}

#[derive(db::FromRow)]
struct Current {
    title: String,
    facilitator_name: String,
    description: String,
    contact_email: String,
    duration: String,
    category_id: Option<i64>,
    participants_limit: i64,
    min_age: i64,
}

impl Current {
    fn value(&self, field: &str) -> Value {
        match field {
            "title" => json!(self.title),
            "facilitator_name" => json!(self.facilitator_name),
            "description" => json!(self.description),
            "contact_email" => json!(self.contact_email),
            "duration" => json!(self.duration),
            "category" => json!(self.category_id),
            "participants_limit" => json!(self.participants_limit),
            "min_age" => json!(self.min_age),
            _ => Value::Null,
        }
    }
}

enum Reverted {
    Done { frees_seats: bool },
    Missing,
    NotLatest,
    NotRevertible,
}

#[derive(db::FromRow)]
struct LoggedChange {
    session_id: i64,
    changes: String,
}

/// One revert's inverse: the session's columns and its field answers to put back.
struct Inverse<'a> {
    session_id: i64,
    update: &'a [(String, Value)],
    restores: &'a [(i64, Value)],
}

/// Writes `target` over `current` and logs what changed as a content edit of its own;
/// true when the revert leaves more seats than before.
async fn restore(
    tx: &mut db::AnyTransaction<'_>,
    target: &Inverse<'_>,
    current: &Current,
    (event_id, user_id, now): (i64, i64, &Stamp),
) -> laravel::Result<bool> {
    let Inverse {
        session_id,
        update,
        restores,
    } = *target;
    let mut logged_changes: Vec<Value> = update
        .iter()
        .filter(|(field, old)| current.value(field) != *old)
        .map(|(field, old)| json!({ "field": field, "field_id": null, "old": current.value(field), "new": old }))
        .collect();
    let text = |field: &str, fallback: &str| {
        update
            .iter()
            .find(|(name, _)| name == field)
            .and_then(|(_, value)| value.as_str())
            .map_or_else(|| fallback.to_owned(), str::to_owned)
    };
    let number = |field: &str, fallback: i64| {
        update
            .iter()
            .find(|(name, _)| name == field)
            .and_then(|(_, value)| value.as_i64())
            .unwrap_or(fallback)
    };
    let title = text("title", &current.title);
    let facilitator_name = text("facilitator_name", &current.facilitator_name);
    let description = text("description", &current.description);
    let contact_email = text("contact_email", &current.contact_email);
    let duration = text("duration", &current.duration);
    let category_id = update
        .iter()
        .find(|(name, _)| name == "category")
        .map_or(current.category_id, |(_, value)| value.as_i64());
    let participants_limit = number("participants_limit", current.participants_limit);
    let min_age = number("min_age", current.min_age);
    // Django's `_drop_stale_contact_language`: a replaced address never asked to be mailed.
    let new_address = contact_email != current.contact_email;
    db::query!(
        tx,
        "UPDATE session SET title = {title}, facilitator_name = {facilitator_name},
                description = {description}, contact_email = {contact_email}, duration = {duration},
                category_id = {category_id}, participants_limit = {participants_limit}, min_age = {min_age},
                contact_language = CASE WHEN {new_address} THEN '' ELSE contact_language END,
                modification_time = {now}
          WHERE id = {session_id}"
    )
    .update()
    .await?;
    if duration != current.duration {
        resize(tx, session_id, &duration).await?;
    }
    logged_changes.extend(answers::save(tx, session_id, restores, &[]).await?);
    if !logged_changes.is_empty() {
        let logged = crate::dialect::JsonText(Value::Array(logged_changes).to_string());
        db::query!(
            tx,
            "INSERT INTO content_change_log (changes, creation_time, event_id, session_id, user_id)
             VALUES ({logged}, {now}, {event_id}, {session_id}, {user_id})"
        )
        .insert()
        .await?;
    }
    Ok(participants_limit != current.participants_limit
        && (participants_limit == 0 || participants_limit > current.participants_limit))
}

/// Django's `SessionContentEditService.revert`: under the session's lock, the session's latest
/// change set back, itself logged as a content edit.
async fn revert(panel: &Panel, log_id: i64) -> laravel::Result<Reverted> {
    let (event_id, user_id) = (panel.event.id, panel.user_id);
    let now = panel.context.now_stored();
    write::transaction(async |tx| {
        let logged: Option<LoggedChange> = db::query!(
            tx,
            "SELECT session_id, CAST(changes AS TEXT) AS changes FROM content_change_log
              WHERE id = {log_id} AND event_id = {event_id}"
        )
        .select_one_as()
        .await?;
        let Some(logged) = logged else {
            return Ok(Reverted::Missing);
        };
        let session_id = logged.session_id;
        enroll::lock_session(tx, session_id).await?;
        let latest = db::query!(
            tx,
            "SELECT id FROM content_change_log WHERE event_id = {event_id} AND session_id = {session_id}
              ORDER BY creation_time DESC, id DESC LIMIT 1"
        )
        .scalar::<i64>()
        .await?;
        if latest != Some(log_id) {
            return Ok(Reverted::NotLatest);
        }
        let changes = serde_json::from_str::<Value>(&logged.changes)
            .ok()
            .and_then(|all| all.as_array().cloned())
            .unwrap_or_default();
        let (update, restores) = inverse(&changes);
        if update.is_empty() && restores.is_empty() {
            return Ok(Reverted::NotRevertible);
        }
        let current: Option<Current> = db::query!(
            tx,
            "SELECT title, facilitator_name, description, contact_email, duration, category_id,
                    participants_limit, min_age
               FROM session WHERE id = {session_id}"
        )
        .select_one_as()
        .await?;
        let Some(current) = current else {
            return Ok(Reverted::Missing);
        };
        let target = Inverse {
            session_id,
            update: &update,
            restores: &restores,
        };
        let frees_seats = restore(tx, &target, &current, (event_id, user_id, &now)).await?;
        Ok(Reverted::Done { frees_seats })
    })
    .await
}

pub(crate) async fn revert_change(
    Params((slug, log_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let outcome = revert(&panel, log_id).await?;
    let (level, message) = match outcome {
        Reverted::Missing => ("error", "Change not found."),
        Reverted::NotLatest => ("error", "Only the latest change for a session can be reverted."),
        Reverted::NotRevertible => (
            "error",
            "This change cannot be reverted: cover image and assignment changes are not restorable.",
        ),
        Reverted::Done { .. } => ("success", "Change reverted."),
    };
    tracing::info!(
        event_id = panel.event.id,
        log_id,
        by = panel.user_id,
        outcome = message,
        "content change revert"
    );
    if matches!(outcome, Reverted::Done { frees_seats: true }) {
        let session_id = db::query!("SELECT session_id FROM content_change_log WHERE id = {log_id}")
            .scalar::<i64>()
            .await?;
        if let Some(session_id) = session_id {
            enroll::refill(&panel.context, &panel.event.slug, session_id).await?;
        }
    }
    inertia::flash(level, panel.t(message))?;
    Ok(Redirect::to(panel.url("proposals/log/")).into_response())
}
