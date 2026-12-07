//! The panel's session-configuration list (Django's `CFPPageView`): the event's proposal
//! categories with their accepted counts and submission windows, and the delete action,
//! which refuses a category that still holds proposals.

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;

use crate::http::panel::{Panel, panel};
use crate::http::shell::set_title;

#[derive(db::FromRow)]
struct CategoryRow {
    name: String,
    slug: String,
    start_time: Option<String>,
    end_time: Option<String>,
    proposals: i64,
    accepted: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Category {
    name: String,
    slug: String,
    accepted: i64,
    proposals: i64,
    status: &'static str,
    status_label: String,
    window: Option<String>,
    undeletable: Option<String>,
}

/// Django's `cfp_status`: the submission window's state now.
fn status(start: Option<&str>, end: Option<&str>, now: &str) -> (&'static str, &'static str) {
    match (start, end) {
        (None, None) => ("muted", "Not set"),
        (_, Some(end)) if now > end => ("muted", "Closed"),
        (Some(start), _) if now < start => ("upcoming", "Upcoming"),
        _ => ("active", "Active"),
    }
}

/// Django's `date:"d M H:i"`, in the event's zone; a missing end reads as a dash.
fn window_end(panel: &Panel, stored: Option<&str>) -> String {
    stored.and_then(|at| panel.context.local(at)).map_or_else(
        || "—".to_owned(),
        |at| crate::dates::render(panel.context.locale, &at, "d M H:i"),
    )
}

pub(crate) async fn index(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let event_id = panel.event.id;
    let rows: Vec<CategoryRow> = db::query!(
        "SELECT c.name AS name, c.slug AS slug, c.start_time AS start_time, c.end_time AS end_time,
                (SELECT COUNT(*) FROM session s WHERE s.category_id = c.id AND s.deleted_at IS NULL) AS proposals,
                (SELECT COUNT(*) FROM session s WHERE s.category_id = c.id AND s.deleted_at IS NULL
                   AND s.status != 'pending') AS accepted
         FROM proposal_category c WHERE c.event_id = {event_id} ORDER BY c.name, c.id"
    )
    .select_as()
    .await?;
    let now = panel.context.now_stored();
    let has_proposals = panel.t("Has proposals");
    let categories: Vec<Category> = rows
        .into_iter()
        .map(|row| {
            let (start, end) = (row.start_time.as_deref(), row.end_time.as_deref());
            let (state, label) = status(start, end, &now);
            let window = (start.is_some() || end.is_some())
                .then(|| format!("{} – {}", window_end(&panel, start), window_end(&panel, end)));
            Category {
                status: state,
                status_label: panel.t(label),
                window,
                undeletable: (row.proposals > 0).then(|| has_proposals.clone()),
                name: row.name,
                slug: row.slug,
                accepted: row.accepted,
                proposals: row.proposals,
            }
        })
        .collect();
    set_title(&panel.context, &panel.t("Session configuration"), false);
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/Cfp", props! { shell, chrome, categories }).into_response())
}

/// Django's `CFPDeleteActionView`: the category the event owns, if nothing was proposed in it.
pub(crate) async fn destroy(
    Params((slug, category_slug)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let event_id = panel.event.id;
    let back = panel.url("cfp/");
    let outcome = db::transaction(async |tx| {
        let found = db::query!(
            tx,
            "SELECT id FROM proposal_category WHERE event_id = {event_id} AND slug = {category_slug}"
        )
        .scalar::<i64>()
        .await?;
        let Some(category_id) = found else {
            return Ok(None);
        };
        let proposals = db::query!(
            tx,
            "SELECT COUNT(*) FROM session WHERE category_id = {category_id} AND deleted_at IS NULL"
        )
        .scalar::<i64>()
        .await?
        .unwrap_or(0);
        if proposals > 0 {
            return Ok(Some(false));
        }
        db::query!(
            tx,
            "DELETE FROM proposal_category WHERE id = {category_id} AND event_id = {event_id}"
        )
        .delete()
        .await?;
        Ok(Some(true))
    })
    .await?;
    let (kind, message) = match outcome {
        None => ("error", "Category not found."),
        Some(false) => ("error", "Cannot delete category with existing proposals."),
        Some(true) => ("success", "Category deleted successfully."),
    };
    tracing::info!(event_id, category = %category_slug, user_id = panel.user_id, ?outcome, "category delete");
    inertia::flash(kind, panel.t(message))?;
    Ok(Redirect::to(back).into_response())
}
