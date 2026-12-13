//! The event's maps page (Django's `event/maps.py`): every plan with its pages and the
//! venues it shows, drawn as the tree they sit in. An organizer (the panel's write role)
//! sees the same page with "Add map", per-map edit and delete, and "Attach venue"; each
//! opens an addressable dialog, and a refused post renders the page at the action's
//! address so the dialog reopens with its errors. Every map and venue id a post names is
//! read back against the event in the URL; a foreign one reads as "Map not found.".

use crate::write;
use std::collections::{HashMap, HashSet};

use laravel::db;
use laravel::http::{Redirect, UploadedFile};
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Context;
use crate::http::handlers::event::public_event;
use crate::http::shell::{set_title, shell};
use crate::stamp::Stamp;
use crate::uploads;

const IMAGE_ACCEPT: &str = "image/jpeg,image/png,image/webp,image/avif";
const NAME_MAX_LENGTH: usize = 255;
const MANAGER_ROLE: &str = "manager";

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
    // The venues attached to it, which the organizer's checklist starts from.
    space_ids: Vec<i64>,
}

/// One row of the attach dialog's checklist: the event's whole venue tree.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct VenueChoice {
    id: i64,
    name: String,
    children: Vec<Self>,
}

/// What a refused post typed and why it was refused, for the dialog the address reopens.
#[derive(Serialize, TS, Default)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct MapFormEcho {
    name: String,
    name_error: Option<String>,
    image_error: Option<String>,
    space_ids: Vec<i64>,
    spaces_error: Option<String>,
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
struct IdRow {
    id: i64,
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
                space_ids: {
                    let mut ids: Vec<i64> = attached.into_iter().collect();
                    ids.sort_unstable();
                    ids
                },
                id: row.id,
                name: row.name,
            }
        })
        .collect())
}

fn choices(spaces: &[SpaceRow], parent: Option<i64>) -> Vec<VenueChoice> {
    spaces
        .iter()
        .filter(|space| space.parent_id == parent)
        .map(|space| VenueChoice {
            id: space.id,
            name: space.name.clone(),
            children: choices(spaces, Some(space.id)),
        })
        .collect()
}

async fn venue_choices(event_id: i64) -> laravel::Result<Vec<VenueChoice>> {
    let spaces: Vec<SpaceRow> =
        db::query!(r#"SELECT id, name, parent_id FROM space WHERE event_id = {event_id} ORDER BY "order", name, id"#)
            .select_as()
            .await?;
    Ok(choices(&spaces, None))
}

/// Django's `Capability.PANEL_WRITE`: the sphere's manager role, or a superuser.
fn can_edit(context: &Context) -> bool {
    context
        .viewer
        .as_ref()
        .is_some_and(|viewer| viewer.is_superuser || viewer.sphere_role.as_deref() == Some(MANAGER_ROLE))
}

async fn render_page(
    context: &Context,
    event: (i64, String),
    slug: String,
    echo: Option<MapFormEcho>,
) -> laravel::Result<Response> {
    let (event_id, event_name) = event;
    let maps = maps(event_id).await?;
    let can_edit = can_edit(context);
    let venues = if can_edit {
        venue_choices(event_id).await?
    } else {
        Vec::new()
    };
    set_title(context, &format!("{event_name} • {}", context.locale.t("Maps")), false);
    let shell = shell(context).await?;
    Ok(inertia::render(
        "EventMaps",
        props! { shell, eventName => event_name, eventSlug => slug, maps, canEdit => can_edit, venues,
        imageAccept => IMAGE_ACCEPT, echo },
    )
    .into_response())
}

fn unavailable(context: &Context) -> laravel::Result<Response> {
    inertia::flash("warning", context.locale.t("That event isn't available."))?;
    Ok(Redirect::to("/".to_owned()).into_response())
}

pub(crate) async fn show(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let Some(event) = public_event(&context, &slug).await? else {
        return unavailable(&context);
    };
    render_page(&context, event, slug, None).await
}

/// Django's `_refused`: the page is open to everyone, so each write checks the write role
/// on arrival rather than sending a visitor to sign in.
fn refused(request: &Request, context: &Context) -> laravel::Result<Option<Response>> {
    if can_edit(context) {
        return Ok(None);
    }
    let (message, back) = if context.has_panel_access() {
        let back = crate::http::handlers::auth0::same_site_referer(request).unwrap_or_else(|| "/".to_owned());
        (
            context
                .locale
                .t("Your role can read the panel, but not make changes here."),
            back,
        )
    } else {
        (
            context.locale.t("Only the event's organizers can change its maps."),
            "/".to_owned(),
        )
    };
    inertia::flash("error", message)?;
    Ok(Some(Redirect::to(back).into_response()))
}

fn maps_url(slug: &str) -> String {
    format!("/event/{slug}/maps/")
}

fn done(context: &Context, slug: &str, outcome: &str) -> laravel::Result<Response> {
    inertia::flash("success", context.locale.t(outcome))?;
    Ok(Redirect::to(maps_url(slug)).into_response())
}

fn not_found(context: &Context, slug: &str) -> laravel::Result<Response> {
    inertia::flash("error", context.locale.t("Map not found."))?;
    Ok(Redirect::to(maps_url(slug)).into_response())
}

/// The write handlers' common start: the viewer may write, and the event is one they see.
async fn writable(request: &Request, slug: &str) -> laravel::Result<Result<(Context, (i64, String)), Response>> {
    let context = Context::load(request).await?;
    if let Some(response) = refused(request, &context)? {
        return Ok(Err(response));
    }
    match public_event(&context, slug).await? {
        Some(event) => Ok(Ok((context, event))),
        None => Ok(Err(unavailable(&context)?)),
    }
}

pub(crate) async fn owned(event_id: i64, map_id: i64) -> laravel::Result<bool> {
    let found = db::query!("SELECT COUNT(*) FROM event_map WHERE id = {map_id} AND event_id = {event_id}")
        .scalar::<i64>()
        .await?
        .unwrap_or(0);
    Ok(found > 0)
}

/// NOTE: read through `request.validate()`, the only reader that carries uploaded files;
/// `writable` has already checked who may submit it.
#[derive(serde::Deserialize, laravel::validation::Validate)]
#[validate(anyone)]
pub(crate) struct MapInput {
    name: Option<String>,
    image: Option<Vec<UploadedFile>>,
}

/// A checked page: its bytes and the name the person's device gave it.
pub(crate) struct Page {
    pub(crate) bytes: Vec<u8>,
    pub(crate) original: String,
}

/// Django's `create_event_map_form`: a name, and the pages (required unless the map has
/// some already). The echo comes back when anything is refused.
async fn clean(
    context: &Context,
    input: MapInput,
    required: bool,
) -> laravel::Result<Result<(String, Vec<Page>), MapFormEcho>> {
    let mut echo = MapFormEcho {
        name: input.name.as_deref().unwrap_or_default().trim().to_owned(),
        ..MapFormEcho::default()
    };
    if echo.name.is_empty() {
        echo.name_error = Some(context.locale.t("Map name is required."));
    } else if echo.name.chars().count() > NAME_MAX_LENGTH {
        echo.name_error = Some(context.locale.t("Map name is too long (max 255 characters)."));
    }
    let mut pages = Vec::new();
    for file in input.image.unwrap_or_default() {
        let bytes = file.bytes().await.map_err(|error| {
            tracing::warn!(%error, "map page upload unreadable");
            laravel::abort(400)
        })?;
        if let Err(problem) = uploads::check_image(&bytes) {
            echo.image_error = Some(uploads::problem(context.locale, problem));
            break;
        }
        let original = file.client_name().chars().take(NAME_MAX_LENGTH).collect();
        pages.push(Page { bytes, original });
    }
    if echo.image_error.is_none() && required && pages.is_empty() {
        echo.image_error = Some(context.locale.t("Upload the map image."));
    }
    if echo.name_error.is_some() || echo.image_error.is_some() {
        return Ok(Err(echo));
    }
    Ok(Ok((echo.name, pages)))
}

/// Django's `_write_pages`: the new set replaces the stored one. The replaced files are
/// removed after the rows are, so a failed write never strands a row without its file.
async fn write_pages(map_id: i64, pages: &[Page]) -> laravel::Result<Vec<String>> {
    let mut stored = Vec::new();
    for page in pages {
        stored.push((
            uploads::store("eventmappages", &page.original, &page.bytes)?,
            page.original.clone(),
        ));
    }
    let replaced: Vec<PageRow> =
        db::query!("SELECT event_map_id AS map_id, image FROM event_map_page WHERE event_map_id = {map_id}")
            .select_as()
            .await?;
    write::transaction(async |tx| {
        db::query!(tx, "DELETE FROM event_map_page WHERE event_map_id = {map_id}")
            .delete()
            .await?;
        for (order, (image, original)) in (0_i64..).zip(&stored) {
            db::query!(
                tx,
                r#"INSERT INTO event_map_page (image, image_original_name, "order", event_map_id)
                   VALUES ({image}, {original}, {order}, {map_id})"#
            )
            .insert()
            .await?;
        }
        Ok(())
    })
    .await?;
    Ok(replaced.into_iter().map(|row| row.image).collect())
}

fn remove_files(paths: &[String]) {
    for path in paths.iter().filter(|path| !path.is_empty()) {
        if let Err(error) = std::fs::remove_file(uploads::media_root().join(path)) {
            tracing::warn!(%error, path, "replaced map page not removed");
        }
    }
}

/// Django's `EventMapRepository.create`: the plan, and its pages in reading order.
pub(crate) async fn create_map(event_id: i64, name: &str, now: &Stamp, pages: &[Page]) -> laravel::Result<i64> {
    let map_id = db::query!(
        "INSERT INTO event_map (name, creation_time, modification_time, event_id)
         VALUES ({name}, {now}, {now}, {event_id}) RETURNING id"
    )
    .insert_returning_id()
    .await?
    .or_abort(500)?;
    write_pages(map_id, pages).await?;
    Ok(map_id)
}

/// Django's `EventMapRepository.update` on a plan `owned` has scoped to the event: the new
/// name, and the pages replaced when a new set comes (an empty set leaves none).
pub(crate) async fn update_map(
    event_id: i64,
    map_id: i64,
    name: &str,
    now: &Stamp,
    pages: Option<&[Page]>,
) -> laravel::Result<()> {
    db::query!(
        "UPDATE event_map SET name = {name}, modification_time = {now} WHERE id = {map_id} AND event_id = {event_id}"
    )
    .update()
    .await?;
    if let Some(pages) = pages {
        let replaced = write_pages(map_id, pages).await?;
        remove_files(&replaced);
    }
    Ok(())
}

pub(crate) async fn add(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let (context, event) = match writable(&request, &slug).await? {
        Ok(found) => found,
        Err(response) => return Ok(response),
    };
    let input: MapInput = request.validate().await?;
    let (name, pages) = match clean(&context, input, true).await? {
        Ok(clean) => clean,
        Err(echo) => return render_page(&context, event, slug, Some(echo)).await,
    };
    let event_id = event.0;
    let map_id = create_map(event_id, &name, &context.now_stored(), &pages).await?;
    tracing::info!(map = map_id, event = event_id, pages = pages.len(), "event map added");
    done(&context, &slug, "Map added.")
}

pub(crate) async fn edit(Params((slug, map_id)): Params<(String, i64)>, request: Request) -> laravel::Result<Response> {
    let (context, event) = match writable(&request, &slug).await? {
        Ok(found) => found,
        Err(response) => return Ok(response),
    };
    let event_id = event.0;
    if !owned(event_id, map_id).await? {
        return not_found(&context, &slug);
    }
    let input: MapInput = request.validate().await?;
    let (name, pages) = match clean(&context, input, false).await? {
        Ok(clean) => clean,
        Err(echo) => return render_page(&context, event, slug, Some(echo)).await,
    };
    let replacement = (!pages.is_empty()).then_some(pages.as_slice());
    update_map(event_id, map_id, &name, &context.now_stored(), replacement).await?;
    tracing::info!(map = map_id, event = event_id, "event map saved");
    done(&context, &slug, "Map saved.")
}

#[derive(serde::Deserialize, laravel::validation::Validate)]
#[validate(anyone)]
pub(crate) struct AttachInput {
    spaces: Option<Vec<i64>>,
}

pub(crate) async fn attach(
    Params((slug, map_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let (context, event) = match writable(&request, &slug).await? {
        Ok(found) => found,
        Err(response) => return Ok(response),
    };
    let event_id = event.0;
    if !owned(event_id, map_id).await? {
        return not_found(&context, &slug);
    }
    let input: AttachInput = request.validate().await?;
    let mut wanted = input.spaces.unwrap_or_default();
    if let Err(stranger) = attach_spaces(event_id, map_id, &mut wanted).await? {
        let echo = MapFormEcho {
            space_ids: wanted,
            spaces_error: Some(
                context
                    .locale
                    .t("Select a valid choice. %(value)s is not one of the available choices.")
                    .replace("%(value)s", &stranger.to_string()),
            ),
            ..MapFormEcho::default()
        };
        return render_page(&context, event, slug, Some(echo)).await;
    }
    done(&context, &slug, "Venues on the map updated.")
}

/// Django's `EventMapService.attach_spaces`: the map (already checked to be the event's)
/// now draws exactly these spaces, sorted and deduplicated in place. The first id that is
/// not one of the event's spaces refuses the whole set and writes nothing.
pub(crate) async fn attach_spaces(
    event_id: i64,
    map_id: i64,
    wanted: &mut Vec<i64>,
) -> laravel::Result<Result<(), i64>> {
    wanted.sort_unstable();
    wanted.dedup();
    let ours: Vec<IdRow> = db::query!("SELECT id FROM space WHERE event_id = {event_id}")
        .select_as()
        .await?;
    let ours: HashSet<i64> = ours.into_iter().map(|row| row.id).collect();
    if let Some(stranger) = wanted.iter().find(|id| !ours.contains(id)) {
        return Ok(Err(*stranger));
    }
    write::transaction(async |tx| {
        db::query!(tx, "DELETE FROM event_map_spaces WHERE eventmap_id = {map_id}")
            .delete()
            .await?;
        for space_id in wanted.iter() {
            db::query!(
                tx,
                "INSERT INTO event_map_spaces (eventmap_id, space_id) VALUES ({map_id}, {space_id})"
            )
            .insert()
            .await?;
        }
        Ok(())
    })
    .await?;
    tracing::info!(
        map = map_id,
        event = event_id,
        spaces = wanted.len(),
        "event map venues set"
    );
    Ok(Ok(()))
}

/// Django's `EventMapService.delete`, scoped to the event: the map's pages, its spaces and
/// the map itself, then the page pictures. The deleted map's name, or `None` when the event
/// has no such map.
pub(crate) async fn delete(event_id: i64, map_id: i64) -> laravel::Result<Option<String>> {
    let name = db::query!("SELECT name FROM event_map WHERE id = {map_id} AND event_id = {event_id}")
        .scalar::<String>()
        .await?;
    if name.is_none() {
        return Ok(None);
    }
    let stranded: Vec<PageRow> =
        db::query!("SELECT event_map_id AS map_id, image FROM event_map_page WHERE event_map_id = {map_id}")
            .select_as()
            .await?;
    write::transaction(async |tx| {
        db::query!(tx, "DELETE FROM event_map_page WHERE event_map_id = {map_id}")
            .delete()
            .await?;
        db::query!(tx, "DELETE FROM event_map_spaces WHERE eventmap_id = {map_id}")
            .delete()
            .await?;
        db::query!(
            tx,
            "DELETE FROM event_map WHERE id = {map_id} AND event_id = {event_id}"
        )
        .delete()
        .await?;
        Ok(())
    })
    .await?;
    remove_files(&stranded.into_iter().map(|row| row.image).collect::<Vec<_>>());
    tracing::info!(map = map_id, event = event_id, "event map deleted");
    Ok(name)
}

pub(crate) async fn destroy(
    Params((slug, map_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let (context, event) = match writable(&request, &slug).await? {
        Ok(found) => found,
        Err(response) => return Ok(response),
    };
    let event_id = event.0;
    if delete(event_id, map_id).await?.is_none() {
        return not_found(&context, &slug);
    }
    done(&context, &slug, "Map deleted.")
}
