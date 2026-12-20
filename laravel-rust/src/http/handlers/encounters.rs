//! Encounters (Django's `encounter` views): the create form, the shared detail page under
//! `/e/<share code>/`, its calendar file, and the signed-in guest's join and leave. Every
//! encounter is read by share code within the sphere the host serves, and a sphere whose
//! policy turns encounters off answers 404 on every route.

use crate::write;
use laravel::db;
use laravel::http::{Redirect, UploadedFile};
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::rate_limit::Limit;
use laravel::time::{SignedDuration, Timestamp};
use laravel::validation::InvalidInput;
use serde::Serialize;
use ts_rs::TS;

use crate::encounter_mail;
use crate::http::context::{Context, parse_stored, stored};
use crate::http::handlers::crowd::signed_in;
use crate::http::shell::{
    Preview, display_name, encode_next, gravatar, page_title, set_preview, set_title, shell, summary,
};
use crate::markdown;
use crate::stamp::Stamp;
use crate::uploads;

const SHARE_CODE_LENGTH: usize = 6;
const SHARE_CODE_ATTEMPTS: usize = 8;
const TEXT_MAX_LENGTH: usize = 255;
/// Django's `ENCOUNTER_RSVP_THROTTLE_SECONDS`.
const RSVP_THROTTLE_SECONDS: i64 = 60;
/// Django's `ENCOUNTER_DEFAULT_DURATION`: an open-ended encounter lasts two hours in a calendar.
const DEFAULT_DURATION_HOURS: i64 = 2;
const PRODID: &str = "-//Zagrajmy//Ludamus//PL";
const MAX_LINE_OCTETS: usize = 75;
/// Django's `MAX_INVITEES`: addresses one encounter may invite.
const MAX_INVITEES: usize = 50;
/// Django's `INVITEES_PER_CREATOR_PER_DAY` and `INVITEES_PER_NEW_CREATOR_PER_DAY`.
const INVITEES_PER_CREATOR_PER_DAY: usize = 100;
const INVITEES_PER_NEW_CREATOR_PER_DAY: usize = 10;
/// Django's `NEW_CREATOR_AGE`: an account younger than this gets the smaller allowance.
const NEW_CREATOR_AGE_HOURS: i64 = 7 * 24;

/// Django's `_EncounterGate`: whether the sphere runs encounters at all.
pub(super) fn enabled(context: &Context) -> bool {
    context.sphere.encounters_policy != "none"
}

/// Django's `EncounterService.can_create`.
pub(super) fn can_create(context: &Context) -> bool {
    let Some(viewer) = context.viewer.as_ref() else {
        return false;
    };
    match context.sphere.encounters_policy.as_str() {
        "everyone" => true,
        "managers" => viewer.is_superuser || viewer.sphere_role.as_deref() == Some("manager"),
        _ => false,
    }
}

/// The create form's values, as typed.
#[derive(Default, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct EncounterFormValues {
    pub(super) title: String,
    pub(super) description: String,
    pub(super) game: String,
    pub(super) start_time: String,
    pub(super) end_time: String,
    pub(super) place: String,
    pub(super) max_participants: String,
    pub(super) is_public: bool,
    pub(super) invitees: String,
    pub(super) header_image_url: String,
    pub(super) header_image_name: String,
}

/// The form as posted. NOTE: read through `request.validate()`, the only reader that carries
/// uploaded files; the handlers have already checked who may submit it.
#[derive(serde::Deserialize, laravel::validation::Validate)]
#[validate(anyone)]
pub(super) struct EncounterInput {
    title: Option<String>,
    description: Option<String>,
    game: Option<String>,
    start_time: Option<String>,
    end_time: Option<String>,
    place: Option<String>,
    max_participants: Option<String>,
    is_public: Option<String>,
    invitees: Option<String>,
    header_image: Option<UploadedFile>,
    #[serde(rename = "header_image-clear")]
    header_image_clear: Option<String>,
}

impl EncounterInput {
    /// The typed fields by name, a blank one as empty text.
    pub(super) fn text(&self) -> std::collections::HashMap<String, String> {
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
    pub(super) async fn cover(&self, context: &Context) -> laravel::Result<Option<(String, String)>> {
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
    set_title(&context, &context.locale.t("Create encounter"), false);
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

pub(super) struct Cleaned {
    pub(super) title: String,
    pub(super) description: String,
    pub(super) game: String,
    pub(super) start: Stamp,
    pub(super) end: Option<Stamp>,
    pub(super) place: String,
    pub(super) max_participants: i64,
    pub(super) is_public: bool,
    pub(super) invitees: Vec<String>,
}

/// Django's `EncounterForm.clean_invitees`: split on commas, semicolons and whitespace,
/// lower-case, keep the first of each address.
fn invitees(context: &Context, errors: &mut InvalidInput, raw: &str) -> Vec<String> {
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

fn text(context: &Context, errors: &mut InvalidInput, field: &str, value: &str, required: bool) -> String {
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

fn moment(context: &Context, errors: &mut InvalidInput, field: &str, value: &str, required: bool) -> Option<Stamp> {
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
pub(super) fn clean(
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
fn share_code() -> String {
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

#[derive(db::FromRow)]
struct EmailRow {
    email: String,
}

/// Django's `create`: the creator's own copy, then each invitee's invite (which counts against
/// the creator's day), in the creating transaction.
async fn invite_all(context: &Context, code: &str, creator_email: &str) -> laravel::Result<()> {
    let Some(row) = encounter(context, code).await? else {
        return Err(laravel::abort(500));
    };
    let calendar = calendar_encounter(&row, context.sphere.id);
    let sender = encounter_mail::sender(&calendar, context.sphere_origin()).await?;
    let (members, invited): (Vec<_>, Vec<_>) = encounter_mail::guests(&calendar)
        .await?
        .into_iter()
        .partition(|guest| !guest.invited_only);
    let creator: Vec<_> = members
        .into_iter()
        .filter(|guest| guest.email == creator_email)
        .collect();
    let mailed = (
        encounter_mail::send(
            (&calendar, encounter_mail::Reason::Created, &creator),
            &sender,
            context.now,
        )
        .await?,
        encounter_mail::send(
            (&calendar, encounter_mail::Reason::Invited, &invited),
            &sender,
            context.now,
        )
        .await?,
    );
    match mailed {
        (Ok(()), Ok(())) => Ok(()),
        _ => Err(limit_error(context)),
    }
}

/// Refuses the form when the new addresses would pass the creator's daily allowance.
pub(super) async fn check_invite_limit(context: &Context, creator_id: i64, wanted: &[&String]) -> laravel::Result<()> {
    if wanted.is_empty() || !over_invite_limit(context, creator_id, wanted).await? {
        return Ok(());
    }
    tracing::warn!(creator_id, "encounter creator hit the daily invite limit");
    Err(limit_error(context))
}

/// Django's `InviteLimitError` on the form: the invitees, or the mails they cost, would take
/// the creator past the day's allowance.
pub(super) fn limit_error(context: &Context) -> laravel::Error {
    let mut errors = InvalidInput::new();
    errors.add(
        "invitees",
        context.locale.t(
            "You have sent as many calendar invites as one day allows. Try again tomorrow, or share the encounter link instead.",
        ),
    );
    errors.into()
}

/// The organizer's invitee list; nobody else sees the addresses.
async fn invitees_for(standing: Standing, encounter_id: i64) -> laravel::Result<Vec<EncounterInvitee>> {
    if !matches!(standing, Standing::Creator) {
        return Ok(Vec::new());
    }
    let rows: Vec<InviteeRow> = db::query!(
        "SELECT email, status FROM encounter_invitee
              WHERE encounter_id = {encounter_id} AND status <> 'removed' ORDER BY email"
    )
    .select_as()
    .await?;
    Ok(rows
        .into_iter()
        .map(|invitee| EncounterInvitee {
            status: match invitee.status.as_str() {
                "accepted" => InviteeStatus::Accepted,
                "declined" => InviteeStatus::Declined,
                _ => InviteeStatus::Invited,
            },
            email: invitee.email,
        })
        .collect())
}

/// Django's `copy_lines`: the filled-in lines of the "Copy info" text.
fn share_info(row: &EncounterRow, when: &str, share_url: &str) -> String {
    [
        row.title.as_str(),
        row.game.as_str(),
        when,
        row.place.as_str(),
        share_url,
    ]
    .into_iter()
    .filter(|line| !line.is_empty())
    .collect::<Vec<_>>()
    .join("\n")
}

/// Django's `replace_invitees` cap: addresses new to the creator's last day of invites may
/// not take them past the day's allowance, smaller for an account under a week old.
async fn over_invite_limit(context: &Context, creator_id: i64, wanted: &[&String]) -> laravel::Result<bool> {
    let day_ago = stored(
        context
            .now
            .saturating_sub(SignedDuration::from_hours(24))
            .unwrap_or(context.now),
    );
    let counted: Vec<EmailRow> = db::query!(
        "SELECT DISTINCT email FROM encounter_invitee WHERE creator_id = {creator_id} AND creation_time >= {day_ago}"
    )
    .select_as()
    .await?;
    let new = wanted
        .iter()
        .filter(|email| !counted.iter().any(|row| row.email == ***email))
        .count();
    let week_ago = stored(
        context
            .now
            .saturating_sub(SignedDuration::from_hours(NEW_CREATOR_AGE_HOURS))
            .unwrap_or(context.now),
    );
    let joined: Option<Stamp> = db::query!("SELECT date_joined FROM \"user\" WHERE id = {creator_id}")
        .scalar()
        .await?;
    let limit = if joined.is_some_and(|joined| joined >= week_ago) {
        INVITEES_PER_NEW_CREATOR_PER_DAY
    } else {
        INVITEES_PER_CREATOR_PER_DAY
    };
    Ok(new > 0 && counted.len().saturating_add(new) > limit)
}

#[derive(db::FromRow)]
pub(super) struct EncounterRow {
    pub(super) id: i64,
    pub(super) title: String,
    pub(super) description: String,
    pub(super) game: String,
    pub(super) start_time: Stamp,
    pub(super) end_time: Option<Stamp>,
    pub(super) place: String,
    pub(super) max_participants: i64,
    pub(super) share_code: String,
    pub(super) is_public: bool,
    pub(super) header_image: String,
    pub(super) header_image_original_name: String,
    pub(super) creator_id: i64,
    pub(super) creator_name: String,
    pub(super) creator_email: String,
}

pub(super) async fn encounter(context: &Context, code: &str) -> laravel::Result<Option<EncounterRow>> {
    if !enabled(context) {
        return Ok(None);
    }
    encounter_in(context.sphere.id, code).await
}

/// The encounter `code` names in sphere `sphere_id`.
pub(super) async fn encounter_in(sphere_id: i64, code: &str) -> laravel::Result<Option<EncounterRow>> {
    db::query!(
        "SELECT e.id AS id, e.title AS title, e.description AS description, e.game AS game,
                e.start_time AS start_time, e.end_time AS end_time, e.place AS place,
                e.max_participants AS max_participants, e.share_code AS share_code, e.is_public AS is_public,
                e.header_image AS header_image, e.header_image_original_name AS header_image_original_name,
                e.creator_id AS creator_id, u.name AS creator_name, u.email AS creator_email
           FROM encounter e JOIN \"user\" u ON u.id = e.creator_id
          WHERE e.share_code = {code} AND e.sphere_id = {sphere_id}"
    )
    .select_one_as()
    .await
}

/// Signups plus accepted invitees who hold a spot without one (Django's `has_room` count).
pub(super) async fn taken(encounter_id: i64) -> laravel::Result<i64> {
    Ok(db::query!(
        "SELECT (SELECT COUNT(*) FROM encounter_rsvp WHERE encounter_id = {encounter_id})
              + (SELECT COUNT(*) FROM encounter_invitee i
                  WHERE i.encounter_id = {encounter_id} AND i.status = 'accepted'
                    AND NOT EXISTS (SELECT 1 FROM encounter_rsvp r JOIN \"user\" u ON u.id = r.user_id
                                     WHERE r.encounter_id = {encounter_id} AND lower(u.email) = lower(i.email)))"
    )
    .scalar::<i64>()
    .await?
    .unwrap_or(0))
}

#[derive(Serialize, TS)]
#[ts(export)]
pub(crate) struct EncounterPerson {
    name: String,
    avatar: Option<String>,
}

/// Where the viewer stands with an encounter: its organizer outranks a signup.
#[derive(Serialize, TS, Clone, Copy)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "EncounterStanding")]
pub(crate) enum Standing {
    Guest,
    Visitor,
    Attendee,
    Creator,
}

/// Where an invited address stands (Django's `InviteeStatus`).
#[derive(Serialize, TS, Clone, Copy)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "InviteeStatus")]
pub(crate) enum InviteeStatus {
    Invited,
    Accepted,
    Declined,
}

/// One invited address, shown to the organizer only.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct EncounterInvitee {
    email: String,
    status: InviteeStatus,
}

#[derive(db::FromRow)]
struct InviteeRow {
    email: String,
    status: String,
}

/// The detail page (Django's `encounter/detail.html`).
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct EncounterDetail {
    title: String,
    game: String,
    place: String,
    when: String,
    start_iso: String,
    // Django's countdown `data-start-time`: the start as an instant a browser parses.
    start_utc: String,
    is_public: bool,
    header_image_url: Option<String>,
    description_html: String,
    creator: EncounterPerson,
    // Django's `creator.discord_username` under "Organized by"; empty when they gave none.
    creator_discord: String,
    attendees: Vec<EncounterPerson>,
    rsvp_count: i64,
    max_participants: i64,
    spots_remaining: i64,
    is_full: bool,
    standing: Standing,
    share_url: String,
    // The organizer's "Copy info": title, game, start, place and link, one per line.
    share_info: String,
    qr_url: String,
    edit_url: String,
    delete_url: String,
    invitees: Vec<EncounterInvitee>,
    rsvp_url: String,
    cancel_url: String,
    ics_url: String,
    google_url: String,
    outlook_url: String,
    login_url: String,
}

fn end_of(row: &EncounterRow) -> Option<Timestamp> {
    row.end_time.as_deref().and_then(parse_stored).or_else(|| {
        parse_stored(&row.start_time).and_then(|start| {
            start
                .checked_add(SignedDuration::from_hours(DEFAULT_DURATION_HOURS))
                .ok()
        })
    })
}

/// The encounter as its calendar mails describe it.
pub(super) fn calendar_encounter(row: &EncounterRow, sphere_id: i64) -> encounter_mail::Encounter {
    let start = parse_stored(&row.start_time).unwrap_or(Timestamp::UNIX_EPOCH);
    encounter_mail::Encounter {
        id: row.id,
        share_code: row.share_code.clone(),
        title: row.title.clone(),
        description: row.description.clone(),
        place: row.place.clone(),
        start,
        end: end_of(row).unwrap_or(start),
        creator_id: row.creator_id,
        sphere_id,
    }
}

/// Mails the guests a change touches, in the surrounding transaction; nothing that changes who
/// is invited is charged here, so the budget never refuses.
async fn tell(
    context: &Context,
    row: &EncounterRow,
    reason: encounter_mail::Reason,
    guests: &[encounter_mail::Guest],
) -> laravel::Result<()> {
    let calendar = calendar_encounter(row, context.sphere.id);
    let sender = encounter_mail::sender(&calendar, context.sphere_origin()).await?;
    if encounter_mail::send((&calendar, reason, guests), &sender, context.now)
        .await?
        .is_err()
    {
        tracing::error!(
            encounter_id = row.id,
            "an uncharged encounter mail was refused a budget"
        );
    }
    Ok(())
}

fn ics_utc(at: Timestamp) -> String {
    at.strftime("%Y%m%dT%H%M%SZ").to_string()
}

fn query_encode(value: &str) -> String {
    value
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => char::from(byte).to_string(),
            b' ' => "+".to_owned(),
            other => format!("%{other:02X}"),
        })
        .collect()
}

fn details(row: &EncounterRow, page_url: &str) -> String {
    if row.description.is_empty() {
        page_url.to_owned()
    } else {
        format!("{}\n\n{page_url}", row.description)
    }
}

/// Django's `google_calendar_url` and `outlook_calendar_url`.
fn calendar_links(row: &EncounterRow, page_url: &str) -> (String, String) {
    let start = parse_stored(&row.start_time).unwrap_or(Timestamp::UNIX_EPOCH);
    let end = end_of(row).unwrap_or(start);
    let location = if row.place.is_empty() {
        String::new()
    } else {
        format!("&location={}", query_encode(&row.place))
    };
    let body = query_encode(&details(row, page_url));
    let google = format!(
        "https://calendar.google.com/calendar/render?action=TEMPLATE&text={}&dates={}/{}&details={body}{location}",
        query_encode(&row.title),
        ics_utc(start),
        ics_utc(end),
    );
    let iso = |at: Timestamp| at.strftime("%Y-%m-%dT%H:%M:%S+00:00").to_string();
    let outlook = format!(
        "https://outlook.live.com/calendar/0/action/compose?rru=addevent&subject={}&startdt={}&enddt={}&body={body}{location}",
        query_encode(&row.title),
        query_encode(&iso(start)),
        query_encode(&iso(end)),
    );
    (google, outlook)
}

#[derive(db::FromRow)]
struct AttendeeRow {
    name: String,
    email: String,
}

fn person(name: &str, email: &str) -> EncounterPerson {
    EncounterPerson {
        name: display_name(name, email),
        avatar: gravatar(email),
    }
}

/// Django's `format_datetime_range`, or the start's `DATE_FORMAT, TIME_FORMAT` when there is no end.
fn when(context: &Context, row: &EncounterRow) -> String {
    let locale = context.locale;
    let Some(start) = context.local(&row.start_time) else {
        return String::new();
    };
    row.end_time.as_deref().and_then(|end| context.local(end)).map_or_else(
        || {
            format!(
                "{}, {}",
                crate::dates::render(locale, &start, crate::dates::date_format(locale)),
                crate::dates::render(locale, &start, crate::dates::time_format(locale)),
            )
        },
        |end| {
            let now = context.now.to_zoned_datetime(context.zone.clone());
            crate::dates::range_label(locale, &start, &end, &now)
        },
    )
}

/// Django's `start_time|date:"DATETIME_FORMAT"`, the time line of the "Copy info" text.
fn share_when(context: &Context, row: &EncounterRow) -> String {
    context.local(&row.start_time).map_or_else(String::new, |start| {
        crate::dates::render(context.locale, &start, crate::dates::datetime_format(context.locale))
    })
}

/// Where the viewer stands with the encounter: its organizer outranks a signup.
async fn standing_of(context: &Context, row: &EncounterRow) -> laravel::Result<Standing> {
    let Some(user_id) = context.viewer.as_ref().map(|viewer| viewer.id) else {
        return Ok(Standing::Guest);
    };
    if user_id == row.creator_id {
        return Ok(Standing::Creator);
    }
    let encounter_id = row.id;
    let signed_up =
        db::query!("SELECT COUNT(*) FROM encounter_rsvp WHERE encounter_id = {encounter_id} AND user_id = {user_id}")
            .scalar::<i64>()
            .await?
            .unwrap_or(0);
    Ok(if signed_up > 0 {
        Standing::Attendee
    } else {
        Standing::Visitor
    })
}

pub(crate) async fn show(Params(code): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let Some(row) = encounter(&context, &code).await? else {
        return Err(laravel::abort(404));
    };
    let encounter_id = row.id;
    let attendees: Vec<AttendeeRow> = db::query!(
        "SELECT u.name AS name, u.email AS email FROM encounter_rsvp r JOIN \"user\" u ON u.id = r.user_id
          WHERE r.encounter_id = {encounter_id} ORDER BY r.creation_time, r.id"
    )
    .select_as()
    .await?;
    let standing = standing_of(&context, &row).await?;
    let taken = taken(encounter_id).await?;
    let spots_remaining = if row.max_participants > 0 {
        row.max_participants.saturating_sub(taken).max(0)
    } else {
        0
    };
    let share_url = format!("{}/e/{}/", context.sphere_origin(), row.share_code);
    let (google_url, outlook_url) = calendar_links(&row, &share_url);
    let when = when(&context, &row);
    set_title(&context, &row.title, false);
    set_encounter_preview(&context, &row);
    let shell = shell(&context).await?;
    let encounter = EncounterDetail {
        creator_discord: discord_username(row.creator_id).await?,
        share_info: share_info(&row, &share_when(&context, &row), &share_url),
        qr_url: format!("/e/{}/qr.svg", row.share_code),
        edit_url: format!("/encounters/{}/edit/", row.id),
        delete_url: format!("/encounters/{}/do/delete", row.id),
        invitees: invitees_for(standing, encounter_id).await?,
        description_html: if row.description.is_empty() {
            String::new()
        } else {
            markdown::to_html(&row.description)
        },
        creator: person(&row.creator_name, &row.creator_email),
        rsvp_count: i64::try_from(attendees.len()).unwrap_or(i64::MAX),
        attendees: attendees
            .iter()
            .map(|attendee| person(&attendee.name, &attendee.email))
            .collect(),
        is_full: row.max_participants > 0 && spots_remaining == 0,
        spots_remaining,
        max_participants: row.max_participants,
        standing,
        rsvp_url: format!("/encounters/{}/do/rsvp", row.share_code),
        cancel_url: format!("/encounters/{}/do/cancel-rsvp", row.share_code),
        ics_url: format!("/e/{}/calendar.ics", row.share_code),
        google_url,
        outlook_url,
        login_url: format!(
            "/crowd/auth0/do/login?next={}",
            encode_next(&format!("/e/{}/", row.share_code))
        ),
        share_url,
        start_iso: context.local(&row.start_time).map_or_default(|start| start.to_string()),
        start_utc: parse_stored(&row.start_time).map_or_default(|start| start.to_string()),
        when,
        is_public: row.is_public,
        header_image_url: (!row.header_image.is_empty()).then(|| uploads::url(&row.header_image)),
        title: row.title,
        game: row.game,
        place: row.place,
    };
    let parley_room = chat_room(encounter_id, &standing).await?;
    Ok(inertia::render("Encounter", props! { shell, encounter, parleyRoom => parley_room }).into_response())
}

async fn discord_username(user_id: i64) -> laravel::Result<String> {
    Ok(db::query!("SELECT discord_username FROM \"user\" WHERE id = {user_id}")
        .scalar::<String>()
        .await?
        .unwrap_or_default())
}

/// Django's `encounter_description`: when, where, then the description's opening words.
fn preview_description(context: &Context, row: &EncounterRow) -> String {
    let locale = context.locale;
    let mut parts = Vec::new();
    if let Some(start) = context.local(&row.start_time) {
        parts.push(format!(
            "{}, {}",
            crate::dates::render(locale, &start, crate::dates::date_format(locale)),
            crate::dates::render(locale, &start, crate::dates::time_format(locale)),
        ));
    }
    if !row.place.is_empty() {
        parts.push(format!("— {}", row.place));
    }
    let words = summary(&markdown::to_plain_text(&row.description));
    if !words.is_empty() {
        parts.push(format!("| {words}"));
    }
    parts.join(" ")
}

/// Django's `encounter/detail.html` link preview: the description above and the cover.
fn set_encounter_preview(context: &Context, row: &EncounterRow) {
    let image = (!row.header_image.is_empty()).then(|| uploads::url(&row.header_image));
    set_preview(
        context,
        &Preview {
            title: &page_title(context, &row.title, false),
            description: &preview_description(context, row),
            image: image.as_deref(),
        },
    );
}

/// Django's `chat_id`: the encounter's chat, for its creator and those signed up.
async fn chat_room(encounter_id: i64, standing: &Standing) -> laravel::Result<String> {
    if !matches!(standing, Standing::Creator | Standing::Attendee) {
        return Ok(String::new());
    }
    let chat = db::query!("SELECT id FROM parley_conversation WHERE encounter_id = {encounter_id}")
        .scalar::<i64>()
        .await?;
    Ok(chat.map_or_else(String::new, |chat| format!("conversation:{chat}")))
}

fn ics_escape(text: &str) -> String {
    text.replace("\r\n", "\n")
        .replace('\r', "\n")
        .replace('\\', "\\\\")
        .replace(';', "\\;")
        .replace(',', "\\,")
        .replace('\n', "\\n")
}

/// RFC 5545 folds content lines at 75 octets; continuations start with a space.
fn fold(line: &str) -> String {
    let mut chunks: Vec<String> = Vec::new();
    let mut current = String::new();
    let mut limit = MAX_LINE_OCTETS;
    for character in line.chars() {
        if current.len().saturating_add(character.len_utf8()) > limit {
            chunks.push(std::mem::take(&mut current));
            limit = MAX_LINE_OCTETS.saturating_sub(1);
        }
        current.push(character);
    }
    chunks.push(current);
    chunks.join("\r\n ")
}

/// Django's `CalendarEntry`: one happening as a calendar file describes it.
pub(crate) struct CalendarEntry<'a> {
    pub(crate) uid: String,
    pub(crate) title: &'a str,
    pub(crate) start: Timestamp,
    pub(crate) end: Option<Timestamp>,
    pub(crate) url: String,
    pub(crate) location: &'a str,
    pub(crate) description: &'a str,
}

/// Django's `ics_document` without an invite: one folded VEVENT in a VCALENDAR.
pub(crate) fn ics_document(entry: &CalendarEntry<'_>, stamped_at: Timestamp) -> String {
    let mut lines = vec![
        "BEGIN:VCALENDAR".to_owned(),
        "VERSION:2.0".to_owned(),
        format!("PRODID:{PRODID}"),
        "BEGIN:VEVENT".to_owned(),
        format!("UID:{}", entry.uid),
        format!("DTSTAMP:{}", ics_utc(stamped_at)),
        format!("DTSTART:{}", ics_utc(entry.start)),
    ];
    if let Some(end) = entry.end {
        lines.push(format!("DTEND:{}", ics_utc(end)));
    }
    lines.push(format!("SUMMARY:{}", ics_escape(entry.title)));
    if !entry.location.is_empty() {
        lines.push(format!("LOCATION:{}", ics_escape(entry.location)));
    }
    if !entry.description.is_empty() {
        lines.push(format!("DESCRIPTION:{}", ics_escape(entry.description)));
    }
    lines.push(format!("URL:{}", entry.url));
    lines.push("END:VEVENT".to_owned());
    lines.push("END:VCALENDAR".to_owned());
    lines.iter().map(|line| fold(line)).collect::<Vec<_>>().join("\r\n") + "\r\n"
}

/// Django's `EncounterIcsView`: the encounter as a calendar file.
pub(crate) async fn ics(Params(code): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let Some(row) = encounter(&context, &code).await? else {
        return Err(laravel::abort(404));
    };
    let entry = CalendarEntry {
        uid: format!("{}@ludamus", row.share_code),
        title: &row.title,
        start: parse_stored(&row.start_time).unwrap_or(Timestamp::UNIX_EPOCH),
        end: end_of(&row),
        url: format!("{}/e/{}/", context.sphere_origin(), row.share_code),
        location: &row.place,
        description: &row.description,
    };
    let body = ics_document(&entry, context.now);
    let disposition = format!("attachment; filename=\"{}.ics\"", row.share_code);
    Ok((
        [
            ("content-type", "text/calendar; charset=utf-8".to_owned()),
            ("content-disposition", disposition),
        ],
        body,
    )
        .into_response())
}

/// Django's `EncounterQrView`: the page's absolute link as an SVG QR code.
pub(crate) async fn qr(Params(code): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let Some(row) = encounter(&context, &code).await? else {
        return Err(laravel::abort(404));
    };
    let page_url = format!("{}/e/{}/", context.sphere_origin(), row.share_code);
    let body = crate::http::handlers::print::qr_svg_in(&page_url, "#1f2937");
    Ok(([("content-type", "image/svg+xml")], body).into_response())
}

fn back(code: &str) -> Response {
    Redirect::to(format!("/e/{code}/")).into_response()
}

/// Deletes the encounter in the caller's transaction as Django's cascade does: its signups go,
/// its invitations stay without it (`SET_NULL`), and its chat is emptied.
pub(crate) async fn remove(encounter_id: i64) -> laravel::Result<()> {
    db::query!("DELETE FROM encounter_rsvp WHERE encounter_id = {encounter_id}")
        .delete()
        .await?;
    db::query!("UPDATE encounter_invitee SET encounter_id = NULL WHERE encounter_id = {encounter_id}")
        .update()
        .await?;
    db::query!("DELETE FROM encounter WHERE id = {encounter_id}")
        .delete()
        .await?;
    crate::parley_owned::sync(crate::parley_owned::Owner::Encounter, encounter_id).await
}

/// Django's `EncounterDeleteActionView` and `EncounterService.delete_owned`: the creator's own
/// encounter of this sphere, its signups with it, its invitations kept without it (Django's
/// `SET_NULL`), and its chat emptied in the same transaction.
pub(crate) async fn destroy(Params(encounter_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if !enabled(&context) {
        return Err(laravel::abort(404));
    }
    let user_id = match signed_in(&context) {
        Ok(viewer) => viewer.id,
        Err(response) => return Ok(response),
    };
    let sphere_id = context.sphere.id;
    let deleted = write::transaction(async |_| {
        let owned: Option<String> = db::query!(
            "SELECT share_code FROM encounter WHERE id = {encounter_id} AND sphere_id = {sphere_id} AND creator_id = {user_id}"
        )
        .scalar()
        .await?;
        let Some(row) = (match owned {
            Some(code) => encounter(&context, &code).await?,
            None => None,
        }) else {
            return Ok(false);
        };
        // NOTE: read before the delete; signups and invitees go with it.
        let guests = encounter_mail::guests(&calendar_encounter(&row, sphere_id)).await?;
        remove(encounter_id).await?;
        tell(&context, &row, encounter_mail::Reason::Deleted, &guests).await?;
        Ok(true)
    })
    .await?;
    if !deleted {
        return Err(laravel::abort(404));
    }
    crate::note!(encounter_id, user_id, "encounter deleted");
    inertia::flash("success", context.locale.t("Encounter deleted."))?;
    Ok(Redirect::to("/".to_owned()).into_response())
}

pub(crate) async fn rsvp(Params(code): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let Some(row) = encounter(&context, &code).await? else {
        return Err(laravel::abort(404));
    };
    let (user_id, email, viewer_name) = match signed_in(&context) {
        Ok(viewer) => (viewer.id, viewer.email.clone(), viewer.name.clone()),
        Err(response) => return Ok(response),
    };
    let locale = context.locale;
    let key = format!("encounter_rsvp_rate:{}", crate::http::context::client_ip(&request));
    if laravel::rate_limit::attempt(&key, Limit::per(1, RSVP_THROTTLE_SECONDS.seconds()))
        .await?
        .is_err()
    {
        inertia::flash("error", locale.t("Please wait a moment before signing up again."))?;
        return Ok(back(&code));
    }
    let encounter_id = row.id;
    let now = context.now_stored();
    let max = row.max_participants;
    let outcome = write::transaction(async |tx| {
        // SAFETY: two signups at once must not both count a free place and overbook.
        write::lock_row("encounter", encounter_id).await?;
        let already = db::query!(
            tx,
            "SELECT COUNT(*) FROM encounter_rsvp WHERE encounter_id = {encounter_id} AND user_id = {user_id}"
        )
        .scalar::<i64>()
        .await?
        .unwrap_or(0);
        if already > 0 {
            return Ok("already");
        }
        let accepted = db::query!(
            tx,
            "SELECT COUNT(*) FROM encounter_invitee WHERE encounter_id = {encounter_id}
               AND lower(email) = lower({email}) AND status = 'accepted'"
        )
        .scalar::<i64>()
        .await?
        .unwrap_or(0);
        if max > 0 && accepted == 0 && taken(encounter_id).await? >= max {
            return Ok("full");
        }
        db::query!(
            tx,
            "INSERT INTO encounter_rsvp (creation_time, encounter_id, user_id) VALUES ({now}, {encounter_id}, {user_id})"
        )
        .insert()
        .await?;
        db::query!(
            tx,
            "UPDATE encounter_invitee SET status = 'accepted'
              WHERE encounter_id = {encounter_id} AND lower(email) = lower({email}) AND status <> 'removed'"
        )
        .update()
        .await?;
        crate::parley_owned::sync(crate::parley_owned::Owner::Encounter, encounter_id).await?;
        let guest = encounter_mail::guest_for(&viewer_name, &email, true);
        tell(&context, &row, encounter_mail::Reason::Joined, &[guest]).await?;
        Ok("created")
    })
    .await?;
    crate::note!(encounter_id, user_id, outcome, "encounter rsvp");
    match outcome {
        "full" => inertia::flash("error", locale.t("This encounter is full."))?,
        "already" => inertia::flash("warning", locale.t("You have already signed up."))?,
        _ => inertia::flash("success", locale.t("You have signed up!"))?,
    }
    Ok(back(&code))
}

/// Django's `EncounterService.cancel_rsvp`.
pub(crate) async fn cancel_rsvp(Params(code): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let Some(row) = encounter(&context, &code).await? else {
        return Err(laravel::abort(404));
    };
    let (user_id, email, viewer_name) = match signed_in(&context) {
        Ok(viewer) => (viewer.id, viewer.email.clone(), viewer.name.clone()),
        Err(response) => return Ok(response),
    };
    let encounter_id = row.id;
    write::transaction(async |tx| {
        let removed = db::query!(
            tx,
            "DELETE FROM encounter_rsvp WHERE encounter_id = {encounter_id} AND user_id = {user_id}"
        )
        .delete()
        .await?;
        if removed > 0 {
            db::query!(
                tx,
                "UPDATE encounter_invitee SET status = 'declined'
                  WHERE encounter_id = {encounter_id} AND lower(email) = lower({email}) AND status <> 'removed'"
            )
            .update()
            .await?;
            crate::parley_owned::sync(crate::parley_owned::Owner::Encounter, encounter_id).await?;
            let guest = encounter_mail::guest_for(&viewer_name, &email, true);
            tell(&context, &row, encounter_mail::Reason::Left, &[guest]).await?;
        }
        Ok(())
    })
    .await?;
    crate::note!(encounter_id, user_id, "encounter rsvp cancelled");
    inertia::flash(
        "success",
        context.locale.t("You have been removed from this encounter."),
    )?;
    Ok(back(&code))
}
