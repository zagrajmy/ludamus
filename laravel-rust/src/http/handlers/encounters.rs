//! Encounters (Django's `encounter` views): the create form, the shared detail page under
//! `/e/<share code>/`, its calendar file, and the signed-in guest's join and leave. Every
//! encounter is read by share code within the sphere the host serves, and a sphere whose
//! policy turns encounters off answers 404 on every route.

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::rate_limit::Limit;
use laravel::time::{SignedDuration, Timestamp};
use laravel::validation::InvalidInput;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::{Context, parse_stored};
use crate::http::handlers::crowd::{fields, signed_in};
use crate::http::shell::{display_name, encode_next, gravatar, set_title, shell};
use crate::markdown;

const SHARE_CODE_LENGTH: usize = 6;
const SHARE_CODE_ATTEMPTS: usize = 8;
const TEXT_MAX_LENGTH: usize = 255;
/// Django's `ENCOUNTER_RSVP_THROTTLE_SECONDS`.
const RSVP_THROTTLE_SECONDS: i64 = 60;
/// Django's `ENCOUNTER_DEFAULT_DURATION`: an open-ended encounter lasts two hours in a calendar.
const DEFAULT_DURATION_HOURS: i64 = 2;
const PRODID: &str = "-//Zagrajmy//Ludamus//PL";
const MAX_LINE_OCTETS: usize = 75;

/// Django's `_EncounterGate`: whether the sphere runs encounters at all.
fn enabled(context: &Context) -> bool {
    context.sphere.encounters_policy != "none"
}

/// Django's `EncounterService.can_create`.
fn can_create(context: &Context) -> bool {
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
    title: String,
    description: String,
    game: String,
    start_time: String,
    end_time: String,
    place: String,
    max_participants: String,
    is_public: bool,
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
    Ok(inertia::render("EncounterCreate", props! { shell, values }).into_response())
}

struct Cleaned {
    title: String,
    description: String,
    game: String,
    start: String,
    end: Option<String>,
    place: String,
    max_participants: i64,
    is_public: bool,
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

fn moment(context: &Context, errors: &mut InvalidInput, field: &str, value: &str, required: bool) -> Option<String> {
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
fn clean(context: &Context, input: &std::collections::HashMap<String, String>) -> Result<Cleaned, InvalidInput> {
    let get = |name: &str| input.get(name).map_or("", String::as_str);
    let mut errors = InvalidInput::new();
    let title = text(context, &mut errors, "title", get("title"), true);
    let game = text(context, &mut errors, "game", get("game"), false);
    let place = text(context, &mut errors, "place", get("place"), false);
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
    let creator_id = match signed_in(&context) {
        Ok(viewer) => viewer.id,
        Err(response) => return Ok(response),
    };
    let input = fields(&request)?;
    let cleaned = match clean(&context, &input) {
        Ok(cleaned) => cleaned,
        Err(errors) => return Err(errors.into()),
    };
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
    } = &cleaned;
    for _ in 0..SHARE_CODE_ATTEMPTS {
        let code = share_code();
        let taken = db::query!("SELECT COUNT(*) FROM encounter WHERE share_code = {code}")
            .scalar::<i64>()
            .await?
            .unwrap_or(0);
        if taken > 0 {
            continue;
        }
        let id = db::query!(
            "INSERT INTO encounter (title, description, game, start_time, end_time, place, max_participants,
                 share_code, header_image, creation_time, creator_id, sphere_id, header_image_original_name,
                 is_public)
             VALUES ({title}, {description}, {game}, {start}, {end}, {place}, {max_participants}, {code}, '',
                 {now}, {creator_id}, {sphere_id}, '', {is_public})
             RETURNING id"
        )
        .insert_returning_id()
        .await?;
        tracing::info!(encounter_id = id, sphere_id, creator_id, "encounter created");
        return Ok(Redirect::to(format!("/e/{code}/")).into_response());
    }
    Err(laravel::abort(500))
}

#[derive(db::FromRow)]
struct EncounterRow {
    id: i64,
    title: String,
    description: String,
    game: String,
    start_time: String,
    end_time: Option<String>,
    place: String,
    max_participants: i64,
    share_code: String,
    is_public: bool,
    creator_id: i64,
    creator_name: String,
    creator_email: String,
}

async fn encounter(context: &Context, code: &str) -> laravel::Result<Option<EncounterRow>> {
    if !enabled(context) {
        return Ok(None);
    }
    let sphere_id = context.sphere.id;
    db::query!(
        "SELECT e.id AS id, e.title AS title, e.description AS description, e.game AS game,
                e.start_time AS start_time, e.end_time AS end_time, e.place AS place,
                e.max_participants AS max_participants, e.share_code AS share_code, e.is_public AS is_public,
                e.creator_id AS creator_id, u.name AS creator_name, u.email AS creator_email
           FROM encounter e JOIN user u ON u.id = e.creator_id
          WHERE e.share_code = {code} AND e.sphere_id = {sphere_id}"
    )
    .select_one_as()
    .await
}

/// Signups plus accepted invitees who hold a spot without one (Django's `has_room` count).
async fn taken(encounter_id: i64) -> laravel::Result<i64> {
    Ok(db::query!(
        "SELECT (SELECT COUNT(*) FROM encounter_rsvp WHERE encounter_id = {encounter_id})
              + (SELECT COUNT(*) FROM encounter_invitee i
                  WHERE i.encounter_id = {encounter_id} AND i.status = 'accepted'
                    AND NOT EXISTS (SELECT 1 FROM encounter_rsvp r JOIN user u ON u.id = r.user_id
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
    is_public: bool,
    description_html: String,
    creator: EncounterPerson,
    attendees: Vec<EncounterPerson>,
    rsvp_count: i64,
    max_participants: i64,
    spots_remaining: i64,
    is_full: bool,
    standing: Standing,
    share_url: String,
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

/// The encounter's time as the page states it: one date when it ends the day it starts.
fn when(context: &Context, row: &EncounterRow) -> String {
    let locale = context.locale;
    let local_start = context.local(&row.start_time);
    match (
        local_start.as_ref(),
        row.end_time.as_deref().and_then(|end| context.local(end)),
    ) {
        (Some(start), Some(end)) if start.date() == end.date() => format!(
            "{}, {}–{}",
            crate::dates::render(locale, start, "j F Y"),
            crate::dates::render(locale, start, "H:i"),
            crate::dates::render(locale, &end, "H:i"),
        ),
        (Some(start), Some(end)) => format!(
            "{} – {}",
            crate::dates::render(locale, start, "j F Y, H:i"),
            crate::dates::render(locale, &end, "j F Y, H:i"),
        ),
        (Some(start), None) => crate::dates::render(locale, start, "j F Y, H:i"),
        (None, _) => String::new(),
    }
}

pub(crate) async fn show(Params(code): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let Some(row) = encounter(&context, &code).await? else {
        return Err(laravel::abort(404));
    };
    let encounter_id = row.id;
    let attendees: Vec<AttendeeRow> = db::query!(
        "SELECT u.name AS name, u.email AS email FROM encounter_rsvp r JOIN user u ON u.id = r.user_id
          WHERE r.encounter_id = {encounter_id} ORDER BY r.creation_time, r.id"
    )
    .select_as()
    .await?;
    let viewer_id = context.viewer.as_ref().map(|viewer| viewer.id);
    let has_rsvpd = match viewer_id {
        Some(user_id) => {
            db::query!(
                "SELECT COUNT(*) FROM encounter_rsvp WHERE encounter_id = {encounter_id} AND user_id = {user_id}"
            )
            .scalar::<i64>()
            .await?
            .unwrap_or(0)
                > 0
        }
        None => false,
    };
    let standing = match viewer_id {
        None => Standing::Guest,
        Some(id) if id == row.creator_id => Standing::Creator,
        Some(_) if has_rsvpd => Standing::Attendee,
        Some(_) => Standing::Visitor,
    };
    let taken = taken(encounter_id).await?;
    let spots_remaining = if row.max_participants > 0 {
        row.max_participants.saturating_sub(taken).max(0)
    } else {
        0
    };
    let share_url = format!("{}/e/{}/", context.sphere_origin(), row.share_code);
    let (google_url, outlook_url) = calendar_links(&row, &share_url);
    let local_start = context.local(&row.start_time);
    let when = when(&context, &row);
    set_title(&context, &row.title, false);
    let shell = shell(&context).await?;
    let path = format!("/e/{}/", row.share_code);
    let encounter = EncounterDetail {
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
        login_url: format!("/crowd/auth0/do/login?next={}", encode_next(&path)),
        share_url,
        start_iso: local_start.map_or_default(|start| start.to_string()),
        when,
        is_public: row.is_public,
        title: row.title,
        game: row.game,
        place: row.place,
    };
    Ok(inertia::render("Encounter", props! { shell, encounter }).into_response())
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

/// Django's `EncounterIcsView`: the encounter as a calendar file.
pub(crate) async fn ics(Params(code): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let Some(row) = encounter(&context, &code).await? else {
        return Err(laravel::abort(404));
    };
    let page_url = format!("{}/e/{}/", context.sphere_origin(), row.share_code);
    let start = parse_stored(&row.start_time).unwrap_or(Timestamp::UNIX_EPOCH);
    let mut lines = vec![
        "BEGIN:VCALENDAR".to_owned(),
        "VERSION:2.0".to_owned(),
        format!("PRODID:{PRODID}"),
        "BEGIN:VEVENT".to_owned(),
        format!("UID:{}@ludamus", row.share_code),
        format!("DTSTAMP:{}", ics_utc(context.now)),
        format!("DTSTART:{}", ics_utc(start)),
    ];
    if let Some(end) = end_of(&row) {
        lines.push(format!("DTEND:{}", ics_utc(end)));
    }
    lines.push(format!("SUMMARY:{}", ics_escape(&row.title)));
    if !row.place.is_empty() {
        lines.push(format!("LOCATION:{}", ics_escape(&row.place)));
    }
    if !row.description.is_empty() {
        lines.push(format!("DESCRIPTION:{}", ics_escape(&row.description)));
    }
    lines.push(format!("URL:{page_url}"));
    lines.push("END:VEVENT".to_owned());
    lines.push("END:VCALENDAR".to_owned());
    let body = lines.iter().map(|line| fold(line)).collect::<Vec<_>>().join("\r\n") + "\r\n";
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

/// Django's `get_client_ip`.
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

fn back(code: &str) -> Response {
    Redirect::to(format!("/e/{code}/")).into_response()
}

/// Django's `EncounterService.rsvp`; the mail a join sends is not sent here.
pub(crate) async fn rsvp(Params(code): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let Some(row) = encounter(&context, &code).await? else {
        return Err(laravel::abort(404));
    };
    let (user_id, email) = match signed_in(&context) {
        Ok(viewer) => (viewer.id, viewer.email.clone()),
        Err(response) => return Ok(response),
    };
    let locale = context.locale;
    let key = format!("encounter_rsvp_rate:{}", client_ip(&request));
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
    let outcome = db::transaction(async |tx| {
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
              WHERE encounter_id = {encounter_id} AND lower(email) = lower({email})"
        )
        .update()
        .await?;
        Ok("created")
    })
    .await?;
    tracing::info!(encounter_id, user_id, outcome, "encounter rsvp");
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
    let (user_id, email) = match signed_in(&context) {
        Ok(viewer) => (viewer.id, viewer.email.clone()),
        Err(response) => return Ok(response),
    };
    let encounter_id = row.id;
    db::transaction(async |tx| {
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
                  WHERE encounter_id = {encounter_id} AND lower(email) = lower({email})"
            )
            .update()
            .await?;
        }
        Ok(())
    })
    .await?;
    tracing::info!(encounter_id, user_id, "encounter rsvp cancelled");
    inertia::flash(
        "success",
        context.locale.t("You have been removed from this encounter."),
    )?;
    Ok(back(&code))
}
