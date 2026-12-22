//! What each step shows.

use std::collections::BTreeMap;

use laravel::db;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::time::civil::Date;
use laravel::time::tz::TimeZone;
use serde_json::{Map, Value, json};

use crate::http::context::Locale;
use crate::http::handlers::event::duration_label;
use crate::http::handlers::propose::offers::Offer;
use crate::http::handlers::propose::wizard::{
    Category, LOGIN_URL, Shown, State, Wizard, propose_url, refuse, write_state,
};
use crate::http::shell::{display_name, set_title, shell};
use crate::propose_form::{self as form, Errors, Input, OrgField, answered, unfold};
use crate::{dates, markdown, uploads};

pub(super) const REUSABLE_SESSIONS_LIMIT: i64 = 5;

// ---- the page ------------------------------------------------------------------------------

pub(super) fn translate_errors(locale: Locale, errors: &[String]) -> Vec<String> {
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
pub(super) fn descriptor(
    wizard: &Wizard,
    prefix: &str,
    field: &OrgField,
    answer: &(Value, String),
    errors: &Errors,
) -> Value {
    let (value, custom) = answer;
    let key = format!("{prefix}_{}", field.slug);
    let locale = wizard.context.locale;
    json!({
        "key": key,
        "name": field.name,
        "question": field.question,
        "fieldType": field.field_type,
        "isMultiple": field.answers.multiple,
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
pub(super) fn field_values(
    field: &OrgField,
    prefix: &str,
    typed: Option<&Input>,
    stored: &Map<String, Value>,
) -> (Value, String) {
    let key = format!("{prefix}_{}", field.slug);
    typed.map_or_else(
        || unfold(field, stored.get(&key)),
        |typed| typed_values(field, &key, typed),
    )
}

pub(super) fn typed_values(field: &OrgField, key: &str, typed: &Input) -> (Value, String) {
    let value = match field.field_type.as_str() {
        "select" if field.answers.multiple => json!(form::values(typed, key)),
        "checkbox" => json!(!form::text(typed, key).is_empty()),
        _ => json!(form::text(typed, key)),
    };
    (value, form::text(typed, &format!("{key}_custom")))
}

pub(super) fn days(offers: &[&Offer], selected: &[String], locale: Locale, zone: &TimeZone) -> Vec<Value> {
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

pub(super) async fn step_props(wizard: &Wizard, at: &str, shown: &Shown, state: &State) -> laravel::Result<Value> {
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
        "details" => details_props(wizard, shown, state).await?,
        _ => review_props(wizard, state).await?,
    })
}

pub(super) async fn saved_personal_data(wizard: &Wizard) -> laravel::Result<Map<String, Value>> {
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
        "SELECT f.slug AS slug, CAST(v.value AS TEXT) AS value FROM personal_data_field_value v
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
pub(super) async fn reusable(wizard: &Wizard, fields: &[OrgField], with_duration: bool) -> laravel::Result<Vec<Value>> {
    let Some(viewer) = &wizard.context.viewer else {
        return Ok(Vec::new());
    };
    let (user_id, sphere_id, event_id) = (viewer.id, wizard.context.sphere.id, wizard.event.id);
    let earlier: Vec<Earlier> = db::query!(
        "SELECT id, title, event_name, description, participants_limit, min_age, duration, presented FROM (
           SELECT s.id AS id, s.title AS title, e.name AS event_name, s.description AS description,
                  s.participants_limit AS participants_limit, s.min_age AS min_age, s.duration AS duration,
                  COALESCE(s.presenter_id = {user_id}, FALSE) AS presented, e.start_time AS starts, s.creation_time AS created,
                  ROW_NUMBER() OVER (PARTITION BY LOWER(TRIM(s.title)) ORDER BY e.start_time DESC, s.creation_time DESC) AS title_rank
           FROM session s JOIN event e ON e.id = s.event_id
           WHERE e.sphere_id = {sphere_id} AND s.event_id <> {event_id} AND s.deleted_at IS NULL
             AND e.deleted_at IS NULL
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
    let ids: Vec<i64> = earlier.iter().map(|session| session.id).collect();
    let answers: Vec<EarlierAnswer> = db::query!(
        "SELECT v.session_id AS session_id, f.slug AS slug, f.is_public AS is_public, CAST(v.value AS TEXT) AS value
         FROM session_field_value v JOIN session_field f ON f.id = v.field_id
         WHERE v.session_id IN ({...ids})"
    )
    .select_as()
    .await?;
    Ok(earlier
        .into_iter()
        .map(|session| {
            let values = lent_values(&session, &answers, fields, with_duration);
            json!({ "id": session.id, "title": session.title, "eventName": session.event_name, "values": values })
        })
        .collect())
}

#[derive(db::FromRow)]
pub(super) struct Earlier {
    pub(super) id: i64,
    pub(super) title: String,
    event_name: String,
    pub(super) description: String,
    participants_limit: i64,
    pub(super) min_age: i64,
    pub(super) duration: String,
    presented: bool,
}

#[derive(db::FromRow)]
pub(super) struct EarlierAnswer {
    pub(super) session_id: i64,
    pub(super) slug: String,
    pub(super) is_public: bool,
    pub(super) value: String,
}

/// The form values an earlier session lends a new proposal, keyed as the details step posts them.
pub(super) fn lent_values(
    session: &Earlier,
    answers: &[EarlierAnswer],
    fields: &[OrgField],
    with_duration: bool,
) -> Map<String, Value> {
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
        values.insert(key.clone(), value);
        if field.offers_custom() {
            values.insert(format!("{key}_custom"), json!(custom));
        }
    }
    values
}

/// The seats input's placeholder (the category's range) and whether a limit is required.
pub(super) fn seats_hint(wizard: &Wizard) -> (String, bool) {
    let (min_limit, max_limit) = wizard.category.as_ref().map_or((0, 0), |category| {
        (category.min_participants_limit, category.max_participants_limit)
    });
    let placeholder = if max_limit > 0 {
        format!("{min_limit}–{max_limit}")
    } else if min_limit > 0 {
        format!("{min_limit}+")
    } else {
        wizard.t("no sign-up")
    };
    (placeholder, min_limit > 0)
}

/// The event's tracks, each checked as typed on the details step or as last saved.
pub(super) async fn track_choices(
    wizard: &Wizard,
    typed: Option<&Input>,
    state: &State,
) -> laravel::Result<Vec<Value>> {
    let selected: Vec<i64> = typed.map_or_else(
        || state.track_pks.clone(),
        |typed| {
            form::values(typed, "track_pks")
                .iter()
                .filter_map(|id| id.parse().ok())
                .collect()
        },
    );
    Ok(wizard
        .tracks()
        .await?
        .into_iter()
        .map(|track| json!({ "id": track.id, "name": track.name, "checked": selected.contains(&track.id) }))
        .collect())
}

pub(super) async fn details_props(wizard: &Wizard, shown: &Shown, state: &State) -> laravel::Result<Value> {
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
    let (placeholder, seats_required) = seats_hint(wizard);
    let durations = wizard.category.as_ref().map_or_default(Category::durations);
    let tracks = track_choices(wizard, typed, state).await?;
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
        "seats": { "placeholder": placeholder, "required": seats_required },
        "durations": durations.iter().map(|(option, label)| json!({ "value": option, "label": label })).collect::<Vec<_>>(),
        "publicFields": descriptors.iter().filter(|(public, _)| *public).map(|(_, value)| value).collect::<Vec<_>>(),
        "privateFields": descriptors.iter().filter(|(public, _)| !*public).map(|(_, value)| value).collect::<Vec<_>>(),
        "tracks": tracks,
        "cover": {
            "url": state.cover_image_temp.as_ref().filter(|path| uploads::may_exist(path))
                .map(|path| uploads::url(path)),
            "name": state.cover_image_temp_name.clone().unwrap_or_default(),
            "error": errors.get("cover_image").and_then(|problems| problems.first())
                .map(|problem| locale.t(problem)),
        },
        "trackError": errors_of("track_pks").into_iter().next(),
        "reusable": reusable(wizard, &fields, !durations.is_empty()).await?,
    }))
}

pub(super) async fn review_props(wizard: &Wizard, state: &State) -> laravel::Result<Value> {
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

pub(super) async fn render(
    mut wizard: Wizard,
    request: &Request,
    shown: Shown,
    mut state: State,
) -> laravel::Result<Response> {
    // NOTE: Django asks for the category only from the steps after it, so the first visit
    // and the personal and category steps render without one.
    let needs_category = state.category_id.is_some() || !matches!(shown.step.as_str(), "" | "personal" | "category");
    if let Err(message) = wizard.pick(&state)
        && needs_category
    {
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
    let data = step_props(&wizard, &at, &shown, &state).await?;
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
