//! Django's `EventCreatePageView` (POST) and `EventService.create`: a sphere's next event,
//! optionally based on one of its events, whose setup it copies in the same transaction.

use crate::stamp::Stamp;
use crate::write;
use laravel::db;
use laravel::http::Redirect;
use laravel::inertia;
use laravel::prelude::*;
use laravel::validation::InvalidInput;

use crate::http::context::{Context, parse_stored};
use crate::http::handlers::event_setup;
use crate::http::handlers::panel_event_settings::{clean_name, clean_slug};
use crate::http::handlers::panel_facilitators::slugify;
use crate::http::handlers::panel_venues::ensure_default_space;
use crate::http::panel::SpherePanel;

const SLUG_MAX_LENGTH: usize = 50;
const SLUG_ATTEMPTS: usize = 8;

#[laravel::input]
pub(crate) struct EventCreateInput {
    name: Option<String>,
    slug: Option<String>,
    start_time: Option<String>,
    end_time: Option<String>,
    based_on: Option<String>,
}

/// Django's `EventCreateData`: an event to create, its dates in stored form.
pub(crate) struct NewEvent {
    pub(crate) name: String,
    pub(crate) slug: String,
    pub(crate) description: String,
    pub(crate) start: Stamp,
    pub(crate) end: Stamp,
    pub(crate) publication: Option<Stamp>,
    pub(crate) auto_confirm: bool,
    pub(crate) based_on: Option<i64>,
}

/// Django's `slug_exists`: a deleted event keeps its slug, so it still counts.
pub(crate) async fn slug_taken(sphere_id: i64, slug: &str) -> laravel::Result<bool> {
    let found = db::query!("SELECT COUNT(*) FROM event WHERE sphere_id = {sphere_id} AND slug = {slug}")
        .scalar::<i64>()
        .await?;
    Ok(found.unwrap_or(0) > 0)
}

/// Django's `unique_slug` with the `event` fallback, among the sphere's events.
async fn derived_slug(sphere_id: i64, name: &str) -> laravel::Result<Option<String>> {
    let base = Some(slugify(name))
        .filter(|slug| !slug.is_empty())
        .unwrap_or_else(|| "event".to_owned());
    let mut slug = base.clone();
    for _ in 0..SLUG_ATTEMPTS {
        if !slug_taken(sphere_id, &slug).await? {
            return Ok(Some(slug));
        }
        let suffix = laravel::str::random(5).to_lowercase();
        let kept: String = base.chars().take(SLUG_MAX_LENGTH.saturating_sub(6)).collect();
        slug = format!("{}-{suffix}", kept.trim_end_matches('-'));
    }
    Ok(None)
}

fn read_time(context: &Context, errors: &mut InvalidInput, field: &str, value: Option<&str>) -> Option<Stamp> {
    let value = value.unwrap_or_default();
    let stored = context.stored_from_input(value);
    if stored.is_none() {
        let message = if value.trim().is_empty() {
            "This field is required."
        } else {
            "Enter a valid date/time."
        };
        errors.add(field, context.locale.t(message));
    }
    stored
}

/// The form's checks, then the ones `EventService.create` makes against the sphere.
async fn clean(context: &Context, input: &EventCreateInput) -> laravel::Result<Result<NewEvent, InvalidInput>> {
    let sphere_id = context.sphere.id;
    let mut errors = InvalidInput::new();
    let name = clean_name(context, &mut errors, input.name.as_deref());
    let typed = input.slug.as_deref().map_or("", str::trim);
    let slug = if typed.is_empty() {
        String::new()
    } else {
        clean_slug(context, &mut errors, Some(typed))
    };
    let start = read_time(context, &mut errors, "start_time", input.start_time.as_deref());
    let end = read_time(context, &mut errors, "end_time", input.end_time.as_deref());
    if let (Some(start), Some(end)) = (&start, &end)
        && parse_stored(start) >= parse_stored(end)
    {
        errors.add("end_time", context.locale.t("End time must be after start time."));
    }
    let chosen = input.based_on.as_deref().map(str::trim).filter(|raw| !raw.is_empty());
    let based_on = if let Some(raw) = chosen {
        let id = raw.parse::<i64>().unwrap_or(0);
        let found =
            db::query!("SELECT COUNT(*) FROM event WHERE id = {id} AND sphere_id = {sphere_id} AND deleted_at IS NULL")
                .scalar::<i64>()
                .await?
                .unwrap_or(0);
        if found == 0 {
            errors.add("based_on", context.locale.t("Pick an event from this sphere."));
        }
        Some(id)
    } else {
        None
    };
    if !slug.is_empty() && slug_taken(sphere_id, &slug).await? {
        errors.add("slug", context.locale.t("Another event in this sphere uses this slug."));
    }
    let (Some(start), Some(end)) = (start, end) else {
        return Ok(Err(errors));
    };
    if !errors.is_empty() {
        return Ok(Err(errors));
    }
    Ok(Ok(NewEvent {
        name,
        slug,
        description: String::new(),
        start,
        end,
        publication: None,
        auto_confirm: false,
        based_on,
    }))
}

async fn insert(sphere_id: i64, event: &NewEvent) -> laravel::Result<i64> {
    let NewEvent {
        name,
        slug,
        description,
        start,
        end,
        publication,
        auto_confirm,
        ..
    } = event;
    db::query!(
        "INSERT INTO event (name, slug, description, start_time, end_time, publication_time, sphere_id, cover_image,
               logo, auto_confirm_sessions, use_session_cover_placeholders, use_participants_label,
               cover_image_original_name, logo_original_name, address, visibility)
           VALUES ({name}, {slug}, {description}, {start}, {end}, {publication}, {sphere_id}, '', '', {auto_confirm},
               FALSE, FALSE, '', '', '', 'public')
           RETURNING id"
    )
    .insert_returning_id()
    .await?
    .or_abort(500)
}

/// Django's `EventService.create` once the checks have passed: the event, the setup of the
/// one it is based on, and a main room when it has no space, in one transaction.
pub(crate) async fn create(sphere_id: i64, event: &NewEvent, main_room: String) -> laravel::Result<i64> {
    let event_id = write::transaction(async |_| {
        let event_id = insert(sphere_id, event).await?;
        if let Some(source) = event.based_on {
            event_setup::copy(source, event_id, &event.start).await?;
        }
        ensure_default_space(event_id, main_room.clone()).await?;
        Ok(event_id)
    })
    .await?;
    tracing::info!(
        event_id,
        sphere_id,
        based_on = ?event.based_on,
        "event created"
    );
    Ok(event_id)
}

/// Django's `EventCreatePageView.post`: creates the event hidden (no publication time),
/// copies the chosen event's setup and gives an event without spaces its main room.
pub(crate) async fn store_event(request: Request) -> laravel::Result<Response> {
    let panel = match SpherePanel::load(&request, true).await? {
        Ok(panel) => panel,
        Err(refusal) => return Ok(Response::from(refusal)),
    };
    let context = &panel.context;
    let sphere_id = context.sphere.id;
    let input: EventCreateInput = request.parse()?;
    let mut event = match clean(context, &input).await? {
        Ok(event) => event,
        Err(errors) => return Err(errors.into()),
    };
    if event.slug.is_empty() {
        let Some(slug) = derived_slug(sphere_id, &event.name).await? else {
            let mut errors = InvalidInput::new();
            errors.add("slug", context.locale.t("Another event in this sphere uses this slug."));
            return Err(errors.into());
        };
        event.slug = slug;
    }
    create(sphere_id, &event, context.locale.t("Main room")).await?;
    let message = context
        .locale
        .t("Created %(name)s. It stays hidden until you publish it.")
        .replace("%(name)s", &event.name);
    inertia::flash("success", message)?;
    Ok(Redirect::to(format!("/panel/event/{}/", event.slug)).into_response())
}
