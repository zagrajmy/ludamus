//! The schedule's other tabs: the activity log with its Revert on each session's latest
//! change (Django's `TimetableLogPageView`), the organizer overview of hours to fill, room
//! occupancy and track progress (`TimetableOverviewPageView`), and the problems page of
//! every clash and every session placed outside the times it offered
//! (`TimetableProblemsPageView`).

use std::collections::{HashMap, HashSet};

use laravel::db;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::time::SignedDuration;
use serde::Serialize;
use ts_rs::TS;

use crate::dates;
use crate::http::handlers::panel_timetable::{
    Conflict, ItemScope, day_label, day_range, event_row, hours_of, load_items, load_spaces, warnings,
};
use crate::http::panel::{Named, panel, query_pairs, query_value};
use crate::stamp::Stamp;
use crate::timetable::{self, Hours, Item, SLOT_MINUTES, Space};

/// Django's `ScheduleChangeAction`.
#[derive(Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, rename = "TimetableLogAction")]
enum Action {
    Assign,
    Unassign,
    Revert,
    Other,
}

#[derive(db::FromRow)]
struct LogRow {
    id: i64,
    action: String,
    creation_time: Stamp,
    user_name: Option<String>,
    session_title: String,
    old_space: Option<String>,
    new_space: Option<String>,
    old_start_time: Option<Stamp>,
    new_start_time: Option<Stamp>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableLogEntry")]
struct Entry {
    id: i64,
    time: String,
    user: String,
    action: Action,
    session: String,
    change: String,
    revertible: bool,
}

fn change(context: &crate::http::context::Context, row: &LogRow) -> String {
    let at = |stored: Option<&Stamp>| {
        stored
            .and_then(|stored| context.local(stored))
            .map_or_default(|at| format!(" ({})", dates::render(context.locale, &at, "H:i")))
    };
    match (&row.old_space, &row.new_space) {
        (Some(old), Some(new)) => format!("{old} → {new}"),
        (None, Some(new)) => format!("→ {new}{}", at(row.new_start_time.as_ref())),
        (Some(old), None) => format!("{old}{} →", at(row.old_start_time.as_ref())),
        (None, None) => String::new(),
    }
}

/// The schedule's activity log, newest first, narrowed to one room on request.
pub(crate) async fn log(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let event_id = panel.event.id;
    let pairs = query_pairs(panel.context.query.as_deref());
    let space = query_value(&pairs, "space").parse::<i64>().ok();
    let rows: Vec<LogRow> = db::query!(
        "SELECT l.id AS id, l.action AS action, l.creation_time AS creation_time,
                NULLIF(u.name, '') AS user_name, s.title AS session_title,
                os.name AS old_space, ns.name AS new_space,
                l.old_start_time AS old_start_time, l.new_start_time AS new_start_time
           FROM schedule_change_log l
           JOIN session s ON s.id = l.session_id
           LEFT JOIN \"user\" u ON u.id = l.user_id
           LEFT JOIN space os ON os.id = l.old_space_id
           LEFT JOIN space ns ON ns.id = l.new_space_id
          WHERE l.event_id = {event_id}
            AND ({space} IS NULL OR l.old_space_id = {space} OR l.new_space_id = {space})
          ORDER BY l.creation_time DESC, l.id DESC"
    )
    .select_as()
    .await?;
    let latest: Vec<Named> = db::query!(
        "SELECT MAX(id) AS id, '' AS name FROM schedule_change_log WHERE event_id = {event_id} GROUP BY session_id"
    )
    .select_as()
    .await?;
    let latest: HashSet<i64> = latest.into_iter().map(|row| row.id).collect();
    let context = &panel.context;
    let entries: Vec<Entry> = rows
        .iter()
        .map(|row| {
            let action = match row.action.as_str() {
                "assign" => Action::Assign,
                "unassign" => Action::Unassign,
                "revert" => Action::Revert,
                _ => Action::Other,
            };
            Entry {
                id: row.id,
                time: context
                    .local(&row.creation_time)
                    .map_or_default(|at| dates::render(context.locale, &at, "d.m H:i:s")),
                user: row.user_name.clone().unwrap_or_else(|| "—".to_owned()),
                revertible: latest.contains(&row.id) && matches!(action, Action::Assign | Action::Unassign),
                action,
                session: row.session_title.clone(),
                change: change(context, row),
            }
        })
        .collect();
    let spaces: Vec<Named> =
        db::query!(r#"SELECT id, name FROM space WHERE event_id = {event_id} ORDER BY "order", name, id"#)
            .select_as()
            .await?;
    panel.set_title("Activity Log");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/TimetableLog", props! { shell, chrome, entries, spaces, space }).into_response())
}

/// Django's `CapacityHoursDTO`, rounded to a tenth as Django rounds it.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableCapacity")]
struct Capacity {
    room_count: usize,
    total: f64,
    scheduled: f64,
    to_fill: f64,
    filled_pct: i64,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, rename = "TimetableHeatCell")]
enum Cell {
    Empty,
    Scheduled,
    Conflict,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableHeatRow")]
struct HeatRow {
    time: String,
    cells: Vec<Cell>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableHeatDay")]
struct HeatDay {
    title: String,
    rows: Vec<HeatRow>,
}

#[derive(db::FromRow)]
struct TrackCountRow {
    id: i64,
    name: String,
    pending: i64,
    accepted: i64,
    scheduled: i64,
    on_hold: i64,
    rejected: i64,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableTrackProgress")]
struct TrackProgress {
    id: i64,
    name: String,
    managers: Vec<String>,
    scheduled: i64,
    active: i64,
    unassigned: i64,
    pending: i64,
    rejected: i64,
    on_hold: i64,
    progress_pct: i64,
}

fn tenth(value: f64) -> f64 {
    (value * 10.0).round() / 10.0
}

fn percent(part: i64, whole: i64) -> i64 {
    if whole == 0 {
        return 0;
    }
    // NOTE: rounded half up; Python's round() takes a half to even, which no count here hits.
    part.saturating_mul(200)
        .saturating_add(whole)
        .checked_div(whole.saturating_mul(2))
        .unwrap_or_default()
        .max(0)
}

/// Django's `TimetableOverviewService.track_progress`: progress against the active pool,
/// pending and accepted alike.
async fn track_progress(event_id: i64) -> laravel::Result<Vec<TrackProgress>> {
    let rows: Vec<TrackCountRow> = db::query!(
        "SELECT t.id AS id, t.name AS name,
                COUNT(DISTINCT CASE WHEN s.status = 'pending' THEN s.id END) AS pending,
                COUNT(DISTINCT CASE WHEN s.status = 'accepted' THEN s.id END) AS accepted,
                COUNT(DISTINCT CASE WHEN s.status = 'accepted' AND a.id IS NOT NULL THEN s.id END) AS scheduled,
                COUNT(DISTINCT CASE WHEN s.status = 'on_hold' THEN s.id END) AS on_hold,
                COUNT(DISTINCT CASE WHEN s.status = 'rejected' THEN s.id END) AS rejected
           FROM track t
           LEFT JOIN session_tracks st ON st.track_id = t.id
           LEFT JOIN session s ON s.id = st.session_id AND s.deleted_at IS NULL
           LEFT JOIN agenda_item a ON a.session_id = s.id
          WHERE t.event_id = {event_id}
          GROUP BY t.id, t.name ORDER BY t.name, t.id"
    )
    .select_as()
    .await?;
    let managers: Vec<(i64, String)> = db::query!(
        "SELECT tm.track_id AS id, u.name AS name FROM track_managers tm
           JOIN track t ON t.id = tm.track_id JOIN \"user\" u ON u.id = tm.user_id
          WHERE t.event_id = {event_id} ORDER BY u.name, u.id"
    )
    .select_as::<Named>()
    .await?
    .into_iter()
    .map(|row| (row.id, row.name))
    .collect();
    Ok(rows
        .into_iter()
        .map(|row| {
            let active = row.pending.saturating_add(row.accepted);
            TrackProgress {
                managers: managers
                    .iter()
                    .filter(|(track, _)| *track == row.id)
                    .map(|(_, name)| name.clone())
                    .collect(),
                id: row.id,
                name: row.name,
                scheduled: row.scheduled,
                active,
                unassigned: row.accepted.saturating_sub(row.scheduled),
                pending: row.pending,
                rejected: row.rejected,
                on_hold: row.on_hold,
                progress_pct: percent(row.scheduled, active),
            }
        })
        .collect())
}

/// Django's `capacity_hours`: one programme hour per room per open hour, and what placed
/// sessions already fill of it.
fn capacity(rooms: &[&Space], items: &[Item], hours: &Hours) -> Capacity {
    let room_ids: HashSet<i64> = rooms.iter().map(|room| room.id).collect();
    let open_minutes = hours.span.1.saturating_sub(hours.span.0);
    let slot_hours = f64::from(u32::try_from(open_minutes).unwrap_or(0)) / 60.0
        * f64::from(u32::try_from(hours.dates.len()).unwrap_or(0));
    let capacity_hours = slot_hours * f64::from(u32::try_from(rooms.len()).unwrap_or(0));
    let scheduled_minutes: i64 = items
        .iter()
        .filter(|item| item.space_id.is_some_and(|space| room_ids.contains(&space)))
        .map(|item| item.start.duration_until(item.end).as_mins().max(0))
        .sum();
    let scheduled_hours = f64::from(u32::try_from(scheduled_minutes).unwrap_or(u32::MAX)) / 60.0;
    Capacity {
        room_count: rooms.len(),
        total: tenth(capacity_hours),
        scheduled: tenth(scheduled_hours),
        to_fill: tenth((capacity_hours - scheduled_hours).max(0.0)),
        filled_pct: if capacity_hours > 0.0 {
            format!("{:.0}", scheduled_hours * 100.0 / capacity_hours)
                .parse()
                .unwrap_or_default()
        } else {
            0
        },
    }
}

/// The organizer overview: hours left to fill, the occupancy map and each track's progress.
pub(crate) async fn overview(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let context = &panel.context;
    let event_id = panel.event.id;
    let event = event_row(event_id).await?.or_abort(404)?;
    let spaces = load_spaces(event_id).await?;
    let walked = timetable::walk(&spaces);
    let rooms = timetable::leaves(&walked);
    let items = load_items(event_id, &ItemScope::default()).await?;
    let hours = hours_of(&event, &items, &context.zone, (0, 0)).or_abort(500)?;
    let found = warnings(context, event_id, None, &items, &spaces).await?;
    let clashing = found.clashing();
    // Keep the query order within each room so overlapping placements still use the first match.
    let mut by_room: HashMap<i64, Vec<&Item>> = HashMap::new();
    for item in &items {
        if let Some(room) = item.space_id {
            by_room.entry(room).or_default().push(item);
        }
    }
    let mut days = Vec::new();
    for day in &hours.dates {
        let Some((start, end)) = day_range(*day, hours.span, &context.zone) else {
            continue;
        };
        let slots = start.timestamp().duration_until(end.timestamp()).as_mins() / SLOT_MINUTES;
        let rows = (0..slots)
            .filter_map(|index| {
                let at = start
                    .checked_add(SignedDuration::from_mins(index.saturating_mul(SLOT_MINUTES)))
                    .ok()?;
                let moment = at.timestamp();
                let cells = rooms
                    .iter()
                    .map(|room| {
                        let busy = by_room
                            .get(&room.id)
                            .and_then(|placed| placed.iter().find(|item| item.start <= moment && moment < item.end));
                        match busy {
                            None => Cell::Empty,
                            Some(item) if clashing.contains(&item.session_id) => Cell::Conflict,
                            Some(_) => Cell::Scheduled,
                        }
                    })
                    .collect();
                Some(HeatRow {
                    time: at.strftime("%H:%M").to_string(),
                    cells,
                })
            })
            .collect();
        days.push(HeatDay {
            title: day_label(context, *day, "l, M j"),
            rows,
        });
    }
    let capacity = capacity(&rooms, &items, &hours);
    let room_names: Vec<String> = rooms.iter().map(|room| room.name.clone()).collect();
    let tracks = track_progress(event_id).await?;
    panel.set_title("Organizer Overview");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render(
        "Panel/TimetableOverview",
        props! { shell, chrome, capacity, days, roomNames => room_names, tracks },
    )
    .into_response())
}

/// The problems page: every clash of the event by kind, then the sessions placed outside
/// the times their facilitators offered.
pub(crate) async fn problems(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let event_id = panel.event.id;
    let spaces = load_spaces(event_id).await?;
    let items = load_items(event_id, &ItemScope::default()).await?;
    let found = warnings(&panel.context, event_id, None, &items, &spaces).await?;
    let mut groups: Vec<Vec<Conflict>> = Vec::new();
    for conflict in found.conflicts {
        match groups
            .iter_mut()
            .find(|group| group.first().is_some_and(|first| first.kind() == conflict.kind()))
        {
            Some(group) => group.push(conflict),
            None => groups.push(vec![conflict]),
        }
    }
    let violations = found.violations;
    panel.set_title("Problems");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/TimetableProblems", props! { shell, chrome, groups, violations }).into_response())
}
