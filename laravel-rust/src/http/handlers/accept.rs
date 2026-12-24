//! Django's `ProposalAcceptPageView`: an organizer reads a pending proposal and puts it on
//! the timetable at a time (and, where the event has rooms, a space) they pick. Accepting
//! places it, logs the placement, widens the event's dates to fit and tells its people.

use crate::avatar::gravatar;
use crate::bell::{self, Bell};
use crate::write;
use std::collections::BTreeMap;

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::time::civil::DateTime;
use laravel::time::{SignedDuration, Timestamp};
use laravel::validation::InvalidInput;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::{Context, Locale, parse_stored, stored};
use crate::http::handlers::event::duration_label;
use crate::http::handlers::review_queue::offers_of;
use crate::http::shell::{display_name, set_title, shell};
use crate::jobs::{self, Mail};
use crate::stamp::Stamp;

const DEFAULT_DURATION_MINUTES: i64 = 60;
const WALL_CLOCK: &str = "%Y-%m-%dT%H:%M";

#[derive(db::FromRow)]
struct SessionRow {
    id: i64,
    title: String,
    description: String,
    status: String,
    duration: String,
    participants_limit: i64,
    min_age: i64,
    creation_time: Stamp,
    cover_image: String,
    contact_email: String,
    contact_language: String,
    facilitator_name: String,
    presenter_email: Option<String>,
    event_id: i64,
    event_name: String,
    event_start: Stamp,
    publication_time: Option<Stamp>,
    auto_confirm: bool,
    space_required: bool,
}

#[derive(db::FromRow)]
struct SpaceRow {
    id: i64,
    name: String,
    grp: String,
}

#[derive(db::FromRow)]
struct BusyRow {
    space_id: i64,
    start_time: Stamp,
    end_time: Stamp,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "AcceptSpace")]
struct SpaceOption {
    id: i64,
    name: String,
    group: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "AcceptProposal")]
struct Proposal {
    id: i64,
    title: String,
    description: String,
    host: String,
    host_avatar: Option<String>,
    contact_email: String,
    cover_url: Option<String>,
    seats: i64,
    length: String,
    min_age: i64,
    submitted: String,
    offers: Vec<String>,
    // Django's `field_values`: every answer, the ones the public programme hides too.
    fields: Vec<crate::http::handlers::field_answers::FieldAnswer>,
}

/// Django's `duration_minutes`: `PT1H30M` is 90; anything else the default hour.
pub(crate) fn duration_minutes(iso: &str) -> i64 {
    let Some(rest) = iso.strip_prefix("PT") else {
        return DEFAULT_DURATION_MINUTES;
    };
    let (hours, rest) = rest
        .split_once('H')
        .map_or((0, rest), |(hours, rest)| (hours.parse::<i64>().unwrap_or(0), rest));
    let minutes = rest
        .strip_suffix('M')
        .and_then(|minutes| minutes.parse::<i64>().ok())
        .unwrap_or(0);
    let total = hours.saturating_mul(60).saturating_add(minutes);
    if total > 0 { total } else { DEFAULT_DURATION_MINUTES }
}

fn wall_clock(context: &Context, at: Timestamp) -> String {
    at.to_zoned_datetime(context.zone.clone())
        .strftime(WALL_CLOCK)
        .to_string()
}

async fn session(context: &Context, slug: &str, session_id: i64) -> laravel::Result<Option<SessionRow>> {
    let sphere_id = context.sphere.id;
    db::query!(
        "SELECT s.id AS id, s.title AS title, s.description AS description, s.status AS status,
                s.duration AS duration, s.participants_limit AS participants_limit, s.min_age AS min_age,
                s.creation_time AS creation_time, s.cover_image AS cover_image,
                s.contact_email AS contact_email, s.contact_language AS contact_language,
                s.facilitator_name AS facilitator_name,                 u.email AS presenter_email, e.id AS event_id, e.name AS event_name,
                e.start_time AS event_start, e.publication_time AS publication_time,
                e.auto_confirm_sessions AS auto_confirm,
                COALESCE(e.require_session_space, sp.require_session_space) AS space_required
         FROM session s
         JOIN event e ON e.id = s.event_id
         JOIN sphere sp ON sp.id = e.sphere_id
         LEFT JOIN \"user\" u ON u.id = s.presenter_id
         WHERE s.id = {session_id} AND e.slug = {slug} AND e.sphere_id = {sphere_id}
           AND s.deleted_at IS NULL AND e.deleted_at IS NULL"
    )
    .select_one_as()
    .await
}

/// Only childless spaces are bookable, each grouped under its parent's name.
async fn space_options(event_id: i64) -> laravel::Result<Vec<SpaceRow>> {
    db::query!(
        "SELECT s.id AS id, s.name AS name, COALESCE(p.name, '') AS grp
         FROM space s LEFT JOIN space p ON p.id = s.parent_id
         WHERE s.event_id = {event_id} AND NOT EXISTS (SELECT 1 FROM space c WHERE c.parent_id = s.id)
         ORDER BY s.\"order\", s.name"
    )
    .select_as()
    .await
}

/// Why the request does not reach the page: answered the way Django's `_load` answers.
async fn load(
    request: &Request,
    slug: &str,
    session_id: i64,
) -> laravel::Result<Result<(Context, SessionRow), Response>> {
    let context = Context::load(request).await?;
    if context.viewer.is_none() {
        let login = format!("/crowd/login-required/?next={}", context.path);
        return Ok(Err(Redirect::to(login).into_response()));
    }
    let Some(row) = session(&context, slug, session_id).await? else {
        inertia::flash("error", context.locale.t("Session not found."))?;
        return Ok(Err(Redirect::to("/".to_owned()).into_response()));
    };
    let event_url = format!("/event/{slug}/");
    if row.status != "pending" {
        inertia::flash("error", context.locale.t("This proposal has already been accepted."))?;
        return Ok(Err(Redirect::to(event_url).into_response()));
    }
    if !context.may_write_panel() {
        let message = context
            .locale
            .t("You don't have permission to accept proposals for this event.");
        inertia::flash("error", message)?;
        return Ok(Err(Redirect::to(event_url).into_response()));
    }
    Ok(Ok((context, row)))
}

macro_rules! loaded {
    ($request:expr, $slug:expr, $session:expr) => {
        match load(&$request, &$slug, $session).await? {
            Ok(loaded) => loaded,
            Err(response) => return Ok(response),
        }
    };
}

/// Django's `_initial_start`: the first time offered, never before the event opens that day.
fn initial_start(context: &Context, row: &SessionRow, first_offer: Option<Timestamp>) -> String {
    let opening = parse_stored(&row.event_start).unwrap_or(context.now);
    let Some(offered) = first_offer else {
        return wall_clock(context, opening);
    };
    let day = |at: Timestamp| at.to_zoned_datetime(context.zone.clone()).date();
    let start = if day(offered) == day(opening) {
        offered.max(opening)
    } else {
        offered
    };
    wall_clock(context, start)
}

/// Django's `_busy_windows`: when each space is held by another session, as wall clocks.
async fn busy_windows(
    context: &Context,
    event_id: i64,
    session_id: i64,
) -> laravel::Result<BTreeMap<String, Vec<[String; 2]>>> {
    let busy_rows: Vec<BusyRow> = db::query!(
        "SELECT a.space_id AS space_id, a.start_time AS start_time, a.end_time AS end_time
         FROM agenda_item a JOIN session s ON s.id = a.session_id
         WHERE s.event_id = {event_id} AND a.session_id != {session_id} AND a.space_id IS NOT NULL
         ORDER BY a.start_time, a.end_time"
    )
    .select_as()
    .await?;
    let mut busy: BTreeMap<String, Vec<[String; 2]>> = BTreeMap::new();
    for window in busy_rows {
        let (Some(start), Some(end)) = (parse_stored(&window.start_time), parse_stored(&window.end_time)) else {
            continue;
        };
        busy.entry(window.space_id.to_string())
            .or_default()
            .push([wall_clock(context, start), wall_clock(context, end)]);
    }

    Ok(busy)
}

pub(crate) async fn show(
    Params((slug, session_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let (context, row) = loaded!(request, slug, session_id);
    let offers = offers_of(&context, session_id, "l, M j").await?;
    let spaces = space_options(row.event_id).await?;
    let busy = busy_windows(&context, row.event_id, session_id).await?;

    let minutes = duration_minutes(&row.duration);
    let hint = if offers.is_empty() {
        context
            .locale
            .t("When this session starts. It runs for %(minutes)s minutes.")
            .replace("%(minutes)s", &minutes.to_string())
    } else {
        let times: Vec<&str> = offers.iter().map(|(_, label)| label.as_str()).collect();
        context
            .locale
            .t("The facilitator offered: %(times)s")
            .replace("%(times)s", &times.join(", "))
    };
    let start = initial_start(&context, &row, offers.first().map(|(opens, _)| *opens));
    let created = context
        .local(&row.creation_time)
        .map_or_default(|at| crate::dates::render(context.locale, &at, "M j, Y"));
    let blocked = row.space_required && spaces.is_empty();
    let asks_space = !spaces.is_empty() || row.space_required;
    let host = display_name(&row.facilitator_name, &row.facilitator_name);
    let proposal = Proposal {
        id: row.id,
        title: row.title.clone(),
        description: crate::markdown::to_html(&row.description),
        host,
        host_avatar: row
            .presenter_email
            .as_deref()
            .filter(|email| !email.is_empty())
            .and_then(gravatar),
        contact_email: row.contact_email.clone(),
        cover_url: (!row.cover_image.is_empty()).then(|| crate::uploads::url(&row.cover_image)),
        seats: row.participants_limit,
        length: duration_label(&row.duration),
        min_age: row.min_age,
        submitted: created,
        offers: offers.into_iter().map(|(_, label)| label).collect(),
        fields: crate::http::handlers::field_answers::read(context.locale, row.id, false).await?,
    };
    set_title(
        &context,
        &format!("{} • {}", context.locale.t("Accept Proposal"), row.title),
        true,
    );
    let shell = shell(&context).await?;
    Ok(inertia::render(
        "Accept",
        props! {
            shell,
            proposal,
            eventUrl => format!("/event/{slug}/"),
            action => format!("/event/{slug}/session/{session_id}/accept/"),
            blocked,
            asksSpace => asks_space,
            spaceRequired => row.space_required,
            spaces => spaces.into_iter().map(|space| SpaceOption { id: space.id, name: space.name, group: space.grp }).collect::<Vec<_>>(),
            start,
            hint,
            durationMinutes => minutes,
            busy,
        },
    )
    .into_response())
}

#[laravel::input]
pub(crate) struct AcceptInput {
    space: Option<String>,
    start_time: Option<String>,
}

/// The posted wall clock read in the event's timezone, as Django's `clean_start_time` reads it.
fn parse_start(context: &Context, raw: &str) -> Option<Timestamp> {
    let civil: DateTime = raw.trim().get(..16)?.parse().ok()?;
    civil
        .to_zoned_datetime(context.zone.clone())
        .ok()
        .map(|zoned| zoned.timestamp())
}

struct Placement {
    space_id: Option<i64>,
    start: Timestamp,
    end: Timestamp,
}

async fn validated(context: &Context, row: &SessionRow, input: &AcceptInput) -> laravel::Result<Placement> {
    let mut errors = InvalidInput::new();
    let spaces = space_options(row.event_id).await?;
    let raw_space = input.space.as_deref().unwrap_or_default().trim();
    let space_id = if raw_space.is_empty() && !row.space_required {
        None
    } else {
        let chosen = raw_space
            .parse::<i64>()
            .ok()
            .filter(|id| spaces.iter().any(|space| space.id == *id));
        if chosen.is_none() {
            errors.add("space", context.locale.t("Invalid space selection."));
        }
        chosen
    };
    let start = parse_start(context, input.start_time.as_deref().unwrap_or_default());
    if start.is_none() {
        errors.add("start_time", context.locale.t("Enter a valid date/time."));
    }
    let end = start.and_then(|at| {
        at.checked_add(SignedDuration::from_mins(duration_minutes(&row.duration)))
            .ok()
    });
    let published = row.publication_time.as_deref().and_then(parse_stored);
    if let (Some(at), Some(published)) = (start, published)
        && at < published
        && parse_stored(&row.event_start).is_some_and(|opening| at < opening)
    {
        errors.add(
            "start_time",
            context
                .locale
                .t("This is before the event is published. Move the publication time in the event settings first."),
        );
    }
    match (start, end) {
        (Some(start), Some(end)) if errors.is_empty() => Ok(Placement { space_id, start, end }),
        _ => Err(errors.into()),
    }
}

#[derive(db::FromRow)]
struct Recipient {
    id: i64,
    email: String,
    email_verified: bool,
    language: String,
}

/// What Django's `announce_acceptance` needs to know about the accepted session.
pub(crate) struct Accepted<'a> {
    pub(crate) session_id: i64,
    pub(crate) title: &'a str,
    pub(crate) event_name: &'a str,
    pub(crate) contact_email: &'a str,
    pub(crate) contact_language: &'a str,
    pub(crate) placed: bool,
}

/// Django's `_acceptance_copy`, in the recipient's language: the title cut as `Truncator.chars`
/// cuts it, ending in an ellipsis.
pub(crate) fn acceptance_copy(language: &str, accepted: &Accepted<'_>) -> (String, String) {
    let locale = Locale::of(language);
    let title = bell::title(&locale.t("Accepted: %(session)s").replace("%(session)s", accepted.title));
    let body = if accepted.placed {
        locale.t("Your proposal for %(event)s was accepted and added to the agenda.")
    } else {
        locale.t(
            "Your proposal for %(event)s was accepted. It will appear on the agenda once the organizers give it a time and place.",
        )
    };
    (title, body.replace("%(event)s", accepted.event_name))
}

/// Django's `announce_acceptance`: each account behind the session hears once; a proposal
/// sent without one is answered at the address it came from, once. The bells and the mail
/// jobs are written in the caller's transaction, so the mail goes only once it commits.
pub(crate) async fn announce(
    tx: &mut db::AnyTransaction<'_>,
    row: &Accepted<'_>,
    url: &str,
    now: &Stamp,
) -> laravel::Result<()> {
    let mails = announcements(tx, row, url, now).await?;
    jobs::dispatch_mails(mails).await
}

async fn announcements(
    tx: &mut db::AnyTransaction<'_>,
    row: &Accepted<'_>,
    url: &str,
    now: &Stamp,
) -> laravel::Result<Vec<Mail>> {
    let session_id = row.session_id;
    let recipients: Vec<Recipient> = db::query!(
        tx,
        "SELECT id, email, email_verified, language FROM \"user\"
         WHERE id IN (SELECT presenter_id FROM session WHERE id = {session_id}
                      UNION SELECT f.user_id FROM session_facilitators sf JOIN facilitator f ON f.id = sf.facilitator_id
                            WHERE sf.session_id = {session_id})
         ORDER BY id"
    )
    .select_as()
    .await?;
    let mut mails = Vec::new();
    if recipients.is_empty() {
        if row.contact_email.is_empty() || row.contact_language.is_empty() {
            crate::note!(session_id, "accepted session has no one to notify");
            return Ok(mails);
        }
        let marked = db::query!(
            tx,
            "UPDATE session SET acceptance_mailed_at = {now} WHERE id = {session_id} AND acceptance_mailed_at IS NULL"
        )
        .update()
        .await?;
        if marked > 0 {
            let (subject, body) = acceptance_copy(row.contact_language, row);
            mails.push(Mail::new(
                row.contact_email.to_owned(),
                subject,
                format!("{body}\n\n{url}"),
            ));
        }
        return Ok(mails);
    }
    for recipient in recipients {
        let recipient_id = recipient.id;
        let told = db::query!(
            tx,
            "SELECT COUNT(*) FROM notification WHERE recipient_id = {recipient_id} AND kind = 'proposal_accepted'
               AND CAST(payload ->> 'session_id' AS INTEGER) = {session_id}"
        )
        .scalar::<i64>()
        .await?
        .unwrap_or(0);
        if told > 0 {
            continue;
        }
        let (title, body) = acceptance_copy(&recipient.language, row);
        let payload = serde_json::json!({ "session_id": session_id }).to_string();
        bell::ring(
            recipient_id,
            Bell {
                kind: "proposal_accepted",
                title: &title,
                body: &body,
                url,
                payload: &payload,
            },
            now,
        )
        .await?;
        if recipient.email_verified && !recipient.email.is_empty() {
            mails.push(Mail::new(recipient.email, title, format!("{body}\n\n{url}")));
        }
    }
    Ok(mails)
}

/// What [`place`] came to.
enum Placing {
    Placed,
    AlreadyAccepted,
    /// The chosen room was deleted or split up since the form was read.
    NoRoom,
}

/// Django's `accept_session` for a pending proposal: status, placement, its log, the
/// event's dates widened to fit, and the people behind it told, in one transaction.
async fn place(context: &Context, slug: &str, row: &SessionRow, placement: &Placement) -> laravel::Result<Placing> {
    let (session_id, event_id) = (row.id, row.event_id);
    let user_id = context.viewer.as_ref().map(|viewer| viewer.id);
    let now = context.now_stored();
    let (start, end) = (stored(placement.start), stored(placement.end));
    let space_id = placement.space_id;
    let confirmed = row.auto_confirm;
    let url = format!("{}/event/{slug}/?session={session_id}", context.sphere_origin());
    write::transaction(async |tx| {
        // SAFETY: the second of two organizers accepting at once waits here, then reads
        // `accepted` and stops, where it would insert a second agenda item and fail.
        write::lock_row("event", event_id).await?;
        write::lock_row("session", session_id).await?;
        let status = db::query!(
            tx,
            "SELECT status FROM session WHERE id = {session_id} AND deleted_at IS NULL"
        )
        .scalar::<String>()
        .await?;
        let placed = db::query!(tx, "SELECT COUNT(*) FROM agenda_item WHERE session_id = {session_id}")
            .scalar::<i64>()
            .await?
            .unwrap_or(0);
        if status.as_deref() != Some("pending") || placed > 0 {
            return Ok(Placing::AlreadyAccepted);
        }
        if let Some(space_id) = space_id
            && !space_options(event_id).await?.iter().any(|space| space.id == space_id)
        {
            return Ok(Placing::NoRoom);
        }
        db::query!(
            tx,
            "UPDATE event SET start_time = CASE WHEN {start} < start_time THEN {start} ELSE start_time END,
                 end_time = CASE WHEN {end} > end_time THEN {end} ELSE end_time END WHERE id = {event_id}"
        )
        .update()
        .await?;
        db::query!(
            tx,
            "UPDATE session SET status = 'accepted', schedule_confirmed = {confirmed}, modification_time = {now}
             WHERE id = {session_id}"
        )
        .update()
        .await?;
        db::query!(
            tx,
            "INSERT INTO agenda_item (session_id, start_time, end_time, space_id)
             VALUES ({session_id}, {start}, {end}, {space_id})"
        )
        .insert()
        .await?;
        db::query!(
            tx,
            "INSERT INTO schedule_change_log (action, old_start_time, old_end_time, new_start_time, new_end_time,
                 creation_time, event_id, new_space_id, old_space_id, session_id, user_id, acknowledged_by_id,
                 acknowledgement_time, important, moved_from_id)
             VALUES ('assign', NULL, NULL, {start}, {end}, {now}, {event_id}, {space_id}, NULL, {session_id},
                 {user_id}, NULL, NULL, FALSE, NULL)"
        )
        .insert()
        .await?;
        let accepted = Accepted {
            session_id,
            title: &row.title,
            event_name: &row.event_name,
            contact_email: &row.contact_email,
            contact_language: &row.contact_language,
            placed: true,
        };
        announce(tx, &accepted, &url, &now).await?;
        Ok(Placing::Placed)
    })
    .await
}

pub(crate) async fn store(
    Params((slug, session_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let (context, row) = loaded!(request, slug, session_id);
    let input: AcceptInput = request.parse()?;
    let placement = validated(&context, &row, &input).await?;
    let event_url = format!("/event/{slug}/");
    match place(&context, &slug, &row, &placement).await? {
        Placing::Placed => {}
        Placing::AlreadyAccepted => {
            inertia::flash("error", context.locale.t("This proposal has already been accepted."))?;
            return Ok(Redirect::to(event_url).into_response());
        }
        Placing::NoRoom => {
            return Err(InvalidInput::new()
                .with("space", context.locale.t("Invalid space selection."))
                .into());
        }
    }
    crate::note!(
        event_id = row.event_id,
        session_id,
        space_id = placement.space_id,
        "proposal accepted"
    );
    let message = context
        .locale
        .t("Proposal '{}' has been accepted and added to the agenda.")
        .replace("{}", &row.title);
    inertia::flash("success", message)?;
    Ok(Redirect::to(event_url).into_response())
}
