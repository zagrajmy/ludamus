//! The wizard: what it reads about the event, and the answers it keeps between steps.

use laravel::http::Redirect;
use laravel::prelude::*;
use laravel::{db, inertia};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use crate::http::context::Context;
use crate::http::handlers::event::duration_label;
use crate::http::handlers::propose::offers::{Offer, offers};
use crate::propose_form::{self as form, Errors, Input, OrgField, check_fields};
use crate::stamp::Stamp;
use crate::{markdown, write};

pub(super) const STEP_KEYS: [&str; 5] = ["personal", "category", "days", "details", "review"];

pub(super) const LOGIN_URL: &str = "/crowd/login-required/";

/// The half-finished proposal, as Django keeps it under `propose_<slug>`.
#[derive(Serialize, Deserialize, Default, Clone, Debug)]
pub(super) struct State {
    #[serde(default)]
    pub(super) category_id: Option<i64>,
    #[serde(default)]
    pub(super) personal_data: Map<String, Value>,
    #[serde(default)]
    pub(super) contact_email: Option<String>,
    #[serde(default)]
    pub(super) availability: Vec<String>,
    #[serde(default)]
    pub(super) session_data: Map<String, Value>,
    #[serde(default)]
    pub(super) track_pks: Vec<i64>,
    // Django's `cover_image_temp`: the stashed cover's path under the media root.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) cover_image_temp: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) cover_image_temp_name: Option<String>,
}

/// What a step POST hands the page it redirects to: which step, and on a refusal what was
/// typed and what was wrong with it.
#[derive(Serialize, Deserialize, Default)]
pub(super) struct Shown {
    pub(super) step: String,
    #[serde(default)]
    pub(super) typed: Option<Input>,
    #[serde(default)]
    pub(super) errors: Errors,
}

#[derive(db::FromRow)]
pub(super) struct EventRow {
    pub(super) id: i64,
    pub(super) name: String,
    pub(super) slug: String,
    pub(super) start_time: Stamp,
    pub(super) end_time: Stamp,
    is_open: bool,
    is_window_open: bool,
}

#[derive(db::FromRow, Clone)]
pub(super) struct Category {
    pub(super) id: i64,
    pub(super) name: String,
    pub(super) description: String,
    pub(super) min_participants_limit: i64,
    pub(super) max_participants_limit: i64,
    pub(super) durations: String,
    asks_availability: bool,
}

impl Category {
    pub(super) fn durations(&self) -> Vec<(String, String)> {
        serde_json::from_str::<Vec<String>>(&self.durations)
            .unwrap_or_default()
            .into_iter()
            .filter_map(|duration| {
                Some(duration_label(&duration))
                    .filter(|label| !label.is_empty())
                    .map(|label| (duration, label))
            })
            .collect()
    }
}

#[derive(db::FromRow)]
#[expect(
    clippy::struct_excessive_bools,
    reason = "one row of Django's field tables as stored: four independent boolean columns, regrouped in OrgField"
)]
pub(super) struct FieldRow {
    pub(super) id: i64,
    pub(super) slug: String,
    pub(super) name: String,
    pub(super) question: String,
    pub(super) field_type: String,
    is_multiple: bool,
    allow_custom: bool,
    pub(super) help_text: String,
    pub(super) max_length: i64,
    pub(super) icon: String,
    pub(super) is_public: bool,
    pub(super) is_required: bool,
}

#[derive(db::FromRow)]
pub(super) struct OptionRow {
    field_id: i64,
    pub(super) value: String,
    pub(super) label: String,
}

#[derive(db::FromRow)]
pub(super) struct Track {
    pub(super) id: i64,
    pub(super) name: String,
}

/// One request's view of the wizard, everything a step needs read once.
pub(super) struct Wizard {
    pub(super) context: Context,
    pub(super) event: EventRow,
    pub(super) description: String,
    pub(super) categories: Vec<Category>,
    pub(super) category: Option<Category>,
    pub(super) personal: Vec<OrgField>,
    pub(super) account_email: String,
    pub(super) account_answers: Map<String, Value>,
    pub(super) offers: Vec<Offer>,
}

pub(super) fn refuse(context: &Context, message: &str, to: String) -> laravel::Result<Response> {
    inertia::flash("error", context.locale.t(message))?;
    Ok(Redirect::to(to).into_response())
}

pub(super) fn session_key(slug: &str) -> String {
    format!("propose_{slug}")
}

pub(super) fn propose_url(slug: &str) -> String {
    format!("/event/{slug}/session/propose/")
}

pub(super) async fn organizer_fields(
    rows: Vec<FieldRow>,
    options_sql: &'static str,
    event_id: i64,
) -> laravel::Result<Vec<OrgField>> {
    let mut options: Vec<OptionRow> = match options_sql {
        "personal" => {
            db::query!(
                "SELECT o.field_id AS field_id, o.value AS value, o.label AS label
             FROM personal_data_field_option o JOIN personal_data_field f ON f.id = o.field_id
             WHERE f.event_id = {event_id} ORDER BY o.\"order\", o.label"
            )
            .select_as()
            .await?
        }
        _ => {
            db::query!(
                "SELECT o.field_id AS field_id, o.value AS value, o.label AS label
             FROM session_field_option o JOIN session_field f ON f.id = o.field_id
             WHERE f.event_id = {event_id} ORDER BY o.\"order\", o.label"
            )
            .select_as()
            .await?
        }
    };
    Ok(rows
        .into_iter()
        .map(|row| {
            let (mine, rest): (Vec<OptionRow>, Vec<OptionRow>) = std::mem::take(&mut options)
                .into_iter()
                .partition(|option| option.field_id == row.id);
            options = rest;
            OrgField {
                slug: row.slug,
                name: row.name,
                question: row.question,
                field_type: row.field_type,
                answers: form::Answers {
                    multiple: row.is_multiple,
                    custom: row.allow_custom,
                },
                help_text: row.help_text,
                max_length: row.max_length,
                icon: row.icon,
                is_public: row.is_public,
                is_required: row.is_required,
                options: mine.into_iter().map(|option| (option.value, option.label)).collect(),
            }
        })
        .collect())
}

/// Django's `get_account_answers`: the email, and the Discord handle for each Discord field.
pub(super) async fn account_answers(
    context: &Context,
    personal: &[OrgField],
) -> laravel::Result<(String, Map<String, Value>)> {
    let Some(viewer) = &context.viewer else {
        return Ok((String::new(), Map::new()));
    };
    let user_id = viewer.id;
    let handle = db::query!("SELECT discord_username FROM \"user\" WHERE id = {user_id}")
        .scalar::<String>()
        .await?
        .unwrap_or_default();
    let answers = personal
        .iter()
        .filter(|field| field.field_type == "discord" && !handle.is_empty())
        .map(|field| (format!("personal_{}", field.slug), json!(handle)))
        .collect();
    Ok((viewer.email.clone(), answers))
}

impl Wizard {
    /// Django's `_get_event` and the anonymous check of `ProposeWizardMixin.dispatch`.
    pub(super) async fn load(request: &Request, slug: &str) -> laravel::Result<Result<Self, Response>> {
        let context = Context::load(request).await?;
        let (sphere_id, now) = (context.sphere.id, context.now_stored());
        let event: Option<EventRow> = db::query!(
            "SELECT id, name, slug, start_time, end_time,
                    publication_time IS NOT NULL AND publication_time <= {now} AS is_open,
                    proposal_start_time IS NOT NULL AND proposal_end_time IS NOT NULL
                      AND proposal_start_time <= {now} AND {now} <= proposal_end_time AS is_window_open
             FROM event WHERE sphere_id = {sphere_id} AND slug = {slug} AND deleted_at IS NULL"
        )
        .select_one_as()
        .await?;
        let Some(event) = event else {
            return Ok(Err(refuse(&context, "Event not found.", "/".to_owned())?));
        };
        let (description, allows_anonymous) = settings(event.id).await?;
        if context.viewer.is_none() && !allows_anonymous {
            return Ok(Err(
                Redirect::to(format!("{LOGIN_URL}?next={}", context.path)).into_response()
            ));
        }
        if !(event.is_open && event.is_window_open) {
            let to = if event.is_open {
                format!("/event/{}/", event.slug)
            } else {
                "/".to_owned()
            };
            return Ok(Err(refuse(
                &context,
                "Proposal submission is not currently active for this event.",
                to,
            )?));
        }
        let event_id = event.id;
        let categories: Vec<Category> = db::query!(
            "SELECT id, name, description, min_participants_limit, max_participants_limit, CAST(durations AS TEXT) AS durations, asks_availability
             FROM proposal_category WHERE event_id = {event_id} ORDER BY name, id"
        )
        .select_as()
        .await?;
        let rows: Vec<FieldRow> = db::query!(
            "SELECT id, slug, name, question, field_type, is_multiple, allow_custom, help_text, max_length,
                    '' AS icon, is_public, is_required
             FROM personal_data_field WHERE event_id = {event_id} ORDER BY \"order\", id"
        )
        .select_as()
        .await?;
        let personal = organizer_fields(rows, "personal", event_id).await?;
        let (account_email, account_answers) = account_answers(&context, &personal).await?;
        let offers = offers(event.id, (&event.start_time, &event.end_time), &context).await?;
        let category = match categories.as_slice() {
            [only] => Some(only.clone()),
            _ => None,
        };
        Ok(Ok(Self {
            context,
            event,
            description: markdown::to_html(&description),
            categories,
            category,
            personal,
            account_email,
            account_answers,
            offers,
        }))
    }

    /// The category the state names, as `_get_wizard_category` reads it.
    pub(super) fn pick(&mut self, state: &State) -> Result<(), &'static str> {
        if self.category.is_some() && self.categories.len() == 1 {
            return Ok(());
        }
        match state.category_id {
            None if self.categories.is_empty() => Ok(()),
            None => Err("Please select a category first."),
            Some(id) => {
                self.category = Some(
                    self.categories
                        .iter()
                        .find(|category| category.id == id)
                        .cloned()
                        .ok_or("Invalid category.")?,
                );
                Ok(())
            }
        }
    }

    const fn asks_days(&self) -> bool {
        match &self.category {
            None => !self.categories.is_empty(),
            Some(category) => category.asks_availability,
        }
    }

    /// Django's `account_answers_everything`: an email, and every question answered in a way
    /// the visible form would accept.
    fn account_answers_everything(&self) -> bool {
        if self.account_email.is_empty() || self.account_answers.len() < self.personal.len() {
            return false;
        }
        let input: Input = self
            .account_answers
            .iter()
            .map(|(key, value)| (key.clone(), value.clone()))
            .collect();
        let mut errors = Errors::new();
        check_fields("personal", &self.personal, &input, &mut errors);
        errors.is_empty()
    }

    pub(super) fn steps(&self) -> Vec<&'static str> {
        let shows_days = self.asks_days() && self.offers.len() > 1;
        let shows_personal = !self.account_answers_everything();
        STEP_KEYS
            .into_iter()
            .filter(|key| match *key {
                "category" => self.categories.len() > 1,
                "days" => shows_days,
                "personal" => shows_personal,
                _ => true,
            })
            .collect()
    }

    pub(super) fn after(&self, step: &str) -> &'static str {
        let steps = self.steps();
        let at = STEP_KEYS.iter().position(|key| *key == step).unwrap_or(0);
        STEP_KEYS
            .iter()
            .skip(at.saturating_add(1))
            .find(|key| steps.contains(key))
            .copied()
            .unwrap_or("review")
    }

    pub(super) fn before(&self, step: &str) -> &'static str {
        let steps = self.steps();
        let at = STEP_KEYS.iter().position(|key| *key == step).unwrap_or(0);
        STEP_KEYS
            .iter()
            .take(at)
            .rev()
            .find(|key| steps.contains(key))
            .copied()
            .unwrap_or_else(|| steps.first().copied().unwrap_or("details"))
    }

    /// Django's `implied_answers`: what the steps the proposer never sees would have said.
    pub(super) fn imply(&self, state: &mut State) {
        if let (Some(_), true, [offer]) = (&self.category, self.asks_days(), self.offers.as_slice()) {
            state.availability = vec![offer.value.clone()];
        }
        if !self.steps().contains(&"personal") {
            state.personal_data.clone_from(&self.account_answers);
            state.contact_email = Some(self.account_email.clone());
        }
    }

    pub(super) async fn session_fields(&self) -> laravel::Result<Vec<OrgField>> {
        let Some(category) = &self.category else {
            return Ok(Vec::new());
        };
        let category_id = category.id;
        let rows: Vec<FieldRow> = db::query!(
            "SELECT f.id AS id, f.slug AS slug, f.name AS name, f.question AS question, f.field_type AS field_type,
                    f.is_multiple AS is_multiple, f.allow_custom AS allow_custom, f.help_text AS help_text,
                    f.max_length AS max_length, f.icon AS icon, f.is_public AS is_public, r.is_required AS is_required
             FROM session_field_requirement r JOIN session_field f ON f.id = r.field_id
             WHERE r.category_id = {category_id} ORDER BY r.\"order\", r.id"
        )
        .select_as()
        .await?;
        organizer_fields(rows, "session", self.event.id).await
    }

    pub(super) async fn tracks(&self) -> laravel::Result<Vec<Track>> {
        let event_id = self.event.id;
        db::query!("SELECT id, name FROM track WHERE event_id = {event_id} AND is_public = TRUE ORDER BY name, id")
            .select_as()
            .await
    }

    pub(super) fn t(&self, message: &str) -> String {
        self.context.locale.t(message)
    }
}

/// Django's `get_or_create_proposal_settings`, in one transaction so two first visits
/// cannot both insert.
pub(super) async fn settings(event_id: i64) -> laravel::Result<(String, bool)> {
    #[derive(db::FromRow)]
    struct Settings {
        description: String,
        allow_anonymous_proposals: bool,
    }
    write::transaction(async |tx| {
        let found: Option<Settings> = db::query!(
            tx,
            "SELECT description, allow_anonymous_proposals FROM event_proposal_settings WHERE event_id = {event_id}"
        )
        .select_one_as()
        .await?;
        if let Some(found) = found {
            return Ok((found.description, found.allow_anonymous_proposals));
        }
        db::query!(
            tx,
            "INSERT INTO event_proposal_settings (description, event_id, allow_anonymous_proposals)
             VALUES ('', {event_id}, FALSE)"
        )
        .insert()
        .await?;
        crate::note!(event_id, "proposal settings created");
        Ok((String::new(), false))
    })
    .await
}

pub(super) fn read_state(request: &Request, slug: &str) -> laravel::Result<State> {
    let mut state: State = request.session()?.get(&session_key(slug)).unwrap_or_default();
    // Django's `_canonicalize_wizard_state`: an older wizard kept the host under display_name.
    if let Some(name) = state.session_data.remove("display_name")
        && !state.session_data.contains_key("facilitator_name")
    {
        state.session_data.insert("facilitator_name".to_owned(), name);
    }
    Ok(state)
}

pub(super) fn write_state(request: &Request, slug: &str, state: &State) -> laravel::Result<()> {
    request.session()?.put(&session_key(slug), state);
    Ok(())
}

/// Ends a step POST: the page renders `step` once, with what was typed and wrong if refused.
pub(super) fn show_step(request: &Request, slug: &str, shown: &Shown) -> laravel::Result<Response> {
    request.session()?.flash("propose_shown", shown);
    Ok(Redirect::to(propose_url(slug)).into_response())
}

pub(super) fn step(step: &str) -> Shown {
    Shown {
        step: step.to_owned(),
        ..Shown::default()
    }
}

pub(super) fn refused(step: &str, typed: Input, errors: Errors) -> Shown {
    Shown {
        step: step.to_owned(),
        typed: Some(typed),
        errors,
    }
}
