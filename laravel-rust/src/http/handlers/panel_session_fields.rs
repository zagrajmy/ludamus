//! The session configuration's session tab (Django's `session_fields` views): the questions
//! each proposal answers, which categories ask them, and their create, edit and delete.

use std::collections::HashMap;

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
use crate::http::panel::{Named, Panel, panel};
use crate::http::shell::set_title;

const NAME_MAX_LENGTH: usize = 255;
const QUESTION_MAX_LENGTH: usize = 500;
const ICON_MAX_LENGTH: usize = 50;
/// Django's `DEFAULT_FIELD_MAX_LENGTH`, what a new field's form starts with.
const DEFAULT_MAX_LENGTH: i64 = 50;

/// Django's `OrganizerFieldForm.FIELD_TYPE_CHOICES`.
#[derive(Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, rename = "SessionFieldType")]
enum FieldType {
    Text,
    Select,
    Checkbox,
}

impl FieldType {
    fn parse(value: &str) -> Option<Self> {
        match value {
            "text" => Some(Self::Text),
            "select" => Some(Self::Select),
            "checkbox" => Some(Self::Checkbox),
            _ => None,
        }
    }

    const fn stored(self) -> &'static str {
        match self {
            Self::Text => "text",
            Self::Select => "select",
            Self::Checkbox => "checkbox",
        }
    }
}

/// How a category asks a field: the value of its `category_<id>` select.
#[derive(Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, rename = "SessionFieldRequirement")]
pub(crate) enum Requirement {
    None,
    Required,
    Optional,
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
    icon: String,
    is_multiple: bool,
    allow_custom: bool,
    is_public: bool,
    options: i64,
    required: i64,
    optional: i64,
}

impl FieldRow {
    /// Django's `FieldUsageSummary.is_used`: a category asks for it.
    const fn used(&self) -> bool {
        self.required > 0 || self.optional > 0
    }
}

async fn event_fields(event_id: i64) -> laravel::Result<Vec<FieldRow>> {
    db::query!(
        "SELECT f.id AS id, f.name AS name, f.slug AS slug, f.field_type AS field_type,
                f.help_text AS help_text, f.question AS question, f.max_length AS max_length,
                f.icon AS icon, f.is_multiple AS is_multiple, f.allow_custom AS allow_custom,
                f.is_public AS is_public,
                (SELECT COUNT(*) FROM session_field_option o WHERE o.field_id = f.id) AS options,
                (SELECT COUNT(*) FROM session_field_requirement r
                   WHERE r.field_id = f.id AND r.is_required) AS required,
                (SELECT COUNT(*) FROM session_field_requirement r
                   WHERE r.field_id = f.id AND NOT r.is_required) AS optional
         FROM session_field f WHERE f.event_id = {event_id} ORDER BY f.\"order\", f.name"
    )
    .select_as()
    .await
}

async fn field_by_slug(event_id: i64, field_slug: &str) -> laravel::Result<Option<FieldRow>> {
    Ok(event_fields(event_id)
        .await?
        .into_iter()
        .find(|field| field.slug == field_slug))
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "SessionFieldSummary")]
struct FieldSummary {
    name: String,
    slug: String,
    field_type: FieldType,
    icon: String,
    options: i64,
    is_multiple: bool,
    allow_custom: bool,
    is_public: bool,
    required: i64,
    optional: i64,
    undeletable: Option<String>,
}

fn stored_type(row: &FieldRow) -> FieldType {
    FieldType::parse(&row.field_type).unwrap_or(FieldType::Text)
}

pub(crate) async fn index(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let used = panel.t("Used by categories");
    let fields: Vec<FieldSummary> = event_fields(panel.event.id)
        .await?
        .into_iter()
        .map(|row| FieldSummary {
            field_type: stored_type(&row),
            undeletable: row.used().then(|| used.clone()),
            name: row.name,
            slug: row.slug,
            icon: row.icon,
            options: row.options,
            is_multiple: row.is_multiple,
            allow_custom: row.allow_custom,
            is_public: row.is_public,
            required: row.required,
            optional: row.optional,
        })
        .collect();
    set_title(&panel.context, &panel.t("Session fields"), false);
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/SessionFields", props! { shell, chrome, fields }).into_response())
}

/// One of the event's categories and how it asks the field on the form.
#[derive(Serialize, TS)]
#[ts(export, rename = "SessionFieldCategory")]
struct CategoryChoice {
    id: i64,
    name: String,
    requirement: Requirement,
}

async fn categories(event_id: i64) -> laravel::Result<Vec<Named>> {
    db::query!("SELECT id, name FROM proposal_category WHERE event_id = {event_id} ORDER BY name, id")
        .select_as()
        .await
}

/// What the create and edit forms start from.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "SessionFieldForm")]
struct FieldForm {
    slug: Option<String>,
    name: String,
    question: String,
    field_type: FieldType,
    options: String,
    is_multiple: bool,
    allow_custom: bool,
    is_public: bool,
    max_length: i64,
    help_text: String,
    icon: String,
}

async fn render_form(panel: &Panel, field: FieldForm, asked: &[(i64, bool)]) -> laravel::Result<Response> {
    let categories: Vec<CategoryChoice> = categories(panel.event.id)
        .await?
        .into_iter()
        .map(|category| CategoryChoice {
            requirement: asked
                .iter()
                .find(|(id, _)| *id == category.id)
                .map_or(Requirement::None, |&(_, required)| {
                    if required {
                        Requirement::Required
                    } else {
                        Requirement::Optional
                    }
                }),
            id: category.id,
            name: category.name,
        })
        .collect();
    let title = if field.slug.is_some() {
        "Edit Session Field"
    } else {
        "New Session Field"
    };
    set_title(&panel.context, &panel.t(title), false);
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/SessionFieldForm", props! { shell, chrome, field, categories }).into_response())
}

pub(crate) async fn create(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let field = FieldForm {
        slug: None,
        name: String::new(),
        question: String::new(),
        field_type: FieldType::Text,
        options: String::new(),
        is_multiple: false,
        allow_custom: false,
        is_public: false,
        max_length: DEFAULT_MAX_LENGTH,
        help_text: String::new(),
        icon: String::new(),
    };
    render_form(&panel, field, &[]).await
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
    icon: Option<String>,
    is_public: Option<String>,
}

/// A form that passed Django's `SessionFieldForm.clean`.
struct Cleaned {
    name: String,
    question: String,
    field_type: FieldType,
    options: Vec<String>,
    is_multiple: bool,
    allow_custom: bool,
    is_public: bool,
    max_length: i64,
    help_text: String,
    icon: String,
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

/// Django's `SessionFieldForm`: the error beside each field, or the cleaned values.
fn clean(panel: &Panel, input: FieldInput, stored: Option<FieldType>) -> Result<Cleaned, InvalidInput> {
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
    // NOTE: an edit renders no type control; the stored type stands in for it.
    let raw_type = stored.map_or_else(|| input.field_type.unwrap_or_default(), |kind| kind.stored().to_owned());
    let field_type = if raw_type.is_empty() {
        FieldType::Text
    } else {
        FieldType::parse(&raw_type).unwrap_or_else(|| {
            let message = panel
                .t("Select a valid choice. %(value)s is not one of the available choices.")
                .replace("%(value)s", &raw_type);
            errors.add("field_type", message);
            FieldType::Text
        })
    };
    let options: Vec<String> = input
        .options
        .unwrap_or_default()
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(str::to_owned)
        .collect();
    let select = field_type == FieldType::Select;
    let allow_custom = checked(input.allow_custom.as_deref());
    if select && !allow_custom && options.is_empty() {
        errors.add("options", panel.t("Add at least one option, or allow custom values."));
    }
    let max_length = limit(panel, &mut errors, "max_length", input.max_length.as_deref());
    let icon = input.icon.unwrap_or_default().trim().to_owned();
    if icon.chars().count() > ICON_MAX_LENGTH {
        let message = panel
            .t("Ensure this value has at most %(limit_value)d characters (it has %(show_value)d).")
            .replace("%(limit_value)d", &ICON_MAX_LENGTH.to_string())
            .replace("%(show_value)d", &icon.chars().count().to_string());
        errors.add("icon", message);
    }
    if !errors.is_empty() {
        return Err(errors);
    }
    Ok(Cleaned {
        name,
        question,
        field_type,
        options,
        is_multiple: select && checked(input.is_multiple.as_deref()),
        allow_custom: select && allow_custom,
        is_public: checked(input.is_public.as_deref()),
        max_length,
        help_text: input.help_text.unwrap_or_default().trim().to_owned(),
        icon,
    })
}

/// Django's `parse_requirement_selection` scoped to the event's categories: `category_<id>`
/// set to `required` or `optional`.
///
/// NOTE: a checkbox asked as required is stored as sent, as Django stores it; the proposal
/// form treats it as optional.
async fn asked_categories(event_id: i64, request: &Request) -> laravel::Result<Vec<(i64, bool)>> {
    // NOTE: empty fields arrive as null, so every value is optional here.
    let form: HashMap<String, Option<String>> = request.parse()?;
    let mut asked = Vec::new();
    for category in categories(event_id).await? {
        match form
            .get(&format!("category_{}", category.id))
            .and_then(Option::as_deref)
        {
            Some("required") => asked.push((category.id, true)),
            Some("optional") => asked.push((category.id, false)),
            _ => {}
        }
    }
    Ok(asked)
}

async fn replace_options(tx: &mut db::AnyTransaction<'_>, field_id: i64, options: &[String]) -> laravel::Result<()> {
    db::query!(tx, "DELETE FROM session_field_option WHERE field_id = {field_id}")
        .delete()
        .await?;
    for (order, label) in (0_i64..).zip(options) {
        db::query!(
            tx,
            "INSERT INTO session_field_option (label, value, \"order\", field_id)
             VALUES ({label}, {label}, {order}, {field_id})"
        )
        .insert()
        .await?;
    }
    Ok(())
}

/// Django's `set_session_field_categories`: the field's rows replaced, each new one last
/// in its category.
async fn replace_requirements(
    tx: &mut db::AnyTransaction<'_>,
    field_id: i64,
    asked: &[(i64, bool)],
) -> laravel::Result<()> {
    db::query!(tx, "DELETE FROM session_field_requirement WHERE field_id = {field_id}")
        .delete()
        .await?;
    for &(category_id, is_required) in asked {
        db::query!(
            tx,
            "INSERT INTO session_field_requirement (is_required, category_id, field_id, \"order\")
             VALUES ({is_required}, {category_id}, {field_id},
                 (SELECT COALESCE(MAX(\"order\"), 0) + 1 FROM session_field_requirement
                  WHERE category_id = {category_id}))"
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
    let asked = asked_categories(event_id, &request).await?;
    let field_slug = unique_slug(event_id, &field.name, "session_field", "field").await?;
    let kind = field.field_type.stored();
    let field_id = db::transaction(async |tx| {
        let field_id = db::query!(
            tx,
            "INSERT INTO session_field (name, slug, field_type, \"order\", event_id, is_multiple,
                 allow_custom, help_text, question, max_length, icon, is_public, show_on_cards)
             VALUES ({field.name}, {field_slug}, {kind}, 0, {event_id}, {field.is_multiple},
                 {field.allow_custom}, {field.help_text}, {field.question}, {field.max_length},
                 {field.icon}, {field.is_public}, 1)
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .ok_or_else(|| laravel::abort(500))?;
        if field.field_type == FieldType::Select {
            replace_options(tx, field_id, &field.options).await?;
        }
        replace_requirements(tx, field_id, &asked).await?;
        Ok(field_id)
    })
    .await?;
    tracing::info!(event_id, field_id, field = %field_slug, categories = asked.len(), user_id = panel.user_id, "session field created");
    inertia::flash("success", panel.t("Session field created successfully."))?;
    Ok(Redirect::to(panel.url("cfp/session-fields/")).into_response())
}

async fn option_labels(field_id: i64) -> laravel::Result<Vec<String>> {
    #[derive(db::FromRow)]
    struct Label {
        label: String,
    }
    let labels: Vec<Label> =
        db::query!("SELECT label FROM session_field_option WHERE field_id = {field_id} ORDER BY \"order\", id")
            .select_as()
            .await?;
    Ok(labels.into_iter().map(|option| option.label).collect())
}

async fn field_requirements(field_id: i64) -> laravel::Result<Vec<(i64, bool)>> {
    #[derive(db::FromRow)]
    struct Asked {
        category_id: i64,
        is_required: bool,
    }
    let rows: Vec<Asked> =
        db::query!("SELECT category_id, is_required FROM session_field_requirement WHERE field_id = {field_id}")
            .select_as()
            .await?;
    Ok(rows.into_iter().map(|row| (row.category_id, row.is_required)).collect())
}

fn not_found(panel: &Panel) -> laravel::Result<Response> {
    inertia::flash("error", panel.t("Session field not found."))?;
    Ok(Redirect::to(panel.url("cfp/session-fields/")).into_response())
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
    let asked = field_requirements(row.id).await?;
    let field = FieldForm {
        field_type: stored_type(&row),
        slug: Some(row.slug),
        name: row.name,
        question: row.question,
        options,
        is_multiple: row.is_multiple,
        allow_custom: row.allow_custom,
        is_public: row.is_public,
        max_length: row.max_length,
        help_text: row.help_text,
        icon: row.icon,
    };
    render_form(&panel, field, &asked).await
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
    let field = clean(&panel, input, Some(stored_type(&row)))?;
    let event_id = panel.event.id;
    let asked = asked_categories(event_id, &request).await?;
    // NOTE: re-derived only on a rename, so a slug minted under an older rule survives.
    let new_slug = if field.name == row.name || slugify(&field.name) == row.slug {
        row.slug.clone()
    } else {
        unique_slug(event_id, &field.name, "session_field", "field").await?
    };
    let field_id = row.id;
    db::transaction(async |tx| {
        db::query!(
            tx,
            "UPDATE session_field SET name = {field.name}, slug = {new_slug},
                 question = {field.question}, max_length = {field.max_length},
                 help_text = {field.help_text}, icon = {field.icon}, is_public = {field.is_public},
                 is_multiple = {field.is_multiple}, allow_custom = {field.allow_custom}
             WHERE id = {field_id} AND event_id = {event_id}"
        )
        .update()
        .await?;
        if field.field_type == FieldType::Select {
            replace_options(tx, field_id, &field.options).await?;
        }
        replace_requirements(tx, field_id, &asked).await?;
        Ok(())
    })
    .await?;
    tracing::info!(
        event_id,
        field_id,
        categories = asked.len(),
        user_id = panel.user_id,
        "session field updated"
    );
    inertia::flash("success", panel.t("Session field updated successfully."))?;
    Ok(Redirect::to(panel.url("cfp/session-fields/")).into_response())
}

pub(crate) async fn destroy(
    Params((slug, field_slug)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let Some(row) = field_by_slug(panel.event.id, &field_slug).await? else {
        return not_found(&panel);
    };
    if row.used() {
        inertia::flash("error", panel.t("Cannot delete field that is used in categories."))?;
        return Ok(Redirect::to(panel.url("cfp/session-fields/")).into_response());
    }
    let (field_id, event_id) = (row.id, panel.event.id);
    db::transaction(async |tx| {
        db::query!(tx, "DELETE FROM session_field_value WHERE field_id = {field_id}")
            .delete()
            .await?;
        db::query!(tx, "DELETE FROM session_field_option WHERE field_id = {field_id}")
            .delete()
            .await?;
        db::query!(
            tx,
            "DELETE FROM session_field WHERE id = {field_id} AND event_id = {event_id}"
        )
        .delete()
        .await?;
        Ok(())
    })
    .await?;
    tracing::info!(event_id, field_id, user_id = panel.user_id, "session field deleted");
    inertia::flash("success", panel.t("Session field deleted successfully."))?;
    Ok(Redirect::to(panel.url("cfp/session-fields/")).into_response())
}
