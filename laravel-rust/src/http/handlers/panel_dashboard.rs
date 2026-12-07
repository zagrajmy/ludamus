//! The panel's entry points: `/panel/` (Django's `PanelIndexRedirectView`), the event
//! dashboard (`EventIndexPageView`), the new-event page a sphere without events lands on,
//! and the schedule tab's list of placed sessions.

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::http::panel::{SpherePanel, panel};
use crate::http::shell::{set_title, shell};

/// Loads the sphere's panel for a handler, or returns the refusal's response from it.
macro_rules! sphere_panel {
    ($request:expr, $writes:expr) => {
        match SpherePanel::load(&$request, $writes).await? {
            Ok(panel) => panel,
            Err(refusal) => return Ok(Response::from(refusal)),
        }
    };
}

/// The newest event's dashboard, or the new-event page when the sphere has none.
pub(crate) async fn root(request: Request) -> laravel::Result<Response> {
    let panel = sphere_panel!(request, false);
    let events = panel.events().await?;
    let target = events.first().map_or_else(
        || "/panel/events/new/".to_owned(),
        |event| format!("/panel/event/{}/", event.slug),
    );
    Ok(Redirect::to(target).into_response())
}

/// Django's `EventCreatePageView` (GET): the form for a sphere's next event.
pub(crate) async fn create_event(request: Request) -> laravel::Result<Response> {
    let panel = sphere_panel!(request, true);
    set_title(&panel.context, &panel.t("New event"), true);
    let chrome = panel.chrome().await?;
    let shell = shell(&panel.context).await?;
    Ok(inertia::render("Panel/EventCreate", props! { shell, chrome }).into_response())
}

#[derive(Serialize, TS, db::FromRow)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "DashboardStats")]
struct Stats {
    pending: i64,
    scheduled: i64,
    proposals: i64,
    hosts: i64,
    rooms: i64,
}

/// Django's `get_stats_data`: one row of counts for the dashboard's cards.
pub(crate) async fn index(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let event_id = panel.event.id;
    let stats: Option<Stats> = db::query!(
        "SELECT
            (SELECT COUNT(*) FROM session WHERE event_id = {event_id} AND deleted_at IS NULL
               AND status = 'pending') AS pending,
            (SELECT COUNT(*) FROM session s JOIN agenda_item a ON a.session_id = s.id
               WHERE s.event_id = {event_id} AND s.deleted_at IS NULL) AS scheduled,
            (SELECT COUNT(*) FROM session WHERE event_id = {event_id} AND deleted_at IS NULL) AS proposals,
            (SELECT COUNT(DISTINCT presenter_id) FROM session WHERE event_id = {event_id}
               AND deleted_at IS NULL) AS hosts,
            (SELECT COUNT(*) FROM space WHERE event_id = {event_id}) AS rooms"
    )
    .select_one_as()
    .await?;
    let stats = stats.ok_or_else(|| laravel::abort(500))?;
    set_title(&panel.context, &panel.t("Dashboard"), false);
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/Dashboard", props! { shell, chrome, stats }).into_response())
}

#[derive(db::FromRow)]
struct PlacedRow {
    id: i64,
    title: String,
    start_time: String,
    end_time: String,
    room: Option<String>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetablePlaced")]
struct Placed {
    id: i64,
    title: String,
    time: String,
    room: Option<String>,
}

#[derive(Serialize, TS)]
#[ts(export, rename = "TimetableDay")]
struct Day {
    label: String,
    sessions: Vec<Placed>,
}

/// The schedule tab: the event's placed sessions, day by day.
pub(crate) async fn timetable(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let event_id = panel.event.id;
    let rows: Vec<PlacedRow> = db::query!(
        "SELECT s.id AS id, s.title AS title, a.start_time AS start_time, a.end_time AS end_time,
                sp.name AS room
         FROM session s JOIN agenda_item a ON a.session_id = s.id
         LEFT JOIN space sp ON sp.id = a.space_id
         WHERE s.event_id = {event_id} AND s.deleted_at IS NULL
         ORDER BY a.start_time, sp.name, s.title"
    )
    .select_as()
    .await?;
    let locale = panel.context.locale;
    let mut days: Vec<Day> = Vec::new();
    for row in rows {
        let (Some(start), Some(end)) = (panel.context.local(&row.start_time), panel.context.local(&row.end_time))
        else {
            continue;
        };
        let label = crate::dates::render(locale, &start, "l, j b");
        let placed = Placed {
            id: row.id,
            title: row.title,
            time: format!(
                "{}–{}",
                crate::dates::render(locale, &start, "H:i"),
                crate::dates::render(locale, &end, "H:i")
            ),
            room: row.room,
        };
        match days.last_mut() {
            Some(day) if day.label == label => day.sessions.push(placed),
            _ => days.push(Day {
                label,
                sessions: vec![placed],
            }),
        }
    }
    set_title(&panel.context, &panel.t("Schedule"), false);
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/Timetable", props! { shell, chrome, days }).into_response())
}
