//! Django's `ProposeSessionPageView`: the first step of the proposal wizard, with its
//! stepper. Like Django it makes sure the event has a proposal-settings row on this GET.
//! The later steps (their POSTs and the wizard state in the session) are not ported.

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;

use crate::http::context::Context;
use crate::http::shell::{set_title, shell};

#[derive(db::FromRow)]
struct EventRow {
    id: i64,
    name: String,
    slug: String,
    is_open: bool,
    is_window_open: bool,
}

#[derive(Serialize, db::FromRow)]
#[serde(rename_all = "camelCase")]
struct Settings {
    description: String,
    allow_anonymous_proposals: bool,
}

#[derive(Serialize, db::FromRow)]
#[serde(rename_all = "camelCase")]
struct Category {
    id: i64,
    name: String,
    description: String,
}

#[derive(db::FromRow)]
struct FieldRow {
    id: i64,
    name: String,
    slug: String,
    field_type: String,
    help_text: String,
    question: String,
    is_required: bool,
    is_public: bool,
}

#[derive(Serialize, db::FromRow)]
#[serde(rename_all = "camelCase")]
struct FieldOption {
    field_id: i64,
    label: String,
    value: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Field {
    name: String,
    label: String,
    kind: String,
    help_text: String,
    is_required: bool,
    is_public: bool,
    options: Vec<FieldOption>,
}

/// Django's `get_or_create_proposal_settings`, in one transaction so two first visits
/// cannot both insert.
async fn settings(event_id: i64) -> laravel::Result<Settings> {
    db::transaction(async |tx| {
        let found: Option<Settings> = db::query!(
            tx,
            "SELECT description, allow_anonymous_proposals FROM event_proposal_settings WHERE event_id = {event_id}"
        )
        .select_one_as()
        .await?;
        if let Some(found) = found {
            return Ok(found);
        }
        db::query!(
            tx,
            "INSERT INTO event_proposal_settings (description, event_id, allow_anonymous_proposals)
             VALUES ('', {event_id}, 0)"
        )
        .insert()
        .await?;
        tracing::info!(event_id, "proposal settings created");
        Ok(Settings { description: String::new(), allow_anonymous_proposals: false })
    })
    .await
}

fn refuse(context: &Context, message: &str, to: String) -> laravel::Result<Response> {
    inertia::flash("error", context.locale.t(message))?;
    Ok(Redirect::to(to).into_response())
}

pub async fn show(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let (sphere_id, now) = (context.sphere.id, context.now_stored());
    let event: Option<EventRow> = db::query!(
        "SELECT id, name, slug,
                publication_time IS NOT NULL AND publication_time <= {now} AS is_open,
                proposal_start_time IS NOT NULL AND proposal_end_time IS NOT NULL
                  AND proposal_start_time <= {now} AND {now} <= proposal_end_time AS is_window_open
         FROM event WHERE sphere_id = {sphere_id} AND slug = {slug} AND deleted_at IS NULL"
    )
    .select_one_as()
    .await?;
    let Some(event) = event else {
        return refuse(&context, "Event not found.", "/".to_owned());
    };
    let settings = settings(event.id).await?;
    if context.viewer.is_none() && !settings.allow_anonymous_proposals {
        return Ok(Redirect::to(format!("/crowd/auth0/do/login?next={}", context.path)).into_response());
    }
    if !(event.is_open && event.is_window_open) {
        let to = if event.is_open { format!("/event/{}/", event.slug) } else { "/".to_owned() };
        return refuse(&context, "Proposal submission is not currently active for this event.", to);
    }

    let event_id = event.id;
    let categories: Vec<Category> =
        db::query!("SELECT id, name, description FROM proposal_category WHERE event_id = {event_id} ORDER BY name, id")
            .select_as()
            .await?;
    let fields: Vec<FieldRow> = db::query!(
        "SELECT id, name, slug, field_type, help_text, question, is_required, is_public
         FROM personal_data_field WHERE event_id = {event_id} ORDER BY \"order\", id"
    )
    .select_as()
    .await?;
    let mut options: Vec<FieldOption> = db::query!(
        "SELECT o.field_id AS field_id, o.label AS label, o.value AS value
         FROM personal_data_field_option o JOIN personal_data_field f ON f.id = o.field_id
         WHERE f.event_id = {event_id} ORDER BY o.\"order\", o.id"
    )
    .select_as()
    .await?;

    // Django's `account_answers_everything`: an email, and a Discord handle for every field,
    // the only answer an account carries.
    let (email, discord) = match &context.viewer {
        Some(viewer) => {
            let user_id = viewer.id;
            let handle = db::query!("SELECT discord_username FROM user WHERE id = {user_id}")
                .scalar::<String>()
                .await?
                .unwrap_or_default();
            (viewer.email.clone(), handle)
        }
        None => (String::new(), String::new()),
    };
    let answers_everything =
        !email.is_empty() && fields.iter().all(|field| field.field_type == "discord" && !discord.is_empty());

    // Django's `_Wizard.steps`; the days step needs the offered times, which this slice
    // does not read, so it is left out.
    let mut steps: Vec<&str> = Vec::new();
    if categories.len() > 1 {
        steps.push("category");
    }
    if !answers_everything {
        steps.push("personal");
    }
    steps.extend(["details", "review"]);
    let step = steps[0];

    let fields: Vec<Field> = fields
        .into_iter()
        .map(|field| Field {
            name: format!("personal_{}", field.slug),
            label: if field.question.is_empty() { field.name } else { field.question },
            kind: field.field_type,
            help_text: field.help_text,
            is_required: field.is_required,
            is_public: field.is_public,
            options: {
                let (mine, rest): (Vec<FieldOption>, Vec<FieldOption>) =
                    std::mem::take(&mut options).into_iter().partition(|option| option.field_id == field.id);
                options = rest;
                mine
            },
        })
        .collect();

    set_title(&context, &context.locale.t("Propose Session"), true);
    let shell = shell(&context).await?;
    let login_url = format!("/crowd/auth0/do/login?next={}", context.path);
    Ok(inertia::render(
        "Propose",
        props! {
            shell,
            event => serde_json::json!({ "name": event.name, "slug": event.slug }),
            description => settings.description,
            steps,
            step,
            categories,
            fields,
            contactEmail => email,
            loginUrl => context.viewer.is_none().then_some(login_url),
        },
    )
    .into_response())
}
