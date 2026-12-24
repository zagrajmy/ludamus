//! Django's `gates/web/django/event/anonymous.py`: a visitor takes a six-character code, which
//! stands for a throwaway account, and the event page shows it until they finish or switch.

use std::collections::HashMap;

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia;
use laravel::prelude::*;

use crate::enrollment::{Policy, Window};
use crate::http::context::Context;
use crate::stamp::Stamp;

const CODE_LENGTH: usize = 6;
const CODE_PREFIX: &str = "code_";
const KEYS: [&str; 4] = [
    "anonymous_user_code",
    "anonymous_enrollment_active",
    "anonymous_event_id",
    "anonymous_site_id",
];

#[derive(db::FromRow)]
struct EventRef {
    id: i64,
    slug: String,
}

#[derive(db::FromRow)]
struct WindowRow {
    id: i64,
    percentage_slots: i64,
    max_waitlist_sessions: i64,
    restrict_to_configured_users: bool,
    allow_anonymous_enrollment: bool,
}

#[derive(db::FromRow)]
struct Loaded {
    id: i64,
    slug: String,
    sphere_id: i64,
}

fn event_url(slug: &str) -> String {
    format!("/event/{slug}/")
}

fn go(to: impl Into<String>) -> Response {
    Redirect::to(to.into()).into_response()
}

fn store(request: &Request, code: &str, event_id: i64, sphere_id: i64) -> laravel::Result<()> {
    let session = request.session()?;
    session.put("anonymous_user_code", code.to_owned());
    session.put("anonymous_enrollment_active", true);
    session.put("anonymous_event_id", event_id);
    session.put("anonymous_site_id", sphere_id);
    Ok(())
}

fn clear(request: &Request) -> laravel::Result<()> {
    let session = request.session()?;
    for key in KEYS {
        session.forget(key);
    }
    Ok(())
}

async fn open_windows(event_id: i64, now: &Stamp) -> laravel::Result<Vec<Window>> {
    let rows: Vec<WindowRow> = db::query!(
        "SELECT id, percentage_slots, max_waitlist_sessions, restrict_to_configured_users,
                allow_anonymous_enrollment
           FROM enrollment_config
          WHERE event_id = {event_id} AND start_time <= {now} AND {now} < end_time
          ORDER BY id"
    )
    .select_as()
    .await?;
    Ok(rows
        .into_iter()
        .map(|row| Window {
            id: row.id,
            percentage_slots: row.percentage_slots,
            max_waitlist_sessions: row.max_waitlist_sessions,
            restrict_to_configured_users: row.restrict_to_configured_users,
            allow_anonymous_enrollment: row.allow_anonymous_enrollment,
        })
        .collect())
}

/// `EventAnonymousActivateActionView`: a fresh code for a visitor, where the event takes
/// anonymous enrollment.
pub(crate) async fn activate(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if context.viewer.is_some() {
        return Ok(go(event_url(&slug)));
    }
    let event: Option<EventRef> =
        db::query!("SELECT id, slug FROM event WHERE slug = {slug} AND deleted_at IS NULL LIMIT 1")
            .select_one_as()
            .await?;
    let Some(event) = event else {
        inertia::flash("error", context.locale.t("Event not found."))?;
        return Ok(go("/"));
    };
    let windows = open_windows(event.id, &context.now_stored()).await?;
    if !Policy::for_anonymous(&windows).can_enroll() {
        inertia::flash(
            "error",
            context
                .locale
                .t("Anonymous enrollment is not available for this event."),
        )?;
        return Ok(go(event_url(&event.slug)));
    }
    let code = laravel::str::random(CODE_LENGTH).to_lowercase();
    let user_slug = format!("{CODE_PREFIX}{code}");
    let username = format!("anon_{}", laravel::str::random(11).to_lowercase());
    let now = context.now_stored();
    let revision = crate::dialect::DjangoUuid::random();
    db::query!(
        "INSERT INTO \"user\" (password, last_login, is_superuser, date_joined, email, is_active, is_staff, name,
             slug, user_type, username, discord_username, avatar_url, claim_token, email_verified,
             email_verification_sent_at, pending_email, age_band, privacy_revision, language, avatar_source,
             uploaded_avatar, manager_id)
         VALUES ('', NULL, FALSE, {now}, '', FALSE, FALSE, '', {user_slug}, 'anonymous', {username}, '', '', '', FALSE, NULL, '',
             'unknown', {revision}, '', 'provider', '', NULL)"
    )
    .update()
    .await?;
    store(&request, &code, event.id, context.sphere.id)?;
    crate::note!(event_id = event.id, "anonymous code activated");
    Ok(go(event_url(&event.slug)))
}

/// The same-site path a form was posted from, when it was an event page; else the home page.
fn referer_path(request: &Request) -> String {
    let Some(referer) = crate::http::handlers::auth0::same_site_referer(request) else {
        return "/".to_owned();
    };
    let referer = referer.as_str();
    if !referer.contains("event") {
        return "/".to_owned();
    }
    let after_scheme = referer.split_once("://").map_or(referer, |(_, rest)| rest);
    after_scheme
        .find('/')
        .and_then(|at| after_scheme.get(at..))
        .unwrap_or("/")
        .to_owned()
}

/// `AnonymousLoadActionView`: switch to a code the visitor already holds.
pub(crate) async fn load(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if context.viewer.is_some() {
        return Ok(go("/"));
    }
    let form: HashMap<String, String> = request.parse()?;
    let code = form.get("code").map_or("", |code| code.trim()).to_owned();
    if code.is_empty() {
        inertia::flash("error", context.locale.t("Please enter a code."))?;
        return Ok(go(referer_path(&request)));
    }
    let user_slug = format!("{CODE_PREFIX}{code}");
    let user_id = db::query!("SELECT id FROM \"user\" WHERE slug = {user_slug} AND user_type = 'anonymous' LIMIT 1")
        .scalar::<i64>()
        .await?;
    let Some(user_id) = user_id else {
        inertia::flash("error", context.locale.t("Invalid code. Please check and try again."))?;
        return Ok(go(referer_path(&request)));
    };
    let first: Option<Loaded> = db::query!(
        "SELECT event.id AS id, event.slug AS slug, sphere.id AS sphere_id
           FROM session_participant
           JOIN session ON session.id = session_participant.session_id
           JOIN event ON event.id = session.event_id
           JOIN sphere ON sphere.id = event.sphere_id
          WHERE session_participant.user_id = {user_id}
          ORDER BY session_participant.creation_time LIMIT 1"
    )
    .select_one_as()
    .await?;
    let Some(first) = first else {
        inertia::flash("error", context.locale.t("No enrollments found for this code."))?;
        return Ok(go("/"));
    };
    store(&request, &code, first.id, first.sphere_id)?;
    inertia::flash(
        "success",
        context
            .locale
            .t("Code loaded successfully. You can now manage your enrollments."),
    )?;
    crate::note!(event_id = first.id, "anonymous code loaded");
    Ok(go(event_url(&first.slug)))
}

/// `AnonymousResetActionView`: forget the code; the event page offers a fresh one.
pub(crate) async fn reset(request: Request) -> laravel::Result<Response> {
    let event_id: Option<i64> = request.session()?.get("anonymous_event_id");
    let slug = match event_id {
        Some(id) => {
            db::query!("SELECT slug FROM event WHERE id = {id}")
                .scalar::<String>()
                .await?
        }
        None => None,
    };
    clear(&request)?;
    Ok(go(slug.map_or_else(
        || "/".to_owned(),
        |slug| format!("/event/{slug}/anonymous/do/activate"),
    )))
}

/// The code the event page shows its visitor: Django's `_get_anonymous_context`.
pub(crate) async fn code(context: &Context, request: &Request) -> laravel::Result<Option<String>> {
    let session = request.session()?;
    if !session.get::<bool>("anonymous_enrollment_active").unwrap_or(false) {
        return Ok(None);
    }
    if context.viewer.is_some() {
        clear(request)?;
        return Ok(None);
    }
    let held: Option<String> = session.get("anonymous_user_code");
    let site: Option<i64> = session.get("anonymous_site_id");
    let Some(code) = held.filter(|_| site == Some(context.sphere.id)) else {
        clear(request)?;
        return Ok(None);
    };
    let user_slug = format!("{CODE_PREFIX}{code}");
    let exists = db::query!("SELECT id FROM \"user\" WHERE slug = {user_slug} AND user_type = 'anonymous' LIMIT 1")
        .scalar::<i64>()
        .await?
        .is_some();
    if !exists {
        clear(request)?;
        return Ok(None);
    }
    Ok(Some(code))
}
