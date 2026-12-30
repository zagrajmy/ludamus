//! The event page's proposal sections (Django's `_proposal_section.html`): for an organizer,
//! every pending proposal not yet on the timetable, as a card that links to its review
//! screen; for anyone else signed in, their own such proposals. Each card states the times
//! its host offered in place of a room.

use std::collections::HashMap;

use laravel::db;
use laravel::time::Timestamp;
use laravel::time::civil::Date;
use serde::Serialize;
use ts_rs::TS;

use crate::avatar;
use crate::dates;
use crate::http::context::{Context, parse_stored};
use crate::http::handlers::event::{
    CardGuild, Face, Flags, Pill, SeatRow, card_faces, card_pills, duration_label, flags, guild_marks, seats,
};
use crate::http::handlers::feed::placeholder_cover_url;
use crate::http::handlers::propose::{DAY_PARTS, part_window, programme_day};
use crate::http::shell::display_name;
use crate::seats::Id;
use crate::stamp::Stamp;

#[derive(db::FromRow)]
struct ProposalRow {
    id: i64,
    title: String,
    description: String,
    participants_limit: i64,
    min_age: i64,
    duration: String,
    cover_image: String,
    host: String,
    presenter_id: Option<i64>,
}

#[derive(db::FromRow)]
struct PartRow {
    session_id: i64,
    day: Date,
    part: String,
}

#[derive(db::FromRow)]
struct SlotRow {
    session_id: i64,
    start_time: Stamp,
    end_time: Stamp,
}

/// One offered time: when it opens (for reading order), its day, and its part or hours.
struct Offered {
    opens: Timestamp,
    day: Date,
    name: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct ProposalCard {
    id: i64,
    title: String,
    host: String,
    host_avatar: Option<String>,
    // Django's `danger_ring`: the viewer shadowbanned the host.
    host_flagged: bool,
    guild: Option<CardGuild>,
    enrolled: usize,
    faces: Vec<Face>,
    description: String,
    cover_url: Option<String>,
    duration: String,
    limit: i64,
    // Django's `session_tags_cloud.html`: the answers shown on cards, and the age pill.
    pills: Vec<Pill>,
    overflow: Vec<Pill>,
    min_age: i64,
    // The review screen for an organizer; the edit page for an author who may edit.
    url: Option<String>,
    // The earliest time offered, as the card's meta row prints it; empty for "Any time".
    first_offer: String,
    // The rest, read out to assistive tech after the visible "+N more".
    more_offers: Vec<String>,
}

/// Whose proposals a section lists: the organizer's review queue or the author's own.
#[derive(Clone, Copy, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub(crate) enum QueueKind {
    Review,
    Own,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ReviewQueueProps")]
pub(crate) struct ReviewQueue {
    kind: QueueKind,
    wizard: bool,
    cards: Vec<ProposalCard>,
}

/// Which event a section is for and how its cards look and link.
pub(crate) struct QueueEvent<'a> {
    pub(crate) id: i64,
    pub(crate) slug: &'a str,
    pub(crate) placeholder_covers: bool,
}

fn offered_times(context: &Context, parts: Vec<PartRow>, slots: Vec<SlotRow>) -> HashMap<i64, Vec<Offered>> {
    let zone = &context.zone;
    let mut by_session: HashMap<i64, Vec<Offered>> = HashMap::new();
    for row in parts {
        let day = row.day;
        let Some((part, _, opens, closes)) = DAY_PARTS.iter().find(|(part, ..)| *part == row.part) else {
            continue;
        };
        let Some((opens, _)) = part_window(day, *opens, *closes, zone) else {
            continue;
        };
        by_session.entry(row.session_id).or_default().push(Offered {
            opens,
            day,
            name: context.locale.t(part),
        });
    }
    for row in slots {
        let (Some(start), Some(end)) = (parse_stored(&row.start_time), parse_stored(&row.end_time)) else {
            continue;
        };
        let (local_start, local_end) = (
            start.to_zoned_datetime(zone.clone()),
            end.to_zoned_datetime(zone.clone()),
        );
        by_session.entry(row.session_id).or_default().push(Offered {
            opens: start,
            day: programme_day(start, zone),
            name: format!(
                "{}–{}",
                dates::render(context.locale, &local_start, "H:i"),
                dates::render(context.locale, &local_end, "H:i")
            ),
        });
    }
    for offers in by_session.values_mut() {
        offers.sort_by_key(|offer| offer.opens);
    }
    by_session
}

fn offer_label(context: &Context, offer: &Offered, format: &str) -> String {
    let noon = offer.day.at(12, 0, 0, 0).to_zoned_datetime(context.zone.clone());
    let day = noon.map_or_default(|at| dates::render(context.locale, &at, format));
    format!("{day} {}", offer.name)
}

/// The times one proposal's host offered, earliest first: when each opens and its label.
pub(crate) async fn offers_of(
    context: &Context,
    session_id: i64,
    format: &str,
) -> laravel::Result<Vec<(Timestamp, String)>> {
    let parts: Vec<PartRow> =
        db::query!("SELECT session_id, day, part FROM session_availability WHERE session_id = {session_id}")
            .select_as()
            .await?;
    let slots: Vec<SlotRow> = db::query!(
        "SELECT st.session_id AS session_id, t.start_time AS start_time, t.end_time AS end_time
           FROM session_time_slots st JOIN time_slot t ON t.id = st.timeslot_id
          WHERE st.session_id = {session_id}"
    )
    .select_as()
    .await?;
    let offers = offered_times(context, parts, slots)
        .remove(&session_id)
        .unwrap_or_default();
    Ok(offers
        .iter()
        .map(|offer| (offer.opens, offer_label(context, offer, format)))
        .collect())
}

/// Django's `review_inbox_proposals`, narrowed to one presenter when `presenter` is set.
async fn pending_proposals(event_id: i64, presenter: Option<i64>) -> laravel::Result<Vec<ProposalRow>> {
    db::query!(
        "SELECT s.id AS id, s.title AS title, s.description AS description,
                s.participants_limit AS participants_limit, s.min_age AS min_age,
                s.duration AS duration, s.cover_image AS cover_image,
                COALESCE(NULLIF(u.name, ''), s.facilitator_name, '') AS host,
                s.presenter_id AS presenter_id
           FROM session s
           LEFT JOIN \"user\" u ON u.id = s.presenter_id
          WHERE s.event_id = {event_id} AND s.status = 'pending' AND s.deleted_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM agenda_item a WHERE a.session_id = s.id)
            AND ({presenter} IS NULL OR s.presenter_id = {presenter})
          ORDER BY s.creation_time DESC, s.id DESC"
    )
    .select_as()
    .await
}

/// The seats still held on the event's pending sessions. A session taken off the timetable
/// keeps them; most proposals never had any, so only those that do are read.
async fn seats_of_proposals(event_id: i64) -> laravel::Result<HashMap<i64, Vec<SeatRow>>> {
    let held: Vec<Id> = db::query!(
        "SELECT DISTINCT p.session_id AS id FROM session_participant p JOIN session s ON s.id = p.session_id
          WHERE s.event_id = {event_id} AND s.status = 'pending' AND s.deleted_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM agenda_item a WHERE a.session_id = s.id)"
    )
    .select_as()
    .await?;
    let mut seated = HashMap::new();
    for Id { id } in held {
        seated.insert(id, seats(event_id, Some(id)).await?);
    }
    Ok(seated)
}

async fn cards(
    context: &Context,
    event: &QueueEvent<'_>,
    rows: Vec<ProposalRow>,
    presenter: Option<i64>,
    url: impl Fn(i64) -> Option<String>,
) -> laravel::Result<Vec<ProposalCard>> {
    let event_id = event.id;
    let parts: Vec<PartRow> = db::query!(
        "SELECT v.session_id AS session_id, v.day AS day, v.part AS part
           FROM session_availability v JOIN session s ON s.id = v.session_id
          WHERE s.event_id = {event_id} AND ({presenter} IS NULL OR s.presenter_id = {presenter})"
    )
    .select_as()
    .await?;
    let slots: Vec<SlotRow> = db::query!(
        "SELECT st.session_id AS session_id, t.start_time AS start_time, t.end_time AS end_time
           FROM session_time_slots st
           JOIN time_slot t ON t.id = st.timeslot_id
           JOIN session s ON s.id = st.session_id
          WHERE s.event_id = {event_id} AND ({presenter} IS NULL OR s.presenter_id = {presenter})"
    )
    .select_as()
    .await?;
    let mut offers = offered_times(context, parts, slots);
    let mut pills = card_pills(event_id).await?;
    let hosts: Vec<i64> = rows.iter().filter_map(|row| row.presenter_id).collect();
    let pictures = avatar::pictures(&hosts).await?;
    let flagged = match &context.viewer {
        Some(viewer) => flags(viewer.id).await?,
        None => Flags::new(),
    };
    let mut guilds = guild_marks(context.sphere.id, event_id).await?;
    let mut seated = seats_of_proposals(event_id).await?;
    Ok(rows
        .into_iter()
        .map(|row| {
            let people = seated.remove(&row.id).unwrap_or_default();
            let offered = offers.remove(&row.id).unwrap_or_default();
            let mut labels = offered.iter();
            let first_offer = labels
                .next()
                .map_or_default(|offer| offer_label(context, offer, "D, j M"));
            let more_offers = labels.map(|offer| offer_label(context, offer, "l, j E")).collect();
            let (shown, overflow) = pills.remove(&row.id).unwrap_or_default();
            let cover_url = if !row.cover_image.is_empty() {
                Some(crate::uploads::url(&row.cover_image))
            } else if event.placeholder_covers {
                Some(placeholder_cover_url(row.id))
            } else {
                None
            };
            ProposalCard {
                id: row.id,
                host: display_name(&row.host, &row.host),
                host_avatar: row.presenter_id.and_then(|host| pictures.get(&host).cloned()),
                host_flagged: row.presenter_id.is_some_and(|host| flagged.contains_key(&host)),
                guild: guilds.remove(&row.id),
                enrolled: people.iter().filter(|seat| seat.status == "confirmed").count(),
                faces: card_faces(&people, &flagged),
                description: row.description,
                cover_url,
                duration: duration_label(&row.duration),
                limit: row.participants_limit,
                pills: shown,
                overflow,
                min_age: row.min_age,
                url: url(row.id),
                first_offer,
                more_offers,
                title: row.title,
            }
        })
        .collect())
}

/// The queue for an organizer while the call for proposals runs; `None` for anyone else.
pub(crate) async fn review_queue(context: &Context, event: &QueueEvent<'_>) -> laravel::Result<Option<ReviewQueue>> {
    let Some(viewer) = context.viewer.as_ref() else {
        return Ok(None);
    };
    if !viewer.is_superuser && viewer.sphere_role.is_none() {
        return Ok(None);
    }
    let rows = pending_proposals(event.id, None).await?;
    if rows.is_empty() {
        return Ok(None);
    }
    let slug = event.slug;
    let cards = cards(context, event, rows, None, |id| {
        Some(format!("/event/{slug}/session/{id}/accept/"))
    })
    .await?;
    Ok(Some(ReviewQueue {
        kind: QueueKind::Review,
        wizard: viewer.is_superuser && viewer.sphere_role.is_none(),
        cards,
    }))
}

/// Django's `own_pending_proposals` section: a signed-in author's proposals still waiting,
/// each linked to its edit page where facilitators may edit their sessions.
pub(crate) async fn own_proposals(context: &Context, event: &QueueEvent<'_>) -> laravel::Result<Option<ReviewQueue>> {
    let Some(viewer) = context.viewer.as_ref() else {
        return Ok(None);
    };
    let rows = pending_proposals(event.id, Some(viewer.id)).await?;
    if rows.is_empty() {
        return Ok(None);
    }
    let event_id = event.id;
    // NOTE: Django's `_edit_allowed`: the event's override, else the sphere's setting.
    let edit_allowed = db::query!(
        "SELECT COALESCE(e.allow_facilitator_session_edit, s.allow_facilitator_session_edit)
           FROM event e JOIN sphere s ON s.id = e.sphere_id WHERE e.id = {event_id}"
    )
    .scalar::<bool>()
    .await?
    .unwrap_or(false);
    let slug = event.slug;
    let cards = cards(context, event, rows, Some(viewer.id), |id| {
        edit_allowed.then(|| format!("/event/{slug}/session/{id}/edit/"))
    })
    .await?;
    Ok((!cards.is_empty()).then_some(ReviewQueue {
        kind: QueueKind::Own,
        wizard: false,
        cards,
    }))
}
