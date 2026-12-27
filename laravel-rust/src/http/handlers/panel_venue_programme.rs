//! The venues page's programme order (Django's `list_programme_spaces` and
//! `ProgrammeSpaceReorderActionView`): the rooms that hold a scheduled session, as one flat
//! list in the order participants see them, each with its full path and tracks, and the
//! write that reorders them. Every id is read within the URL's event.

use crate::http::handlers::panel_venues::spaces_with_sessions;
use crate::write;
use std::collections::{HashMap, HashSet};

use laravel::db;
use laravel::http::Json;
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::http::panel::panel;

/// Django's `_TRACK_TONES`: a track keeps its colour by its place among the names.
const TRACK_TONES: [&str; 13] = [
    "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200",
    "bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-200",
    "bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200",
    "bg-lime-100 text-lime-800 dark:bg-lime-900/40 dark:text-lime-200",
    "bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-200",
    "bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-200",
    "bg-pink-100 text-pink-800 dark:bg-pink-900/40 dark:text-pink-200",
    "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200",
    "bg-cyan-100 text-cyan-800 dark:bg-cyan-900/40 dark:text-cyan-200",
    "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200",
    "bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-200",
    "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/40 dark:text-yellow-200",
    "bg-teal-100 text-teal-800 dark:bg-teal-900/40 dark:text-teal-200",
];

#[derive(db::FromRow)]
struct SpaceRow {
    id: i64,
    parent_id: Option<i64>,
    name: String,
}

#[derive(db::FromRow)]
struct TrackName {
    space_id: i64,
    name: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ProgrammeTrack")]
pub(crate) struct Track {
    name: String,
    // Tailwind classes of the track's tone, as Django's `build_track_tone_map` picks them.
    tone: &'static str,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ProgrammeSpace")]
pub(crate) struct Row {
    id: i64,
    name: String,
    // The names from the top-level space down to this room.
    path: Vec<String>,
    tracks: Vec<Track>,
}

/// Spaces in programme order, then name, then id, as Django sorts them.
async fn ordered_spaces(event_id: i64) -> laravel::Result<Vec<SpaceRow>> {
    db::query!(
        "SELECT id, parent_id, name FROM space WHERE event_id = {event_id}
         ORDER BY programme_order, name, id"
    )
    .select_as()
    .await
}

fn path_of(spaces: &[SpaceRow], space: &SpaceRow) -> Vec<String> {
    let mut names = vec![space.name.clone()];
    let mut seen = HashSet::from([space.id]);
    let mut cursor = space.parent_id;
    while let Some(parent) = cursor.and_then(|id| spaces.iter().find(|row| row.id == id)) {
        if !seen.insert(parent.id) {
            break;
        }
        names.push(parent.name.clone());
        cursor = parent.parent_id;
    }
    names.reverse();
    names
}

/// The event's scheduled rooms in programme order.
pub(crate) async fn rows(event_id: i64) -> laravel::Result<Vec<Row>> {
    let spaces = ordered_spaces(event_id).await?;
    let held = spaces_with_sessions(event_id).await?;
    let names: Vec<TrackName> = db::query!(
        "SELECT ts.space_id AS space_id, t.name AS name FROM track_spaces ts
         JOIN track t ON t.id = ts.track_id JOIN space sp ON sp.id = ts.space_id
         WHERE sp.event_id = {event_id} ORDER BY t.name"
    )
    .select_as()
    .await?;
    let mut by_space: HashMap<i64, Vec<String>> = HashMap::new();
    let mut tones: Vec<String> = Vec::new();
    for entry in names {
        if held.contains(&entry.space_id) {
            tones.push(entry.name.clone());
            by_space.entry(entry.space_id).or_default().push(entry.name);
        }
    }
    tones.sort_by_key(|name| name.to_lowercase());
    tones.dedup();
    let tone = |name: &str| {
        let index = tones.iter().position(|known| known == name).unwrap_or_default();
        TRACK_TONES
            .get(index.checked_rem(TRACK_TONES.len()).unwrap_or_default())
            .copied()
            .unwrap_or_default()
    };
    Ok(spaces
        .iter()
        .filter(|space| held.contains(&space.id))
        .map(|space| Row {
            id: space.id,
            name: space.name.clone(),
            path: path_of(&spaces, space),
            tracks: by_space
                .remove(&space.id)
                .unwrap_or_default()
                .into_iter()
                .map(|name| Track {
                    tone: tone(&name),
                    name,
                })
                .collect(),
        })
        .collect())
}

/// Django's `location_preview`: the scheduled room with the longest path, the hardest one
/// to fit in session details.
pub(crate) fn longest(rows: &[Row]) -> Option<Vec<String>> {
    rows.iter()
        .map(|row| (row.path.join(" > "), &row.path))
        .max_by(|(one, _), (other, _)| {
            one.chars()
                .count()
                .cmp(&other.chars().count())
                .then_with(|| one.cmp(other))
        })
        .map(|(_, path)| path.clone())
}

#[laravel::input]
pub(crate) struct ReorderInput {
    space_ids: Option<Vec<i64>>,
}

fn refused(message: &str) -> Response {
    (StatusCode::BAD_REQUEST, Json(serde_json::json!({ "error": message }))).into_response()
}

/// Puts the scheduled rooms in the order sent; every other space follows in its old order.
pub(crate) async fn reorder(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let Ok(input) = request.parse::<ReorderInput>() else {
        return Ok(refused("Invalid JSON"));
    };
    let Some(ids) = input.space_ids else {
        return Ok(refused("Invalid space_ids"));
    };
    let event_id = panel.event.id;
    let sent: HashSet<i64> = ids.iter().copied().collect();
    let now = crate::http::context::stored(laravel::now().timestamp());
    let written = write::transaction(async |tx| {
        write::lock_row("event", event_id).await?;
        let held = spaces_with_sessions(event_id).await?;
        if sent.len() != ids.len() || sent != held {
            return Ok(false);
        }
        let rest: Vec<i64> = ordered_spaces(event_id)
            .await?
            .into_iter()
            .map(|space| space.id)
            .filter(|id| !held.contains(id))
            .collect();
        let positions: Vec<_> = (0_i64..).zip(ids.iter().chain(&rest).copied()).collect();
        // NOTE: Keep each position lookup bounded even on a long programme.
        for batch in positions.chunks(64) {
            db::query!(
                tx,
                "WITH positions (ordinal, space_id) AS (VALUES {...batch(0, 1)})
                 UPDATE space
                 SET programme_order = (SELECT ordinal FROM positions WHERE space_id = space.id),
                     modification_time = {now}
                 WHERE event_id = {event_id} AND id IN (SELECT space_id FROM positions)"
            )
            .update()
            .await?;
        }
        Ok(true)
    })
    .await?;
    if !written {
        crate::note!(event_id, count = ids.len(), "programme order refused");
        return Ok(refused(
            "Programme order must contain every scheduled space exactly once.",
        ));
    }
    crate::note!(
        event_id,
        count = ids.len(),
        user_id = panel.user_id,
        "programme spaces reordered"
    );
    Ok(Json(serde_json::json!({ "success": true })).into_response())
}
