//! The seats of one session, for every caller that reads or takes one: the session row, its
//! windows and limits, the row locks, and the write of a participation.

use std::collections::{HashMap, HashSet};

use laravel::db;

use crate::enrollment::{Policy, Window};
use crate::http::context::{Context, stored};
use crate::stamp::Stamp;

pub(crate) const LOCK_ATTEMPTS: u32 = 3;

#[derive(Clone, db::FromRow)]
pub(crate) struct SessionRow {
    pub(crate) id: i64,
    pub(crate) title: String,
    pub(crate) description: String,
    pub(crate) participants_limit: i64,
    pub(crate) presenter_id: Option<i64>,
    pub(crate) event_id: i64,
    pub(crate) event_slug: String,
    pub(crate) event_name: String,
    pub(crate) start_time: Option<Stamp>,
    pub(crate) end_time: Option<Stamp>,
    pub(crate) host: String,
    pub(crate) on_private_track: bool,
}

impl SessionRow {
    /// Django's `is_publicly_scheduled` turned around: on the agenda, but on a track the public
    /// programme leaves out. Such a session is not found by anyone without a place in it.
    pub(crate) const fn hidden(&self) -> bool {
        self.start_time.is_some() && self.on_private_track
    }
}

#[derive(Clone, db::FromRow)]
struct WindowRow {
    pub(crate) id: i64,
    percentage_slots: i64,
    pub(crate) max_waitlist_sessions: i64,
    restrict_to_configured_users: bool,
    pub(crate) allow_anonymous_enrollment: bool,
    limit_to_end_time: bool,
    pub(crate) end_time: Stamp,
}

#[derive(db::FromRow)]
pub(crate) struct Id {
    pub(crate) id: i64,
}

#[derive(db::FromRow)]
struct StatusRow {
    pub(crate) user_id: i64,
    pub(crate) status: String,
}

pub(crate) async fn read_session(
    context: &Context,
    slug: &str,
    session_id: i64,
) -> laravel::Result<Option<SessionRow>> {
    let sphere_id = context.sphere.id;
    db::query!(
        "SELECT s.id AS id, s.title AS title, s.description AS description,
                s.participants_limit AS participants_limit, s.presenter_id AS presenter_id,
                e.id AS event_id, e.slug AS event_slug, e.name AS event_name,
                a.start_time AS start_time, a.end_time AS end_time,
                COALESCE(NULLIF(u.name, ''), u.username, '') AS host,
                EXISTS (SELECT 1 FROM session_tracks pst JOIN track pt ON pt.id = pst.track_id
                         WHERE pst.session_id = s.id AND pt.is_public = FALSE) AS on_private_track
           FROM session s
           JOIN event e ON e.id = s.event_id
           LEFT JOIN agenda_item a ON a.session_id = s.id
           LEFT JOIN \"user\" u ON u.id = s.presenter_id
          WHERE s.id = {session_id} AND e.slug = {slug} AND e.sphere_id = {sphere_id}
            AND s.deleted_at IS NULL AND e.deleted_at IS NULL"
    )
    .select_one_as()
    .await
}

/// A live session in any sphere, with its sphere's domain: the dashboard's claim names the
/// session from the root domain.
pub(crate) async fn read_session_anywhere(session_id: i64) -> laravel::Result<Option<(SessionRow, String)>> {
    let session: Option<SessionRow> = db::query!(
        "SELECT s.id AS id, s.title AS title, s.description AS description,
                s.participants_limit AS participants_limit, s.presenter_id AS presenter_id,
                e.id AS event_id, e.slug AS event_slug, e.name AS event_name,
                a.start_time AS start_time, a.end_time AS end_time,
                COALESCE(NULLIF(u.name, ''), u.username, '') AS host,
                EXISTS (SELECT 1 FROM session_tracks pst JOIN track pt ON pt.id = pst.track_id
                         WHERE pst.session_id = s.id AND pt.is_public = FALSE) AS on_private_track
           FROM session s
           JOIN event e ON e.id = s.event_id
           LEFT JOIN agenda_item a ON a.session_id = s.id
           LEFT JOIN \"user\" u ON u.id = s.presenter_id
          WHERE s.id = {session_id} AND s.deleted_at IS NULL AND e.deleted_at IS NULL"
    )
    .select_one_as()
    .await?;
    let Some(session) = session else {
        return Ok(None);
    };
    let event_id = session.event_id;
    let domain = db::query!(
        "SELECT site.domain FROM event e JOIN sphere ON sphere.id = e.sphere_id
           JOIN django_site site ON site.id = sphere.site_id WHERE e.id = {event_id}"
    )
    .scalar::<String>()
    .await?
    .unwrap_or_default();
    Ok(Some((session, domain)))
}

/// Django's `get_eligible_enrollment_configs`: the windows open now that can seat this session.
pub(crate) async fn eligible_windows(session: &SessionRow, now: &Stamp) -> laravel::Result<Vec<Window>> {
    let event_id = session.event_id;
    let rows: Vec<WindowRow> = db::query!(
        "SELECT id, percentage_slots, max_waitlist_sessions, restrict_to_configured_users,
                allow_anonymous_enrollment, limit_to_end_time, end_time
           FROM enrollment_config
          WHERE event_id = {event_id} AND start_time <= {now} AND {now} < end_time
          ORDER BY id"
    )
    .select_as()
    .await?;
    Ok(rows
        .into_iter()
        .filter(|row| {
            session.participants_limit > 0
                && (!row.limit_to_end_time
                    || session
                        .start_time
                        .as_deref()
                        .is_some_and(|start| start < row.end_time.as_str()))
        })
        .map(|row| Window {
            id: row.id,
            percentage_slots: row.percentage_slots,
            max_waitlist_sessions: row.max_waitlist_sessions,
            restrict_to_configured_users: row.restrict_to_configured_users,
            allow_anonymous_enrollment: row.allow_anonymous_enrollment,
        })
        .collect())
}

/// The windows an account holder may use: none while the session is hidden. Someone placed there
/// before can still give the place back, but nobody new gets in.
pub(crate) async fn member_windows(session: &SessionRow, now: &Stamp) -> laravel::Result<Vec<Window>> {
    if session.hidden() {
        return Ok(Vec::new());
    }
    eligible_windows(session, now).await
}

/// Whether this person, or a companion they manage, holds a place in the session. Only such a
/// person opens a hidden session, and to anyone else it is not found.
pub(crate) async fn household_holds_place(session_id: i64, viewer_id: i64) -> laravel::Result<bool> {
    let found = db::query!(
        "SELECT COUNT(*) FROM session_participant p JOIN \"user\" u ON u.id = p.user_id
          WHERE p.session_id = {session_id}
            AND (u.id = {viewer_id} OR (u.user_type = 'connected' AND u.manager_id = {viewer_id}))"
    )
    .scalar::<i64>()
    .await?;
    Ok(found.unwrap_or_default() > 0)
}

/// Whether the visitor behind this anonymous code holds a place in the session.
pub(crate) async fn code_holds_place(session_id: i64, code: &str) -> laravel::Result<bool> {
    let user_slug = format!("code_{code}");
    let found = db::query!(
        "SELECT COUNT(*) FROM session_participant p JOIN \"user\" u ON u.id = p.user_id
          WHERE p.session_id = {session_id} AND u.slug = {user_slug} AND u.user_type = 'anonymous'"
    )
    .scalar::<i64>()
    .await?;
    Ok(found.unwrap_or_default() > 0)
}

/// Django's `virtual_config(...).allowed_slots`: the passes the open windows grant this address,
/// asking the event's ticketing integration where the stored answer is missing or a stale none.
pub(crate) async fn passes(event_id: i64, email: &str, now: &Stamp) -> laravel::Result<i64> {
    if email.is_empty() {
        return Ok(0);
    }
    let windows: Vec<i64> = db::query!(
        "SELECT id FROM enrollment_config
          WHERE event_id = {event_id} AND start_time <= {now} AND {now} < end_time ORDER BY id"
    )
    .select_as::<Id>()
    .await?
    .into_iter()
    .map(|window| window.id)
    .collect();
    let mut tickets = crate::passes::Tickets::for_event(event_id);
    let mut total: i64 = 0;
    for window in windows {
        let user = tickets.user_slots(window, email, now).await?;
        let domain = crate::passes::domain_slots(window, email).await?;
        total = total.saturating_add(user).saturating_add(domain);
    }
    Ok(total)
}

pub(crate) async fn statuses(session_id: i64, user_ids: &[i64]) -> laravel::Result<HashMap<i64, String>> {
    if user_ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows: Vec<StatusRow> = db::query!(
        "SELECT user_id, status FROM session_participant
          WHERE session_id = {session_id} AND user_id IN ({...user_ids})"
    )
    .select_as()
    .await?;
    Ok(rows.into_iter().map(|row| (row.user_id, row.status)).collect())
}

/// Django's `conflicted_user_ids` (a seat held in an overlapping session of the event) and,
/// with `any_status`, `overlapping_user_ids` (any row there, the page's conflict badge).
pub(crate) async fn overlapping(
    session: &SessionRow,
    user_ids: &[i64],
    any_status: bool,
) -> laravel::Result<HashSet<i64>> {
    let (Some(start), Some(end)) = (session.start_time.clone(), session.end_time.clone()) else {
        return Ok(HashSet::new());
    };
    if user_ids.is_empty() {
        return Ok(HashSet::new());
    }
    let (event_id, session_id) = (session.event_id, session.id);
    let rows: Vec<i64> = db::query!(
        "SELECT DISTINCT p.user_id AS id FROM session_participant p
           JOIN session s ON s.id = p.session_id
           JOIN agenda_item a ON a.session_id = s.id
          WHERE s.event_id = {event_id} AND p.session_id <> {session_id} AND s.deleted_at IS NULL
            AND a.start_time < {end} AND a.end_time > {start}
            AND ({any_status} OR p.status IN ('confirmed', 'offered'))
            AND p.user_id IN ({...user_ids})"
    )
    .select_as::<Id>()
    .await?
    .into_iter()
    .map(|row| row.id)
    .collect::<Vec<i64>>();
    Ok(rows.into_iter().collect())
}

pub(crate) async fn host_ids(session: &SessionRow) -> laravel::Result<Vec<i64>> {
    let session_id = session.id;
    let mut ids: Vec<i64> = db::query!(
        "SELECT f.user_id AS id FROM facilitator f JOIN session_facilitators sf ON sf.facilitator_id = f.id
          WHERE sf.session_id = {session_id} AND f.user_id IS NOT NULL"
    )
    .select_as::<Id>()
    .await?
    .into_iter()
    .map(|row| row.id)
    .collect::<Vec<i64>>();
    ids.extend(session.presenter_id);
    Ok(ids)
}

pub(crate) async fn counts(session_id: i64) -> laravel::Result<(i64, i64)> {
    db::query!(
        "SELECT COUNT(*) FILTER (WHERE status IN ('confirmed', 'offered')) AS enrolled,
                COUNT(*) FILTER (WHERE status = 'waiting') AS waiting
           FROM session_participant WHERE session_id = {session_id}"
    )
    .select_one_as()
    .await?
    .ok_or_else(|| laravel::Error::msg("Missing seat counts"))
}

/// Seats on offer: the most liberal share among the windows that can seat the session.
pub(crate) fn seat_limit(session: &SessionRow, windows: &[Window]) -> i64 {
    if windows.is_empty() {
        return session.participants_limit;
    }
    Policy::for_actor(windows, true).effective_participants_limit(session.participants_limit)
}

/// Django's `SeatDesk.lock_session`, before anything the seat decision reads: on Postgres the
/// session's row; on SQLite the transaction holds the write lock already (`crate::write`), and the
/// write here only marks the spot.
pub(crate) async fn lock_session(tx: &mut db::AnyTransaction<'_>, session_id: i64) -> laravel::Result<()> {
    if tx.driver() == db::Driver::Postgres {
        db::query!(tx, "SELECT id FROM session WHERE id = {session_id} FOR UPDATE")
            .select_as::<Id>()
            .await?;
    } else {
        db::query!(
            tx,
            "UPDATE session SET modification_time = modification_time WHERE id = {session_id}"
        )
        .update()
        .await?;
    }
    Ok(())
}

/// Django's `lock_seat_holders`, after the session: the people whose seats this decides and
/// whose passes it spends, in id order, so two decisions about one person (in two sessions, or
/// spending one owner's passes) run one after the other and cannot deadlock. SQLite's write lock
/// already does this.
pub(crate) async fn lock_people(tx: &mut db::AnyTransaction<'_>, user_ids: &[i64]) -> laravel::Result<()> {
    if tx.driver() != db::Driver::Postgres || user_ids.is_empty() {
        return Ok(());
    }
    db::query!(
        tx,
        "SELECT id FROM \"user\" WHERE id IN ({...user_ids}) ORDER BY id FOR NO KEY UPDATE"
    )
    .select_as::<Id>()
    .await?;
    Ok(())
}

/// Seats held (confirmed or offered) on the session, read inside the transaction.
pub(crate) async fn seats_taken(tx: &mut db::AnyTransaction<'_>, session_id: i64) -> laravel::Result<i64> {
    Ok(db::query!(
        tx,
        "SELECT COUNT(*) FROM session_participant WHERE session_id = {session_id} AND status IN ('confirmed', 'offered')"
    )
    .scalar::<i64>()
    .await?
    .unwrap_or(0))
}

/// The people the session's presenter has shadowbanned.
pub(crate) async fn shadowbanned(tx: &mut db::AnyTransaction<'_>, session: &SessionRow) -> laravel::Result<Vec<i64>> {
    let Some(presenter) = session.presenter_id else {
        return Ok(Vec::new());
    };
    Ok(
        db::query!(tx, "SELECT target_id AS id FROM shadowban WHERE owner_id = {presenter}")
            .select_as::<Id>()
            .await?
            .into_iter()
            .map(|row| row.id)
            .collect(),
    )
}

pub(crate) fn count(items: usize) -> i64 {
    i64::try_from(items).unwrap_or(i64::MAX)
}

/// Writes one person's enroll or waitlist choice: the row they hold changes, or one is made.
/// Returns whether the row is new: a sign-up, not a change of mind.
pub(crate) async fn write_status(
    tx: &mut db::AnyTransaction<'_>,
    (session_id, user_id): (i64, i64),
    status: &str,
    party_id: Option<i64>,
) -> laravel::Result<bool> {
    let now = stored(laravel::time::Timestamp::now());
    let updated = db::query!(
        tx,
        "UPDATE session_participant SET status = {status}, party_id = {party_id}, modification_time = {now}
          WHERE session_id = {session_id} AND user_id = {user_id}"
    )
    .update()
    .await?;
    if updated == 0 {
        db::query!(
            tx,
            "INSERT INTO session_participant
               (creation_time, modification_time, status, session_id, user_id, claim_token, party_id, enrolled_by_id)
             VALUES ({now}, {now}, {status}, {session_id}, {user_id}, '', {party_id}, NULL)"
        )
        .insert()
        .await?;
    }
    Ok(updated == 0)
}
