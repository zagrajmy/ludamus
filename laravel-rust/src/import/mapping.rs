//! Django's pure mapping helpers (`mills/propose/mapping.py` and `ImportRow` in
//! `pacts/propose.py`): a response row's cells read through the recipe into the values a
//! proposal is made of.

use indexmap::IndexMap;

use crate::http::handlers::panel_proposal_form::normalize_duration;
use crate::import::settings::{EntityRef, FieldDefinition, ImportSettings, QuestionTarget, QuestionValue};

/// The log entry's own `title` and `display_name` columns are 255 characters.
const MAX_LOG_CHAR_LENGTH: usize = 255;

const BUILTIN_TARGETS: [&str; 6] = [
    "session.title",
    "session.description",
    "session.duration",
    "session.participants_limit",
    "session.contact_email",
    "facilitator.display_name",
];

/// Django's `RowSkippedError`: why this one row is not imported.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Skip(pub(crate) String);

impl std::fmt::Display for Skip {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

/// Django's `ImportRow`: one response, header to cell, in the sheet's column order.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct ImportRow(pub(crate) IndexMap<String, String>);

/// Django's `DuplicateValueError`: deduped columns that answer differently.
struct Conflict(Vec<String>);

/// Python's `repr` of a string, as the skip reasons quote cells.
pub(crate) fn repr(text: &str) -> String {
    let quote = if text.contains('\'') && !text.contains('"') {
        '"'
    } else {
        '\''
    };
    let mut out = String::from(quote);
    for c in text.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if c == quote => {
                out.push('\\');
                out.push(c);
            }
            c => out.push(c),
        }
    }
    out.push(quote);
    out
}

/// Django's `_row_header_matches`: the same header, ignoring surrounding whitespace, or the
/// sheet's ` (2)`-style copy of it.
fn header_matches(key: &str, header: &str) -> bool {
    let (key, header) = (key.trim(), header.trim());
    if key == header {
        return true;
    }
    let Some(suffix) = key.strip_prefix(header) else {
        return false;
    };
    suffix
        .strip_prefix(" (")
        .and_then(|rest| rest.strip_suffix(')'))
        .is_some_and(|digits| !digits.is_empty() && digits.chars().all(|c| c.is_ascii_digit()))
}

impl ImportRow {
    /// Django's `get_value`: the one non-blank answer the header's columns hold, raw.
    fn value(&self, header: &str) -> Result<String, Conflict> {
        let matches: Vec<&String> = self
            .0
            .iter()
            .filter(|(key, value)| !value.trim().is_empty() && header_matches(key, header))
            .map(|(_, value)| value)
            .collect();
        let mut candidates: Vec<String> = matches.iter().map(|value| value.trim().to_owned()).collect();
        candidates.sort();
        candidates.dedup();
        if candidates.len() > 1 {
            return Err(Conflict(candidates));
        }
        Ok(matches.first().map_or_default(|value| (*value).clone()))
    }

    /// `get_value` where a conflict reads as no answer (Django's `locate_row` compares so).
    pub(crate) fn lenient_value(&self, header: &str) -> Option<String> {
        self.value(header).ok()
    }

    /// Django's `has_column`.
    pub(crate) fn has_column(&self, header: &str) -> bool {
        self.0.keys().any(|key| header_matches(key, header))
    }

    /// Django's `encode_response`: `json.JSONEncoder(ensure_ascii=False)`.
    pub(crate) fn encode(&self) -> String {
        let pairs: Vec<String> = self
            .0
            .iter()
            .map(|(key, value)| format!("{}: {}", python_string(key), python_string(value)))
            .collect();
        format!("{{{}}}", pairs.join(", "))
    }

    /// Django's `decode_response`: anything but a string-to-string object reads as empty.
    pub(crate) fn decode(raw: &str) -> Self {
        Self(serde_json::from_str(raw).unwrap_or_default())
    }
}

/// A string as Python's `json` writes it with `ensure_ascii=False`.
fn python_string(text: &str) -> String {
    let mut out = String::from('"');
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            '\u{8}' => out.push_str("\\b"),
            '\u{c}' => out.push_str("\\f"),
            c if u32::from(c) < 0x20 => {
                out.push_str("\\u00");
                let code = u32::from(c);
                out.extend(
                    [code >> 4, code & 0x0f]
                        .into_iter()
                        .filter_map(|nibble| char::from_digit(nibble, 16)),
                );
            }
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// Django's `cell`: the row's answer for the header, with the target's overrides applied.
pub(crate) fn cell(target: Option<&QuestionTarget>, row: &ImportRow, header: &str) -> Result<String, Skip> {
    if target.is_some_and(|target| !target.to().is_empty()) && !row.has_column(header) {
        return Err(Skip(format!(
            "{}: mapped column is missing from the response data",
            repr(header)
        )));
    }
    let raw = row.value(header).map_err(|Conflict(values)| {
        let quoted: Vec<String> = values.iter().map(|value| repr(value)).collect();
        Skip(format!("{header}: duplicate values for column ({})", quoted.join(", ")))
    })?;
    Ok(match target {
        Some(target) => target.overrides.get(&raw).cloned().unwrap_or(raw),
        None => raw,
    })
}

/// Django's `ResolvedBuiltins`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct Builtins {
    pub(crate) title: String,
    pub(crate) description: String,
    pub(crate) duration: String,
    pub(crate) participants_limit: i64,
    pub(crate) display_name: String,
    pub(crate) contact_email: String,
}

/// Django's `resolve_builtins`: the first non-empty answer wins per built-in target.
pub(crate) fn resolve_builtins(settings: &ImportSettings, row: &ImportRow) -> Result<Builtins, Skip> {
    let mut builtins = Builtins::default();
    for (header, target) in &settings.questions {
        let to = target.to();
        if !BUILTIN_TARGETS.contains(&to) {
            continue;
        }
        let value = cell(Some(target), row, header)?;
        if value.is_empty() {
            continue;
        }
        match to {
            "session.title" if builtins.title.is_empty() => builtins.title = value,
            "session.description" if builtins.description.is_empty() => builtins.description = value,
            "session.duration" if builtins.duration.is_empty() => {
                builtins.duration = duration_iso(target, header, &value)?;
            }
            "session.participants_limit" if builtins.participants_limit == 0 => {
                builtins.participants_limit = parse_int(header, &value)?;
            }
            "session.contact_email" if builtins.contact_email.is_empty() => builtins.contact_email = value,
            "facilitator.display_name" if builtins.display_name.is_empty() => builtins.display_name = value,
            _ => {}
        }
    }
    Ok(builtins)
}

/// Django's `extract_identity`: the title and host the log shows, never a skip.
pub(crate) fn extract_identity(settings: &ImportSettings, row: &ImportRow) -> (String, String) {
    let (mut title, mut display_name) = (String::new(), String::new());
    for (header, target) in &settings.questions {
        let to = target.to();
        if to != "session.title" && to != "facilitator.display_name" {
            continue;
        }
        let Ok(value) = cell(Some(target), row, header) else {
            continue;
        };
        if value.is_empty() {
            continue;
        }
        if to == "session.title" && title.is_empty() {
            title = value;
        } else if to == "facilitator.display_name" && display_name.is_empty() {
            display_name = value;
        }
    }
    let cut = |text: String| text.chars().take(MAX_LOG_CHAR_LENGTH).collect::<String>();
    (cut(title), cut(display_name))
}

/// Django's `_duration_iso`.
fn duration_iso(target: &QuestionTarget, header: &str, answer: &str) -> Result<String, Skip> {
    if answer.trim().is_empty() {
        return Ok(String::new());
    }
    if let Some(QuestionValue::Duration(spec)) = target.values.get(answer) {
        let iso = normalize_duration(&spec.iso);
        if !iso.is_empty() {
            return Ok(iso);
        }
    }
    Err(Skip(format!("{header}: unmapped duration answer '{answer}'")))
}

/// Django's `_parse_int`: Python's `int()` over the stripped answer.
fn parse_int(header: &str, answer: &str) -> Result<i64, Skip> {
    let text = answer.trim();
    if text.is_empty() {
        return Ok(0);
    }
    let digits = text.replace('_', "");
    let Ok(value) = digits.parse::<i64>() else {
        return Err(Skip(format!("{header}: '{answer}' is not an integer")));
    };
    if text.starts_with('_') || text.ends_with('_') || text.contains("__") {
        return Err(Skip(format!("{header}: '{answer}' is not an integer")));
    }
    if value < 0 {
        return Err(Skip(format!("{header}: '{answer}' is negative")));
    }
    Ok(value)
}

/// A field's stored answer: one text, or the chosen options of a multiple select.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Answer {
    Text(String),
    Choices(Vec<String>),
}

impl Answer {
    const fn is_empty(&self) -> bool {
        match self {
            Self::Text(text) => text.is_empty(),
            Self::Choices(choices) => choices.is_empty(),
        }
    }

    /// The JSON the value column holds, as Django's `JSONField` writes it.
    pub(crate) fn json(&self) -> String {
        match self {
            Self::Text(text) => serde_json::Value::from(text.as_str()).to_string(),
            Self::Choices(choices) => serde_json::Value::from(choices.clone()).to_string(),
        }
    }
}

/// Django's `split_imported_answers`: a checkbox cell's answers, an option with a comma in it
/// kept whole.
pub(crate) fn split_imported_answers(raw: &str, known: &[String]) -> Vec<String> {
    let mut values: Vec<String> = Vec::new();
    let mut pending: Vec<String> = Vec::new();
    for part in raw.split(',').map(str::trim) {
        pending.push(part.to_owned());
        let joined = pending.join(", ");
        if known.contains(&joined) {
            values.push(joined);
            pending.clear();
        } else if !known.iter().any(|option| option.starts_with(&format!("{joined},"))) {
            values.extend(
                std::mem::take(&mut pending)
                    .into_iter()
                    .filter(|value| !value.is_empty()),
            );
        }
    }
    values.extend(pending.into_iter().filter(|value| !value.is_empty()));
    let mut seen: Vec<String> = Vec::new();
    for value in values {
        if !seen.contains(&value) {
            seen.push(value);
        }
    }
    seen
}

/// Django's `field_answer`.
fn field_answer(
    settings: &ImportSettings,
    row: &ImportRow,
    header: &str,
    definitions: &IndexMap<String, FieldDefinition>,
) -> Result<Answer, Skip> {
    let target = settings.questions.get(header);
    let raw = cell(target, row, header)?.trim().to_owned();
    let definition = target
        .map(QuestionTarget::to)
        .filter(|to| !to.is_empty())
        .and_then(|to| definitions.get(to.split_once('.').map_or("", |(_, slug)| slug)));
    match definition {
        Some(definition) if definition.multiple => {
            Ok(Answer::Choices(split_imported_answers(&raw, &definition.options)))
        }
        _ => Ok(Answer::Text(raw)),
    }
}

/// Django's `session_field_values` and `build_personal_data_field_values`: the answers to
/// write, by field id, blank cells left out.
pub(crate) fn field_values(
    field_ids: &IndexMap<String, i64>,
    settings: &ImportSettings,
    row: &ImportRow,
    definitions: &IndexMap<String, FieldDefinition>,
) -> Result<Vec<(i64, Answer)>, Skip> {
    let mut values = Vec::new();
    for (header, field_id) in field_ids {
        let answer = field_answer(settings, row, header, definitions)?;
        if !answer.is_empty() {
            values.push((*field_id, answer));
        }
    }
    Ok(values)
}

/// Django's `chosen_entities`.
pub(crate) fn chosen_entities(target: &QuestionTarget, value: &str) -> Vec<EntityRef> {
    let mut refs = Vec::new();
    for part in value.split(',').map(str::trim).filter(|part| !part.is_empty()) {
        match target.values.get(part) {
            Some(QuestionValue::Entity(entity)) => refs.push(entity.clone()),
            _ => {
                if let Some(catchall) = &target.catchall {
                    refs.push(catchall.clone());
                }
            }
        }
    }
    refs
}

/// Django's `locate_row`: the row the key columns name, or the one at the old index.
pub(crate) fn locate_row(
    rows: &[ImportRow],
    response: &ImportRow,
    settings: &ImportSettings,
    fallback_index: usize,
) -> Option<(usize, ImportRow)> {
    if settings.unique_key_columns.is_empty() {
        return rows.get(fallback_index).map(|row| (fallback_index, row.clone()));
    }
    let wanted: Vec<Option<String>> = settings
        .unique_key_columns
        .iter()
        .map(|column| response.lenient_value(column))
        .collect();
    rows.iter().enumerate().find_map(|(index, row)| {
        settings
            .unique_key_columns
            .iter()
            .zip(&wanted)
            .all(|(column, wanted)| wanted.is_some() && row.lenient_value(column) == *wanted)
            .then(|| (index, row.clone()))
    })
}

/// Django's `dedup_ident`: `blake2b(f"e{event_id}:{identity}", digest_size=16).hexdigest()`.
pub(crate) fn dedup_ident(event_id: i64, identity: &str) -> String {
    let digest = crate::import::blake2b::digest16(format!("e{event_id}:{identity}").as_bytes());
    crate::import::blake2b::hex(digest)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(pairs: &[(&str, &str)]) -> ImportRow {
        ImportRow(pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect())
    }

    #[test]
    fn deduped_columns_collapse_and_conflicts_skip() {
        let answers = row(&[("Genre", " "), ("Genre (2)", "RPG"), ("Other", "x")]);
        assert_eq!(cell(None, &answers, "Genre").ok(), Some("RPG".to_owned()));
        let clash = row(&[("Genre", "RPG"), ("Genre (2)", "LARP")]);
        assert_eq!(
            cell(None, &clash, "Genre").err(),
            Some(Skip("Genre: duplicate values for column ('LARP', 'RPG')".to_owned()))
        );
        let target = QuestionTarget {
            to: Some("session.title".to_owned()),
            ..QuestionTarget::default()
        };
        assert_eq!(
            cell(Some(&target), &answers, "Missing").err(),
            Some(Skip(
                "'Missing': mapped column is missing from the response data".to_owned()
            ))
        );
    }

    #[test]
    fn a_response_is_encoded_as_python_encodes_it() {
        let answers = row(&[("Tytuł", "Smok \"Wawelski\""), ("Ile", "4")]);
        assert_eq!(answers.encode(), r#"{"Tytuł": "Smok \"Wawelski\"", "Ile": "4"}"#);
        assert_eq!(ImportRow::decode(&answers.encode()), answers);
    }

    #[test]
    fn checkbox_answers_keep_an_option_with_a_comma() {
        let known = vec!["Yes, gladly".to_owned(), "No".to_owned()];
        assert_eq!(
            split_imported_answers("Yes, gladly, No, Maybe, No", &known),
            vec!["Yes, gladly", "No", "Maybe"]
        );
    }

    #[test]
    fn the_ident_is_djangos_blake2b() {
        // NOTE: python3 -c 'from hashlib import blake2b; print(blake2b(b"e7:a-b", digest_size=16).hexdigest())'
        assert_eq!(dedup_ident(7, "a-b"), "77dbd57caca4b8f21c44f1293bdd8e48");
    }
}
