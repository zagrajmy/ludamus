//! Django's `SessionEnrollmentAnonymousPageView` and `AnonymousEnrollmentService`: a visitor
//! holding an anonymous code enrolls in one session (or waits for it), and later gives the
//! seat back from any browser that holds the same code.

use std::collections::HashMap;

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::enrollment::Policy;
use crate::http::context::Context;
use crate::http::shell::{set_title, shell};
use crate::promotion::fill_freed_seats;
use crate::seats::{
    SessionRow, code_holds_place, eligible_windows, lock_people, lock_session, overlapping, read_session, seats_taken,
    statuses, write_status,
};
use crate::write;

const CODE_PREFIX: &str = "code_";
const LOCK_ATTEMPTS: u32 = 3;

/// Why a request does not reach the page or its action, as Django's error codes name them.
enum Refusal {
    NotActive,
    WrongSite,
    SessionNotFound,
    NotForThisSession(Option<String>),
    Expired,
    UserNotFound,
    NoEnrollmentConfig(Option<String>),
    Closed(String),
    NameRequired,
}

impl Refusal {
    const fn message(&self) -> &'static str {
        match self {
            Self::NotActive => "Anonymous enrollment is not active.",
            Self::WrongSite => "Anonymous enrollment session is not valid for this site.",
            Self::SessionNotFound => "Session not found.",
            Self::NotForThisSession(_) => "Anonymous enrollment is not available for this session.",
            Self::Expired => "Anonymous session expired.",
            Self::UserNotFound => "Anonymous user not found.",
            Self::NoEnrollmentConfig(_) => "No enrollment configuration is available for this session.",
            Self::Closed(_) => "Anonymous enrollment for this session is closed.",
            Self::NameRequired => "Name is required.",
        }
    }

    fn respond(&self, context: &Context, page_url: &str) -> laravel::Result<Response> {
        inertia::flash("error", context.locale.t(self.message()))?;
        let to = match self {
            Self::NameRequired => page_url.to_owned(),
            Self::NotForThisSession(Some(slug)) | Self::NoEnrollmentConfig(Some(slug)) | Self::Closed(slug) => {
                format!("/event/{slug}/")
            }
            Self::NotActive
            | Self::WrongSite
            | Self::SessionNotFound
            | Self::NotForThisSession(None)
            | Self::Expired
            | Self::UserNotFound
            | Self::NoEnrollmentConfig(None) => "/".to_owned(),
        };
        Ok(Redirect::to(to).into_response())
    }
}

#[derive(db::FromRow)]
struct CodeUser {
    id: i64,
    name: String,
}

#[derive(db::FromRow)]
struct Details {
    facilitator_name: String,
    description: String,
    min_age: i64,
    space_name: Option<String>,
    use_participants_label: bool,
}

/// The session the code may enroll in, the code's person, and whether a seat may be taken now.
struct Target {
    session: SessionRow,
    user: CodeUser,
    allows: bool,
    limit: i64,
}

async fn event_slug(id: Option<i64>) -> laravel::Result<Option<String>> {
    let Some(id) = id else {
        return Ok(None);
    };
    db::query!("SELECT slug FROM event WHERE id = {id}")
        .scalar::<String>()
        .await
}

/// Django's `_state_error_redirect`, `_session_context` and `_user_for`.
async fn target(
    context: &Context,
    request: &Request,
    slug: &str,
    session_id: i64,
) -> laravel::Result<Result<Target, Refusal>> {
    let state = request.session()?;
    if !state.get::<bool>("anonymous_enrollment_active").unwrap_or(false) {
        return Ok(Err(Refusal::NotActive));
    }
    if state.get::<i64>("anonymous_site_id") != Some(context.sphere.id) {
        return Ok(Err(Refusal::WrongSite));
    }
    let anonymous_event: Option<i64> = state.get("anonymous_event_id");
    let code: Option<String> = state.get("anonymous_user_code");
    let Some(session) = read_session(context, slug, session_id).await? else {
        return Ok(Err(Refusal::SessionNotFound));
    };
    // SAFETY: before every other refusal: session ids can be counted through, so a hidden
    // session answers a stranger as a missing one does.
    let holds = match code.as_deref() {
        Some(code) if session.hidden() => code_holds_place(session.id, code).await?,
        _ => false,
    };
    if session.hidden() && !holds {
        return Ok(Err(Refusal::SessionNotFound));
    }
    if anonymous_event != Some(session.event_id) {
        return Ok(Err(Refusal::NotForThisSession(event_slug(anonymous_event).await?)));
    }
    let Some(code) = code.filter(|code| !code.is_empty()) else {
        return Ok(Err(Refusal::Expired));
    };
    let user_slug = format!("{CODE_PREFIX}{code}");
    let user: Option<CodeUser> =
        db::query!("SELECT id, name FROM \"user\" WHERE slug = {user_slug} AND user_type = 'anonymous' LIMIT 1")
            .select_one_as()
            .await?;
    let Some(user) = user else {
        return Ok(Err(Refusal::UserNotFound));
    };
    let scheduled = session.start_time.is_some();
    if !scheduled && statuses(session.id, &[user.id]).await?.is_empty() {
        return Ok(Err(Refusal::NoEnrollmentConfig(event_slug(anonymous_event).await?)));
    }
    let windows = eligible_windows(&session, &context.now_stored()).await?;
    let policy = Policy::for_anonymous(&windows);
    let limit = policy.effective_participants_limit(session.participants_limit);
    Ok(Ok(Target {
        allows: scheduled && !session.hidden() && policy.can_enroll(),
        limit,
        session,
        user,
    }))
}

fn page_url(slug: &str, session_id: i64) -> String {
    format!("/event/{slug}/session/{session_id}/enrollment/anonymous")
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct AnonymousSession {
    pub(crate) title: String,
    pub(crate) facilitator_name: String,
    pub(crate) enrolled: i64,
    pub(crate) limit: i64,
    pub(crate) waiting: i64,
    pub(crate) day: String,
    pub(crate) hours: String,
    pub(crate) space_name: Option<String>,
    pub(crate) min_age: i64,
    pub(crate) description: String,
    pub(crate) use_participants_label: bool,
}

#[derive(Debug, Clone, Copy, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) enum HeldSeat {
    Confirmed,
    Waiting,
    Offered,
}

impl HeldSeat {
    fn parse(status: &str) -> Option<Self> {
        match status {
            "confirmed" => Some(Self::Confirmed),
            "waiting" => Some(Self::Waiting),
            "offered" => Some(Self::Offered),
            _ => None,
        }
    }
}

async fn session_view(context: &Context, target: &Target) -> laravel::Result<AnonymousSession> {
    let session_id = target.session.id;
    let details: Option<Details> = db::query!(
        "SELECT s.facilitator_name AS facilitator_name, s.description AS description, s.min_age AS min_age,
                sp.name AS space_name, e.use_participants_label AS use_participants_label
           FROM session s JOIN event e ON e.id = s.event_id
           LEFT JOIN agenda_item a ON a.session_id = s.id
           LEFT JOIN space sp ON sp.id = a.space_id
          WHERE s.id = {session_id}"
    )
    .select_one_as()
    .await?;
    let details = details.or_abort(404)?;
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
    let start = target.session.start_time.as_deref().and_then(|at| context.local(at));
    let end = target.session.end_time.as_deref().and_then(|at| context.local(at));
    let render = |at: Option<&laravel::time::ZonedDateTime>, format: &str| {
        at.map_or_default(|at| crate::dates::render(context.locale, at, format))
    };
    Ok(AnonymousSession {
        title: target.session.title.clone(),
        facilitator_name: details.facilitator_name,
        enrolled,
        limit: target.limit,
        waiting,
        day: render(start.as_ref(), "l, F j, Y"),
        hours: format!("{} - {}", render(start.as_ref(), "G:i"), render(end.as_ref(), "G:i")),
        space_name: details.space_name.filter(|name| !name.is_empty()),
        min_age: details.min_age,
        description: details.description,
        use_participants_label: details.use_participants_label,
    })
}

pub(crate) async fn show(
    Params((slug, session_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if context.viewer.is_some() {
        return Ok(Redirect::to(format!("/event/{slug}/session/{session_id}/enrollment/")).into_response());
    }
    let here = page_url(&slug, session_id);
    let target = match target(&context, &request, &slug, session_id).await? {
        Ok(target) => target,
        Err(refusal) => return refusal.respond(&context, &here),
    };
    let held = statuses(target.session.id, &[target.user.id])
        .await?
        .remove(&target.user.id)
        .and_then(|status| HeldSeat::parse(&status));
    if held.is_none() && !target.allows {
        return Refusal::Closed(target.session.event_slug.clone()).respond(&context, &here);
    }
    let session = session_view(&context, &target).await?;
    let code: String = request.session()?.get("anonymous_user_code").unwrap_or_default();
    set_title(
        &context,
        &format!("{} • {}", context.locale.t("Anonymous Enrollment"), session.title),
        true,
    );
    let shell = shell(&context).await?;
    Ok(inertia::render(
        "AnonymousEnroll",
        props! {
            shell,
            session,
            eventSlug => target.session.event_slug,
            code,
            userName => target.user.name.clone(),
            needsName => target.user.name.is_empty(),
            held,
        },
    )
    .into_response())
}

/// Django's `_update_name`: under the seat lock, the name the visitor typed becomes the code's.
async fn rename(tx: &mut db::AnyTransaction<'_>, user_id: i64, name: &str) -> laravel::Result<()> {
    if !name.is_empty() {
        db::query!(tx, "UPDATE \"user\" SET name = {name} WHERE id = {user_id}")
            .update()
            .await?;
    }
    Ok(())
}

enum Enrolled {
    Seated,
    Waiting,
    Conflict,
    Closed,
}

/// Django's `AnonymousEnrollmentService.enroll` inside its transaction: a seat while one is
/// free, else a place in the queue; a replayed submit keeps the row already there.
async fn enroll(context: &Context, target: &Target, name: &str) -> laravel::Result<Enrolled> {
    let now = context.now_stored();
    let session = &target.session;
    let user_id = target.user.id;
    let session_id = session.id;
    write::transaction_with_attempts(LOCK_ATTEMPTS, async |tx| {
        lock_session(tx, session_id).await?;
        // SAFETY: the code's seats in other sessions are read only once this person is locked,
        // or two submits of one code into overlapping sessions would both find none.
        lock_people(tx, &[user_id]).await?;
        let windows = eligible_windows(session, &now).await?;
        let conflicted = overlapping(session, &[user_id], false).await?;
        rename(tx, user_id, name).await?;
        if conflicted.contains(&user_id) {
            return Ok(Enrolled::Conflict);
        }
        let policy = Policy::for_anonymous(&windows);
        if !policy.can_enroll() {
            return Ok(Enrolled::Closed);
        }
        let taken = seats_taken(tx, session.id).await?;
        if policy.available_slots(session.participants_limit, taken) > 0 {
            write_status(tx, (session.id, user_id), "confirmed", None).await?;
            return Ok(Enrolled::Seated);
        }
        let holds = db::query!(
            tx,
            "SELECT COUNT(*) FROM session_participant WHERE session_id = {session_id} AND user_id = {user_id}"
        )
        .scalar::<i64>()
        .await?
        .unwrap_or(0);
        if holds == 0 {
            write_status(tx, (session.id, user_id), "waiting", None).await?;
        }
        Ok(Enrolled::Waiting)
    })
    .await
}

/// Django's `AnonymousEnrollmentService.cancel`: the row goes, and a freed seat goes to the
/// next in the queue once this transaction commits.
async fn cancel(context: &Context, target: &Target, name: &str) -> laravel::Result<Response> {
    let session = &target.session;
    let user_id = target.user.id;
    let session_id = session.id;
    let released: Option<String> = write::transaction_with_attempts(LOCK_ATTEMPTS, async |tx| {
        lock_session(tx, session_id).await?;
        rename(tx, user_id, name).await?;
        let status = db::query!(
            tx,
            "SELECT status FROM session_participant WHERE session_id = {session_id} AND user_id = {user_id}"
        )
        .scalar::<String>()
        .await?;
        db::query!(
            tx,
            "DELETE FROM session_participant WHERE session_id = {session_id} AND user_id = {user_id}"
        )
        .update()
        .await?;
        Ok(status)
    })
    .await?;
    if matches!(released.as_deref(), Some("confirmed" | "offered")) {
        fill_freed_seats(session, &context.sphere.domain).await?;
    }
    if released.is_some() {
        crate::note!(session_id = session.id, "anonymous enrollment cancelled");
        inertia::flash(
            "success",
            context
                .locale
                .t("Successfully cancelled enrollment in session: %(title)s")
                .replace("%(title)s", &session.title),
        )?;
    } else {
        inertia::flash("error", context.locale.t("No enrollment found to cancel."))?;
    }
    Ok(Redirect::to(format!("/event/{}/", session.event_slug)).into_response())
}

pub(crate) async fn submit(
    Params((slug, session_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if context.viewer.is_some() {
        return Ok(Redirect::to(format!("/event/{slug}/session/{session_id}/enrollment/")).into_response());
    }
    let here = page_url(&slug, session_id);
    // NOTE: the framework trims fields and turns blank ones into nulls before the handler sees them.
    let form: HashMap<String, Option<String>> = request.parse()?;
    let name = form.get("name").and_then(Option::as_deref).map_or("", str::trim);
    let cancelling = form.get("action").and_then(Option::as_deref) == Some("cancel");
    let target = match target(&context, &request, &slug, session_id).await? {
        Ok(target) => target,
        Err(refusal) => return refusal.respond(&context, &here),
    };
    if !cancelling {
        if target.session.start_time.is_none() {
            return Refusal::NoEnrollmentConfig(Some(target.session.event_slug.clone())).respond(&context, &here);
        }
        if !target.allows {
            return Refusal::Closed(target.session.event_slug.clone()).respond(&context, &here);
        }
    }
    if name.is_empty() && target.user.name.is_empty() {
        return Refusal::NameRequired.respond(&context, &here);
    }
    if cancelling {
        return cancel(&context, &target, name).await;
    }
    let title = target.session.title.clone();
    let (kind, message) = match enroll(&context, &target, name).await? {
        Enrolled::Conflict => {
            inertia::flash(
                "error",
                context.locale.t(
                    "Cannot enroll: You are already enrolled in another session that conflicts with this time slot.",
                ),
            )?;
            return Ok(Redirect::to(here).into_response());
        }
        Enrolled::Closed => {
            return Refusal::Closed(target.session.event_slug.clone()).respond(&context, &here);
        }
        Enrolled::Waiting => (
            "waitlisted",
            context
                .locale
                .t("Session is full. You have been added to the waiting list for: %(title)s"),
        ),
        Enrolled::Seated => (
            "enrolled",
            context.locale.t("Successfully enrolled in session: %(title)s"),
        ),
    };
    crate::note!(session_id, outcome = kind, "anonymous enrollment");
    inertia::flash("success", message.replace("%(title)s", &title))?;
    Ok(Redirect::to(format!("/event/{}/", target.session.event_slug)).into_response())
}
