//! The session configuration's host tab (Django's `personal_data_fields` views): the
//! questions every proposer at the event answers once, with their create, edit and delete.

use crate::write;
use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::validation::InvalidInput;
use serde::Serialize;
use ts_rs::TS;

use crate::http::handlers::panel_cfp::limit;
use crate::http::handlers::panel_facilitators::slugify;
use crate::http::handlers::propose::unique_slug;
use crate::http::panel::{Panel, panel};

const NAME_MAX_LENGTH: usize = 255;
const QUESTION_MAX_LENGTH: usize = 500;
/// Django's `DEFAULT_FIELD_MAX_LENGTH`, what a new field's form starts with.
const DEFAULT_MAX_LENGTH: i64 = 50;
const FIELD_TYPES: [&str; 4] = ["text", "select", "checkbox", "discord"];
const TEXT_KINDS: [&str; 2] = ["text", "discord"];

/// A field's four switches, stored as their own columns and read here as one set.
#[derive(Clone, Copy, Default, TS)]
#[ts(
    export,
    rename = "PersonalDataFlags",
    type = "Array<\"multiple\" | \"custom\" | \"public\" | \"required\">"
)]
struct Flags(i64);

const MULTIPLE: i64 = 1;
const CUSTOM: i64 = 2;
const PUBLIC: i64 = 4;
const REQUIRED: i64 = 8;
const FLAG_NAMES: [(i64, &str); 4] = [
    (MULTIPLE, "multiple"),
    (CUSTOM, "custom"),
    (PUBLIC, "public"),
    (REQUIRED, "required"),
];

impl Flags {
    const fn has(self, flag: i64) -> bool {
        self.0 & flag != 0
    }

    const fn with(self, flag: i64, on: bool) -> Self {
        if on { Self(self.0 | flag) } else { Self(self.0 & !flag) }
    }
}

impl Serialize for Flags {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_seq(
            FLAG_NAMES
                .iter()
                .filter(|(flag, _)| self.has(*flag))
                .map(|(_, name)| *name),
        )
    }
}

#[derive(db::FromRow)]
struct FieldRow {
    id: i64,
    name: String,
    slug: String,
    field_type: String,
    help_text: String,
    question: String,
    max_length: i64,
    flags: i64,
    order: i64,
    answers: i64,
    options: i64,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "PersonalDataFieldSummary")]
struct FieldSummary {
    name: String,
    slug: String,
    #[ts(type = "\"text\" | \"select\" | \"checkbox\" | \"discord\"")]
    field_type: String,
    options: i64,
    flags: Flags,
    answers: i64,
    undeletable: Option<String>,
}

async fn event_fields(event_id: i64) -> laravel::Result<Vec<FieldRow>> {
    db::query!(
        "SELECT f.id AS id, f.name AS name, f.slug AS slug, f.field_type AS field_type,
                f.help_text AS help_text, f.question AS question, f.max_length AS max_length,
                (CASE WHEN f.is_multiple THEN 1 ELSE 0 END + CASE WHEN f.allow_custom THEN 2 ELSE 0 END
                 + CASE WHEN f.is_public THEN 4 ELSE 0 END + CASE WHEN f.is_required THEN 8 ELSE 0 END) AS flags,
                f.\"order\" AS \"order\",
                (SELECT COUNT(*) FROM personal_data_field_value v WHERE v.field_id = f.id) AS answers,
                (SELECT COUNT(*) FROM personal_data_field_option o WHERE o.field_id = f.id) AS options
         FROM personal_data_field f WHERE f.event_id = {event_id} ORDER BY f.\"order\", f.name"
    )
    .select_as()
    .await
}

/// Django's `_switch_type` rule: a field changes type only between the text kinds.
pub(crate) fn may_switch(from: &str, to: &str) -> bool {
    from == to || (TEXT_KINDS.contains(&from) && TEXT_KINDS.contains(&to))
}

/// What `set_field_type` did to the event's field named by `field_slug`.
pub(crate) enum Switch {
    NotFound,
    Refused,
    Done(i64),
}

/// Django's `PersonalDataFieldService.set_field_type`: the event's field by slug, switched
/// between text and Discord username; answers already given stay.
pub(crate) async fn set_field_type(event_id: i64, field_slug: &str, field_type: &str) -> laravel::Result<Switch> {
    let Some(row) = field_by_slug(event_id, field_slug).await? else {
        return Ok(Switch::NotFound);
    };
    if row.field_type == field_type {
        return Ok(Switch::Done(row.id));
    }
    if !may_switch(&row.field_type, field_type) {
        return Ok(Switch::Refused);
    }
    let field_id = row.id;
    db::query!(
        "UPDATE personal_data_field SET field_type = {field_type} WHERE id = {field_id} AND event_id = {event_id}"
    )
    .update()
    .await?;
    tracing::info!(
        field_slug,
        field_id,
        from = row.field_type,
        to = field_type,
        "personal data field switched type"
    );
    Ok(Switch::Done(field_id))
}

async fn field_by_slug(event_id: i64, field_slug: &str) -> laravel::Result<Option<FieldRow>> {
    Ok(event_fields(event_id)
        .await?
        .into_iter()
        .find(|field| field.slug == field_slug))
}

pub(crate) async fn index(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let answered = panel.t("Already answered");
    let fields: Vec<FieldSummary> = event_fields(panel.event.id)
        .await?
        .into_iter()
        .map(|row| FieldSummary {
            undeletable: (row.answers > 0).then(|| answered.clone()),
            name: row.name,
            slug: row.slug,
            field_type: row.field_type,
            options: row.options,
            flags: Flags(row.flags),
            answers: row.answers,
        })
        .collect();
    panel.set_title("Personal data fields");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/PersonalDataFields", props! { shell, chrome, fields }).into_response())
}

/// What the create and edit forms start from.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "PersonalDataFieldForm")]
struct FieldForm {
    slug: Option<String>,
    name: String,
    question: String,
    field_type: String,
    options: String,
    flags: Flags,
    max_length: i64,
    help_text: String,
    order: i64,
}

pub(crate) async fn create(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let field = FieldForm {
        slug: None,
        name: String::new(),
        question: String::new(),
        field_type: "text".to_owned(),
        options: String::new(),
        flags: Flags::default(),
        max_length: DEFAULT_MAX_LENGTH,
        help_text: String::new(),
        order: 0,
    };
    panel.set_title("New Personal Data Field");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/PersonalDataFieldForm", props! { shell, chrome, field }).into_response())
}

#[laravel::input]
pub(crate) struct FieldInput {
    name: Option<String>,
    question: Option<String>,
    field_type: Option<String>,
    options: Option<String>,
    is_multiple: Option<String>,
    allow_custom: Option<String>,
    max_length: Option<String>,
    help_text: Option<String>,
    is_public: Option<String>,
    is_required: Option<String>,
    order: Option<String>,
}

/// A form that passed Django's `PersonalDataFieldForm.clean`.
struct Cleaned {
    name: String,
    question: String,
    field_type: String,
    options: Vec<String>,
    flags: Flags,
    max_length: i64,
    help_text: String,
    order: i64,
}

fn checked(value: Option<&str>) -> bool {
    matches!(value, Some("on" | "1" | "true"))
}

fn required_text(
    errors: &mut InvalidInput,
    field: &str,
    value: Option<&str>,
    (missing, too_long): (String, String),
    max: usize,
) -> String {
    let text = value.unwrap_or_default().trim().to_owned();
    if text.is_empty() {
        errors.add(field, missing);
    } else if text.chars().count() > max {
        errors.add(field, too_long);
    }
    text
}

/// Django's `PersonalDataFieldForm`: the error beside each field, or the cleaned values.
fn clean(panel: &Panel, input: FieldInput, stored_type: Option<&str>) -> Result<Cleaned, InvalidInput> {
    let mut errors = InvalidInput::new();
    let name = required_text(
        &mut errors,
        "name",
        input.name.as_deref(),
        (
            panel.t("Field name is required."),
            panel.t("Field name is too long (max 255 characters)."),
        ),
        NAME_MAX_LENGTH,
    );
    let question = required_text(
        &mut errors,
        "question",
        input.question.as_deref(),
        (
            panel.t("Question text is required."),
            panel.t("Question text is too long (max 500 characters)."),
        ),
        QUESTION_MAX_LENGTH,
    );
    let raw_type = input
        .field_type
        .filter(|value| !value.is_empty())
        .or_else(|| stored_type.map(str::to_owned))
        .unwrap_or_else(|| "text".to_owned());
    if !FIELD_TYPES.contains(&raw_type.as_str()) {
        let message = panel
            .t("Select a valid choice. %(value)s is not one of the available choices.")
            .replace("%(value)s", &raw_type);
        errors.add("field_type", message);
    }
    let options: Vec<String> = input
        .options
        .unwrap_or_default()
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(str::to_owned)
        .collect();
    let allow_custom = checked(input.allow_custom.as_deref());
    if raw_type == "select" && !allow_custom && options.is_empty() {
        errors.add("options", panel.t("Add at least one option, or allow custom values."));
    }
    let max_length = limit(panel, &mut errors, "max_length", input.max_length.as_deref());
    let order = limit(panel, &mut errors, "order", input.order.as_deref());
    let is_required = checked(input.is_required.as_deref());
    if raw_type == "checkbox" && is_required {
        errors.add("is_required", panel.t("A checkbox cannot be required."));
    }
    if !errors.is_empty() {
        return Err(errors);
    }
    let select = raw_type == "select";
    Ok(Cleaned {
        name,
        question,
        flags: Flags::default()
            .with(MULTIPLE, select && checked(input.is_multiple.as_deref()))
            .with(CUSTOM, select && allow_custom)
            .with(PUBLIC, checked(input.is_public.as_deref()))
            .with(REQUIRED, is_required),
        field_type: raw_type,
        options,
        max_length,
        help_text: input.help_text.unwrap_or_default().trim().to_owned(),
        order,
    })
}

async fn replace_options(tx: &mut db::AnyTransaction<'_>, field_id: i64, options: &[String]) -> laravel::Result<()> {
    db::query!(tx, "DELETE FROM personal_data_field_option WHERE field_id = {field_id}")
        .delete()
        .await?;
    for (order, label) in (0_i64..).zip(options) {
        db::query!(
            tx,
            "INSERT INTO personal_data_field_option (label, value, \"order\", field_id)
             VALUES ({label}, {label}, {order}, {field_id})"
        )
        .insert()
        .await?;
    }
    Ok(())
}

pub(crate) async fn store(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let input: FieldInput = request.parse()?;
    let field = clean(&panel, input, None)?;
    let event_id = panel.event.id;
    let field_slug = unique_slug(event_id, &field.name, "personal_data_field", "field").await?;
    let flags = field.flags.0;
    let field_id = write::transaction(async |tx| {
        let field_id = db::query!(
            tx,
            "INSERT INTO personal_data_field (name, slug, \"order\", event_id, field_type, is_multiple,
                 allow_custom, help_text, question, max_length, is_public, is_required)
             VALUES ({field.name}, {field_slug}, {field.order}, {event_id}, {field.field_type},
                 ({flags} & 1) != 0, ({flags} & 2) != 0, {field.help_text}, {field.question},
                 {field.max_length}, ({flags} & 4) != 0, ({flags} & 8) != 0)
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .ok_or_else(|| laravel::abort(500))?;
        if field.field_type == "select" {
            replace_options(tx, field_id, &field.options).await?;
        }
        Ok(field_id)
    })
    .await?;
    tracing::info!(event_id, field_id, field = %field_slug, user_id = panel.user_id, "personal data field created");
    inertia::flash("success", panel.t("Personal data field created successfully."))?;
    Ok(Redirect::to(panel.url("cfp/personal-data/")).into_response())
}

async fn option_labels(field_id: i64) -> laravel::Result<Vec<String>> {
    #[derive(db::FromRow)]
    struct Label {
        label: String,
    }
    let labels: Vec<Label> =
        db::query!("SELECT label FROM personal_data_field_option WHERE field_id = {field_id} ORDER BY \"order\", id")
            .select_as()
            .await?;
    Ok(labels.into_iter().map(|option| option.label).collect())
}

fn not_found(panel: &Panel) -> laravel::Result<Response> {
    inertia::flash("error", panel.t("Personal data field not found."))?;
    Ok(Redirect::to(panel.url("cfp/personal-data/")).into_response())
}

pub(crate) async fn edit(
    Params((slug, field_slug)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let Some(row) = field_by_slug(panel.event.id, &field_slug).await? else {
        return not_found(&panel);
    };
    let options = option_labels(row.id).await?.join("\n");
    let field = FieldForm {
        slug: Some(row.slug),
        name: row.name,
        question: row.question,
        field_type: row.field_type,
        options,
        flags: Flags(row.flags),
        max_length: row.max_length,
        help_text: row.help_text,
        order: row.order,
    };
    panel.set_title("Edit Personal Data Field");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/PersonalDataFieldForm", props! { shell, chrome, field }).into_response())
}

pub(crate) async fn update(
    Params((slug, field_slug)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let Some(row) = field_by_slug(panel.event.id, &field_slug).await? else {
        return not_found(&panel);
    };
    let input: FieldInput = request.parse()?;
    let field = clean(&panel, input, Some(&row.field_type))?;
    if !may_switch(&row.field_type, &field.field_type) {
        let mut errors = InvalidInput::new();
        errors.add(
            "field_type",
            panel.t("Only text and Discord username fields can switch type."),
        );
        return Err(errors.into());
    }
    let event_id = panel.event.id;
    // NOTE: re-derived only on a rename, so a slug minted under an older rule survives.
    let new_slug = if field.name == row.name || slugify(&field.name) == row.slug {
        row.slug.clone()
    } else {
        unique_slug(event_id, &field.name, "personal_data_field", "field").await?
    };
    let select = row.field_type == "select";
    let field_id = row.id;
    let flags = field.flags.0;
    write::transaction(async |tx| {
        db::query!(
            tx,
            "UPDATE personal_data_field SET name = {field.name}, slug = {new_slug},
                 question = {field.question}, max_length = {field.max_length},
                 help_text = {field.help_text}, is_public = ({flags} & 4) != 0,
                 is_required = ({flags} & 8) != 0, \"order\" = {field.order},
                 field_type = {field.field_type},
                 is_multiple = ({flags} & 1) != 0, allow_custom = ({flags} & 2) != 0
             WHERE id = {field_id} AND event_id = {event_id}"
        )
        .update()
        .await?;
        if select {
            replace_options(tx, field_id, &field.options).await?;
        }
        Ok(())
    })
    .await?;
    if field.field_type != row.field_type {
        tracing::info!(field_id, from = %row.field_type, to = %field.field_type, "personal data field switched type");
    }
    tracing::info!(
        event_id,
        field_id,
        user_id = panel.user_id,
        "personal data field updated"
    );
    inertia::flash("success", panel.t("Personal data field updated successfully."))?;
    Ok(Redirect::to(panel.url("cfp/personal-data/")).into_response())
}

pub(crate) async fn destroy(
    Params((slug, field_slug)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let Some(row) = field_by_slug(panel.event.id, &field_slug).await? else {
        return not_found(&panel);
    };
    if row.answers > 0 {
        inertia::flash(
            "error",
            panel.t("Cannot delete a field that people have already answered."),
        )?;
        return Ok(Redirect::to(panel.url("cfp/personal-data/")).into_response());
    }
    let (field_id, event_id) = (row.id, panel.event.id);
    write::transaction(async |tx| {
        db::query!(tx, "DELETE FROM personal_data_field_option WHERE field_id = {field_id}")
            .delete()
            .await?;
        db::query!(
            tx,
            "DELETE FROM personal_data_field WHERE id = {field_id} AND event_id = {event_id}"
        )
        .delete()
        .await?;
        Ok(())
    })
    .await?;
    tracing::info!(
        event_id,
        field_id,
        user_id = panel.user_id,
        "personal data field deleted"
    );
    inertia::flash("success", panel.t("Personal data field deleted successfully."))?;
    Ok(Redirect::to(panel.url("cfp/personal-data/")).into_response())
}
