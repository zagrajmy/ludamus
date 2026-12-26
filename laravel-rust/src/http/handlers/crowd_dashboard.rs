//! Django's `DashboardPageView` and its actions: the signed-in home on the root sphere, read
//! across every sphere (`links/db/django/repositories/dashboard.py`), the sphere subscribe
//! toggle and the claim of a seat held for the member.

use laravel::db;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use laravel::routing::Params;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Context;
use crate::http::handlers::crowd::signed_in;
use crate::http::shell::{set_title, shell};
use crate::stamp::Stamp;
use crate::{dates, promotion, seats, write};

/// Django's `DASHBOARD_*` limits: how much of each section is a glance.
const AGENDA_GLANCE: usize = 5;
const SPHERE_FEED: i64 = 12;
const OPEN_ENCOUNTERS: i64 = 8;
const SPHERES_TO_DISCOVER: i64 = 6;
const PAST_EVENTS: i64 = 12;
const DASHBOARD_URL: &str = "/dashboard/";
const OPTIONAL_FEATURES_BAND: &str = "16_plus";

/// Django's `DashboardRole`: why a row is on the dashboard.
#[derive(Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, rename = "DashboardRole")]
pub(crate) enum Role {
    SignedUp,
    Waitlisted,
    Offered,
    Organizing,
    Running,
    Open,
    Bookmarked,
    Attended,
}

impl Role {
    fn parse(raw: &str) -> Self {
        match raw {
            "waiting" => Self::Waitlisted,
            "offered" => Self::Offered,
            "organizing" => Self::Organizing,
            "running" => Self::Running,
            "open" => Self::Open,
            "bookmarked" => Self::Bookmarked,
            "attended" => Self::Attended,
            _ => Self::SignedUp,
        }
    }
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct DashboardCard {
    title: String,
    url: String,
    when: String,
    origin_name: String,
    place: String,
    role: Role,
    cover_url: Option<String>,
    // 0 when the thing takes anyone, like a talk with no seat limit.
    capacity: i64,
    spots_remaining: Option<i64>,
    // Offered rows only: when the held seat is released, and the action that claims it.
    deadline: Option<String>,
    claim_url: Option<String>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct DashboardSphere {
    id: i64,
    name: String,
    url: String,
    logo_url: Option<String>,
    upcoming_count: i64,
    is_subscribed: bool,
    emails: bool,
}

/// One dated row of any kind, as the queries below select it.
#[derive(db::FromRow)]
struct CardRow {
    role: String,
    // The session a held seat is on; the claim names it.
    session_id: i64,
    title: String,
    url: String,
    start_time: Stamp,
    origin_name: String,
    place: String,
    cover: String,
    attending: i64,
    capacity: i64,
    offer_expires_at: Option<Stamp>,
}

#[derive(db::FromRow)]
struct SphereRow {
    id: i64,
    name: String,
    domain: String,
    logo: String,
    upcoming: i64,
    is_subscribed: bool,
    emails: bool,
}

/// Django's `card_date_format`, and `j E Y` where the row is history.
const CARD_FORMAT: &str = "j E, H:i";
const PAST_FORMAT: &str = "j E Y";

fn shown(context: &Context, stored: &str, format: &str) -> String {
    context
        .local(stored)
        .map_or_else(String::new, |at| dates::render(context.locale, &at, format))
}

impl CardRow {
    fn card(self, context: &Context, format: &str) -> DashboardCard {
        let role = Role::parse(&self.role);
        let offered = role == Role::Offered;
        DashboardCard {
            when: shown(context, &self.start_time, format),
            deadline: self
                .offer_expires_at
                .as_deref()
                .filter(|_| offered)
                .map(|at| shown(context, at, CARD_FORMAT)),
            claim_url: offered.then(|| format!("/dashboard/sessions/{}/do/claim-offer", self.session_id)),
            title: self.title,
            url: self.url,
            origin_name: self.origin_name,
            place: self.place,
            role,
            cover_url: (!self.cover.is_empty()).then(|| crate::uploads::url(&self.cover)),
            spots_remaining: (self.capacity > 0).then(|| self.capacity.saturating_sub(self.attending).max(0)),
            capacity: self.capacity,
        }
    }
}

/// Django's `list_agenda`: what the member runs, holds a place at or starred, then the encounters
/// they organise or answered, soonest first. A session shows once, in the first role that fits.
async fn agenda(user_id: i64, now: &Stamp) -> laravel::Result<Vec<CardRow>> {
    let mut rows: Vec<CardRow> = db::query!(
        "WITH run AS (
           SELECT id FROM session WHERE presenter_id = {user_id} AND deleted_at IS NULL
           UNION
           SELECT sf.session_id FROM session_facilitators sf JOIN facilitator f ON f.id = sf.facilitator_id
            WHERE f.user_id = {user_id} AND f.deleted_at IS NULL
         ), picked AS (
           SELECT 'running' AS role, 0 AS tier, id AS session_id, NULL AS offer_expires_at FROM run
           UNION ALL
           SELECT p.status, 1, p.session_id, p.offer_expires_at FROM session_participant p
            WHERE p.user_id = {user_id} AND p.status IN ('confirmed', 'waiting', 'offered')
              AND NOT (p.status = 'offered' AND p.offer_expires_at <= {now})
              AND p.session_id NOT IN (SELECT id FROM run)
           UNION ALL
           SELECT 'bookmarked', 2, b.session_id, NULL FROM session_bookmark b
            WHERE b.user_id = {user_id}
              AND b.session_id NOT IN (SELECT session_id FROM session_participant WHERE user_id = {user_id})
              AND b.session_id NOT IN (SELECT id FROM run)
         )
         SELECT picked.role AS role, s.id AS session_id, s.title AS title,
                'http' || CASE WHEN site.domain LIKE '%localhost%' THEN '' ELSE 's' END || '://' || site.domain
                  || '/event/' || e.slug || '/?session=' || s.id AS url,
                a.start_time AS start_time, e.name AS origin_name, COALESCE(sp.name, '') AS place,
                COALESCE(NULLIF(s.cover_image, ''), e.cover_image) AS cover,
                (SELECT COUNT(*) FROM session_participant c
                  WHERE c.session_id = s.id AND c.status IN ('confirmed', 'offered')) AS attending,
                s.participants_limit AS capacity, picked.offer_expires_at AS offer_expires_at
           FROM picked
           JOIN session s ON s.id = picked.session_id
           JOIN agenda_item a ON a.session_id = s.id
           JOIN event e ON e.id = s.event_id
           JOIN sphere ON sphere.id = e.sphere_id
           JOIN django_site site ON site.id = sphere.site_id
           LEFT JOIN space sp ON sp.id = a.space_id
          WHERE s.deleted_at IS NULL AND a.start_time >= {now}
          ORDER BY picked.tier, s.id"
    )
    .select_as()
    .await?;
    rows.extend(held_encounters(user_id, now).await?);
    // NOTE: a stable sort after the tiers, as Django concatenates the lists and sorts once.
    rows.sort_by(|left, right| left.start_time.cmp(&right.start_time));
    Ok(rows)
}

/// The encounters the member organises or answered.
async fn held_encounters(user_id: i64, now: &Stamp) -> laravel::Result<Vec<CardRow>> {
    db::query!(
        "SELECT CASE WHEN en.creator_id = {user_id} THEN 'organizing' ELSE 'confirmed' END AS role,
                0 AS session_id, en.title AS title,
                'http' || CASE WHEN site.domain LIKE '%localhost%' THEN '' ELSE 's' END || '://' || site.domain
                  || '/e/' || en.share_code || '/' AS url,
                en.start_time AS start_time, sphere.name AS origin_name, en.place AS place,
                en.header_image AS cover,
                (SELECT COUNT(*) FROM encounter_rsvp r WHERE r.encounter_id = en.id) AS attending,
                en.max_participants AS capacity, NULL AS offer_expires_at
           FROM encounter en
           JOIN sphere ON sphere.id = en.sphere_id
           JOIN django_site site ON site.id = sphere.site_id
          WHERE en.start_time >= {now}
            AND (en.creator_id = {user_id}
                 OR en.id IN (SELECT encounter_id FROM encounter_rsvp WHERE user_id = {user_id}))
          ORDER BY en.id"
    )
    .select_as()
    .await
}

/// Django's `list_open_encounters`: listed encounters in public spheres, minus the member's own.
async fn open_encounters(user_id: i64, now: &Stamp) -> laravel::Result<Vec<CardRow>> {
    db::query!(
        "SELECT 'open' AS role, 0 AS session_id, en.title AS title,
                'http' || CASE WHEN site.domain LIKE '%localhost%' THEN '' ELSE 's' END || '://' || site.domain
                  || '/e/' || en.share_code || '/' AS url,
                en.start_time AS start_time, sphere.name AS origin_name, en.place AS place,
                en.header_image AS cover,
                (SELECT COUNT(*) FROM encounter_rsvp r WHERE r.encounter_id = en.id) AS attending,
                en.max_participants AS capacity, NULL AS offer_expires_at
           FROM encounter en
           JOIN sphere ON sphere.id = en.sphere_id
           JOIN django_site site ON site.id = sphere.site_id
          WHERE en.is_public AND en.start_time >= {now} AND sphere.visibility = 'public'
            AND sphere.encounters_policy IN ('managers', 'everyone')
            AND en.creator_id <> {user_id}
            AND en.id NOT IN (SELECT encounter_id FROM encounter_rsvp WHERE user_id = {user_id})
          ORDER BY en.start_time, en.id
          LIMIT {OPEN_ENCOUNTERS}"
    )
    .select_as()
    .await
}

/// Django's `list_sphere_feed`: listed events ahead in the spheres the member has ties to: ones
/// they manage, and (unless private) ones they follow or hold something in.
async fn sphere_feed(user_id: i64, now: &Stamp) -> laravel::Result<Vec<CardRow>> {
    db::query!(
        "SELECT 'open' AS role, 0 AS session_id, e.name AS title,
                'http' || CASE WHEN site.domain LIKE '%localhost%' THEN '' ELSE 's' END || '://' || site.domain
                  || '/event/' || e.slug || '/' AS url,
                e.start_time AS start_time, sphere.name AS origin_name, e.address AS place,
                e.cover_image AS cover, 0 AS attending, 0 AS capacity, NULL AS offer_expires_at
           FROM event e
           JOIN sphere ON sphere.id = e.sphere_id
           JOIN django_site site ON site.id = sphere.site_id
          WHERE e.deleted_at IS NULL AND e.publication_time IS NOT NULL AND e.publication_time <= {now}
            AND e.visibility = 'public' AND e.end_time >= {now}
            AND (sphere.id IN (SELECT sphere_id FROM sphere_managers WHERE user_id = {user_id})
                 OR (sphere.visibility <> 'private' AND (
                       (sphere.site_id <> 1 AND sphere.id IN (
                          SELECT sphere_id FROM notification_subscription
                           WHERE user_id = {user_id} AND (NOT muted OR email_consent_time IS NOT NULL)))
                       OR sphere.id IN (SELECT ev.sphere_id FROM session_participant p
                                          JOIN session s ON s.id = p.session_id
                                          JOIN event ev ON ev.id = s.event_id
                                         WHERE p.user_id = {user_id} AND s.deleted_at IS NULL)
                       OR sphere.id IN (SELECT en.sphere_id FROM encounter en
                                         WHERE en.creator_id = {user_id}
                                            OR en.id IN (SELECT encounter_id FROM encounter_rsvp
                                                          WHERE user_id = {user_id})))))
          ORDER BY e.start_time, e.id
          LIMIT {SPHERE_FEED}"
    )
    .select_as()
    .await
}

/// Django's `list_spheres_to_discover`: public spheres other than the root with something
/// published ahead, busiest first, followed ones included so the toggle can undo.
async fn discover(user_id: i64, now: &Stamp) -> laravel::Result<Vec<DashboardSphere>> {
    let rows: Vec<SphereRow> = db::query!(
        "SELECT * FROM (
         SELECT sphere.id AS id, sphere.name AS name, site.domain AS domain, sphere.logo AS logo,
                (SELECT COUNT(*) FROM event e
                  WHERE e.sphere_id = sphere.id AND e.deleted_at IS NULL AND e.publication_time IS NOT NULL
                    AND e.publication_time <= {now} AND e.visibility = 'public' AND e.end_time >= {now})
                  AS upcoming,
                EXISTS (SELECT 1 FROM notification_subscription sub
                         WHERE sub.sphere_id = sphere.id AND sub.user_id = {user_id}
                           AND (NOT sub.muted OR sub.email_consent_time IS NOT NULL)) AS is_subscribed,
                EXISTS (SELECT 1 FROM notification_subscription sub
                         WHERE sub.sphere_id = sphere.id AND sub.user_id = {user_id}
                           AND sub.email_consent_time IS NOT NULL) AS emails
           FROM sphere
           JOIN django_site site ON site.id = sphere.site_id
          WHERE sphere.visibility = 'public' AND sphere.site_id <> 1
         ) AS discoverable
          WHERE upcoming > 0
          ORDER BY upcoming DESC, name
          LIMIT {SPHERES_TO_DISCOVER}"
    )
    .select_as()
    .await?;
    Ok(rows
        .into_iter()
        .map(|row| DashboardSphere {
            id: row.id,
            name: row.name,
            url: format!("{}/", crate::deployment::link_origin(&row.domain)),
            logo_url: (!row.logo.is_empty()).then(|| crate::uploads::url(&row.logo)),
            upcoming_count: row.upcoming,
            is_subscribed: row.is_subscribed,
            emails: row.emails,
        })
        .collect())
}

/// Django's `list_past_events`: ended events where the member held a confirmed seat, starred
/// a programme item or ran one, most recent first.
async fn past_events(user_id: i64, now: &Stamp) -> laravel::Result<Vec<CardRow>> {
    db::query!(
        "SELECT 'attended' AS role, 0 AS session_id, e.name AS title,
                'http' || CASE WHEN site.domain LIKE '%localhost%' THEN '' ELSE 's' END || '://' || site.domain
                  || '/event/' || e.slug || '/' AS url,
                e.start_time AS start_time, sphere.name AS origin_name, e.address AS place,
                e.cover_image AS cover, 0 AS attending, 0 AS capacity, NULL AS offer_expires_at
           FROM event e
           JOIN sphere ON sphere.id = e.sphere_id
           JOIN django_site site ON site.id = sphere.site_id
          WHERE e.deleted_at IS NULL AND e.end_time < {now} AND e.id IN
                (SELECT s.event_id FROM session s JOIN agenda_item a ON a.session_id = s.id
                  WHERE s.deleted_at IS NULL AND s.id IN (
                        SELECT session_id FROM session_participant WHERE user_id = {user_id} AND status = 'confirmed'
                        UNION ALL
                        SELECT session_id FROM session_bookmark WHERE user_id = {user_id}
                        UNION ALL
                        SELECT id FROM session WHERE presenter_id = {user_id}
                        UNION ALL
                        SELECT sf.session_id FROM session_facilitators sf JOIN facilitator f ON f.id = sf.facilitator_id
                         WHERE f.user_id = {user_id} AND f.deleted_at IS NULL))
          ORDER BY e.end_time DESC, e.id DESC
          LIMIT {PAST_EVENTS}"
    )
    .select_as()
    .await
}

pub(crate) async fn show(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if let Err(response) = signed_in(&context) {
        return Ok(response);
    }
    if !context.is_root_sphere() {
        return Err(laravel::abort(404));
    }
    Ok(page(&context).await?.into_response())
}

/// Django's `_fold_agenda`: past the glance the rest waits behind "Show N more", except a held
/// seat, which lapses on a deadline and so stays in view.
fn fold(cards: Vec<DashboardCard>) -> (Vec<DashboardCard>, Vec<DashboardCard>) {
    let mut in_view = Vec::new();
    let mut folded = Vec::new();
    for card in cards {
        if in_view.len() < AGENDA_GLANCE || card.role == Role::Offered {
            in_view.push(card);
        } else {
            folded.push(card);
        }
    }
    (in_view, folded)
}

/// The root domain's page for a signed-in member.
pub(crate) async fn page(context: &Context) -> laravel::Result<Page> {
    let Some(viewer) = context.viewer.as_ref() else {
        return Err(laravel::abort(404));
    };
    let (user_id, now) = (viewer.id, context.now_stored());
    let cards = |rows: Vec<CardRow>, format: &str| -> Vec<DashboardCard> {
        rows.into_iter().map(|row| row.card(context, format)).collect()
    };
    let (agenda, agenda_more) = fold(cards(agenda(user_id, &now).await?, CARD_FORMAT));
    let open_encounters = cards(open_encounters(user_id, &now).await?, CARD_FORMAT);
    let sphere_feed = cards(sphere_feed(user_id, &now).await?, CARD_FORMAT);
    let discover = discover(user_id, &now).await?;
    let past = cards(past_events(user_id, &now).await?, PAST_FORMAT);
    let optional_features = viewer.age_band == OPTIONAL_FEATURES_BAND;
    set_title(context, &context.locale.t("Your dashboard"), true);
    let shell = shell(context).await?;
    Ok(inertia::render(
        "Dashboard",
        props! {
            shell,
            agenda,
            agendaMore => agenda_more,
            openEncounters => open_encounters,
            sphereFeed => sphere_feed,
            discover,
            past,
            optionalFeatures => optional_features,
            createOptions => crate::http::handlers::feed::create_options(context),
        },
    ))
}

/// The root sphere's signed-in member, or the response that refuses the action.
fn member(context: &Context) -> laravel::Result<Result<i64, Response>> {
    let viewer = match signed_in(context) {
        Ok(viewer) => viewer,
        Err(response) => return Ok(Err(response)),
    };
    if context.is_root_sphere() {
        Ok(Ok(viewer.id))
    } else {
        Err(laravel::abort(404))
    }
}

/// Django's `SphereSubscribeActionView`: only a public sphere other than the root, and only
/// for a confirmed 16+ person, read under the write lock.
pub(crate) async fn subscribe(Params(sphere_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let user_id = match member(&context)? {
        Ok(id) => id,
        Err(response) => return Ok(response),
    };
    let now = context.now_stored();
    // NOTE: a request with no body follows the sphere without email.
    let email = crate::http::handlers::crowd::fields(&request)
        .unwrap_or_default()
        .get("email")
        .is_some_and(|value| value == "on");
    let outcome = write::transaction(async |tx| {
        // SAFETY: a new age range turns email off; consent given meanwhile must not stay.
        write::lock_row("user", user_id).await?;
        let band = db::query!(tx, "SELECT age_band FROM \"user\" WHERE id = {user_id}")
            .scalar::<String>()
            .await?
            .unwrap_or_default();
        if band != OPTIONAL_FEATURES_BAND {
            return Ok(Err(StatusCode::FORBIDDEN));
        }
        let listed = db::query!(
            tx,
            "SELECT COUNT(*) FROM sphere WHERE id = {sphere_id} AND site_id <> 1 AND visibility <> 'private'"
        )
        .scalar::<i64>()
        .await?
        .unwrap_or(0);
        if listed == 0 {
            return Ok(Err(StatusCode::NOT_FOUND));
        }
        db::query!(
            tx,
            "INSERT INTO notification_subscription (muted, source, creation_time, sphere_id, user_id)
             VALUES (FALSE, 'dashboard', {now}, {sphere_id}, {user_id})
             ON CONFLICT (user_id, sphere_id) DO UPDATE SET muted = FALSE"
        )
        .update()
        .await?;
        if email {
            db::query!(
                tx,
                "UPDATE notification_subscription SET email_consent_time = {now}
                  WHERE sphere_id = {sphere_id} AND user_id = {user_id} AND email_consent_time IS NULL"
            )
            .update()
            .await?;
        }
        Ok(Ok(()))
    })
    .await?;
    match outcome {
        Ok(()) => {
            crate::note!(user_id, sphere_id, email, "sphere subscribed from the dashboard");
            Ok(Redirect::to(DASHBOARD_URL.to_owned()).into_response())
        }
        Err(StatusCode::FORBIDDEN) => {
            crate::note!(user_id, sphere_id, "sphere subscription refused: age range");
            Ok(Response::new((
                StatusCode::FORBIDDEN,
                context
                    .locale
                    .t("Promotional emails are available only after confirming you are 16 or older."),
            )))
        }
        Err(_) => Err(laravel::abort(404)),
    }
}

/// Django's `SphereUnsubscribeActionView`: the bell and the email of the member's own
/// subscription go off; the row stays.
pub(crate) async fn unsubscribe(Params(sphere_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let user_id = match member(&context)? {
        Ok(id) => id,
        Err(response) => return Ok(response),
    };
    let stopped = db::query!(
        "UPDATE notification_subscription SET muted = TRUE, email_consent_time = NULL
          WHERE sphere_id = {sphere_id} AND user_id = {user_id}"
    )
    .update()
    .await?;
    crate::note!(user_id, sphere_id, stopped, "sphere unsubscribed from the dashboard");
    Ok(Redirect::to(DASHBOARD_URL.to_owned()).into_response())
}

#[derive(db::FromRow)]
struct OfferRow {
    id: i64,
    user_id: i64,
    offer_expires_at: Option<Stamp>,
}

pub(crate) enum Claim {
    Claimed,
    Gone,
    Host,
    Conflict,
}

impl Claim {
    /// Django's `flash_claim_result`: the token link and the dashboard button report a claim
    /// in the same words.
    pub(crate) const fn report(&self) -> (&'static str, &'static str, &'static str) {
        match self {
            Self::Claimed => (
                "success",
                "Spot claimed — you are now confirmed for this session.",
                "claimed",
            ),
            Self::Conflict => (
                "error",
                "This spot overlaps a session you already have a seat in, so it was released.",
                "conflict",
            ),
            Self::Host => (
                "error",
                "Someone in this offer runs this session, so this spot was released.",
                "host",
            ),
            Self::Gone => ("error", "This offer has expired or was already claimed.", "not_found"),
        }
    }
}

/// Django's `OfferClaimActionView` (`claim_member_offer`): the offer is looked up among the
/// member's own seats, then the party it was made to is claimed as one, unless someone in it
/// runs the session or already holds an overlapping seat, which releases the offer.
/// The claim inside its transaction, under the session's write lock.
async fn claim_in(
    tx: &mut db::AnyTransaction<'_>,
    session: &seats::SessionRow,
    user_id: i64,
    now: &Stamp,
) -> laravel::Result<Claim> {
    let session_id = session.id;
    seats::lock_session(tx, session_id).await?;
    let token = db::query!(
        tx,
        "SELECT claim_token FROM session_participant
          WHERE user_id = {user_id} AND session_id = {session_id} AND status = 'offered'
            AND claim_token <> '' LIMIT 1"
    )
    .scalar::<String>()
    .await?;
    let Some(token) = token else {
        return Ok(Claim::Gone);
    };
    claim_party(tx, session, &token, now).await
}

/// Django's `_claim`: the party an offer token names is claimed as one, unless the offer has
/// lapsed, someone in it runs the session, or one of them already holds an overlapping seat;
/// the last two release the offer. The caller holds the session's write lock.
pub(crate) async fn claim_party(
    tx: &mut db::AnyTransaction<'_>,
    session: &seats::SessionRow,
    token: &str,
    now: &Stamp,
) -> laravel::Result<Claim> {
    let session_id = session.id;
    let party: Vec<OfferRow> = db::query!(
        tx,
        "SELECT id, user_id, offer_expires_at FROM session_participant
          WHERE session_id = {session_id} AND claim_token = {token} AND status = 'offered'"
    )
    .select_as()
    .await?;
    if party.is_empty()
        || party
            .iter()
            .any(|row| row.offer_expires_at.as_deref().is_some_and(|at| at < now))
    {
        return Ok(Claim::Gone);
    }
    let ids: Vec<i64> = party.iter().map(|row| row.id).collect();
    let people: Vec<i64> = party.iter().map(|row| row.user_id).collect();
    let rows = crate::dialect::id_list(&ids);
    let hosts = seats::host_ids(session).await?;
    let outcome = if people.iter().any(|person| hosts.contains(person)) {
        Claim::Host
    } else if !seats::overlapping(session, &people, false).await?.is_empty() {
        Claim::Conflict
    } else {
        db::query!(
            tx,
            "UPDATE session_participant SET status = 'confirmed', claimed_at = {now}, modification_time = {now}
              WHERE id IN ({...rows}) AND status = 'offered'"
        )
        .update()
        .await?;
        return Ok(Claim::Claimed);
    };
    db::query!(
        tx,
        "DELETE FROM session_participant WHERE id IN ({...rows}) AND status = 'offered'"
    )
    .delete()
    .await?;
    Ok(outcome)
}

/// Django's `OfferClaimActionView` (`claim_member_offer`): the offer is looked up among the
/// member's own seats, then the party it was made to is claimed as one, unless someone in it
/// runs the session or already holds an overlapping seat, which releases the offer.
pub(crate) async fn claim_offer(Params(session_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let user_id = match member(&context)? {
        Ok(id) => id,
        Err(response) => return Ok(response),
    };
    let now = context.now_stored();
    let session = seats::read_session_anywhere(session_id).await?;
    let claim = match session.as_ref() {
        None => Claim::Gone,
        Some((session, _)) => write::transaction(async |tx| claim_in(tx, session, user_id, &now).await).await?,
    };
    if let (Claim::Host | Claim::Conflict, Some((session, domain))) = (&claim, session.as_ref()) {
        promotion::fill_freed_seats(session, domain).await?;
    }
    let (level, message, outcome) = claim.report();
    crate::note!(user_id, session_id, outcome, "dashboard offer claim");
    inertia::flash(level, context.locale.t(message))?;
    Ok(Redirect::to(DASHBOARD_URL.to_owned()).into_response())
}
