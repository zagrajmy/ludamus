//! The panel's proposal form (Django's `ProposalFormPageView`): create a proposal by hand
//! or edit one, with the category's durations, hour and minute steppers, the facilitator
//! and track pickers. Every id the form posts is scoped to the panel's event, and an edit
//! leaves the content-change-log row Django's `SessionContentEditService` writes.

use crate::write;
use laravel::db;
use laravel::http::{Redirect, UploadedFile};
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::time::SignedDuration;
use laravel::validation::InvalidInput;
use serde::Serialize;
use serde_json::{Value, json};
use ts_rs::TS;

use crate::http::context::parse_stored;
use crate::http::context::stored;
use crate::http::handlers::enroll;
use crate::http::handlers::event::duration_label;
use crate::http::handlers::panel_event_settings::{checked, media_url};
use crate::http::handlers::panel_proposal_answers as answers;
use crate::http::handlers::panel_proposal_extras as extras;
use crate::http::panel::{Named, Panel, panel, safe_next};
use crate::http::shell::encode_next;
use crate::import::session::{NewSession, insert_session};
use crate::propose_form::{Errors, Input, is_email};
use crate::stamp::Stamp;
use crate::uploads;

const CUSTOM_DURATION: &str = "custom";
const MAX_DURATION_HOURS: i64 = 23;
const MAX_DURATION_MINUTES: i64 = 59;
const MINUTES_PER_HOUR: i64 = 60;
const MAX_STORED_PARTICIPANTS_LIMIT: i64 = 2_147_483_647;
/// The table's check on a minimum age: 0 to 80.
const MAX_MIN_AGE: i64 = 80;
const TEXT_MAX_LENGTH: usize = 255;
const NON_FIELD: &str = "form";

/// Reads `digits` (one to four) and then `unit` with one of its spellings.
fn duration_part<'a>(text: &'a str, unit: char, suffixes: &[&str]) -> Option<(i64, &'a str)> {
    let digits = text.chars().take_while(char::is_ascii_digit).count();
    if !(1..=4).contains(&digits) {
        return None;
    }
    let (number, rest) = text.split_at_checked(digits)?;
    let rest = rest.trim_start().strip_prefix(unit)?;
    let rest = suffixes
        .iter()
        .find_map(|suffix| rest.strip_prefix(suffix))
        .unwrap_or(rest);
    Some((number.parse().ok()?, rest))
}

/// Django's `normalize_duration`: `PT1H30M`, `1h 30min`, `90 minutes` and the like as the
/// canonical ISO form, or the empty string for anything else.
pub(crate) fn normalize_duration(text: &str) -> String {
    let lowered = text.trim().to_lowercase();
    let mut rest = lowered.as_str();
    rest = rest.strip_prefix('p').unwrap_or(rest);
    rest = rest.strip_prefix('t').unwrap_or(rest).trim_start();
    let (hours, after) = duration_part(rest, 'h', &["ours", "our", "rs", "r"]).unwrap_or((0, rest));
    let after = after.trim_start();
    let (minutes, after) = duration_part(after, 'm', &["inutes", "inute", "ins", "in"]).unwrap_or((0, after));
    if !after.is_empty() {
        return String::new();
    }
    build_duration(hours, minutes)
}

#[derive(Serialize, TS)]
#[ts(export)]
struct DurationChoice {
    value: String,
    label: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct CategoryOption {
    id: i64,
    name: String,
    durations: Vec<DurationChoice>,
}

#[derive(db::FromRow)]
struct CategoryRow {
    id: i64,
    name: String,
    durations: String,
}

/// The durations a category offers, labelled; ones that do not parse are left out.
fn offered(durations: &str) -> Vec<DurationChoice> {
    serde_json::from_str::<Vec<String>>(durations)
        .unwrap_or_default()
        .into_iter()
        .filter_map(|value| {
            let label = duration_label(&value);
            (!label.is_empty()).then_some(DurationChoice { value, label })
        })
        .collect()
}

async fn categories(event_id: i64) -> laravel::Result<Vec<CategoryOption>> {
    let rows: Vec<CategoryRow> =
        db::query!("SELECT id, name, CAST(durations AS TEXT) AS durations FROM proposal_category WHERE event_id = {event_id} ORDER BY name, id")
            .select_as()
            .await?;
    Ok(rows
        .into_iter()
        .map(|row| CategoryOption {
            durations: offered(&row.durations),
            id: row.id,
            name: row.name,
        })
        .collect())
}

async fn facilitators(event_id: i64) -> laravel::Result<Vec<Named>> {
    db::query!(
        "SELECT id, display_name AS name FROM facilitator
         WHERE event_id = {event_id} AND deleted_at IS NULL ORDER BY display_name, id"
    )
    .select_as()
    .await
}

async fn tracks(event_id: i64) -> laravel::Result<Vec<Named>> {
    db::query!("SELECT id, name FROM track WHERE event_id = {event_id} ORDER BY name, id")
        .select_as()
        .await
}

pub(crate) fn parse_duration(iso: &str) -> (i64, i64) {
    let Some(rest) = iso.strip_prefix("PT") else {
        return (0, 0);
    };
    let (hours, rest) = match rest.split_once('H') {
        Some((hours, rest)) => (hours.parse::<i64>().unwrap_or(0), rest),
        None => (0, rest),
    };
    let minutes = rest
        .strip_suffix('M')
        .and_then(|minutes| minutes.parse::<i64>().ok())
        .unwrap_or(0);
    (hours, minutes)
}

/// Django's `build_duration`: minutes carry into hours, nothing at all is the empty string.
pub(crate) fn build_duration(hours: i64, minutes: i64) -> String {
    let hours = hours.saturating_add(minutes.div_euclid(MINUTES_PER_HOUR));
    let minutes = minutes.rem_euclid(MINUTES_PER_HOUR);
    if hours == 0 && minutes == 0 {
        return String::new();
    }
    let hours = if hours > 0 { format!("{hours}H") } else { String::new() };
    let minutes = if minutes > 0 {
        format!("{minutes}M")
    } else {
        String::new()
    };
    format!("PT{hours}{minutes}")
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ProposalFormValues")]
struct Values {
    title: String,
    category_id: String,
    facilitator_name: String,
    contact_email: String,
    description: String,
    min_age: String,
    participants_limit: String,
    duration: String,
    duration_hours: String,
    duration_minutes: String,
    facilitator_ids: Vec<i64>,
    track_ids: Vec<i64>,
    cover_url: Option<String>,
    cover_name: String,
}

fn blank_zero(value: i64) -> String {
    if value == 0 { String::new() } else { value.to_string() }
}

#[derive(db::FromRow)]
struct SessionRow {
    id: i64,
    title: String,
    category_id: Option<i64>,
    facilitator_name: String,
    contact_email: String,
    description: String,
    min_age: i64,
    participants_limit: i64,
    duration: String,
    cover_image: String,
    cover_image_original_name: String,
}

async fn session(event_id: i64, proposal_id: i64) -> laravel::Result<Option<SessionRow>> {
    db::query!(
        "SELECT id, title, category_id, facilitator_name, contact_email, description, min_age,
                participants_limit, duration, cover_image, cover_image_original_name
         FROM session WHERE id = {proposal_id} AND event_id = {event_id} AND deleted_at IS NULL"
    )
    .select_one_as()
    .await
}

async fn assigned(session_id: i64, event_id: i64) -> laravel::Result<(Vec<i64>, Vec<i64>)> {
    let facilitator_ids = db::query!(
        "SELECT f.id FROM session_facilitators sf JOIN facilitator f ON f.id = sf.facilitator_id
         WHERE sf.session_id = {session_id} AND f.event_id = {event_id} AND f.deleted_at IS NULL"
    )
    .select_as::<(i64,)>()
    .await?
    .into_iter()
    .map(|(id,)| id)
    .collect();
    let track_ids = db::query!(
        "SELECT t.id FROM session_tracks st JOIN track t ON t.id = st.track_id
         WHERE st.session_id = {session_id} AND t.event_id = {event_id}"
    )
    .select_as::<(i64,)>()
    .await?
    .into_iter()
    .map(|(id,)| id)
    .collect();
    Ok((facilitator_ids, track_ids))
}

/// Django's `_duration_initial`: a stored duration the category does not offer comes back
/// as "Custom" with its hours and minutes filled in.
fn duration_values(duration: &str, category: Option<&CategoryOption>) -> (String, String, String) {
    let presets: Vec<&str> =
        category.map_or_default(|category| category.durations.iter().map(|choice| choice.value.as_str()).collect());
    if !duration.is_empty() && presets.contains(&duration) {
        return (duration.to_owned(), String::new(), String::new());
    }
    let (hours, minutes) = parse_duration(duration);
    let selected = if duration.is_empty() || presets.is_empty() {
        String::new()
    } else {
        CUSTOM_DURATION.to_owned()
    };
    (selected, blank_zero(hours), blank_zero(minutes))
}

/// A new proposal's form: nothing typed, the event's first category picked.
fn blank(categories: &[CategoryOption]) -> Values {
    Values {
        title: String::new(),
        category_id: categories.first().map_or_default(|category| category.id.to_string()),
        facilitator_name: String::new(),
        contact_email: String::new(),
        description: String::new(),
        min_age: String::new(),
        participants_limit: String::new(),
        duration: String::new(),
        duration_hours: String::new(),
        duration_minutes: String::new(),
        facilitator_ids: Vec::new(),
        track_ids: Vec::new(),
        cover_url: None,
        cover_name: String::new(),
    }
}

async fn render(panel: &Panel, proposal: Option<(SessionRow, String)>, cancel: String) -> laravel::Result<Response> {
    let event_id = panel.event.id;
    let answers = answers::shown(panel.context.locale, event_id, proposal.as_ref().map(|(row, _)| row.id)).await?;
    let categories = categories(event_id).await?;
    let facilitators = facilitators(event_id).await?;
    let tracks = tracks(event_id).await?;
    let proposal_id = proposal.as_ref().map(|(row, _)| row.id);
    let availability = extras::days(panel, proposal_id).await?;
    let personal_data = extras::cards(panel, proposal_id).await?;
    let (values, saved) = match proposal {
        None => (blank(&categories), None),
        Some((row, next)) => {
            let category = categories.iter().find(|category| Some(category.id) == row.category_id);
            let (duration, duration_hours, duration_minutes) = duration_values(&row.duration, category);
            let (facilitator_ids, track_ids) = assigned(row.id, event_id).await?;
            (
                Values {
                    category_id: row.category_id.map_or_default(|id| id.to_string()),
                    facilitator_name: row.facilitator_name,
                    contact_email: row.contact_email,
                    description: row.description,
                    min_age: blank_zero(row.min_age),
                    participants_limit: blank_zero(row.participants_limit),
                    duration,
                    duration_hours,
                    duration_minutes,
                    facilitator_ids,
                    track_ids,
                    cover_url: media_url(&row.cover_image),
                    cover_name: row.cover_image_original_name,
                    title: row.title.clone(),
                },
                Some(json!({ "id": row.id, "title": row.title, "next": next })),
            )
        }
    };
    let title = if saved.is_some() {
        panel.t("Edit Proposal")
    } else {
        panel.t("New Proposal")
    };
    panel.set_title_text(&title);
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render(
        "Panel/ProposalForm",
        props! {
            shell,
            chrome,
            proposal => saved,
            values,
            categories,
            facilitators,
            tracks,
            answers,
            availability,
            personalData => personal_data,
            cancel,
            maxHours => MAX_DURATION_HOURS,
            maxMinutes => MAX_DURATION_MINUTES,
        },
    )
    .into_response())
}

fn not_found(panel: &Panel) -> laravel::Result<Response> {
    inertia::flash("error", panel.t("Proposal not found."))?;
    Ok(Redirect::to(panel.url("proposals/")).into_response())
}

/// Django's `proposal_detail_url`: the detail page, still carrying the list's `next`.
fn detail_url(panel: &Panel, proposal_id: i64, next: &str) -> String {
    let detail = panel.url(&format!("proposals/{proposal_id}/"));
    if next.is_empty() {
        detail
    } else {
        format!("{detail}?next={}", encode_next(next))
    }
}

pub(crate) async fn create(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let cancel = safe_next(&request, panel.url("proposals/"));
    render(&panel, None, cancel).await
}

pub(crate) async fn edit(
    Params((slug, proposal_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let Some(row) = session(panel.event.id, proposal_id).await? else {
        return not_found(&panel);
    };
    let next = safe_next(&request, String::new());
    let cancel = detail_url(&panel, row.id, &next);
    render(&panel, Some((row, next)), cancel).await
}

/// NOTE: read through `request.validate()`, the only reader that carries uploaded files;
/// `panel!` has already checked who may submit it.
#[derive(serde::Deserialize, laravel::validation::Validate)]
#[validate(anyone)]
pub(crate) struct ProposalInput {
    title: Option<String>,
    category_id: Option<String>,
    facilitator_name: Option<String>,
    contact_email: Option<String>,
    description: Option<String>,
    min_age: Option<String>,
    participants_limit: Option<String>,
    duration: Option<String>,
    duration_hours: Option<String>,
    duration_minutes: Option<String>,
    #[serde(default)]
    facilitator_ids: Vec<String>,
    #[serde(default)]
    track_ids: Vec<String>,
    #[serde(default)]
    remove_field_ids: Vec<String>,
    next: Option<String>,
    cover_image: Option<UploadedFile>,
    #[serde(rename = "cover_image-clear")]
    cover_image_clear: Option<String>,
}

/// The form once Django's `SessionEditForm` has cleaned it.
struct Cleaned {
    title: String,
    category_id: Option<i64>,
    facilitator_name: String,
    contact_email: String,
    description: String,
    min_age: i64,
    participants_limit: i64,
    duration: String,
    facilitator_ids: Vec<i64>,
    track_ids: Vec<i64>,
    cover: Option<(String, String)>,
    // The category's session-field answers by field id, and the answers to remove.
    answers: Vec<(i64, Value)>,
    removed: Vec<i64>,
}

fn required_text(panel: &Panel, errors: &mut InvalidInput, field: &str, value: Option<&str>, missing: &str) -> String {
    let value = value.unwrap_or_default().trim().to_owned();
    if value.is_empty() {
        errors.add(field, panel.t(missing));
    } else if value.chars().count() > TEXT_MAX_LENGTH {
        let message = panel
            .t("Ensure this value has at most %(limit_value)d characters (it has %(show_value)d).")
            .replace("%(limit_value)d", &TEXT_MAX_LENGTH.to_string())
            .replace("%(show_value)d", &value.chars().count().to_string());
        errors.add(field, message);
    }
    value
}

/// Django's `IntegerField(min_value=0, max_value=maximum)`: blank is zero.
fn whole_number(panel: &Panel, errors: &mut InvalidInput, field: &str, value: Option<&str>, maximum: i64) -> i64 {
    let typed = value.unwrap_or_default().trim();
    if typed.is_empty() {
        return 0;
    }
    let Ok(number) = typed.parse::<i64>() else {
        errors.add(field, panel.t("Enter a whole number."));
        return 0;
    };
    if number < 0 {
        let message = panel
            .t("Ensure this value is greater than or equal to %(limit_value)s.")
            .replace("%(limit_value)s", "0");
        errors.add(field, message);
        return 0;
    }
    if number > maximum {
        let message = if maximum == MAX_STORED_PARTICIPANTS_LIMIT {
            panel.t("Enter a smaller number.")
        } else {
            panel
                .t("Ensure this value is less than or equal to %(limit_value)s.")
                .replace("%(limit_value)s", &maximum.to_string())
        };
        errors.add(field, message);
        return 0;
    }
    number
}

/// The posted ids that name one of `owned`; anything else is dropped, as Django drops it.
fn owned_ids(posted: &[String], owned: &[Named]) -> Vec<i64> {
    let mut ids: Vec<i64> = posted
        .iter()
        .filter_map(|id| id.trim().parse::<i64>().ok())
        .filter(|id| owned.iter().any(|item| item.id == *id))
        .collect();
    ids.sort_unstable();
    ids.dedup();
    ids
}

fn clean_category<'a>(
    panel: &Panel,
    errors: &mut InvalidInput,
    categories: &'a [CategoryOption],
    typed: Option<&str>,
) -> Option<&'a CategoryOption> {
    if categories.is_empty() {
        return None;
    }
    let typed = typed.map_or_default(str::trim);
    if typed.is_empty() {
        errors.add("category_id", panel.t("Please select a category."));
        return None;
    }
    let found = typed
        .parse::<i64>()
        .ok()
        .and_then(|id| categories.iter().find(|category| category.id == id));
    if found.is_none() {
        errors.add("category_id", panel.t("Invalid category selection."));
    }
    found
}

/// Django's `SessionEditForm.clean`: a preset, or the steppers when "Custom" is picked or
/// the category offers no presets.
fn clean_duration(
    panel: &Panel,
    errors: &mut InvalidInput,
    category: Option<&CategoryOption>,
    input: &ProposalInput,
) -> String {
    let hours = whole_number(
        panel,
        errors,
        "duration_hours",
        input.duration_hours.as_deref(),
        MAX_DURATION_HOURS,
    );
    let minutes = whole_number(
        panel,
        errors,
        "duration_minutes",
        input.duration_minutes.as_deref(),
        MAX_DURATION_MINUTES,
    );
    let presets = category
        .map(|category| &category.durations)
        .filter(|durations| !durations.is_empty());
    let picked = input.duration.clone().unwrap_or_default();
    match presets {
        None => build_duration(hours, minutes),
        Some(_) if picked == CUSTOM_DURATION => {
            let built = build_duration(hours, minutes);
            if built.is_empty() {
                errors.add("duration", panel.t("Enter how long the session lasts."));
            }
            built
        }
        Some(_) if picked.is_empty() => String::new(),
        Some(durations) => {
            if !durations.iter().any(|choice| choice.value == picked) {
                let message = panel
                    .t("Select a valid choice. %(value)s is not one of the available choices.")
                    .replace("%(value)s", &picked);
                errors.add("duration", message);
            }
            picked
        }
    }
}

async fn clean(panel: &Panel, input: ProposalInput, typed: &Input) -> laravel::Result<Result<Cleaned, InvalidInput>> {
    let event_id = panel.event.id;
    let categories = categories(event_id).await?;
    let mut errors = InvalidInput::new();
    let title = required_text(
        panel,
        &mut errors,
        "title",
        input.title.as_deref(),
        "Title is required.",
    );
    let facilitator_name = required_text(
        panel,
        &mut errors,
        "facilitator_name",
        input.facilitator_name.as_deref(),
        "Presenter name is required.",
    );
    let category = clean_category(panel, &mut errors, &categories, input.category_id.as_deref());
    let contact_email = input.contact_email.as_deref().unwrap_or_default().trim().to_owned();
    if !contact_email.is_empty() && !is_email(&contact_email) {
        errors.add("contact_email", panel.t("Enter a valid email address."));
    }
    let participants_limit = whole_number(
        panel,
        &mut errors,
        "participants_limit",
        input.participants_limit.as_deref(),
        MAX_STORED_PARTICIPANTS_LIMIT,
    );
    let min_age = whole_number(panel, &mut errors, "min_age", input.min_age.as_deref(), MAX_MIN_AGE);
    let duration = clean_duration(panel, &mut errors, category, &input);
    let fields = answers::asked_by(event_id, category.map(|category| category.id)).await?;
    let mut refused = Errors::new();
    let given = answers::check(&fields, typed, &mut refused);
    for (key, message) in answers::refusals(panel.context.locale, &fields, typed, &refused) {
        errors.add(&key, message);
    }
    let facilitator_ids = owned_ids(&input.facilitator_ids, &facilitators(event_id).await?);
    let track_ids = owned_ids(&input.track_ids, &tracks(event_id).await?);
    let upload = (input.cover_image.as_ref(), checked(input.cover_image_clear.as_deref()));
    let cover = uploads::file_change(
        panel.context.locale,
        &mut errors,
        ("cover_image", "sessions"),
        upload,
        uploads::check_image,
    )
    .await?;
    if !errors.is_empty() {
        return Ok(Err(errors));
    }
    Ok(Ok(Cleaned {
        title,
        category_id: category.map(|category| category.id),
        facilitator_name,
        contact_email,
        description: input.description.unwrap_or_default(),
        min_age,
        participants_limit,
        duration,
        facilitator_ids,
        track_ids,
        cover,
        answers: given,
        removed: input
            .remove_field_ids
            .iter()
            .filter_map(|id| id.trim().parse::<i64>().ok())
            .collect(),
    }))
}

pub(crate) async fn store(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let input: ProposalInput = request.validate().await?;
    let typed: Input = request.parse()?;
    let cleaned = match clean(&panel, input, &typed).await? {
        Ok(cleaned) if cleaned.facilitator_ids.is_empty() => {
            let mut errors = InvalidInput::new();
            errors.add(NON_FIELD, panel.t("Please select at least one facilitator."));
            return Err(errors.into());
        }
        Ok(cleaned) => cleaned,
        Err(errors) => return Err(errors.into()),
    };
    let event_id = panel.event.id;
    let now = panel.context.now_stored();
    let offered = extras::picked(&typed, extras::offers(&panel).await?).unwrap_or_default();
    let (cover_image, cover_name) = cleaned.cover.clone().unwrap_or_default();
    let row = NewSession {
        title: &cleaned.title,
        category_id: cleaned.category_id,
        facilitator_name: &cleaned.facilitator_name,
        contact_email: &cleaned.contact_email,
        description: &cleaned.description,
        min_age: cleaned.min_age,
        participants_limit: cleaned.participants_limit,
        duration: &cleaned.duration,
        cover_image: &cover_image,
        cover_name: &cover_name,
        facilitator_ids: &cleaned.facilitator_ids,
        track_ids: &cleaned.track_ids,
        status: "pending",
        ident: "",
        slug_fallback: "session",
    };
    let session_id = write::transaction(async |tx| {
        let id = insert_session(tx, event_id, &now, &row).await?;
        answers::save(tx, id, &cleaned.answers, &[]).await?;
        extras::save_times(tx, id, &offered).await?;
        Ok(id)
    })
    .await?;
    crate::note!(
        event_id,
        session_id,
        user_id = panel.user_id,
        "proposal created in the panel"
    );
    inertia::flash("success", panel.t("Proposal created successfully."))?;
    Ok(Redirect::to(panel.url(&format!("proposals/{session_id}/"))).into_response())
}

pub(crate) fn change(field: &str, old: impl Serialize, new: impl Serialize) -> Value {
    json!({ "field": field, "field_id": null, "old": old, "new": new })
}

async fn names(tx: &mut db::AnyTransaction<'_>, session_id: i64, link: Link) -> laravel::Result<String> {
    let mut names: Vec<String> = if matches!(link, Link::Tracks) {
        db::query!(
            tx,
            "SELECT t.name FROM session_tracks st JOIN track t ON t.id = st.track_id WHERE st.session_id = {session_id}"
        )
        .select_as::<(String,)>()
        .await?
    } else {
        db::query!(
            tx,
            "SELECT f.display_name FROM session_facilitators sf JOIN facilitator f ON f.id = sf.facilitator_id
             WHERE sf.session_id = {session_id}"
        )
        .select_as::<(String,)>()
        .await?
    }
    .into_iter()
    .map(|(name,)| name)
    .collect();
    names.sort();
    Ok(names.join(", "))
}

/// Django's `_resize`: a scheduled session keeps its start and ends after its new length.
pub(crate) async fn resize(tx: &mut db::AnyTransaction<'_>, session_id: i64, duration: &str) -> laravel::Result<()> {
    let (hours, minutes) = parse_duration(duration);
    let total = hours.saturating_mul(MINUTES_PER_HOUR).saturating_add(minutes);
    if total == 0 {
        return Ok(());
    }
    let start: Option<Stamp> = db::query!(tx, "SELECT start_time FROM agenda_item WHERE session_id = {session_id}")
        .scalar::<Stamp>()
        .await?;
    let Some(start) = start.as_deref().and_then(parse_stored) else {
        return Ok(());
    };
    let Ok(end) = start.checked_add(SignedDuration::from_mins(total)) else {
        return Ok(());
    };
    let end = stored(end);
    db::query!(
        tx,
        "UPDATE agenda_item SET end_time = {end} WHERE session_id = {session_id}"
    )
    .update()
    .await?;
    Ok(())
}

/// Django's `diff_session_content` over the core columns the panel form edits.
fn core_changes(old: &SessionRow, cleaned: &Cleaned) -> Vec<Value> {
    let mut changes = Vec::new();
    let texts = [
        ("title", &old.title, &cleaned.title),
        ("facilitator_name", &old.facilitator_name, &cleaned.facilitator_name),
        ("description", &old.description, &cleaned.description),
        ("contact_email", &old.contact_email, &cleaned.contact_email),
        ("duration", &old.duration, &cleaned.duration),
    ];
    for (field, before, after) in texts {
        if before != after {
            changes.push(change(field, before, after));
        }
    }
    if cleaned.category_id.is_some() && old.category_id != cleaned.category_id {
        changes.push(change("category", old.category_id, cleaned.category_id));
    }
    if old.participants_limit != cleaned.participants_limit {
        changes.push(change(
            "participants_limit",
            old.participants_limit,
            cleaned.participants_limit,
        ));
    }
    if old.min_age != cleaned.min_age {
        changes.push(change("min_age", old.min_age, cleaned.min_age));
    }
    changes
}

#[derive(Clone, Copy)]
enum Link {
    Facilitators,
    Tracks,
}

/// Replaces the session's facilitators or tracks, and returns the change Django's
/// `_append_m2m_change` logs: the sorted names before and after, when they differ.
async fn relink(
    tx: &mut db::AnyTransaction<'_>,
    session_id: i64,
    ids: &[i64],
    link: Link,
) -> laravel::Result<Option<Value>> {
    let before = names(tx, session_id, link).await?;
    match link {
        Link::Facilitators => {
            db::query!(tx, "DELETE FROM session_facilitators WHERE session_id = {session_id}")
                .delete()
                .await?;
            for id in ids {
                db::query!(
                    tx,
                    "INSERT INTO session_facilitators (session_id, facilitator_id) VALUES ({session_id}, {id})"
                )
                .insert()
                .await?;
            }
        }
        Link::Tracks => {
            db::query!(tx, "DELETE FROM session_tracks WHERE session_id = {session_id}")
                .delete()
                .await?;
            for id in ids {
                db::query!(
                    tx,
                    "INSERT INTO session_tracks (session_id, track_id) VALUES ({session_id}, {id})"
                )
                .insert()
                .await?;
            }
        }
    }
    let after = names(tx, session_id, link).await?;
    let field = match link {
        Link::Facilitators => "facilitators",
        Link::Tracks => "tracks",
    };
    Ok((before != after).then(|| change(field, before, after)))
}

/// The edit's entry in the proposal's change history; nothing when nothing changed.
async fn log_changes(
    tx: &mut db::AnyTransaction<'_>,
    (event_id, proposal_id, user_id): (i64, i64, i64),
    changes: Vec<Value>,
    now: &Stamp,
) -> laravel::Result<()> {
    if changes.is_empty() {
        return Ok(());
    }
    let changes = crate::dialect::JsonText(Value::Array(changes).to_string());
    db::query!(
        tx,
        "INSERT INTO content_change_log (changes, creation_time, event_id, session_id, user_id)
         VALUES ({changes}, {now}, {event_id}, {proposal_id}, {user_id})"
    )
    .insert()
    .await?;
    Ok(())
}

pub(crate) async fn update(
    Params((slug, proposal_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let event_id = panel.event.id;
    if session(event_id, proposal_id).await?.is_none() {
        return not_found(&panel);
    }
    let input: ProposalInput = request.validate().await?;
    let next = input
        .next
        .clone()
        .filter(|path| crate::http::panel::is_same_site_path(path))
        .unwrap_or_default();
    let typed: Input = request.parse()?;
    let sent = extras::sent(&panel, proposal_id, &typed).await?;
    let cleaned = match sent.accept(&panel, clean(&panel, input, &typed).await?) {
        Ok(cleaned) => cleaned,
        Err(errors) => return Err(errors.into()),
    };
    let now = panel.context.now_stored();
    let user_id = panel.user_id;
    let frees_seats = write::transaction(async |tx| {
        let Some(old) = session(event_id, proposal_id).await? else {
            return Ok(None);
        };
        let mut changes = core_changes(&old, &cleaned);
        let Cleaned {
            title,
            facilitator_name,
            contact_email,
            description,
            min_age,
            participants_limit,
            duration,
            ..
        } = &cleaned;
        let category_id = cleaned.category_id.or(old.category_id);
        let replaces_cover = cleaned.cover.is_some();
        let (cover_path, cover_name) = cleaned.cover.clone().unwrap_or_default();
        db::query!(
            tx,
            "UPDATE session SET title = {title}, facilitator_name = {facilitator_name},
                 description = {description}, contact_email = {contact_email},
                 participants_limit = {participants_limit}, min_age = {min_age}, duration = {duration},
                 cover_image = CASE WHEN {replaces_cover} THEN {cover_path} ELSE cover_image END,
                 cover_image_original_name = CASE WHEN {replaces_cover} THEN {cover_name} ELSE cover_image_original_name END,
                 category_id = {category_id}, modification_time = {now}
             WHERE id = {proposal_id} AND event_id = {event_id}"
        )
        .update()
        .await?;
        if old.duration != cleaned.duration {
            resize(tx, proposal_id, &cleaned.duration).await?;
        }

        changes.extend(relink(tx, proposal_id, &cleaned.facilitator_ids, Link::Facilitators).await?);
        changes.extend(relink(tx, proposal_id, &cleaned.track_ids, Link::Tracks).await?);
        changes.extend(answers::save(tx, proposal_id, &cleaned.answers, &cleaned.removed).await?);
        sent.save(tx, &panel, (proposal_id, &now)).await?;
        log_changes(tx, (event_id, proposal_id, user_id), changes, &now).await?;
        Ok(Some(
            cleaned.participants_limit == 0 || cleaned.participants_limit > old.participants_limit,
        ))
    })
    .await?;
    let Some(frees_seats) = frees_seats else {
        return not_found(&panel);
    };
    crate::note!(event_id, proposal_id, user_id, "proposal edited in the panel");
    if frees_seats {
        enroll::refill(&panel.context, &panel.event.slug, proposal_id).await?;
    }
    inertia::flash("success", panel.t("Proposal updated successfully."))?;
    Ok(Redirect::to(detail_url(&panel, proposal_id, &next)).into_response())
}
