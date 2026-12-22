//! Django's `SessionEnrollPageView` over `MemberEnrollmentService` and
//! `WaitlistPromotionService.fill_freed_seats`: the enroll page for the viewer and their
//! companions, the desired-state submit it posts, the one-click footer post from the session
//! modal, and the refill of a freed seat from the waiting list.
//!
//! Every seat decision runs in one transaction that holds SQLite's write lock before it reads
//! the seats (`crate::write`). A second writer waits on `busy_timeout`, or fails BUSY and
//! `transaction_with_attempts` runs it again from the start. `lock_session` marks the spot
//! where Postgres would read the row `FOR UPDATE` (`lock_for_update()` on the query builder).
//!
//! The party the viewer enrolls as (`?party=`, Django's `enrollment_selection`) adds the
//! active members of a party the viewer leads: one who lets the leader sign them up is seated
//! and told (`announce_member_enrolled`); one who asks first gets a seat held under a claim
//! token until the offer window closes (`hold_seat`), claimed on the offer page.
//!
//! +N guests (`guests` in the form) are people without an account the viewer brings: each is a
//! confirmed seat of a throwaway anonymous user, counted as a total, never waitlisted.

use crate::write;
use std::collections::{HashMap, HashSet};

use laravel::db;
use laravel::http::{Json, Redirect};
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::time::SignedDuration;
use serde::Serialize;
use ts_rs::TS;

use crate::enrollment::{self as rules, Choice, Policy, Skip, Window};
use crate::http::context::{Context, Locale, stored};
use crate::http::handlers::event::{
    Mask, RosterSeat, SIMULACRA_FILL, flags, roster_seat, seats, shadowban_warnings, viewer_seat,
};
use crate::http::handlers::feed::placeholder_cover_url;
use crate::http::handlers::offers;
use crate::http::shell::{display_name, gravatar, set_title, shell};
use crate::jobs::{self, Mail};
use crate::stamp::Stamp;

const INCLUDE: &str = "include";
const LOCK_ATTEMPTS: u32 = 3;
/// Django's `UNLIMITED_SLOTS`: an owner no pass configuration covers.
const UNLIMITED_SLOTS: i64 = 1_000_000_000;

#[derive(Clone, db::FromRow)]
pub(crate) struct SessionRow {
    pub(crate) id: i64,
    pub(crate) title: String,
    description: String,
    pub(crate) participants_limit: i64,
    presenter_id: Option<i64>,
    pub(crate) event_id: i64,
    pub(crate) event_slug: String,
    event_name: String,
    pub(crate) start_time: Option<Stamp>,
    pub(crate) end_time: Option<Stamp>,
    host: String,
    on_private_track: bool,
}

impl SessionRow {
    /// Django's `is_publicly_scheduled` turned around: on the agenda, but on a track the public
    /// programme leaves out. Such a session is not found by anyone enrolling.
    const fn hidden(&self) -> bool {
        self.start_time.is_some() && self.on_private_track
    }
}

#[derive(Clone, db::FromRow)]
struct WindowRow {
    id: i64,
    percentage_slots: i64,
    max_waitlist_sessions: i64,
    restrict_to_configured_users: bool,
    allow_anonymous_enrollment: bool,
    limit_to_end_time: bool,
    end_time: Stamp,
}

#[derive(Clone, db::FromRow)]
struct PersonRow {
    id: i64,
    name: String,
    email: String,
    is_active: bool,
}

#[derive(db::FromRow)]
struct Id {
    id: i64,
}

#[derive(db::FromRow)]
struct StatusRow {
    user_id: i64,
    status: String,
}

#[derive(db::FromRow)]
struct CountRow {
    user_id: i64,
    count: i64,
}

/// A party the viewer belongs to, as the enroll page may pick it.
#[derive(Clone, db::FromRow)]
struct PartyRow {
    id: i64,
    leader_id: i64,
}

/// An active member of the viewer's led party, with how a signup reaches them.
#[derive(Clone, db::FromRow)]
struct MemberRow {
    id: i64,
    name: String,
    email: String,
    is_active: bool,
    consent_mode: String,
}

/// Django's `PartyMemberFlags` for one member row.
#[derive(Clone, Copy)]
struct Member {
    needs_accept: bool,
    can_enroll: bool,
}

/// Django's `ENROLL_WITHOUT_PARTY`: the viewer enrolls just themselves and their companions.
const WITHOUT_PARTY: &str = "none";

/// What the page read, as Django's `MemberEnrollPageDTO` holds it for this slice.
struct Page {
    session: SessionRow,
    windows: Vec<Window>,
    viewer: PersonRow,
    /// The viewer first, then the companions they manage, then the members of their led party.
    household: Vec<PersonRow>,
    /// The party the viewer enrolls as, and the value the form carries back.
    party: Option<PartyRow>,
    party_field: Option<String>,
    members: HashMap<i64, Member>,
    statuses: HashMap<i64, String>,
    conflicted: HashSet<i64>,
    overlapping: HashSet<i64>,
    host_ids: Vec<i64>,
    fields: HashMap<i64, rules::Field>,
    passes: i64,
    actor_configured: bool,
    enrolled: i64,
    waiting: i64,
    /// The guests the viewer brings; `None` when no open window takes people without an
    /// account, and the stepper is not shown.
    guest_count: Option<i64>,
}

/// Django's `_read_session` for someone enrolling: the session, unless the public programme
/// hides it.
pub(crate) async fn read_listed_session(
    context: &Context,
    slug: &str,
    session_id: i64,
) -> laravel::Result<Option<SessionRow>> {
    Ok(read_session(context, slug, session_id)
        .await?
        .filter(|session| !session.hidden()))
}

/// Django's `NO_ENROLLMENT_CONFIG` for a session off the agenda: only someone who already holds
/// a row in it has anything to do on its enroll page.
async fn off_agenda_for(session: &SessionRow, viewer_id: i64) -> laravel::Result<bool> {
    if session.start_time.is_some() {
        return Ok(false);
    }
    Ok(statuses(session.id, &[viewer_id]).await?.is_empty())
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

/// Django's `virtual_config(...).allowed_slots`: the passes the open windows grant this address,
/// asking the event's ticketing integration where the stored answer is missing or a stale none.
async fn passes(event_id: i64, email: &str, now: &Stamp) -> laravel::Result<i64> {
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

async fn people(viewer_id: i64) -> laravel::Result<Vec<PersonRow>> {
    db::query!(
        "SELECT id, COALESCE(NULLIF(name, ''), username, '') AS name, email, is_active FROM \"user\"
          WHERE id = {viewer_id} OR (user_type = 'connected' AND manager_id = {viewer_id})
          ORDER BY id = {viewer_id} DESC, id"
    )
    .select_as()
    .await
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

async fn counts(session_id: i64) -> laravel::Result<(i64, i64)> {
    let enrolled = db::query!(
        "SELECT COUNT(*) FROM session_participant WHERE session_id = {session_id} AND status IN ('confirmed', 'offered')"
    )
    .scalar::<i64>()
    .await?
    .unwrap_or(0);
    let waiting =
        db::query!("SELECT COUNT(*) FROM session_participant WHERE session_id = {session_id} AND status = 'waiting'")
            .scalar::<i64>()
            .await?
            .unwrap_or(0);
    Ok((enrolled, waiting))
}

/// Django's `guest_count`: the seats of anonymous users that `host_id` brought to the session.
async fn guests_brought(session_id: i64, host_id: i64) -> laravel::Result<i64> {
    Ok(db::query!(
        "SELECT COUNT(*) FROM session_participant p JOIN \"user\" u ON u.id = p.user_id
          WHERE p.session_id = {session_id} AND p.enrolled_by_id = {host_id} AND u.user_type = 'anonymous'"
    )
    .scalar::<i64>()
    .await?
    .unwrap_or(0))
}

/// Django's `_guest_count`: what the stepper starts at, or `None` when no open window takes
/// people without an account.
async fn guests_offered(windows: &[Window], session_id: i64, viewer_id: i64) -> laravel::Result<Option<i64>> {
    if windows.iter().any(|window| window.allow_anonymous_enrollment) {
        return Ok(Some(guests_brought(session_id, viewer_id).await?));
    }
    Ok(None)
}

/// Seats on offer: the most liberal share among the windows that can seat the session.
fn seat_limit(session: &SessionRow, windows: &[Window]) -> i64 {
    if windows.is_empty() {
        return session.participants_limit;
    }
    Policy::for_actor(windows, true).effective_participants_limit(session.participants_limit)
}

/// Django's `read_page` for the viewer and their companions.
/// Django's `enrollment_selection`: an explicit `none` is just the viewer, no value is their own
/// led party (else the first they belong to), and any other value must name one of theirs.
async fn select_party(viewer_id: i64, requested: Option<&str>) -> laravel::Result<Option<Option<PartyRow>>> {
    let parties: Vec<PartyRow> = db::query!(
        "SELECT id, leader_id FROM party
          WHERE leader_id = {viewer_id}
             OR id IN (SELECT party_id FROM party_membership WHERE member_id = {viewer_id} AND status = 'active')
          ORDER BY id"
    )
    .select_as()
    .await?;
    Ok(match requested {
        Some(WITHOUT_PARTY) => Some(None),
        None => Some(
            parties
                .iter()
                .find(|party| party.leader_id == viewer_id)
                .or_else(|| parties.first())
                .cloned(),
        ),
        Some(value) => parties
            .into_iter()
            .find(|party| party.id.to_string() == value)
            .map(Some),
    })
}

/// Django's `_party_members`: the real, active members of the viewer's own led party.
async fn party_members(party: Option<&PartyRow>, viewer_id: i64) -> laravel::Result<Vec<MemberRow>> {
    let Some(party) = party.filter(|party| party.leader_id == viewer_id) else {
        return Ok(Vec::new());
    };
    let party_id = party.id;
    db::query!(
        "SELECT u.id AS id, COALESCE(NULLIF(u.name, ''), u.username, '') AS name, u.email AS email,
                u.is_active AS is_active, m.consent_mode AS consent_mode
           FROM party_membership m JOIN \"user\" u ON u.id = m.member_id
          WHERE m.party_id = {party_id} AND m.status = 'active' AND m.member_id <> {viewer_id}
            AND u.user_type <> 'connected'
          ORDER BY m.id"
    )
    .select_as()
    .await
}

async fn read_page(
    context: &Context,
    session: SessionRow,
    requested_party: Option<&str>,
) -> laravel::Result<Option<Page>> {
    let viewer_id = context.viewer.as_ref().map_or(0, |viewer| viewer.id);
    let now = context.now_stored();
    let Some(party) = select_party(viewer_id, requested_party).await? else {
        return Ok(None);
    };
    let windows = eligible_windows(&session, &now).await?;
    let (household, members) = roster(
        (viewer_id, party.as_ref()),
        session.event_id,
        rules::restricts_everyone(&windows),
        &now,
    )
    .await?;
    let party_field = party_field(viewer_id, party.as_ref(), requested_party).await?;
    let viewer = household
        .iter()
        .find(|person| person.id == viewer_id)
        .cloned()
        .unwrap_or(PersonRow {
            id: viewer_id,
            name: String::new(),
            email: String::new(),
            is_active: true,
        });
    let ids: Vec<i64> = household.iter().map(|person| person.id).collect();
    let statuses = statuses(session.id, &ids).await?;
    let conflicted = overlapping(&session, &ids, false).await?;
    let overlapping = overlapping(&session, &ids, true).await?;
    let host_ids = host_ids(&session).await?;
    let passes = passes(session.event_id, &viewer.email, &now).await?;
    let policy = Policy::for_actor(&windows, passes > 0);
    let waitlisted = waitlisted(session.event_id, &ids).await?;
    let restricted_out = !windows.is_empty() && !policy.can_enroll();
    let fields = household
        .iter()
        .map(|person| {
            let member = members.get(&person.id);
            let field = rules::person_field(&rules::PersonFacts {
                status: statuses.get(&person.id).map(String::as_str),
                account: rules::Account::of(
                    member.is_some_and(|member| member.needs_accept),
                    member.is_some(),
                    member.is_none_or(|member| member.can_enroll),
                ),
                allowance: rules::Allowance {
                    can_enroll: policy.can_enroll(),
                    can_join_wl: waitlisted.get(&person.id).copied().unwrap_or(0) < policy.max_waitlist_sessions(),
                    restricted_out,
                },
                is_host: host_ids.contains(&person.id),
                has_conflict: conflicted.contains(&person.id),
                has_email: !person.email.is_empty(),
            });
            (person.id, field)
        })
        .collect();
    let (enrolled, waiting) = counts(session.id).await?;
    let guest_count = guests_offered(&windows, session.id, viewer_id).await?;
    Ok(Some(Page {
        guest_count,
        actor_configured: !viewer.email.is_empty() && passes > 0,
        session,
        windows,
        viewer,
        household,
        party,
        party_field,
        members,
        statuses,
        conflicted,
        overlapping,
        host_ids,
        fields,
        passes,
        enrolled,
        waiting,
    }))
}

/// The viewer's household and, when they lead the chosen party, its members, who
/// may be seated only while they could enroll themselves.
async fn roster(
    (viewer_id, party): (i64, Option<&PartyRow>),
    event_id: i64,
    restricted: bool,
    now: &Stamp,
) -> laravel::Result<(Vec<PersonRow>, HashMap<i64, Member>)> {
    let mut household = people(viewer_id).await?;
    if party.is_some_and(|party| party.leader_id != viewer_id) {
        // NOTE: nobody else can seat the viewer's own companions, so a party someone else
        // leads takes them off the roster.
        household.retain(|person| person.id == viewer_id);
    }
    let mut members = HashMap::new();
    for member in party_members(party, viewer_id).await? {
        let can_enroll = !restricted || (!member.email.is_empty() && passes(event_id, &member.email, now).await? > 0);
        members.insert(
            member.id,
            Member {
                needs_accept: member.consent_mode == "accept_invites",
                can_enroll,
            },
        );
        household.push(PersonRow {
            id: member.id,
            name: member.name,
            email: member.email,
            is_active: member.is_active,
        });
    }
    Ok((household, members))
}

/// How many sessions of the event each person waits for.
async fn waitlisted(event_id: i64, ids: &[i64]) -> laravel::Result<HashMap<i64, i64>> {
    // NOTE: the household always holds the viewer, so the list is never empty.
    let rows: Vec<CountRow> = db::query!(
        "SELECT p.user_id AS user_id, COUNT(*) AS count FROM session_participant p
           JOIN session s ON s.id = p.session_id JOIN agenda_item a ON a.session_id = s.id
          WHERE p.status = 'waiting' AND s.event_id = {event_id}
            AND p.user_id IN ({...ids}) GROUP BY p.user_id"
    )
    .select_as()
    .await?;
    Ok(rows.into_iter().map(|row| (row.user_id, row.count)).collect())
}

/// The party the form posts back: the chosen one, "none" for someone who could
/// pick one, or nothing for someone in no party at all.
async fn party_field(
    viewer_id: i64,
    party: Option<&PartyRow>,
    requested: Option<&str>,
) -> laravel::Result<Option<String>> {
    Ok(match party {
        Some(party) => Some(party.id.to_string()),
        None if requested == Some(WITHOUT_PARTY) || has_any_party(viewer_id).await? => Some(WITHOUT_PARTY.to_owned()),
        None => None,
    })
}

async fn has_any_party(viewer_id: i64) -> laravel::Result<bool> {
    Ok(db::query!(
        "SELECT COUNT(*) FROM party
          WHERE leader_id = {viewer_id}
             OR id IN (SELECT party_id FROM party_membership WHERE member_id = {viewer_id} AND status = 'active')"
    )
    .scalar::<i64>()
    .await?
    .unwrap_or(0)
        > 0)
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "EnrollRow")]
struct Row {
    user_id: i64,
    name: String,
    avatar: Option<String>,
    is_viewer: bool,
    #[ts(type = "\"success\" | \"warning\" | \"danger\" | \"muted\"")]
    badge: &'static str,
    badge_label: String,
    reason: String,
    // Django's "needs their approval" for a member who asks first, not yet in and includable.
    approval_note: Option<String>,
    holding: Holding,
    disabled: bool,
    box_checked: bool,
}

/// What a person holds on the session now; a seat is confirmed or offered.
#[derive(Serialize, TS, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
enum Holding {
    Out,
    Waiting,
    Seat,
}

impl Holding {
    fn of(status: Option<&str>) -> Self {
        match status {
            None => Self::Out,
            Some("confirmed" | "offered") => Self::Seat,
            Some(_) => Self::Waiting,
        }
    }
}

/// Django's `enroll_row_state` and its badge.
fn row(page: &Page, person: &PersonRow, field: &rules::Field, locale: Locale) -> Row {
    let status = page.statuses.get(&person.id).map(String::as_str);
    let is_host = field.help == rules::Help::SessionHost;
    let member = page.members.get(&person.id);
    let needs_accept = member.is_some_and(|member| member.needs_accept);
    let blocked = member.is_some_and(|member| !member.can_enroll);
    let (badge, label) = match status {
        Some("confirmed") => ("success", "Already enrolled"),
        Some("offered") if needs_accept => ("warning", "Seat held — awaiting their approval"),
        Some("offered") => ("warning", "Spot offered"),
        Some("waiting") => ("warning", "On the waiting list"),
        _ if is_host => ("muted", "Runs this session"),
        _ if page.overlapping.contains(&person.id) => ("danger", "Time conflict"),
        _ if blocked => ("muted", "Access required"),
        _ => ("muted", "Available"),
    };
    let holding = Holding::of(status);
    let current_in = holding != Holding::Out;
    let includable = field
        .choices
        .iter()
        .any(|choice| matches!(choice, Choice::Enroll | Choice::Waitlist));
    let (disabled, reason) = if current_in {
        let disabled = !field.choices.contains(&Choice::Cancel);
        (
            disabled,
            if disabled {
                "They manage their own enrollment"
            } else {
                ""
            },
        )
    } else {
        let reason = if is_host {
            "Runs this session"
        } else if page.overlapping.contains(&person.id) {
            "Time conflict"
        } else if blocked || (member.is_some() && !includable) {
            "Access required"
        } else if !includable {
            "Enrollment not available"
        } else {
            ""
        };
        (!reason.is_empty(), reason)
    };
    let is_viewer = person.id == page.viewer.id;
    Row {
        user_id: person.id,
        name: display_name(&person.name, &person.email),
        avatar: gravatar(&person.email),
        is_viewer,
        badge,
        badge_label: locale.t(label),
        reason: if reason.is_empty() || reason == label {
            String::new()
        } else {
            locale.t(reason)
        },
        approval_note: (needs_accept && !current_in && !disabled).then(|| locale.t("needs their approval")),
        holding,
        disabled,
        box_checked: current_in || (is_viewer && !disabled),
    }
}

/// Where a refused request goes, and what it is told (Django's `RedirectError`).
enum Refusal {
    NotFound,
    /// Django's `NO_ENROLLMENT_CONFIG`: a session off the agenda that the viewer is not on.
    NoConfig,
    NoWindow,
    InvalidParty,
    Nothing {
        quiet: bool,
    },
    SeatsShort {
        requested: i64,
        available: i64,
        /// The members fit and the guests do not.
        blame_guests: bool,
    },
    /// The guests box holds something other than a count from 0 to `MAX_GUESTS`, in the words
    /// of Django's `IntegerField`.
    InvalidGuests {
        message: &'static str,
        limit: i64,
    },
    PassesSpent {
        name: String,
        used: i64,
        allowed: i64,
    },
    /// A move the person's row does not offer, in the words of Django's `PersonChoiceField`.
    NotOffered {
        message: &'static str,
        name: String,
        value: String,
    },
}

impl Refusal {
    fn message(&self, locale: Locale) -> (&'static str, String) {
        match self {
            Self::NotFound => ("error", locale.t("Session not found.")),
            Self::NoConfig | Self::NoWindow => {
                ("error", locale.t("No enrollment configuration is available for this session."))
            }
            Self::InvalidParty => ("error", locale.t("Choose one of your parties or enroll by yourself.")),
            Self::Nothing { quiet: true } => ("warning", locale.t("No changes.")),
            Self::Nothing { quiet: false } => ("warning", locale.t("Please select at least one user to enroll.")),
            Self::SeatsShort { requested, available, blame_guests } => (
                "error",
                locale
                    .t(if *blame_guests {
                        "Not enough spots available. {} spots requested, {} available. Bring fewer guests or use the waiting list for account holders."
                    } else {
                        "Not enough spots available. {} spots requested, {} available. Please use waiting list for some users."
                    })
                    .replacen("{}", &requested.to_string(), 1)
                    .replacen("{}", &available.to_string(), 1),
            ),
            Self::InvalidGuests { message, limit } => {
                ("error", locale.t(message).replace("%(limit_value)s", &limit.to_string()))
            }
            Self::PassesSpent { name, used, allowed } => (
                "error",
                locale
                    .t("%(name)s: Cannot enroll more users. You have already enrolled %(used)s out of %(allowed)s unique people (each person can enroll in multiple sessions). Only %(available)s slots remaining for new people.")
                    .replace("%(name)s", name)
                    .replace("%(used)s", &used.to_string())
                    .replace("%(allowed)s", &allowed.to_string())
                    .replace("%(available)s", &allowed.saturating_sub(*used).max(0).to_string()),
            ),
            Self::NotOffered { message, name, value } => (
                "error",
                locale.t(message).replace("%(user)s", name).replace("%(value)s", value),
            ),
        }
    }
}

#[derive(Default)]
struct Outcome {
    enrolled: Vec<String>,
    waitlisted: Vec<String>,
    held: Vec<String>,
    cancelled: Vec<String>,
    skipped: Vec<String>,
    freed_seat: bool,
    /// The guests the viewer brings after a submit that changed their number.
    guest_total: Option<i64>,
}

impl Outcome {
    /// Django's `_send_messages`: one line per kind of change, naming who it happened to.
    fn lines(&self, locale: Locale) -> Vec<String> {
        [
            (&self.enrolled, "Enrolled: {}"),
            (&self.waitlisted, "Added to waiting list: {}"),
            (&self.held, "Seat held (awaiting their approval): {}"),
            (&self.cancelled, "Cancelled: {}"),
            (&self.skipped, "Skipped (already enrolled or conflicts): {}"),
        ]
        .into_iter()
        .filter(|(names, _)| !names.is_empty())
        .map(|(names, message)| locale.t(message).replacen("{}", &names.join(", "), 1))
        .chain(
            self.guest_total
                .map(|total| locale.t("Guests you bring: {}").replacen("{}", &total.to_string(), 1)),
        )
        .collect()
    }
}

const fn status_of(choice: Choice) -> Option<&'static str> {
    match choice {
        Choice::Enroll => Some("confirmed"),
        Choice::Waitlist => Some("waiting"),
        Choice::Cancel => None,
    }
}

/// Django's `PersonChoiceField.validate` for the footer's explicit moves: a move is taken only
/// when the person's row offers it, so what the windows, the waiting-list cap, a host's own
/// session or a member's own say rule out cannot be posted past the page.
fn unoffered(page: &Page, submitted: &HashMap<i64, String>) -> Option<Refusal> {
    page.household
        .iter()
        .filter(|person| person.is_active)
        .find_map(|person| {
            let value = submitted.get(&person.id).filter(|value| !value.is_empty())?;
            let field = page.fields.get(&person.id);
            let choice = Choice::parse(value);
            if choice.is_some_and(|choice| field.is_some_and(|field| field.choices.contains(&choice))) {
                return None;
            }
            let help = field.map(|field| field.help);
            let message = match (choice, help) {
                (Some(Choice::Enroll | Choice::Waitlist), Some(rules::Help::SessionHost)) => {
                    "%(user)s runs this session and cannot take a seat in it"
                }
                (Some(Choice::Enroll), Some(rules::Help::EmailRequired)) => {
                    "%(user)s cannot enroll: email address required"
                }
                (Some(Choice::Enroll), Some(rules::Help::AccessRequired)) => {
                    "%(user)s cannot enroll: enrollment access permission required"
                }
                (Some(Choice::Enroll), _) => "%(user)s cannot enroll: enrollment not available",
                _ => "Invalid choice for %(user)s: %(value)s",
            };
            Some(Refusal::NotOffered {
                message,
                name: person.name.clone(),
                value: value.clone(),
            })
        })
}

/// Django's `_desired_requests` (the page's include boxes) or `_explicit_requests` (the footer).
fn requests(page: &Page, submitted: &HashMap<i64, String>, desired: bool) -> Vec<(i64, Choice)> {
    if !desired {
        return page
            .household
            .iter()
            .filter(|person| person.is_active)
            .filter_map(|person| {
                submitted
                    .get(&person.id)
                    .and_then(|value| Choice::parse(value))
                    .map(|c| (person.id, c))
            })
            .collect();
    }
    let mut cancels = Vec::new();
    let mut wants_in: Vec<(i64, &[Choice])> = Vec::new();
    let mut freed: i64 = 0;
    for person in page.household.iter().filter(|person| person.is_active) {
        let Some(field) = page.fields.get(&person.id) else {
            continue;
        };
        let choices = field.choices.as_slice();
        let status = page.statuses.get(&person.id).map(String::as_str);
        let currently_in = matches!(status, Some("confirmed" | "waiting" | "offered"));
        if submitted.get(&person.id).map(String::as_str) == Some(INCLUDE) {
            if currently_in || page.conflicted.contains(&person.id) {
                continue;
            }
            if choices
                .iter()
                .any(|choice| matches!(choice, Choice::Enroll | Choice::Waitlist))
            {
                wants_in.push((person.id, choices));
            }
        } else if currently_in && choices.contains(&Choice::Cancel) {
            cancels.push((person.id, Choice::Cancel));
            freed = freed.saturating_add(i64::from(matches!(status, Some("confirmed" | "offered"))));
        }
    }
    let policy = Policy::for_actor(&page.windows, page.actor_configured);
    let available = policy.available_slots(page.session.participants_limit, page.enrolled.saturating_sub(freed));
    cancels.extend(rules::route(available, &wants_in));
    cancels
}

/// Django's `_allowance` payers: the viewer and the companions they sponsor. A real party
/// member's seat spends that member's own passes, never the viewer's.
fn payers(page: &Page) -> impl Iterator<Item = &PersonRow> {
    page.household
        .iter()
        .filter(|person| !page.members.contains_key(&person.id))
}

/// Django's `_allowance`: who would spend a pass, if the seating window asks for passes.
fn newcomers<'a>(page: &'a Page, submitted: &HashMap<i64, String>) -> Option<Vec<&'a PersonRow>> {
    if !Policy::for_actor(&page.windows, page.actor_configured).requires_slot_allowance() {
        return None;
    }
    let fresh: Vec<&PersonRow> = payers(page)
        .filter(|person| match submitted.get(&person.id).map(String::as_str) {
            Some("enroll") => true,
            Some(INCLUDE) => !page.statuses.contains_key(&person.id),
            _ => false,
        })
        .collect();
    (!fresh.is_empty()).then_some(fresh)
}

/// Django's `can_enroll_users`: a pass covers one distinct person seated anywhere in the event.
async fn allowance_refusal(page: &Page, submitted: &HashMap<i64, String>) -> laravel::Result<Option<Refusal>> {
    let Some(fresh) = newcomers(page, submitted) else {
        return Ok(None);
    };
    let (event_id, payers) = (
        page.session.event_id,
        payers(page).map(|person| person.id).collect::<Vec<_>>(),
    );
    let seated: Vec<i64> = db::query!(
        "SELECT DISTINCT p.user_id AS id FROM session_participant p JOIN session s ON s.id = p.session_id
          WHERE s.event_id = {event_id} AND p.status IN ('confirmed', 'offered')
            AND p.user_id IN ({...payers})"
    )
    .select_as::<Id>()
    .await?
    .into_iter()
    .map(|row| row.id)
    .collect::<Vec<i64>>();
    let used = i64::try_from(seated.len()).unwrap_or(i64::MAX);
    let wanted: HashSet<i64> = seated.into_iter().chain(fresh.iter().map(|person| person.id)).collect();
    if i64::try_from(wanted.len()).unwrap_or(i64::MAX) <= page.passes {
        return Ok(None);
    }
    let Some(first) = fresh.first() else {
        return Ok(None);
    };
    Ok(Some(Refusal::PassesSpent {
        name: display_name(&first.name, &first.email),
        used,
        allowed: page.passes,
    }))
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
async fn shadowbanned(tx: &mut db::AnyTransaction<'_>, session: &SessionRow) -> laravel::Result<Vec<i64>> {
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

fn count(items: usize) -> i64 {
    i64::try_from(items).unwrap_or(i64::MAX)
}

/// Django's `MAX_GUESTS`.
const MAX_GUESTS: i64 = 10;

/// How a submit changes the guests the viewer brings.
#[derive(Clone, Copy, Default, PartialEq, Eq)]
struct Guests {
    joining: i64,
    leaving: i64,
}

impl Guests {
    /// The change from what the viewer brings now to `target`, read under the session's lock,
    /// so a replayed submit adds nobody.
    async fn toward(target: Option<i64>, session_id: i64, host_id: i64) -> laravel::Result<Self> {
        let Some(target) = target else {
            return Ok(Self::default());
        };
        let delta = target.saturating_sub(guests_brought(session_id, host_id).await?);
        Ok(Self {
            joining: delta.max(0),
            leaving: delta.saturating_neg().max(0),
        })
    }
}

/// Django's `_adjust_guests`: new guests are confirmed seats of throwaway anonymous users named
/// after the viewer; the most recent guests leave, their users with them. The outcome takes
/// the new total.
async fn adjust_guests(
    tx: &mut db::AnyTransaction<'_>,
    page: &Page,
    guests: Guests,
    outcome: &mut Outcome,
) -> laravel::Result<()> {
    if guests == Guests::default() {
        return Ok(());
    }
    let (session_id, host_id) = (page.session.id, page.viewer.id);
    let party_id = page.party.as_ref().map(|party| party.id);
    let name = format!("{} +1", display_name(&page.viewer.name, &page.viewer.email));
    let now = stored(laravel::time::Timestamp::now());
    for _ in 0..guests.joining {
        let slug = format!("guest-{}", laravel::str::random(11).to_lowercase());
        let username = format!("anon_{}", laravel::str::random(11).to_lowercase());
        let revision = crate::dialect::DjangoUuid::random();
        db::query!(
            tx,
            "INSERT INTO \"user\" (password, last_login, is_superuser, date_joined, email, is_active, is_staff, name,
                 slug, user_type, username, discord_username, avatar_url, claim_token, email_verified,
                 email_verification_sent_at, pending_email, age_band, privacy_revision, language, avatar_source,
                 uploaded_avatar, manager_id)
             VALUES ('', NULL, FALSE, {now}, '', FALSE, FALSE, {name}, {slug}, 'anonymous', {username}, '', '', '',
                 FALSE, NULL, '', 'unknown', {revision}, '', 'provider', '', NULL)"
        )
        .insert()
        .await?;
        db::query!(
            tx,
            "INSERT INTO session_participant
               (creation_time, modification_time, status, session_id, user_id, claim_token, party_id, enrolled_by_id)
             SELECT {now}, {now}, 'confirmed', {session_id}, id, '', {party_id}, {host_id}
               FROM \"user\" WHERE slug = {slug}"
        )
        .insert()
        .await?;
    }
    if guests.leaving > 0 {
        let leaving = guests.leaving;
        let newest = db::query!(
            tx,
            "SELECT p.user_id AS id FROM session_participant p JOIN \"user\" u ON u.id = p.user_id
              WHERE p.session_id = {session_id} AND p.enrolled_by_id = {host_id} AND u.user_type = 'anonymous'
              ORDER BY p.id DESC LIMIT {leaving}"
        )
        .select_as::<Id>()
        .await?;
        for guest in newest {
            if let crate::cascade::Deletion::Protected(by) = crate::cascade::delete("user", guest.id).await? {
                return Err(laravel::Error::msg(format!("guest {} is kept by {by}", guest.id)));
            }
        }
    }
    outcome.guest_total = Some(guests_brought(session_id, host_id).await?);
    outcome.freed_seat |= guests.leaving > 0;
    Ok(())
}

/// The asked changes that would change something, with everyone's current status.
struct Requests {
    changes: Vec<(i64, Choice)>,
    current: HashMap<i64, String>,
}

/// Django's checks in `_take` before anything is written: passes, no-op submits, seats short.
#[derive(db::FromRow)]
struct SeatingRow {
    participants_limit: i64,
    start_time: Option<Stamp>,
}

/// What the seat decision reads beside the seats taken: the session's limit and the windows
/// open to it now.
struct Seating {
    limit: i64,
    windows: Vec<Window>,
}

impl Seating {
    /// Django's `SeatDesk` reads these after `lock_session`: an organizer may have changed the
    /// limit, the session's time or a window since the page was read.
    async fn under_lock(tx: &mut db::AnyTransaction<'_>, session: &SessionRow) -> laravel::Result<Self> {
        let session_id = session.id;
        let row: Option<SeatingRow> = db::query!(
            tx,
            "SELECT s.participants_limit AS participants_limit, a.start_time AS start_time
               FROM session s LEFT JOIN agenda_item a ON a.session_id = s.id
              WHERE s.id = {session_id}"
        )
        .select_as()
        .await?
        .into_iter()
        .next();
        let fresh = row.map_or_else(
            || session.clone(),
            |row| SessionRow {
                participants_limit: row.participants_limit,
                start_time: row.start_time,
                ..session.clone()
            },
        );
        let now = stored(laravel::time::Timestamp::now());
        Ok(Self {
            limit: fresh.participants_limit,
            windows: eligible_windows(&fresh, &now).await?,
        })
    }
}

async fn checked_requests(
    tx: &mut db::AnyTransaction<'_>,
    (page, seating): (&Page, &Seating),
    submitted: &HashMap<i64, String>,
    (asked, guests): (&[(i64, Choice)], Guests),
) -> laravel::Result<Result<Requests, Refusal>> {
    let session_id = page.session.id;
    let enrolled = seats_taken(tx, session_id).await?;
    if let Some(refusal) = allowance_refusal(page, submitted).await? {
        crate::note!(session_id, "enroll refused under the lock: passes spent");
        return Ok(Err(refusal));
    }
    let user_ids: Vec<i64> = asked.iter().map(|(user_id, _)| *user_id).collect();
    let current = statuses(session_id, &user_ids).await?;
    let status = |user_id: &i64| current.get(user_id).map(String::as_str);
    let changes: Vec<(i64, Choice)> = asked
        .iter()
        .copied()
        .filter(|(user_id, choice)| status_of(*choice).is_none_or(|wanted| status(user_id) != Some(wanted)))
        .collect();
    if !asked.is_empty() && changes.is_empty() && guests == Guests::default() {
        return Ok(Err(Refusal::Nothing { quiet: true }));
    }
    let cancelled = changes
        .iter()
        .filter(|(user_id, choice)| {
            *choice == Choice::Cancel && matches!(status(user_id), Some("confirmed" | "offered"))
        })
        .count();
    let freed = guests.leaving.saturating_add(count(cancelled));
    let members = count(changes.iter().filter(|(_, choice)| *choice == Choice::Enroll).count());
    let wanted = members.saturating_add(guests.joining);
    if wanted > 0 {
        let taken = enrolled.saturating_sub(freed);
        if seating.windows.is_empty() {
            crate::note!(session_id, "enroll refused under the lock: no window is open any more");
            return Ok(Err(Refusal::NoWindow));
        }
        let limit = seating.limit;
        let room = Policy::for_actor(&seating.windows, page.actor_configured).available_slots(limit, taken);
        // Account holders take seats under their own windows; guests under any window that can
        // seat the session at all.
        let anyone = Policy::for_actor(&seating.windows, true);
        let available = if anyone.can_enroll() {
            anyone.available_slots(limit, taken)
        } else {
            freed
        };
        let short = if members > room {
            Some((members, room, false))
        } else if wanted > available {
            Some((wanted, available, true))
        } else {
            None
        };
        if let Some((requested, open, blame_guests)) = short {
            crate::note!(session_id, requested, open, blame_guests, "enroll refused: seats short");
            return Ok(Err(Refusal::SeatsShort {
                requested,
                available: open,
                blame_guests,
            }));
        }
    }
    Ok(Ok(Requests { changes, current }))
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

/// Who stands in the way of one person's enroll or waitlist choice.
struct Standings {
    hosts: Vec<i64>,
    shadowbanned: Vec<i64>,
    conflicted: HashSet<i64>,
    needs_accept: HashSet<i64>,
}

impl Standings {
    /// For the people among `changes` who ask for a seat.
    async fn read(tx: &mut db::AnyTransaction<'_>, page: &Page, changes: &[(i64, Choice)]) -> laravel::Result<Self> {
        let enrolling: Vec<i64> = changes
            .iter()
            .filter(|(_, choice)| *choice == Choice::Enroll)
            .map(|(id, _)| *id)
            .collect();
        Ok(Self {
            hosts: page.host_ids.clone(),
            shadowbanned: shadowbanned(tx, &page.session).await?,
            conflicted: overlapping(&page.session, &enrolling, false).await?,
            needs_accept: page
                .members
                .iter()
                .filter(|(_, member)| member.needs_accept)
                .map(|(id, _)| *id)
                .collect(),
        })
    }

    fn of(&self, user_id: i64, current: &HashMap<i64, String>) -> Vec<rules::Standing> {
        [
            (self.hosts.contains(&user_id), rules::Standing::Host),
            (self.shadowbanned.contains(&user_id), rules::Standing::Shadowbanned),
            (self.conflicted.contains(&user_id), rules::Standing::Conflicted),
            (current.contains_key(&user_id), rules::Standing::HoldsRow),
            (self.needs_accept.contains(&user_id), rules::Standing::NeedsAccept),
        ]
        .into_iter()
        .filter_map(|(holds, fact)| holds.then_some(fact))
        .collect()
    }
}

/// Django's `MemberEnrollmentService._take`, under the lock.
async fn take(
    (page, origin): (&Page, &str),
    submitted: &HashMap<i64, String>,
    (asked, guests_target): (&[(i64, Choice)], Option<i64>),
) -> laravel::Result<Result<Outcome, Refusal>> {
    let names: HashMap<i64, String> = page
        .household
        .iter()
        .map(|person| (person.id, display_name(&person.name, &person.email)))
        .collect();
    write::transaction_with_attempts(LOCK_ATTEMPTS, async |tx| {
        let session = &page.session;
        let session_id = session.id;
        lock_session(tx, session_id).await?;
        let household: Vec<i64> = page.household.iter().map(|person| person.id).collect();
        lock_people(tx, &household).await?;
        let guests = Guests::toward(guests_target, session_id, page.viewer.id).await?;
        let seating = Seating::under_lock(tx, session).await?;
        let Requests { changes, current } =
            match checked_requests(tx, (page, &seating), submitted, (asked, guests)).await? {
                Ok(requests) => requests,
                Err(refusal) => return Ok(Err(refusal)),
            };
        let standings = Standings::read(tx, page, &changes).await?;
        let party_id = page.party.as_ref().map(|party| party.id);
        let leader = display_name(&page.viewer.name, &page.viewer.email);
        let mut outcome = Outcome::default();
        let mut signed_up: Vec<(i64, String)> = Vec::new();
        let mut ordered = changes;
        ordered.sort_by_key(|(_, choice)| *choice != Choice::Cancel);
        for (user_id, choice) in ordered {
            let name = names.get(&user_id).cloned().unwrap_or_default();
            if choice == Choice::Cancel {
                let deleted = db::query!(
                    tx,
                    "DELETE FROM session_participant WHERE session_id = {session_id} AND user_id = {user_id}"
                )
                .delete()
                .await?;
                if deleted == 0 {
                    outcome.skipped.push(name);
                    continue;
                }
                outcome.freed_seat |=
                    matches!(current.get(&user_id).map(String::as_str), Some("confirmed" | "offered"));
                outcome.cancelled.push(name);
            } else if let Some(skip) = rules::skip_reason(&standings.of(user_id, &current), choice) {
                outcome.skipped.push(format!("{name} ({})", skip_label(skip)));
            } else if standings.needs_accept.contains(&user_id) {
                // Never seated directly: the seat is held for them to claim.
                hold_seat(tx, session, (user_id, party_id), &leader, origin).await?;
                signed_up.push((user_id, name.clone()));
                outcome.held.push(name);
            } else {
                let status = status_of(choice).unwrap_or("waiting");
                let fresh = write_status(tx, (session_id, user_id), status, party_id).await?;
                if fresh {
                    signed_up.push((user_id, name.clone()));
                    if page.members.contains_key(&user_id) {
                        announce_member_enrolled(user_id, session, (&leader, status), origin).await?;
                    }
                }
                if status == "confirmed" {
                    outcome.enrolled.push(name);
                } else {
                    outcome.waitlisted.push(name);
                }
            }
        }
        adjust_guests(tx, page, guests, &mut outcome).await?;
        crate::note!(
            session_id,
            guests = outcome.guest_total,
            enrolled = outcome.enrolled.len(),
            waitlisted = outcome.waitlisted.len(),
            held = outcome.held.len(),
            cancelled = outcome.cancelled.len(),
            skipped = outcome.skipped.len(),
            "enrollment submit committed"
        );
        crate::shadowban_notice::notify_signups(session_id, &signed_up, origin).await?;
        Ok(Ok(outcome))
    })
    .await
}

/// The bell's title and body of Django's `notify_party_enrolled`: a seat, or a place on the
/// waiting list.
pub(crate) fn party_enrolled_copy(locale: Locale, leader: &str, session: &str, waitlisted: bool) -> (String, String) {
    let (title, body) = if waitlisted {
        (
            locale.t("%(leader)s put you on the waiting list for %(session)s"),
            locale.t(
                "We will tell you if a spot opens. If it does not fit your plans, you can leave the list on the session page.",
            ),
        )
    } else {
        (
            locale.t("%(leader)s enrolled you in %(session)s"),
            locale.t("You have a confirmed spot. If it does not fit your plans, you can cancel on the session page."),
        )
    };
    (
        title.replace("%(leader)s", leader).replace("%(session)s", session),
        body,
    )
}

/// The bell's title and body of Django's `notify_seat_held`.
pub(crate) fn seat_held_copy(
    locale: Locale,
    leader: &str,
    session: &str,
    expires: laravel::time::Timestamp,
) -> (String, String) {
    (
        locale
            .t("%(leader)s saved you a seat in %(session)s")
            .replace("%(leader)s", leader)
            .replace("%(session)s", session),
        locale
            .t("The seat is yours once you claim it — do so before %(deadline)s or it will be released.")
            .replace("%(deadline)s", &offers::deadline_label(locale, expires)),
    )
}

/// Django's `notify_party_enrolled`: the member hears the leader took a seat for them, or put
/// them on the waiting list.
async fn announce_member_enrolled(
    user_id: i64,
    session: &SessionRow,
    (leader, status): (&str, &str),
    origin: &str,
) -> laravel::Result<()> {
    let waitlisted = status == "waiting";
    let language = offers::language(user_id).await?;
    let (title, body) = party_enrolled_copy(language, leader, &session.title, waitlisted);
    let url = format!("{origin}/event/{}/?session={}", session.event_slug, session.id);
    let payload = serde_json::json!({ "session_id": session.id }).to_string();
    offers::deliver(user_id, "party_enrolled", (&title, &body), &url, &payload).await?;
    crate::note!(
        session_id = session.id,
        user_id,
        waitlisted,
        "party member enrolled by their leader"
    );
    Ok(())
}

/// Django's `WaitlistPromotionService.hold_seat`: an offered row under the member's own claim
/// token until the session's offer window closes, their bell and mail, and the deadline job.
async fn hold_seat(
    tx: &mut db::AnyTransaction<'_>,
    session: &SessionRow,
    (user_id, party_id): (i64, Option<i64>),
    leader: &str,
    origin: &str,
) -> laravel::Result<()> {
    let session_id = session.id;
    let window: Option<ClaimWindow> = db::query!(
        tx,
        "SELECT CAST(c.offer_claim_window AS TEXT) AS offer_claim_window
           FROM session s LEFT JOIN proposal_category c ON c.id = s.category_id
          WHERE s.id = {session_id}"
    )
    .select_one_as()
    .await?;
    let window = window
        .and_then(|row| row.offer_claim_window)
        .as_deref()
        .and_then(crate::dialect::micros_from_text)
        .map_or(DEFAULT_OFFER_WINDOW, SignedDuration::from_micros);
    let now = laravel::now().timestamp();
    let expires = now
        .checked_add(window)
        .map_err(|error| laravel::Error::msg(error.to_string()))?;
    let token = laravel::str::random(offers::TOKEN_LENGTH);
    let (at, until) = (stored(now), stored(expires));
    db::query!(
        tx,
        "INSERT INTO session_participant
           (creation_time, modification_time, status, session_id, user_id, claim_token, party_id, enrolled_by_id,
            offered_at, offer_expires_at)
         VALUES ({at}, {at}, 'offered', {session_id}, {user_id}, {token}, {party_id}, NULL, {at}, {until})"
    )
    .insert()
    .await?;
    let participation_id: i64 = db::query!(
        tx,
        "SELECT id FROM session_participant WHERE session_id = {session_id} AND user_id = {user_id}"
    )
    .scalar::<i64>()
    .await?
    .unwrap_or_default();
    let (title, body) = seat_held_copy(offers::language(user_id).await?, leader, &session.title, expires);
    let url = format!("{origin}/offer/{token}/claim/");
    let payload = serde_json::json!({
        "session_id": session_id,
        "claim_token": token,
        "offer_expires_at": expires.to_string(),
    })
    .to_string();
    offers::deliver(user_id, "party_seat_held", (&title, &body), &url, &payload).await?;
    jobs::enqueue_at(&jobs::Job::ExpireOffer { participation_id }, expires, now).await?;
    crate::note!(session_id, user_id, participation_id, "seat held for a party member");
    Ok(())
}

#[derive(db::FromRow)]
struct ClaimWindow {
    offer_claim_window: Option<String>,
}

/// Django's `_DEFAULT_OFFER_WINDOW`, for a session without a category.
const DEFAULT_OFFER_WINDOW: SignedDuration = SignedDuration::from_hours(24);

const fn skip_label(skip: Skip) -> &'static str {
    match skip {
        Skip::SessionHost => "session host",
        Skip::NotAvailable => "not available",
        Skip::TimeConflict => "time conflict",
        Skip::ManagesOwn => "manages their own enrollment",
    }
}

#[derive(db::FromRow)]
struct WaiterRow {
    id: i64,
    user_id: i64,
    party_id: Option<i64>,
    user_type: String,
    manager_id: Option<i64>,
}

#[derive(db::FromRow)]
struct OwnerRow {
    id: i64,
    email: String,
    email_verified: bool,
    language: String,
}

#[derive(db::FromRow)]
struct PromotionRow {
    start_time: Option<Stamp>,
    promotion_mode: Option<String>,
    offer_claim_window: Option<String>,
}

/// How a session promotes now: Django's `PromotionMode` with what an offer needs.
enum Promotion {
    Auto,
    /// `OFFER_CLAIM`: an offer that would outlive the start seats the party instead.
    Offer {
        window: SignedDuration,
        start: Stamp,
    },
}

/// Whether and how the session promotes now: on the timetable, not started, and in AUTO or
/// `OFFER_CLAIM` mode.
async fn promotion(
    tx: &mut db::AnyTransaction<'_>,
    session_id: i64,
    now: &Stamp,
) -> laravel::Result<Option<Promotion>> {
    let Some(state): Option<PromotionRow> = db::query!(
        tx,
        "SELECT a.start_time AS start_time, c.promotion_mode AS promotion_mode,
                CAST(c.offer_claim_window AS TEXT) AS offer_claim_window
           FROM session s
           LEFT JOIN agenda_item a ON a.session_id = s.id
           LEFT JOIN proposal_category c ON c.id = s.category_id
          WHERE s.id = {session_id}"
    )
    .select_one_as()
    .await?
    else {
        return Ok(None);
    };
    let Some(start) = state.start_time else {
        crate::note!(session_id, "promotes nobody: not on the timetable");
        return Ok(None);
    };
    if *now >= start {
        crate::note!(session_id, "promotes nobody: already started");
        return Ok(None);
    }
    match state.promotion_mode.as_deref() {
        None | Some("auto") => Ok(Some(Promotion::Auto)),
        Some("offer_claim") => Ok(Some(Promotion::Offer {
            // Django's `DurationField`, stored in microseconds.
            window: SignedDuration::from_micros(
                state
                    .offer_claim_window
                    .as_deref()
                    .and_then(crate::dialect::micros_from_text)
                    .unwrap_or_default(),
            ),
            start,
        })),
        Some(mode) => {
            crate::note!(session_id, mode, "promotes nobody: promotion is off");
            Ok(None)
        }
    }
}

/// Everyone in the event holding a seat among these people and those they manage.
async fn seated_among(tx: &mut db::AnyTransaction<'_>, event_id: i64, people: &[i64]) -> laravel::Result<HashSet<i64>> {
    if people.is_empty() {
        return Ok(HashSet::new());
    }
    Ok(db::query!(
        tx,
        "SELECT DISTINCT p.user_id AS id FROM session_participant p JOIN session s ON s.id = p.session_id
          WHERE s.event_id = {event_id} AND p.status IN ('confirmed', 'offered')
            AND (p.user_id IN ({...people})
                 OR p.user_id IN (SELECT id FROM \"user\" WHERE user_type = 'connected'
                                   AND manager_id IN ({...people})))"
    )
    .select_as::<Id>()
    .await?
    .into_iter()
    .map(|row| row.id)
    .collect())
}

/// Django's `allowance_windows`: the windows whose passes a promotion spends. Those open now;
/// once every one has closed, the last to end, so a waiter keeps the allowance they joined
/// under. `[0]` when there is none, which matches no window.
async fn allowance_windows(tx: &mut db::AnyTransaction<'_>, event_id: i64, now: &Stamp) -> laravel::Result<Vec<i64>> {
    let open: Vec<Id> = db::query!(
        tx,
        "SELECT id FROM enrollment_config
          WHERE event_id = {event_id} AND start_time <= {now} AND {now} < end_time ORDER BY id"
    )
    .select_as()
    .await?;
    if !open.is_empty() {
        return Ok(open.into_iter().map(|row| row.id).collect());
    }
    let last: Option<Id> = db::query!(
        tx,
        "SELECT id FROM enrollment_config WHERE event_id = {event_id} AND end_time <= {now}
          ORDER BY end_time DESC, id DESC LIMIT 1"
    )
    .select_one_as()
    .await?;
    Ok(vec![last.map_or(0, |row| row.id)])
}

/// Django's `slots_remaining` for one owner: unlimited unless a window grants passes to their
/// address or its domain, else those passes less the household members already seated.
async fn owner_slots(
    tx: &mut db::AnyTransaction<'_>,
    owner: i64,
    event_id: i64,
    seated: &HashSet<i64>,
    now: &Stamp,
) -> laravel::Result<i64> {
    let row: Option<OwnerRow> = db::query!(
        tx,
        "SELECT id, email, email_verified, language FROM \"user\" WHERE id = {owner}"
    )
    .select_one_as()
    .await?;
    let email = row.map_or_default(|row| row.email);
    if email.is_empty() {
        return Ok(UNLIMITED_SLOTS);
    }
    let windows = allowance_windows(tx, event_id, now).await?;
    let by_address: Vec<(i64,)> = db::query!(
        tx,
        "SELECT allowed_slots FROM user_enrollment_config
          WHERE enrollment_config_id IN ({...windows}) AND user_email = {email}"
    )
    .select_as()
    .await?;
    // Django's `email_domain`: what follows the first `@`, as typed.
    let domain = email.split('@').nth(1).unwrap_or_default();
    let by_domain: Vec<(i64,)> = if domain.is_empty() {
        Vec::new()
    } else {
        db::query!(
            tx,
            "SELECT allowed_slots_per_user FROM domain_enrollment_config
              WHERE enrollment_config_id IN ({...windows}) AND domain = {domain}"
        )
        .select_as()
        .await?
    };
    if by_address.is_empty() && by_domain.is_empty() {
        return Ok(UNLIMITED_SLOTS);
    }
    let allowed = by_address
        .iter()
        .chain(&by_domain)
        .fold(0_i64, |sum, (slots,)| sum.saturating_add(*slots));
    let household: Vec<Id> = db::query!(
        tx,
        "SELECT id FROM \"user\" WHERE id = {owner} OR (user_type = 'connected' AND manager_id = {owner})"
    )
    .select_as::<Id>()
    .await?;
    let seated_here = household.iter().filter(|member| seated.contains(&member.id)).count();
    Ok(allowed.saturating_sub(count(seated_here)))
}

/// The waiting list in FIFO order, with what the promotion rules need to know of each.
async fn waiters(
    tx: &mut db::AnyTransaction<'_>,
    session: &SessionRow,
    now: &Stamp,
) -> laravel::Result<Vec<rules::Waiter>> {
    let session_id = session.id;
    let rows: Vec<WaiterRow> = db::query!(
        tx,
        "SELECT p.id AS id, p.user_id AS user_id, p.party_id AS party_id, u.user_type AS user_type, u.manager_id AS manager_id
           FROM session_participant p JOIN \"user\" u ON u.id = p.user_id
          WHERE p.session_id = {session_id} AND p.status = 'waiting' ORDER BY p.creation_time, p.id"
    )
    .select_as()
    .await?;
    if rows.is_empty() {
        return Ok(Vec::new());
    }
    let waiter_ids: Vec<i64> = rows.iter().map(|row| row.user_id).collect();
    let conflicted = overlapping(session, &waiter_ids, false).await?;
    let sponsor = |row: &WaiterRow| (row.user_type == "connected").then_some(row.manager_id).flatten();
    let recipients: Vec<i64> = rows.iter().map(|row| sponsor(row).unwrap_or(row.user_id)).collect();
    let people: Vec<i64> = waiter_ids.iter().chain(recipients.iter()).copied().collect();
    let seated = seated_among(tx, session.event_id, &people).await?;
    let mut slots: HashMap<i64, i64> = HashMap::new();
    for owner in &recipients {
        if !slots.contains_key(owner) {
            let remaining = owner_slots(tx, *owner, session.event_id, &seated, now).await?;
            slots.insert(*owner, remaining);
        }
    }
    Ok(rows
        .iter()
        .zip(&recipients)
        .map(|(row, recipient)| rules::Waiter {
            participation_id: row.id,
            user_id: row.user_id,
            party_id: row.party_id,
            sponsor_id: sponsor(row),
            recipient_user_id: *recipient,
            has_conflict: conflicted.contains(&row.user_id),
            holds_event_seat: seated.contains(&row.user_id),
            owner_slots_remaining: slots.get(recipient).copied().unwrap_or_default(),
        })
        .collect())
}

/// Confirms one party and rings each owner's bell once; returns the mail to send after commit.
async fn promote_party(
    tx: &mut db::AnyTransaction<'_>,
    session: &SessionRow,
    party: &[&rules::Waiter],
    url: &str,
    now: &Stamp,
) -> laravel::Result<Vec<Mail>> {
    let ids: Vec<i64> = party.iter().map(|waiter| waiter.participation_id).collect();
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    db::query!(
        tx,
        "UPDATE session_participant SET status = 'confirmed', modification_time = {now}
          WHERE id IN ({...ids})"
    )
    .update()
    .await?;
    let session_id = session.id;
    let mut told: Vec<i64> = Vec::new();
    let mut mails = Vec::new();
    for waiter in party {
        let recipient = waiter.recipient_user_id;
        if told.contains(&recipient) {
            continue;
        }
        told.push(recipient);
        let Some(owner): Option<OwnerRow> = db::query!(
            tx,
            "SELECT id, email, email_verified, language FROM \"user\" WHERE id = {recipient}"
        )
        .select_one_as()
        .await?
        else {
            continue;
        };
        let locale = if owner.language == "en" { Locale::En } else { Locale::Pl };
        let title = locale
            .t("You're in: a spot opened in %(session)s")
            .replace("%(session)s", &session.title);
        let body = locale.t("A confirmed spot opened up and you have been enrolled automatically.");
        let payload = serde_json::json!({ "session_id": session_id }).to_string();
        let owner_id = owner.id;
        let payload = crate::dialect::JsonText(&payload);
        db::query!(
            tx,
            "INSERT INTO notification (kind, title, body, url, payload, creation_time, read_at, recipient_id)
             VALUES ('waitlist_promoted', {title}, {body}, {url}, {payload}, {now}, NULL, {owner_id})"
        )
        .insert()
        .await?;
        if owner.email_verified && !owner.email.is_empty() {
            mails.push(Mail::new(owner.email, title, format!("{body}\n\n{url}")));
        }
    }
    Ok(mails)
}

/// Django's `WaitlistPromotionService.fill_freed_seats` in AUTO mode: lock, pick whole
/// parties FIFO, confirm them, ring their bells and queue their mail in the same transaction.
pub(crate) async fn fill_freed_seats(session: &SessionRow, domain: &str) -> laravel::Result<usize> {
    let clock = laravel::time::Timestamp::now();
    let now = stored(clock);
    let sent = write::transaction_with_attempts(LOCK_ATTEMPTS, async |tx| {
        let session_id = session.id;
        lock_session(tx, session_id).await?;
        let Some(promotion) = promotion(tx, session_id, &now).await? else {
            return Ok(0);
        };
        // NOTE: a waiter's seat spends their sponsor's passes, so the sponsor is locked too.
        let holders: Vec<i64> = db::query!(
            tx,
            "SELECT p.user_id AS id FROM session_participant p
              WHERE p.session_id = {session_id} AND p.status = 'waiting'
             UNION
             SELECT u.manager_id AS id FROM session_participant p JOIN \"user\" u ON u.id = p.user_id
              WHERE p.session_id = {session_id} AND p.status = 'waiting'
                AND u.user_type = 'connected' AND u.manager_id IS NOT NULL"
        )
        .select_as::<Id>()
        .await?
        .into_iter()
        .map(|row| row.id)
        .collect();
        lock_people(tx, &holders).await?;
        let waiting = waiters(tx, session, &now).await?;
        if waiting.is_empty() {
            return Ok(0);
        }
        let windows = eligible_windows(session, &now).await?;
        let seats_left = seat_limit(session, &windows)
            .saturating_sub(seats_taken(tx, session_id).await?)
            .max(0);
        let hosts = host_ids(session).await?;
        let shadowbanned = shadowbanned(tx, session).await?;
        let parties = rules::select_promotable_parties(seats_left, &waiting, &hosts, &shadowbanned);
        if parties.is_empty() {
            crate::note!(session_id, seats_left, waiting = waiting.len(), "promotes nobody");
            return Ok(0);
        }
        // An offer that could outlive the start would hold the seat empty through the session,
        // so the next waiter is seated instead.
        let offer_until = match promotion {
            Promotion::Auto => None,
            Promotion::Offer { window, start } => clock
                .checked_add(window)
                .ok()
                .filter(|expires| stored(*expires) <= start),
        };
        if let Some(expires) = offer_until {
            let mut offered: usize = 0;
            for party in parties {
                offered = offered.saturating_add(offers::offer_party(tx, session, &party, domain, expires).await?);
            }
            crate::note!(session_id, offered, "waiting list offered");
            return Ok(offered);
        }
        let url = format!(
            "{}/event/{}/?session={session_id}",
            crate::deployment::link_origin(domain),
            session.event_slug
        );
        let mut mails = Vec::new();
        for party in parties {
            mails.extend(promote_party(tx, session, &party, &url, &now).await?);
        }
        crate::note!(session_id, promoted = mails.len(), "waiting list promoted");
        let sent = mails.len();
        // SMTP cannot be un-sent, so the mail is a job that runs once this commits.
        jobs::dispatch_mails(mails).await?;
        Ok(sent)
    })
    .await?;
    Ok(sent)
}

/// The refill a raised (or lifted) seat limit triggers after an organizer's edit.
pub(crate) async fn refill(context: &Context, slug: &str, session_id: i64) -> laravel::Result<usize> {
    let Some(session) = read_session(context, slug, session_id).await? else {
        return Ok(0);
    };
    fill_freed_seats(&session, &context.sphere.domain).await
}

fn enroll_url(session: &SessionRow) -> String {
    format!("/event/{}/session/{}/enrollment/", session.event_slug, session.id)
}

/// Django's `MemberEnrollErrorCode.BANNED`: a person banned from the event goes back to the
/// event page, which looks full to them, and is not told why.
async fn banned(event_id: i64, user_id: i64) -> laravel::Result<bool> {
    let found = db::query!("SELECT COUNT(*) FROM event_ban WHERE event_id = {event_id} AND user_id = {user_id}")
        .scalar::<i64>()
        .await?;
    Ok(found.unwrap_or_default() > 0)
}

pub(crate) async fn show(
    Params((slug, session_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if context.viewer.is_none() {
        return Ok(Redirect::to(format!("/crowd/login-required/?next={}", context.path)).into_response());
    }
    let Some(session) = read_listed_session(&context, &slug, session_id).await? else {
        inertia::flash("error", context.locale.t("Session not found."))?;
        return Ok(Redirect::to("/".to_owned()).into_response());
    };
    if let Some(viewer) = context.viewer.as_ref()
        && off_agenda_for(&session, viewer.id).await?
    {
        return refuse(&context, Some(&session), &Refusal::NoConfig, false, viewer.id).await;
    }
    if let Some(viewer) = context.viewer.as_ref()
        && banned(session.event_id, viewer.id).await?
    {
        return Ok(Redirect::to(format!("/event/{slug}/")).into_response());
    }
    let requested = context.query.as_deref().and_then(|query| {
        query.split('&').find_map(|pair| {
            let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
            (key == "party").then(|| value.to_owned())
        })
    });
    let Some(page) = read_page(&context, session.clone(), requested.as_deref()).await? else {
        let viewer_id = context.viewer.as_ref().map_or(0, |viewer| viewer.id);
        return refuse(&context, Some(&session), &Refusal::InvalidParty, false, viewer_id).await;
    };
    let rows: Vec<Row> = page
        .household
        .iter()
        .filter_map(|person| {
            page.fields
                .get(&person.id)
                .map(|field| row(&page, person, field, context.locale))
        })
        .collect();
    let limit = seat_limit(&page.session, &page.windows);
    let card = card(&context, &page.session).await?;
    // Django's `fake_full_seats`: a viewer the presenter shadowbanned sees every seat taken
    // and nobody waiting, and is never told why.
    let masked = Mask::for_viewer(&context, page.session.event_id)
        .await?
        .hides(page.session.presenter_id);
    let (limit, enrolled, waiting) = if masked {
        let fill = if limit == 0 { SIMULACRA_FILL } else { limit };
        (fill, fill, 0)
    } else {
        (limit, page.enrolled, page.waiting)
    };
    set_title(
        &context,
        &format!("{} • {}", context.locale.t("Enrollment"), page.session.title),
        true,
    );
    let shell = shell(&context).await?;
    Ok(inertia::render(
        "Enroll",
        props! {
            shell,
            session => serde_json::json!({
                "id": page.session.id,
                "title": page.session.title,
            }),
            event => serde_json::json!({ "slug": page.session.event_slug, "name": page.session.event_name }),
            seats => serde_json::json!({
                "enrolled": enrolled,
                "waiting": waiting,
                "limit": limit,
                "left": limit.saturating_sub(enrolled).max(0),
            }),
            rows,
            card,
            party => page.party_field,
            guests => page.guest_count,
            maxGuests => MAX_GUESTS,
            shadowbanWarnings => shadowban_warnings(&context, page.session.event_id, page.session.id).await?,
            parleyRoom => format!("session:{}:{}", context.sphere.id, page.session.id),
        },
    )
    .into_response())
}

/// Django's session card on the enrollment page: the same facts the event page's dialog
/// shows, so a person decides here with what they saw there.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct EnrollCard {
    cover_url: Option<String>,
    when: Option<String>,
    host: String,
    host_avatar: Option<String>,
    has_presenter: bool,
    space: String,
    description_html: String,
    min_age: i64,
}

#[derive(db::FromRow)]
struct CardRow {
    cover_image: String,
    event_cover: String,
    placeholders: bool,
    min_age: i64,
    facilitator_name: String,
    presenter_email: Option<String>,
    space_id: Option<i64>,
}

#[derive(db::FromRow)]
struct SpaceRow {
    id: i64,
    parent_id: Option<i64>,
    name: String,
}

const DEEPEST_SPACE: usize = 8;

/// Django's `Space.__str__`: the room under its venue and area, outermost first.
async fn space_path(event_id: i64, space_id: Option<i64>) -> laravel::Result<String> {
    let Some(space_id) = space_id else {
        return Ok(String::new());
    };
    let spaces: Vec<SpaceRow> = db::query!("SELECT id, parent_id, name FROM space WHERE event_id = {event_id}")
        .select_as()
        .await?;
    let by_id: HashMap<i64, &SpaceRow> = spaces.iter().map(|space| (space.id, space)).collect();
    let mut names = Vec::new();
    let mut at = by_id.get(&space_id).copied();
    while let Some(space) = at
        && names.len() < DEEPEST_SPACE
    {
        names.push(space.name.as_str());
        at = space.parent_id.and_then(|parent| by_id.get(&parent).copied());
    }
    names.reverse();
    Ok(names.join(" > "))
}

async fn card(context: &Context, session: &SessionRow) -> laravel::Result<EnrollCard> {
    let session_id = session.id;
    let row: CardRow = db::query!(
        "SELECT s.cover_image AS cover_image, e.cover_image AS event_cover,
                e.use_session_cover_placeholders AS placeholders, s.min_age AS min_age,
                s.facilitator_name AS facilitator_name, u.email AS presenter_email, a.space_id AS space_id
           FROM session s
           JOIN event e ON e.id = s.event_id
           LEFT JOIN agenda_item a ON a.session_id = s.id
           LEFT JOIN \"user\" u ON u.id = s.presenter_id
          WHERE s.id = {session_id}"
    )
    .select_one_as()
    .await?
    .or_abort(404)?;
    let cover_url = if !row.cover_image.is_empty() {
        Some(crate::uploads::url(&row.cover_image))
    } else if row.placeholders {
        Some(placeholder_cover_url(session.id))
    } else if !row.event_cover.is_empty() {
        Some(crate::uploads::url(&row.event_cover))
    } else {
        None
    };
    let when = match (&session.start_time, &session.end_time) {
        (Some(start), Some(end)) => context.local(start).zip(context.local(end)).map(|(start, end)| {
            format!(
                "{} · {}–{}",
                crate::dates::render(context.locale, &start, "l, j E"),
                crate::dates::render(context.locale, &start, "G:i"),
                crate::dates::render(context.locale, &end, "G:i"),
            )
        }),
        _ => None,
    };
    Ok(EnrollCard {
        cover_url,
        when,
        host: if row.facilitator_name.is_empty() {
            session.host.clone()
        } else {
            row.facilitator_name
        },
        host_avatar: row.presenter_email.as_deref().and_then(gravatar),
        has_presenter: session.presenter_id.is_some(),
        space: space_path(session.event_id, row.space_id).await?,
        description_html: if session.description.is_empty() {
            String::new()
        } else {
            crate::markdown::to_html(&session.description)
        },
        min_age: row.min_age,
    })
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct Sync {
    session: i64,
    #[ts(type = "\"confirmed\" | \"waiting\" | \"offered\" | null")]
    status: Option<String>,
    enrolled: i64,
    waiting: i64,
    limit: i64,
    confirmed: Vec<RosterSeat>,
    queue: Vec<RosterSeat>,
    error: String,
    // Django's footer `notice`: what the action did, for a footer left with nothing else.
    notice: String,
}

async fn sync(context: &Context, session: &SessionRow, viewer_id: i64, error: String) -> laravel::Result<Sync> {
    let now = &context.now_stored();
    let windows = eligible_windows(session, now).await?;
    let (enrolled, waiting) = counts(session.id).await?;
    let status = statuses(session.id, &[viewer_id]).await?.remove(&viewer_id);
    let seated = seats(session.event_id, Some(session.id)).await?;
    let flags = flags(viewer_id).await?;
    Ok(Sync {
        session: session.id,
        status,
        enrolled,
        waiting,
        limit: seat_limit(session, &windows),
        confirmed: seated
            .iter()
            .filter(|seat| seat.status != "waiting")
            .map(|seat| roster_seat(context, seat, &flags))
            .collect(),
        queue: seated
            .iter()
            .filter(|seat| seat.status == "waiting")
            .map(|seat| roster_seat(context, seat, &flags))
            .collect(),
        error,
        notice: String::new(),
    })
}

pub(crate) async fn submit(
    Params((slug, session_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let footer = request.header("x-enroll-footer").is_some();
    let Some(viewer_id) = context.viewer.as_ref().map(|viewer| viewer.id) else {
        return Ok(Redirect::to(format!("/crowd/auth0/do/login?next={}", context.path)).into_response());
    };
    let Some(session) = read_listed_session(&context, &slug, session_id).await? else {
        return refuse(&context, None, &Refusal::NotFound, footer, viewer_id).await;
    };
    if off_agenda_for(&session, viewer_id).await? {
        return refuse(&context, Some(&session), &Refusal::NoConfig, footer, viewer_id).await;
    }
    if banned(session.event_id, viewer_id).await? {
        crate::note!(
            event_id = session.event_id,
            viewer_id,
            "enrollment refused: banned from the event"
        );
        return Ok(Redirect::to(format!("/event/{slug}/")).into_response());
    }
    let form: HashMap<String, String> = request.parse()?;
    let desired = form.get("enroll_mode").map(String::as_str) == Some("desired");
    let submitted: HashMap<i64, String> = form
        .iter()
        .filter_map(|(key, value)| key.strip_prefix("user_")?.parse().ok().map(|id| (id, value.clone())))
        .collect();
    let Some(page) = read_page(&context, session.clone(), form.get("party").map(String::as_str)).await? else {
        return refuse(&context, Some(&session), &Refusal::InvalidParty, footer, viewer_id).await;
    };
    if let Some(refusal) = allowance_refusal(&page, &submitted).await? {
        return refuse(&context, Some(&page.session), &refusal, footer, viewer_id).await;
    }
    if !desired && let Some(refusal) = unoffered(&page, &submitted) {
        return refuse(&context, Some(&page.session), &refusal, footer, viewer_id).await;
    }
    let asked = requests(&page, &submitted, desired);
    let all_cancels = !asked.is_empty() && asked.iter().all(|(_, choice)| *choice == Choice::Cancel);
    if !all_cancels && page.windows.is_empty() {
        return refuse(&context, Some(&page.session), &Refusal::NoWindow, footer, viewer_id).await;
    }
    // An empty guests box leaves the count as it is; no stepper, no guests.
    let guests_target = match (page.guest_count, guests_field(&form)) {
        (None, _) => None,
        (Some(_), Ok(target)) => target,
        (Some(_), Err(refusal)) => return refuse(&context, Some(&page.session), &refusal, footer, viewer_id).await,
    };
    if asked.is_empty() && (guests_target.is_none() || guests_target == page.guest_count) {
        return refuse(
            &context,
            Some(&page.session),
            &Refusal::Nothing {
                quiet: desired || guests_target.is_some(),
            },
            footer,
            viewer_id,
        )
        .await;
    }
    let outcome = match take((&page, &context.sphere_origin()), &submitted, (&asked, guests_target)).await? {
        Ok(outcome) => outcome,
        Err(refusal) => return refuse(&context, Some(&page.session), &refusal, footer, viewer_id).await,
    };
    if outcome.freed_seat {
        fill_freed_seats(&page.session, &context.sphere.domain).await?;
    }
    let lines = outcome.lines(context.locale);
    if footer {
        let mut answer = sync(&context, &page.session, viewer_id, String::new()).await?;
        answer.notice = lines.join(" ");
        return Ok(Json(answer).into_response());
    }
    if !lines.is_empty() {
        inertia::flash("success", lines.join(" "))?;
    }
    Ok(Redirect::to(format!("/event/{}/", page.session.event_slug)).into_response())
}

/// Django's `guests` field: an optional whole number from 0 to `MAX_GUESTS`.
fn guests_field(form: &HashMap<String, String>) -> Result<Option<i64>, Refusal> {
    let raw = form.get("guests").map_or("", |value| value.trim());
    if raw.is_empty() {
        return Ok(None);
    }
    let invalid = |message, limit| Refusal::InvalidGuests { message, limit };
    match raw.parse::<i64>() {
        Err(_) => Err(invalid("Enter a whole number.", 0)),
        Ok(count) if count < 0 => Err(invalid(
            "Ensure this value is greater than or equal to %(limit_value)s.",
            0,
        )),
        Ok(count) if count > MAX_GUESTS => Err(invalid(
            "Ensure this value is less than or equal to %(limit_value)s.",
            MAX_GUESTS,
        )),
        Ok(count) => Ok(Some(count)),
    }
}

async fn refuse(
    context: &Context,
    session: Option<&SessionRow>,
    refusal: &Refusal,
    footer: bool,
    viewer_id: i64,
) -> laravel::Result<Response> {
    let (level, message) = refusal.message(context.locale);
    crate::note!(level, %message, "enrollment refused");
    if let (true, Some(session)) = (footer, session) {
        return Ok(Json(sync(context, session, viewer_id, message).await?).into_response());
    }
    inertia::flash(if level == "warning" { "error" } else { level }, message)?;
    let to = match (refusal, session) {
        (Refusal::NotFound | Refusal::NoConfig, _) | (_, None) => "/".to_owned(),
        (Refusal::NoWindow, Some(session)) => format!("/event/{}/", session.event_slug),
        (_, Some(session)) => enroll_url(session),
    };
    Ok(Redirect::to(to).into_response())
}

/// The session modal's footer state for the viewer, read with the roster.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "EnrollFooterState")]
pub(crate) struct Footer {
    #[ts(type = "\"confirmed\" | \"waiting\" | \"offered\" | null")]
    status: Option<String>,
    available: bool,
    full: bool,
    ended: bool,
    viewer_id: i64,
    viewer: RosterSeat,
    // Django's `hosting`: set when the viewer runs the session and holds no seat in it.
    hosting: Option<Hosting>,
    action: FooterAction,
}

/// What the footer offers the viewer.
#[derive(Serialize, TS)]
#[serde(rename_all = "kebab-case")]
#[ts(export, rename = "EnrollFooterAction")]
enum FooterAction {
    /// The moves the other fields describe.
    Enroll,
    /// Django's `pretend_full`: the mask a shadowbanned viewer sees, a shut "Session full".
    SessionFull,
}

impl Footer {
    /// Django's `build_enroll_actions` answering `None` outside the host's own row: no way in
    /// and no seat to give back.
    pub(crate) const fn offers_nothing(&self) -> bool {
        self.hosting.is_none() && !self.available && (self.ended || self.status.is_none())
    }

    /// Django's `fake_full_card` for the modal's footer: a full session the viewer holds
    /// nothing in.
    pub(crate) fn pretending_full(self) -> Self {
        Self {
            status: None,
            full: true,
            hosting: None,
            action: FooterAction::SessionFull,
            ..self
        }
    }
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "EnrollHosting")]
pub(crate) struct Hosting {
    // Where "Enroll others…" leads; none while enrollment is closed.
    enroll_url: Option<String>,
}

#[derive(db::FromRow)]
struct HostCircle {
    has_companions: bool,
    led: Option<i64>,
    first: Option<i64>,
}

/// Django's `_host_enroll_url`: the group page when it would list anyone besides the host
/// (their companions, or the party they would enroll as), else the dialog that founds a party.
async fn host_enroll_url(viewer_id: i64, slug: &str, session_id: i64) -> laravel::Result<String> {
    let circle: Option<HostCircle> = db::query!(
        "SELECT EXISTS (SELECT 1 FROM \"user\" WHERE user_type = 'connected' AND manager_id = {viewer_id})
                  AS has_companions,
                (SELECT id FROM party WHERE leader_id = {viewer_id} ORDER BY id LIMIT 1) AS led,
                (SELECT id FROM party WHERE leader_id = {viewer_id} OR id IN
                   (SELECT party_id FROM party_membership WHERE member_id = {viewer_id} AND status = 'active')
                  ORDER BY id LIMIT 1) AS first"
    )
    .select_one_as()
    .await?;
    let Some(circle) = circle else {
        return Ok("/crowd/profile/parties/?new-party=1".to_owned());
    };
    let selected = circle.led.or(circle.first);
    let mut others = circle.has_companions && (selected.is_none() || circle.led.is_some());
    if let Some(party_id) = selected
        && !others
    {
        others = db::query!(
            "SELECT COUNT(*) FROM party_membership WHERE party_id = {party_id} AND member_id <> {viewer_id}"
        )
        .scalar::<i64>()
        .await?
        .unwrap_or(0)
            > 0;
    }
    Ok(if others {
        format!("/event/{slug}/session/{session_id}/enrollment/")
    } else {
        "/crowd/profile/parties/?new-party=1".to_owned()
    })
}

pub(crate) async fn footer(context: &Context, slug: &str, session_id: i64) -> laravel::Result<Option<Footer>> {
    let Some(viewer) = context.viewer.as_ref() else {
        return Ok(None);
    };
    let Some(session) = read_listed_session(context, slug, session_id).await? else {
        return Ok(None);
    };
    let now = context.now_stored();
    let windows = eligible_windows(&session, &now).await?;
    let configured = passes(session.event_id, &viewer.email, &now).await? > 0;
    let policy = Policy::for_actor(&windows, configured);
    let (enrolled, _) = counts(session.id).await?;
    let status = statuses(session.id, &[viewer.id]).await?.remove(&viewer.id);
    let viewer_id = viewer.id;
    let discord = db::query!("SELECT discord_username FROM \"user\" WHERE id = {viewer_id}")
        .scalar::<String>()
        .await?
        .unwrap_or_default();
    let viewer_face = viewer_seat(context, viewer, discord);
    let hosting =
        host_ids(&session).await?.contains(&viewer.id) && !matches!(status.as_deref(), Some("confirmed" | "waiting"));
    let hosting = if !hosting {
        None
    } else if policy.can_enroll() {
        Some(Hosting {
            enroll_url: Some(host_enroll_url(viewer.id, slug, session_id).await?),
        })
    } else {
        Some(Hosting { enroll_url: None })
    };
    Ok(Some(Footer {
        status,
        available: policy.can_enroll(),
        full: session.participants_limit > 0 && enrolled >= seat_limit(&session, &windows),
        ended: session.end_time.as_deref().is_some_and(|end| end <= now.as_str()),
        viewer_id: viewer.id,
        viewer: viewer_face,
        hosting,
        action: FooterAction::Enroll,
    }))
}
