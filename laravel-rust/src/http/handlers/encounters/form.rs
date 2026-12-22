//! The encounter form: its values, their checks, and a new encounter.

use laravel::db;
use laravel::http::{Redirect, UploadedFile};
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::validation::InvalidInput;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Context;
use crate::http::handlers::crowd::signed_in;
use crate::http::handlers::encounters::invites::{check_invite_limit, invite_all};
use crate::http::handlers::encounters::{can_create, enabled};
use crate::http::shell::{set_title, shell};
use crate::stamp::Stamp;
use crate::{uploads, write};

pub(super) const SHARE_CODE_LENGTH: usize = 6;

pub(super) const SHARE_CODE_ATTEMPTS: usize = 8;

pub(super) const TEXT_MAX_LENGTH: usize = 255;

/// Django's `MAX_INVITEES`: addresses one encounter may invite.
pub(super) const MAX_INVITEES: usize = 50;

/// The create form's values, as typed.
#[derive(Default, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct EncounterFormValues {
    pub(crate) title: String,
    pub(crate) description: String,
    pub(crate) game: String,
    pub(crate) start_time: String,
    pub(crate) end_time: String,
    pub(crate) place: String,
    pub(crate) max_participants: String,
    pub(crate) is_public: bool,
    pub(crate) invitees: String,
    pub(crate) header_image_url: String,
    pub(crate) header_image_name: String,
}

/// The form as posted. NOTE: read through `request.validate()`, the only reader that carries
/// uploaded files; the handlers have already checked who may submit it.
#[derive(serde::Deserialize, laravel::validation::Validate)]
#[validate(anyone)]
pub(crate) struct EncounterInput {
    pub(super) title: Option<String>,
    pub(super) description: Option<String>,
    pub(super) game: Option<String>,
    pub(super) start_time: Option<String>,
    pub(super) end_time: Option<String>,
    pub(super) place: Option<String>,
    pub(super) max_participants: Option<String>,
    pub(super) is_public: Option<String>,
    pub(super) invitees: Option<String>,
    pub(super) header_image: Option<UploadedFile>,
    #[serde(rename = "header_image-clear")]
    header_image_clear: Option<String>,
}

impl EncounterInput {
    /// The typed fields by name, a blank one as empty text.
    pub(crate) fn text(&self) -> std::collections::HashMap<String, String> {
        [
            ("title", &self.title),
            ("description", &self.description),
            ("game", &self.game),
            ("start_time", &self.start_time),
            ("end_time", &self.end_time),
            ("place", &self.place),
            ("max_participants", &self.max_participants),
            ("is_public", &self.is_public),
            ("invitees", &self.invitees),
        ]
        .into_iter()
        .map(|(name, value)| (name.to_owned(), value.clone().unwrap_or_default()))
        .collect()
    }

    /// Django's `header_image` field: a checked upload stored under `encounters/`,
    /// `Some(("", ""))` to remove the stored one, or `None` to keep it.
    pub(crate) async fn cover(&self, context: &Context) -> laravel::Result<Option<(String, String)>> {
        let Some(file) = self.header_image.as_ref() else {
            let clear = matches!(self.header_image_clear.as_deref(), Some("on" | "true" | "1"));
            return Ok(clear.then(|| (String::new(), String::new())));
        };
        let bytes = file.bytes().await.map_err(|error| {
            tracing::warn!(%error, "encounter cover upload unreadable");
            laravel::abort(400)
        })?;
        if let Err(problem) = uploads::check_image(&bytes) {
            let mut errors = InvalidInput::new();
            errors.add("header_image", uploads::problem(context.locale, problem));
            return Err(errors.into());
        }
        let name = file.client_name().chars().take(255).collect::<String>();
        Ok(Some((uploads::store("encounters", &name, &bytes).await?, name)))
    }
}

pub(crate) async fn create(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if (context.viewer.is_some() && !can_create(&context)) || !enabled(&context) {
        return Err(laravel::abort(404));
    }
    if let Err(response) = signed_in(&context) {
        return Ok(response);
    }
    set_title(&context, &context.locale.t("Create encounter"), true);
    let shell = shell(&context).await?;
    let values = EncounterFormValues {
        max_participants: "0".to_owned(),
        ..EncounterFormValues::default()
    };
    let editing: Option<crate::http::handlers::encounter_edit::EncounterEditing> = None;
    let can_publish = true;
    Ok(inertia::render(
        "EncounterCreate",
        props! { shell, values, editing, canPublish => can_publish },
    )
    .into_response())
}

pub(crate) struct Cleaned {
    pub(crate) title: String,
    pub(crate) description: String,
    pub(crate) game: String,
    pub(crate) start: Stamp,
    pub(crate) end: Option<Stamp>,
    pub(crate) place: String,
    pub(crate) max_participants: i64,
    pub(crate) is_public: bool,
    pub(crate) invitees: Vec<String>,
}

/// Django's `EncounterForm.clean_invitees`: split on commas, semicolons and whitespace,
/// lower-case, keep the first of each address.
pub(super) fn invitees(context: &Context, errors: &mut InvalidInput, raw: &str) -> Vec<String> {
    let mut emails: Vec<String> = Vec::new();
    for part in raw.split(|c: char| c == ',' || c == ';' || c.is_whitespace()) {
        let email = part.to_lowercase();
        if !email.is_empty() && !emails.contains(&email) {
            emails.push(email);
        }
    }
    let invalid: Vec<&str> = emails
        .iter()
        .filter(|email| !crate::propose_form::is_email(email))
        .map(String::as_str)
        .collect();
    if !invalid.is_empty() {
        let message = context
            .locale
            .t("These are not email addresses: %(addresses)s")
            .replace("%(addresses)s", &invalid.join(", "));
        errors.add("invitees", message);
    } else if emails.len() > MAX_INVITEES {
        let message = context
            .locale
            .t("Invite at most %(limit)d people to one encounter.")
            .replace("%(limit)d", &MAX_INVITEES.to_string());
        errors.add("invitees", message);
    }
    emails
}

pub(super) fn text(context: &Context, errors: &mut InvalidInput, field: &str, value: &str, required: bool) -> String {
    let value = value.trim().to_owned();
    if required && value.is_empty() {
        errors.add(field, context.locale.t("This field is required."));
    } else if value.chars().count() > TEXT_MAX_LENGTH {
        let message = context
            .locale
            .t("Ensure this value has at most %(limit_value)d characters (it has %(show_value)d).")
            .replace("%(limit_value)d", &TEXT_MAX_LENGTH.to_string())
            .replace("%(show_value)d", &value.chars().count().to_string());
        errors.add(field, message);
    }
    value
}

pub(super) fn moment(
    context: &Context,
    errors: &mut InvalidInput,
    field: &str,
    value: &str,
    required: bool,
) -> Option<Stamp> {
    let value = value.trim();
    if value.is_empty() {
        if required {
            errors.add(field, context.locale.t("This field is required."));
        }
        return None;
    }
    let parsed = context.stored_from_input(value);
    if parsed.is_none() {
        errors.add(field, context.locale.t("Enter a valid date/time."));
    }
    parsed
}

/// Django's `EncounterForm` for the fields this form carries.
pub(crate) fn clean(
    context: &Context,
    input: &std::collections::HashMap<String, String>,
) -> Result<Cleaned, InvalidInput> {
    let get = |name: &str| input.get(name).map_or("", String::as_str);
    let mut errors = InvalidInput::new();
    let title = text(context, &mut errors, "title", get("title"), true);
    let game = text(context, &mut errors, "game", get("game"), false);
    let place = text(context, &mut errors, "place", get("place"), false);
    let invitees = invitees(context, &mut errors, get("invitees"));
    let start = moment(context, &mut errors, "start_time", get("start_time"), true);
    let end = moment(context, &mut errors, "end_time", get("end_time"), false);
    if let (Some(start), Some(end)) = (&start, &end)
        && end <= start
    {
        errors.add("end_time", context.locale.t("End time must be after start time."));
    }
    let typed = get("max_participants").trim();
    let max_participants = if typed.is_empty() {
        0
    } else {
        match typed.parse::<i64>() {
            Ok(number) if number >= 0 => number,
            Ok(_) => {
                let message = context
                    .locale
                    .t("Ensure this value is greater than or equal to %(limit_value)s.")
                    .replace("%(limit_value)s", "0");
                errors.add("max_participants", message);
                0
            }
            Err(_) => {
                errors.add("max_participants", context.locale.t("Enter a whole number."));
                0
            }
        }
    };
    if !errors.is_empty() {
        return Err(errors);
    }
    Ok(Cleaned {
        title,
        description: get("description").to_owned(),
        game,
        start: start.unwrap_or_default(),
        end,
        place,
        max_participants,
        is_public: matches!(get("is_public"), "on" | "true" | "1"),
        invitees,
    })
}

/// Django's `_new_share_code`: six letters and digits.
pub(super) fn share_code() -> String {
    laravel::str::random(SHARE_CODE_LENGTH)
}

pub(crate) async fn store(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if (context.viewer.is_some() && !can_create(&context)) || !enabled(&context) {
        return Err(laravel::abort(404));
    }
    let (creator_id, creator_email) = match signed_in(&context) {
        Ok(viewer) => (viewer.id, viewer.email.to_lowercase()),
        Err(response) => return Ok(response),
    };
    let input: EncounterInput = request.validate().await?;
    let cleaned = match clean(&context, &input.text()) {
        Ok(cleaned) => cleaned,
        Err(errors) => return Err(errors.into()),
    };
    let (cover_path, cover_name) = input.cover(&context).await?.unwrap_or_default();
    let sphere_id = context.sphere.id;
    let now = context.now_stored();
    let Cleaned {
        title,
        description,
        game,
        start,
        end,
        place,
        max_participants,
        is_public,
        invitees,
    } = &cleaned;
    let mut wanted: Vec<&String> = invitees.iter().filter(|email| **email != creator_email).collect();
    wanted.sort();
    check_invite_limit(&context, creator_id, &wanted).await?;
    for _ in 0..SHARE_CODE_ATTEMPTS {
        let code = share_code();
        let taken = db::query!("SELECT COUNT(*) FROM encounter WHERE share_code = {code}")
            .scalar::<i64>()
            .await?
            .unwrap_or(0);
        if taken > 0 {
            continue;
        }
        let id = write::transaction(async |tx| {
            let id = db::query!(
                tx,
                "INSERT INTO encounter (title, description, game, start_time, end_time, place, max_participants,
                     share_code, header_image, creation_time, creator_id, sphere_id, header_image_original_name,
                     is_public)
                 VALUES ({title}, {description}, {game}, {start}, {end}, {place}, {max_participants}, {code},
                     {cover_path}, {now}, {creator_id}, {sphere_id}, {cover_name}, {is_public})
                 RETURNING id"
            )
            .insert_returning_id()
            .await?;
            for email in wanted.iter().map(|email| email.as_str()) {
                db::query!(
                    tx,
                    "INSERT INTO encounter_invitee (email, status, creation_time, creator_id, encounter_id)
                     VALUES ({email}, 'invited', {now}, {creator_id}, {id})"
                )
                .insert()
                .await?;
            }
            invite_all(&context, &code, &creator_email).await?;
            Ok(id)
        })
        .await?;
        crate::note!(
            encounter_id = id,
            sphere_id,
            creator_id,
            invited = wanted.len(),
            "encounter created"
        );
        return Ok(Redirect::to(format!("/e/{code}/")).into_response());
    }
    Err(laravel::abort(500))
}
