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

mod card;
mod footer;
mod page;
mod requests;
pub(crate) mod seating;

use std::collections::HashMap;

use laravel::db;
use laravel::http::{Json, Redirect};
use laravel::inertia::{self, props};
use laravel::prelude::*;

use crate::enrollment::Choice;
use crate::http::context::Context;
use crate::http::handlers::enroll::card::card;
use crate::http::handlers::enroll::footer::sync;
use crate::http::handlers::enroll::page::{read_page, rows};
use crate::http::handlers::enroll::requests::{Refusal, allowance_refusal, requests, unoffered};
use crate::http::handlers::enroll::seating::{MAX_GUESTS, take};
use crate::http::handlers::event::{Mask, SIMULACRA_FILL, shadowban_warnings};
use crate::http::shell::{set_title, shell};
use crate::promotion::fill_freed_seats;
use crate::seats::{SessionRow, household_holds_place, read_session, seat_limit, statuses};

pub(crate) use footer::{Footer, footer};

/// Django's `_read_session` for someone enrolling: the session, unless the public programme
/// hides it from a viewer whose household holds no place there.
pub(crate) async fn read_open_session(
    context: &Context,
    slug: &str,
    session_id: i64,
) -> laravel::Result<Option<SessionRow>> {
    let Some(session) = read_session(context, slug, session_id).await? else {
        return Ok(None);
    };
    if !session.hidden() {
        return Ok(Some(session));
    }
    let holds = match context.viewer.as_ref() {
        Some(viewer) => household_holds_place(session.id, viewer.id).await?,
        None => false,
    };
    Ok(holds.then_some(session))
}

/// Django's `NO_ENROLLMENT_CONFIG` for a session off the agenda: only someone who already holds
/// a row in it has anything to do on its enroll page.
async fn off_agenda_for(session: &SessionRow, viewer_id: i64) -> laravel::Result<bool> {
    if session.start_time.is_some() {
        return Ok(false);
    }
    Ok(statuses(session.id, &[viewer_id]).await?.is_empty())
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
        return Ok(context.sign_in_first());
    }
    let Some(session) = read_open_session(&context, &slug, session_id).await? else {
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
    let household: Vec<i64> = page.household.iter().map(|person| person.id).collect();
    let rows = rows(&page, &crate::avatar::pictures(&household).await?, context.locale);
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

pub(crate) async fn submit(
    Params((slug, session_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let footer = request.header("x-enroll-footer").is_some();
    let Some(viewer_id) = context.viewer.as_ref().map(|viewer| viewer.id) else {
        return Ok(context.sign_in_first());
    };
    let Some(session) = read_open_session(&context, &slug, session_id).await? else {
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
