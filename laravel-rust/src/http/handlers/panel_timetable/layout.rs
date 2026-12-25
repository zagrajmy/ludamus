//! The grid: days, rooms, columns and blocks.

use std::collections::{HashMap, HashSet};

use laravel::db;
use laravel::prelude::*;
use laravel::time::civil::Date;
use laravel::time::tz::TimeZone;
use laravel::time::{SignedDuration, Timestamp, ZonedDateTime};
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::{Context, parse_stored};
use crate::http::handlers::panel_timetable::load::{
    EventRow, ItemScope, day_label, event_row, load_items, load_spaces,
};
use crate::http::handlers::panel_timetable::warnings::{Warnings, warnings};
use crate::http::handlers::panel_timetable::{ISO_WITH_OFFSET, Query};
use crate::http::panel::{Named, Panel};
use crate::timetable::{self, Hours, Item, Moment, ROOM_PAGE_SIZE, Space};

/// Django's `SessionPositionState` as the block's tone.
#[derive(Clone, Copy, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, rename = "TimetableBlockState")]
pub(super) enum BlockState {
    Normal,
    SlotViolation,
    Conflict,
}

/// One session drawn in a column of one day.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableBlock")]
pub(super) struct Block {
    pub(super) session_id: i64,
    pub(super) title: String,
    pub(super) presenter: String,
    // The session's real length; a block crossing midnight is drawn clipped.
    pub(super) duration: i64,
    start_minutes: i64,
    pub(super) duration_minutes: i64,
    pub(super) participants_limit: i64,
    pub(super) confirmed: bool,
    lane_start: f64,
    lane_width: f64,
    state: BlockState,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableRoom")]
pub(super) struct Room {
    pub(super) id: i64,
    pub(super) name: String,
    pub(super) capacity: Option<i64>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableColumn")]
pub(super) struct Column {
    // None is the "No space" column.
    pub(super) room: Option<Room>,
    blocks: Vec<Block>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableTimeLabel")]
pub(super) struct TimeLabel {
    offset: i64,
    pub(super) label: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableGridDay")]
pub(super) struct GridDay {
    pub(super) date: String,
    pub(super) title: String,
    event_start: String,
    total_minutes: i64,
    time_labels: Vec<TimeLabel>,
    columns: Vec<Column>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableGroup")]
pub(super) struct Group {
    pub(super) name: String,
    span: usize,
}

/// Django's `TimetableGridDTO`, as the page draws it.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableGrid")]
pub(crate) struct Grid {
    days: Vec<GridDay>,
    groups: Vec<Group>,
    columns_per_day: usize,
    slot_minutes: i64,
    snap_minutes: i64,
    pub(super) page: usize,
    total_pages: usize,
    total_spaces: usize,
    first_space_number: usize,
    last_space_number: usize,
    extend_before_hours: i64,
    extend_after_hours: i64,
    can_extend_before: bool,
    can_extend_after: bool,
    pub(super) dates: Vec<DateOption>,
    // "all", or the ISO date shown.
    pub(super) date: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableDate")]
pub(super) struct DateOption {
    pub(super) value: String,
    pub(super) label: String,
}

pub(super) async fn track_space_ids(track: i64) -> laravel::Result<HashSet<i64>> {
    let rows: Vec<Named> = db::query!("SELECT space_id AS id, '' AS name FROM track_spaces WHERE track_id = {track}")
        .select_as()
        .await?;
    Ok(rows.into_iter().map(|row| row.id).collect())
}

pub(super) fn moment(at: Timestamp, zone: &TimeZone) -> Moment {
    let local = at.to_zoned_datetime(zone.clone());
    Moment {
        date: local.date(),
        minutes: i64::from(local.hour())
            .saturating_mul(60)
            .saturating_add(i64::from(local.minute())),
    }
}

/// The local instant `minutes` after `day`'s midnight, on the wall clock.
pub(super) fn wall(day: Date, minutes: i64, zone: &TimeZone) -> Option<ZonedDateTime> {
    day.at(0, 0, 0, 0)
        .checked_add(SignedDuration::from_mins(minutes))
        .ok()?
        .to_zoned_datetime(zone.clone())
        .ok()
}

/// Django's `event_opening_hours` for the event's dates and what is placed.
pub(crate) fn hours_of(event: &EventRow, items: &[Item], zone: &TimeZone, extend: (i64, i64)) -> Option<Hours> {
    let (start, end) = (parse_stored(&event.start_time)?, parse_stored(&event.end_time)?);
    let occupied: Vec<(Moment, i64)> = items
        .iter()
        .map(|item| (moment(item.start, zone), item.start.duration_until(item.end).as_mins()))
        .collect();
    Some(timetable::opening_hours(
        (moment(start, zone), moment(end, zone)),
        &occupied,
        extend,
    ))
}

/// Django's `_day_range`: the day's window on the wall clock.
pub(crate) fn day_range(day: Date, span: (i64, i64), zone: &TimeZone) -> Option<(ZonedDateTime, ZonedDateTime)> {
    Some((wall(day, span.0, zone)?, wall(day, span.1, zone)?))
}

pub(super) struct DayInput<'a> {
    pub(super) day: Date,
    rooms: &'a [&'a Space],
    spaceless: bool,
    pub(super) items: &'a [Item],
    states: &'a HashMap<i64, BlockState>,
}

pub(super) fn column(room: Option<&Space>, input: &DayInput<'_>, window: (Timestamp, Timestamp), total: i64) -> Column {
    let space_id = room.map(|room| room.id);
    let mut placed: Vec<&Item> = input
        .items
        .iter()
        .filter(|item| item.space_id == space_id && item.start < window.1 && item.end > window.0)
        .collect();
    placed.sort_by_key(|item| item.start);
    let spans: Vec<(i64, i64)> = placed
        .iter()
        .map(|item| {
            (
                window.0.duration_until(item.start).as_mins(),
                window.0.duration_until(item.end).as_mins(),
            )
        })
        .collect();
    let blocks = timetable::positions(&spans, total)
        .into_iter()
        .filter_map(|position| {
            let item = placed.get(position.index)?;
            Some(Block {
                session_id: item.session_id,
                title: item.title.clone(),
                presenter: item.presenter.clone(),
                duration: item.minutes,
                start_minutes: position.start_minutes,
                duration_minutes: position.duration_minutes,
                participants_limit: item.participants_limit,
                confirmed: item.confirmed,
                lane_start: position.lane_start,
                lane_width: position.lane_width,
                state: input
                    .states
                    .get(&item.session_id)
                    .copied()
                    .unwrap_or(BlockState::Normal),
            })
        })
        .collect();
    Column {
        room: room.map(|room| Room {
            id: room.id,
            name: room.name.clone(),
            capacity: room.capacity,
        }),
        blocks,
    }
}

pub(super) fn grid_day(context: &Context, input: &DayInput<'_>, span: (i64, i64)) -> Option<GridDay> {
    let (start, end) = day_range(input.day, span, &context.zone)?;
    let window = (start.timestamp(), end.timestamp());
    let total = window.0.duration_until(window.1).as_mins();
    let mut columns: Vec<Column> = input
        .rooms
        .iter()
        .map(|room| column(Some(room), input, window, total))
        .collect();
    if input.spaceless {
        columns.push(column(None, input, window, total));
    }
    let labels = (0..=total.div_euclid(timetable::SLOT_MINUTES))
        .filter_map(|index| {
            let offset = index.saturating_mul(timetable::SLOT_MINUTES);
            let at = start.checked_add(SignedDuration::from_mins(offset)).ok()?;
            Some(TimeLabel {
                offset,
                label: at.strftime("%H:%M").to_string(),
            })
        })
        .collect();
    Some(GridDay {
        date: input.day.to_string(),
        title: day_label(context, input.day, "l, M j"),
        event_start: start.strftime(ISO_WITH_OFFSET).to_string(),
        total_minutes: total,
        time_labels: labels,
        columns,
    })
}

pub(super) fn groups(rooms: &[&Space], spaces: &[Space], spaceless: bool) -> Vec<Group> {
    let mut groups: Vec<(Option<i64>, Group)> = Vec::new();
    for room in rooms {
        match groups.last_mut() {
            Some((parent, group)) if *parent == room.parent_id => group.span = group.span.saturating_add(1),
            _ => {
                let name = room
                    .parent_id
                    .and_then(|parent| spaces.iter().find(|space| space.id == parent))
                    .map_or_default(|parent| parent.name.clone());
                groups.push((room.parent_id, Group { name, span: 1 }));
            }
        }
    }
    if spaceless {
        groups.push((
            None,
            Group {
                name: String::new(),
                span: 1,
            },
        ));
    }
    groups.into_iter().map(|(_, group)| group).collect()
}

pub(super) fn states(warnings: &Warnings) -> HashMap<i64, BlockState> {
    let mut states: HashMap<i64, BlockState> = warnings
        .violations
        .iter()
        .map(|violation| (violation.session_id, BlockState::SlotViolation))
        .collect();
    states.extend(warnings.clashing.iter().map(|id| (*id, BlockState::Conflict)));
    states
}

/// The rooms on this page of the grid, after the track and room filters.
pub(super) struct Rooms<'a> {
    shown: Vec<&'a Space>,
    pub(super) page: usize,
    total_pages: usize,
    total: usize,
    first: usize,
}

pub(super) fn page_of(leaves: Vec<&Space>, requested: usize) -> Rooms<'_> {
    let total = leaves.len();
    let total_pages = total.div_ceil(ROOM_PAGE_SIZE).max(1);
    let page = requested.clamp(1, total_pages);
    let skip = page.saturating_sub(1).saturating_mul(ROOM_PAGE_SIZE);
    Rooms {
        shown: leaves.into_iter().skip(skip).take(ROOM_PAGE_SIZE).collect(),
        page,
        total_pages,
        total,
        first: skip.saturating_add(1),
    }
}

pub(super) async fn rooms_for<'a>(
    spaces: &'a [Space],
    track: Option<i64>,
    query: &Query,
) -> laravel::Result<Rooms<'a>> {
    let walked = timetable::walk(spaces);
    let mut leaves = timetable::leaves(&walked);
    if let Some(track) = track {
        let allowed = track_space_ids(track).await?;
        leaves.retain(|space| allowed.contains(&space.id));
    }
    if !query.spaces.is_empty() {
        // NOTE: only this event's tree can match, so a foreign id narrows to nothing.
        let kept = timetable::within_selected(&walked, &query.spaces);
        leaves.retain(|space| kept.contains(&space.id));
    }
    Ok(page_of(leaves, query.room_page))
}

pub(super) fn date_choice(dates: &[Date], raw: &str) -> Option<Date> {
    if raw.is_empty() || raw == "all" {
        return None;
    }
    match raw.parse::<Date>() {
        Ok(day) if dates.contains(&day) => Some(day),
        Ok(_) => dates.first().copied(),
        Err(_) => None,
    }
}

/// Django's `TimetableService.build_grid`, with its warnings and the full space list for the room filter.
pub(crate) async fn build_grid(
    panel: &Panel,
    query: &Query,
    track: Option<i64>,
) -> laravel::Result<(Grid, Warnings, Vec<Space>)> {
    let context = &panel.context;
    let event_id = panel.event.id;
    let event = event_row(event_id).await?.or_abort(404)?;
    let spaces = load_spaces(event_id).await?;
    let rooms = rooms_for(&spaces, track, query).await?;
    let all = load_items(event_id, &ItemScope::default()).await?;
    let hours = hours_of(&event, &all, &context.zone, (query.earlier, query.later)).or_abort(500)?;
    let warnings = warnings(context, event_id, track, &all, &spaces).await?;
    let shown = if query.facilitators.is_empty() {
        all.clone()
    } else {
        load_items(
            event_id,
            &ItemScope {
                track: None,
                facilitators: &query.facilitators,
            },
        )
        .await?
    };
    let spaceless = query.spaces.is_empty() && (!event.require_space || all.iter().any(|item| item.space_id.is_none()));
    let chosen = date_choice(&hours.dates, &query.date);
    let block_states = states(&warnings);
    let days: Vec<GridDay> = hours
        .dates
        .iter()
        .filter(|day| chosen.is_none_or(|chosen| chosen == **day))
        .filter_map(|day| {
            let input = DayInput {
                day: *day,
                rooms: &rooms.shown,
                spaceless,
                items: &shown,
                states: &block_states,
            };
            grid_day(context, &input, hours.span)
        })
        .collect();
    let grid = Grid {
        groups: groups(&rooms.shown, &spaces, spaceless),
        columns_per_day: rooms.shown.len().saturating_add(usize::from(spaceless)),
        slot_minutes: timetable::SLOT_MINUTES,
        snap_minutes: timetable::SNAP_MINUTES,
        page: rooms.page,
        total_pages: rooms.total_pages,
        total_spaces: rooms.total,
        first_space_number: rooms.first,
        last_space_number: rooms.first.saturating_add(rooms.shown.len()).saturating_sub(1),
        extend_before_hours: query.earlier,
        extend_after_hours: query.later,
        can_extend_before: hours.span.0 > 0,
        can_extend_after: hours.span.1 < 24 * 60,
        dates: hours
            .dates
            .iter()
            .map(|day| DateOption {
                value: day.to_string(),
                label: day_label(context, *day, "D, M j"),
            })
            .collect(),
        date: chosen.map_or_else(|| "all".to_owned(), |day| day.to_string()),
        days,
    };
    Ok((grid, warnings, spaces))
}
