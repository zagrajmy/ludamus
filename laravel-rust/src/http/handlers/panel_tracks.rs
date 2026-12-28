//! The event's tracks (Django's `tracks` views): thematic lanes with their spaces and the
//! sphere managers who run them, listed, created, edited and deleted.

use crate::http::forms::checked;
use crate::slugs;
use crate::write;
use std::collections::BTreeSet;

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::validation::InvalidInput;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::stored;
use crate::http::panel::{Named, Panel, panel};

const NAME_MAX_LENGTH: usize = 255;
/// Where the selection error goes: Django's non-field errors.
const FORM_ERRORS: &str = "__all__";

#[derive(db::FromRow)]
struct TrackRow {
    id: i64,
    name: String,
    slug: String,
    is_public: bool,
}

#[derive(db::FromRow)]
struct Id {
    id: i64,
}

#[derive(db::FromRow)]
struct Assignment {
    track_id: i64,
    name: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TrackSummary")]
struct TrackSummary {
    name: String,
    slug: String,
    is_public: bool,
    space_names: Vec<String>,
    manager_names: Vec<String>,
}

async fn event_tracks(event_id: i64) -> laravel::Result<Vec<TrackRow>> {
    db::query!("SELECT id, name, slug, is_public FROM track WHERE event_id = {event_id} ORDER BY name, id")
        .select_as()
        .await
}

async fn track_by_slug(event_id: i64, track_slug: &str) -> laravel::Result<Option<TrackRow>> {
    db::query!("SELECT id, name, slug, is_public FROM track WHERE event_id = {event_id} AND slug = {track_slug}")
        .select_one_as()
        .await
}

fn names_of(rows: &[Assignment], track_id: i64) -> Vec<String> {
    let mut names: Vec<String> = rows
        .iter()
        .filter(|row| row.track_id == track_id)
        .map(|row| row.name.clone())
        .collect();
    names.sort();
    names
}

pub(crate) async fn index(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let event_id = panel.event.id;
    let spaces: Vec<Assignment> = db::query!(
        "SELECT ts.track_id AS track_id, s.name AS name FROM track_spaces ts
         JOIN track t ON t.id = ts.track_id JOIN space s ON s.id = ts.space_id
         WHERE t.event_id = {event_id}"
    )
    .select_as()
    .await?;
    let managers: Vec<Assignment> = db::query!(
        "SELECT tm.track_id AS track_id, u.name AS name FROM track_managers tm
         JOIN track t ON t.id = tm.track_id JOIN \"user\" u ON u.id = tm.user_id
         WHERE t.event_id = {event_id}"
    )
    .select_as()
    .await?;
    let tracks: Vec<TrackSummary> = event_tracks(event_id)
        .await?
        .into_iter()
        .map(|row| TrackSummary {
            space_names: names_of(&spaces, row.id),
            manager_names: names_of(&managers, row.id),
            name: row.name,
            slug: row.slug,
            is_public: row.is_public,
        })
        .collect();
    panel.set_title("Tracks");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/Tracks", props! { shell, chrome, tracks }).into_response())
}

/// What the create and edit forms start from, and the choices they offer.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TrackForm")]
struct TrackForm {
    slug: Option<String>,
    name: String,
    is_public: bool,
    spaces: Vec<Named>,
    managers: Vec<Named>,
    space_ids: Vec<i64>,
    manager_ids: Vec<i64>,
}

async fn event_spaces(event_id: i64) -> laravel::Result<Vec<Named>> {
    db::query!("SELECT id, name FROM space WHERE event_id = {event_id} ORDER BY \"order\", name, id")
        .select_as()
        .await
}

/// Django's `list_managers`: who a track can be handed to, the sphere's managers only.
async fn sphere_managers(sphere_id: i64) -> laravel::Result<Vec<Named>> {
    db::query!(
        "SELECT u.id AS id, CASE WHEN u.name <> '' THEN u.name ELSE u.username END AS name
         FROM sphere_managers m JOIN \"user\" u ON u.id = m.user_id
         WHERE m.sphere_id = {sphere_id} AND m.role = 'manager' ORDER BY u.name, u.id"
    )
    .select_as()
    .await
}

async fn form(panel: &Panel, track: Option<TrackRow>) -> laravel::Result<TrackForm> {
    let spaces = event_spaces(panel.event.id).await?;
    let managers = sphere_managers(panel.context.sphere.id).await?;
    let Some(track) = track else {
        return Ok(TrackForm {
            slug: None,
            name: String::new(),
            is_public: true,
            spaces,
            managers,
            space_ids: Vec::new(),
            manager_ids: Vec::new(),
        });
    };
    let track_id = track.id;
    let spaces_chosen: Vec<Id> = db::query!("SELECT space_id AS id FROM track_spaces WHERE track_id = {track_id}")
        .select_as()
        .await?;
    let managers_chosen: Vec<Id> = db::query!("SELECT user_id AS id FROM track_managers WHERE track_id = {track_id}")
        .select_as()
        .await?;
    Ok(TrackForm {
        slug: Some(track.slug),
        name: track.name,
        is_public: track.is_public,
        spaces,
        managers,
        space_ids: spaces_chosen.into_iter().map(|row| row.id).collect(),
        manager_ids: managers_chosen.into_iter().map(|row| row.id).collect(),
    })
}

async fn render_form(panel: &Panel, track: Option<TrackRow>) -> laravel::Result<Response> {
    let title = if track.is_some() { "Edit Track" } else { "New Track" };
    let track = form(panel, track).await?;
    panel.set_title(title);
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/TrackForm", props! { shell, chrome, track }).into_response())
}

pub(crate) async fn create(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    render_form(&panel, None).await
}

#[laravel::input]
pub(crate) struct TrackInput {
    name: Option<String>,
    is_public: Option<String>,
    confirmed_hiding: Option<String>,
    #[serde(default)]
    space_pks: Vec<String>,
    #[serde(default)]
    manager_pks: Vec<String>,
}

/// A form that passed Django's `TrackForm` and the service's scoping of the submitted ids.
pub(crate) struct Cleaned {
    pub(crate) name: String,
    pub(crate) is_public: bool,
    pub(crate) space_ids: BTreeSet<i64>,
    pub(crate) manager_ids: BTreeSet<i64>,
}

/// Django's `TracksPanelService._scoped`: the chosen spaces and managers, if every space is
/// one of the event's and every manager one of the sphere's.
pub(crate) async fn scoped_selection(
    event_id: i64,
    sphere_id: i64,
    spaces: Option<BTreeSet<i64>>,
    managers: Option<BTreeSet<i64>>,
) -> laravel::Result<Option<(BTreeSet<i64>, BTreeSet<i64>)>> {
    let valid_spaces: BTreeSet<i64> = event_spaces(event_id).await?.iter().map(|space| space.id).collect();
    let valid_managers: BTreeSet<i64> = sphere_managers(sphere_id)
        .await?
        .iter()
        .map(|manager| manager.id)
        .collect();
    let spaces = spaces.filter(|chosen| chosen.is_subset(&valid_spaces));
    let managers = managers.filter(|chosen| chosen.is_subset(&valid_managers));
    Ok(spaces.zip(managers))
}

fn ids(raw: &[String]) -> Option<BTreeSet<i64>> {
    raw.iter().map(|id| id.trim().parse::<i64>().ok()).collect()
}

/// Django's `TrackForm` and `TracksPanelService._scoped`: a name, and only spaces of this
/// event and managers of this sphere.
async fn clean(panel: &Panel, input: TrackInput, track_id: Option<i64>) -> laravel::Result<Cleaned> {
    let mut errors = InvalidInput::new();
    let name = input.name.unwrap_or_default().trim().to_owned();
    if name.is_empty() {
        errors.add("name", panel.t("Track name is required."));
    } else if name.chars().count() > NAME_MAX_LENGTH {
        errors.add("name", panel.t("Track name is too long (max 255 characters)."));
    }
    if !errors.is_empty() {
        return Err(errors.into());
    }
    let chosen = scoped_selection(
        panel.event.id,
        panel.context.sphere.id,
        ids(&input.space_pks),
        ids(&input.manager_pks),
    )
    .await?;
    let Some((space_ids, manager_ids)) = chosen else {
        tracing::warn!(
            event_id = panel.event.id,
            user_id = panel.user_id,
            "track selection outside the event"
        );
        errors.add(
            FORM_ERRORS,
            panel.t("Choose spaces from this event and managers from this sphere."),
        );
        return Err(errors.into());
    };
    if name_taken(panel.event.id, &name, track_id).await? {
        return Err(taken_name(panel));
    }
    Ok(Cleaned {
        name,
        is_public: checked(input.is_public.as_deref()),
        space_ids,
        manager_ids,
    })
}

async fn name_taken(event_id: i64, name: &str, except: Option<i64>) -> laravel::Result<bool> {
    let except = except.unwrap_or(0);
    let taken = db::query!(
        "SELECT COUNT(*) FROM track WHERE event_id = {event_id} AND lower(name) = lower({name}) AND id <> {except}"
    )
    .scalar::<i64>()
    .await?;
    Ok(taken.unwrap_or(0) > 0)
}

fn taken_name(panel: &Panel) -> laravel::Error {
    InvalidInput::new()
        .with(
            "name",
            panel.t("A track with this name already exists in this event. Pick another name."),
        )
        .into()
}

async fn assign(tx: &mut db::AnyTransaction<'_>, track_id: i64, cleaned: &Cleaned) -> laravel::Result<()> {
    db::query!(tx, "DELETE FROM track_spaces WHERE track_id = {track_id}")
        .delete()
        .await?;
    db::query!(tx, "DELETE FROM track_managers WHERE track_id = {track_id}")
        .delete()
        .await?;
    for space_id in &cleaned.space_ids {
        db::query!(
            tx,
            "INSERT INTO track_spaces (track_id, space_id) SELECT {track_id}, id FROM space WHERE id = {space_id}"
        )
        .insert()
        .await?;
    }
    for user_id in &cleaned.manager_ids {
        db::query!(
            tx,
            "INSERT INTO track_managers (track_id, user_id) VALUES ({track_id}, {user_id})"
        )
        .insert()
        .await?;
    }
    Ok(())
}

/// A slug free among the event's tracks: the name's, then `-2`, `-3` and so on.
async fn free_slug(event_id: i64, name: &str, except: Option<i64>) -> laravel::Result<String> {
    let except = except.unwrap_or(0);
    slugs::numbered(slugs::base(name, "track"), |slug| async move {
        let taken =
            db::query!("SELECT COUNT(*) FROM track WHERE event_id = {event_id} AND slug = {slug} AND id != {except}")
                .scalar::<i64>()
                .await?;
        Ok(taken.unwrap_or(0) > 0)
    })
    .await
}

/// Django's `TrackHidingDTO`: what a track turned private takes off the programme.
#[derive(db::FromRow)]
struct Hiding {
    sessions: i64,
    sign_ups: i64,
}

enum Update {
    Saved,
    NameTaken,
    Hides(Hiding),
}

/// Django's `hiding_impact`: the track's scheduled sessions that no private track hides
/// already, and the places held on them, waiting ones included.
async fn hiding(event_id: i64, track_id: i64) -> laravel::Result<Hiding> {
    let hidden: Option<Hiding> = db::query!(
        "SELECT COUNT(*) AS sessions,
                CAST(COALESCE(SUM((SELECT COUNT(*) FROM session_participant p WHERE p.session_id = s.id)), 0) AS BIGINT)
                    AS sign_ups
           FROM session s
          WHERE s.event_id = {event_id} AND s.deleted_at IS NULL
            AND EXISTS (SELECT 1 FROM agenda_item a WHERE a.session_id = s.id)
            AND EXISTS (SELECT 1 FROM session_tracks st WHERE st.session_id = s.id AND st.track_id = {track_id})
            AND NOT EXISTS (SELECT 1 FROM session_tracks st JOIN track t ON t.id = st.track_id
                             WHERE st.session_id = s.id AND t.is_public = FALSE)"
    )
    .select_one_as()
    .await?;
    Ok(hidden.unwrap_or(Hiding {
        sessions: 0,
        sign_ups: 0,
    }))
}

/// The two lines `track-edit.html` shows before the save is repeated.
fn asks_to_hide(panel: &Panel, hidden: &Hiding) -> laravel::Error {
    let line = |singular, plural, count: i64| {
        let text = panel.context.locale.n(singular, plural, count.unsigned_abs());
        text.replace("%(counter)s", &count.to_string())
    };
    InvalidInput::new()
        .with(
            "hiding_sessions",
            line(
                "Making this track private hides %(counter)s scheduled session.",
                "Making this track private hides %(counter)s scheduled sessions.",
                hidden.sessions,
            ),
        )
        .with(
            "hiding_sign_ups",
            line(
                "%(counter)s person holds a place there. Save again to confirm.",
                "%(counter)s people hold a place there. Save again to confirm.",
                hidden.sign_ups,
            ),
        )
        .into()
}

fn to_list(panel: &Panel) -> Response {
    Redirect::to(panel.url("tracks/")).into_response()
}

/// Django's `TrackRepository.create`: the track, its spaces and its managers. Its id and slug;
/// `None` when another request took the name first.
pub(crate) async fn insert_track(event_id: i64, cleaned: &Cleaned) -> laravel::Result<Option<(i64, String)>> {
    let now = stored(laravel::now().timestamp());
    write::transaction(async |tx| {
        write::lock_row("event", event_id).await?;
        if name_taken(event_id, &cleaned.name, None).await? {
            return Ok(None);
        }
        let track_slug = free_slug(event_id, &cleaned.name, None).await?;
        let track_id = db::query!(
            tx,
            "INSERT INTO track (name, slug, is_public, creation_time, modification_time, event_id)
             VALUES ({cleaned.name}, {track_slug}, {cleaned.is_public}, {now}, {now}, {event_id})
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .ok_or_else(|| laravel::abort(500))?;
        assign(tx, track_id, cleaned).await?;
        Ok(Some((track_id, track_slug)))
    })
    .await
}

pub(crate) async fn store(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let input: TrackInput = request.parse()?;
    let cleaned = clean(&panel, input, None).await?;
    let event_id = panel.event.id;
    let Some((track_id, track_slug)) = insert_track(event_id, &cleaned).await? else {
        return Err(taken_name(&panel));
    };
    crate::note!(event_id, track_id, track = %track_slug, user_id = panel.user_id, "track created");
    inertia::flash("success", panel.t("Track created successfully."))?;
    Ok(to_list(&panel))
}

fn not_found(panel: &Panel) -> laravel::Result<Response> {
    inertia::flash("error", panel.t("Track not found."))?;
    Ok(to_list(panel))
}

pub(crate) async fn edit(
    Params((slug, track_slug)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let Some(track) = track_by_slug(panel.event.id, &track_slug).await? else {
        return not_found(&panel);
    };
    render_form(&panel, Some(track)).await
}

pub(crate) async fn update(
    Params((slug, track_slug)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let Some(track) = track_by_slug(panel.event.id, &track_slug).await? else {
        return not_found(&panel);
    };
    let input: TrackInput = request.parse()?;
    let confirmed = checked(input.confirmed_hiding.as_deref());
    let cleaned = clean(&panel, input, Some(track.id)).await?;
    let event_id = panel.event.id;
    let now = stored(laravel::now().timestamp());
    let track_id = track.id;
    let written = write::transaction(async |tx| {
        write::lock_row("event", event_id).await?;
        if name_taken(event_id, &cleaned.name, Some(track_id)).await? {
            return Ok(Update::NameTaken);
        }
        // SAFETY: read under the lock: a track made public meanwhile still asks first.
        // By id: a rename meanwhile changes the slug.
        let public = db::query!("SELECT is_public FROM track WHERE id = {track_id} AND event_id = {event_id}")
            .scalar::<bool>()
            .await?
            .unwrap_or(false);
        if public && !cleaned.is_public && !confirmed {
            let hidden = hiding(event_id, track_id).await?;
            if hidden.sessions > 0 {
                return Ok(Update::Hides(hidden));
            }
        }
        // NOTE: Django re-derives the slug only on a rename.
        let new_slug = if cleaned.name == track.name {
            track.slug.clone()
        } else {
            free_slug(event_id, &cleaned.name, Some(track_id)).await?
        };
        db::query!(
            tx,
            "UPDATE track SET name = {cleaned.name}, slug = {new_slug}, is_public = {cleaned.is_public},
                 modification_time = {now}
             WHERE id = {track_id} AND event_id = {event_id}"
        )
        .update()
        .await?;
        assign(tx, track_id, &cleaned).await?;
        Ok(Update::Saved)
    })
    .await?;
    match written {
        Update::Saved => {}
        Update::NameTaken => return Err(taken_name(&panel)),
        Update::Hides(hidden) => {
            crate::note!(
                event_id,
                track_id,
                sessions = hidden.sessions,
                "private track save needs confirming"
            );
            return Err(asks_to_hide(&panel, &hidden));
        }
    }
    crate::note!(event_id, track_id, user_id = panel.user_id, "track updated");
    inertia::flash("success", panel.t("Track updated successfully."))?;
    Ok(to_list(&panel))
}

pub(crate) async fn destroy(
    Params((slug, track_slug)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let Some(track) = track_by_slug(panel.event.id, &track_slug).await? else {
        return not_found(&panel);
    };
    let (track_id, event_id) = (track.id, panel.event.id);
    write::transaction(async |tx| {
        db::query!(tx, "DELETE FROM track_spaces WHERE track_id = {track_id}")
            .delete()
            .await?;
        db::query!(tx, "DELETE FROM track_managers WHERE track_id = {track_id}")
            .delete()
            .await?;
        db::query!(tx, "DELETE FROM session_tracks WHERE track_id = {track_id}")
            .delete()
            .await?;
        db::query!(tx, "DELETE FROM track WHERE id = {track_id} AND event_id = {event_id}")
            .delete()
            .await?;
        Ok(())
    })
    .await?;
    crate::note!(event_id, track_id, user_id = panel.user_id, "track deleted");
    inertia::flash("success", panel.t("Track deleted."))?;
    Ok(to_list(&panel))
}
