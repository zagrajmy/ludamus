//! Django's programme import tools (`programme_tools.py`): accepted sessions made from a
//! source row, idempotently, and their placement on the timetable, one at a time or up to
//! 250 per call. Each goes through the writer the panel uses: the proposal form's insert and
//! the schedule tab's placement checks and write.

use crate::write;
use std::collections::HashSet;

use laravel::db;
use serde_json::{Map, Value, json};

use laravel::prelude::*;

use crate::http::context::{parse_stored, stored};
use crate::http::handlers::panel_proposal_form::normalize_duration;
use crate::http::handlers::panel_timetable_writes::{self, Refusal, Rejection, Target};
use crate::import::session::{NewSession, insert_session};
use crate::mcp::args::{Args, Aware};
use crate::mcp::json::dumps;
use crate::mcp::tools::events::selected_event;
use crate::mcp::tools::sessions::session_record;
use crate::mcp::tools::{EventTarget, Outcome, ToolError, refuse};

const SOURCE_ROW_ID_MAX_LENGTH: usize = 64;
const BATCH_MAX_LENGTH: usize = 250;
// NOTE: `session_min_age_range`, the database's own bound on `min_age`.
const MIN_AGE_MAX: i64 = 80;

/// Django's `_CreateSessionInput`.
struct Draft {
    source_row_id: String,
    title: String,
    category_id: i64,
    description: String,
    duration: String,
    facilitator_name: Option<String>,
    facilitator_ids: Vec<i64>,
    track_ids: Vec<i64>,
    participants_limit: i64,
    min_age: i64,
}

fn read_draft(args: &mut Args) -> Draft {
    let raw_source = args.text("source_row_id", SOURCE_ROW_ID_MAX_LENGTH);
    let source_row_id = raw_source.trim().to_owned();
    if source_row_id.is_empty()
        && raw_source.chars().count() <= SOURCE_ROW_ID_MAX_LENGTH
        && args.is_string("source_row_id")
    {
        args.invalid("source_row_id", "source_row_id must be non-empty");
    }
    let title = args.name("title", true).unwrap_or_default();
    let category_id = args.int("category_id");
    let description = args.string_or("description", "");
    let raw_duration = args.string_or("duration", "");
    let duration = normalize_duration(&raw_duration);
    if !raw_duration.is_empty() && duration.is_empty() {
        args.invalid("duration", "duration must be a positive ISO-8601 duration");
    }
    Draft {
        source_row_id,
        title,
        category_id,
        description,
        duration,
        facilitator_name: args.optional_string("facilitator_name"),
        facilitator_ids: args.optional_ints("facilitator_ids"),
        track_ids: args.optional_ints("track_ids"),
        participants_limit: args.int_or("participants_limit", 0),
        min_age: args.int_or("min_age", 0),
    }
}

/// The session a source row made in the event, and whether it is in the bin.
async fn session_by_ident(event_id: i64, ident: &str) -> laravel::Result<Option<(i64, bool)>> {
    let found: Option<(i64, Option<String>)> =
        db::query!("SELECT id, deleted_at FROM session WHERE event_id = {event_id} AND ident = {ident}")
            .select_one_as()
            .await?;
    Ok(found.map(|(id, deleted_at)| (id, deleted_at.is_some())))
}

fn found(count: Option<i64>) -> bool {
    count.unwrap_or(0) > 0
}

/// Django's `_validate_create_draft`: the category, hosts and tracks all belong to the event.
async fn references_in_event(
    event_id: i64,
    draft: &Draft,
    facilitator_ids: &[i64],
    track_ids: &[i64],
) -> laravel::Result<bool> {
    let category_id = draft.category_id;
    let category =
        db::query!("SELECT COUNT(*) FROM proposal_category WHERE id = {category_id} AND event_id = {event_id}")
            .scalar::<i64>()
            .await?;
    if !found(category) {
        return Ok(false);
    }
    for facilitator_id in facilitator_ids {
        let count = db::query!(
            "SELECT COUNT(*) FROM facilitator WHERE id = {facilitator_id} AND event_id = {event_id} AND deleted_at IS NULL"
        )
        .scalar::<i64>()
        .await?;
        if !found(count) {
            return Ok(false);
        }
    }
    for track_id in track_ids {
        let count = db::query!("SELECT COUNT(*) FROM track WHERE id = {track_id} AND event_id = {event_id}")
            .scalar::<i64>()
            .await?;
        if !found(count) {
            return Ok(false);
        }
    }
    Ok(true)
}

fn distinct(ids: &[i64]) -> Vec<i64> {
    let mut seen = HashSet::new();
    ids.iter().copied().filter(|id| seen.insert(*id)).collect()
}

/// Django's `_create_session`: the session the source row already made, or a new accepted one.
async fn create_one(event_id: i64, draft: &Draft) -> laravel::Result<Result<String, ToolError>> {
    if !(0..=MIN_AGE_MAX).contains(&draft.min_age) {
        return Ok(Err(ToolError::Message(format!(
            "min_age must be between 0 and {MIN_AGE_MAX}"
        ))));
    }
    let found = session_by_ident(event_id, &draft.source_row_id).await?;
    let session_id = match found {
        Some((session_id, false)) => session_id,
        // NOTE: a binned session still holds its key, so Django's insert hits the unique index.
        Some((_, true)) => return Ok(Err(ToolError::Message("Could not create session".to_owned()))),
        None => {
            let facilitator_ids = distinct(&draft.facilitator_ids);
            let track_ids = distinct(&draft.track_ids);
            if !references_in_event(event_id, draft, &facilitator_ids, &track_ids).await? {
                return Ok(Err(ToolError::NotFound));
            }
            if draft.participants_limit < 0 {
                return Ok(Err(ToolError::Message("Could not create session".to_owned())));
            }
            let facilitator_name = draft.facilitator_name.as_deref().unwrap_or(&draft.title);
            let row = NewSession {
                title: &draft.title,
                category_id: Some(draft.category_id),
                facilitator_name,
                contact_email: "",
                description: &draft.description,
                min_age: draft.min_age,
                participants_limit: draft.participants_limit,
                duration: &draft.duration,
                cover_image: "",
                cover_name: "",
                facilitator_ids: &facilitator_ids,
                track_ids: &track_ids,
                status: "accepted",
                ident: &draft.source_row_id,
                slug_fallback: "session",
            };
            let now = stored(laravel::now().timestamp());
            let session_id = write::transaction(async |tx| insert_session(tx, event_id, &now, &row).await).await?;
            crate::note!(event_id, session_id, "accepted session imported over MCP");
            session_id
        }
    };
    Ok(session_record(event_id, session_id).await?.ok_or(ToolError::NotFound))
}

/// Django's `OrganizerCreateSessionTool`.
pub(super) async fn create_session(target: &EventTarget, mut args: Args) -> Outcome {
    let draft = read_draft(&mut args);
    refuse!(args.finish());
    let event = refuse!(selected_event(target).await?);
    create_one(event.pk, &draft).await
}

/// Django's `_batch_response`: every item's outcome in input order, a refusal when any failed.
fn batch(
    results: Vec<(Value, Result<String, ToolError>)>,
    key_name: &str,
    payload_key: &str,
) -> Result<String, ToolError> {
    let total = results.len();
    let mut failed = 0_usize;
    let mut entries = Vec::with_capacity(total);
    for (index, (key, outcome)) in results.into_iter().enumerate() {
        let mut entry = Map::new();
        entry.insert("index".to_owned(), json!(index));
        entry.insert(key_name.to_owned(), key);
        match outcome {
            Ok(text) => {
                entry.insert("status".to_owned(), json!("ok"));
                entry.insert(
                    payload_key.to_owned(),
                    serde_json::from_str(&text).unwrap_or(Value::Null),
                );
            }
            Err(error) => {
                failed = failed.saturating_add(1);
                let reason = match error {
                    ToolError::NotFound => "Resource not found".to_owned(),
                    ToolError::Message(message) => message,
                };
                entry.insert("status".to_owned(), json!("failed"));
                entry.insert("error".to_owned(), json!(reason));
            }
        }
        entries.push(Value::Object(entry));
    }
    let body = json!({
        "summary": {"total": total, "succeeded": total.saturating_sub(failed), "failed": failed},
        "results": entries,
    });
    let text = dumps(&body);
    if failed > 0 {
        Err(ToolError::Message(text))
    } else {
        Ok(text)
    }
}

/// Django's `OrganizerCreateSessionsTool`.
pub(super) async fn create_sessions(target: &EventTarget, mut args: Args) -> Outcome {
    let drafts = args.models("sessions", "_CreateSessionInput", (1, BATCH_MAX_LENGTH), read_draft);
    if let Some(drafts) = &drafts {
        let keys: HashSet<&str> = drafts.iter().map(|draft| draft.source_row_id.as_str()).collect();
        if keys.len() != drafts.len() {
            args.invalid("sessions", "source_row_id values must be unique within a batch");
        }
    }
    refuse!(args.finish());
    let event = refuse!(selected_event(target).await?);
    let mut results = Vec::new();
    for draft in drafts.unwrap_or_default() {
        let outcome = create_one(event.pk, &draft).await?;
        results.push((json!(draft.source_row_id), outcome));
    }
    Ok(batch(results, "source_row_id", "session"))
}

/// Django's `_AssignSessionInput`.
struct Placement {
    start: Aware,
    end: Aware,
    session_id: i64,
    space_id: Option<i64>,
}

fn read_placement(args: &mut Args) -> Placement {
    Placement {
        start: args.datetime("start_time"),
        end: args.datetime("end_time"),
        session_id: args.int("session_id"),
        space_id: args.optional_int("space_id"),
    }
}

/// Django's `_assign_session`, through the schedule tab's checks and write.
async fn assign_one(user_id: i64, event_id: i64, placement: &Placement) -> laravel::Result<Result<String, ToolError>> {
    let rejected = |message: &str| Ok(Err(ToolError::Message(message.to_owned())));
    let start = parse_stored(&placement.start.stored).or_abort(500)?;
    let end = parse_stored(&placement.end.stored).or_abort(500)?;
    if end <= start {
        return rejected("end_time must be after start_time");
    }
    let target = Target {
        session_id: placement.session_id,
        space_id: placement.space_id,
        start,
        end,
    };
    match panel_timetable_writes::place(event_id, user_id, &target).await? {
        Some(Refusal::NotFound) => return Ok(Err(ToolError::NotFound)),
        Some(Refusal::Rejected(Rejection::SpaceRequired)) => {
            return rejected("This event places every session in a space.");
        }
        Some(Refusal::Rejected(Rejection::NotAccepted)) => {
            let session_id = placement.session_id;
            return rejected(&format!("Session {session_id} is not in ACCEPTED status"));
        }
        Some(Refusal::Rejected(Rejection::BeforePublication)) => {
            return rejected(
                "start_time is before the event's publication_time; move the publication first (update_event)",
            );
        }
        Some(Refusal::Rejected(Rejection::Invalid)) => return rejected("end_time must be after start_time"),
        None => {}
    }
    crate::note!(
        event_id,
        session_id = placement.session_id,
        space_id = placement.space_id,
        "session placed over MCP"
    );
    Ok(Ok(dumps(
        &json!({"session_id": placement.session_id, "space_id": placement.space_id}),
    )))
}

/// Django's `OrganizerAssignSessionTool`.
pub(super) async fn assign_session(target: &EventTarget, mut args: Args) -> Outcome {
    let placement = read_placement(&mut args);
    refuse!(args.finish());
    let event = refuse!(selected_event(target).await?);
    assign_one(target.user, event.pk, &placement).await
}

/// Django's `OrganizerAssignSessionsTool`.
pub(super) async fn assign_sessions(target: &EventTarget, mut args: Args) -> Outcome {
    let placements = args.models(
        "assignments",
        "_AssignSessionInput",
        (1, BATCH_MAX_LENGTH),
        read_placement,
    );
    if let Some(placements) = &placements {
        let ids: HashSet<i64> = placements.iter().map(|placement| placement.session_id).collect();
        if ids.len() != placements.len() {
            args.invalid("assignments", "session_id values must be unique within a batch");
        }
    }
    refuse!(args.finish());
    let event = refuse!(selected_event(target).await?);
    let mut results = Vec::new();
    for placement in placements.unwrap_or_default() {
        let outcome = assign_one(target.user, event.pk, &placement).await?;
        results.push((json!(placement.session_id), outcome));
    }
    Ok(batch(results, "session_id", "assignment"))
}
