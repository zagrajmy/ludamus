//! Django's event reads: `list_events`, `get_event` and `get_current_event`.

use laravel::db;
use serde_json::{Value, json};

use crate::mcp::args::Args;
use crate::mcp::json::{iso, pretty};
use crate::mcp::tools::sphere::{media, sphere_row};
use crate::mcp::tools::{Actor, Outcome, ToolError, refuse};
use crate::stamp::Stamp;

#[derive(db::FromRow)]
pub(super) struct EventRow {
    address: String,
    allow_facilitator_session_edit: Option<bool>,
    require_session_space: Option<bool>,
    auto_confirm_sessions: bool,
    description: String,
    pub(super) end_time: String,
    name: String,
    pub(super) pk: i64,
    proposal_end_time: Option<Stamp>,
    proposal_start_time: Option<Stamp>,
    pub(super) publication_time: Option<String>,
    pub(super) slug: String,
    sphere_id: i64,
    pub(super) start_time: String,
    use_session_cover_placeholders: bool,
    use_participants_label: bool,
    pub(super) parley_enabled: Option<bool>,
    visibility: String,
    cover_image: String,
    cover_image_original_name: String,
    logo: String,
    logo_original_name: String,
}

/// Django's `read_in_sphere` and `read_by_slug`: a live event of the sphere, by id or slug.
pub(super) async fn event_in_sphere(sphere_id: i64, id: Option<i64>, slug: &str) -> laravel::Result<Option<EventRow>> {
    db::query!(
        "SELECT address, allow_facilitator_session_edit, require_session_space, auto_confirm_sessions,
                description, end_time, name, id AS pk, proposal_end_time, proposal_start_time, publication_time,
                slug, sphere_id, start_time, use_session_cover_placeholders, use_participants_label,
                parley_enabled, visibility, cover_image, cover_image_original_name, logo, logo_original_name
           FROM event
          WHERE sphere_id = {sphere_id} AND deleted_at IS NULL
            AND (({id} IS NOT NULL AND id = {id}) OR ({id} IS NULL AND slug = {slug}))"
    )
    .select_one_as()
    .await
}

/// Django's `event_json`: the event, and whether its chat is on in the end (Django's
/// `event_chat_on`: the event's own choice, else the sphere's, and never while the sphere's
/// chat is off).
pub(super) async fn event_json(sphere_id: i64, row: EventRow) -> laravel::Result<String> {
    let (sphere_chat, sphere_default) = sphere_row(sphere_id)
        .await?
        .map_or((false, false), |sphere| sphere.chat());
    let effective = sphere_chat && row.parley_enabled.unwrap_or(sphere_default);
    let mut view = event_view(&row);
    if let Some(fields) = view.as_object_mut() {
        fields.insert("parley_enabled_effective".to_owned(), Value::Bool(effective));
    }
    Ok(pretty(&view))
}

/// Django's `EventDTO`, fields in its order.
pub(super) fn event_view(row: &EventRow) -> Value {
    json!({
        "address": row.address,
        "allow_facilitator_session_edit": row.allow_facilitator_session_edit,
        "require_session_space": row.require_session_space,
        "auto_confirm_sessions": row.auto_confirm_sessions,
        "description": row.description,
        "end_time": iso(&row.end_time),
        "name": row.name,
        "pk": row.pk,
        "proposal_end_time": row.proposal_end_time.as_deref().map(iso),
        "proposal_start_time": row.proposal_start_time.as_deref().map(iso),
        "publication_time": row.publication_time.as_deref().map(iso),
        "slug": row.slug,
        "sphere_id": row.sphere_id,
        "start_time": iso(&row.start_time),
        "use_session_cover_placeholders": row.use_session_cover_placeholders,
        "use_participants_label": row.use_participants_label,
        "parley_enabled": row.parley_enabled,
        "visibility": row.visibility,
        "cover_image_url": media(&row.cover_image),
        "cover_image_original_name": row.cover_image_original_name,
        "logo_url": media(&row.logo),
        "logo_original_name": row.logo_original_name,
    })
}

/// Django's `require_event`: an event of the actor's sphere, or "Resource not found".
pub(super) async fn require_event(actor: &Actor, event_id: i64) -> laravel::Result<Result<EventRow, ToolError>> {
    let sphere_id = match actor.sphere() {
        Ok(sphere_id) => sphere_id,
        Err(error) => return Ok(Err(error)),
    };
    Ok(event_in_sphere(sphere_id, Some(event_id), "")
        .await?
        .ok_or(ToolError::NotFound))
}

/// Django's `token_event`: the event the token (or a maintainer's `event_id`) names.
pub(super) async fn token_event(actor: &Actor) -> laravel::Result<Result<EventRow, ToolError>> {
    let Some(event_id) = actor.event_id else {
        return Ok(Err(ToolError::Message("Organizer token has no event".to_owned())));
    };
    require_event(actor, event_id).await
}

/// Django's `OrganizerGetEventTool`.
pub(super) async fn get_event(actor: &Actor, mut args: Args) -> Outcome {
    let slug = args.string("slug");
    refuse!(args.finish());
    let sphere_id = refuse!(actor.sphere());
    let event = refuse!(
        event_in_sphere(sphere_id, None, &slug)
            .await?
            .ok_or(ToolError::NotFound)
    );
    Ok(Ok(event_json(sphere_id, event).await?))
}

/// Django's `OrganizerCurrentEventTool`.
pub(super) async fn get_current_event(actor: &Actor, args: Args) -> Outcome {
    refuse!(args.finish());
    let event = refuse!(token_event(actor).await?);
    Ok(Ok(event_json(refuse!(actor.sphere()), event).await?))
}

#[derive(db::FromRow)]
struct ListRow {
    cover_image: String,
    description: String,
    end_time: Stamp,
    publication_time: Option<Stamp>,
    proposal_start_time: Option<Stamp>,
    proposal_end_time: Option<Stamp>,
    name: String,
    session_count: i64,
    slug: String,
    start_time: Stamp,
    visibility: String,
}

/// Django's `OrganizerListEventsTool` (`list_for_events_page`): the sphere's events by start,
/// each counting its publicly scheduled sessions; without hidden ones, only listed events.
pub(super) async fn list_events(actor: &Actor, mut args: Args) -> Outcome {
    let include_hidden = args.flag("include_hidden", true);
    refuse!(args.finish());
    let sphere_id = refuse!(actor.sphere());
    let now = crate::http::context::stored(laravel::now().timestamp());
    let rows: Vec<ListRow> = db::query!(
        "SELECT e.cover_image AS cover_image, e.description AS description, e.end_time AS end_time,
                e.publication_time AS publication_time, e.proposal_start_time AS proposal_start_time,
                e.proposal_end_time AS proposal_end_time, e.name AS name, e.slug AS slug,
                e.start_time AS start_time, e.visibility AS visibility,
                (SELECT COUNT(*) FROM session s
                   WHERE s.event_id = e.id AND s.deleted_at IS NULL
                     AND EXISTS (SELECT 1 FROM agenda_item a WHERE a.session_id = s.id)
                     AND NOT EXISTS (SELECT 1 FROM session_tracks st JOIN track t ON t.id = st.track_id
                                      WHERE st.session_id = s.id AND t.is_public = FALSE)) AS session_count
           FROM event e
          WHERE e.sphere_id = {sphere_id} AND e.deleted_at IS NULL
            AND ({include_hidden} OR (e.publication_time IS NOT NULL AND e.publication_time <= {now}
                                      AND e.visibility = 'public'))
          ORDER BY e.start_time, e.id"
    )
    .select_as()
    .await?;
    let now = now.as_str();
    let items: Vec<Value> = rows
        .into_iter()
        .map(|row| {
            let is_published = row.publication_time.as_deref().is_some_and(|at| at <= now);
            let is_open = is_published || row.visibility == "unlisted";
            let window_open = matches!(
                (row.proposal_start_time.as_deref(), row.proposal_end_time.as_deref()),
                (Some(opens), Some(closes)) if opens <= now && now <= closes
            );
            json!({
                "cover_image_url": media(&row.cover_image),
                "description": row.description,
                "end_time": iso(&row.end_time),
                "is_ended": row.end_time.as_str() < now,
                "is_live": row.start_time.as_str() < now && now < row.end_time.as_str(),
                "is_proposal_active": is_open && window_open,
                "is_published": is_published,
                "name": row.name,
                "session_count": row.session_count,
                "slug": row.slug,
                "start_time": iso(&row.start_time),
                "visibility": row.visibility,
            })
        })
        .collect();
    Ok(Ok(pretty(&items)))
}
