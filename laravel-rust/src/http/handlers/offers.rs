//! Offer-and-claim (Django's `WaitlistPromotionService` in `OFFER_CLAIM` mode and
//! `event/offers.py`): a freed seat is held for the next waiting party, who claims it from
//! the token link before a deadline; the deadline is a job (`crate::jobs`) that drops the
//! offer and rolls the seat on. The token is the credential, so the claim page needs no
//! sign-in.

use crate::write;
use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::time::Timestamp;
use serde::Serialize;
use ts_rs::TS;

use crate::enrollment as rules;
use crate::http::context::{Context, Locale, parse_stored, stored};
use crate::http::handlers::crowd_dashboard::{self, Claim};
use crate::http::handlers::enroll::{self, SessionRow};
use crate::http::shell::{set_title, shell};
use crate::jobs::{self, Job};
use crate::stamp::Stamp;

/// Django's `mint_claim_token` length: `token_urlsafe(48)` is 64 characters.
pub(crate) const TOKEN_LENGTH: usize = 64;
const NOTIFICATION_TITLE_MAX_LENGTH: usize = 255;

fn locale_of(language: &str) -> Locale {
    if language == "en" { Locale::En } else { Locale::Pl }
}

/// Django's `date_format(localtime(...), "DATETIME_FORMAT")` in the reader's language.
pub(crate) fn deadline_label(locale: Locale, at: Timestamp) -> String {
    let zone = laravel::time::tz::TimeZone::get("Europe/Warsaw").unwrap_or(laravel::time::tz::TimeZone::UTC);
    let format = match locale {
        Locale::En => "N j, Y, P",
        Locale::Pl => "j E Y H:i",
    };
    crate::dates::render(locale, &at.to_zoned_datetime(zone), format)
}

#[derive(db::FromRow)]
struct Reader {
    language: String,
}

pub(crate) async fn language(user_id: i64) -> laravel::Result<Locale> {
    let reader: Option<Reader> = db::query!("SELECT language FROM \"user\" WHERE id = {user_id}")
        .select_one_as()
        .await?;
    Ok(reader.map_or(Locale::Pl, |reader| locale_of(&reader.language)))
}

/// One bell and, to a proven address, one mail (Django's `_deliver`), in the caller's
/// transaction.
pub(crate) async fn deliver(
    recipient_id: i64,
    kind: &str,
    copy: (&str, &str),
    url: &str,
    payload: &str,
) -> laravel::Result<()> {
    let (title, body) = copy;
    let title: String = title.chars().take(NOTIFICATION_TITLE_MAX_LENGTH).collect();
    let now = stored(laravel::now().timestamp());
    let payload = crate::dialect::JsonText(&payload);
    db::query!(
        "INSERT INTO notification (kind, title, body, url, payload, creation_time, read_at, recipient_id)
         VALUES ({kind}, {title}, {body}, {url}, {payload}, {now}, NULL, {recipient_id})"
    )
    .insert()
    .await?;
    jobs::mail_account(recipient_id, &title, body, url).await
}

/// Django's `_offer` for one party: its rows are held under one claim token until `expires`,
/// each owner hears (`notify_offered`), and the deadline is queued as a job.
pub(crate) async fn offer_party(
    tx: &mut db::AnyTransaction<'_>,
    session: &SessionRow,
    party: &[&rules::Waiter],
    domain: &str,
    expires: Timestamp,
) -> laravel::Result<usize> {
    let ids: Vec<i64> = party.iter().map(|waiter| waiter.participation_id).collect();
    let Some(&first) = ids.first() else {
        return Ok(0);
    };
    let token = laravel::str::random(TOKEN_LENGTH);
    let (now, until) = (stored(laravel::now().timestamp()), stored(expires));
    let rows = &ids;
    db::query!(
        tx,
        "UPDATE session_participant SET status = 'offered', offered_at = {now}, offer_expires_at = {until},
                claim_token = {token}, modification_time = {now}
          WHERE id IN ({...rows})"
    )
    .update()
    .await?;
    let url = format!("{}/offer/{token}/claim/", crate::deployment::link_origin(domain));
    let payload = serde_json::json!({
        "session_id": session.id,
        "claim_token": token,
        "offer_expires_at": expires.to_string(),
    })
    .to_string();
    let mut told: Vec<i64> = Vec::new();
    for waiter in party {
        let recipient = waiter.recipient_user_id;
        if told.contains(&recipient) {
            continue;
        }
        told.push(recipient);
        let locale = language(recipient).await?;
        let deadline = deadline_label(locale, expires);
        let title = locale
            .t("A spot opened in %(session)s — claim it by %(deadline)s")
            .replace("%(session)s", &session.title)
            .replace("%(deadline)s", &deadline);
        let body = locale
            .t("A spot opened up — claim it before %(deadline)s using the link below, or it will go to the next person on the waiting list.")
            .replace("%(deadline)s", &deadline);
        deliver(recipient, "waitlist_offer", (&title, &body), &url, &payload).await?;
    }
    jobs::enqueue_at(
        &Job::ExpireOffer {
            participation_id: first,
        },
        expires,
        laravel::now().timestamp(),
    )
    .await?;
    crate::note!(
        session_id = session.id,
        participation_id = first,
        until = %until,
        "waiting party offered a seat"
    );
    Ok(ids.len())
}

#[derive(db::FromRow)]
struct OfferedRow {
    id: i64,
    session_id: i64,
    offer_expires_at: Option<Stamp>,
    user_id: i64,
    user_type: String,
    manager_id: Option<i64>,
}

/// The rows an offer token holds, with who hears about them.
async fn offered_party(token: &str) -> laravel::Result<Vec<OfferedRow>> {
    db::query!(
        "SELECT p.id AS id, p.session_id AS session_id,
                p.offer_expires_at AS offer_expires_at, p.user_id AS user_id, u.user_type AS user_type,
                u.manager_id AS manager_id
           FROM session_participant p JOIN \"user\" u ON u.id = p.user_id
          WHERE p.claim_token = {token} AND p.status = 'offered' AND p.claim_token <> ''
          ORDER BY p.id"
    )
    .select_as()
    .await
}

/// Drops the offer's rows that are still offered and answers how many went: none when a claim
/// landed since they were read, and then nobody is told and no seat rolls on.
async fn drop_rows(rows: &[OfferedRow]) -> laravel::Result<u64> {
    let ids = crate::dialect::id_list(rows.iter().map(|row| &row.id));
    db::query!("DELETE FROM session_participant WHERE id IN ({...ids}) AND status = 'offered'")
        .delete()
        .await
}

/// Rolls a session's freed seats on, as Django re-enters `fill_freed_seats`.
async fn roll_on(session_id: i64) -> laravel::Result<()> {
    if let Some((session, domain)) = enroll::read_session_anywhere(session_id).await? {
        enroll::fill_freed_seats(&session, &domain).await?;
    }
    Ok(())
}

/// Django's `expire_offer`, the deadline job: a lapsed offer is dropped whole, its owners
/// hear (`notify_offer_expired`), and the seat rolls on. Claimed, declined or not yet due,
/// nothing happens, so a second run is harmless.
pub(crate) async fn expire_offer(participation_id: i64, now: Timestamp) -> laravel::Result<usize> {
    let token =
        db::query!("SELECT claim_token FROM session_participant WHERE id = {participation_id} AND status = 'offered'")
            .scalar::<String>()
            .await?;
    let Some(token) = token.filter(|token| !token.is_empty()) else {
        return Ok(0);
    };
    let rows = offered_party(&token).await?;
    let Some(first) = rows.first() else {
        return Ok(0);
    };
    let lapsed = first
        .offer_expires_at
        .as_deref()
        .and_then(parse_stored)
        .is_some_and(|expires| now > expires);
    if !lapsed {
        return Ok(0);
    }
    let session_id = first.session_id;
    if drop_rows(&rows).await? == 0 {
        return Ok(0);
    }
    let (title, slug, domain) = match enroll::read_session_anywhere(session_id).await? {
        Some((session, domain)) => (session.title, session.event_slug, domain),
        None => return Ok(rows.len()),
    };
    let url = format!(
        "{}/event/{slug}/?session={session_id}",
        crate::deployment::link_origin(&domain)
    );
    let payload = serde_json::json!({ "session_id": session_id }).to_string();
    let mut told: Vec<i64> = Vec::new();
    for row in &rows {
        let recipient = if row.user_type == "connected" {
            row.manager_id.unwrap_or(row.user_id)
        } else {
            row.user_id
        };
        if told.contains(&recipient) {
            continue;
        }
        told.push(recipient);
        let locale = language(recipient).await?;
        let heading = locale
            .t("Your offer for %(session)s expired")
            .replace("%(session)s", &title);
        let body = locale.t(
            "The seat was not claimed in time and has been released. You can sign up again if you are still interested.",
        );
        deliver(recipient, "offer_expired", (&heading, &body), &url, &payload).await?;
    }
    crate::note!(session_id, participation_id, dropped = rows.len(), "offer expired");
    roll_on(session_id).await?;
    Ok(rows.len())
}

/// Django's `expire_lapsed_offers`, the sweep under the deadline jobs: every offer past its
/// deadline, once per party.
pub(crate) async fn expire_lapsed(now: Timestamp) -> laravel::Result<u64> {
    #[derive(db::FromRow)]
    struct First {
        id: i64,
    }
    let at = stored(now);
    let lapsed: Vec<First> = db::query!(
        "SELECT MIN(id) AS id FROM session_participant
          WHERE status = 'offered' AND claim_token <> '' AND offer_expires_at < {at}
          GROUP BY claim_token ORDER BY 1"
    )
    .select_as()
    .await?;
    let mut handled: u64 = 0;
    for row in lapsed {
        if expire_offer(row.id, now).await? > 0 {
            handled = handled.saturating_add(1);
        }
    }
    Ok(handled)
}

/// What the claim page shows.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct OfferClaimPage {
    session_title: String,
    deadline: String,
}

fn gone(context: &Context) -> laravel::Result<Response> {
    inertia::flash(
        "error",
        context.locale.t("This offer is no longer available or has expired."),
    )?;
    Ok(Redirect::to("/".to_owned()).into_response())
}

/// Django's `SessionOfferClaimView.get`: the offer, or home with an error once it is gone.
pub(crate) async fn show(Params(token): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let rows = offered_party(&token).await?;
    let Some(first) = rows.first() else {
        return gone(&context);
    };
    let Some((session, _)) = enroll::read_session_anywhere(first.session_id).await? else {
        return gone(&context);
    };
    let deadline = first
        .offer_expires_at
        .as_deref()
        .and_then(parse_stored)
        .map_or_else(String::new, |at| deadline_label(context.locale, at));
    let title = format!("{} • {}", context.locale.t("Claim your spot"), session.title);
    set_title(&context, &title, false);
    let shell = shell(&context).await?;
    let page = OfferClaimPage {
        session_title: session.title,
        deadline,
    };
    Ok(inertia::render("OfferClaim", props! { shell, page }).into_response())
}

/// Django's `SessionOfferClaimView.post`: the whole party is claimed from the token.
pub(crate) async fn claim(Params(token): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let now = context.now_stored();
    let session_id = offered_party(&token).await?.first().map(|row| row.session_id);
    let session = match session_id {
        Some(session_id) => enroll::read_session_anywhere(session_id).await?,
        None => None,
    };
    let claim = match session.as_ref() {
        None => Claim::Gone,
        Some((session, _)) => {
            write::transaction(async |tx| {
                enroll::lock_session(tx, session.id).await?;
                crowd_dashboard::claim_party(tx, session, &token, &now).await
            })
            .await?
        }
    };
    if let (Claim::Host | Claim::Conflict, Some((session, domain))) = (&claim, session.as_ref()) {
        enroll::fill_freed_seats(session, domain).await?;
    }
    let (level, message, outcome) = claim.report();
    crate::note!(session_id, outcome, "offer claimed by token");
    inertia::flash(level, context.locale.t(message))?;
    let target = match (&claim, session.as_ref()) {
        (Claim::Claimed | Claim::Host | Claim::Conflict, Some((session, _))) => {
            format!("/event/{}/", session.event_slug)
        }
        _ => "/".to_owned(),
    };
    Ok(Redirect::to(target).into_response())
}

/// Django's `SessionOfferDeclineView`: the whole offer is dropped and the seat rolls on.
pub(crate) async fn decline(Params(token): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let rows = offered_party(&token).await?;
    let Some(session_id) = rows.first().map(|row| row.session_id) else {
        return gone(&context);
    };
    if drop_rows(&rows).await? == 0 {
        return gone(&context);
    }
    crate::note!(session_id, dropped = rows.len(), "offer declined");
    roll_on(session_id).await?;
    let slug = enroll::read_session_anywhere(session_id)
        .await?
        .map(|(session, _)| session.event_slug);
    let Some(slug) = slug else {
        return gone(&context);
    };
    inertia::flash("success", context.locale.t("Offer declined — the seat was released."))?;
    Ok(Redirect::to(format!("/event/{slug}/")).into_response())
}
