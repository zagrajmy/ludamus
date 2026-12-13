//! The session-field answers on the panel's proposal form (Django's `field_descriptors`
//! with the `session` prefix, `_orphan_values` and `collect_session_field_values`): each
//! category asks its own questions, and an answer to a question the category no longer
//! asks is shown read-only with a box to remove it.

use std::collections::HashSet;

use laravel::db;
use serde::Serialize;
use serde_json::{Map, Value, json};
use ts_rs::TS;

use crate::http::context::{Locale, stored as stored_time};
use crate::http::handlers::panel_facilitator_fields::{Field, PersonalField, Shown, check_for, descriptors_for};
use crate::http::panel::Named;
use crate::propose_form::{Answers, Errors, Input, OrgField, answered, display};

/// The form names of session answers, as Django's `SESSION_PREFIX` makes them.
const PREFIX: &str = "session";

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
    icon: String,
    is_public: bool,
}

#[derive(db::FromRow)]
struct RequirementRow {
    category_id: i64,
    field_id: i64,
    is_required: bool,
}

#[derive(db::FromRow)]
struct OptionRow {
    field_id: i64,
    value: String,
    label: String,
}

#[derive(db::FromRow)]
struct ValueRow {
    field_id: i64,
    value: String,
}

/// An answer to a question its category no longer asks.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ProposalOrphanAnswer")]
pub(crate) struct Orphan {
    field_id: i64,
    name: String,
    value: String,
}

/// One category's questions as the form draws them, and the answers outside them.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ProposalCategoryAnswers")]
pub(crate) struct CategoryAnswers {
    category_id: i64,
    fields: Vec<PersonalField>,
    orphans: Vec<Orphan>,
}

/// Every session field of the event, as `(category, field)` for each requirement, and the
/// event's fields by id for naming an orphan.
struct Catalogue {
    asked: Vec<(i64, Field)>,
    all: Vec<(i64, OrgField)>,
}

fn org_field(row: &FieldRow, options: &[OptionRow], is_required: bool) -> OrgField {
    OrgField {
        options: options
            .iter()
            .filter(|option| option.field_id == row.id)
            .map(|option| (option.value.clone(), option.label.clone()))
            .collect(),
        slug: row.slug.clone(),
        name: row.name.clone(),
        question: row.question.clone(),
        field_type: row.field_type.clone(),
        answers: Answers {
            multiple: row.is_multiple,
            custom: row.allow_custom,
        },
        help_text: row.help_text.clone(),
        max_length: row.max_length,
        icon: row.icon.clone(),
        is_public: row.is_public,
        is_required,
    }
}

async fn catalogue(event_id: i64) -> laravel::Result<Catalogue> {
    let rows: Vec<FieldRow> = db::query!(
        r#"SELECT id, slug, name, question, field_type, is_multiple, allow_custom, help_text, max_length, icon,
                  is_public
             FROM session_field WHERE event_id = {event_id} ORDER BY "order", name, id"#
    )
    .select_as()
    .await?;
    let requirements: Vec<RequirementRow> = db::query!(
        r#"SELECT r.category_id AS category_id, r.field_id AS field_id, r.is_required AS is_required
             FROM session_field_requirement r JOIN session_field f ON f.id = r.field_id
            WHERE f.event_id = {event_id} ORDER BY r."order", r.id"#
    )
    .select_as()
    .await?;
    let options: Vec<OptionRow> = db::query!(
        r#"SELECT o.field_id AS field_id, o.value AS value, o.label AS label
             FROM session_field_option o JOIN session_field f ON f.id = o.field_id
            WHERE f.event_id = {event_id} ORDER BY o."order", o.label"#
    )
    .select_as()
    .await?;
    let all: Vec<(i64, OrgField)> = rows
        .iter()
        .map(|row| (row.id, org_field(row, &options, false)))
        .collect();
    let asked = requirements
        .iter()
        .filter_map(|requirement| {
            let row = rows.iter().find(|row| row.id == requirement.field_id)?;
            Some((
                requirement.category_id,
                Field::new(row.id, org_field(row, &options, requirement.is_required)),
            ))
        })
        .collect();
    Ok(Catalogue { asked, all })
}

/// The questions one category asks, in its order.
pub(crate) async fn asked_by(event_id: i64, category_id: Option<i64>) -> laravel::Result<Vec<Field>> {
    let category_id = category_id.unwrap_or_default();
    Ok(catalogue(event_id)
        .await?
        .asked
        .into_iter()
        .filter(|(category, _)| *category == category_id)
        .map(|(_, field)| field)
        .collect())
}

/// Every session field of the event, none required: Django's presenter edit asks them all,
/// since it edits a session rather than answering a category's call.
pub(crate) async fn every(event_id: i64) -> laravel::Result<Vec<Field>> {
    Ok(catalogue(event_id)
        .await?
        .all
        .into_iter()
        .map(|(id, field)| Field::new(id, field))
        .collect())
}

/// [`every`] field as the presenter's form draws it, with the session's answers.
pub(crate) async fn presenter_shown(
    locale: Locale,
    event_id: i64,
    session_id: i64,
) -> laravel::Result<Vec<PersonalField>> {
    let fields = every(event_id).await?;
    let answers = stored(session_id).await?;
    let by_slug: Map<String, Value> = fields
        .iter()
        .filter_map(|field| {
            answers
                .iter()
                .find(|(id, _)| *id == field.id())
                .map(|(_, value)| (field.field().slug.clone(), value.clone()))
        })
        .collect();
    Ok(descriptors_for(PREFIX, locale, &fields, &Shown::Stored(&by_slug)))
}

/// The session's stored answers, by field id.
async fn stored(session_id: i64) -> laravel::Result<Vec<(i64, Value)>> {
    let rows: Vec<ValueRow> = db::query!(
        "SELECT field_id, CAST(value AS TEXT) AS value FROM session_field_value WHERE session_id = {session_id}"
    )
    .select_as()
    .await?;
    Ok(rows
        .into_iter()
        .map(|row| (row.field_id, serde_json::from_str(&row.value).unwrap_or(Value::Null)))
        .collect())
}

/// Each category's questions with the session's answers (none for a new proposal), and the
/// answers that category would leave outside.
pub(crate) async fn shown(
    locale: Locale,
    event_id: i64,
    session_id: Option<i64>,
) -> laravel::Result<Vec<CategoryAnswers>> {
    let catalogue = catalogue(event_id).await?;
    let answers = match session_id {
        Some(session_id) => stored(session_id).await?,
        None => Vec::new(),
    };
    let categories: Vec<Named> = db::query!("SELECT id, name FROM proposal_category WHERE event_id = {event_id}")
        .select_as()
        .await?;
    Ok(categories
        .into_iter()
        .map(|Named { id: category_id, .. }| {
            let fields: Vec<&Field> = catalogue
                .asked
                .iter()
                .filter(|(category, _)| *category == category_id)
                .map(|(_, field)| field)
                .collect();
            let asked: HashSet<i64> = fields.iter().map(|field| field.id()).collect();
            let by_slug: Map<String, Value> = fields
                .iter()
                .filter_map(|field| {
                    answers
                        .iter()
                        .find(|(id, _)| *id == field.id())
                        .map(|(_, value)| (field.field().slug.clone(), value.clone()))
                })
                .collect();
            let owned: Vec<Field> = fields
                .iter()
                .map(|field| Field::new(field.id(), field.field().clone()))
                .collect();
            CategoryAnswers {
                category_id,
                fields: descriptors_for(PREFIX, locale, &owned, &Shown::Stored(&by_slug)),
                orphans: answers
                    .iter()
                    .filter(|(id, _)| !asked.contains(id))
                    .filter_map(|(id, value)| {
                        let (_, field) = catalogue.all.iter().find(|(known, _)| known == id)?;
                        let name = if field.question.is_empty() {
                            field.name.clone()
                        } else {
                            field.question.clone()
                        };
                        Some(Orphan {
                            field_id: *id,
                            name,
                            value: display(field, value),
                        })
                    })
                    .collect(),
            }
        })
        .collect())
}

/// The category's answers the form sent, keyed by field id, or the errors that refuse them.
pub(crate) fn check(fields: &[Field], input: &Input, errors: &mut Errors) -> Vec<(i64, Value)> {
    check_for(PREFIX, fields, input, errors)
}

/// The refusals as the form shows them, translated: the first message per field.
pub(crate) fn refusals(locale: Locale, fields: &[Field], input: &Input, refused: &Errors) -> Vec<(String, String)> {
    descriptors_for(PREFIX, locale, fields, &Shown::Typed(input, refused))
        .iter()
        .filter_map(|field| {
            field
                .first_error()
                .map(|message| (field.key().to_owned(), message.to_owned()))
        })
        .collect()
}

/// Django's `is_empty_answer`: `false` is an answer, a blank text or empty pick is not.
fn is_empty(value: &Value) -> bool {
    match value {
        Value::String(text) => text.trim().is_empty(),
        Value::Array(items) => items.is_empty(),
        Value::Null => true,
        Value::Bool(_) | Value::Number(_) | Value::Object(_) => false,
    }
}

/// Stores the category's answers and drops the removed ones, returning the change-log
/// entries: a blank over a field never answered creates no row.
pub(crate) async fn save(
    tx: &mut db::AnyTransaction<'_>,
    session_id: i64,
    answers: &[(i64, Value)],
    removed: &[i64],
) -> laravel::Result<Vec<Value>> {
    let before: Vec<ValueRow> = db::query!(
        tx,
        "SELECT field_id, CAST(value AS TEXT) AS value FROM session_field_value WHERE session_id = {session_id}"
    )
    .select_as()
    .await?;
    let old = |field_id: i64| {
        before
            .iter()
            .find(|row| row.field_id == field_id)
            .map(|row| serde_json::from_str::<Value>(&row.value).unwrap_or(Value::Null))
    };
    let now = stored_time(laravel::now().timestamp());
    let mut changes = Vec::new();
    for (field_id, value) in answers {
        let field_id = *field_id;
        let previous = old(field_id);
        if previous.is_none() && is_empty(value) {
            continue;
        }
        let unset = |answer: Option<&Value>| answer.is_none_or(|given| !answered(given));
        if !(unset(previous.as_ref()) && unset(Some(value))) && previous.as_ref() != Some(value) {
            changes.push(json!({ "field": "", "field_id": field_id, "old": previous, "new": value }));
        }
        let text = value.to_string();
        if previous.is_some() {
            let text = crate::dialect::JsonText(&text);
            db::query!(
                tx,
                "UPDATE session_field_value SET value = {text}, modification_time = {now}
                  WHERE session_id = {session_id} AND field_id = {field_id}"
            )
            .update()
            .await?;
        } else {
            db::query!(
                tx,
                "INSERT INTO session_field_value (creation_time, modification_time, field_id, session_id, value)
                 VALUES ({now}, {now}, {field_id}, {session_id}, {text})"
            )
            .insert()
            .await?;
        }
    }
    for field_id in removed {
        let field_id = *field_id;
        let Some(previous) = old(field_id) else {
            continue;
        };
        db::query!(
            tx,
            "DELETE FROM session_field_value WHERE session_id = {session_id} AND field_id = {field_id}"
        )
        .delete()
        .await?;
        changes.push(json!({ "field": "", "field_id": field_id, "old": previous, "new": null }));
    }
    Ok(changes)
}
