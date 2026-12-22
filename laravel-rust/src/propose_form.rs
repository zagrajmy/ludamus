//! The proposal wizard's forms without the request: Django's `build_field`, `SeatsField`,
//! `CustomAnswerFormMixin` and the write-in fold of `dynamic_fields.py`. Each step's POST is
//! read into an [`Input`] map and checked here, so a step's rules are plain functions of what
//! was sent.

use std::collections::{BTreeMap, HashMap};

use serde::Serialize;
use serde_json::{Value, json};

use crate::http::context::Locale;

/// What a form sent: a text value, the values of a checkbox group (`name[]`), or nothing.
pub(crate) type Input = HashMap<String, Value>;
/// Errors per form name, in Django's wording before translation.
pub(crate) type Errors = BTreeMap<String, Vec<String>>;

pub(crate) const WRITE_IN_SEPARATOR: char = ';';
pub(crate) const REQUIRED: &str = "This field is required.";

/// An organizer-defined field: a session field with its category's requirement, or a
/// personal-data field with its own flag.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OrgField {
    pub(crate) slug: String,
    pub(crate) name: String,
    pub(crate) question: String,
    pub(crate) field_type: String,
    pub(crate) answers: Answers,
    pub(crate) help_text: String,
    pub(crate) max_length: i64,
    pub(crate) icon: String,
    pub(crate) is_public: bool,
    pub(crate) is_required: bool,
    pub(crate) options: Vec<(String, String)>,
}

/// What an answer to a field may be: several of its options, and words of the proposer's own.
#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Answers {
    pub(crate) multiple: bool,
    pub(crate) custom: bool,
}

impl OrgField {
    #[must_use]
    pub(crate) fn offers_custom(&self) -> bool {
        self.answers.custom && self.field_type != "checkbox"
    }

    /// A write-in can stand in for a choice, so the control alone cannot enforce it.
    #[must_use]
    pub(crate) fn control_required(&self) -> bool {
        self.is_required && self.field_type != "checkbox" && !self.offers_custom()
    }

    fn is_multi(&self) -> bool {
        self.field_type == "select" && self.answers.multiple
    }

    fn known(&self, value: &str) -> bool {
        self.options.iter().any(|(known, _)| known == value)
    }

    #[must_use]
    pub(crate) fn label_of(&self, value: &str) -> String {
        self.options
            .iter()
            .find(|(known, _)| known == value)
            .map_or_else(|| value.to_owned(), |(_, label)| label.clone())
    }
}

/// Django's `forms.CharField`: stripped text, or empty when nothing came.
#[must_use]
pub(crate) fn text(input: &Input, name: &str) -> String {
    match input.get(name) {
        Some(Value::String(value)) => value.trim().to_owned(),
        Some(Value::Number(number)) => number.to_string(),
        _ => String::new(),
    }
}

/// The values a checkbox group sent: a JSON list, one value, or the `name[0]`, `name[1]`
/// keys a multipart form sends a list as, which arrive as a map and are read in index order.
pub(crate) fn values(input: &Input, name: &str) -> Vec<String> {
    match input.get(name) {
        Some(Value::Array(items)) => items.iter().filter_map(Value::as_str).map(str::to_owned).collect(),
        Some(Value::String(value)) if !value.is_empty() => vec![value.clone()],
        Some(Value::Object(indexed)) => {
            let mut entries: Vec<(usize, &str)> = indexed
                .iter()
                .filter_map(|(index, value)| Some((index.parse().ok()?, value.as_str()?)))
                .collect();
            entries.sort_by_key(|(index, _)| *index);
            entries.into_iter().map(|(_, value)| value.to_owned()).collect()
        }
        _ => Vec::new(),
    }
}

fn too_long(limit: i64, text: &str) -> Option<String> {
    let length = text.chars().count();
    (limit > 0 && i64::try_from(length).map_or(true, |length| length > limit))
        .then(|| format!("Ensure this value has at most {limit} characters (it has {length})."))
}

fn push(errors: &mut Errors, name: &str, message: String) {
    errors.entry(name.to_owned()).or_default().push(message);
}

/// Django's `merge_custom`: a write-in replaces an empty choice, or adds to the picked ones.
fn merge_custom(chosen: Value, custom: &str, is_multiple: bool) -> Value {
    match chosen {
        Value::Array(items) if is_multiple => {
            let mut merged: Vec<String> = items.iter().filter_map(Value::as_str).map(str::to_owned).collect();
            for part in custom.split(WRITE_IN_SEPARATOR).map(str::trim) {
                if !part.is_empty() && !merged.iter().any(|known| known == part) {
                    merged.push(part.to_owned());
                }
            }
            json!(merged)
        }
        Value::String(chosen) if !is_multiple => json!(if chosen.is_empty() { custom.to_owned() } else { chosen }),
        other @ (Value::Null
        | Value::Bool(_)
        | Value::Number(_)
        | Value::String(_)
        | Value::Array(_)
        | Value::Object(_)) => other,
    }
}

/// Checks one prefix's organizer fields as `build_dynamic_fields` and `CustomAnswerFormMixin`
/// do, and folds each write-in into its answer as `fold_custom_answers` does.
pub(crate) fn check_fields(
    prefix: &str,
    fields: &[OrgField],
    input: &Input,
    errors: &mut Errors,
) -> BTreeMap<String, Value> {
    let mut answers = BTreeMap::new();
    for field in fields {
        let key = format!("{prefix}_{}", field.slug);
        let chosen = match field.field_type.as_str() {
            "select" if field.answers.multiple => {
                let picked = values(input, &key);
                if let Some(stray) = picked.iter().find(|value| !field.known(value)) {
                    push(
                        errors,
                        &key,
                        format!("Select a valid choice. {stray} is not one of the available choices."),
                    );
                }
                if field.control_required() && picked.is_empty() {
                    push(errors, &key, REQUIRED.to_owned());
                }
                json!(picked)
            }
            "select" => {
                let picked = text(input, &key);
                if !picked.is_empty() && !field.known(&picked) {
                    push(
                        errors,
                        &key,
                        format!("Select a valid choice. {picked} is not one of the available choices."),
                    );
                }
                if field.control_required() && picked.is_empty() {
                    push(errors, &key, REQUIRED.to_owned());
                }
                json!(picked)
            }
            "checkbox" => json!(matches!(text(input, &key).as_str(), "true" | "on" | "1")),
            _ => {
                let typed = text(input, &key);
                if let Some(message) = too_long(field.max_length, &typed) {
                    push(errors, &key, message);
                } else if field.control_required() && typed.is_empty() {
                    push(errors, &key, REQUIRED.to_owned());
                }
                json!(typed)
            }
        };
        let custom = if field.offers_custom() {
            text(input, &format!("{key}_custom"))
        } else {
            String::new()
        };
        if let Some(message) = too_long(field.max_length, &custom) {
            push(errors, &format!("{key}_custom"), message);
        }
        let answered = answered(&chosen) || !custom.is_empty();
        if field.is_required && field.offers_custom() && !answered && !errors.contains_key(&key) {
            push(errors, &key, "Pick an option or type your own.".to_owned());
        }
        let folded = if field.answers.custom {
            merge_custom(chosen, &custom, field.is_multi())
        } else {
            chosen
        };
        answers.insert(key, folded);
    }
    answers
}

/// Django's truthiness of a cleaned value, which decides whether the wizard keeps it.
#[must_use]
pub(crate) fn answered(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(flag) => *flag,
        Value::String(text) => !text.is_empty(),
        Value::Array(items) => !items.is_empty(),
        Value::Number(number) => number.as_i64() != Some(0),
        Value::Object(map) => !map.is_empty(),
    }
}

/// Django's `unfold_custom_answers` for one field: the known options go back to the control,
/// anything else to the write-in beside it, joined with "; ".
pub(crate) fn unfold(field: &OrgField, stored: Option<&Value>) -> (Value, String) {
    let Some(stored) = stored else {
        return (if field.is_multi() { json!([]) } else { json!("") }, String::new());
    };
    if field.field_type != "select" {
        return (stored.clone(), String::new());
    }
    let all: Vec<String> = match stored {
        Value::Array(items) => items.iter().filter_map(Value::as_str).map(str::to_owned).collect(),
        Value::String(value) => vec![value.clone()],
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::Object(_) => Vec::new(),
    };
    let (known, custom): (Vec<String>, Vec<String>) = all.into_iter().partition(|value| field.known(value));
    let custom = if field.answers.custom {
        custom.join("; ")
    } else {
        String::new()
    };
    if field.answers.multiple {
        (json!(known), custom)
    } else {
        (json!(known.into_iter().next().unwrap_or_default()), custom)
    }
}

/// Django's `SeatsField`: a count, or a range read as its upper bound, as typed.
pub(crate) fn seats(typed: &str) -> Result<Option<i64>, &'static str> {
    let normalized: String = typed
        .chars()
        .map(|c| {
            if matches!(c, '\u{2013}' | '\u{2014}' | '\u{2212}') {
                '-'
            } else {
                c
            }
        })
        .collect();
    let normalized = normalized.trim();
    if normalized.is_empty() {
        return Ok(None);
    }
    if let Some((low, high)) = normalized.split_once('-') {
        let (low, high) = (low.trim(), high.trim());
        let decimal = |bound: &str| !bound.is_empty() && bound.chars().all(|c| c.is_ascii_digit());
        if decimal(low) && decimal(high) {
            return match (low.parse::<i64>(), high.parse::<i64>()) {
                (Ok(low), Ok(high)) => Ok(Some(low.max(high))),
                _ => Err("Enter a whole number."),
            };
        }
    }
    normalized.parse::<i64>().ok().map(Some).ok_or("Enter a whole number.")
}

/// Django's `format_field_value`: a list joined with commas, a flag as yes or no.
pub(crate) fn display(field: &OrgField, value: &Value) -> String {
    match value {
        Value::Array(items) => items
            .iter()
            .filter_map(Value::as_str)
            .map(|item| field.label_of(item))
            .collect::<Vec<_>>()
            .join(", "),
        Value::String(item) => field.label_of(item),
        Value::Bool(true) => "Yes".to_owned(),
        Value::Bool(false) => "No".to_owned(),
        other @ (Value::Null | Value::Number(_) | Value::Object(_)) => other.to_string(),
    }
}

/// One of [`check_fields`]' refusals in the reader's language; its numbers and values stay.
pub(crate) fn translated(locale: Locale, message: &str) -> String {
    if let Some(stray) = message
        .strip_prefix("Select a valid choice. ")
        .and_then(|rest| rest.strip_suffix(" is not one of the available choices."))
    {
        return locale
            .t("Select a valid choice. %(value)s is not one of the available choices.")
            .replace("%(value)s", stray);
    }
    if let Some(rest) = message.strip_prefix("Ensure this value has at most ") {
        // "N characters (it has M)." keeps its numbers through the catalog.
        let (limit, rest) = rest.split_once(" characters (it has ").unwrap_or((rest, ""));
        return locale
            .t("Ensure this value has at most %(limit_value)d characters (it has %(show_value)d).")
            .replace("%(limit_value)d", limit)
            .replace("%(show_value)d", rest.trim_end_matches(")."));
    }
    locale.t(message)
}

/// What the form sent for `field`: its answer, and the text written in beside a choice.
pub(crate) fn typed_values(field: &OrgField, key: &str, typed: &Input) -> (Value, String) {
    let value = match field.field_type.as_str() {
        "select" if field.answers.multiple => json!(values(typed, key)),
        "checkbox" => json!(!text(typed, key).is_empty()),
        _ => json!(text(typed, key)),
    };
    (value, text(typed, &format!("{key}_custom")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_list_sent_as_indexed_keys_reads_in_index_order() {
        let input: Input = [(
            "picked".to_owned(),
            json!({ "10": "last", "0": "first", "2": "second" }),
        )]
        .into();

        assert_eq!(values(&input, "picked"), ["first", "second", "last"]);
    }

    fn triggers() -> OrgField {
        OrgField {
            slug: "triggers".into(),
            name: "Trigger warnings".into(),
            question: "Any trigger warnings?".into(),
            field_type: "select".into(),
            answers: Answers {
                multiple: true,
                custom: true,
            },
            help_text: String::new(),
            max_length: 50,
            icon: String::new(),
            is_public: true,
            is_required: true,
            options: vec![("horror".into(), "Horror".into())],
        }
    }

    #[test]
    fn a_write_in_joins_the_picked_options_and_round_trips() {
        let field = triggers();
        let mut errors = Errors::new();
        let input = Input::from([
            ("session_triggers".to_owned(), json!(["horror"])),
            ("session_triggers_custom".to_owned(), json!("krew; przemoc; horror")),
        ]);
        let answers = check_fields("session", std::slice::from_ref(&field), &input, &mut errors);
        let stored = &answers["session_triggers"];
        assert_eq!(stored, &json!(["horror", "krew", "przemoc"]));
        assert!(errors.is_empty());
        assert_eq!(
            unfold(&field, Some(stored)),
            (json!(["horror"]), "krew; przemoc".to_owned())
        );
    }

    #[test]
    fn a_required_write_in_field_takes_either_half_but_not_neither() {
        let mut errors = Errors::new();
        check_fields("session", &[triggers()], &Input::new(), &mut errors);
        assert_eq!(errors["session_triggers"], vec!["Pick an option or type your own."]);
    }

    #[test]
    fn a_seat_range_reads_as_its_upper_bound() {
        assert_eq!(seats("3 – 6"), Ok(Some(6)));
        assert_eq!(seats(""), Ok(None));
        assert_eq!(seats("-1"), Ok(Some(-1)));
        assert_eq!(seats("many"), Err("Enter a whole number."));
    }
}
