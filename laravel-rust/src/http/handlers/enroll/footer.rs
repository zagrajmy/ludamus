//! The one-click enroll footer of the session modal.

use laravel::db;
use serde::Serialize;
use ts_rs::TS;

use crate::enrollment::Policy;
use crate::http::context::Context;
use crate::http::handlers::enroll::read_open_session;
use crate::http::handlers::event::{RosterSeat, flags, roster_seat, seats, viewer_seat};
use crate::seats::{SessionRow, counts, host_ids, member_windows, passes, seat_limit, statuses};

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct Sync {
    pub(super) session: i64,
    #[ts(type = "\"confirmed\" | \"waiting\" | \"offered\" | null")]
    pub(super) status: Option<String>,
    pub(super) enrolled: i64,
    pub(super) waiting: i64,
    pub(super) limit: i64,
    confirmed: Vec<RosterSeat>,
    queue: Vec<RosterSeat>,
    pub(super) error: String,
    // Django's footer `notice`: what the action did, for a footer left with nothing else.
    pub(super) notice: String,
}

pub(super) async fn sync(
    context: &Context,
    session: &SessionRow,
    viewer_id: i64,
    error: String,
) -> laravel::Result<Sync> {
    let now = &context.now_stored();
    let windows = member_windows(session, now).await?;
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

/// The session modal's footer state for the viewer, read with the roster.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "EnrollFooterState")]
pub(crate) struct Footer {
    #[ts(type = "\"confirmed\" | \"waiting\" | \"offered\" | null")]
    pub(super) status: Option<String>,
    pub(super) available: bool,
    full: bool,
    ended: bool,
    // A companion the viewer manages has a place here, which only the group page gives back.
    holds_for_others: bool,
    pub(super) viewer_id: i64,
    pub(super) viewer: RosterSeat,
    // Django's `hosting`: set when the viewer runs the session and holds no seat in it.
    hosting: Option<Hosting>,
    action: FooterAction,
}

/// What the footer offers the viewer.
#[derive(Serialize, TS)]
#[serde(rename_all = "kebab-case")]
#[ts(export, rename = "EnrollFooterAction")]
pub(super) enum FooterAction {
    /// The moves the other fields describe.
    Enroll,
    /// Django's `pretend_full`: the mask a shadowbanned viewer sees, a shut "Session full".
    SessionFull,
}

impl Footer {
    /// Django's `build_enroll_actions` answering `None` outside the host's own row: no way in
    /// and no seat to give back.
    pub(crate) const fn offers_nothing(&self) -> bool {
        self.hosting.is_none() && !self.available && (self.ended || (self.status.is_none() && !self.holds_for_others))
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
    pub(super) enroll_url: Option<String>,
}

#[derive(db::FromRow)]
pub(super) struct HostCircle {
    has_companions: bool,
    led: Option<i64>,
    pub(super) first: Option<i64>,
}

/// Django's `_host_enroll_url`: the group page when it would list anyone besides the host
/// (their companions, or the party they would enroll as), else the dialog that founds a party.
pub(super) async fn host_enroll_url(viewer_id: i64, slug: &str, session_id: i64) -> laravel::Result<String> {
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

#[derive(db::FromRow)]
struct FooterViewer {
    status: Option<String>,
    holds_for_others: bool,
    discord: String,
}

pub(crate) async fn footer(context: &Context, slug: &str, session_id: i64) -> laravel::Result<Option<Footer>> {
    let Some(viewer) = context.viewer.as_ref() else {
        return Ok(None);
    };
    let Some(session) = read_open_session(context, slug, session_id).await? else {
        return Ok(None);
    };
    let now = context.now_stored();
    let windows = member_windows(&session, &now).await?;
    let configured = passes(session.event_id, &viewer.email, &now).await? > 0;
    let policy = Policy::for_actor(&windows, configured);
    let (enrolled, _) = counts(session.id).await?;
    let viewer_id = viewer.id;
    let FooterViewer {
        status,
        holds_for_others,
        discord,
    } = db::query!(
        "SELECT (SELECT status FROM session_participant
                  WHERE session_id = {session_id} AND user_id = {viewer_id}) AS status,
                EXISTS (SELECT 1 FROM session_participant p JOIN \"user\" u ON u.id = p.user_id
                         WHERE p.session_id = {session_id} AND p.status IN ('confirmed', 'waiting')
                           AND u.user_type = 'connected' AND u.manager_id = {viewer_id}) AS holds_for_others,
                COALESCE((SELECT discord_username FROM \"user\" WHERE id = {viewer_id}), '') AS discord"
    )
    .select_one_as()
    .await?
    .ok_or_else(|| laravel::Error::msg("Missing enrollment footer viewer row"))?;
    let viewer_face = viewer_seat(context, viewer, discord);
    let hosting =
        !matches!(status.as_deref(), Some("confirmed" | "waiting")) && host_ids(&session).await?.contains(&viewer_id);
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
        holds_for_others,
        viewer_id: viewer.id,
        viewer: viewer_face,
        hosting,
        action: FooterAction::Enroll,
    }))
}
