//! The panel's entry points: `/panel/` (Django's `PanelIndexRedirectView`), the event
//! dashboard (`EventIndexPageView`) and the new-event page a sphere without events lands on.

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
    let sphere_id = panel.context.sphere.id;
    let newest = db::query!(
        "SELECT slug FROM event
         WHERE sphere_id = {sphere_id} AND deleted_at IS NULL ORDER BY start_time DESC, id LIMIT 1"
    )
    .scalar::<String>()
    .await?;
    let target = newest.map_or_else(
        || "/panel/events/new/".to_owned(),
        |slug| format!("/panel/event/{slug}/"),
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
    panel.set_title("Dashboard");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/Dashboard", props! { shell, chrome, stats }).into_response())
}
