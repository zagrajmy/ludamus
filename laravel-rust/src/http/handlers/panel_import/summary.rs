//! The import's front page: each question and where its answers go.

use laravel::db;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::http::handlers::panel_import::{ENTITY_TARGETS, ImportIntegration, load};
use crate::http::panel::Panel;
use crate::import;
use crate::import::settings::{
    AVAILABILITY_TARGET, FieldDefinition, FieldDefinitions, ImportSettings, QuestionTarget, SourceQuestion,
};

/// Django's `SummaryRow`.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ImportSummaryRow")]
pub(crate) struct SummaryRow {
    pub(super) index: usize,
    pub(super) status: SummaryStatus,
    pub(super) question: String,
    mapping: String,
    details: String,
}

#[derive(Serialize, TS, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
#[ts(export, rename = "ImportSummaryStatus")]
pub(crate) enum SummaryStatus {
    Confirmed,
    Ignored,
    Unconfirmed,
}

pub(super) fn definition_name(definition: Option<&FieldDefinition>, slug: &str) -> String {
    definition
        .map(|definition| definition.name.clone())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| slug.to_owned())
}

/// Python's `str.capitalize`.
pub(super) fn capitalize(text: &str) -> String {
    let mut chars = text.chars();
    chars.next().map_or_else(String::new, |first| {
        first.to_uppercase().chain(chars.flat_map(char::to_lowercase)).collect()
    })
}

/// Django's `_mapping_label`.
pub(super) fn mapping_label(panel: &Panel, target: Option<&QuestionTarget>, definitions: &FieldDefinitions) -> String {
    let Some(target) = target else {
        return String::new();
    };
    let to = target.to();
    if to.is_empty() {
        return if target.ignore {
            panel.t("Don't import")
        } else {
            String::new()
        };
    }
    match to {
        AVAILABILITY_TARGET => return panel.t("Available days"),
        "track" => return panel.t("Track"),
        "category" => return panel.t("Category"),
        "facilitator.display_name" => return panel.t("Facilitator — Display name"),
        _ => {}
    }
    if let Some(column) = to.strip_prefix("session.") {
        return panel
            .t("Proposal — %(col)s")
            .replace("%(col)s", &capitalize(&column.replace('_', " ")));
    }
    if let Some(part) = to.strip_prefix("facilitator.") {
        return panel
            .t("Facilitator — %(part)s")
            .replace("%(part)s", &capitalize(&part.replace('_', " ")));
    }
    if let Some(slug) = to.strip_prefix("personal.") {
        let name = definition_name(definitions.personal_fields.get(slug), slug);
        return panel.t("Personal field — %(name)s").replace("%(name)s", &name);
    }
    if let Some(slug) = to.strip_prefix("field.") {
        let name = definition_name(definitions.session_fields.get(slug), slug);
        return panel.t("Session field — %(name)s").replace("%(name)s", &name);
    }
    String::new()
}

/// Django's `_details_label`.
pub(super) fn details_label(panel: &Panel, target: Option<&QuestionTarget>, definitions: &FieldDefinitions) -> String {
    let Some(target) = target.filter(|target| !target.ignore && !target.to().is_empty()) else {
        return String::new();
    };
    let to = target.to();
    let count = target.values.len().to_string();
    if to == AVAILABILITY_TARGET {
        return panel.t("%(count)d day mappings").replace("%(count)d", &count);
    }
    if to == "session.duration" || ENTITY_TARGETS.contains(&to) {
        return panel.t("%(count)d mappings").replace("%(count)d", &count);
    }
    let definition = if let Some(slug) = to.strip_prefix("personal.") {
        definitions.personal_fields.get(slug)
    } else if let Some(slug) = to.strip_prefix("field.") {
        definitions.session_fields.get(slug)
    } else {
        return String::new();
    };
    match definition.map(|definition| definition.kind.as_str()) {
        None => String::new(),
        Some("select") => panel
            .t("Select — %(count)d options")
            .replace("%(count)d", &definition.map_or(0, |d| d.options.len()).to_string()),
        Some("checkbox") => panel.t("Checkbox"),
        Some(_) => panel.t("Text"),
    }
}

pub(super) fn summary_row(
    panel: &Panel,
    index: usize,
    question: &SourceQuestion,
    settings: &ImportSettings,
) -> SummaryRow {
    let target = settings.questions.get(&question.title);
    let status = match target {
        Some(target) if target.confirmed => SummaryStatus::Confirmed,
        Some(target) if target.ignore => SummaryStatus::Ignored,
        _ => SummaryStatus::Unconfirmed,
    };
    SummaryRow {
        index,
        status,
        question: question.title.clone(),
        mapping: mapping_label(panel, target, &settings.definitions),
        details: details_label(panel, target, &settings.definitions),
    }
}

pub(super) async fn questions(panel: &Panel, integration: &ImportIntegration) -> laravel::Result<Vec<SourceQuestion>> {
    import::load_questions(
        panel.context.sphere.id,
        panel.event.id,
        integration.id,
        &integration.questions_snapshot_json,
    )
    .await
}

pub(super) async fn settings_of(event_id: i64, integration_id: i64) -> laravel::Result<ImportSettings> {
    let raw =
        db::query!("SELECT settings_json FROM event_integration WHERE id = {integration_id} AND event_id = {event_id}")
            .scalar::<String>()
            .await?
            .unwrap_or_default();
    Ok(ImportSettings::read(&raw))
}

/// `EventImportProposalView`: the Summary tab.
pub(super) async fn summary_page(panel: &Panel, pk: Option<i64>) -> laravel::Result<Response> {
    let integration = match load(panel, pk).await? {
        Ok(integration) => integration,
        Err(response) => return Ok(response),
    };
    let summary_rows: Vec<SummaryRow> = match &integration {
        Some(integration) => {
            let questions = questions(panel, integration).await?;
            let settings = settings_of(panel.event.id, integration.id).await?;
            questions
                .iter()
                .enumerate()
                .map(|(index, question)| summary_row(panel, index, question, &settings))
                .collect()
        }
        None => Vec::new(),
    };
    panel.set_title("Google Docs Import");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render(
        "Panel/Import",
        props! { shell, chrome, integration, summaryRows => summary_rows },
    )
    .into_response())
}
