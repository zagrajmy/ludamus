//! The mapping editor for one question.

use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::http::handlers::panel_facilitators::slugify;
use crate::http::handlers::panel_import::summary::{definition_name, questions, settings_of};
use crate::http::handlers::panel_import::{ENTITY_TARGETS, MAX_DURATION_HOURS, MAX_DURATION_MINUTES, load, parse_id};
use crate::http::handlers::panel_proposal_form::parse_duration;
use crate::http::panel::{panel, query_pairs};
use crate::import::settings::{
    FieldDefinition, FieldDefinitions, ImportSettings, QuestionTarget, QuestionValue, SourceQuestion,
};

pub(super) const SESSION_COLUMNS: [&str; 5] = [
    "title",
    "description",
    "duration",
    "participants_limit",
    "contact_email",
];

/// Django's `OptionTime`, `OptionTimes`, `OptionEntity`, `OptionDuration` and `OverrideRow`.
#[derive(Serialize, TS)]
#[ts(export, rename = "ImportOptionTime")]
pub(crate) struct OptionTime {
    pub(super) day: String,
    pub(super) part: String,
}

#[derive(Serialize, TS)]
#[ts(export, rename = "ImportOptionTimes")]
pub(crate) struct OptionTimes {
    pub(super) option: String,
    times: Vec<OptionTime>,
}

#[derive(Serialize, TS)]
#[ts(export, rename = "ImportOptionEntity")]
pub(crate) struct OptionEntity {
    pub(super) option: String,
    pub(super) name: String,
    pub(super) slug: String,
}

#[derive(Serialize, TS)]
#[ts(export, rename = "ImportOptionDuration")]
pub(crate) struct OptionDuration {
    pub(super) option: String,
    pub(super) hours: String,
    pub(super) minutes: String,
}

#[derive(Serialize, TS)]
#[ts(export, rename = "ImportOverride")]
pub(crate) struct OverrideRow {
    pub(super) raw: String,
    pub(super) replacement: String,
}

/// Django's `RecipeRow`: one question's editor.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ImportRecipeRow")]
pub(crate) struct RecipeRow {
    pub(super) index: usize,
    pub(super) question: String,
    selected: String,
    pub(super) confirmed: bool,
    field_name: String,
    pub(super) field_slug: String,
    field_type: String,
    is_multiple: bool,
    pub(super) allow_custom: bool,
    pub(super) options: String,
    option_times: Vec<OptionTimes>,
    option_entities: Vec<OptionEntity>,
    option_durations: Vec<OptionDuration>,
    pub(super) overrides: Vec<OverrideRow>,
    catchall_name: String,
    catchall_slug: String,
}

/// Django's `stepper_parts`.
pub(super) fn stepper_parts(iso: &str) -> (String, String) {
    let (hours, minutes) = parse_duration(iso);
    let shown = |value: i64| if value == 0 { String::new() } else { value.to_string() };
    (shown(hours), shown(minutes))
}

/// The form setup a recipe row shows: type, multiple, custom answers and options.
pub(super) type Setup = (String, bool, bool, Vec<String>);

/// Django's `_row`'s choice: what the select shows, the new field's name and slug, and the
/// setup the row starts from.
pub(super) fn row_choice(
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

pub(super) fn option_times(question: &SourceQuestion, target: Option<&QuestionTarget>) -> Vec<OptionTimes> {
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

pub(super) fn option_entities(question: &SourceQuestion, target: Option<&QuestionTarget>) -> Vec<OptionEntity> {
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

pub(super) fn option_durations(question: &SourceQuestion, target: Option<&QuestionTarget>) -> Vec<OptionDuration> {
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
pub(super) fn override_rows(target: Option<&QuestionTarget>) -> Vec<OverrideRow> {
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
pub(super) fn recipe_row(index: usize, question: &SourceQuestion, settings: &ImportSettings) -> RecipeRow {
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
    pub(super) index: usize,
    pub(super) total: usize,
    prev_index: Option<usize>,
    pub(super) next_index: Option<usize>,
    pub(super) options: Vec<NavOption>,
}

#[derive(Serialize, TS)]
#[ts(export, rename = "ImportNavOption")]
pub(crate) struct NavOption {
    pub(super) index: usize,
    pub(super) question: String,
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
