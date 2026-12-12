//! The event's maps page (Django's `event/maps.py`): every plan with its pages and the
//! venues it shows, drawn as the tree they sit in. The organizer controls (add, edit,
//! attach, delete) are not ported yet; an organizer reads the same page as a viewer.

use std::collections::{HashMap, HashSet};

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Context;
use crate::http::handlers::event::public_event;
use crate::http::shell::{set_title, shell};

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct MapTreeNode {
    id: i64,
    name: String,
    // Attached to the map, so it links into the schedule filtered to it.
    attached: bool,
    children: Vec<Self>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct EventMap {
    id: i64,
    name: String,
    // Each page's path under the media root, in order.
    pages: Vec<String>,
    tree: Vec<MapTreeNode>,
}

#[derive(db::FromRow)]
struct MapRow {
    id: i64,
    name: String,
}

#[derive(db::FromRow)]
struct PageRow {
    map_id: i64,
    image: String,
}

#[derive(db::FromRow)]
struct SpaceRow {
    id: i64,
    name: String,
    parent_id: Option<i64>,
}

#[derive(db::FromRow)]
struct AttachedRow {
    map_id: i64,
    space_id: i64,
}

/// The attached spaces and the ancestors that frame them, as a forest in venue order.
fn tree(spaces: &[SpaceRow], attached: &HashSet<i64>) -> Vec<MapTreeNode> {
    let parents: HashMap<i64, Option<i64>> = spaces.iter().map(|space| (space.id, space.parent_id)).collect();
    let mut shown: HashSet<i64> = HashSet::new();
    for id in attached {
        let mut current = Some(*id);
        while let Some(space_id) = current {
            if !shown.insert(space_id) {
                break;
            }
            current = parents.get(&space_id).copied().flatten();
        }
    }
    build(spaces, &shown, attached, None)
}

fn build(spaces: &[SpaceRow], shown: &HashSet<i64>, attached: &HashSet<i64>, parent: Option<i64>) -> Vec<MapTreeNode> {
    spaces
        .iter()
        .filter(|space| space.parent_id == parent && shown.contains(&space.id))
        .map(|space| MapTreeNode {
            id: space.id,
            name: space.name.clone(),
            attached: attached.contains(&space.id),
            children: build(spaces, shown, attached, Some(space.id)),
        })
        .collect()
}

async fn maps(event_id: i64) -> laravel::Result<Vec<EventMap>> {
    let rows: Vec<MapRow> = db::query!("SELECT id, name FROM event_map WHERE event_id = {event_id} ORDER BY id")
        .select_as()
        .await?;
    let pages: Vec<PageRow> = db::query!(
        r#"SELECT p.event_map_id AS map_id, p.image AS image FROM event_map_page p
             JOIN event_map m ON m.id = p.event_map_id
            WHERE m.event_id = {event_id} ORDER BY p."order", p.id"#
    )
    .select_as()
    .await?;
    let spaces: Vec<SpaceRow> =
        db::query!(r#"SELECT id, name, parent_id FROM space WHERE event_id = {event_id} ORDER BY "order", name, id"#)
            .select_as()
            .await?;
    let links: Vec<AttachedRow> = db::query!(
        "SELECT ms.eventmap_id AS map_id, ms.space_id AS space_id FROM event_map_spaces ms
           JOIN event_map m ON m.id = ms.eventmap_id JOIN space s ON s.id = ms.space_id
          WHERE m.event_id = {event_id} AND s.event_id = {event_id}"
    )
    .select_as()
    .await?;
    Ok(rows
        .into_iter()
        .map(|row| {
            let attached: HashSet<i64> = links
                .iter()
                .filter(|link| link.map_id == row.id)
                .map(|link| link.space_id)
                .collect();
            EventMap {
                pages: pages
                    .iter()
                    .filter(|page| page.map_id == row.id)
                    .map(|page| page.image.clone())
                    .collect(),
                tree: tree(&spaces, &attached),
                id: row.id,
                name: row.name,
            }
        })
        .collect())
}

pub(crate) async fn show(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let Some((event_id, event_name)) = public_event(&context, &slug).await? else {
        inertia::flash("warning", context.locale.t("That event isn't available."))?;
        return Ok(Redirect::to("/".to_owned()).into_response());
    };
    let maps = maps(event_id).await?;
    set_title(&context, &format!("{event_name} • {}", context.locale.t("Maps")), false);
    let shell = shell(&context).await?;
    Ok(inertia::render(
        "EventMaps",
        props! { shell, eventName => event_name, eventSlug => slug, maps },
    )
    .into_response())
}
