//! Django's `mills/printing.py`: the printable documents of the public print page, assembled
//! from the event's publicly scheduled sessions. The timetable draws an idle room as an empty
//! column; door cards are for participants and list only rooms and hours that hold a session.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use laravel::time::civil::Date;
use laravel::time::tz::TimeZone;
use laravel::time::{Timestamp, ZonedDateTime};
use serde::Serialize;
use ts_rs::TS;

use crate::dates;
use crate::http::context::Locale;

/// Django's `MAX_TIMETABLE_SPACES_PER_PAGE`.
const TIMETABLE_SPACES_PER_SHEET: usize = 4;
/// Django's `MAX_TIMETABLE_ROWS_PER_PAGE`: counts stand in for printed height.
const TIMETABLE_ROWS_PER_SHEET: usize = 11;
/// Django's `MAX_DOOR_CARD_ENTRIES_PER_SHEET`.
const DOOR_CARD_ENTRIES_PER_SHEET: usize = 12;
/// Django's `MAX_SESSION_LIST_ROWS_PER_SHEET`.
const SESSION_LIST_ROWS_PER_SHEET: usize = 15;
/// Django's `MAX_SESSION_LIST_DESCRIBED_ROWS_PER_SHEET`: descriptions fill a sheet sooner.
const SESSION_LIST_DESCRIBED_ROWS_PER_SHEET: usize = 6;

/// One publicly scheduled session as the documents read it.
#[derive(Debug, Clone)]
pub(crate) struct Item {
    pub(crate) id: i64,
    pub(crate) start: Timestamp,
    pub(crate) end: Timestamp,
    pub(crate) space_id: Option<i64>,
    pub(crate) space_name: String,
    pub(crate) title: String,
    pub(crate) description: String,
    pub(crate) presenter: String,
}

/// One node of the event's space tree.
#[derive(Debug, Clone)]
pub(crate) struct Space {
    pub(crate) id: i64,
    pub(crate) name: String,
    pub(crate) parent_id: Option<i64>,
    pub(crate) order: i64,
    pub(crate) programme_order: i64,
    pub(crate) capacity: Option<i64>,
}

/// Formats instants the way Django's `date` and `time` filters print them, in the event's zone.
pub(crate) struct Clock {
    pub(crate) locale: Locale,
    pub(crate) zone: TimeZone,
}

impl Clock {
    pub(crate) fn local(&self, at: Timestamp) -> ZonedDateTime {
        at.to_zoned_datetime(self.zone.clone())
    }

    pub(crate) fn day(&self, at: Timestamp) -> Date {
        self.local(at).date()
    }

    pub(crate) fn format(&self, at: Timestamp, format: &str) -> String {
        dates::render(self.locale, &self.local(at), format)
    }

    fn span(&self, start: Timestamp, end: Timestamp) -> String {
        format!("{}–{}", self.format(start, "H:i"), self.format(end, "H:i"))
    }

    fn day_label(&self, day: Date, format: &str) -> String {
        day.at(12, 0, 0, 0)
            .to_zoned_datetime(self.zone.clone())
            .map_or_else(|_| day.to_string(), |at| dates::render(self.locale, &at, format))
    }
}

/// A sheet's place in the run of sheets one room or day takes.
#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct SheetNumber {
    pub(crate) index: i64,
    pub(crate) count: i64,
}

fn count(items: usize) -> i64 {
    i64::try_from(items).unwrap_or(i64::MAX)
}

fn sheet_number(index: usize, sheets: usize) -> SheetNumber {
    SheetNumber {
        index: count(index.saturating_add(1)),
        count: count(sheets),
    }
}

/// Django's `_even_chunks`: as few sheets as the cap allows, filled evenly, so thirteen rows
/// under a cap of twelve print as 7 + 6.
fn even_chunks<T>(values: Vec<T>, cap: usize) -> Vec<Vec<T>> {
    let cap = cap.max(1);
    let sheets = values.len().div_ceil(cap).max(1);
    let size = values.len().div_ceil(sheets).max(1);
    let mut chunks: Vec<Vec<T>> = Vec::new();
    for value in values {
        match chunks.last_mut() {
            Some(chunk) if chunk.len() < size => chunk.push(value),
            _ => chunks.push(vec![value]),
        }
    }
    chunks
}

/// The bookable rooms: the tree's leaves, in programme order.
fn leaves(spaces: &[Space]) -> Vec<&Space> {
    let parents: HashSet<i64> = spaces.iter().filter_map(|space| space.parent_id).collect();
    let mut rooms: Vec<&Space> = spaces.iter().filter(|space| !parents.contains(&space.id)).collect();
    rooms.sort_by(|left, right| space_order(left).cmp(&space_order(right)));
    rooms
}

const fn space_order(space: &Space) -> (i64, &str, i64) {
    (space.programme_order, space.name.as_str(), space.id)
}

/// Which of the event's sessions and rooms a document covers.
pub(crate) struct Selection<'a> {
    pub(crate) spaces: &'a [Space],
    /// Leaf ids under the chosen scope node; `None` for the whole event.
    pub(crate) scope: Option<&'a HashSet<i64>>,
    /// The chosen track's rooms; `None` when the document is not scoped to a track.
    pub(crate) track_spaces: Option<&'a HashSet<i64>>,
    /// The requested window; `None` leaves the whole event.
    pub(crate) window: Option<(Timestamp, Timestamp)>,
}

impl Selection<'_> {
    /// Django's `_scoped_spaces`.
    fn rooms(&self) -> Vec<&Space> {
        leaves(self.spaces)
            .into_iter()
            .filter(|space| self.track_spaces.is_none_or(|ids| ids.contains(&space.id)))
            .filter(|space| self.scope.is_none_or(|ids| ids.contains(&space.id)))
            .collect()
    }

    /// Touching ends do not overlap: a slot ending at 12:00 shares no instant with the next.
    fn in_window<'b>(&self, items: &'b [Item]) -> Vec<&'b Item> {
        items
            .iter()
            .filter(|item| {
                self.window
                    .is_none_or(|(start, end)| item.start < end && item.end > start)
            })
            .collect()
    }
}

fn by_space<'a>(items: &[&'a Item]) -> HashMap<Option<i64>, Vec<&'a Item>> {
    let mut grouped: HashMap<Option<i64>, Vec<&'a Item>> = HashMap::new();
    for item in items {
        grouped.entry(item.space_id).or_default().push(item);
    }
    for list in grouped.values_mut() {
        list.sort_by_key(|item| item.start);
    }
    grouped
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct PrintEntry {
    pub(crate) time: String,
    pub(crate) title: String,
    pub(crate) presenter: String,
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct DoorCard {
    pub(crate) space_name: String,
    pub(crate) capacity: Option<i64>,
    pub(crate) day: String,
    pub(crate) entries: Vec<PrintEntry>,
    pub(crate) sheet: SheetNumber,
}

/// Django's `build_door_cards`: a sheet per room and day, a numbered run for a busy day.
pub(crate) fn door_cards(clock: &Clock, selection: &Selection<'_>, items: &[Item]) -> Vec<DoorCard> {
    let grouped = by_space(&selection.in_window(items));
    let mut cards = Vec::new();
    for space in selection.rooms() {
        let mut days: BTreeMap<Date, Vec<&Item>> = BTreeMap::new();
        for item in grouped.get(&Some(space.id)).into_iter().flatten() {
            days.entry(clock.day(item.start)).or_default().push(item);
        }
        for (day, mut entries) in days {
            entries.sort_by_key(|item| item.start);
            let sheets = even_chunks(entries, DOOR_CARD_ENTRIES_PER_SHEET);
            let total = sheets.len();
            for (index, sheet) in sheets.into_iter().enumerate() {
                cards.push(DoorCard {
                    space_name: space.name.clone(),
                    capacity: space.capacity,
                    day: clock.day_label(day, "l, j E"),
                    entries: sheet
                        .into_iter()
                        .map(|item| PrintEntry {
                            time: clock.span(item.start, item.end),
                            title: item.title.clone(),
                            presenter: item.presenter.clone(),
                        })
                        .collect(),
                    sheet: sheet_number(index, total),
                });
            }
        }
    }
    cards
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct DescribedSession {
    pub(crate) time: String,
    pub(crate) title: String,
    pub(crate) presenter: String,
    pub(crate) description: String,
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct AreaSpace {
    pub(crate) space_name: String,
    pub(crate) capacity: Option<i64>,
    pub(crate) sessions: Vec<DescribedSession>,
}

/// Django's `build_area_schedule`: per-room pages over a time range with full descriptions.
/// Returns the rooms and the range they cover, which an unrequested range widens to every
/// session listed.
pub(crate) fn area_schedule(
    clock: &Clock,
    selection: &Selection<'_>,
    items: &[Item],
    event: (Timestamp, Timestamp),
) -> (Vec<AreaSpace>, String) {
    let (mut range_start, mut range_end) = selection.window.unwrap_or(event);
    let grouped = by_space(&selection.in_window(items));
    let mut spaces = Vec::new();
    for space in selection.rooms() {
        let listed = grouped.get(&Some(space.id)).map_or(&[][..], Vec::as_slice);
        if selection.window.is_none() {
            for item in listed {
                range_start = range_start.min(item.start);
                range_end = range_end.max(item.end);
            }
        }
        spaces.push(AreaSpace {
            space_name: space.name.clone(),
            capacity: space.capacity,
            sessions: listed
                .iter()
                .map(|item| DescribedSession {
                    time: clock.span(item.start, item.end),
                    title: item.title.clone(),
                    presenter: item.presenter.clone(),
                    description: item.description.clone(),
                })
                .collect(),
        });
    }
    let range = if clock.day(range_start) == clock.day(range_end) {
        format!(
            "{}–{}",
            clock.format(range_start, "l, j E Y H:i"),
            clock.format(range_end, "H:i")
        )
    } else {
        format!(
            "{}–{}",
            clock.format(range_start, "j E Y H:i"),
            clock.format(range_end, "j E Y H:i")
        )
    };
    (spaces, range)
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct ListedSession {
    pub(crate) time: String,
    pub(crate) title: String,
    pub(crate) presenter: String,
    pub(crate) description: String,
    pub(crate) space_name: String,
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct SessionListSheet {
    pub(crate) day: String,
    pub(crate) sessions: Vec<ListedSession>,
    pub(crate) sheet: SheetNumber,
}

/// Django's `build_session_list`: the whole programme in time order with the room, a sheet
/// per day or a numbered run for a busy one. At one time, sessions without a room follow
/// those in rooms.
pub(crate) fn session_list(
    clock: &Clock,
    spaces: &[Space],
    items: &[Item],
    descriptions: bool,
) -> Vec<SessionListSheet> {
    let order: HashMap<i64, (i64, &str, i64)> = spaces.iter().map(|space| (space.id, space_order(space))).collect();
    let fallback = count(order.len());
    let mut sorted: Vec<&Item> = items.iter().collect();
    sorted.sort_by_cached_key(|listed| {
        let key = |item: &'_ Item| -> (bool, (i64, String, i64)) {
            item.space_id.map_or((true, (0, String::new(), 0)), |space_id| {
                (
                    false,
                    order.get(&space_id).map_or_else(
                        || (fallback, item.space_name.clone(), space_id),
                        |(rank, name, id)| (*rank, (*name).to_owned(), *id),
                    ),
                )
            })
        };
        (listed.start, key(listed))
    });
    let mut days: Vec<(Date, Vec<&Item>)> = Vec::new();
    for item in sorted {
        let day = clock.day(item.start);
        match days.iter_mut().find(|(known, _)| *known == day) {
            Some((_, list)) => list.push(item),
            None => days.push((day, vec![item])),
        }
    }
    let cap = if descriptions {
        SESSION_LIST_DESCRIBED_ROWS_PER_SHEET
    } else {
        SESSION_LIST_ROWS_PER_SHEET
    };
    let mut pages = Vec::new();
    for (day, list) in days {
        let sheets = even_chunks(list, cap);
        let total = sheets.len();
        for (index, sheet) in sheets.into_iter().enumerate() {
            pages.push(SessionListSheet {
                day: clock.day_label(day, "l, j E Y"),
                sessions: sheet
                    .into_iter()
                    .map(|item| ListedSession {
                        time: clock.span(item.start, item.end),
                        title: item.title.clone(),
                        presenter: item.presenter.clone(),
                        description: item.description.clone(),
                        space_name: item.space_name.clone(),
                    })
                    .collect(),
                sheet: sheet_number(index, total),
            });
        }
    }
    pages
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct GridRow {
    pub(crate) time: String,
    // The row's share of an hour's height, never zero, which would swallow the row.
    pub(crate) minutes: i64,
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct GridTile {
    pub(crate) title: String,
    pub(crate) presenter: String,
    pub(crate) time: String,
    // 1-based column, row and the number of rows the tile covers.
    pub(crate) col: i64,
    pub(crate) row: i64,
    pub(crate) span: i64,
    pub(crate) lane: i64,
    pub(crate) lanes: i64,
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct TimetableSheet {
    pub(crate) day: String,
    // A room's name, or null for a lane of sessions without one.
    pub(crate) space_names: Vec<Option<String>>,
    pub(crate) space_range_name: Option<String>,
    pub(crate) rows: Vec<GridRow>,
    pub(crate) tiles: Vec<GridTile>,
    pub(crate) sheet: SheetNumber,
}

/// A room's sessions, or a lane of sessions without a room (named `None`).
type Column<'a> = (Option<String>, Vec<&'a Item>);

/// Django's `_spaceless_lanes`: each lane takes the next session that starts once its last one
/// has ended, so tiles sharing a column never paint over each other.
fn lanes_of<'a>(items: &[&'a Item]) -> Vec<Vec<&'a Item>> {
    let mut sorted = items.to_vec();
    sorted.sort_by_key(|item| (item.start, item.end));
    let mut lanes: Vec<Vec<&'a Item>> = Vec::new();
    for item in sorted {
        let free = lanes
            .iter_mut()
            .find(|lane| lane.last().is_some_and(|last| last.end <= item.start));
        match free {
            Some(lane) => lane.push(item),
            None => lanes.push(vec![item]),
        }
    }
    lanes
}

/// Django's `_lanes_in_column`: each run of overlapping sessions splits its tile width only
/// between its own lanes, so a session clear of every other keeps the full column.
fn lanes_in_column(items: &[&Item]) -> HashMap<i64, (i64, i64)> {
    let mut sorted = items.to_vec();
    sorted.sort_by(|left, right| {
        (left.start, left.end, left.title.to_lowercase(), left.id).cmp(&(
            right.start,
            right.end,
            right.title.to_lowercase(),
            right.id,
        ))
    });
    let mut groups: Vec<Vec<&Item>> = Vec::new();
    let mut group_end = Timestamp::UNIX_EPOCH;
    for item in sorted {
        match groups.last_mut() {
            Some(group) if item.start < group_end => {
                group.push(item);
                group_end = group_end.max(item.end);
            }
            _ => {
                groups.push(vec![item]);
                group_end = item.end;
            }
        }
    }
    let mut assigned = HashMap::new();
    for group in groups {
        let lanes = lanes_of(&group);
        let total = count(lanes.len());
        for (index, lane) in lanes.iter().enumerate() {
            for item in lane {
                assigned.insert(item.id, (count(index), total));
            }
        }
    }
    assigned
}

fn space_range_name(names: &[Option<String>]) -> Option<String> {
    let labelled: Vec<&String> = names.iter().flatten().collect();
    let (first, last) = (labelled.first()?, labelled.last()?);
    if names.len() <= 1 {
        return None;
    }
    Some(if first == last {
        (*first).clone()
    } else {
        format!("{first} - {last}")
    })
}

/// Instants are compared as timestamps: on the night the clocks go back, two equal wall
/// times are an hour apart.
fn row_minutes(start: Timestamp, end: Timestamp) -> i64 {
    let seconds = end.duration_since(start).as_secs();
    seconds.saturating_add(30).div_euclid(60).max(1)
}

/// Django's `_timetable_pages`: the day's sessions in these columns, rows being the stretches
/// between the instants the programme changes, so a session is one tile spanning exactly the
/// rows it covers; a session across a sheet break is cut into a tile on each sheet.
fn timetable_sheets(clock: &Clock, day: Date, columns: &[Column<'_>]) -> Vec<TimetableSheet> {
    let mut col: HashMap<i64, i64> = HashMap::new();
    let mut lanes: HashMap<i64, (i64, i64)> = HashMap::new();
    let mut items: Vec<&Item> = Vec::new();
    for (index, (_, column_items)) in columns.iter().enumerate() {
        for item in column_items {
            col.insert(item.id, count(index.saturating_add(1)));
            items.push(item);
        }
        lanes.extend(lanes_in_column(column_items));
    }
    let instants: BTreeSet<Timestamp> = items.iter().flat_map(|item| [item.start, item.end]).collect();
    let ordered: Vec<Timestamp> = instants.into_iter().collect();
    let rows: Vec<(Timestamp, Timestamp)> = ordered
        .windows(2)
        .filter_map(|pair| Some((*pair.first()?, *pair.get(1)?)))
        .collect();
    if rows.is_empty() {
        return Vec::new();
    }
    let space_names: Vec<Option<String>> = columns.iter().map(|(name, _)| name.clone()).collect();
    let sheets = even_chunks(rows, TIMETABLE_ROWS_PER_SHEET);
    let total = sheets.len();
    let mut pages = Vec::new();
    for (index, sheet_rows) in sheets.into_iter().enumerate() {
        let (Some(first), Some(last)) = (sheet_rows.first().map(|row| row.0), sheet_rows.last().map(|row| row.1))
        else {
            continue;
        };
        let line: HashMap<Timestamp, i64> = sheet_rows
            .iter()
            .map(|row| row.0)
            .chain([last])
            .enumerate()
            .map(|(number, at)| (at, count(number.saturating_add(1))))
            .collect();
        let mut tiles: Vec<GridTile> = items
            .iter()
            .filter(|item| item.start < last && item.end > first)
            .map(|item| {
                let row = line.get(&item.start.max(first)).copied().unwrap_or(1);
                let end_line = line.get(&item.end.min(last)).copied().unwrap_or(row);
                let (lane_index, lane_count) = lanes.get(&item.id).copied().unwrap_or((0, 1));
                GridTile {
                    title: item.title.clone(),
                    presenter: item.presenter.clone(),
                    time: clock.span(item.start, item.end),
                    col: col.get(&item.id).copied().unwrap_or(1),
                    row,
                    span: end_line.saturating_sub(row),
                    lane: lane_index,
                    lanes: lane_count,
                }
            })
            .collect();
        tiles.sort_by_key(|tile| (tile.row, tile.col));
        pages.push(TimetableSheet {
            day: clock.day_label(day, "l, j E Y"),
            space_names: space_names.clone(),
            space_range_name: space_range_name(&space_names),
            rows: sheet_rows
                .iter()
                .map(|(start, end)| GridRow {
                    time: clock.format(*start, "H:i"),
                    minutes: row_minutes(*start, *end),
                })
                .collect(),
            tiles,
            sheet: sheet_number(index, total),
        });
    }
    pages
}

/// Django's `build_timetable`: a sheet per day and run of four columns that holds anything. A
/// sheet scoped to rooms leaves sessions without a room off.
pub(crate) fn timetable(clock: &Clock, selection: &Selection<'_>, items: &[Item]) -> Vec<TimetableSheet> {
    let rooms = selection.rooms();
    let room_ids: HashSet<i64> = rooms.iter().map(|space| space.id).collect();
    let mut days: BTreeMap<Date, Vec<&Item>> = BTreeMap::new();
    for item in selection.in_window(items) {
        let listed = item
            .space_id
            .map_or_else(|| selection.scope.is_none(), |space_id| room_ids.contains(&space_id));
        if listed {
            days.entry(clock.day(item.start)).or_default().push(item);
        }
    }
    let mut pages = Vec::new();
    for (day, day_items) in days {
        let grouped = by_space(&day_items);
        let mut columns: Vec<Column<'_>> = rooms
            .iter()
            .map(|space| {
                (
                    Some(space.name.clone()),
                    grouped.get(&Some(space.id)).cloned().unwrap_or_default(),
                )
            })
            .collect();
        let spaceless = grouped.get(&None).map_or(&[][..], Vec::as_slice);
        columns.extend(lanes_of(spaceless).into_iter().map(|lane| (None, lane)));
        for chunk in columns.chunks(TIMETABLE_SPACES_PER_SHEET) {
            pages.extend(timetable_sheets(clock, day, chunk));
        }
    }
    pages
}

/// One node a print can be scoped to, labelled by its path from the root.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct ScopeOption {
    pub(crate) id: i64,
    pub(crate) name: String,
}

fn children_of(spaces: &[Space], parent: Option<i64>) -> Vec<&Space> {
    let mut children: Vec<&Space> = spaces.iter().filter(|space| space.parent_id == parent).collect();
    children.sort_by(|left, right| (left.order, &left.name).cmp(&(right.order, &right.name)));
    children
}

/// Django's `list_print_scopes`: every node of the tree, depth first, as "a > b > c".
pub(crate) fn scope_options(spaces: &[Space]) -> Vec<ScopeOption> {
    fn walk(spaces: &[Space], node: &Space, prefix: &str, depth: usize, out: &mut Vec<ScopeOption>) {
        let path = if prefix.is_empty() {
            node.name.clone()
        } else {
            format!("{prefix} > {}", node.name)
        };
        out.push(ScopeOption {
            id: node.id,
            name: path.clone(),
        });
        // NOTE: the tree is a few levels deep; the bound only guards a cycle in bad data.
        if depth < 16 {
            for child in children_of(spaces, Some(node.id)) {
                walk(spaces, child, &path, depth.saturating_add(1), out);
            }
        }
    }
    let mut out = Vec::new();
    for root in children_of(spaces, None) {
        walk(spaces, root, "", 0, &mut out);
    }
    out
}

/// Django's `resolve_scope`: the leaf rooms beneath a node (a leaf is its own) and its path,
/// or `None` for a node that is not in this event's tree.
pub(crate) fn resolve_scope(spaces: &[Space], scope_id: i64) -> Option<(HashSet<i64>, String)> {
    let name = scope_options(spaces)
        .into_iter()
        .find(|option| option.id == scope_id)?
        .name;
    let mut leaves = HashSet::new();
    let mut frontier = vec![scope_id];
    let mut seen = HashSet::new();
    while let Some(id) = frontier.pop() {
        if !seen.insert(id) {
            continue;
        }
        let children: Vec<i64> = spaces
            .iter()
            .filter(|space| space.parent_id == Some(id))
            .map(|space| space.id)
            .collect();
        if children.is_empty() {
            leaves.insert(id);
        }
        frontier.extend(children);
    }
    Some((leaves, name))
}
