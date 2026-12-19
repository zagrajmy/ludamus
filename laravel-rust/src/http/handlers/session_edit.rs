//! A presenter's own session edit (Django's `SessionEditView`). Over `hx-request` it is the
//! form the session dialog swaps in, answered as JSON, and a save answers `204` with the
//! `session-saved` trigger; as a page it is where a pending proposal's author edits it, and a
//! save goes back to the event. Only the session's presenter reaches it, in this sphere, while
//! the event (or else its sphere) lets facilitators edit.

use crate::write;
use laravel::db;
use laravel::http::{Redirect, StatusCode, UploadedFile};
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::validation::InvalidInput;
use serde::Serialize;
use serde_json::{Value, json};
use ts_rs::TS;

use crate::http::context::{Context, Locale};
use crate::http::handlers::crowd::{fields, signed_in};
use crate::http::handlers::enroll;
use crate::http::handlers::panel_event_settings::{checked, media_url};
use crate::http::handlers::panel_facilitator_fields::PersonalField;
use crate::http::handlers::panel_proposal_answers as answers;
use crate::http::handlers::panel_proposal_form::{build_duration, change, parse_duration, resize};
use crate::http::shell::{set_title, shell};
use crate::propose_form::{Errors, Input, is_email};
use crate::uploads;

const TEXT_MAX_LENGTH: usize = 255;
const MAX_DURATION_HOURS: i64 = 23;
const MAX_DURATION_MINUTES: i64 = 59;
const MAX_STORED_PARTICIPANTS_LIMIT: i64 = 2_147_483_647;
/// The table's check on a minimum age: 0 to 80.
const MAX_MIN_AGE: i64 = 80;

#[derive(db::FromRow)]
struct EditRow {
    title: String,
    facilitator_name: String,
    description: String,
    contact_email: String,
    participants_limit: i64,
    min_age: i64,
    duration: String,
    cover_image: String,
    cover_image_original_name: String,
    event_id: i64,
    event_name: String,
}

/// The form's values and where it posts, for the page and for the dialog. `fields` is every
/// session field of the event, none required, with the session's answers.
// NOTE: a doc comment on a field makes ts-rs leave a trailing space in the generated type, which
// the repository hooks reject.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct SessionEditForm {
    session_id: i64,
    action: String,
    event_url: String,
    title: String,
    facilitator_name: String,
    description: String,
    contact_email: String,
    participants_limit: String,
    min_age: String,
    duration_hours: String,
    duration_minutes: String,
    max_hours: i64,
    max_minutes: i64,
    cover_url: Option<String>,
    cover_name: String,
    fields: Vec<PersonalField>,
}

/// Django's `SessionSelfEditService._gate`: the viewer's own session in this sphere's event,
/// where facilitator editing is allowed. Anything else reads as nothing.
async fn editable(context: &Context, slug: &str, session_id: i64, viewer_id: i64) -> laravel::Result<Option<EditRow>> {
    let sphere_id = context.sphere.id;
    db::query!(
        "SELECT s.title AS title, s.facilitator_name AS facilitator_name, s.description AS description,
                s.contact_email AS contact_email, s.participants_limit AS participants_limit,
                s.min_age AS min_age, s.duration AS duration, s.cover_image AS cover_image,
                s.cover_image_original_name AS cover_image_original_name,
                e.id AS event_id, e.name AS event_name
           FROM session s
           JOIN event e ON e.id = s.event_id
           JOIN sphere sp ON sp.id = e.sphere_id
          WHERE s.id = {session_id} AND e.slug = {slug} AND e.sphere_id = {sphere_id}
            AND s.deleted_at IS NULL AND e.deleted_at IS NULL AND s.presenter_id = {viewer_id}
            AND COALESCE(e.allow_facilitator_session_edit, sp.allow_facilitator_session_edit)"
    )
    .select_one_as()
    .await
}

/// The edit link the dialog offers its session's presenter, `None` for anyone else.
pub(crate) async fn edit_url(context: &Context, slug: &str, session_id: i64) -> laravel::Result<Option<String>> {
    let Some(viewer) = context.viewer.as_ref() else {
        return Ok(None);
    };
    Ok(editable(context, slug, session_id, viewer.id)
        .await?
        .map(|_| format!("/event/{slug}/session/{session_id}/edit/")))
}

fn blank_zero(value: i64) -> String {
    if value == 0 { String::new() } else { value.to_string() }
}

fn form(slug: &str, session_id: i64, row: EditRow, fields: Vec<PersonalField>) -> SessionEditForm {
    let (hours, minutes) = parse_duration(&row.duration);
    SessionEditForm {
        session_id,
        action: format!("/event/{slug}/session/{session_id}/edit/"),
        event_url: format!("/event/{slug}/"),
        title: row.title,
        facilitator_name: row.facilitator_name,
        description: row.description,
        contact_email: row.contact_email,
        participants_limit: blank_zero(row.participants_limit),
        min_age: blank_zero(row.min_age),
        duration_hours: blank_zero(hours),
        duration_minutes: blank_zero(minutes),
        max_hours: MAX_DURATION_HOURS,
        max_minutes: MAX_DURATION_MINUTES,
        cover_url: media_url(&row.cover_image),
        cover_name: row.cover_image_original_name,
        fields,
    }
}

fn wants_part(request: &Request) -> bool {
    request.header("hx-request").is_some()
}

pub(crate) async fn show(
    Params((slug, session_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer_id = match signed_in(&context) {
        Ok(viewer) => viewer.id,
        Err(response) => return Ok(response),
    };
    let Some(row) = editable(&context, &slug, session_id, viewer_id).await? else {
        return Err(laravel::abort(404));
    };
    let event_name = row.event_name.clone();
    let title = row.title.clone();
    let fields = answers::presenter_shown(context.locale, row.event_id, session_id).await?;
    let form = form(&slug, session_id, row, fields);
    if wants_part(&request) {
        return Ok(Json(form).into_response());
    }
    set_title(
        &context,
        &format!("{} • {title}", context.locale.t("Edit proposal")),
        true,
    );
    let shell = shell(&context).await?;
    Ok(inertia::render("SessionEdit", props! { shell, form, eventName => event_name }).into_response())
}

struct Cleaned {
    title: String,
    facilitator_name: String,
    description: String,
    contact_email: String,
    participants_limit: i64,
    min_age: i64,
    duration: String,
}

fn required_text(
    locale: Locale,
    errors: &mut InvalidInput,
    field: &str,
    value: Option<&String>,
    missing: &str,
) -> String {
    let value = value.map_or_default(|value| value.trim().to_owned());
    if value.is_empty() {
        errors.add(field, locale.t(missing));
    } else if value.chars().count() > TEXT_MAX_LENGTH {
        let message = locale
            .t("Ensure this value has at most %(limit_value)d characters (it has %(show_value)d).")
            .replace("%(limit_value)d", &TEXT_MAX_LENGTH.to_string())
            .replace("%(show_value)d", &value.chars().count().to_string());
        errors.add(field, message);
    }
    value
}

/// Django's `IntegerField(min_value=0, max_value=maximum)`: blank is zero.
fn whole_number(locale: Locale, errors: &mut InvalidInput, field: &str, value: Option<&String>, maximum: i64) -> i64 {
    let typed = value.map_or_default(|value| value.trim());
    if typed.is_empty() {
        return 0;
    }
    let Ok(number) = typed.parse::<i64>() else {
        errors.add(field, locale.t("Enter a whole number."));
        return 0;
    };
    if number < 0 {
        let message = locale
            .t("Ensure this value is greater than or equal to %(limit_value)s.")
            .replace("%(limit_value)s", "0");
        errors.add(field, message);
        return 0;
    }
    if number > maximum {
        let message = if maximum == MAX_STORED_PARTICIPANTS_LIMIT {
            locale.t("Enter a smaller number.")
        } else {
            locale
                .t("Ensure this value is less than or equal to %(limit_value)s.")
                .replace("%(limit_value)s", &maximum.to_string())
        };
        errors.add(field, message);
        return 0;
    }
    number
}

/// Django's `SessionEditForm` without a preset picker: the duration is the two steppers.
fn clean(locale: Locale, input: &std::collections::HashMap<String, String>) -> Result<Cleaned, InvalidInput> {
    let mut errors = InvalidInput::new();
    let title = required_text(locale, &mut errors, "title", input.get("title"), "Title is required.");
    let facilitator_name = required_text(
        locale,
        &mut errors,
        "facilitator_name",
        input.get("facilitator_name"),
        "Presenter name is required.",
    );
    let contact_email = input
        .get("contact_email")
        .map_or_default(|email| email.trim().to_owned());
    if !contact_email.is_empty() && !is_email(&contact_email) {
        errors.add("contact_email", locale.t("Enter a valid email address."));
    }
    let participants_limit = whole_number(
        locale,
        &mut errors,
        "participants_limit",
        input.get("participants_limit"),
        MAX_STORED_PARTICIPANTS_LIMIT,
    );
    let min_age = whole_number(locale, &mut errors, "min_age", input.get("min_age"), MAX_MIN_AGE);
    let hours = whole_number(
        locale,
        &mut errors,
        "duration_hours",
        input.get("duration_hours"),
        MAX_DURATION_HOURS,
    );
    let minutes = whole_number(
        locale,
        &mut errors,
        "duration_minutes",
        input.get("duration_minutes"),
        MAX_DURATION_MINUTES,
    );
    if !errors.is_empty() {
        return Err(errors);
    }
    Ok(Cleaned {
        title,
        facilitator_name,
        description: input.get("description").cloned().unwrap_or_default(),
        contact_email,
        participants_limit,
        min_age,
        duration: build_duration(hours, minutes),
    })
}

/// The cover field. NOTE: read through `request.validate()`, the only reader that carries
/// uploaded files; `editable` has already checked who may submit it.
#[derive(serde::Deserialize, laravel::validation::Validate)]
#[validate(anyone)]
struct CoverInput {
    cover_image: Option<UploadedFile>,
    #[serde(rename = "cover_image-clear")]
    cover_image_clear: Option<String>,
}

/// Django's `cover_image` field: a checked upload stored under `sessions/`, `Some(("", ""))`
/// to remove the stored one, or `None` to keep it.
async fn cover_change(
    locale: Locale,
    errors: &mut InvalidInput,
    input: &CoverInput,
) -> laravel::Result<Option<(String, String)>> {
    let Some(file) = input.cover_image.as_ref() else {
        return Ok(checked(input.cover_image_clear.as_deref()).then(|| (String::new(), String::new())));
    };
    let bytes = file.bytes().await.map_err(|error| {
        tracing::warn!(%error, "session cover upload unreadable");
        laravel::abort(400)
    })?;
    if let Err(problem) = uploads::check_image(&bytes) {
        errors.add("cover_image", uploads::problem(locale, problem));
        return Ok(None);
    }
    let name = file.client_name().chars().take(255).collect::<String>();
    Ok(Some((uploads::store("sessions", &name, &bytes).await?, name)))
}

/// Django's `_diff_cover_image`: a removal names the old address, an upload says so.
fn cover_diff(old: &EditRow, cover: Option<&(String, String)>) -> Option<Value> {
    let (path, _) = cover?;
    let old_url = media_url(&old.cover_image).unwrap_or_default();
    if path.is_empty() {
        return (!old_url.is_empty()).then(|| change("cover_image", &old_url, ""));
    }
    Some(change("cover_image", &old_url, "(updated)"))
}

/// The posted form: its columns, the cover to store, and the session-field answers when the
/// form carried them.
struct Submitted {
    cleaned: Cleaned,
    cover: Option<(String, String)>,
    answers: Option<Vec<(i64, Value)>>,
}

/// The posted form, cleaned; a refusal answers with every field's errors, the session
/// fields' among them. NOTE: Django's `session_fields_submitted` marker: without it the
/// stored answers are left alone rather than blanked.
async fn submitted(locale: Locale, event_id: i64, request: &Request) -> laravel::Result<Submitted> {
    let upload: CoverInput = request.validate().await?;
    let input = fields(request)?;
    let carried = input.get("session_fields_submitted").map(String::as_str) == Some("1");
    let asked = if carried {
        answers::every(event_id).await?
    } else {
        Vec::new()
    };
    let typed: Input = request.parse()?;
    let mut refused = Errors::new();
    let given = answers::check(&asked, &typed, &mut refused);
    let (cleaned, mut errors) = match clean(locale, &input) {
        Ok(cleaned) => (Some(cleaned), InvalidInput::new()),
        Err(errors) => (None, errors),
    };
    for (key, message) in answers::refusals(locale, &asked, &typed, &refused) {
        errors.add(&key, message);
    }
    // NOTE: the text fields first, so a refused form leaves no stored upload behind.
    let Some(cleaned) = cleaned.filter(|_| errors.is_empty()) else {
        return Err(errors.into());
    };
    let mut cover_errors = InvalidInput::new();
    let cover = cover_change(locale, &mut cover_errors, &upload).await?;
    if !cover_errors.is_empty() {
        return Err(cover_errors.into());
    }
    Ok(Submitted {
        cleaned,
        cover,
        answers: carried.then_some(given),
    })
}

/// Django's `diff_session_content` over the columns this form edits.
fn changes(old: &EditRow, new: &Cleaned) -> Vec<Value> {
    let mut changes = Vec::new();
    let texts = [
        ("title", &old.title, &new.title),
        ("facilitator_name", &old.facilitator_name, &new.facilitator_name),
        ("description", &old.description, &new.description),
        ("contact_email", &old.contact_email, &new.contact_email),
        ("duration", &old.duration, &new.duration),
    ];
    for (field, before, after) in texts {
        if before != after {
            changes.push(change(field, before, after));
        }
    }
    if old.participants_limit != new.participants_limit {
        changes.push(change(
            "participants_limit",
            old.participants_limit,
            new.participants_limit,
        ));
    }
    if old.min_age != new.min_age {
        changes.push(change("min_age", old.min_age, new.min_age));
    }
    changes
}

pub(crate) async fn update(
    Params((slug, session_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer_id = match signed_in(&context) {
        Ok(viewer) => viewer.id,
        Err(response) => return Ok(response),
    };
    let Some(old) = editable(&context, &slug, session_id, viewer_id).await? else {
        return Err(laravel::abort(404));
    };
    let event_id = old.event_id;
    let Submitted {
        cleaned,
        cover,
        answers: given,
    } = submitted(context.locale, event_id, &request).await?;
    let now = context.now_stored();
    write::transaction(async |tx| {
        let Cleaned {
            title,
            facilitator_name,
            description,
            contact_email,
            participants_limit,
            min_age,
            duration,
        } = &cleaned;
        // NOTE: Django's `_drop_stale_contact_language`: the language vouched for the old address.
        let keeps_language = old.contact_email == *contact_email;
        let replaces_cover = cover.is_some();
        let (cover_path, cover_name) = cover.clone().unwrap_or_default();
        db::query!(
            tx,
            "UPDATE session SET title = {title}, facilitator_name = {facilitator_name},
                 description = {description}, contact_email = {contact_email},
                 participants_limit = {participants_limit}, min_age = {min_age}, duration = {duration},
                 contact_language = CASE WHEN {keeps_language} THEN contact_language ELSE '' END,
                 cover_image = CASE WHEN {replaces_cover} THEN {cover_path} ELSE cover_image END,
                 cover_image_original_name = CASE WHEN {replaces_cover} THEN {cover_name} ELSE cover_image_original_name END,
                 modification_time = {now}
             WHERE id = {session_id} AND event_id = {event_id} AND presenter_id = {viewer_id}"
        )
        .update()
        .await?;
        if old.duration != cleaned.duration {
            resize(tx, session_id, &cleaned.duration).await?;
        }
        let mut changes = changes(&old, &cleaned);
        changes.extend(cover_diff(&old, cover.as_ref()));
        if let Some(given) = &given {
            changes.extend(answers::save(tx, session_id, given, &[]).await?);
        }
        if !changes.is_empty() {
            let changes = Value::Array(changes).to_string();
            let changes = crate::dialect::JsonText(&changes);
            db::query!(
                tx,
                "INSERT INTO content_change_log (changes, creation_time, event_id, session_id, user_id)
                 VALUES ({changes}, {now}, {event_id}, {session_id}, {viewer_id})"
            )
            .insert()
            .await?;
        }
        Ok(())
    })
    .await?;
    crate::note!(
        event_id,
        session_id,
        user_id = viewer_id,
        "session edited by its presenter"
    );
    if cleaned.participants_limit == 0 || cleaned.participants_limit > old.participants_limit {
        enroll::refill(&context, &slug, session_id).await?;
    }
    if wants_part(&request) {
        let trigger = json!({ "session-saved": { "id": session_id } }).to_string();
        return Ok((StatusCode::NO_CONTENT, [("hx-trigger", trigger)]).into_response());
    }
    inertia::flash("success", context.locale.t("Your changes are saved."))?;
    Ok(Redirect::to(format!("/event/{slug}/")).into_response())
}
