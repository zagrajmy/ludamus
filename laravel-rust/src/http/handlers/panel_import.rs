//! Django's Google Docs Import panel section (`event/panel/views/google_docs_import.py`): the
//! Summary, Review, JSON, Import run and Log tabs of an import integration, the row editor's
//! save, the sheet settings, and the actions. The actions that read Google run as import jobs
//! (see [`crate::import`]); the page waits for the outcome and says what Django says. Every id
//! is read within the current event.

use std::collections::HashMap;

use indexmap::IndexMap;
use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use serde_json::Value;
use ts_rs::TS;

use crate::http::handlers::panel_facilitators::slugify;
use crate::http::handlers::panel_proposal_form::{build_duration, parse_duration};
use crate::http::panel::{Panel, panel, query_pairs, query_value};
use crate::import::engine::ImportResult;
use crate::import::settings::{
    AVAILABILITY_TARGET, AvailabilitySpec, DayPart, DurationSpec, EntityRef, FieldDefinition, FieldDefinitions,
    ImportSettings, QuestionTarget, QuestionValue, SourceQuestion,
};
use crate::import::{self, ImportAction, Outcome};
use crate::stamp::Stamp;

const SESSION_COLUMNS: [&str; 5] = [
    "title",
    "description",
    "duration",
    "participants_limit",
    "contact_email",
];
const ENTITY_TARGETS: [&str; 2] = ["track", "category"];
const MAX_ROW_INDEX_DIGITS: usize = 9;
const MAX_ID_DIGITS: usize = 18;
const MAX_DURATION_HOURS: i64 = 23;
const MAX_DURATION_MINUTES: i64 = 59;
const PULLER: &str = "google-proposal-puller";
const LIKE_ESCAPE: &str = "\\";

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

/// Django's `SummaryRow`.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ImportSummaryRow")]
pub(crate) struct SummaryRow {
    index: usize,
    status: SummaryStatus,
    question: String,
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

fn definition_name(definition: Option<&FieldDefinition>, slug: &str) -> String {
    definition
        .map(|definition| definition.name.clone())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| slug.to_owned())
}

/// Python's `str.capitalize`.
fn capitalize(text: &str) -> String {
    let mut chars = text.chars();
    chars.next().map_or_else(String::new, |first| {
        first.to_uppercase().chain(chars.flat_map(char::to_lowercase)).collect()
    })
}

/// Django's `_mapping_label`.
fn mapping_label(panel: &Panel, target: Option<&QuestionTarget>, definitions: &FieldDefinitions) -> String {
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
fn details_label(panel: &Panel, target: Option<&QuestionTarget>, definitions: &FieldDefinitions) -> String {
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

fn summary_row(panel: &Panel, index: usize, question: &SourceQuestion, settings: &ImportSettings) -> SummaryRow {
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

async fn questions(panel: &Panel, integration: &ImportIntegration) -> laravel::Result<Vec<SourceQuestion>> {
    import::load_questions(
        panel.context.sphere.id,
        panel.event.id,
        integration.id,
        &integration.questions_snapshot_json,
    )
    .await
}

async fn settings_of(event_id: i64, integration_id: i64) -> laravel::Result<ImportSettings> {
    let raw =
        db::query!("SELECT settings_json FROM event_integration WHERE id = {integration_id} AND event_id = {event_id}")
            .scalar::<String>()
            .await?
            .unwrap_or_default();
    Ok(ImportSettings::read(&raw))
}

/// `EventImportProposalView`: the Summary tab.
async fn summary_page(panel: &Panel, pk: Option<i64>) -> laravel::Result<Response> {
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

pub(crate) async fn index(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    summary_page(&panel, None).await
}

pub(crate) async fn show(Params((slug, pk)): Params<(String, i64)>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    summary_page(&panel, Some(pk)).await
}

/// Django's `OptionTime`, `OptionTimes`, `OptionEntity`, `OptionDuration` and `OverrideRow`.
#[derive(Serialize, TS)]
#[ts(export, rename = "ImportOptionTime")]
pub(crate) struct OptionTime {
    day: String,
    part: String,
}

#[derive(Serialize, TS)]
#[ts(export, rename = "ImportOptionTimes")]
pub(crate) struct OptionTimes {
    option: String,
    times: Vec<OptionTime>,
}

#[derive(Serialize, TS)]
#[ts(export, rename = "ImportOptionEntity")]
pub(crate) struct OptionEntity {
    option: String,
    name: String,
    slug: String,
}

#[derive(Serialize, TS)]
#[ts(export, rename = "ImportOptionDuration")]
pub(crate) struct OptionDuration {
    option: String,
    hours: String,
    minutes: String,
}

#[derive(Serialize, TS)]
#[ts(export, rename = "ImportOverride")]
pub(crate) struct OverrideRow {
    raw: String,
    replacement: String,
}

/// Django's `RecipeRow`: one question's editor.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ImportRecipeRow")]
pub(crate) struct RecipeRow {
    index: usize,
    question: String,
    selected: String,
    confirmed: bool,
    field_name: String,
    field_slug: String,
    field_type: String,
    is_multiple: bool,
    allow_custom: bool,
    options: String,
    option_times: Vec<OptionTimes>,
    option_entities: Vec<OptionEntity>,
    option_durations: Vec<OptionDuration>,
    overrides: Vec<OverrideRow>,
    catchall_name: String,
    catchall_slug: String,
}

/// Django's `stepper_parts`.
fn stepper_parts(iso: &str) -> (String, String) {
    let (hours, minutes) = parse_duration(iso);
    let shown = |value: i64| if value == 0 { String::new() } else { value.to_string() };
    (shown(hours), shown(minutes))
}

/// The form setup a recipe row shows: type, multiple, custom answers and options.
type Setup = (String, bool, bool, Vec<String>);

/// Django's `_row`'s choice: what the select shows, the new field's name and slug, and the
/// setup the row starts from.
fn row_choice(
    question: &SourceQuestion,
    target: Option<&QuestionTarget>,
    definitions: &FieldDefinitions,
) -> (String, String, String, Setup) {
    let from_question: Setup = (
        question.field_type.clone(),
        question.is_multiple,
        question.allow_custom,
        question.options.clone(),
    );
    let defined = |definition: Option<&FieldDefinition>, slug: &str| -> (String, Setup) {
        definition.map_or_else(
            || (slug.to_owned(), from_question.clone()),
            |definition| {
                (
                    definition_name(Some(definition), slug),
                    (
                        definition.kind.clone(),
                        definition.multiple,
                        definition.allow_custom,
                        definition.options.clone(),
                    ),
                )
            },
        )
    };
    let Some(target) = target else {
        return (
            "session-field".to_owned(),
            question.title.clone(),
            slugify(&question.title),
            from_question,
        );
    };
    let to = target.to();
    if to.starts_with("session.") || to == "facilitator.display_name" || ENTITY_TARGETS.contains(&to) {
        return (to.to_owned(), String::new(), String::new(), from_question);
    }
    if let Some(slug) = to.strip_prefix("personal.") {
        let (name, setup) = defined(definitions.personal_fields.get(slug), slug);
        return ("personal-field".to_owned(), name, slug.to_owned(), setup);
    }
    if let Some(slug) = to.strip_prefix("field.") {
        let (name, setup) = defined(definitions.session_fields.get(slug), slug);
        return ("session-field".to_owned(), name, slug.to_owned(), setup);
    }
    ("ignore".to_owned(), String::new(), String::new(), from_question)
}

fn option_times(question: &SourceQuestion, target: Option<&QuestionTarget>) -> Vec<OptionTimes> {
    question
        .options
        .iter()
        .map(|option| {
            let times: Vec<OptionTime> = target
                .and_then(|target| target.values.get(option))
                .map_or_default(QuestionValue::availabilities)
                .into_iter()
                .map(|spec| OptionTime {
                    day: spec.day.clone(),
                    part: spec.part.value().to_owned(),
                })
                .collect();
            OptionTimes {
                option: option.clone(),
                times: if times.is_empty() {
                    vec![OptionTime {
                        day: String::new(),
                        part: String::new(),
                    }]
                } else {
                    times
                },
            }
        })
        .collect()
}

fn option_entities(question: &SourceQuestion, target: Option<&QuestionTarget>) -> Vec<OptionEntity> {
    question
        .options
        .iter()
        .map(|option| match target.and_then(|target| target.values.get(option)) {
            Some(QuestionValue::Entity(entity)) => OptionEntity {
                option: option.clone(),
                name: entity.name.clone(),
                slug: entity.slug.clone(),
            },
            _ => OptionEntity {
                option: option.clone(),
                name: option.clone(),
                slug: slugify(option),
            },
        })
        .collect()
}

fn option_durations(question: &SourceQuestion, target: Option<&QuestionTarget>) -> Vec<OptionDuration> {
    question
        .options
        .iter()
        .map(|option| {
            let iso = match target.and_then(|target| target.values.get(option)) {
                Some(QuestionValue::Duration(spec)) => spec.iso.clone(),
                _ => String::new(),
            };
            let (hours, minutes) = stepper_parts(&iso);
            OptionDuration {
                option: option.clone(),
                hours,
                minutes,
            }
        })
        .collect()
}

/// The row's answer substitutions, one empty pair to type into when there are none.
fn override_rows(target: Option<&QuestionTarget>) -> Vec<OverrideRow> {
    let mut rows: Vec<OverrideRow> = target.map_or_default(|target| {
        target
            .overrides
            .iter()
            .map(|(raw, replacement)| OverrideRow {
                raw: raw.clone(),
                replacement: replacement.clone(),
            })
            .collect()
    });
    if rows.is_empty() {
        rows.push(OverrideRow {
            raw: String::new(),
            replacement: String::new(),
        });
    }
    rows
}

/// Django's `_row`.
fn recipe_row(index: usize, question: &SourceQuestion, settings: &ImportSettings) -> RecipeRow {
    let target = settings.questions.get(&question.title);
    let (selected, field_name, field_slug, (field_type, is_multiple, allow_custom, options)) =
        row_choice(question, target, &settings.definitions);
    let catchall = target.and_then(|target| target.catchall.as_ref());
    RecipeRow {
        index,
        question: question.title.clone(),
        selected,
        confirmed: target.is_some_and(|target| target.confirmed),
        field_name,
        field_slug,
        field_type,
        is_multiple,
        allow_custom,
        options: options.join("\n"),
        option_times: option_times(question, target),
        option_entities: option_entities(question, target),
        option_durations: option_durations(question, target),
        overrides: override_rows(target),
        catchall_name: catchall.map_or_default(|entity| entity.name.clone()),
        catchall_slug: catchall.map_or_default(|entity| entity.slug.clone()),
    }
}

/// Django's `EditNav`.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ImportEditNav")]
pub(crate) struct EditNav {
    index: usize,
    total: usize,
    prev_index: Option<usize>,
    next_index: Option<usize>,
    options: Vec<NavOption>,
}

#[derive(Serialize, TS)]
#[ts(export, rename = "ImportNavOption")]
pub(crate) struct NavOption {
    index: usize,
    question: String,
}

/// `EventImportReviewView`: one question's editor.
pub(crate) async fn review(Params((slug, pk)): Params<(String, i64)>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let integration = match load(&panel, Some(pk)).await? {
        Ok(integration) => integration,
        Err(response) => return Ok(response),
    };
    let mut edit_row = None;
    let mut edit_nav = None;
    if let Some(integration) = &integration {
        let questions = questions(&panel, integration).await?;
        let settings = settings_of(panel.event.id, integration.id).await?;
        let pairs = query_pairs(panel.context.query.as_deref());
        let asked = pairs
            .iter()
            .rev()
            .find(|(key, _)| key == "edit")
            .and_then(|(_, value)| parse_id(Some(value)))
            .and_then(|index| usize::try_from(index).ok())
            .filter(|index| *index < questions.len());
        let current = asked.unwrap_or(0);
        if let Some(question) = questions.get(current) {
            edit_row = Some(recipe_row(current, question, &settings));
            edit_nav = Some(EditNav {
                index: current,
                total: questions.len(),
                prev_index: current.checked_sub(1),
                next_index: Some(current.saturating_add(1)).filter(|next| *next < questions.len()),
                options: questions
                    .iter()
                    .enumerate()
                    .map(|(position, listed)| NavOption {
                        index: position,
                        question: listed.title.clone(),
                    })
                    .collect(),
            });
        }
    }
    panel.set_title("Google Docs Import");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    let session_columns: Vec<&str> = SESSION_COLUMNS.to_vec();
    Ok(inertia::render(
        "Panel/ImportReview",
        props! {
            shell, chrome, integration, editRow => edit_row, editNav => edit_nav,
            sessionColumns => session_columns,
            maxDurationHours => MAX_DURATION_HOURS, maxDurationMinutes => MAX_DURATION_MINUTES,
        },
    )
    .into_response())
}

/// A posted form, each key with every value it was given (Django's `QueryDict`).
struct Posted(HashMap<String, Vec<String>>);

impl Posted {
    fn read(request: &Request) -> laravel::Result<Self> {
        let raw: HashMap<String, Value> = request.parse()?;
        Ok(Self(
            raw.into_iter()
                .map(|(key, value)| {
                    let values = match value {
                        Value::Array(items) => items.iter().map(text).collect(),
                        Value::Null => Vec::new(),
                        other @ (Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Object(_)) => {
                            vec![text(&other)]
                        }
                    };
                    (key, values)
                })
                .collect(),
        ))
    }

    /// `QueryDict.get`: the last value.
    fn get(&self, key: &str) -> Option<&str> {
        self.0.get(key).and_then(|values| values.last()).map(String::as_str)
    }

    fn list(&self, key: &str) -> &[String] {
        self.0.get(key).map_or(&[], Vec::as_slice)
    }

    fn text(&self, key: &str) -> String {
        self.get(key).unwrap_or_default().trim().to_owned()
    }
}

fn text(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Null => String::new(),
        other @ (Value::Bool(_) | Value::Number(_) | Value::Array(_) | Value::Object(_)) => other.to_string(),
    }
}

/// Django's `_overrides_from_post`.
fn overrides(post: &Posted, index: usize) -> IndexMap<String, String> {
    post.list(&format!("ovraw_{index}"))
        .iter()
        .zip(post.list(&format!("ovreplacement_{index}")))
        .filter(|(raw, _)| !raw.is_empty())
        .map(|(raw, replacement)| (raw.clone(), replacement.clone()))
        .collect()
}

/// Django's `_definition_from_post`.
fn definition(post: &Posted, index: usize) -> FieldDefinition {
    let kind = match post.text(&format!("fieldtype_{index}")).as_str() {
        "select" => "select",
        "checkbox" => "checkbox",
        _ => "text",
    };
    let flag = |key: String| post.get(&key).is_some_and(|value| !value.is_empty());
    FieldDefinition {
        name: post.text(&format!("newname_{index}")),
        kind: kind.to_owned(),
        multiple: flag(format!("multiple_{index}")),
        allow_custom: flag(format!("allowcustom_{index}")),
        options: post
            .get(&format!("options_{index}"))
            .unwrap_or_default()
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty())
            .map(str::to_owned)
            .collect(),
    }
}

/// Django's `parse_duration_part`.
fn duration_part(raw: &str, maximum: i64) -> Result<i64, ()> {
    let text = raw.trim();
    if text.is_empty() {
        return Ok(0);
    }
    let value = text
        .parse::<i64>()
        .ok()
        .filter(|_| text.bytes().all(|byte| byte.is_ascii_digit()) && text.len() <= maximum.to_string().len())
        .filter(|value| *value <= maximum)
        .ok_or(())?;
    Ok(value)
}

/// The availability rows posted for a question: each option's days and parts of day.
fn availability_values(post: &Posted, index: usize) -> IndexMap<String, QuestionValue> {
    let mut grouped: IndexMap<String, Vec<AvailabilitySpec>> = IndexMap::new();
    let options = post.list(&format!("timeoption_{index}"));
    let days = post.list(&format!("timeday_{index}"));
    let parts = post.list(&format!("timepart_{index}"));
    for ((option, day), part) in options.iter().zip(days).zip(parts) {
        if option.is_empty() || day.is_empty() || part.is_empty() {
            continue;
        }
        let (Ok(date), Some(part_of_day)) = (day.parse::<laravel::time::civil::Date>(), DayPart::parse(part)) else {
            continue;
        };
        grouped.entry(option.clone()).or_default().push(AvailabilitySpec {
            to: "availability".to_owned(),
            day: date.to_string(),
            part: part_of_day,
        });
    }
    grouped
        .into_iter()
        .map(|(option, mut specs)| {
            let value = if specs.len() == 1 {
                QuestionValue::Availability(specs.remove(0))
            } else {
                QuestionValue::Availabilities(specs)
            };
            (option, value)
        })
        .collect()
}

/// Django's `_entity_map_from_post`: each option's track or category, and the catch-all.
fn entity_values(post: &Posted, index: usize, chosen: &mut QuestionTarget) {
    let options = post.list(&format!("entoption_{index}"));
    let names = post.list(&format!("entname_{index}"));
    let slugs = post.list(&format!("entslug_{index}"));
    for ((option, raw_name), raw_slug) in options.iter().zip(names).zip(slugs) {
        let name = raw_name.trim();
        if option.is_empty() || name.is_empty() {
            continue;
        }
        let slug = Some(raw_slug.trim().to_owned())
            .filter(|slug| !slug.is_empty())
            .unwrap_or_else(|| slugify(name));
        chosen.values.insert(
            option.clone(),
            QuestionValue::Entity(EntityRef {
                name: name.to_owned(),
                slug,
            }),
        );
    }
    let catch_name = post.text(&format!("entcatchname_{index}"));
    let catch_slug = post.text(&format!("entcatchslug_{index}"));
    if !catch_name.is_empty() {
        let slug = if catch_slug.is_empty() {
            slugify(&catch_name)
        } else {
            catch_slug
        };
        chosen.catchall = Some(EntityRef { name: catch_name, slug });
    }
}

/// Django's `duration_values_from_post`; `Err` for a length that is no length.
fn duration_values(post: &Posted, index: usize) -> Result<IndexMap<String, QuestionValue>, ()> {
    let mut values = IndexMap::new();
    let options = post.list(&format!("droption_{index}"));
    let hours = post.list(&format!("drhours_{index}"));
    let minutes = post.list(&format!("drminutes_{index}"));
    for ((option, raw_hours), raw_minutes) in options.iter().zip(hours).zip(minutes) {
        let iso = build_duration(
            duration_part(raw_hours, MAX_DURATION_HOURS)?,
            duration_part(raw_minutes, MAX_DURATION_MINUTES)?,
        );
        if !option.is_empty() && !iso.is_empty() {
            values.insert(
                option.clone(),
                QuestionValue::Duration(DurationSpec {
                    to: "duration".to_owned(),
                    iso,
                }),
            );
        }
    }
    Ok(values)
}

/// Django's `_target_from_post`; `Err` for a length that is no length.
fn target_from_post(post: &Posted, index: usize) -> Result<QuestionTarget, ()> {
    let raw_choice = post.text(&format!("target_{index}"));
    let choice = if raw_choice.is_empty() {
        "ignore".to_owned()
    } else {
        raw_choice
    };
    let overrides = overrides(post, index);
    let target = |to: &str| QuestionTarget {
        to: Some(to.to_owned()),
        overrides: overrides.clone(),
        ..QuestionTarget::default()
    };
    if choice == AVAILABILITY_TARGET {
        let mut chosen = target(&choice);
        chosen.values = availability_values(post, index);
        return Ok(chosen);
    }
    if ENTITY_TARGETS.contains(&choice.as_str()) {
        let mut chosen = target(&choice);
        entity_values(post, index, &mut chosen);
        return Ok(chosen);
    }
    if choice == "session.duration" {
        let mut chosen = target(&choice);
        chosen.values = duration_values(post, index)?;
        return Ok(chosen);
    }
    if choice.starts_with("session.") || choice == "facilitator.display_name" {
        return Ok(target(&choice));
    }
    let name = post.text(&format!("newname_{index}"));
    let raw_slug = post.text(&format!("newslug_{index}"));
    let slug = if raw_slug.is_empty() { slugify(&name) } else { raw_slug };
    if choice == "personal-field" && !slug.is_empty() {
        return Ok(target(&format!("personal.{slug}")));
    }
    if choice == "session-field" && !slug.is_empty() {
        return Ok(target(&format!("field.{slug}")));
    }
    Ok(QuestionTarget {
        ignore: true,
        ..QuestionTarget::default()
    })
}

/// `EventImportRowSaveView`: one question's mapping saved and confirmed.
pub(crate) async fn save_row(Params((slug, pk)): Params<(String, i64)>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let integration = match action_target(&panel, pk).await? {
        Ok(integration) => integration,
        Err(response) => return Ok(response),
    };
    let post = Posted::read(&request)?;
    let review_url = panel.url(&format!("import/{}/review/", integration.id));
    let raw_index = post.text("index");
    let question = if raw_index.is_empty() {
        None
    } else {
        post.get(&format!("question_{raw_index}"))
            .filter(|question| !question.is_empty())
    };
    let index = parse_id(Some(&raw_index)).and_then(|index| usize::try_from(index).ok());
    let (Some(index), Some(question)) = (index.filter(|_| raw_index.len() <= MAX_ROW_INDEX_DIGITS), question) else {
        inertia::flash("error", panel.t("Invalid row submission."))?;
        return Ok(Redirect::to(review_url).into_response());
    };
    let Ok(mut target) = target_from_post(&post, index) else {
        inertia::flash(
            "error",
            panel.t("Enter a length as whole hours (0-23) and minutes (0-59)."),
        )?;
        return Ok(Redirect::to(format!("{review_url}?edit={index}")).into_response());
    };
    target.confirmed = true;
    let event_id = panel.event.id;
    let mut settings = ImportSettings::read(&integration.settings_json);
    let to = target.to().to_owned();
    settings.questions.insert(question.to_owned(), target);
    if let Some(field_slug) = to.strip_prefix("personal.") {
        settings
            .definitions
            .personal_fields
            .insert(field_slug.to_owned(), definition(&post, index));
    } else if let Some(field_slug) = to.strip_prefix("field.") {
        settings
            .definitions
            .session_fields
            .insert(field_slug.to_owned(), definition(&post, index));
    }
    import::save_settings(event_id, integration.id, &settings.dump()).await?;
    tracing::info!(
        event_id,
        integration = integration.id,
        index,
        user_id = panel.user_id,
        "import row mapping saved"
    );
    inertia::flash("success", panel.t("Question saved."))?;
    let next = if post.get("stay").is_some_and(|stay| !stay.is_empty()) {
        format!("{review_url}?edit={index}")
    } else {
        let count = import::cached_questions(event_id, integration.id).await?.len();
        let next_index = index.saturating_add(1);
        if next_index < count {
            format!("{review_url}?edit={next_index}")
        } else {
            panel.url(&format!("import/{}/", integration.id))
        }
    };
    Ok(Redirect::to(next).into_response())
}

/// Django's `_pretty_json`: `json.dumps(..., indent=2, ensure_ascii=False)`, or the text as it is.
fn pretty_json(raw: &str) -> String {
    let text = if raw.is_empty() { "{}" } else { raw };
    let Ok(value) = serde_json::from_str::<Value>(text) else {
        return text.to_owned();
    };
    python_indented(&value, 0)
}

/// Python's `json.dumps(value, indent=2, ensure_ascii=False)`, key order kept.
fn python_indented(value: &Value, depth: usize) -> String {
    let pad = "  ".repeat(depth.saturating_add(1));
    let close = "  ".repeat(depth);
    match value {
        Value::Object(map) if !map.is_empty() => {
            let items: Vec<String> = map
                .iter()
                .map(|(key, item)| {
                    format!(
                        "{pad}{}: {}",
                        Value::from(key.as_str()),
                        python_indented(item, depth.saturating_add(1))
                    )
                })
                .collect();
            format!("{{\n{}\n{close}}}", items.join(",\n"))
        }
        Value::Array(items) if !items.is_empty() => {
            let items: Vec<String> = items
                .iter()
                .map(|item| format!("{pad}{}", python_indented(item, depth.saturating_add(1))))
                .collect();
            format!("[\n{}\n{close}]", items.join(",\n"))
        }
        other @ (Value::Null
        | Value::Bool(_)
        | Value::Number(_)
        | Value::String(_)
        | Value::Array(_)
        | Value::Object(_)) => other.to_string(),
    }
}

async fn json_page(
    panel: &Panel,
    integration: Option<ImportIntegration>,
    settings_json: String,
) -> laravel::Result<Response> {
    panel.set_title("Google Docs Import");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render(
        "Panel/ImportJson",
        props! { shell, chrome, integration, settingsJson => settings_json },
    )
    .into_response())
}

/// `EventImportJsonView.get`.
pub(crate) async fn json(Params((slug, pk)): Params<(String, i64)>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let integration = match load(&panel, Some(pk)).await? {
        Ok(integration) => integration,
        Err(response) => return Ok(response),
    };
    let settings_json = integration
        .as_ref()
        .map_or_default(|integration| pretty_json(&integration.settings_json));
    json_page(&panel, integration, settings_json).await
}

#[laravel::input]
pub(crate) struct JsonInput {
    settings_json: Option<String>,
}

/// `EventImportJsonView.post`: the raw recipe saved when pydantic would read it.
pub(crate) async fn save_json(
    Params((slug, pk)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let integration = match action_target(&panel, pk).await? {
        Ok(integration) => integration,
        Err(response) => return Ok(response),
    };
    let input: JsonInput = request.parse()?;
    let trimmed = input.settings_json.unwrap_or_default().trim().to_owned();
    let raw = if trimmed.is_empty() { "{}".to_owned() } else { trimmed };
    let previous = ImportSettings::read(&integration.settings_json);
    let Ok(new_settings) = ImportSettings::parse(&raw) else {
        inertia::flash("error", panel.t("Invalid import settings JSON."))?;
        return json_page(&panel, Some(integration), raw).await;
    };
    let event_id = panel.event.id;
    import::save_settings(event_id, integration.id, &raw).await?;
    tracing::info!(
        event_id,
        integration = integration.id,
        user_id = panel.user_id,
        "import settings JSON saved"
    );
    if new_settings.header_row != previous.header_row {
        import::run(
            panel.context.sphere.id,
            event_id,
            integration.id,
            ImportAction::Snapshot,
        )
        .await?;
    }
    inertia::flash("success", panel.t("Import settings saved."))?;
    Ok(Redirect::to(panel.url(&format!("import/{}/json/", integration.id))).into_response())
}

/// `EventImportRunPageView`'s context.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct ImportRunState {
    header_row: i64,
    unique_key_columns: Vec<String>,
    facilitator_key_columns: Vec<String>,
    available_columns: Vec<String>,
    fields_imported: bool,
    fields_count: usize,
    mapping_total: usize,
    mapping_confirmed: usize,
}

/// `EventImportRunPageView`'s context for an integration.
async fn run_state(panel: &Panel, integration: &ImportIntegration) -> laravel::Result<ImportRunState> {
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
    tracing::info!(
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
fn still_running(panel: &Panel) -> laravel::Result<()> {
    inertia::flash("info", panel.t("In progress"))
}

fn missing_columns(panel: &Panel, columns: &[String]) -> String {
    panel
        .t("Import aborted: key columns not found in the sheet: %(columns)s. Fix the key-column selection on the run tab, then try again.")
        .replace("%(columns)s", &columns.join(", "))
}

async fn act(panel: &Panel, integration_id: i64, action: ImportAction) -> laravel::Result<Option<Outcome>> {
    tracing::info!(
        event_id = panel.event.id,
        integration = integration_id,
        ?action,
        user_id = panel.user_id,
        "import action asked"
    );
    import::run(panel.context.sphere.id, panel.event.id, integration_id, action).await
}

fn report_run(panel: &Panel, outcome: Option<Outcome>) -> laravel::Result<()> {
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

fn report_sample(panel: &Panel, outcome: Option<Outcome>) -> laravel::Result<()> {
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
async fn run_action(slug: String, pk: i64, request: Request, action: ImportAction) -> laravel::Result<Response> {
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

/// One log entry as the Log tab shows it.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct ImportLogItem {
    id: i64,
    row_number: i64,
    attempted_at: String,
    reason: String,
    title: String,
    display_name: String,
    response_json: String,
    session_id: Option<i64>,
}

#[derive(db::FromRow)]
struct LogRow {
    id: i64,
    row_index: i64,
    status: String,
    reason: String,
    response_json: String,
    title: String,
    display_name: String,
    session_id: Option<i64>,
    attempted_at: Stamp,
}

/// `EventImportLogPageView`'s context.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct ImportLogState {
    status: String,
    search: String,
    focus: Option<i64>,
    show_errors: bool,
    show_successes: bool,
    successes_open: bool,
    errors: Vec<ImportLogItem>,
    successes: Vec<ImportLogItem>,
    total: usize,
    success_count: usize,
    error_count: usize,
}

/// Django's `DATETIME_FORMAT` in the reader's language.
const fn datetime_format(locale: crate::http::context::Locale) -> &'static str {
    match locale {
        crate::http::context::Locale::En => "N j, Y, P",
        crate::http::context::Locale::Pl => "j E Y H:i",
    }
}

/// The integration's log entries whose title or display name holds `search` (Django's
/// `icontains`), newest first.
async fn log_rows(integration_id: i64, search: &str) -> laravel::Result<Vec<LogRow>> {
    let pattern = format!(
        "%{}%",
        search
            .to_lowercase()
            .replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_")
    );
    db::query!(
        "SELECT id, row_index, status, reason, response_json, title, display_name, session_id, attempted_at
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
async fn log_state(panel: &Panel, integration_id: i64) -> laravel::Result<ImportLogState> {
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
    let format = datetime_format(panel.context.locale);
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
async fn entry_action(slug: String, pk: i64, request: Request, reimport: bool) -> laravel::Result<Response> {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_json_tab_indents_as_python_does() {
        assert_eq!(
            pretty_json(r#"{"questions":{},"header_row":1,"a":["ż"]}"#),
            "{\n  \"questions\": {},\n  \"header_row\": 1,\n  \"a\": [\n    \"ż\"\n  ]\n}"
        );
        assert_eq!(pretty_json("{not valid json"), "{not valid json");
    }

    #[test]
    fn ids_are_ascii_digits() {
        assert_eq!(parse_id(Some(" 12 ")), Some(12));
        assert_eq!(parse_id(Some("-1")), None);
        assert_eq!(parse_id(Some("1_0")), None);
        assert_eq!(parse_id(Some("")), None);
    }
}
