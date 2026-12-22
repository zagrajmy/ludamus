//! A facilitator's personal-data answers on the panel's create and edit forms (Django's
//! `personal_fields_form`, `personal_descriptors` and `personal_entries`). The organizer
//! records them on someone's behalf, so no field is required here, as in Django.

use std::collections::BTreeMap;

use laravel::db;
use serde::Serialize;
use serde_json::{Map, Value, json};
use ts_rs::TS;

use crate::http::context::Locale;
use crate::propose_form::{self as form, Answers, Errors, Input, OrgField, answered, check_fields, unfold};
use crate::stamp::Stamp;

/// The form names of personal-data answers, as Django's `PERSONAL_PREFIX` makes them.
pub(crate) const PREFIX: &str = "personal";

#[derive(db::FromRow)]
struct FieldRow {
    id: i64,
    slug: String,
    name: String,
    question: String,
    field_type: String,
    is_multiple: bool,
    allow_custom: bool,
    help_text: String,
    max_length: i64,
    is_public: bool,
}

#[derive(db::FromRow)]
struct OptionRow {
    field_id: i64,
    value: String,
    label: String,
}

/// One personal-data field of the event, with the id its answers are stored under.
pub(crate) struct Field {
    id: i64,
    field: OrgField,
}

impl Field {
    /// An organizer field of another kind (a session field) drawn and checked the same way.
    pub(crate) const fn new(id: i64, field: OrgField) -> Self {
        Self { id, field }
    }

    pub(crate) const fn id(&self) -> i64 {
        self.id
    }

    pub(crate) const fn field(&self) -> &OrgField {
        &self.field
    }
}

/// The event's personal-data fields in their order, never required on the panel.
pub(crate) async fn fields(event_id: i64) -> laravel::Result<Vec<Field>> {
    let rows: Vec<FieldRow> = db::query!(
        r#"SELECT id, slug, name, question, field_type, is_multiple, allow_custom, help_text, max_length,
                  is_public
           FROM personal_data_field WHERE event_id = {event_id} ORDER BY "order", id"#
    )
    .select_as()
    .await?;
    let options: Vec<OptionRow> = db::query!(
        r#"SELECT o.field_id AS field_id, o.value AS value, o.label AS label
           FROM personal_data_field_option o JOIN personal_data_field f ON f.id = o.field_id
           WHERE f.event_id = {event_id} ORDER BY o."order", o.label"#
    )
    .select_as()
    .await?;
    Ok(rows
        .into_iter()
        .map(|row| Field {
            id: row.id,
            field: OrgField {
                options: options
                    .iter()
                    .filter(|option| option.field_id == row.id)
                    .map(|option| (option.value.clone(), option.label.clone()))
                    .collect(),
                slug: row.slug,
                name: row.name,
                question: row.question,
                field_type: row.field_type,
                answers: Answers {
                    multiple: row.is_multiple,
                    custom: row.allow_custom,
                },
                help_text: row.help_text,
                max_length: row.max_length,
                icon: String::new(),
                is_public: row.is_public,
                is_required: false,
            },
        })
        .collect())
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "PersonalFieldOption")]
pub(crate) struct FieldOption {
    value: String,
    label: String,
}

/// What the form needs to draw one personal-data field.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct PersonalField {
    // The form name: `personal_<slug>`.
    key: String,
    name: String,
    question: String,
    // `text`, `select` or `checkbox`, as Django stores it.
    field_type: String,
    is_multiple: bool,
    offers_custom: bool,
    help_text: String,
    max_length: i64,
    options: Vec<FieldOption>,
    #[ts(type = "string | string[] | boolean")]
    value: Value,
    custom_value: String,
    errors: Vec<String>,
    custom_errors: Vec<String>,
}

impl PersonalField {
    /// The form's errors for this field, the first message per input: the control's under its
    /// own name, a refused write-in's under `<name>_custom`, beside the input that holds it.
    pub(crate) fn refusals(&self) -> Vec<(String, String)> {
        let control = self.errors.first().map(|message| (self.key.clone(), message.clone()));
        let custom = self
            .custom_errors
            .first()
            .map(|message| (format!("{}_custom", self.key), message.clone()));
        control.into_iter().chain(custom).collect()
    }
}

/// The fields as the form shows them: what was typed on a refusal, else what is stored.
pub(crate) fn descriptors(locale: Locale, fields: &[Field], shown: &Shown<'_>) -> Vec<PersonalField> {
    descriptors_for(PREFIX, locale, fields, shown)
}

/// [`descriptors`] under another form prefix.
pub(crate) fn descriptors_for(prefix: &str, locale: Locale, fields: &[Field], shown: &Shown<'_>) -> Vec<PersonalField> {
    fields
        .iter()
        .map(|Field { field, .. }| {
            let key = format!("{prefix}_{}", field.slug);
            let (value, custom_value) = match shown {
                Shown::Typed(input, _) => typed(field, &key, input),
                Shown::Stored(stored) => unfold(field, stored.get(&field.slug)),
            };
            // NOTE: kept apart, as Django's `field_descriptors` keeps them: a refused write-in
            // needs its message beside the input that holds it.
            let messages = |name: &str| match shown {
                Shown::Typed(_, errors) => errors
                    .get(name)
                    .into_iter()
                    .flatten()
                    .map(|message| translated(locale, message))
                    .collect(),
                Shown::Stored(_) => Vec::new(),
            };
            let errors = messages(&key);
            let custom_errors = messages(&format!("{key}_custom"));
            PersonalField {
                key,
                name: field.name.clone(),
                question: field.question.clone(),
                field_type: field.field_type.clone(),
                is_multiple: field.answers.multiple,
                offers_custom: field.offers_custom(),
                help_text: field.help_text.clone(),
                max_length: field.max_length,
                options: field
                    .options
                    .iter()
                    .map(|(option, label)| FieldOption {
                        value: option.clone(),
                        label: label.clone(),
                    })
                    .collect(),
                value,
                custom_value,
                errors,
                custom_errors,
            }
        })
        .collect()
}

/// Where a form's answers come from.
pub(crate) enum Shown<'a> {
    Typed(&'a Input, &'a Errors),
    Stored(&'a Map<String, Value>),
}

fn typed(field: &OrgField, key: &str, input: &Input) -> (Value, String) {
    let value = match field.field_type.as_str() {
        "select" if field.answers.multiple => json!(form::values(input, key)),
        "checkbox" => json!(!form::text(input, key).is_empty()),
        _ => json!(form::text(input, key)),
    };
    (value, form::text(input, &format!("{key}_custom")))
}

fn translated(locale: Locale, message: &str) -> String {
    if let Some(stray) = message
        .strip_prefix("Select a valid choice. ")
        .and_then(|rest| rest.strip_suffix(" is not one of the available choices."))
    {
        return locale
            .t("Select a valid choice. %(value)s is not one of the available choices.")
            .replace("%(value)s", stray);
    }
    if let Some(rest) = message.strip_prefix("Ensure this value has at most ") {
        let (limit, rest) = rest.split_once(" characters (it has ").unwrap_or((rest, ""));
        return locale
            .t("Ensure this value has at most %(limit_value)d characters (it has %(show_value)d).")
            .replace("%(limit_value)d", limit)
            .replace("%(show_value)d", rest.trim_end_matches(")."));
    }
    locale.t(message)
}

/// The answers the form sent, keyed by field id, or the errors that refuse them.
pub(crate) fn check(fields: &[Field], input: &Input, errors: &mut Errors) -> Vec<(i64, Value)> {
    check_for(PREFIX, fields, input, errors)
}

/// [`check`] under another form prefix.
pub(crate) fn check_for(prefix: &str, fields: &[Field], input: &Input, errors: &mut Errors) -> Vec<(i64, Value)> {
    let org: Vec<OrgField> = fields.iter().map(|field| field.field.clone()).collect();
    let mut answers: BTreeMap<String, Value> = check_fields(prefix, &org, input, errors);
    fields
        .iter()
        .map(|field| {
            let key = format!("{prefix}_{}", field.field.slug);
            (field.id, answers.remove(&key).unwrap_or(Value::Null))
        })
        .collect()
}

#[derive(db::FromRow)]
struct ValueRow {
    slug: String,
    field_id: i64,
    value: String,
}

/// The facilitator's stored answers for the event, keyed by field slug.
pub(crate) async fn stored(event_id: i64, facilitator_id: i64) -> laravel::Result<Map<String, Value>> {
    let rows: Vec<ValueRow> = db::query!(
        "SELECT f.slug AS slug, v.field_id AS field_id, CAST(v.value AS TEXT) AS value
           FROM personal_data_field_value v JOIN personal_data_field f ON f.id = v.field_id
          WHERE v.facilitator_id = {facilitator_id} AND v.event_id = {event_id} AND f.event_id = {event_id}"
    )
    .select_as()
    .await?;
    Ok(rows
        .into_iter()
        .map(|row| (row.slug, serde_json::from_str(&row.value).unwrap_or(Value::Null)))
        .collect())
}

/// Stores every answer as Django's `update_or_create` does, and returns the change-log
/// entries `diff_personal_data` would write: none where both sides mean unset.
pub(crate) async fn save(
    tx: &mut db::AnyTransaction<'_>,
    keys: (i64, i64),
    answers: &[(i64, Value)],
    now: &Stamp,
) -> laravel::Result<Vec<Value>> {
    let (event_id, facilitator_id) = keys;
    let before: Vec<ValueRow> = db::query!(
        tx,
        "SELECT '' AS slug, field_id, CAST(value AS TEXT) AS value FROM personal_data_field_value
          WHERE facilitator_id = {facilitator_id} AND event_id = {event_id}"
    )
    .select_as()
    .await?;
    let mut changes = Vec::new();
    for (field_id, value) in answers {
        let old = before
            .iter()
            .find(|row| row.field_id == *field_id)
            .and_then(|row| serde_json::from_str::<Value>(&row.value).ok());
        let unset = |answer: Option<&Value>| answer.is_none_or(|given| !answered(given));
        if !(unset(old.as_ref()) && unset(Some(value))) && old.as_ref() != Some(value) {
            changes.push(json!({ "field": "", "field_id": field_id, "old": old, "new": value }));
        }
        let stored = value.to_string();
        let field_id = *field_id;
        let stored = crate::dialect::JsonText(&stored);
        let updated = db::query!(
            tx,
            "UPDATE personal_data_field_value SET value = {stored}, modification_time = {now}
              WHERE facilitator_id = {facilitator_id} AND event_id = {event_id} AND field_id = {field_id}"
        )
        .update()
        .await?;
        if updated == 0 {
            db::query!(
                tx,
                "INSERT INTO personal_data_field_value (value, creation_time, modification_time, event_id, field_id,
                     facilitator_id)
                 VALUES ({stored}, {now}, {now}, {event_id}, {field_id}, {facilitator_id})"
            )
            .insert()
            .await?;
        }
    }
    Ok(changes)
}
