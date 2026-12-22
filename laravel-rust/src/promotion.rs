//! Django's `WaitlistPromotionService.fill_freed_seats`: who on the waiting list gets a freed
//! seat, and whether it is seated or held under an offer.

use std::collections::{HashMap, HashSet};

use laravel::db;
use laravel::time::SignedDuration;

use crate::http::context::{Locale, stored};
use crate::http::handlers::offers;
use crate::jobs::{self, Mail};
use crate::seats::{
    Id, LOCK_ATTEMPTS, SessionRow, count, eligible_windows, host_ids, lock_people, lock_session, overlapping,
    seat_limit, seats_taken, shadowbanned,
};
use crate::stamp::Stamp;
use crate::{enrollment as rules, write};

/// Django's `UNLIMITED_SLOTS`: an owner no pass configuration covers.
const UNLIMITED_SLOTS: i64 = 1_000_000_000;

#[derive(db::FromRow)]
struct WaiterRow {
    pub(crate) id: i64,
    pub(crate) user_id: i64,
    party_id: Option<i64>,
    user_type: String,
    manager_id: Option<i64>,
}

#[derive(db::FromRow)]
struct OwnerRow {
    pub(crate) id: i64,
    pub(crate) email: String,
    email_verified: bool,
    language: String,
}

#[derive(db::FromRow)]
struct PromotionRow {
    pub(crate) start_time: Option<Stamp>,
    promotion_mode: Option<String>,
    pub(crate) offer_claim_window: Option<String>,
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
