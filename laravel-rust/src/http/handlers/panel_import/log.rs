//! The import's log, and a second try at one entry.

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::http::forms::parse_id;
use crate::http::handlers::panel_import::runs::{act, still_running};
use crate::http::handlers::panel_import::{action_target, load};
use crate::http::panel::{Panel, panel, query_pairs, query_value};
use crate::import::{ImportAction, Outcome};
use crate::stamp::Stamp;

pub(super) const LIKE_ESCAPE: &str = "\\";

/// One log entry as the Log tab shows it.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct ImportLogItem {
    pub(super) id: i64,
    row_number: i64,
    attempted_at: String,
    reason: String,
    pub(super) title: String,
    pub(super) display_name: String,
    response_json: String,
    session_id: Option<i64>,
}

#[derive(db::FromRow)]
pub(super) struct LogRow {
    pub(super) id: i64,
    row_index: i64,
    pub(super) status: String,
    reason: String,
    response_json: String,
    pub(super) title: String,
    pub(super) display_name: String,
    session_id: Option<i64>,
    attempted_at: Stamp,
}

/// `EventImportLogPageView`'s context.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct ImportLogState {
    pub(super) status: String,
    search: String,
    focus: Option<i64>,
    show_errors: bool,
    show_successes: bool,
    successes_open: bool,
    errors: Vec<ImportLogItem>,
    successes: Vec<ImportLogItem>,
    pub(super) total: usize,
    success_count: usize,
    error_count: usize,
}

/// The integration's log entries whose title or display name holds `search` (Django's
/// `icontains`), newest first.
pub(super) async fn log_rows(integration_id: i64, search: &str) -> laravel::Result<Vec<LogRow>> {
    let pattern = format!(
        "%{}%",
        search
            .to_lowercase()
            .replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_")
    );
    // Only errors show the raw answers. Reimport reads the original row from the database.
    db::query!(
        "SELECT id, row_index, status, reason,
                CASE WHEN status = 'skipped' THEN response_json ELSE '' END AS response_json,
                title, display_name, session_id, attempted_at
           FROM import_log_entry
          WHERE integration_id = {integration_id}
            AND ({search} = '' OR LOWER(title) LIKE {pattern} ESCAPE {LIKE_ESCAPE}
                 OR LOWER(display_name) LIKE {pattern} ESCAPE {LIKE_ESCAPE})
          ORDER BY attempted_at DESC, id DESC"
    )
    .select_as()
    .await
}

/// `EventImportLogPageView`'s context for an integration.
pub(super) async fn log_state(panel: &Panel, integration_id: i64) -> laravel::Result<ImportLogState> {
    let pairs = query_pairs(panel.context.query.as_deref());
    let raw_status = query_value(&pairs, "status");
    let status = if ["all", "skipped", "success"].contains(&raw_status.as_str()) {
        raw_status
    } else {
        "all".to_owned()
    };
    let search = query_value(&pairs, "search");
    let focus = parse_id(Some(&query_value(&pairs, "focus")));
    let rows = log_rows(integration_id, &search).await?;
    let format = crate::dates::datetime_format(panel.context.locale);
    let item = |row: &LogRow| ImportLogItem {
        id: row.id,
        row_number: row.row_index.saturating_add(1),
        attempted_at: panel
            .context
            .local(&row.attempted_at)
            .map_or_default(|at| crate::dates::render(panel.context.locale, &at, format)),
        reason: row.reason.clone(),
        title: row.title.clone(),
        display_name: row.display_name.clone(),
        response_json: row.response_json.clone(),
        session_id: row.session_id,
    };
    let errors: Vec<ImportLogItem> = rows.iter().filter(|row| row.status == "skipped").map(item).collect();
    let successes: Vec<ImportLogItem> = rows.iter().filter(|row| row.status == "success").map(item).collect();
    let focused_success = focus.is_some_and(|pk| rows.iter().any(|row| row.id == pk && row.status == "success"));
    let show_errors = status != "success";
    let show_successes = status != "skipped";
    Ok(ImportLogState {
        successes_open: status == "success" || focused_success,
        show_errors,
        show_successes,
        total: rows.len(),
        success_count: successes.len(),
        error_count: errors.len(),
        errors: if show_errors { errors } else { Vec::new() },
        successes: if show_successes { successes } else { Vec::new() },
        status,
        search,
        focus,
    })
}

/// `EventImportLogPageView`: every attempt, errors first.
pub(crate) async fn log(Params((slug, pk)): Params<(String, i64)>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let integration = match load(&panel, Some(pk)).await? {
        Ok(integration) => integration,
        Err(response) => return Ok(response),
    };
    let state = match &integration {
        Some(integration) => Some(log_state(&panel, integration.id).await?),
        None => None,
    };
    panel.set_title("Google Docs Import");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/ImportLog", props! { shell, chrome, integration, state }).into_response())
}

#[laravel::input]
pub(crate) struct EntryInput {
    entry_id: Option<String>,
}

/// `EventImportLogRetryActionView` and `EventImportLogReimportActionView`.
pub(super) async fn entry_action(slug: String, pk: i64, request: Request, reimport: bool) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let integration = match action_target(&panel, pk).await? {
        Ok(integration) => integration,
        Err(response) => return Ok(response),
    };
    let log_url = panel.url(&format!("import/{}/log/", integration.id));
    let input: EntryInput = request.parse()?;
    let Some(entry_id) = parse_id(input.entry_id.as_deref()) else {
        inertia::flash("error", panel.t("Invalid log entry."))?;
        return Ok(Redirect::to(log_url).into_response());
    };
    let action = if reimport {
        ImportAction::Reimport { entry_id }
    } else {
        ImportAction::Retry { entry_id }
    };
    match (act(&panel, integration.id, action).await?, reimport) {
        (Some(Outcome::Entry(true)), false) => inertia::flash("success", panel.t("Row imported."))?,
        (Some(Outcome::Entry(false)), false) => inertia::flash("warning", panel.t("Row still cannot be imported."))?,
        (Some(Outcome::Entry(true)), true) => inertia::flash("success", panel.t("Proposal reimported from source."))?,
        (Some(Outcome::Entry(false)), true) => inertia::flash("warning", panel.t("Reimport failed."))?,
        _ => still_running(&panel)?,
    }
    Ok(Redirect::to(log_url).into_response())
}

pub(crate) async fn retry(Params((slug, pk)): Params<(String, i64)>, request: Request) -> laravel::Result<Response> {
    entry_action(slug, pk, request, false).await
}

pub(crate) async fn reimport(Params((slug, pk)): Params<(String, i64)>, request: Request) -> laravel::Result<Response> {
    entry_action(slug, pk, request, true).await
}
