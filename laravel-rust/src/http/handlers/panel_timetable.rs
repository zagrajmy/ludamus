//! The schedule tab (Django's `TimetablePageView` and the parts it refreshes): the grid of
//! rooms by hours with every placed session drawn in its room, the sessions left to
//! assign, one session's details, the conflict panel, and the facilitator filter's search.
//! The page script places, moves and takes sessions off through `panel_timetable_writes`.
//! Every id the query names is read within the URL's event.

use std::collections::{HashMap, HashSet};

use laravel::db;
use laravel::http::Json;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::time::civil::Date;
use laravel::time::tz::TimeZone;
use laravel::time::{SignedDuration, Timestamp, ZonedDateTime};
use serde::Serialize;
use ts_rs::TS;

use crate::dates;
use crate::http::context::{Context, parse_stored};
use crate::http::handlers::accept::duration_minutes;
use crate::http::handlers::panel_proposals::{TrackOption, selected_track, track_options};
use crate::http::handlers::propose::{DAY_PARTS, part_window, programme_day};
use crate::http::panel::{Named, Panel, panel, query_pairs, query_value};
use crate::stamp::Stamp;
use crate::timetable::{self, Clash, ClashKind, Facilitator, Hours, Item, Moment, Offer, ROOM_PAGE_SIZE, Scene, Space};

/// Django's `UNSCHEDULED_LIST_LIMIT`.
const UNSCHEDULED_LIMIT: usize = 20;
const FACILITATOR_OPTION_LIMIT: usize = 25;
const MAX_EXTEND_HOURS: i64 = 12;
const PROGRAMME_DAY_STARTS_AT_HOUR: i8 = 6;
const ISO_WITH_OFFSET: &str = "%Y-%m-%dT%H:%M:%S%:z";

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
struct SpaceRow {
    id: i64,
    name: String,
    capacity: Option<i64>,
    parent_id: Option<i64>,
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
struct ItemRow {
    session_id: i64,
    title: String,
    presenter: String,
    participants_limit: i64,
    confirmed: bool,
    space_id: Option<i64>,
    start_time: Stamp,
    end_time: Stamp,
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
struct FacilitatorRow {
    session_id: i64,
    id: i64,
    name: String,
    collective: bool,
}

async fn load_facilitators(event_id: i64) -> laravel::Result<HashMap<i64, Vec<Facilitator>>> {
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

fn offered_part(context: &Context, row: &PartRow) -> Option<Offered> {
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

fn offered_slot(context: &Context, row: &SlotRow) -> Option<Offered> {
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

/// Django's `part_of`: the named part of its programme day an instant falls in.
fn part_of(at: &ZonedDateTime) -> &'static str {
    let hour = at.hour();
    let hour = if hour < PROGRAMME_DAY_STARTS_AT_HOUR {
        hour.saturating_add(24)
    } else {
        hour
    };
    DAY_PARTS
        .iter()
        .find(|(_, _, opens, closes)| *opens <= hour && hour < *closes)
        .map_or("night", |(part, ..)| part)
}

/// Django's `ConflictSeverity` and `ConflictType` together, as the panel draws them.
#[derive(Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, rename = "TimetableConflictKind")]
pub(crate) enum ConflictKind {
    SpaceOverlap,
    CapacityExceeded,
    FacilitatorOverlap,
}

/// Django's `ConflictDTO`, with the other track named for a facilitator clash.
#[derive(Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableConflict")]
pub(crate) struct Conflict {
    kind: ConflictKind,
    subject_id: i64,
    subject_title: String,
    other_title: String,
    capacity: i64,
    limit: i64,
    facilitator: String,
    track: Option<String>,
    managers: Vec<String>,
}

/// Django's `OfferedTimeViolationDTO`, worded for the problems page.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableViolation")]
pub(crate) struct Violation {
    session_id: i64,
    title: String,
    scheduled: String,
    offered: Vec<String>,
    track: Option<String>,
    managers: Vec<String>,
}

#[derive(db::FromRow)]
struct TrackNameRow {
    session_id: i64,
    track_id: i64,
    name: String,
}

#[derive(db::FromRow)]
struct ManagerRow {
    track_id: i64,
    name: String,
}

/// Django's `_foreign_track_attribution`: the first other track by name of each session,
/// with its managers, so organizers know whom to talk to.
struct Attribution(HashMap<i64, (String, Vec<String>)>);

impl Attribution {
    async fn load(event_id: i64, current: Option<i64>) -> laravel::Result<Self> {
        let tracks: Vec<TrackNameRow> = db::query!(
            "SELECT st.session_id AS session_id, t.id AS track_id, t.name AS name
               FROM session_tracks st JOIN track t ON t.id = st.track_id
              WHERE t.event_id = {event_id} AND ({current} IS NULL OR t.id <> {current})
              ORDER BY t.name, t.id"
        )
        .select_as()
        .await?;
        let managers: Vec<ManagerRow> = db::query!(
            "SELECT tm.track_id AS track_id, u.name AS name
               FROM track_managers tm JOIN track t ON t.id = tm.track_id JOIN \"user\" u ON u.id = tm.user_id
              WHERE t.event_id = {event_id} ORDER BY u.name, u.id"
        )
        .select_as()
        .await?;
        let mut named: HashMap<i64, (String, Vec<String>)> = HashMap::new();
        for row in tracks {
            named.entry(row.session_id).or_insert_with(|| {
                let manager_names = managers
                    .iter()
                    .filter(|manager| manager.track_id == row.track_id)
                    .map(|manager| manager.name.clone())
                    .collect();
                (row.name.clone(), manager_names)
            });
        }
        Ok(Self(named))
    }

    fn of(&self, session_id: i64) -> (Option<String>, Vec<String>) {
        self.0.get(&session_id).map_or((None, Vec::new()), |(name, managers)| {
            (Some(name.clone()), managers.clone())
        })
    }
}

impl Conflict {
    pub(crate) const fn kind(&self) -> ConflictKind {
        self.kind
    }
}

fn conflict(clash: Clash, attribution: &Attribution) -> Conflict {
    let kind = match clash.kind {
        ClashKind::SpaceOverlap => ConflictKind::SpaceOverlap,
        ClashKind::CapacityExceeded => ConflictKind::CapacityExceeded,
        ClashKind::FacilitatorOverlap => ConflictKind::FacilitatorOverlap,
    };
    let (track, managers) = if kind == ConflictKind::FacilitatorOverlap {
        attribution.of(clash.other_id)
    } else {
        (None, Vec::new())
    };
    Conflict {
        kind,
        subject_id: clash.subject_id,
        subject_title: clash.subject_title,
        other_title: clash.other_title,
        capacity: clash.capacity,
        limit: clash.limit,
        facilitator: clash.facilitator,
        track,
        managers,
    }
}

/// What the grid and the problems page warn about: clashes, and sessions placed outside
/// the times they offered, both judged over the whole event.
pub(crate) struct Warnings {
    pub(crate) conflicts: Vec<Conflict>,
    pub(crate) violations: Vec<Violation>,
    clashing: HashSet<i64>,
}

impl Warnings {
    /// Both ends of every clash.
    pub(crate) const fn clashing(&self) -> &HashSet<i64> {
        &self.clashing
    }
}

/// Django's `ConflictDetectionService.list_grid_warnings`: `track` narrows the subjects,
/// never what they are checked against.
pub(crate) async fn warnings(
    context: &Context,
    event_id: i64,
    track: Option<i64>,
    items: &[Item],
    spaces: &[Space],
) -> laravel::Result<Warnings> {
    let facilitators = load_facilitators(event_id).await?;
    let scene = Scene {
        items,
        spaces,
        facilitators: &facilitators,
    };
    let subjects = match track {
        Some(_) => {
            load_items(
                event_id,
                &ItemScope {
                    track,
                    facilitators: &[],
                },
            )
            .await?
        }
        None => items.to_vec(),
    };
    let clashes = timetable::clashes(&subjects, &scene);
    let clashing = timetable::clashing_ids(&clashes);
    let attribution = Attribution::load(event_id, track).await?;
    let conflicts = clashes.into_iter().map(|clash| conflict(clash, &attribution)).collect();
    let violations = violations(context, event_id, &subjects, &attribution).await?;
    Ok(Warnings {
        conflicts,
        violations,
        clashing,
    })
}

async fn violations(
    context: &Context,
    event_id: i64,
    subjects: &[Item],
    attribution: &Attribution,
) -> laravel::Result<Vec<Violation>> {
    let offers = load_offers(context, event_id, None).await?;
    let mut found = Vec::new();
    for item in subjects {
        let Some(offered) = offers.get(&item.session_id).filter(|offered| !offered.is_empty()) else {
            continue;
        };
        let local = item.start.to_zoned_datetime(context.zone.clone());
        let placed = (programme_day(item.start, &context.zone), part_of(&local));
        let kinds: Vec<Offer> = offered.iter().map(|offered| offered.offer.clone()).collect();
        if timetable::honours_offer(item, placed, &kinds) {
            continue;
        }
        let (track, managers) = attribution.of(item.session_id);
        let end = item.end.to_zoned_datetime(context.zone.clone());
        found.push(Violation {
            session_id: item.session_id,
            title: item.title.clone(),
            scheduled: context
                .locale
                .t("Scheduled: %(start)s – %(end)s")
                .replace("%(start)s", &dates::render(context.locale, &local, "D, M j H:i"))
                .replace("%(end)s", &dates::render(context.locale, &end, "H:i")),
            offered: offered.iter().map(|offered| offered.label.clone()).collect(),
            track,
            managers,
        });
    }
    Ok(found)
}

/// Django's `SessionPositionState` as the block's tone.
#[derive(Clone, Copy, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, rename = "TimetableBlockState")]
enum BlockState {
    Normal,
    SlotViolation,
    Conflict,
}

/// One session drawn in a column of one day.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableBlock")]
struct Block {
    session_id: i64,
    title: String,
    presenter: String,
    // The session's real length; a block crossing midnight is drawn clipped.
    duration: i64,
    start_minutes: i64,
    duration_minutes: i64,
    participants_limit: i64,
    confirmed: bool,
    lane_start: f64,
    lane_width: f64,
    state: BlockState,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableRoom")]
struct Room {
    id: i64,
    name: String,
    capacity: Option<i64>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableColumn")]
struct Column {
    // None is the "No space" column.
    room: Option<Room>,
    blocks: Vec<Block>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableTimeLabel")]
struct TimeLabel {
    offset: i64,
    label: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableGridDay")]
struct GridDay {
    date: String,
    title: String,
    event_start: String,
    total_minutes: i64,
    time_labels: Vec<TimeLabel>,
    columns: Vec<Column>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableGroup")]
struct Group {
    name: String,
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
    page: usize,
    total_pages: usize,
    total_spaces: usize,
    first_space_number: usize,
    last_space_number: usize,
    extend_before_hours: i64,
    extend_after_hours: i64,
    can_extend_before: bool,
    can_extend_after: bool,
    dates: Vec<DateOption>,
    // "all", or the ISO date shown.
    date: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableDate")]
struct DateOption {
    value: String,
    label: String,
}

/// What the schedule's query string asks for, Django's GET keys.
pub(crate) struct Query {
    track_requested: Option<String>,
    date: String,
    room_page: usize,
    spaces: HashSet<i64>,
    facilitators: Vec<i64>,
    earlier: i64,
    later: i64,
    category: Option<i64>,
    max_duration: Option<i64>,
    search: String,
}

fn ids(pairs: &[(String, String)], key: &str) -> Vec<i64> {
    let mut found: Vec<i64> = pairs
        .iter()
        .filter(|(name, _)| name == key)
        .filter_map(|(_, value)| value.trim().parse::<i64>().ok())
        .collect();
    found.sort_unstable();
    found.dedup();
    found
}

fn extend_hours(pairs: &[(String, String)], key: &str) -> i64 {
    query_value(pairs, key)
        .parse::<i64>()
        .unwrap_or(0)
        .clamp(0, MAX_EXTEND_HOURS)
}

impl Query {
    pub(crate) fn read(context: &Context) -> Self {
        let pairs = query_pairs(context.query.as_deref());
        let positive = |key: &str| query_value(&pairs, key).parse::<i64>().ok().filter(|id| *id > 0);
        Self {
            track_requested: pairs
                .iter()
                .rev()
                .find(|(name, _)| name == "track")
                .map(|(_, value)| value.clone()),
            date: query_value(&pairs, "date"),
            room_page: query_value(&pairs, "room_page").parse::<usize>().unwrap_or(1),
            spaces: ids(&pairs, "space").into_iter().collect(),
            facilitators: ids(&pairs, "facilitator"),
            earlier: extend_hours(&pairs, "earlier"),
            later: extend_hours(&pairs, "later"),
            category: positive("category"),
            max_duration: positive("max_duration"),
            search: query_value(&pairs, "search"),
        }
    }
}

/// The event's tracks for the switcher and the one the query (or the manager's only
/// track) selects; a track of another event is a 404.
async fn tracks(panel: &Panel, query: &Query) -> laravel::Result<(Vec<TrackOption>, Option<i64>)> {
    let tracks = track_options(panel.event.id, panel.user_id).await?;
    let selected = selected_track(query.track_requested.as_deref(), &tracks)?;
    Ok((tracks, selected))
}

async fn track_space_ids(track: i64) -> laravel::Result<HashSet<i64>> {
    let rows: Vec<Named> = db::query!("SELECT space_id AS id, '' AS name FROM track_spaces WHERE track_id = {track}")
        .select_as()
        .await?;
    Ok(rows.into_iter().map(|row| row.id).collect())
}

fn moment(at: Timestamp, zone: &TimeZone) -> Moment {
    let local = at.to_zoned_datetime(zone.clone());
    Moment {
        date: local.date(),
        minutes: i64::from(local.hour())
            .saturating_mul(60)
            .saturating_add(i64::from(local.minute())),
    }
}

/// The local instant `minutes` after `day`'s midnight, on the wall clock.
fn wall(day: Date, minutes: i64, zone: &TimeZone) -> Option<ZonedDateTime> {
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

struct DayInput<'a> {
    day: Date,
    rooms: &'a [&'a Space],
    spaceless: bool,
    items: &'a [Item],
    states: &'a HashMap<i64, BlockState>,
}

fn column(room: Option<&Space>, input: &DayInput<'_>, window: (Timestamp, Timestamp), total: i64) -> Column {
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

fn grid_day(context: &Context, input: &DayInput<'_>, span: (i64, i64)) -> Option<GridDay> {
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

fn groups(rooms: &[&Space], spaces: &[Space], spaceless: bool) -> Vec<Group> {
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

fn states(warnings: &Warnings) -> HashMap<i64, BlockState> {
    let mut states: HashMap<i64, BlockState> = warnings
        .violations
        .iter()
        .map(|violation| (violation.session_id, BlockState::SlotViolation))
        .collect();
    states.extend(warnings.clashing.iter().map(|id| (*id, BlockState::Conflict)));
    states
}

/// The rooms on this page of the grid, after the track and room filters.
struct Rooms<'a> {
    shown: Vec<&'a Space>,
    page: usize,
    total_pages: usize,
    total: usize,
    first: usize,
}

fn page_of(leaves: Vec<&Space>, requested: usize) -> Rooms<'_> {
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

async fn rooms_for<'a>(spaces: &'a [Space], track: Option<i64>, query: &Query) -> laravel::Result<Rooms<'a>> {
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

fn date_choice(dates: &[Date], raw: &str) -> Option<Date> {
    if raw.is_empty() || raw == "all" {
        return None;
    }
    match raw.parse::<Date>() {
        Ok(day) if dates.contains(&day) => Some(day),
        Ok(_) => dates.first().copied(),
        Err(_) => None,
    }
}

/// Django's `TimetableService.build_grid`, with the warnings it marks the blocks by.
pub(crate) async fn build_grid(panel: &Panel, query: &Query, track: Option<i64>) -> laravel::Result<(Grid, Warnings)> {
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
    Ok((grid, warnings))
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "MultiselectOption")]
pub(crate) struct MultiselectOption {
    value: i64,
    label: String,
    depth: usize,
    meta: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableFilters")]
struct Filters {
    tracks: Vec<TrackOption>,
    track: Option<i64>,
    spaces: Vec<MultiselectOption>,
    picked_spaces: Vec<i64>,
    facilitators: Vec<MultiselectOption>,
    picked_facilitators: Vec<i64>,
    categories: Vec<Named>,
    category: Option<i64>,
    max_duration: Option<i64>,
    search: String,
    room_page: usize,
    // Django's `_print_url`: the public print page preset to this view's track and day.
    print_url: String,
}

#[derive(db::FromRow)]
struct FacilitatorOptionRow {
    id: i64,
    display_name: String,
}

/// Django's `FacilitatorPanelService.filter_options`: the already-picked people always,
/// and the event's others whose name matches the search, up to the limit.
async fn facilitator_options(
    event_id: i64,
    search: &str,
    pinned: &[i64],
) -> laravel::Result<(Vec<MultiselectOption>, bool)> {
    let pinned_json = crate::dialect::id_list(pinned);
    let pattern = format!("%{search}%");
    let searched = !search.is_empty();
    let rows: Vec<FacilitatorOptionRow> = db::query!(
        "SELECT id, display_name FROM facilitator
          WHERE event_id = {event_id} AND deleted_at IS NULL
            AND (id IN ({...pinned_json})
                 OR ({searched} AND LOWER(display_name) LIKE LOWER({pattern})))
          ORDER BY display_name, id"
    )
    .select_as()
    .await?;
    let limit = FACILITATOR_OPTION_LIMIT.max(pinned.len());
    let has_more = rows.len() > limit;
    Ok((
        rows.into_iter()
            .take(limit)
            .map(|row| MultiselectOption {
                value: row.id,
                label: row.display_name,
                depth: 0,
                meta: String::new(),
            })
            .collect(),
        has_more,
    ))
}

async fn categories(event_id: i64) -> laravel::Result<Vec<Named>> {
    db::query!("SELECT id, name FROM proposal_category WHERE event_id = {event_id} ORDER BY name, id")
        .select_as()
        .await
}

/// Django's `_print_url`: an active track prints that track, a picked day prints that day.
async fn print_url(panel: &Panel, track: Option<i64>, date: &str) -> laravel::Result<String> {
    let event_id = panel.event.id;
    let mut params = Vec::new();
    if let Some(track) = track {
        let slug: Option<Named> =
            db::query!("SELECT id, slug AS name FROM track WHERE id = {track} AND event_id = {event_id} LIMIT 1")
                .select_one_as()
                .await?;
        if let Some(slug) = slug {
            params.push(format!("material=track-timetable&track={}", slug.name));
        }
    }
    if date != "all" {
        params.push(format!("start={date}T00%3A00&hours=24"));
    }
    let base = format!("/event/{}/print/", panel.event.slug);
    Ok(if params.is_empty() {
        base
    } else {
        format!("{base}?{}", params.join("&"))
    })
}

/// The schedule tab.
pub(crate) async fn show(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let query = Query::read(&panel.context);
    let (tracks, track) = tracks(&panel, &query).await?;
    let (grid, warnings) = build_grid(&panel, &query, track).await?;
    let event_id = panel.event.id;
    let spaces = load_spaces(event_id).await?;
    let space_options = timetable::walk(&spaces)
        .into_iter()
        .map(|(space, depth)| MultiselectOption {
            value: space.id,
            label: space.name.clone(),
            depth,
            meta: String::new(),
        })
        .collect();
    let (facilitators, _) = facilitator_options(event_id, "", &query.facilitators).await?;
    let mut picked_spaces: Vec<i64> = query.spaces.iter().copied().collect();
    picked_spaces.sort_unstable();
    let filters = Filters {
        tracks,
        track,
        spaces: space_options,
        picked_spaces,
        facilitators,
        picked_facilitators: query.facilitators.clone(),
        categories: categories(event_id).await?,
        category: query.category,
        max_duration: query.max_duration,
        search: query.search.clone(),
        room_page: grid.page,
        print_url: print_url(&panel, track, &grid.date).await?,
    };
    let conflicts = warnings.conflicts;
    panel.set_title("Schedule");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/Timetable", props! { shell, chrome, grid, conflicts, filters }).into_response())
}

/// The grid, refreshed after a change or a page of rooms.
pub(crate) async fn grid(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let query = Query::read(&panel.context);
    let (_, track) = tracks(&panel, &query).await?;
    let (grid, _) = build_grid(&panel, &query, track).await?;
    Ok(Json(grid).into_response())
}

/// The conflict panel, refreshed after a change: the selected track's clashes.
pub(crate) async fn conflicts(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let query = Query::read(&panel.context);
    let (_, track) = tracks(&panel, &query).await?;
    let event_id = panel.event.id;
    let spaces = load_spaces(event_id).await?;
    let all = load_items(event_id, &ItemScope::default()).await?;
    let found = warnings(&panel.context, event_id, track, &all, &spaces).await?;
    Ok(Json(found.conflicts).into_response())
}

#[derive(db::FromRow)]
struct UnscheduledRow {
    id: i64,
    title: String,
    facilitator_name: String,
    category: String,
    duration: String,
    participants_limit: i64,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableUnscheduled")]
struct Unscheduled {
    id: i64,
    title: String,
    facilitator: String,
    category: String,
    minutes: i64,
    participants_limit: i64,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableSessionList")]
struct SessionList {
    sessions: Vec<Unscheduled>,
    has_more: bool,
    limit: usize,
}

/// Django's `SessionRepository.list_unscheduled_by_event`: accepted, not placed, narrowed by
/// the track, the day offered, the category, the facilitators and the search.
async fn unscheduled(event_id: i64, query: &Query, track: Option<i64>) -> laravel::Result<SessionList> {
    let category = query.category;
    let day = query.date.parse::<Date>().ok();
    let by_facilitator = !query.facilitators.is_empty();
    let facilitators = crate::dialect::id_list(&query.facilitators);
    let searched = !query.search.is_empty();
    let pattern = format!("%{}%", query.search);
    let rows: Vec<UnscheduledRow> = db::query!(
        "SELECT s.id AS id, s.title AS title, s.facilitator_name AS facilitator_name,
                COALESCE(c.name, '') AS category, s.duration AS duration,
                s.participants_limit AS participants_limit
           FROM session s LEFT JOIN proposal_category c ON c.id = s.category_id
          WHERE s.event_id = {event_id} AND s.status = 'accepted' AND s.deleted_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM agenda_item a WHERE a.session_id = s.id)
            AND ({track} IS NULL OR EXISTS (SELECT 1 FROM session_tracks st
                  WHERE st.session_id = s.id AND st.track_id = {track}))
            AND ({day} IS NULL OR NOT EXISTS (SELECT 1 FROM session_availability v WHERE v.session_id = s.id)
                 OR EXISTS (SELECT 1 FROM session_availability v WHERE v.session_id = s.id AND v.day = {day}))
            AND ({category} IS NULL OR s.category_id = {category})
            AND (NOT {by_facilitator} OR EXISTS (SELECT 1 FROM session_facilitators sf
                  WHERE sf.session_id = s.id
                    AND sf.facilitator_id IN ({...facilitators})))
            AND (NOT {searched} OR LOWER(s.title) LIKE LOWER({pattern}) OR LOWER(s.facilitator_name) LIKE LOWER({pattern}))
          ORDER BY s.title, s.id"
    )
    .select_as()
    .await?;
    let mut fitting = rows
        .into_iter()
        .map(|row| Unscheduled {
            minutes: duration_minutes(&row.duration),
            id: row.id,
            title: row.title,
            facilitator: row.facilitator_name,
            category: row.category,
            participants_limit: row.participants_limit,
        })
        .filter(|session| query.max_duration.is_none_or(|most| session.minutes <= most));
    let sessions: Vec<Unscheduled> = fitting.by_ref().take(UNSCHEDULED_LIMIT).collect();
    Ok(SessionList {
        sessions,
        has_more: fitting.next().is_some(),
        limit: UNSCHEDULED_LIMIT,
    })
}

/// The sessions left to assign.
pub(crate) async fn sessions(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let query = Query::read(&panel.context);
    let (_, track) = tracks(&panel, &query).await?;
    Ok(Json(unscheduled(panel.event.id, &query, track).await?).into_response())
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableFacilitatorOptions")]
struct FacilitatorOptions {
    options: Vec<MultiselectOption>,
    has_more: bool,
    searched: bool,
}

/// The facilitator filter's rows for a search, the picked ones kept.
pub(crate) async fn facilitators(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let pairs = query_pairs(panel.context.query.as_deref());
    let search = query_value(&pairs, "q");
    let (options, has_more) = facilitator_options(panel.event.id, &search, &ids(&pairs, "facilitator")).await?;
    Ok(Json(FacilitatorOptions {
        options,
        has_more,
        searched: !search.is_empty(),
    })
    .into_response())
}

#[derive(db::FromRow)]
struct DetailRow {
    title: String,
    description: String,
    duration: String,
    participants_limit: i64,
    min_age: i64,
    confirmed: bool,
    start_time: Option<Stamp>,
    end_time: Option<Stamp>,
    space_name: Option<String>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetablePlacement")]
struct Placement {
    time: String,
    room: Option<String>,
    confirmed: bool,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableWindow")]
struct Window {
    start: String,
    end: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableSessionDetail")]
struct Detail {
    id: i64,
    title: String,
    description: String,
    facilitators: Vec<String>,
    minutes: i64,
    participants_limit: i64,
    min_age: i64,
    placement: Option<Placement>,
    availability: Vec<Window>,
    offered: Vec<String>,
}

fn placement(context: &Context, row: &DetailRow) -> Option<Placement> {
    let (start, end) = (
        context.local(row.start_time.as_deref()?)?,
        context.local(row.end_time.as_deref()?)?,
    );
    Some(Placement {
        time: format!(
            "{} – {}",
            dates::render(context.locale, &start, "H:i"),
            dates::render(context.locale, &end, "H:i")
        ),
        room: row.space_name.clone(),
        confirmed: row.confirmed,
    })
}

/// One session's details, for the left pane.
pub(crate) async fn session(
    Params((slug, session_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let event_id = panel.event.id;
    let row: DetailRow = db::query!(
        "SELECT s.title AS title, s.description AS description, s.duration AS duration,
                s.participants_limit AS participants_limit, s.min_age AS min_age,
                s.schedule_confirmed AS confirmed, a.start_time AS start_time, a.end_time AS end_time,
                sp.name AS space_name
           FROM session s
           LEFT JOIN agenda_item a ON a.session_id = s.id
           LEFT JOIN space sp ON sp.id = a.space_id
          WHERE s.id = {session_id} AND s.event_id = {event_id} AND s.deleted_at IS NULL"
    )
    .select_one_as()
    .await?
    .or_abort(404)?;
    let facilitators: Vec<Named> = db::query!(
        "SELECT f.id AS id, f.display_name AS name FROM session_facilitators sf
           JOIN facilitator f ON f.id = sf.facilitator_id
          WHERE sf.session_id = {session_id} ORDER BY sf.id"
    )
    .select_as()
    .await?;
    let offers = load_offers(&panel.context, event_id, Some(session_id))
        .await?
        .remove(&session_id)
        .unwrap_or_default();
    let iso = |at: Timestamp| {
        at.to_zoned_datetime(panel.context.zone.clone())
            .strftime(ISO_WITH_OFFSET)
            .to_string()
    };
    Ok(Json(Detail {
        id: session_id,
        placement: placement(&panel.context, &row),
        minutes: duration_minutes(&row.duration),
        title: row.title,
        description: row.description,
        facilitators: facilitators.into_iter().map(|facilitator| facilitator.name).collect(),
        participants_limit: row.participants_limit,
        min_age: row.min_age,
        availability: offers
            .iter()
            .map(|offered| Window {
                start: iso(offered.opens),
                end: iso(offered.closes),
            })
            .collect(),
        offered: offers.into_iter().map(|offered| offered.label).collect(),
    })
    .into_response())
}
