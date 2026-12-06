//! Django's proposal wizard (`event/propose.py` and `mills/propose/wizard.py`): category,
//! your information, when you could host, the session, review, then one submit that writes
//! the session, its host, answers, times and tracks in one transaction.
//!
//! Django swaps each step in over HTMX and keeps the half-finished proposal in its session.
//! Here every step is a plain form POST that stores the answers in the framework's session and
//! redirects back to the wizard page, which renders the step the POST settled on (flashed for
//! that one request). A visit without that flash starts the wizard over, as Django's GET does.

use std::collections::BTreeMap;

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::rate_limit::Limit;
use laravel::time::civil::Date;
use laravel::time::tz::TimeZone;
use laravel::time::{SignedDuration, Timestamp};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use crate::dates;
use crate::http::context::{Context, Locale, parse_stored, stored};
use crate::http::handlers::event::duration_label;
use crate::http::handlers::panel_facilitators::slugify;
use crate::http::shell::{display_name, set_title, shell};
use crate::markdown;
use crate::propose_form::{self as form, Errors, Input, OrgField, answered, check_fields, unfold};

const STEP_KEYS: [&str; 5] = ["personal", "category", "days", "details", "review"];
const LOGIN_URL: &str = "/crowd/login-required/";
const PROGRAMME_DAY_STARTS_AT_HOUR: i64 = 6;
const DAY_PARTS: [(&str, &str, i8, i8); 4] = [
    ("morning", "Morning", 6, 12),
    ("afternoon", "Afternoon", 12, 18),
    ("evening", "Evening", 18, 24),
    ("night", "Night", 24, 30),
];
const REUSABLE_SESSIONS_LIMIT: i64 = 5;
const SLUG_MAX_LENGTH: usize = 50;

/// The half-finished proposal, as Django keeps it under `propose_<slug>`.
#[derive(Serialize, Deserialize, Default, Clone, Debug)]
struct State {
    #[serde(default)]
    category_id: Option<i64>,
    #[serde(default)]
    personal_data: Map<String, Value>,
    #[serde(default)]
    contact_email: Option<String>,
    #[serde(default)]
    availability: Vec<String>,
    #[serde(default)]
    session_data: Map<String, Value>,
    #[serde(default)]
    track_pks: Vec<i64>,
}

/// What a step POST hands the page it redirects to: which step, and on a refusal what was
/// typed and what was wrong with it.
#[derive(Serialize, Deserialize, Default)]
struct Shown {
    step: String,
    #[serde(default)]
    typed: Option<Input>,
    #[serde(default)]
    errors: Errors,
}

#[derive(db::FromRow)]
struct EventRow {
    id: i64,
    name: String,
    slug: String,
    start_time: String,
    end_time: String,
    is_open: bool,
    is_window_open: bool,
}

#[derive(db::FromRow, Clone)]
struct Category {
    id: i64,
    name: String,
    description: String,
    min_participants_limit: i64,
    max_participants_limit: i64,
    durations: String,
    asks_availability: bool,
}

impl Category {
    fn durations(&self) -> Vec<(String, String)> {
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
    is_required: bool,
}

#[derive(db::FromRow)]
struct OptionRow {
    field_id: i64,
    value: String,
    label: String,
}

#[derive(db::FromRow)]
struct Track {
    id: i64,
    name: String,
}

/// One time a proposer can offer: a part of a programme day, or one of the event's slots.
struct Offer {
    day: Date,
    value: String,
    label: String,
    slot: Option<i64>,
    part: Option<&'static str>,
}

/// One request's view of the wizard, everything a step needs read once.
struct Wizard {
    context: Context,
    event: EventRow,
    description: String,
    categories: Vec<Category>,
    category: Option<Category>,
    personal: Vec<OrgField>,
    account_email: String,
    account_answers: Map<String, Value>,
    offers: Vec<Offer>,
}

fn refuse(context: &Context, message: &str, to: String) -> laravel::Result<Response> {
    inertia::flash("error", context.locale.t(message))?;
    Ok(Redirect::to(to).into_response())
}

fn session_key(slug: &str) -> String {
    format!("propose_{slug}")
}

fn propose_url(slug: &str) -> String {
    format!("/event/{slug}/session/propose/")
}

async fn organizer_fields(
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
                is_multiple: row.is_multiple,
                allow_custom: row.allow_custom,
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

fn programme_day(at: Timestamp, zone: &TimeZone) -> Date {
    at.saturating_sub(SignedDuration::from_hours(PROGRAMME_DAY_STARTS_AT_HOUR))
        .unwrap_or(at)
        .to_zoned_datetime(zone.clone())
        .date()
}

fn part_window(day: Date, opens: i8, closes: i8, zone: &TimeZone) -> Option<(Timestamp, Timestamp)> {
    let at = |hour: i8| -> Option<Timestamp> {
        let (day, hour) = if hour >= 24 {
            (day.tomorrow().ok()?, hour.saturating_sub(24))
        } else {
            (day, hour)
        };
        day.at(hour, 0, 0, 0)
            .to_zoned_datetime(zone.clone())
            .ok()
            .map(|zoned| zoned.timestamp())
    };
    Some((at(opens)?, at(closes)?))
}

/// Django's `offered_times`: the event's slots where it lists any, else the parts of each
/// programme day its hours reach.
async fn offers(event: &EventRow, context: &Context) -> laravel::Result<Vec<Offer>> {
    #[derive(db::FromRow)]
    struct Slot {
        id: i64,
        start_time: String,
        end_time: String,
    }
    let event_id = event.id;
    let slots: Vec<Slot> = db::query!(
        "SELECT id, start_time, end_time FROM time_slot WHERE event_id = {event_id} ORDER BY start_time, end_time"
    )
    .select_as()
    .await?;
    let zone = &context.zone;
    if !slots.is_empty() {
        return Ok(slots
            .into_iter()
            .filter_map(|slot| {
                let (start, end) = (parse_stored(&slot.start_time)?, parse_stored(&slot.end_time)?);
                let (start_local, end_local) = (
                    start.to_zoned_datetime(zone.clone()),
                    end.to_zoned_datetime(zone.clone()),
                );
                Some(Offer {
                    day: programme_day(start, zone),
                    value: format!("slot:{}", slot.id),
                    label: format!(
                        "{}–{}",
                        dates::render(context.locale, &start_local, "H:i"),
                        dates::render(context.locale, &end_local, "H:i")
                    ),
                    slot: Some(slot.id),
                    part: None,
                })
            })
            .collect());
    }
    let (Some(start), Some(end)) = (parse_stored(&event.start_time), parse_stored(&event.end_time)) else {
        return Ok(Vec::new());
    };
    if end <= start {
        return Ok(Vec::new());
    }
    let (first, last) = (programme_day(start, zone), programme_day(end, zone));
    let mut offered = Vec::new();
    let mut day = first;
    while day <= last {
        for (part, label, opens, closes) in DAY_PARTS {
            if let Some((opens, closes)) = part_window(day, opens, closes, zone)
                && start < closes
                && opens < end
            {
                offered.push(Offer {
                    day,
                    value: format!("{day}:{part}"),
                    label: context.locale.t(label),
                    slot: None,
                    part: Some(part),
                });
            }
        }
        let Ok(next) = day.tomorrow() else { break };
        day = next;
    }
    Ok(offered)
}

impl Wizard {
    /// Django's `_get_event` and the anonymous check of `ProposeWizardMixin.dispatch`.
    async fn load(request: &Request, slug: &str) -> laravel::Result<Result<Self, Response>> {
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
            "SELECT id, name, description, min_participants_limit, max_participants_limit, durations, asks_availability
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
        // Django's `get_account_answers`: the email, and the Discord handle for each Discord field.
        let (account_email, account_answers) = match &context.viewer {
            Some(viewer) => {
                let user_id = viewer.id;
                let handle = db::query!("SELECT discord_username FROM user WHERE id = {user_id}")
                    .scalar::<String>()
                    .await?
                    .unwrap_or_default();
                let answers = personal
                    .iter()
                    .filter(|field| field.field_type == "discord" && !handle.is_empty())
                    .map(|field| (format!("personal_{}", field.slug), json!(handle)))
                    .collect();
                (viewer.email.clone(), answers)
            }
            None => (String::new(), Map::new()),
        };
        let offers = offers(&event, &context).await?;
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
    fn pick(&mut self, state: &State) -> Result<(), &'static str> {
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

    fn steps(&self) -> Vec<&'static str> {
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

    fn after(&self, step: &str) -> &'static str {
        let steps = self.steps();
        let at = STEP_KEYS.iter().position(|key| *key == step).unwrap_or(0);
        STEP_KEYS
            .iter()
            .skip(at.saturating_add(1))
            .find(|key| steps.contains(key))
            .copied()
            .unwrap_or("review")
    }

    fn before(&self, step: &str) -> &'static str {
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
    fn imply(&self, state: &mut State) {
        if let (Some(_), true, [offer]) = (&self.category, self.asks_days(), self.offers.as_slice()) {
            state.availability = vec![offer.value.clone()];
        }
        if !self.steps().contains(&"personal") {
            state.personal_data.clone_from(&self.account_answers);
            state.contact_email = Some(self.account_email.clone());
        }
    }

    async fn session_fields(&self) -> laravel::Result<Vec<OrgField>> {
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

    async fn tracks(&self) -> laravel::Result<Vec<Track>> {
        let event_id = self.event.id;
        db::query!("SELECT id, name FROM track WHERE event_id = {event_id} AND is_public = 1 ORDER BY name, id")
            .select_as()
            .await
    }

    fn t(&self, message: &str) -> String {
        self.context.locale.t(message)
    }
}

/// Django's `get_or_create_proposal_settings`, in one transaction so two first visits
/// cannot both insert.
async fn settings(event_id: i64) -> laravel::Result<(String, bool)> {
    #[derive(db::FromRow)]
    struct Settings {
        description: String,
        allow_anonymous_proposals: bool,
    }
    db::transaction(async |tx| {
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
             VALUES ('', {event_id}, 0)"
        )
        .insert()
        .await?;
        tracing::info!(event_id, "proposal settings created");
        Ok((String::new(), false))
    })
    .await
}

fn read_state(request: &Request, slug: &str) -> laravel::Result<State> {
    let mut state: State = request.session()?.get(&session_key(slug)).unwrap_or_default();
    // Django's `_canonicalize_wizard_state`: an older wizard kept the host under display_name.
    if let Some(name) = state.session_data.remove("display_name")
        && !state.session_data.contains_key("facilitator_name")
    {
        state.session_data.insert("facilitator_name".to_owned(), name);
    }
    Ok(state)
}

fn write_state(request: &Request, slug: &str, state: &State) -> laravel::Result<()> {
    request.session()?.put(&session_key(slug), state);
    Ok(())
}

/// Ends a step POST: the page renders `step` once, with what was typed and wrong if refused.
fn show_step(request: &Request, slug: &str, shown: &Shown) -> laravel::Result<Response> {
    request.session()?.flash("propose_shown", shown);
    Ok(Redirect::to(propose_url(slug)).into_response())
}

fn step(step: &str) -> Shown {
    Shown {
        step: step.to_owned(),
        ..Shown::default()
    }
}

fn refused(step: &str, typed: Input, errors: Errors) -> Shown {
    Shown {
        step: step.to_owned(),
        typed: Some(typed),
        errors,
    }
}

// ---- the page ------------------------------------------------------------------------------

fn translate_errors(locale: Locale, errors: &[String]) -> Vec<String> {
    errors
        .iter()
        .map(|message| {
            if let Some(rest) = message.strip_prefix("Ensure this value has at most ") {
                // "N characters (it has M)." keeps its numbers through the catalog.
                let (limit, rest) = rest.split_once(" characters (it has ").unwrap_or((rest, ""));
                let length = rest.trim_end_matches(").");
                return locale
                    .t("Ensure this value has at most %(limit_value)d characters (it has %(show_value)d).")
                    .replace("%(limit_value)d", limit)
                    .replace("%(show_value)d", length);
            }
            locale.t(message)
        })
        .collect()
}

/// Django's `field_descriptors`: what the dynamic-field component needs for one field.
fn descriptor(wizard: &Wizard, prefix: &str, field: &OrgField, answer: &(Value, String), errors: &Errors) -> Value {
    let (value, custom) = answer;
    let key = format!("{prefix}_{}", field.slug);
    let locale = wizard.context.locale;
    json!({
        "key": key,
        "name": field.name,
        "question": field.question,
        "fieldType": field.field_type,
        "isMultiple": field.is_multiple,
        "offersCustom": field.offers_custom(),
        "controlRequired": field.control_required(),
        "isRequired": field.is_required,
        "isPublic": field.is_public,
        "icon": field.icon,
        "helpHtml": if field.help_text.is_empty() { String::new() } else { markdown::to_html(&field.help_text) },
        "maxLength": field.max_length,
        "options": field.options.iter().map(|(option, label)| json!({ "value": option, "label": label })).collect::<Vec<_>>(),
        "value": value,
        "customValue": custom,
        "errors": translate_errors(locale, errors.get(&key).map_or(&[][..], Vec::as_slice)),
        "customErrors": translate_errors(locale, errors.get(&format!("{key}_custom")).map_or(&[][..], Vec::as_slice)),
    })
}

/// The answers a step shows: what was just typed on a refusal, else what the state holds.
fn field_values(field: &OrgField, prefix: &str, typed: Option<&Input>, stored: &Map<String, Value>) -> (Value, String) {
    let key = format!("{prefix}_{}", field.slug);
    typed.map_or_else(
        || unfold(field, stored.get(&key)),
        |typed| typed_values(field, &key, typed),
    )
}

fn typed_values(field: &OrgField, key: &str, typed: &Input) -> (Value, String) {
    let value = match field.field_type.as_str() {
        "select" if field.is_multiple => json!(form::values(typed, key)),
        "checkbox" => json!(!form::text(typed, key).is_empty()),
        _ => json!(form::text(typed, key)),
    };
    (value, form::text(typed, &format!("{key}_custom")))
}

fn days(offers: &[&Offer], selected: &[String], locale: Locale, zone: &TimeZone) -> Vec<Value> {
    let mut grouped: BTreeMap<Date, Vec<Value>> = BTreeMap::new();
    for offer in offers {
        grouped.entry(offer.day).or_default().push(json!({
            "value": offer.value,
            "label": offer.label,
            "selected": selected.contains(&offer.value),
        }));
    }
    grouped
        .into_iter()
        .map(|(day, parts)| {
            let label = day
                .at(12, 0, 0, 0)
                .to_zoned_datetime(zone.clone())
                .map_or_default(|noon| dates::render(locale, &noon, "l, d M"));
            json!({ "label": label, "parts": parts })
        })
        .collect()
}

async fn step_props(
    wizard: &Wizard,
    request: &Request,
    at: &str,
    shown: &Shown,
    state: &State,
) -> laravel::Result<Value> {
    let typed = shown.typed.as_ref();
    let errors = &shown.errors;
    let locale = wizard.context.locale;
    let first_error = |key: &str| {
        translate_errors(locale, errors.get(key).map_or(&[][..], Vec::as_slice))
            .into_iter()
            .next()
    };
    Ok(match at {
        "category" => json!({
            "categories": wizard.categories.iter().map(|category| json!({
                "id": category.id, "name": category.name, "description": category.description,
            })).collect::<Vec<_>>(),
            "selected": state.category_id,
            "error": first_error("category_id"),
        }),
        "personal" => {
            // This wizard's answers, else the account's, else an earlier proposal's.
            let mut stored = state.personal_data.clone();
            if stored.is_empty() {
                stored = saved_personal_data(wizard).await?;
                stored.extend(wizard.account_answers.clone());
            }
            let fields: Vec<Value> = wizard
                .personal
                .iter()
                .map(|field| {
                    descriptor(
                        wizard,
                        "personal",
                        field,
                        &field_values(field, "personal", typed, &stored),
                        errors,
                    )
                })
                .collect();
            let email = typed.map_or_else(
                || {
                    state
                        .contact_email
                        .clone()
                        .unwrap_or_else(|| wizard.account_email.clone())
                },
                |typed| form::text(typed, "contact_email"),
            );
            json!({ "contactEmail": email, "contactError": first_error("contact_email"), "fields": fields })
        }
        "days" => {
            let selected = if errors.is_empty() {
                state.availability.clone()
            } else {
                Vec::new()
            };
            json!({
                "days": days(&wizard.offers.iter().collect::<Vec<_>>(), &selected, locale, &wizard.context.zone),
                "offersSlots": wizard.offers.iter().any(|offer| offer.slot.is_some()),
                "error": first_error("availability"),
            })
        }
        "details" => details_props(wizard, request, shown, state).await?,
        _ => review_props(wizard, state).await?,
    })
}

async fn saved_personal_data(wizard: &Wizard) -> laravel::Result<Map<String, Value>> {
    #[derive(db::FromRow)]
    struct Saved {
        slug: String,
        value: String,
    }
    let Some(viewer) = &wizard.context.viewer else {
        return Ok(Map::new());
    };
    let (user_id, event_id) = (viewer.id, wizard.event.id);
    let rows: Vec<Saved> = db::query!(
        "SELECT f.slug AS slug, v.value AS value FROM personal_data_field_value v
         JOIN personal_data_field f ON f.id = v.field_id
         JOIN facilitator h ON h.id = v.facilitator_id
         WHERE h.user_id = {user_id} AND h.event_id = {event_id} AND v.event_id = {event_id} AND h.deleted_at IS NULL"
    )
    .select_as()
    .await?;
    Ok(rows
        .into_iter()
        .filter_map(|row| Some((format!("personal_{}", row.slug), serde_json::from_str(&row.value).ok()?)))
        .collect())
}

/// Django's `ReusableSessionRepository.list_reusable`: the newest session per title the viewer
/// ran in the sphere's other events, with the answers it lends a new proposal.
async fn reusable(wizard: &Wizard, fields: &[OrgField], with_duration: bool) -> laravel::Result<Vec<Value>> {
    #[derive(db::FromRow)]
    struct Earlier {
        id: i64,
        title: String,
        event_name: String,
        description: String,
        participants_limit: i64,
        min_age: i64,
        duration: String,
        presented: bool,
    }
    #[derive(db::FromRow)]
    struct Answer {
        session_id: i64,
        slug: String,
        is_public: bool,
        value: String,
    }
    let Some(viewer) = &wizard.context.viewer else {
        return Ok(Vec::new());
    };
    let (user_id, sphere_id, event_id) = (viewer.id, wizard.context.sphere.id, wizard.event.id);
    let earlier: Vec<Earlier> = db::query!(
        "SELECT id, title, event_name, description, participants_limit, min_age, duration, presented FROM (
           SELECT s.id AS id, s.title AS title, e.name AS event_name, s.description AS description,
                  s.participants_limit AS participants_limit, s.min_age AS min_age, s.duration AS duration,
                  COALESCE(s.presenter_id = {user_id}, 0) AS presented, e.start_time AS starts, s.creation_time AS created,
                  ROW_NUMBER() OVER (PARTITION BY LOWER(TRIM(s.title)) ORDER BY e.start_time DESC, s.creation_time DESC) AS title_rank
           FROM session s JOIN event e ON e.id = s.event_id
           WHERE e.sphere_id = {sphere_id} AND s.event_id <> {event_id} AND s.deleted_at IS NULL
             AND (s.presenter_id = {user_id} OR s.id IN (
               SELECT sf.session_id FROM session_facilitators sf JOIN facilitator f ON f.id = sf.facilitator_id
               WHERE f.user_id = {user_id}))
         ) WHERE title_rank = 1 ORDER BY starts DESC, created DESC LIMIT {REUSABLE_SESSIONS_LIMIT}"
    )
    .select_as()
    .await?;
    if earlier.is_empty() {
        return Ok(Vec::new());
    }
    let ids = json!(earlier.iter().map(|session| session.id).collect::<Vec<_>>()).to_string();
    let answers: Vec<Answer> = db::query!(
        "SELECT v.session_id AS session_id, f.slug AS slug, f.is_public AS is_public, v.value AS value
         FROM session_field_value v JOIN session_field f ON f.id = v.field_id
         WHERE v.session_id IN (SELECT value FROM json_each({ids}))"
    )
    .select_as()
    .await?;
    Ok(earlier
        .into_iter()
        .map(|session| {
            // Django's `carried_answers`: organizer-only answers are the presenter's own.
            let carried: Map<String, Value> = answers
                .iter()
                .filter(|answer| answer.session_id == session.id && (answer.is_public || session.presented))
                .filter_map(|answer| {
                    Some((
                        format!("session_{}", answer.slug),
                        serde_json::from_str(&answer.value).ok()?,
                    ))
                })
                .collect();
            let mut values = Map::new();
            values.insert("title".into(), json!(session.title));
            values.insert("description".into(), json!(session.description));
            let limit = if session.participants_limit == 0 {
                String::new()
            } else {
                session.participants_limit.to_string()
            };
            values.insert("participants_limit".into(), json!(limit));
            values.insert("min_age".into(), json!(session.min_age.to_string()));
            if with_duration {
                values.insert("duration".into(), json!(session.duration));
            }
            for field in fields {
                let key = format!("session_{}", field.slug);
                let (value, custom) = unfold(field, carried.get(&key));
                let name = if field.field_type == "select" && field.is_multiple {
                    format!("{key}[]")
                } else {
                    key.clone()
                };
                values.insert(name, value);
                if field.offers_custom() {
                    values.insert(format!("{key}_custom"), json!(custom));
                }
            }
            json!({ "id": session.id, "title": session.title, "eventName": session.event_name, "values": values })
        })
        .collect())
}

async fn details_props(wizard: &Wizard, request: &Request, shown: &Shown, state: &State) -> laravel::Result<Value> {
    let _ = request;
    let typed = shown.typed.as_ref();
    let errors = &shown.errors;
    let locale = wizard.context.locale;
    let fields = wizard.session_fields().await?;
    let descriptors: Vec<(bool, Value)> = fields
        .iter()
        .map(|field| {
            let answer = field_values(field, "session", typed, &state.session_data);
            (field.is_public, descriptor(wizard, "session", field, &answer, errors))
        })
        .collect();
    let text_of = |key: &str| -> String {
        typed.map_or_else(
            || match state.session_data.get(key) {
                Some(Value::String(text)) => text.clone(),
                Some(Value::Number(number)) => number.to_string(),
                _ => String::new(),
            },
            |typed| form::text(typed, key),
        )
    };
    let host = match (typed, state.session_data.get("facilitator_name")) {
        (Some(typed), _) => form::text(typed, "facilitator_name"),
        (None, Some(Value::String(name))) => name.clone(),
        _ => wizard
            .context
            .viewer
            .as_ref()
            .map_or_default(|viewer| display_name(&viewer.name, &viewer.email)),
    };
    let min_age = match (typed, state.session_data.get("min_age")) {
        (None, None) => "0".to_owned(),
        _ => text_of("min_age"),
    };
    let category = wizard.category.as_ref();
    let (min_limit, max_limit) = category.map_or((0, 0), |category| {
        (category.min_participants_limit, category.max_participants_limit)
    });
    let placeholder = if max_limit > 0 {
        format!("{min_limit}–{max_limit}")
    } else if min_limit > 0 {
        format!("{min_limit}+")
    } else {
        wizard.t("no sign-up")
    };
    let durations = category.map_or_default(Category::durations);
    let selected_tracks: Vec<i64> = typed.map_or_else(
        || state.track_pks.clone(),
        |typed| {
            form::values(typed, "track_pks")
                .iter()
                .filter_map(|id| id.parse().ok())
                .collect()
        },
    );
    let tracks: Vec<Value> = wizard
        .tracks()
        .await?
        .into_iter()
        .map(|track| json!({ "id": track.id, "name": track.name, "checked": selected_tracks.contains(&track.id) }))
        .collect();
    let errors_of = |key: &str| translate_errors(locale, errors.get(key).map_or(&[][..], Vec::as_slice));
    Ok(json!({
        "values": {
            "title": text_of("title"),
            "description": text_of("description"),
            "participants_limit": text_of("participants_limit"),
            "min_age": min_age,
            "facilitator_name": host,
            "duration": text_of("duration"),
        },
        "errors": {
            "title": errors_of("title"),
            "description": errors_of("description"),
            "participants_limit": errors_of("participants_limit"),
            "min_age": errors_of("min_age"),
            "facilitator_name": errors_of("facilitator_name"),
            "duration": errors_of("duration"),
        },
        "seats": { "placeholder": placeholder, "required": min_limit > 0 },
        "durations": durations.iter().map(|(option, label)| json!({ "value": option, "label": label })).collect::<Vec<_>>(),
        "publicFields": descriptors.iter().filter(|(public, _)| *public).map(|(_, value)| value).collect::<Vec<_>>(),
        "privateFields": descriptors.iter().filter(|(public, _)| !*public).map(|(_, value)| value).collect::<Vec<_>>(),
        "tracks": tracks,
        "trackError": errors_of("track_pks").into_iter().next(),
        "reusable": reusable(wizard, &fields, !durations.is_empty()).await?,
    }))
}

async fn review_props(wizard: &Wizard, state: &State) -> laravel::Result<Value> {
    let session_fields = wizard.session_fields().await?;
    let shown = |fields: &[OrgField], prefix: &str, answers: &Map<String, Value>| -> Vec<Value> {
        fields
            .iter()
            .filter_map(|field| {
                let value = answers
                    .get(&format!("{prefix}_{}", field.slug))
                    .filter(|value| answered(value))?;
                Some(json!({
                    "name": field.question,
                    "value": wizard.t(&form::display(field, value)),
                    "isPublic": field.is_public,
                    "icon": field.icon,
                }))
            })
            .collect()
    };
    let session = shown(&session_fields, "session", &state.session_data);
    let personal = shown(&wizard.personal, "personal", &state.personal_data);
    let split = |all: &[Value], public: bool| -> Vec<Value> {
        all.iter()
            .filter(|field| field["isPublic"].as_bool() == Some(public))
            .cloned()
            .collect()
    };
    let chosen: Vec<&Offer> = wizard
        .offers
        .iter()
        .filter(|offer| state.availability.contains(&offer.value))
        .collect();
    let text = |key: &str| match state.session_data.get(key) {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Number(number)) => number.to_string(),
        _ => String::new(),
    };
    Ok(json!({
        "categoryName": wizard.category.as_ref().map_or_default(|category| category.name.clone()),
        "facilitatorName": text("facilitator_name"),
        "title": text("title"),
        "descriptionHtml": markdown::to_html(&text("description")),
        "participantsLimit": text("participants_limit"),
        "minAge": text("min_age"),
        "duration": duration_label(&text("duration")),
        "contactEmail": state.contact_email.clone().unwrap_or_default(),
        "publicSessionFields": split(&session, true),
        "privateSessionFields": split(&session, false),
        "publicPersonalFields": split(&personal, true),
        "privatePersonalFields": split(&personal, false),
        "availability": days(&chosen, &state.availability, wizard.context.locale, &wizard.context.zone),
    }))
}

async fn render(mut wizard: Wizard, request: &Request, shown: Shown, mut state: State) -> laravel::Result<Response> {
    if let Err(message) = wizard.pick(&state) {
        let slug = wizard.event.slug.clone();
        write_state(request, &slug, &State::default())?;
        return refuse(&wizard.context, message, propose_url(&slug));
    }
    wizard.imply(&mut state);
    write_state(request, &wizard.event.slug, &state)?;
    let steps = wizard.steps();
    let at = if steps.contains(&shown.step.as_str()) {
        shown.step.clone()
    } else {
        steps.first().copied().unwrap_or("details").to_owned()
    };
    let data = step_props(&wizard, request, &at, &shown, &state).await?;
    let context = &wizard.context;
    set_title(context, &context.locale.t("Propose Session"), true);
    let shell = shell(context).await?;
    let login_url = context
        .viewer
        .is_none()
        .then(|| format!("{LOGIN_URL}?next={}", propose_url(&wizard.event.slug)));
    Ok(inertia::render(
        "Propose",
        props! {
            shell,
            event => json!({ "name": wizard.event.name, "slug": wizard.event.slug }),
            descriptionHtml => wizard.description.clone(),
            steps,
            step => at,
            data,
            loginUrl => login_url,
        },
    )
    .into_response())
}

// ---- the routes ----------------------------------------------------------------------------

pub(crate) async fn show(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let wizard = match Wizard::load(&request, &slug).await? {
        Ok(wizard) => wizard,
        Err(response) => return Ok(response),
    };
    let shown: Option<Shown> = request.session()?.get("propose_shown");
    let (shown, state) = if let Some(shown) = shown {
        (shown, read_state(&request, &slug)?)
    } else {
        // A fresh visit starts over; one category is picked for the proposer.
        let state = State {
            category_id: wizard.category.as_ref().map(|category| category.id),
            ..State::default()
        };
        (step(""), state)
    };
    render(wizard, &request, shown, state).await
}

async fn begin(request: &Request, slug: &str) -> laravel::Result<Result<(Wizard, State, Input), Response>> {
    let wizard = match Wizard::load(request, slug).await? {
        Ok(wizard) => wizard,
        Err(response) => return Ok(Err(response)),
    };
    let input: Input = request.parse()?;
    let state = read_state(request, slug)?;
    Ok(Ok((wizard, state, input)))
}

fn is_back(input: &Input) -> bool {
    !form::text(input, "back").is_empty()
}

pub(crate) async fn category(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let (wizard, mut state, input) = match begin(&request, &slug).await? {
        Ok(begun) => begun,
        Err(response) => return Ok(response),
    };
    if is_back(&input) {
        return show_step(&request, &slug, &step(wizard.before("category")));
    }
    let picked = form::text(&input, "category_id");
    if picked.is_empty() {
        let errors = Errors::from([("category_id".to_owned(), vec!["Please select a category.".to_owned()])]);
        return show_step(&request, &slug, &refused("category", input, errors));
    }
    let Some(category) = picked
        .parse::<i64>()
        .ok()
        .and_then(|id| wizard.categories.iter().find(|category| category.id == id))
    else {
        return refuse(&wizard.context, "Invalid category.", propose_url(&slug));
    };
    if state.category_id != Some(category.id) {
        // Personal details are per event, so a change of kind keeps them.
        state = State {
            category_id: Some(category.id),
            personal_data: state.personal_data,
            contact_email: state.contact_email,
            ..State::default()
        };
        tracing::info!(event = %slug, category = category.id, "proposal category picked");
    }
    write_state(&request, &slug, &state)?;
    let mut chosen = wizard;
    chosen.category = chosen
        .categories
        .iter()
        .find(|known| Some(known.id) == state.category_id)
        .cloned();
    show_step(&request, &slug, &step(chosen.after("category")))
}

pub(crate) async fn personal(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let (wizard, mut state, input) = match begin(&request, &slug).await? {
        Ok(begun) => begun,
        Err(response) => return Ok(response),
    };
    if is_back(&input) {
        return show_step(&request, &slug, &step(wizard.before("personal")));
    }
    let mut errors = Errors::new();
    let answers = check_fields("personal", &wizard.personal, &input, &mut errors);
    let email = form::text(&input, "contact_email");
    if email.is_empty() {
        errors.insert("contact_email".to_owned(), vec![form::REQUIRED.to_owned()]);
    } else if !form::is_email(&email) {
        errors.insert(
            "contact_email".to_owned(),
            vec!["Enter a valid email address.".to_owned()],
        );
    }
    if !errors.is_empty() {
        return show_step(&request, &slug, &refused("personal", input, errors));
    }
    state.personal_data = answers.into_iter().filter(|(_, value)| answered(value)).collect();
    state.contact_email = Some(email);
    write_state(&request, &slug, &state)?;
    show_step(&request, &slug, &step(wizard.after("personal")))
}

pub(crate) async fn days_step(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let (mut wizard, mut state, input) = match begin(&request, &slug).await? {
        Ok(begun) => begun,
        Err(response) => return Ok(response),
    };
    if let Err(message) = wizard.pick(&state) {
        return refuse(&wizard.context, message, propose_url(&slug));
    }
    if is_back(&input) {
        return show_step(&request, &slug, &step(wizard.before("days")));
    }
    let picked: Vec<String> = form::values(&input, "availability")
        .into_iter()
        .filter(|value| wizard.offers.iter().any(|offer| &offer.value == value))
        .collect();
    if picked.is_empty() {
        let errors = Errors::from([(
            "availability".to_owned(),
            vec!["Pick at least one time you could host.".to_owned()],
        )]);
        return show_step(&request, &slug, &refused("days", input, errors));
    }
    state.availability = picked;
    write_state(&request, &slug, &state)?;
    show_step(&request, &slug, &step(wizard.after("days")))
}

fn check_details(
    wizard: &Wizard,
    fields: &[OrgField],
    tracks: &[Track],
    input: &Input,
) -> (Map<String, Value>, Vec<i64>, Errors) {
    let mut errors = Errors::new();
    let mut data: Map<String, Value> = check_fields("session", fields, input, &mut errors)
        .into_iter()
        .collect();
    for (key, limit) in [("title", 255), ("facilitator_name", 255), ("description", 0)] {
        let typed = form::text(input, key);
        if typed.is_empty() {
            errors.insert(key.to_owned(), vec![form::REQUIRED.to_owned()]);
        } else if limit > 0 && typed.chars().count() > limit {
            errors.insert(
                key.to_owned(),
                vec![format!(
                    "Ensure this value has at most {limit} characters (it has {}).",
                    typed.chars().count()
                )],
            );
        }
        data.insert(key.to_owned(), json!(typed));
    }
    let category = wizard.category.as_ref();
    let (min_limit, max_limit) = category.map_or((0, 0), |category| {
        (category.min_participants_limit, category.max_participants_limit)
    });
    match form::seats(&form::text(input, "participants_limit")) {
        Err(message) => drop(errors.insert("participants_limit".to_owned(), vec![message.to_owned()])),
        Ok(None) if min_limit > 0 => {
            drop(errors.insert("participants_limit".to_owned(), vec![form::REQUIRED.to_owned()]));
        }
        Ok(None) => {}
        Ok(Some(seats)) => {
            let floor = min_limit.max(0);
            if seats < floor {
                errors.insert(
                    "participants_limit".to_owned(),
                    vec![format!("Ensure this value is greater than or equal to {floor}.")],
                );
            } else if max_limit > 0 && seats > max_limit {
                errors.insert(
                    "participants_limit".to_owned(),
                    vec![format!("Ensure this value is less than or equal to {max_limit}.")],
                );
            } else if seats > 2_147_483_647 {
                errors.insert(
                    "participants_limit".to_owned(),
                    vec!["Ensure this value is less than or equal to 2147483647.".to_owned()],
                );
            }
            data.insert("participants_limit".to_owned(), json!(seats));
        }
    }
    let age = form::text(input, "min_age");
    if !age.is_empty() {
        match age.parse::<i64>() {
            Err(_) => drop(errors.insert("min_age".to_owned(), vec!["Enter a whole number.".to_owned()])),
            Ok(age) if age < 0 => drop(errors.insert(
                "min_age".to_owned(),
                vec!["Ensure this value is greater than or equal to 0.".to_owned()],
            )),
            Ok(age) if age > 80 => drop(errors.insert(
                "min_age".to_owned(),
                vec!["Ensure this value is less than or equal to 80.".to_owned()],
            )),
            Ok(age) => drop(data.insert("min_age".to_owned(), json!(age))),
        }
    }
    let durations = category.map_or_default(Category::durations);
    if !durations.is_empty() {
        let duration = form::text(input, "duration");
        if duration.is_empty() {
            errors.insert("duration".to_owned(), vec![form::REQUIRED.to_owned()]);
        } else if !durations.iter().any(|(known, _)| *known == duration) {
            errors.insert(
                "duration".to_owned(),
                vec![format!(
                    "Select a valid choice. {duration} is not one of the available choices."
                )],
            );
        }
        data.insert("duration".to_owned(), json!(duration));
    }
    let track_ids: Vec<i64> = form::values(input, "track_pks")
        .iter()
        .filter_map(|id| id.parse().ok())
        .filter(|id| tracks.iter().any(|track| track.id == *id))
        .collect();
    if !tracks.is_empty() && track_ids.is_empty() {
        errors.insert(
            "track_pks".to_owned(),
            vec!["Please select at least one track.".to_owned()],
        );
    }
    (
        data.into_iter().filter(|(_, value)| answered(value)).collect(),
        track_ids,
        errors,
    )
}

pub(crate) async fn details(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let (mut wizard, mut state, input) = match begin(&request, &slug).await? {
        Ok(begun) => begun,
        Err(response) => return Ok(response),
    };
    if let Err(message) = wizard.pick(&state) {
        return refuse(&wizard.context, message, propose_url(&slug));
    }
    if is_back(&input) {
        return show_step(&request, &slug, &step(wizard.before("details")));
    }
    let fields = wizard.session_fields().await?;
    let tracks = wizard.tracks().await?;
    let (data, track_ids, errors) = check_details(&wizard, &fields, &tracks, &input);
    if !errors.is_empty() {
        tracing::info!(event = %slug, fields = ?errors.keys().collect::<Vec<_>>(), "proposal details refused");
        return show_step(&request, &slug, &refused("details", input, errors));
    }
    state.session_data = data;
    state.track_pks = track_ids;
    write_state(&request, &slug, &state)?;
    show_step(&request, &slug, &step(wizard.after("details")))
}

pub(crate) async fn review(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let input: Input = request.parse()?;
    let to = if is_back(&input) { "details" } else { "review" };
    show_step(&request, &slug, &step(to))
}

// ---- the submit ----------------------------------------------------------------------------

async fn slug_taken(event_id: i64, slug: &str, table: &str) -> laravel::Result<bool> {
    let found = match table {
        "session" => {
            db::query!("SELECT COUNT(*) FROM session WHERE event_id = {event_id} AND slug = {slug}")
                .scalar::<i64>()
                .await?
        }
        _ => {
            db::query!("SELECT COUNT(*) FROM facilitator WHERE event_id = {event_id} AND slug = {slug}")
                .scalar::<i64>()
                .await?
        }
    };
    Ok(found.unwrap_or(0) > 0)
}

/// Django's `unique_slug`: the text's slug, else a random five-character suffix, eight tries.
async fn unique_slug(event_id: i64, text: &str, table: &str, fallback: &str) -> laravel::Result<String> {
    let base = Some(slugify(text))
        .filter(|slug| !slug.is_empty())
        .unwrap_or_else(|| fallback.to_owned());
    let mut slug = base.clone();
    for _ in 0..8 {
        if !slug_taken(event_id, &slug, table).await? {
            return Ok(slug);
        }
        let suffix = laravel::str::random(5).to_lowercase();
        slug = format!(
            "{}-{suffix}",
            base.chars()
                .take(SLUG_MAX_LENGTH.saturating_sub(6))
                .collect::<String>()
                .trim_end_matches('-')
        );
    }
    Err(laravel::abort(500))
}

/// Django's `ProposeSessionService.submit`: the session, its host, its answers, its times and
/// its tracks are written together or not at all.
async fn write_proposal(
    wizard: &Wizard,
    state: &State,
    fields: &[OrgField],
    tracks: &[Track],
) -> laravel::Result<String> {
    let data = &state.session_data;
    let text = |key: &str| match data.get(key) {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Number(number)) => number.to_string(),
        _ => String::new(),
    };
    let number = |key: &str| text(key).parse::<i64>().unwrap_or(0);
    let viewer = wizard.context.viewer.as_ref();
    let default_name = viewer.map_or_default(|viewer| display_name(&viewer.name, &viewer.email));
    let typed_name = data
        .get("facilitator_name")
        .and_then(Value::as_str)
        .map_or(default_name, str::to_owned);
    // Stored host labels must not be raw emails either.
    let host = Some(display_name(&typed_name, &typed_name))
        .filter(|name| !name.is_empty())
        .unwrap_or(typed_name);
    let title = text("title");
    let event_id = wizard.event.id;
    let session_slug = unique_slug(event_id, &title, "session", "session").await?;
    let host_slug = unique_slug(event_id, &host, "facilitator", "facilitator").await?;
    let now = stored(laravel::now().timestamp());
    let user_id = viewer.map(|viewer| viewer.id);
    let category_id = wizard.category.as_ref().map(|category| category.id);
    let (description, duration) = (text("description"), text("duration"));
    let (limit, min_age) = (number("participants_limit"), number("min_age"));
    let contact = state.contact_email.clone().unwrap_or_default();
    let language = match wizard.context.locale {
        Locale::En => "en",
        Locale::Pl => "pl",
    };
    let offered: Vec<&Offer> = wizard
        .offers
        .iter()
        .filter(|offer| state.availability.contains(&offer.value))
        .collect();
    let session_answers: Vec<(String, String)> = fields
        .iter()
        .filter_map(|field| {
            let value = data
                .get(&format!("session_{}", field.slug))
                .filter(|value| answered(value))?;
            Some((field.slug.clone(), value.to_string()))
        })
        .collect();
    let personal_answers: Vec<(String, String)> = wizard
        .personal
        .iter()
        .filter_map(|field| {
            let value = state
                .personal_data
                .get(&format!("personal_{}", field.slug))
                .filter(|value| answered(value))?;
            Some((field.slug.clone(), value.to_string()))
        })
        .collect();
    let track_ids: Vec<i64> = state
        .track_pks
        .iter()
        .copied()
        .filter(|id| tracks.iter().any(|track| track.id == *id))
        .collect();
    let discord = wizard
        .personal
        .iter()
        .find(|field| field.field_type == "discord")
        .and_then(|field| {
            state
                .personal_data
                .get(&format!("personal_{}", field.slug))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|handle| !handle.is_empty() && handle.len() <= 32)
                .map(str::to_owned)
        });
    db::transaction(async |tx| {
        let existing: Option<i64> = match user_id {
            Some(user_id) => db::query!(tx, "SELECT id FROM facilitator WHERE user_id = {user_id} AND event_id = {event_id} AND deleted_at IS NULL ORDER BY id LIMIT 1")
                .scalar::<i64>()
                .await?,
            None => None,
        };
        let facilitator_id = match existing {
            Some(id) => id,
            None => db::query!(
                tx,
                "INSERT INTO facilitator (display_name, slug, event_id, user_id, accreditation_type, internal_comment,
                     organizer_id, ident, guild_id, is_collective, deleted_at)
                 VALUES ({host}, {host_slug}, {event_id}, {user_id}, 'none', '', NULL, '', NULL, 0, NULL) RETURNING id"
            )
            .insert_returning_id()
            .await?
            .ok_or_else(|| laravel::abort(500))?,
        };
        let session_id = db::query!(
            tx,
            "INSERT INTO session (title, slug, description, creation_time, modification_time, participants_limit, min_age,
                 category_id, presenter_id, status, contact_email, duration, cover_image, deleted_at, event_id, ident,
                 cover_image_original_name, facilitator_name, schedule_confirmed, acceptance_mailed_at, contact_language)
             VALUES ({title}, {session_slug}, {description}, {now}, {now}, {limit}, {min_age}, {category_id}, {user_id},
                 'pending', {contact}, {duration}, '', NULL, {event_id}, '', '', {host}, 0, NULL, {language}) RETURNING id"
        )
        .insert_returning_id()
        .await?
        .ok_or_else(|| laravel::abort(500))?;
        db::query!(tx, "INSERT INTO session_facilitators (session_id, facilitator_id) VALUES ({session_id}, {facilitator_id})")
            .insert()
            .await?;
        for offer in &offered {
            match (offer.slot, offer.part) {
                (Some(slot), _) => {
                    db::query!(tx, "INSERT INTO session_time_slots (session_id, timeslot_id) VALUES ({session_id}, {slot})").insert().await?;
                }
                (None, Some(part)) => {
                    let day = offer.day.to_string();
                    db::query!(tx, "INSERT INTO session_availability (day, part, session_id) VALUES ({day}, {part}, {session_id})")
                        .insert()
                        .await?;
                }
                (None, None) => {}
            }
        }
        for (field_slug, value) in &session_answers {
            db::query!(
                tx,
                "INSERT INTO session_field_value (creation_time, modification_time, field_id, session_id, value)
                 SELECT {now}, {now}, id, {session_id}, {value} FROM session_field WHERE event_id = {event_id} AND slug = {field_slug}"
            )
            .insert()
            .await?;
        }
        for (field_slug, value) in &personal_answers {
            db::query!(
                tx,
                "DELETE FROM personal_data_field_value WHERE facilitator_id = {facilitator_id} AND event_id = {event_id}
                   AND field_id = (SELECT id FROM personal_data_field WHERE event_id = {event_id} AND slug = {field_slug})"
            )
            .delete()
            .await?;
            db::query!(
                tx,
                "INSERT INTO personal_data_field_value (value, creation_time, modification_time, event_id, field_id, facilitator_id)
                 SELECT {value}, {now}, {now}, {event_id}, id, {facilitator_id} FROM personal_data_field
                 WHERE event_id = {event_id} AND slug = {field_slug}"
            )
            .insert()
            .await?;
        }
        for track_id in &track_ids {
            db::query!(tx, "INSERT INTO session_tracks (session_id, track_id) VALUES ({session_id}, {track_id})").insert().await?;
        }
        // A handle typed here saves the proposer typing it next time.
        if let (Some(user_id), Some(handle)) = (user_id, &discord) {
            let filled = db::query!(tx, "UPDATE user SET discord_username = {handle} WHERE id = {user_id} AND discord_username = ''")
                .update()
                .await?;
            if filled > 0 {
                tracing::info!(event_id, user_id, "proposal filled the user's Discord handle");
            }
        }
        tracing::info!(event_id, session_id, anonymous = user_id.is_none(), "session proposed");
        Ok(())
    })
    .await?;
    Ok(title)
}

pub(crate) async fn submit(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let mut wizard = match Wizard::load(&request, &slug).await? {
        Ok(wizard) => wizard,
        Err(response) => return Ok(response),
    };
    let mut state = read_state(&request, &slug)?;
    if let Err(message) = wizard.pick(&state) {
        return refuse(&wizard.context, message, propose_url(&slug));
    }
    if !state.session_data.get("title").is_some_and(answered) {
        return refuse(
            &wizard.context,
            "Missing session details. Please start over.",
            propose_url(&slug),
        );
    }
    if wizard.context.viewer.is_none() {
        // Django's `check_rate_limit`: one anonymous proposal per client and event in the window.
        let key = format!("proposal_rate:{}:{}", wizard.event.id, client_ip(&request));
        if laravel::rate_limit::attempt(&key, Limit::per(1, PROPOSAL_RATE_LIMIT_SECONDS.seconds()))
            .await?
            .is_err()
        {
            tracing::info!(event = wizard.event.id, "anonymous proposal refused by the rate limit");
            return refuse(
                &wizard.context,
                "Please wait before submitting another proposal.",
                propose_url(&slug),
            );
        }
    }
    wizard.imply(&mut state);
    let fields = wizard.session_fields().await?;
    let tracks = wizard.tracks().await?;
    let title = write_proposal(&wizard, &state, &fields, &tracks).await?;
    request.session()?.forget(&session_key(&slug));
    let message = wizard
        .t("Session proposal '{}' submitted successfully!")
        .replace("{}", &title);
    inertia::flash("success", message)?;
    Ok(Redirect::to(format!("/event/{slug}/")).into_response())
}

/// Django's `PROPOSAL_RATE_LIMIT_SECONDS`.
const PROPOSAL_RATE_LIMIT_SECONDS: i64 = 300;

/// Django's `get_client_ip`: Cloudflare's `CF-Connecting-IP`, else the rightmost
/// `X-Forwarded-For` entry (the one our own proxy appended), else the peer; the first that
/// parses as an address wins.
fn client_ip(request: &Request) -> String {
    let parsed = |value: &str| value.trim().parse::<std::net::IpAddr>().ok();
    request
        .header("cf-connecting-ip")
        .and_then(parsed)
        .or_else(|| {
            request
                .header("x-forwarded-for")
                .and_then(|list| list.rsplit(',').next())
                .and_then(parsed)
        })
        .unwrap_or_else(|| request.ip())
        .to_string()
}
