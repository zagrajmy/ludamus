//! Django's programme write tools (`gates/mcp/programme_tools.py`), each through the writer
//! the panel page uses. Django runs them with no request language, so its model refusals
//! read in `LANGUAGE_CODE`, Polish.

use laravel::db;
use serde_json::json;

use crate::http::context::Locale;
use crate::http::handlers::panel_time_slots;
use crate::http::handlers::panel_venues::{self, Cleaned};
use crate::mcp::args::Args;
use crate::mcp::json::pretty;
use crate::mcp::tools::events::token_event;
use crate::mcp::tools::{Actor, Outcome, ToolError, refuse};

/// Django's `LANGUAGE_CODE`, the language a tool call's refusals are in.
const TOOL_LOCALE: Locale = Locale::Pl;
const TEXT_MAX_LENGTH: usize = 255;

#[derive(db::FromRow)]
struct SpaceRecord {
    pk: i64,
    event_id: i64,
    parent_id: Option<i64>,
    name: String,
    slug: String,
    capacity: Option<i64>,
    description: String,
    location: String,
    order: i64,
    programme_order: i64,
}

/// Django's `SpaceRecordDTO` of one of the event's spaces.
async fn space_record(event_id: i64, space_id: i64) -> laravel::Result<Option<String>> {
    let row: Option<SpaceRecord> = db::query!(
        r#"SELECT id AS pk, event_id, parent_id, name, slug, capacity, description, location,
                  "order" AS "order", programme_order
             FROM space WHERE id = {space_id} AND event_id = {event_id}"#
    )
    .select_one_as()
    .await?;
    Ok(row.map(|row| {
        pretty(&json!({
            "pk": row.pk,
            "event_id": row.event_id,
            "parent_id": row.parent_id,
            "name": row.name,
            "slug": row.slug,
            "capacity": row.capacity,
            "description": row.description,
            "location": row.location,
            "order": row.order,
            "programme_order": row.programme_order,
        }))
    }))
}

async fn space_in_event(event_id: i64, space_id: i64) -> laravel::Result<bool> {
    let found = db::query!("SELECT COUNT(*) FROM space WHERE id = {space_id} AND event_id = {event_id}")
        .scalar::<i64>()
        .await?
        .unwrap_or(0);
    Ok(found > 0)
}

/// `Space.full_clean`'s field check on `location`: `MaxLengthValidator`'s message, whose
/// Polish is Django's own catalog (not the project's), in the plural form 255 takes.
fn location_refusal(location: &str) -> Option<String> {
    let length = location.chars().count();
    (length > TEXT_MAX_LENGTH)
        .then(|| format!("Upewnij się, że ta wartość ma co najwyżej {TEXT_MAX_LENGTH} znaków (obecnie ma {length})."))
}

async fn write(event_id: i64, space: Option<i64>, parent: Option<i64>, fields: &Cleaned) -> Outcome {
    if let Some(refusal) = location_refusal(&fields.location) {
        return Ok(Err(ToolError::Message(refusal)));
    }
    let id = refuse!(
        panel_venues::write_space(TOOL_LOCALE, event_id, space, parent, fields)
            .await?
            .map_err(ToolError::Message)
    );
    tracing::info!(
        event_id,
        space_id = id,
        created = space.is_none(),
        "space written over MCP"
    );
    Ok(space_record(event_id, id).await?.ok_or(ToolError::NotFound))
}

/// Django's `OrganizerCreateSpaceTool`.
pub(super) async fn create_space(actor: &Actor, mut args: Args) -> Outcome {
    let name = args.name("name", true).unwrap_or_default();
    let parent_id = args.optional_int("parent_id");
    let capacity = args.optional_int("capacity");
    args.at_least("capacity", capacity, 0);
    let description = args.string_or("description", "");
    let location = args.string_or("location", "");
    refuse!(args.finish());
    let event = refuse!(token_event(actor).await?);
    if let Some(parent) = parent_id
        && !space_in_event(event.pk, parent).await?
    {
        return Ok(Err(ToolError::NotFound));
    }
    let fields = Cleaned {
        name,
        capacity,
        location,
        description,
    };
    write(event.pk, None, parent_id, &fields).await
}

#[derive(db::FromRow)]
struct CurrentSpace {
    parent_id: Option<i64>,
    name: String,
    capacity: Option<i64>,
    description: String,
    location: String,
}

/// Django's `OrganizerUpdateSpaceTool`: only the fields the call names change, and
/// `parent_id: "root"` moves the space to the top level.
pub(super) async fn update_space(actor: &Actor, mut args: Args) -> Outcome {
    let pk = args.int("pk");
    let name = args.name("name", false);
    let to_root = args.is("parent_id", "root");
    let parent_id = if to_root { None } else { args.optional_int("parent_id") };
    let capacity = args.optional_int("capacity");
    let description = args.optional_string("description");
    let location = args.optional_string("location");
    refuse!(args.finish());
    let event = refuse!(token_event(actor).await?);
    let event_id = event.pk;
    let current: Option<CurrentSpace> = db::query!(
        "SELECT parent_id, name, capacity, description, location FROM space
          WHERE id = {pk} AND event_id = {event_id}"
    )
    .select_one_as()
    .await?;
    let current = refuse!(current.ok_or(ToolError::NotFound));
    let parent = match parent_id {
        Some(parent) if !space_in_event(event_id, parent).await? => return Ok(Err(ToolError::NotFound)),
        Some(parent) => Some(parent),
        None if to_root => None,
        None => current.parent_id,
    };
    let fields = Cleaned {
        name: name.unwrap_or(current.name),
        capacity: capacity.or(current.capacity),
        location: location.unwrap_or(current.location),
        description: description.unwrap_or(current.description),
    };
    write(event_id, Some(pk), parent, &fields).await
}

/// Django's `OrganizerCreateTimeSlotTool`: `TimeSlotSavedDTO`, or the refusals' codes.
pub(super) async fn create_time_slot(actor: &Actor, mut args: Args) -> Outcome {
    let start = args.datetime("start_time");
    let end = args.datetime("end_time");
    refuse!(args.finish());
    let event = refuse!(token_event(actor).await?);
    let (slot_id, widened) = match panel_time_slots::create_slot(event.pk, &start.stored, &end.stored).await? {
        Ok(created) => created,
        Err(refusals) => {
            let codes: Vec<&str> = refusals.iter().map(|refusal| refusal.code()).collect();
            return Ok(Err(ToolError::Message(codes.join(", "))));
        }
    };
    tracing::info!(
        event_id = event.pk,
        slot_id,
        widened,
        "availability window created over MCP"
    );
    Ok(Ok(pretty(&json!({
        "slot": { "end_time": end.echoed, "pk": slot_id, "start_time": start.echoed },
        "event_dates_widened": widened,
    }))))
}
