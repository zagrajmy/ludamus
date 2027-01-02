//! Django's session tools that change one row of the token event (`programme_tools.py`):
//! the host line, and a personal-data field's type.

use laravel::db;
use serde::Serialize;

use crate::http::handlers::panel_personal_data::{self, Switch};
use crate::mcp::args::Args;
use crate::mcp::json::{iso, pretty};
use crate::mcp::tools::events::token_event;
use crate::mcp::tools::programme::personal_data_fields;
use crate::mcp::tools::sphere::media;
use crate::mcp::tools::{Actor, Outcome, ToolError, refuse};
use crate::stamp::Stamp;

#[derive(db::FromRow)]
struct SessionRow {
    category_id: Option<i64>,
    contact_email: String,
    contact_language: String,
    creation_time: Stamp,
    description: String,
    duration: String,
    min_age: i64,
    modification_time: Stamp,
    participants_limit: i64,
    pk: i64,
    presenter_id: Option<i64>,
    facilitator_name: String,
    slug: String,
    status: String,
    title: String,
    cover_image: String,
    cover_image_original_name: String,
}

/// Django's `SessionDTO`, in its field order.
#[derive(Serialize)]
struct SessionRecord {
    category_id: Option<i64>,
    contact_email: String,
    contact_language: String,
    creation_time: String,
    description: String,
    duration: String,
    min_age: i64,
    modification_time: String,
    participants_limit: i64,
    pk: i64,
    presenter_id: Option<i64>,
    facilitator_name: String,
    slug: String,
    status: String,
    title: String,
    cover_image_url: String,
    cover_image_original_name: String,
}

/// Django's `read_by_event`: the event's session, or `None` for another event's.
pub(super) async fn session_record(event_id: i64, session_id: i64) -> laravel::Result<Option<String>> {
    let row: Option<SessionRow> = db::query!(
        "SELECT category_id, contact_email, contact_language, creation_time, description, duration, min_age,
                modification_time, participants_limit, id AS pk, presenter_id, facilitator_name, slug, status,
                title, cover_image, cover_image_original_name
           FROM session WHERE id = {session_id} AND event_id = {event_id} AND deleted_at IS NULL"
    )
    .select_one_as()
    .await?;
    Ok(row.map(|row| {
        pretty(&SessionRecord {
            category_id: row.category_id,
            contact_email: row.contact_email,
            contact_language: row.contact_language,
            creation_time: iso(&row.creation_time),
            description: row.description,
            duration: row.duration,
            min_age: row.min_age,
            modification_time: iso(&row.modification_time),
            participants_limit: row.participants_limit,
            pk: row.pk,
            presenter_id: row.presenter_id,
            facilitator_name: row.facilitator_name,
            slug: row.slug,
            status: row.status,
            title: row.title,
            cover_image_url: media(&row.cover_image),
            cover_image_original_name: row.cover_image_original_name,
        })
    }))
}

/// Django's `OrganizerUpdateSessionTool`: the host line of one of the token event's sessions.
pub(super) async fn update_session(actor: &Actor, mut args: Args) -> Outcome {
    let session_id = args.int("pk");
    let facilitator_name = args.string("facilitator_name");
    refuse!(args.finish());
    let event = refuse!(token_event(actor).await?);
    let event_id = event.pk;
    let now = Stamp::at(laravel::now().timestamp());
    let updated = db::query!(
        "UPDATE session SET facilitator_name = {facilitator_name}, modification_time = {now}
          WHERE id = {session_id} AND event_id = {event_id} AND deleted_at IS NULL"
    )
    .update()
    .await?;
    if updated == 0 {
        return Ok(Err(ToolError::NotFound));
    }
    crate::note!(event_id, session_id, "session host line set over MCP");
    Ok(session_record(event_id, session_id).await?.ok_or(ToolError::NotFound))
}

/// Django's `OrganizerSetPersonalDataFieldTypeTool`.
pub(super) async fn set_personal_data_field_type(actor: &Actor, mut args: Args) -> Outcome {
    let slug = args.string("slug");
    let field_type = args.choice("field_type", &["text", "discord"]);
    refuse!(args.finish());
    let event = refuse!(token_event(actor).await?);
    match panel_personal_data::set_field_type(event.pk, &slug, &field_type).await? {
        Switch::NotFound => Ok(Err(ToolError::NotFound)),
        Switch::Refused => Ok(Err(ToolError::Message(
            "Only text and Discord username fields can switch type".to_owned(),
        ))),
        Switch::Done(field_id) => {
            let fields = personal_data_fields(event.pk, Some(field_id)).await?;
            Ok(fields.first().map(pretty).ok_or(ToolError::NotFound))
        }
    }
}
