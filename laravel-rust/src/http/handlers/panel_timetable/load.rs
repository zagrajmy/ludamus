//! The timetable's reads: the event, spaces, agenda items and offered times.

use std::collections::HashMap;

use laravel::db;
use laravel::time::Timestamp;
use laravel::time::civil::Date;

use crate::dates;
use crate::http::context::{Context, parse_stored};
use crate::http::handlers::propose::{DAY_PARTS, part_window, programme_day};
use crate::stamp::Stamp;
use crate::timetable::{Facilitator, Item, Offer, Space};

#[derive(db::FromRow)]
pub(crate) struct EventRow {
    pub(crate) start_time: Stamp,
    pub(crate) end_time: Stamp,
    pub(crate) publication_time: Option<Stamp>,
    pub(crate) require_space: bool,
    pub(crate) auto_confirm: bool,
}

/// The event's dates and the toggles placing reads, the sphere's default filling in for
/// an event that leaves `require_session_space` unset.
pub(crate) async fn event_row(event_id: i64) -> laravel::Result<Option<EventRow>> {
    db::query!(
        "SELECT e.start_time AS start_time, e.end_time AS end_time, e.publication_time AS publication_time,
                COALESCE(e.require_session_space, s.require_session_space) AS require_space,
                e.auto_confirm_sessions AS auto_confirm
           FROM event e JOIN sphere s ON s.id = e.sphere_id WHERE e.id = {event_id}"
    )
    .select_one_as()
    .await
}

#[derive(db::FromRow)]
pub(super) struct SpaceRow {
    pub(super) id: i64,
    pub(super) name: String,
    pub(super) capacity: Option<i64>,
    pub(super) parent_id: Option<i64>,
    programme_order: i64,
}

pub(crate) async fn load_spaces(event_id: i64) -> laravel::Result<Vec<Space>> {
    let rows: Vec<SpaceRow> = db::query!(
        r#"SELECT id, name, capacity, parent_id, programme_order FROM space
            WHERE event_id = {event_id} ORDER BY "order", name, id"#
    )
    .select_as()
    .await?;
    Ok(rows
        .into_iter()
        .map(|row| Space {
            id: row.id,
            name: row.name,
            capacity: row.capacity,
            parent_id: row.parent_id,
            programme_order: row.programme_order,
        })
        .collect())
}

#[derive(db::FromRow)]
pub(super) struct ItemRow {
    pub(super) session_id: i64,
    pub(super) title: String,
    pub(super) presenter: String,
    pub(super) participants_limit: i64,
    pub(super) confirmed: bool,
    pub(super) space_id: Option<i64>,
    pub(super) start_time: Stamp,
    pub(super) end_time: Stamp,
}

/// Which placed sessions `load_items` reads: a track's, or some facilitators'.
#[derive(Default)]
pub(crate) struct ItemScope<'a> {
    pub(crate) track: Option<i64>,
    pub(crate) facilitators: &'a [i64],
}

/// Django's `AgendaItemRepository.list_by_event` / `list_by_track`.
pub(crate) async fn load_items(event_id: i64, scope: &ItemScope<'_>) -> laravel::Result<Vec<Item>> {
    let track = scope.track;
    let by_facilitator = !scope.facilitators.is_empty();
    let facilitators = crate::dialect::id_list(scope.facilitators);
    let rows: Vec<ItemRow> = db::query!(
        "SELECT a.session_id AS session_id, s.title AS title, s.facilitator_name AS presenter,
                s.participants_limit AS participants_limit,
                s.schedule_confirmed AS confirmed, a.space_id AS space_id,
                a.start_time AS start_time, a.end_time AS end_time
           FROM agenda_item a JOIN session s ON s.id = a.session_id
          WHERE s.event_id = {event_id} AND s.deleted_at IS NULL
            AND ({track} IS NULL OR EXISTS (SELECT 1 FROM session_tracks st
                  WHERE st.session_id = s.id AND st.track_id = {track}))
            AND (NOT {by_facilitator} OR EXISTS (SELECT 1 FROM session_facilitators sf
                  WHERE sf.session_id = s.id
                    AND sf.facilitator_id IN ({...facilitators})))
          ORDER BY a.start_time, a.id"
    )
    .select_as()
    .await?;
    Ok(rows
        .into_iter()
        .filter_map(|row| {
            let start = parse_stored(&row.start_time)?;
            let end = parse_stored(&row.end_time)?;
            Some(Item {
                // NOTE: the placed length, as Django's `session_duration_minutes`: the block's
                // label and a drag keep what the grid shows, not the proposal's declared length.
                minutes: start.duration_until(end).as_mins(),
                start,
                end,
                session_id: row.session_id,
                title: row.title,
                presenter: row.presenter,
                participants_limit: row.participants_limit,
                confirmed: row.confirmed,
                space_id: row.space_id,
            })
        })
        .collect())
}

#[derive(db::FromRow)]
pub(super) struct FacilitatorRow {
    pub(super) session_id: i64,
    pub(super) id: i64,
    pub(super) name: String,
    collective: bool,
}

pub(super) async fn load_facilitators(event_id: i64) -> laravel::Result<HashMap<i64, Vec<Facilitator>>> {
    let rows: Vec<FacilitatorRow> = db::query!(
        "SELECT sf.session_id AS session_id, f.id AS id, f.display_name AS name, f.is_collective AS collective
           FROM session_facilitators sf
           JOIN facilitator f ON f.id = sf.facilitator_id
           JOIN session s ON s.id = sf.session_id
          WHERE s.event_id = {event_id} AND f.deleted_at IS NULL
          ORDER BY sf.id"
    )
    .select_as()
    .await?;
    let mut by_session: HashMap<i64, Vec<Facilitator>> = HashMap::new();
    for row in rows {
        by_session.entry(row.session_id).or_default().push(Facilitator {
            id: row.id,
            name: row.name,
            collective: row.collective,
        });
    }
    Ok(by_session)
}

/// One offered time as the detail pane, the drop hint and the problems page read it.
pub(crate) struct Offered {
    pub(crate) offer: Offer,
    pub(crate) opens: Timestamp,
    pub(crate) closes: Timestamp,
    pub(crate) label: String,
}

#[derive(db::FromRow)]
pub(super) struct PartRow {
    pub(super) session_id: i64,
    pub(super) day: Date,
    pub(super) part: String,
}

#[derive(db::FromRow)]
pub(super) struct SlotRow {
    pub(super) session_id: i64,
    pub(super) start_time: Stamp,
    pub(super) end_time: Stamp,
}

pub(super) fn offered_part(context: &Context, row: &PartRow) -> Option<Offered> {
    let day = row.day;
    let (part, _, opens, closes) = DAY_PARTS.iter().find(|(part, ..)| *part == row.part)?;
    let (opens, closes) = part_window(day, *opens, *closes, &context.zone)?;
    Some(Offered {
        offer: Offer::Part { day, part },
        opens,
        closes,
        label: format!("{} {}", day_label(context, day, "l, M j"), context.locale.t(part)),
    })
}

pub(super) fn offered_slot(context: &Context, row: &SlotRow) -> Option<Offered> {
    let (start, end) = (parse_stored(&row.start_time)?, parse_stored(&row.end_time)?);
    let local = |at: Timestamp| dates::render(context.locale, &at.to_zoned_datetime(context.zone.clone()), "H:i");
    Some(Offered {
        offer: Offer::Slot { start, end },
        opens: start,
        closes: end,
        label: format!(
            "{} {}–{}",
            day_label(context, programme_day(start, &context.zone), "l, M j"),
            local(start),
            local(end)
        ),
    })
}

/// The times each session of the event offered, earliest first; `session` narrows it to one.
pub(crate) async fn load_offers(
    context: &Context,
    event_id: i64,
    session: Option<i64>,
) -> laravel::Result<HashMap<i64, Vec<Offered>>> {
    let parts: Vec<PartRow> = db::query!(
        "SELECT v.session_id AS session_id, v.day AS day, v.part AS part
           FROM session_availability v JOIN session s ON s.id = v.session_id
          WHERE s.event_id = {event_id} AND ({session} IS NULL OR s.id = {session})"
    )
    .select_as()
    .await?;
    let slots: Vec<SlotRow> = db::query!(
        "SELECT st.session_id AS session_id, t.start_time AS start_time, t.end_time AS end_time
           FROM session_time_slots st JOIN time_slot t ON t.id = st.timeslot_id
           JOIN session s ON s.id = st.session_id
          WHERE s.event_id = {event_id} AND ({session} IS NULL OR s.id = {session})"
    )
    .select_as()
    .await?;
    let mut by_session: HashMap<i64, Vec<Offered>> = HashMap::new();
    for (session_id, offered) in parts
        .iter()
        .filter_map(|row| Some((row.session_id, offered_part(context, row)?)))
        .chain(
            slots
                .iter()
                .filter_map(|row| Some((row.session_id, offered_slot(context, row)?))),
        )
    {
        by_session.entry(session_id).or_default().push(offered);
    }
    for offers in by_session.values_mut() {
        offers.sort_by_key(|offered| offered.opens);
    }
    Ok(by_session)
}

pub(crate) fn day_label(context: &Context, day: Date, format: &str) -> String {
    day.at(12, 0, 0, 0)
        .to_zoned_datetime(context.zone.clone())
        .map_or_default(|at| dates::render(context.locale, &at, format))
}
