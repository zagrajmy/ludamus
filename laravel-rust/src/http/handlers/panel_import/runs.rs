//! The run page: runs, samples, fetches and the field layout.

use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::http::forms::parse_id;
use crate::http::handlers::panel_import::save::Posted;
use crate::http::handlers::panel_import::{ImportIntegration, action_target, load};
use crate::http::panel::{Panel, panel};
use crate::import::engine::ImportResult;
use crate::import::settings::{ImportSettings, QuestionTarget};
use crate::import::{self, ImportAction, Outcome};

/// `EventImportRunPageView`'s context.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct ImportRunState {
    pub(super) header_row: i64,
    unique_key_columns: Vec<String>,
    facilitator_key_columns: Vec<String>,
    available_columns: Vec<String>,
    fields_imported: bool,
    fields_count: usize,
    mapping_total: usize,
    mapping_confirmed: usize,
}

/// `EventImportRunPageView`'s context for an integration.
pub(super) async fn run_state(panel: &Panel, integration: &ImportIntegration) -> laravel::Result<ImportRunState> {
    let settings = ImportSettings::read(&integration.settings_json);
    let cached = import::cached_questions(panel.event.id, integration.id).await?;
    let source: Vec<String> = if settings.sheet_headers.is_empty() {
        cached
            .iter()
            .filter(|q| !q.title.is_empty())
            .map(|q| q.title.clone())
            .collect()
    } else {
        settings.sheet_headers.clone()
    };
    let mut available: Vec<String> = Vec::new();
    for column in source {
        if !available.contains(&column) {
            available.push(column);
        }
    }
    let mappings: Vec<&QuestionTarget> = settings
        .questions
        .values()
        .filter(|target| !target.to().is_empty() || target.ignore)
        .collect();
    Ok(ImportRunState {
        header_row: settings.header_row,
        unique_key_columns: settings.unique_key_columns.clone(),
        facilitator_key_columns: settings.facilitator_key_columns.clone(),
        available_columns: available,
        fields_imported: !cached.is_empty(),
        fields_count: cached.len(),
        mapping_total: mappings.len(),
        mapping_confirmed: mappings.iter().filter(|target| target.confirmed).count(),
    })
}

/// `EventImportRunPageView`: the sheet settings and the actions.
pub(crate) async fn run_page(Params((slug, pk)): Params<(String, i64)>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let integration = match load(&panel, Some(pk)).await? {
        Ok(integration) => integration,
        Err(response) => return Ok(response),
    };
    let state = match &integration {
        Some(integration) => Some(run_state(&panel, integration).await?),
        None => None,
    };
    panel.set_title("Google Docs Import");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/ImportRun", props! { shell, chrome, integration, state }).into_response())
}

/// `EventImportSettingsSaveView`: the header row and the key columns.
pub(crate) async fn save_sheet_settings(
    Params((slug, pk)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let integration = match action_target(&panel, pk).await? {
        Ok(integration) => integration,
        Err(response) => return Ok(response),
    };
    let run_url = panel.url(&format!("import/{}/run/", integration.id));
    let post = Posted::read(&request)?;
    let Some(header_row) = parse_id(post.get("header_row")).filter(|row| *row >= 1) else {
        inertia::flash("error", panel.t("Header row must be 1 or greater."))?;
        return Ok(Redirect::to(run_url).into_response());
    };
    let mut settings = ImportSettings::read(&integration.settings_json);
    let moved = settings.header_row != header_row;
    settings.header_row = header_row;
    let columns = |key: &str| -> Vec<String> {
        post.list(key)
            .iter()
            .map(|column| column.trim().to_owned())
            .filter(|column| !column.is_empty())
            .collect()
    };
    settings.unique_key_columns = columns("unique_key_columns");
    settings.facilitator_key_columns = columns("facilitator_key_columns");
    let event_id = panel.event.id;
    import::save_settings(event_id, integration.id, &settings.dump()).await?;
    crate::note!(
        event_id,
        integration = integration.id,
        header_row,
        user_id = panel.user_id,
        "import sheet settings saved"
    );
    if moved {
        import::run(
            panel.context.sphere.id,
            event_id,
            integration.id,
            ImportAction::Snapshot,
        )
        .await?;
    }
    inertia::flash("success", panel.t("Sheet settings saved."))?;
    Ok(Redirect::to(run_url).into_response())
}

/// The flash for an action whose job had not ended when the page stopped waiting.
pub(super) fn still_running(panel: &Panel) -> laravel::Result<()> {
    inertia::flash("info", panel.t("In progress"))
}

pub(super) fn missing_columns(panel: &Panel, columns: &[String]) -> String {
    panel
        .t("Import aborted: key columns not found in the sheet: %(columns)s. Fix the key-column selection on the run tab, then try again.")
        .replace("%(columns)s", &columns.join(", "))
}

pub(super) async fn act(panel: &Panel, integration_id: i64, action: ImportAction) -> laravel::Result<Option<Outcome>> {
    crate::note!(
        event_id = panel.event.id,
        integration = integration_id,
        ?action,
        user_id = panel.user_id,
        "import action asked"
    );
    import::run(panel.context.sphere.id, panel.event.id, integration_id, action).await
}

pub(super) fn report_run(panel: &Panel, outcome: Option<Outcome>) -> laravel::Result<()> {
    match outcome {
        Some(Outcome::MissingColumns(columns)) => inertia::flash("error", missing_columns(panel, &columns)),
        Some(Outcome::Imported(ImportResult {
            created,
            skipped,
            duplicates,
            ..
        })) => {
            inertia::flash(
                "success",
                panel
                    .t("Created %(count)d proposals.")
                    .replace("%(count)d", &created.to_string()),
            )?;
            if duplicates > 0 {
                inertia::flash(
                    "info",
                    panel
                        .t("Skipped %(count)d responses already imported.")
                        .replace("%(count)d", &duplicates.to_string()),
                )?;
            }
            if skipped > 0 {
                inertia::flash(
                    "warning",
                    panel
                        .t("Skipped %(count)d responses with an invalid or unmapped answer.")
                        .replace("%(count)d", &skipped.to_string()),
                )?;
            }
            Ok(())
        }
        _ => still_running(panel),
    }
}

pub(super) fn report_sample(panel: &Panel, outcome: Option<Outcome>) -> laravel::Result<()> {
    match outcome {
        Some(Outcome::MissingColumns(columns)) => inertia::flash("error", missing_columns(panel, &columns)),
        Some(Outcome::Imported(result)) if result.created > 0 => inertia::flash(
            "success",
            panel.t("Test import created one proposal from a random row. Review it, then delete it before running the full import."),
        ),
        Some(Outcome::Imported(result)) if result.skipped > 0 => inertia::flash(
            "warning",
            panel.t("Test row was skipped because one of its mapped answers is invalid or has no mapping."),
        ),
        Some(Outcome::Imported(_)) => inertia::flash("info", panel.t("No responses found to test.")),
        _ => still_running(panel),
    }
}

/// `EventImportRunActionView`, `EventImportTestRowActionView`, `EventImportRefetchView` and
/// `EventImportMissingFieldsView`.
pub(super) async fn run_action(
    slug: String,
    pk: i64,
    request: Request,
    action: ImportAction,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let integration = match action_target(&panel, pk).await? {
        Ok(integration) => integration,
        Err(response) => return Ok(response),
    };
    let outcome = act(&panel, integration.id, action.clone()).await?;
    match action {
        ImportAction::Run => report_run(&panel, outcome)?,
        ImportAction::Sample => report_sample(&panel, outcome)?,
        ImportAction::Refetch => match outcome {
            Some(Outcome::Questions(count)) => inertia::flash(
                "success",
                panel
                    .t("Form refetched: %(count)d questions.")
                    .replace("%(count)d", &count.to_string()),
            )?,
            _ => still_running(&panel)?,
        },
        ImportAction::Snapshot
        | ImportAction::MissingFields
        | ImportAction::Retry { .. }
        | ImportAction::Reimport { .. } => match outcome {
            Some(Outcome::Missing(0)) => inertia::flash(
                "info",
                panel.t("No new fields to import; every form question is already mapped."),
            )?,
            Some(Outcome::Missing(count)) => inertia::flash(
                "success",
                panel
                    .t("Imported %(count)d new field(s).")
                    .replace("%(count)d", &count.to_string()),
            )?,
            _ => still_running(&panel)?,
        },
    }
    Ok(Redirect::to(panel.url(&format!("import/{}/run/", integration.id))).into_response())
}

pub(crate) async fn run(Params((slug, pk)): Params<(String, i64)>, request: Request) -> laravel::Result<Response> {
    run_action(slug, pk, request, ImportAction::Run).await
}

pub(crate) async fn sample(Params((slug, pk)): Params<(String, i64)>, request: Request) -> laravel::Result<Response> {
    run_action(slug, pk, request, ImportAction::Sample).await
}

pub(crate) async fn refetch(Params((slug, pk)): Params<(String, i64)>, request: Request) -> laravel::Result<Response> {
    run_action(slug, pk, request, ImportAction::Refetch).await
}

pub(crate) async fn missing_fields(
    Params((slug, pk)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    run_action(slug, pk, request, ImportAction::MissingFields).await
}

/// `EventImportApplyFieldLayoutView`: no Google read, so it runs here, in one transaction.
pub(crate) async fn apply_field_layout(
    Params((slug, pk)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let integration = match action_target(&panel, pk).await? {
        Ok(integration) => integration,
        Err(response) => return Ok(response),
    };
    let (event_id, integration_id) = (panel.event.id, integration.id);
    let now = panel.context.now_stored();
    let result =
        crate::write::transaction(async |tx| import::layout::apply(tx, event_id, integration_id, &now).await).await?;
    let message = panel
        .t("Field layout applied to %(sessions)d proposals: +%(added)d / -%(removed)d session fields, +%(p_added)d / -%(p_removed)d personal entries, filled %(builtins)d missing built-in fields, linked %(links)d missing facilitators / available days / tracks, pruned %(pruned)d orphan field definitions.")
        .replace("%(sessions)d", &result.sessions_processed.to_string())
        .replace("%(added)d", &result.session_values_added.to_string())
        .replace("%(removed)d", &result.session_values_removed.to_string())
        .replace("%(p_added)d", &result.personal_added.to_string())
        .replace("%(p_removed)d", &result.personal_removed.to_string())
        .replace("%(builtins)d", &result.builtins_filled.to_string())
        .replace("%(links)d", &result.links_filled.to_string())
        .replace(
            "%(pruned)d",
            &result
                .session_fields_pruned
                .saturating_add(result.personal_fields_pruned)
                .to_string(),
        );
    inertia::flash("success", message)?;
    Ok(Redirect::to(panel.url(&format!("import/{integration_id}/run/"))).into_response())
}
