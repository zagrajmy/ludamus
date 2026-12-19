//! A session's answers to the event's own questions, as Django's
//! `_session_field_values.html` shows them: in the session dialog and on the review page.

use laravel::db;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Locale;

#[derive(db::FromRow)]
struct Row {
    name: String,
    icon: String,
    field_type: String,
    allow_custom: bool,
    value: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct FieldAnswer {
    name: String,
    icon: String,
    // Django's pick-list without write-ins: one chip per entry. Anything else is prose,
    // and `values` holds the one text.
    chips: bool,
    values: Vec<String>,
}

/// Python's `str()` of one stored entry.
fn entry(value: &serde_json::Value) -> String {
    match value {
        serde_json::Value::String(text) => text.clone(),
        serde_json::Value::Bool(true) => "True".to_owned(),
        serde_json::Value::Bool(false) => "False".to_owned(),
        serde_json::Value::Null => "None".to_owned(),
        serde_json::Value::Number(_) | serde_json::Value::Array(_) | serde_json::Value::Object(_) => value.to_string(),
    }
}

/// Django's `format_field_value`: a list joined with ", ", a flag as Yes or No.
fn formatted(locale: Locale, value: &serde_json::Value) -> String {
    match value {
        serde_json::Value::Array(items) => items.iter().map(entry).collect::<Vec<_>>().join(", "),
        serde_json::Value::Bool(true) => locale.t("Yes"),
        serde_json::Value::Bool(false) => locale.t("No"),
        serde_json::Value::Null
        | serde_json::Value::Number(_)
        | serde_json::Value::String(_)
        | serde_json::Value::Object(_) => entry(value),
    }
}

fn answer(locale: Locale, row: Row) -> FieldAnswer {
    let value: serde_json::Value = serde_json::from_str(&row.value).unwrap_or(serde_json::Value::Null);
    let chips = row.field_type == "select" && !row.allow_custom;
    let values = match &value {
        serde_json::Value::Array(items) if chips => items.iter().map(entry).collect(),
        serde_json::Value::Array(_)
        | serde_json::Value::Null
        | serde_json::Value::Bool(_)
        | serde_json::Value::Number(_)
        | serde_json::Value::String(_)
        | serde_json::Value::Object(_) => vec![formatted(locale, &value)],
    };
    FieldAnswer {
        name: row.name,
        icon: row.icon,
        chips,
        values,
    }
}

/// Django's `read_field_values`, in the fields' order. `public_only` is the public
/// programme's view; the organizer's review page reads every answer.
pub(crate) async fn read(locale: Locale, session_id: i64, public_only: bool) -> laravel::Result<Vec<FieldAnswer>> {
    let rows: Vec<Row> = db::query!(
        "SELECT f.name AS name, f.icon AS icon, f.field_type AS field_type,
                f.allow_custom AS allow_custom, CAST(v.value AS TEXT) AS value
           FROM session_field_value v
           JOIN session_field f ON f.id = v.field_id
          WHERE v.session_id = {session_id} AND (NOT {public_only} OR f.is_public = TRUE)
          ORDER BY f.\"order\", f.name, v.id
          LIMIT 500"
    )
    .select_as()
    .await?;
    Ok(rows.into_iter().map(|row| answer(locale, row)).collect())
}
