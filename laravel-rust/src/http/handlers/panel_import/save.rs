//! The mapping editor's form, read back into settings.

use std::collections::HashMap;

use indexmap::IndexMap;
use laravel::http::Redirect;
use laravel::inertia;
use laravel::prelude::*;
use serde_json::Value;

use crate::http::handlers::panel_facilitators::slugify;
use crate::http::handlers::panel_import::{
    ENTITY_TARGETS, MAX_DURATION_HOURS, MAX_DURATION_MINUTES, action_target, parse_id,
};
use crate::http::handlers::panel_proposal_form::build_duration;
use crate::http::panel::panel;
use crate::import;
use crate::import::settings::{
    AVAILABILITY_TARGET, AvailabilitySpec, DayPart, DurationSpec, EntityRef, FieldDefinition, ImportSettings,
    QuestionTarget, QuestionValue,
};

pub(super) const MAX_ROW_INDEX_DIGITS: usize = 9;

/// A posted form, each key with every value it was given (Django's `QueryDict`).
pub(super) struct Posted(pub(super) HashMap<String, Vec<String>>);

impl Posted {
    pub(super) fn read(request: &Request) -> laravel::Result<Self> {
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
    pub(super) fn get(&self, key: &str) -> Option<&str> {
        self.0.get(key).and_then(|values| values.last()).map(String::as_str)
    }

    pub(super) fn list(&self, key: &str) -> &[String] {
        self.0.get(key).map_or(&[], Vec::as_slice)
    }

    fn text(&self, key: &str) -> String {
        self.get(key).unwrap_or_default().trim().to_owned()
    }
}

pub(super) fn text(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Null => String::new(),
        other @ (Value::Bool(_) | Value::Number(_) | Value::Array(_) | Value::Object(_)) => other.to_string(),
    }
}

/// Django's `_overrides_from_post`.
pub(super) fn overrides(post: &Posted, index: usize) -> IndexMap<String, String> {
    post.list(&format!("ovraw_{index}"))
        .iter()
        .zip(post.list(&format!("ovreplacement_{index}")))
        .filter(|(raw, _)| !raw.is_empty())
        .map(|(raw, replacement)| (raw.clone(), replacement.clone()))
        .collect()
}

/// Django's `_definition_from_post`.
pub(super) fn definition(post: &Posted, index: usize) -> FieldDefinition {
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
pub(super) fn duration_part(raw: &str, maximum: i64) -> Result<i64, ()> {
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
pub(super) fn availability_values(post: &Posted, index: usize) -> IndexMap<String, QuestionValue> {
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
pub(super) fn entity_values(post: &Posted, index: usize, chosen: &mut QuestionTarget) {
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
pub(super) fn duration_values(post: &Posted, index: usize) -> Result<IndexMap<String, QuestionValue>, ()> {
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
pub(super) fn target_from_post(post: &Posted, index: usize) -> Result<QuestionTarget, ()> {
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
    crate::note!(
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
