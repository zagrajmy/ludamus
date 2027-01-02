//! Django's programme write tools (`gates/mcp/programme_tools.py`), each through the writer
//! the panel page uses. Django runs them with no request language, so its model refusals
//! read in `LANGUAGE_CODE`, Polish.

use crate::write;
use laravel::db;
use serde_json::json;

use crate::http::context::Locale;
use crate::http::handlers::panel_venues::{self, Cleaned};
use crate::http::handlers::{panel_facilitators, panel_time_slots, panel_tracks};
use crate::mcp::args::Args;
use crate::mcp::json::pretty;
use crate::mcp::tools::events::selected_event;
use crate::mcp::tools::{EventTarget, Outcome, ToolError, refuse};
use crate::stamp::Stamp;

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
    crate::note!(
        event_id,
        space_id = id,
        created = space.is_none(),
        "space written over MCP"
    );
    Ok(space_record(event_id, id).await?.ok_or(ToolError::NotFound))
}

/// Django's `OrganizerCreateSpaceTool`.
pub(super) async fn create_space(target: &EventTarget, mut args: Args) -> Outcome {
    let name = args.name("name", true).unwrap_or_default();
    let parent_id = args.optional_int("parent_id");
    let capacity = args.optional_int("capacity");
    args.at_least("capacity", capacity, 0);
    let description = args.string_or("description", "");
    let location = args.string_or("location", "");
    refuse!(args.finish());
    let event = refuse!(selected_event(target).await?);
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
pub(super) async fn update_space(target: &EventTarget, mut args: Args) -> Outcome {
    let pk = args.int("pk");
    let name = args.name("name", false);
    let to_root = args.is("parent_id", "root");
    let parent_id = if to_root { None } else { args.optional_int("parent_id") };
    let capacity = args.optional_int("capacity");
    let description = args.optional_string("description");
    let location = args.optional_string("location");
    refuse!(args.finish());
    let event = refuse!(selected_event(target).await?);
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
pub(super) async fn create_time_slot(target: &EventTarget, mut args: Args) -> Outcome {
    let start = args.datetime("start_time");
    let end = args.datetime("end_time");
    refuse!(args.finish());
    let event = refuse!(selected_event(target).await?);
    let (slot_id, widened) = match panel_time_slots::create_slot(event.pk, &start.stored, &end.stored).await? {
        Ok(created) => created,
        Err(refusals) => {
            let codes: Vec<&str> = refusals.iter().map(|refusal| refusal.code()).collect();
            return Ok(Err(ToolError::Message(codes.join(", "))));
        }
    };
    crate::note!(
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

#[derive(db::FromRow)]
struct FacilitatorRecord {
    accreditation_type: String,
    deleted_at: Option<Stamp>,
    display_name: String,
    event_id: i64,
    guild_id: Option<i64>,
    ident: String,
    internal_comment: String,
    is_collective: bool,
    organizer_id: Option<i64>,
    organizer_name: Option<String>,
    pk: i64,
    slug: String,
    user_id: Option<i64>,
}

/// Django's `FacilitatorDTO` of a live facilitator of the event, by display name.
async fn facilitator_named(event_id: i64, display_name: &str) -> laravel::Result<Option<FacilitatorRecord>> {
    db::query!(
        "SELECT f.accreditation_type AS accreditation_type, f.deleted_at AS deleted_at,
                f.display_name AS display_name, f.event_id AS event_id, f.guild_id AS guild_id, f.ident AS ident,
                f.internal_comment AS internal_comment, f.is_collective AS is_collective,
                f.organizer_id AS organizer_id, o.name AS organizer_name, f.id AS pk, f.slug AS slug,
                f.user_id AS user_id
           FROM facilitator f LEFT JOIN \"user\" o ON o.id = f.organizer_id
          WHERE f.event_id = {event_id} AND f.display_name = {display_name} AND f.deleted_at IS NULL
          ORDER BY f.id LIMIT 1"
    )
    .select_one_as()
    .await
}

fn facilitator_json(row: &FacilitatorRecord, organizer_name: Option<&str>) -> String {
    pretty(&json!({
        "accreditation_type": row.accreditation_type,
        "deleted_at": row.deleted_at.as_deref().map(crate::mcp::json::iso),
        "display_name": row.display_name,
        "event_id": row.event_id,
        "guild_id": row.guild_id,
        "ident": row.ident,
        "internal_comment": row.internal_comment,
        "is_collective": row.is_collective,
        "organizer_id": row.organizer_id,
        "organizer_name": organizer_name,
        "pk": row.pk,
        "slug": row.slug,
        "user_id": row.user_id,
    }))
}

/// Django's `OrganizerFindOrCreateFacilitatorTool`: the event's facilitator with exactly this
/// name, or a new one without accreditation. A created row comes back as Django's `create`
/// returns it, without the organizer's name.
pub(super) async fn find_or_create_facilitator(target: &EventTarget, mut args: Args) -> Outcome {
    let display_name = args.name("display_name", true).unwrap_or_default();
    refuse!(args.finish());
    let event = refuse!(selected_event(target).await?);
    let event_id = event.pk;
    if let Some(found) = facilitator_named(event_id, &display_name).await? {
        return Ok(Ok(facilitator_json(&found, found.organizer_name.as_deref())));
    }
    let name = display_name.as_str();
    let created = write::transaction(async |tx| {
        panel_facilitators::insert_facilitator(
            tx,
            panel_facilitators::NewFacilitator {
                event_id,
                display_name: name,
                accreditation: "none",
                organizer_id: None,
                is_collective: false,
            },
        )
        .await
    })
    .await?;
    crate::note!(event_id, facilitator_id = ?created, "facilitator created over MCP");
    let found = refuse!(
        facilitator_named(event_id, &display_name)
            .await?
            .ok_or(ToolError::NotFound)
    );
    Ok(Ok(facilitator_json(&found, None)))
}

#[derive(db::FromRow)]
struct TrackRecord {
    creation_time: Stamp,
    event_id: i64,
    is_public: bool,
    modification_time: Stamp,
    name: String,
    pk: i64,
    slug: String,
}

/// Django's `TrackDTO` of the event's track with exactly this name.
async fn track_named(event_id: i64, name: &str) -> laravel::Result<Option<String>> {
    let row: Option<TrackRecord> = db::query!(
        "SELECT creation_time, event_id, is_public, modification_time, name, id AS pk, slug
           FROM track WHERE event_id = {event_id} AND name = {name} ORDER BY id LIMIT 1"
    )
    .select_one_as()
    .await?;
    Ok(row.map(|row| {
        pretty(&json!({
            "creation_time": crate::mcp::json::iso(&row.creation_time),
            "event_id": row.event_id,
            "is_public": row.is_public,
            "modification_time": crate::mcp::json::iso(&row.modification_time),
            "name": row.name,
            "pk": row.pk,
            "slug": row.slug,
        }))
    }))
}

/// Django's `OrganizerCreateTrackTool` (`find_or_create`): the selection is scoped first, so
/// a foreign id is refused whether or not the name is taken; a taken name returns that track.
pub(super) async fn create_track(target: &EventTarget, mut args: Args) -> Outcome {
    let name = args.name("name", true).unwrap_or_default();
    let is_public = args.flag("is_public", true);
    let wanted_spaces = args.optional_ints("space_ids");
    let wanted_managers = args.optional_ints("manager_ids");
    refuse!(args.finish());
    let event = refuse!(selected_event(target).await?);
    let sphere_id = target.sphere;
    let chosen = panel_tracks::scoped_selection(
        event.pk,
        sphere_id,
        Some(wanted_spaces.into_iter().collect()),
        Some(wanted_managers.into_iter().collect()),
    )
    .await?;
    let Some((space_ids, manager_ids)) = chosen else {
        return Ok(Err(ToolError::Message(
            "space_ids must belong to this event and manager_ids to its sphere".to_owned(),
        )));
    };
    if let Some(found) = track_named(event.pk, &name).await? {
        return Ok(Ok(found));
    }
    let cleaned = panel_tracks::Cleaned {
        name,
        is_public,
        space_ids,
        manager_ids,
    };
    if let Some((track_id, slug)) = panel_tracks::insert_track(event.pk, &cleaned).await? {
        crate::note!(event_id = event.pk, track_id, track = %slug, "track created over MCP");
    }
    Ok(track_named(event.pk, &cleaned.name).await?.ok_or(ToolError::NotFound))
}
