//! The schedule tab (Django's `TimetablePageView` and the parts it refreshes): the grid of
//! rooms by hours with every placed session drawn in its room, the sessions left to
//! assign, one session's details, the conflict panel, and the facilitator filter's search.
//! The page script places, moves and takes sessions off through `panel_timetable_writes`.
//! Every id the query names is read within the URL's event.

mod layout;
mod load;
mod sidebar;
mod warnings;

use std::collections::HashSet;

use laravel::db;
use laravel::http::Json;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Context;
use crate::http::handlers::panel_konwencik::categories;
use crate::http::handlers::panel_proposals::{TrackOption, selected_track, track_options};
use crate::http::handlers::panel_timetable::sidebar::facilitator_options;
use crate::http::panel::{Named, Panel, panel, query_pairs, query_value};
use crate::timetable;

pub(crate) use layout::{build_grid, day_range, hours_of};
pub(crate) use load::{ItemScope, day_label, event_row, load_items, load_offers, load_spaces};
pub(crate) use sidebar::{MultiselectOption, facilitators, session, sessions};
pub(crate) use warnings::{Conflict, warnings};

const MAX_EXTEND_HOURS: i64 = 12;

const ISO_WITH_OFFSET: &str = "%Y-%m-%dT%H:%M:%S%:z";

/// What the schedule's query string asks for, Django's GET keys.
pub(crate) struct Query {
    track_requested: Option<String>,
    include_conflicts: bool,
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
            include_conflicts: query_value(&pairs, "include_conflicts") == "1",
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
    let (grid, warnings, spaces) = build_grid(&panel, &query, track).await?;
    let event_id = panel.event.id;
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

#[derive(Serialize)]
struct GridRefresh {
    #[serde(flatten)]
    grid: layout::Grid,
    conflicts: Vec<Conflict>,
}

/// The grid, refreshed after a change or a page of rooms.
pub(crate) async fn grid(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let query = Query::read(&panel.context);
    let (_, track) = tracks(&panel, &query).await?;
    let (grid, warnings, _) = build_grid(&panel, &query, track).await?;
    if query.include_conflicts {
        return Ok(Json(GridRefresh {
            grid,
            conflicts: warnings.conflicts,
        })
        .into_response());
    }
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
