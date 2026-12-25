//! The session modal's roster.

use laravel::db;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Context;
use crate::http::handlers::event::faces::{Mask, RosterSeat, roster_seat, seats};
use crate::http::handlers::event::hero::{access, opens_label};
use crate::http::handlers::event::rows::{EventRow, SessionRow, effective_limit, session_rows, windows};
use crate::http::handlers::event::{query_param, timestamp, windows_holding_passes};
use crate::markdown;
use crate::percent;

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub(super) struct RosterSeats {
    pub(super) enrolled: i64,
    pub(super) waiting: i64,
    pub(super) limit: i64,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(super) struct Roster {
    pub(super) session_id: i64,
    pub(super) description_html: String,
    pub(super) fields: Vec<crate::http::handlers::field_answers::FieldAnswer>,
    confirmed: Vec<RosterSeat>,
    pub(super) waiting: Vec<RosterSeat>,
    // Django's dialog host row: the presenter's Discord handle, when they have an account.
    host_discord: Option<String>,
    // The seats as this read found them: the page's own counts may be older than the roster.
    pub(super) seats: RosterSeats,
    report_url: String,
    login_url: String,
    footer: Option<crate::http::handlers::enroll::Footer>,
    // Whether the visitor's anonymous code holds a seat or a place in the queue here.
    anonymous_seat: bool,
    // Django's `enroll_opens_at`: "Your enrollment opens …", when that is all the footer has.
    pub(super) opens_label: Option<String>,
    // Django's `map_pk`: the plan the room is drawn on.
    map_id: Option<i64>,
    // Django's `can_edit`: the presenter's edit form, when facilitators may edit.
    edit_url: Option<String>,
}

/// The dialog's roster and rendered description for `?session=<id>`, scoped to this event's
/// listed sessions so a foreign or unlisted id reads as nothing.
/// Django's `map_pk_for_space`: the plan the room is attached to, else the plan of the nearest
/// space above it that has one; the oldest plan when several show the same space.
pub(super) async fn map_for_space(event_id: i64, space_id: i64) -> laravel::Result<Option<i64>> {
    db::query!(
        "WITH RECURSIVE up(id, parent_id, depth) AS (
           SELECT id, parent_id, 0 FROM space WHERE id = {space_id} AND event_id = {event_id}
           UNION ALL
           SELECT p.id, p.parent_id, up.depth + 1
             FROM up JOIN space p ON p.id = up.parent_id
            WHERE up.depth < 32
         )
         SELECT ms.eventmap_id
           FROM up
           JOIN event_map_spaces ms ON ms.space_id = up.id
           JOIN event_map m ON m.id = ms.eventmap_id AND m.event_id = {event_id}
          ORDER BY up.depth, ms.eventmap_id
          LIMIT 1"
    )
    .scalar::<i64>()
    .await
}

pub(super) async fn host_discord(presenter_id: Option<i64>) -> laravel::Result<Option<String>> {
    let Some(presenter_id) = presenter_id else {
        return Ok(None);
    };
    let handle = db::query!("SELECT discord_username FROM \"user\" WHERE id = {presenter_id}")
        .scalar::<String>()
        .await?;
    Ok(handle.filter(|handle| !handle.is_empty()))
}

/// Django's `build_enroll_footer`: when the viewer's next window opens, for a session that
/// takes enrollment, has not ended, and whose footer has nothing else to offer.
pub(super) async fn opening(
    context: &Context,
    event_id: i64,
    row: &SessionRow,
    footer: Option<&crate::http::handlers::enroll::Footer>,
) -> laravel::Result<Option<String>> {
    let ended = timestamp(&row.end_time) <= context.now;
    if row.participants_limit <= 0 || ended {
        return Ok(None);
    }
    let windows = windows(event_id).await?;
    let access = access(
        &windows,
        context.now,
        &windows_holding_passes(context, event_id, &windows).await?,
    );
    let open = row
        .eligible_windows
        .split(',')
        .filter_map(|id| id.parse::<i64>().ok())
        .any(|id| access.open_window_ids.contains(&id));
    let idle = footer.map_or(!open, crate::http::handlers::enroll::Footer::offers_nothing);
    Ok(access.opens_at.filter(|_| idle).map(|at| opens_label(context, at)))
}

pub(super) async fn roster(context: &Context, event: &EventRow, code: Option<&str>) -> laravel::Result<Option<Roster>> {
    let Some(session_id) = query_param(context, "session").and_then(|raw| raw.parse::<i64>().ok()) else {
        return Ok(None);
    };
    let listed = session_rows(event.id, &context.now_stored(), Some(session_id)).await?;
    let Some(mut row) = listed.into_iter().next() else {
        return Ok(None);
    };
    let mask = Mask::for_viewer(context, event.id).await?;
    let masked = mask.hides(row.presenter_id);
    let seats = if masked {
        Mask::fill(&mut row)
    } else {
        seats(event.id, Some(session_id)).await?
    };
    let session_url = format!("{}/event/{}/?session={session_id}", context.sphere_origin(), event.slug);
    let anonymous_seat = match code {
        Some(code) => {
            let user_slug = format!("code_{code}");
            db::query!(
                "SELECT COUNT(*) FROM session_participant p JOIN \"user\" u ON u.id = p.user_id
                  WHERE p.session_id = {session_id} AND u.slug = {user_slug} AND u.user_type = 'anonymous'"
            )
            .scalar::<i64>()
            .await?
            .unwrap_or(0)
                > 0
        }
        None => false,
    };
    // Django's modal: a viewer banned from the event gets no action at all.
    let footer = if mask.event_banned {
        None
    } else {
        crate::http::handlers::enroll::footer(context, &event.slug, session_id)
            .await?
            .map(|footer| if masked { footer.pretending_full() } else { footer })
    };
    let opens_label = if mask.event_banned || masked {
        None
    } else {
        opening(context, event.id, &row, footer.as_ref()).await?
    };
    Ok(Some(Roster {
        session_id,
        description_html: markdown::to_html(&row.description),
        fields: crate::http::handlers::field_answers::read(context.locale, session_id, true).await?,
        confirmed: seats
            .iter()
            .filter(|seat| seat.status == "confirmed" || seat.status == "offered")
            .map(|seat| roster_seat(context, seat, &mask.flags))
            .collect(),
        waiting: seats
            .iter()
            .filter(|seat| seat.status == "waiting")
            .map(|seat| roster_seat(context, seat, &mask.flags))
            .collect(),
        host_discord: host_discord(row.presenter_id).await?,
        seats: RosterSeats {
            enrolled: row.enrolled,
            waiting: row.waiting,
            limit: effective_limit(&row),
        },
        report_url: format!("/report/?url={}", percent::plus(&session_url)),
        login_url: format!(
            "/crowd/auth0/do/login?next=/event/{}/%3Fsession%3D{session_id}",
            event.slug
        ),
        footer,
        anonymous_seat,
        opens_label,
        map_id: match row.space_id.filter(|_| event.has_maps) {
            Some(space_id) => map_for_space(event.id, space_id).await?,
            None => None,
        },
        edit_url: crate::http::handlers::session_edit::edit_url(context, &event.slug, session_id).await?,
    }))
}
