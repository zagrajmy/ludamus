//! Django's Google Docs Import panel section (`event/panel/views/google_docs_import.py`): the
//! Summary, Review, JSON, Import run and Log tabs of an import integration, the row editor's
//! save, the sheet settings, and the actions. The actions that read Google run as import jobs
//! (see [`crate::import`]); the page waits for the outcome and says what Django says. Every id
//! is read within the current event.

mod log;
mod raw_json;
mod review;
mod runs;
mod save;
mod summary;

use laravel::http::Redirect;
use laravel::prelude::*;
use laravel::{db, inertia};
use serde::Serialize;
use ts_rs::TS;

use crate::http::handlers::panel_import::summary::summary_page;
use crate::http::panel::{Panel, panel};

pub(crate) use log::{log, reimport, retry};
pub(crate) use raw_json::{json, save_json};
pub(crate) use review::review;
pub(crate) use runs::{apply_field_layout, missing_fields, refetch, run, run_page, sample, save_sheet_settings};
pub(crate) use save::save_row;

const ENTITY_TARGETS: [&str; 2] = ["track", "category"];

const MAX_ID_DIGITS: usize = 18;

const MAX_DURATION_HOURS: i64 = 23;

const MAX_DURATION_MINUTES: i64 = 59;

const PULLER: &str = "google-proposal-puller";

/// Django's `parse_id`: ASCII digits and nothing else.
fn parse_id(raw: Option<&str>) -> Option<i64> {
    let text = raw?.trim();
    if text.is_empty() || text.len() > MAX_ID_DIGITS || !text.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    text.parse().ok()
}

/// The integration the tabs belong to.
#[derive(Serialize, TS, Clone, db::FromRow)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct ImportIntegration {
    id: i64,
    display_name: String,
    #[serde(skip)]
    #[ts(skip)]
    settings_json: String,
    #[serde(skip)]
    #[ts(skip)]
    questions_snapshot_json: String,
}

/// Django's `_import_integrations`: the event's Google proposal pullers, in the list's order.
async fn integrations(event_id: i64) -> laravel::Result<Vec<ImportIntegration>> {
    db::query!(
        "SELECT id, display_name, settings_json, questions_snapshot_json FROM event_integration
          WHERE event_id = {event_id} AND kind = 'import' AND implementation = {PULLER}
          ORDER BY kind, display_name, id"
    )
    .select_as()
    .await
}

/// Django's `_active_integration`: the one named, or the first when none is.
async fn active(event_id: i64, pk: Option<i64>) -> laravel::Result<(bool, Option<ImportIntegration>)> {
    let all = integrations(event_id).await?;
    let any = !all.is_empty();
    let found = match pk {
        None => all.into_iter().next(),
        Some(pk) => all.into_iter().find(|integration| integration.id == pk),
    };
    Ok((any, found))
}

fn not_found(panel: &Panel) -> laravel::Result<Response> {
    inertia::flash("error", panel.t("Import integration not found."))?;
    Ok(Redirect::to(panel.url("import/")).into_response())
}

/// Django's `_ImportTabView._load`: the integration the tab shows, `Err` the redirect when
/// the one named is not the event's.
async fn load(panel: &Panel, pk: Option<i64>) -> laravel::Result<Result<Option<ImportIntegration>, Response>> {
    let (any, found) = active(panel.event.id, pk).await?;
    if any && found.is_none() {
        return Ok(Err(not_found(panel)?));
    }
    Ok(Ok(found))
}

/// The integration an action names, or the redirect Django answers a foreign one with.
async fn action_target(panel: &Panel, pk: i64) -> laravel::Result<Result<ImportIntegration, Response>> {
    match active(panel.event.id, Some(pk)).await? {
        (_, Some(found)) => Ok(Ok(found)),
        (_, None) => Ok(Err(not_found(panel)?)),
    }
}

pub(crate) async fn index(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    summary_page(&panel, None).await
}

pub(crate) async fn show(Params((slug, pk)): Params<(String, i64)>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    summary_page(&panel, Some(pk)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_ascii_digits() {
        assert_eq!(parse_id(Some(" 12 ")), Some(12));
        assert_eq!(parse_id(Some("-1")), None);
        assert_eq!(parse_id(Some("1_0")), None);
        assert_eq!(parse_id(Some("")), None);
    }
}
