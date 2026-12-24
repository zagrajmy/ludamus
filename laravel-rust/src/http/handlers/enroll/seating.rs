//! The transaction that seats, queues, holds and cancels, and what it tells the people in it.

use std::collections::{HashMap, HashSet};

use laravel::db;
use laravel::time::SignedDuration;

use crate::bell::{self, Bell};
use crate::enrollment::{self as rules, Choice, Policy, Skip, Window};
use crate::http::context::{Locale, stored};
use crate::http::handlers::enroll::page::{Page, guests_brought};
use crate::http::handlers::enroll::requests::{Refusal, allowance_refusal};
use crate::http::handlers::offers;
use crate::http::shell::display_name;
use crate::seats::{
    Id, LOCK_ATTEMPTS, SessionRow, count, eligible_windows, lock_people, lock_session, overlapping, seats_taken,
    shadowbanned, statuses, write_status,
};
use crate::stamp::Stamp;
use crate::{jobs, write};

#[derive(Default)]
pub(super) struct Outcome {
    pub(super) enrolled: Vec<String>,
    pub(super) waitlisted: Vec<String>,
    held: Vec<String>,
    cancelled: Vec<String>,
    skipped: Vec<String>,
    pub(super) freed_seat: bool,
    /// The guests the viewer brings after a submit that changed their number.
    guest_total: Option<i64>,
}

impl Outcome {
    /// Django's `_send_messages`: one line per kind of change, naming who it happened to.
    pub(super) fn lines(&self, locale: Locale) -> Vec<String> {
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

pub(super) const fn status_of(choice: Choice) -> Option<&'static str> {
    match choice {
        Choice::Enroll => Some("confirmed"),
        Choice::Waitlist => Some("waiting"),
        Choice::Cancel => None,
    }
}

/// Django's `MAX_GUESTS`.
pub(super) const MAX_GUESTS: i64 = 10;

/// How a submit changes the guests the viewer brings.
#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub(super) struct Guests {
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
pub(super) async fn adjust_guests(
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
pub(super) struct Requests {
    changes: Vec<(i64, Choice)>,
    current: HashMap<i64, String>,
}

/// Django's checks in `_take` before anything is written: passes, no-op submits, seats short.
#[derive(db::FromRow)]
pub(super) struct SeatingRow {
    pub(super) participants_limit: i64,
    pub(super) start_time: Option<Stamp>,
}

/// What the seat decision reads beside the seats taken: the session's limit and the windows
/// open to it now.
pub(super) struct Seating {
    pub(super) limit: i64,
    pub(super) windows: Vec<Window>,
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

pub(super) async fn checked_requests(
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

/// Who stands in the way of one person's enroll or waitlist choice.
pub(super) struct Standings {
    pub(super) hosts: Vec<i64>,
    pub(super) shadowbanned: Vec<i64>,
    pub(super) conflicted: HashSet<i64>,
    pub(super) needs_accept: HashSet<i64>,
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

    pub(super) fn of(&self, user_id: i64, current: &HashMap<i64, String>) -> Vec<rules::Standing> {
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
pub(super) async fn take(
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
pub(super) async fn announce_member_enrolled(
    user_id: i64,
    session: &SessionRow,
    (leader, status): (&str, &str),
    origin: &str,
) -> laravel::Result<()> {
    let waitlisted = status == "waiting";
    let language = bell::language(user_id).await?;
    let (title, body) = party_enrolled_copy(language, leader, &session.title, waitlisted);
    let url = format!("{origin}/event/{}/?session={}", session.event_slug, session.id);
    let payload = serde_json::json!({ "session_id": session.id }).to_string();
    bell::deliver(
        user_id,
        Bell {
            kind: "party_enrolled",
            title: &title,
            body: &body,
            url: &url,
            payload: &payload,
        },
        &stored(laravel::now().timestamp()),
    )
    .await?;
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
pub(super) async fn hold_seat(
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
    let (title, body) = seat_held_copy(bell::language(user_id).await?, leader, &session.title, expires);
    let url = format!("{origin}/offer/{token}/claim/");
    let payload = serde_json::json!({
        "session_id": session_id,
        "claim_token": token,
        "offer_expires_at": expires.to_string(),
    })
    .to_string();
    bell::deliver(
        user_id,
        Bell {
            kind: "party_seat_held",
            title: &title,
            body: &body,
            url: &url,
            payload: &payload,
        },
        &stored(laravel::now().timestamp()),
    )
    .await?;
    jobs::enqueue_at(&jobs::Job::ExpireOffer { participation_id }, expires, now).await?;
    crate::note!(session_id, user_id, participation_id, "seat held for a party member");
    Ok(())
}

#[derive(db::FromRow)]
pub(super) struct ClaimWindow {
    pub(super) offer_claim_window: Option<String>,
}

/// Django's `_DEFAULT_OFFER_WINDOW`, for a session without a category.
pub(super) const DEFAULT_OFFER_WINDOW: SignedDuration = SignedDuration::from_hours(24);

pub(super) const fn skip_label(skip: Skip) -> &'static str {
    match skip {
        Skip::SessionHost => "session host",
        Skip::NotAvailable => "not available",
        Skip::TimeConflict => "time conflict",
        Skip::ManagesOwn => "manages their own enrollment",
    }
}
