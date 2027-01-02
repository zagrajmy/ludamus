//! What the schedule tab writes (Django's `TimetableService.assign_session`,
//! `unassign_session`, `revert_change` and `set_session_confirmed`): placing or moving a
//! session, taking it off, confirming its time, and undoing the latest logged change.
//! Each session, room and log row is read within the URL's event; a foreign one is a 422
//! that writes nothing, as Django answers.

use crate::http::forms::positive_id;
use crate::write;
use laravel::db;
use laravel::http::{Redirect, StatusCode, header};
use laravel::prelude::*;
use laravel::time::Timestamp;

use crate::http::context::{parse_stored, stored};
use crate::http::handlers::enroll;
use crate::http::handlers::panel_timetable::{event_row, load_spaces};
use crate::http::panel::{Panel, panel};
use crate::stamp::Stamp;
use crate::timetable;

#[laravel::input]
pub(crate) struct AssignInput {
    session_pk: Option<String>,
    space_pk: Option<String>,
    start_time: Option<String>,
    end_time: Option<String>,
}

#[laravel::input]
pub(crate) struct SessionInput {
    session_pk: Option<String>,
    confirmed: Option<String>,
}

#[laravel::input]
pub(crate) struct RevertInput {
    log_pk: Option<String>,
}

/// Django's `PlacementRejection`.
pub(crate) enum Rejection {
    Invalid,
    NotAccepted,
    SpaceRequired,
    BeforePublication,
}

pub(crate) fn unprocessable() -> Response {
    StatusCode::UNPROCESSABLE_ENTITY.into_response()
}

fn rejected(panel: &Panel, rejection: &Rejection) -> Response {
    let message = match rejection {
        Rejection::NotAccepted => "Only accepted sessions can be placed on the schedule.",
        Rejection::SpaceRequired => "This event places every session in a space. Drop it in a room.",
        Rejection::BeforePublication => {
            "This is before the event is published. Move the publication time in the event settings first."
        }
        Rejection::Invalid => "This placement is invalid.",
    };
    (
        StatusCode::UNPROCESSABLE_ENTITY,
        [(header::CONTENT_TYPE, "text/plain; charset=utf-8")],
        panel.t(message),
    )
        .into_response()
}

fn changed() -> Response {
    (StatusCode::NO_CONTENT, [("hx-trigger", r#"{"timetableChanged": {}}"#)]).into_response()
}

#[derive(db::FromRow)]
struct Placed {
    space_id: Option<i64>,
    start_time: Stamp,
    end_time: Stamp,
}

/// A placement to write: the session, its room (none for "No space") and its hours.
pub(crate) struct Target {
    pub(crate) session_id: i64,
    pub(crate) space_id: Option<i64>,
    pub(crate) start: Timestamp,
    pub(crate) end: Timestamp,
}

/// Why a placement writes nothing: a session or room outside the event (Django's
/// `NotFoundError`), or one of Django's placement rejections.
pub(crate) enum Refusal {
    NotFound,
    Rejected(Rejection),
}

async fn session_status(event_id: i64, session_id: i64) -> laravel::Result<Option<String>> {
    db::query!("SELECT status FROM session WHERE id = {session_id} AND event_id = {event_id} AND deleted_at IS NULL")
        .scalar::<String>()
        .await
}

/// Django's checks before a placement writes anything: the session and room belong to the
/// event, a room where the event requires one, an accepted session, and no start before
/// the event is published. [`place`] runs them inside its write.
async fn refusal(event_id: i64, target: &Target) -> laravel::Result<Option<Refusal>> {
    let Some(status) = session_status(event_id, target.session_id).await? else {
        return Ok(Some(Refusal::NotFound));
    };
    let event = event_row(event_id).await?.or_abort(404)?;
    if let Some(space_id) = target.space_id {
        let spaces = load_spaces(event_id).await?;
        let walked = timetable::walk(&spaces);
        if !timetable::leaves(&walked).iter().any(|room| room.id == space_id) {
            return Ok(Some(Refusal::NotFound));
        }
    } else if event.require_space {
        return Ok(Some(Refusal::Rejected(Rejection::SpaceRequired)));
    }
    if status != "accepted" {
        return Ok(Some(Refusal::Rejected(Rejection::NotAccepted)));
    }
    let opens = parse_stored(&event.start_time);
    let published = event.publication_time.as_deref().and_then(parse_stored);
    if opens.is_some_and(|opens| target.start < opens) && published.is_some_and(|published| target.start < published) {
        return Ok(Some(Refusal::Rejected(Rejection::BeforePublication)));
    }
    Ok(None)
}

fn target(input: &AssignInput) -> Option<Result<Target, Rejection>> {
    let session_id = positive_id(input.session_pk.as_deref())?;
    let raw_space = input.space_pk.as_deref()?.trim();
    let space_id = if raw_space.is_empty() {
        None
    } else {
        Some(positive_id(Some(raw_space))?)
    };
    let start: Timestamp = input.start_time.as_deref()?.trim().parse().ok()?;
    let end: Timestamp = input.end_time.as_deref()?.trim().parse().ok()?;
    if end <= start {
        return Some(Err(Rejection::Invalid));
    }
    Some(Ok(Target {
        session_id,
        space_id,
        start,
        end,
    }))
}

/// Takes a session off the grid inside `tx`; the log row it wrote, if it was placed.
async fn take_off(
    tx: &mut db::AnyTransaction<'_>,
    event_id: i64,
    session_id: i64,
    user_id: i64,
) -> laravel::Result<Option<i64>> {
    let placed: Option<Placed> = db::query!(
        tx,
        "SELECT space_id, start_time, end_time FROM agenda_item WHERE session_id = {session_id}"
    )
    .select_one_as()
    .await?;
    let Some(placed) = placed else { return Ok(None) };
    let now = stored(laravel::now().timestamp());
    db::query!(tx, "DELETE FROM agenda_item WHERE session_id = {session_id}")
        .update()
        .await?;
    db::query!(
        tx,
        "UPDATE session SET schedule_confirmed = FALSE, modification_time = {now} WHERE id = {session_id}"
    )
    .update()
    .await?;
    let (space_id, start, end) = (placed.space_id, placed.start_time, placed.end_time);
    db::query!(
        tx,
        "INSERT INTO schedule_change_log (action, old_start_time, old_end_time, new_start_time, new_end_time,
             creation_time, event_id, new_space_id, old_space_id, session_id, user_id, acknowledged_by_id,
             acknowledgement_time, important, moved_from_id)
         VALUES ('unassign', {start}, {end}, NULL, NULL, {now}, {event_id}, NULL, {space_id}, {session_id},
             {user_id}, NULL, NULL, FALSE, NULL)
         RETURNING id"
    )
    .insert_returning_id()
    .await
}

/// Writes a placement, or the refusal that stops it, in one transaction: the checks read under
/// the write lock, so a session rejected or a room removed meanwhile refuses rather than fails.
pub(crate) async fn place(event_id: i64, user_id: i64, target: &Target) -> laravel::Result<Option<Refusal>> {
    let (session_id, space_id) = (target.session_id, target.space_id);
    let (start, end) = (stored(target.start), stored(target.end));
    write::transaction(async |tx| {
        // SAFETY: the event's lock keeps its rooms as they are read here until the session is in.
        write::lock_row("event", event_id).await?;
        write::lock_row("session", session_id).await?;
        if let Some(refused) = refusal(event_id, target).await? {
            return Ok(Some(refused));
        }
        let auto_confirm = event_row(event_id).await?.is_some_and(|event| event.auto_confirm);
        let existing: Option<Placed> = db::query!(
            tx,
            "SELECT space_id, start_time, end_time FROM agenda_item WHERE session_id = {session_id}"
        )
        .select_one_as()
        .await?;
        if existing
            .as_ref()
            .is_some_and(|placed| placed.space_id == space_id && placed.start_time == start && placed.end_time == end)
        {
            return Ok(None);
        }
        let moved_from = take_off(tx, event_id, session_id, user_id).await?;
        // NOTE: programme placed past the event's edges moves the edges.
        db::query!(
            tx,
            "UPDATE event SET start_time = CASE WHEN {start} < start_time THEN {start} ELSE start_time END,
                 end_time = CASE WHEN {end} > end_time THEN {end} ELSE end_time END WHERE id = {event_id}"
        )
        .update()
        .await?;
        // A move needs the facilitator's fresh agreement to the new time.
        let confirmed = auto_confirm && moved_from.is_none();
        let now = stored(laravel::now().timestamp());
        db::query!(
            tx,
            "UPDATE session SET schedule_confirmed = {confirmed}, modification_time = {now} WHERE id = {session_id}"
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
                 {user_id}, NULL, NULL, FALSE, {moved_from})"
        )
        .insert()
        .await?;
        Ok(None)
    })
    .await
}

/// Places or moves a session; a room another session holds is a conflict, not a refusal.
pub(crate) async fn assign(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let input: AssignInput = request.parse()?;
    let target = match target(&input) {
        None => return Ok(unprocessable()),
        Some(Err(rejection)) => return Ok(rejected(&panel, &rejection)),
        Some(Ok(target)) => target,
    };
    if let Some(refused) = place(panel.event.id, panel.user_id, &target).await? {
        crate::note!(
            event_id = panel.event.id,
            session_id = target.session_id,
            "placement refused"
        );
        return Ok(match refused {
            Refusal::NotFound => unprocessable(),
            Refusal::Rejected(rejection) => rejected(&panel, &rejection),
        });
    }
    crate::note!(
        event_id = panel.event.id,
        session_id = target.session_id,
        space_id = target.space_id,
        user_id = panel.user_id,
        "session placed on the timetable"
    );
    enroll::refill(&panel.context, &panel.event.slug, target.session_id).await?;
    Ok(changed())
}

/// Takes a session off the grid.
pub(crate) async fn unassign(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let input: SessionInput = request.parse()?;
    let event_id = panel.event.id;
    let Some(session_id) = positive_id(input.session_pk.as_deref()) else {
        return Ok(unprocessable());
    };
    if session_status(event_id, session_id).await?.is_none() {
        return Ok(unprocessable());
    }
    let user_id = panel.user_id;
    let logged = write::transaction(async |tx| {
        write::lock_row("session", session_id).await?;
        take_off(tx, event_id, session_id, user_id).await
    })
    .await?;
    if logged.is_none() {
        return Ok(unprocessable());
    }
    crate::note!(event_id, session_id, user_id, "session taken off the timetable");
    Ok(changed())
}

/// Django's `set_session_confirmed`: only a placed session of the event has a time to confirm.
pub(crate) async fn confirm(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let input: SessionInput = request.parse()?;
    let event_id = panel.event.id;
    let Some(session_id) = positive_id(input.session_pk.as_deref()) else {
        return Ok(unprocessable());
    };
    let confirmed = match input.confirmed.as_deref() {
        Some("true") => true,
        Some("false") => false,
        _ => return Ok(unprocessable()),
    };
    let updated = write::transaction(async |tx| {
        // SAFETY: without the lock the placement filter can miss a removal not yet committed.
        write::lock_row("session", session_id).await?;
        db::query!(
            tx,
            "UPDATE session SET schedule_confirmed = {confirmed}
              WHERE id = {session_id} AND event_id = {event_id} AND deleted_at IS NULL
                AND EXISTS (SELECT 1 FROM agenda_item a WHERE a.session_id = session.id)"
        )
        .update()
        .await
    })
    .await?;
    if updated == 0 {
        return Ok(unprocessable());
    }
    crate::note!(event_id, session_id, confirmed, "session schedule confirmation set");
    Ok(changed())
}

#[derive(db::FromRow)]
struct LogRow {
    id: i64,
    action: String,
    session_id: i64,
    old_space_id: Option<i64>,
    old_start_time: Option<Stamp>,
    old_end_time: Option<Stamp>,
    new_space_id: Option<i64>,
    new_start_time: Option<Stamp>,
    new_end_time: Option<Stamp>,
}

async fn latest_log(event_id: i64, session_id: i64) -> laravel::Result<Option<i64>> {
    db::query!("SELECT MAX(id) FROM schedule_change_log WHERE event_id = {event_id} AND session_id = {session_id}")
        .scalar::<i64>()
        .await
}

/// Writes the revert of `log`: an assignment comes off, a removal goes back. Whether it can be
/// undone is read under the write lock, so of two organisers undoing it at once one wins and
/// the other is refused; `false` when it is not undone.
async fn revert(panel: &Panel, log: &LogRow) -> laravel::Result<bool> {
    let (event_id, user_id, session_id) = (panel.event.id, panel.user_id, log.session_id);
    let now = stored(laravel::now().timestamp());
    let undo_assign = log.action == "assign";
    write::transaction(async |tx| {
        write::lock_row("event", event_id).await?;
        write::lock_row("session", session_id).await?;
        if !revertible(panel, log).await? {
            return Ok(false);
        }
        if undo_assign {
            db::query!(tx, "DELETE FROM agenda_item WHERE session_id = {session_id}")
                .update()
                .await?;
        } else {
            let (space_id, start, end) = (log.old_space_id, &log.old_start_time, &log.old_end_time);
            db::query!(
                tx,
                "INSERT INTO agenda_item (session_id, start_time, end_time, space_id)
                 VALUES ({session_id}, {start}, {end}, {space_id})"
            )
            .insert()
            .await?;
        }
        db::query!(
            tx,
            "UPDATE session SET schedule_confirmed = FALSE, modification_time = {now} WHERE id = {session_id}"
        )
        .update()
        .await?;
        let (old_space, old_start, old_end, new_space, new_start, new_end) = if undo_assign {
            (
                log.new_space_id,
                &log.new_start_time,
                &log.new_end_time,
                None,
                &None,
                &None,
            )
        } else {
            (
                None,
                &None,
                &None,
                log.old_space_id,
                &log.old_start_time,
                &log.old_end_time,
            )
        };
        db::query!(
            tx,
            "INSERT INTO schedule_change_log (action, old_start_time, old_end_time, new_start_time, new_end_time,
                 creation_time, event_id, new_space_id, old_space_id, session_id, user_id, acknowledged_by_id,
                 acknowledgement_time, important, moved_from_id)
             VALUES ('revert', {old_start}, {old_end}, {new_start}, {new_end}, {now}, {event_id}, {new_space},
                 {old_space}, {session_id}, {user_id}, NULL, NULL, FALSE, NULL)"
        )
        .insert()
        .await?;
        Ok(true)
    })
    .await
}

/// Whether `log` can be reverted now: the latest change of its session, with what to undo.
async fn revertible(panel: &Panel, log: &LogRow) -> laravel::Result<bool> {
    let event_id = panel.event.id;
    if latest_log(event_id, log.session_id).await? != Some(log.id) {
        return Ok(false);
    }
    let session_id = log.session_id;
    let placed = db::query!("SELECT COUNT(*) FROM agenda_item WHERE session_id = {session_id}")
        .scalar::<i64>()
        .await?
        .unwrap_or_default()
        > 0;
    Ok(match log.action.as_str() {
        "assign" => placed,
        "unassign" => {
            let event = event_row(event_id).await?.or_abort(404)?;
            let status = session_status(event_id, log.session_id).await?;
            !placed
                && log.old_start_time.is_some()
                && log.old_end_time.is_some()
                && !(log.old_space_id.is_none() && event.require_space)
                && status.as_deref() == Some("accepted")
        }
        _ => false,
    })
}

/// Undoes the latest logged change of a session, back to the activity log.
pub(crate) async fn revert_change(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let input: RevertInput = request.parse()?;
    let event_id = panel.event.id;
    let Some(log_id) = positive_id(input.log_pk.as_deref()) else {
        return Ok(unprocessable());
    };
    let log: Option<LogRow> = db::query!(
        "SELECT id, action, session_id, old_space_id, old_start_time, old_end_time, new_space_id,
                new_start_time, new_end_time
           FROM schedule_change_log WHERE id = {log_id} AND event_id = {event_id}"
    )
    .select_one_as()
    .await?;
    let Some(log) = log else {
        return Ok(unprocessable());
    };
    if !revert(&panel, &log).await? {
        return Ok(unprocessable());
    }
    crate::note!(
        event_id,
        log_id,
        session_id = log.session_id,
        "timetable change reverted"
    );
    Ok(Redirect::to(panel.url("timetable/log/")).into_response())
}
