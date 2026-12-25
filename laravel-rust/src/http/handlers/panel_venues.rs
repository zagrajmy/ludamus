//! The panel's venues tree (Django's `SpacesPageView` and the space actions beside it): the
//! event's spaces as nested lists, creating one at the top or inside another, editing and
//! reparenting it, duplicating a subtree, copying it to another event of the sphere,
//! deleting it, and reordering siblings. Every space id is read within the URL's event.

use crate::http::forms::{MAX_STORED_INTEGER, too_long};
use crate::slugs;
use crate::write;
use std::collections::{HashMap, HashSet};

use laravel::db;
use laravel::http::{Json, Redirect};
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::validation::InvalidInput;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Locale;
use crate::http::handlers::panel_venue_programme as programme;
use crate::http::panel::{Choice, EventOption, Panel, panel, query_pairs, query_value};

const TEXT_MAX_LENGTH: usize = 255;
const MAX_DEPTH: usize = 7;
const DELETE_REFUSED: &str = "Cannot delete a space with scheduled sessions.";

/// NOTE: a literal in `t(...)`, so `scripts/catalog.mjs` carries its Polish.
fn no_children_reason(locale: Locale) -> String {
    locale.t("A space holding a scheduled session cannot contain other spaces.")
}

#[derive(Clone, db::FromRow)]
struct SpaceRow {
    id: i64,
    parent_id: Option<i64>,
    name: String,
    capacity: Option<i64>,
    description: String,
    location: String,
    order: i64,
}

/// The event's spaces, siblings in Django's `order`, then by name and id.
async fn event_spaces(event_id: i64) -> laravel::Result<Vec<SpaceRow>> {
    db::query!(
        r#"SELECT id, parent_id, name, capacity, description, location, "order" AS "order"
           FROM space WHERE event_id = {event_id} ORDER BY "order", name, id"#
    )
    .select_as()
    .await
}

#[derive(db::FromRow)]
struct Id {
    id: i64,
}

/// The spaces an agenda item is placed in: they hold sessions, so they take no children.
pub(crate) async fn spaces_with_sessions(event_id: i64) -> laravel::Result<HashSet<i64>> {
    let rows: Vec<Id> = db::query!(
        "SELECT DISTINCT a.space_id AS id FROM agenda_item a JOIN space sp ON sp.id = a.space_id
         WHERE sp.event_id = {event_id}"
    )
    .select_as()
    .await?;
    Ok(rows.into_iter().map(|row| row.id).collect())
}

fn children_of(spaces: &[SpaceRow], parent: Option<i64>) -> impl DoubleEndedIterator<Item = &SpaceRow> {
    spaces.iter().filter(move |space| space.parent_id == parent)
}

/// The space and everything under it, parents before children.
fn subtree(spaces: &[SpaceRow], root: i64) -> Vec<i64> {
    let mut ids = vec![root];
    let mut at = 0;
    while let Some(&id) = ids.get(at) {
        ids.extend(children_of(spaces, Some(id)).map(|child| child.id));
        at = at.saturating_add(1);
    }
    ids
}

fn depth_of(spaces: &[SpaceRow], start: Option<i64>) -> usize {
    let mut depth = 0_usize;
    let mut cursor = start;
    while let Some(space) = cursor.and_then(|id| spaces.iter().find(|space| space.id == id)) {
        depth = depth.saturating_add(1);
        cursor = space.parent_id;
    }
    depth
}

fn height_of(spaces: &[SpaceRow], id: i64) -> usize {
    children_of(spaces, Some(id))
        .map(|child| height_of(spaces, child.id))
        .max()
        .unwrap_or(0)
        .saturating_add(1)
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "VenueNode")]
struct Node {
    id: i64,
    name: String,
    location: String,
    capacity: Option<i64>,
    tracks: Vec<String>,
    accepts_children: bool,
    undeletable: bool,
    children: Vec<Self>,
}

struct TreeFacts<'a> {
    children: HashMap<Option<i64>, Vec<&'a SpaceRow>>,
    with_sessions: &'a HashSet<i64>,
    tracks: &'a HashMap<i64, Vec<String>>,
}

fn build(facts: &TreeFacts<'_>, parent: Option<i64>) -> Vec<Node> {
    facts
        .children
        .get(&parent)
        .into_iter()
        .flatten()
        .map(|space| {
            let children = build(facts, Some(space.id));
            let occupied = facts.with_sessions.contains(&space.id);
            Node {
                id: space.id,
                name: space.name.clone(),
                location: space.location.clone(),
                capacity: space.capacity,
                tracks: facts.tracks.get(&space.id).cloned().unwrap_or_default(),
                accepts_children: !occupied,
                undeletable: occupied || children.iter().any(|child| child.undeletable),
                children,
            }
        })
        .collect()
}

#[derive(db::FromRow)]
struct TrackName {
    space_id: i64,
    name: String,
}

/// Which tab of the venues page is shown: the physical tree or the programme order.
#[derive(Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, rename = "VenueView")]
enum View {
    Layout,
    Programme,
}

pub(crate) async fn index(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let event_id = panel.event.id;
    let view = if query_value(&query_pairs(panel.context.query.as_deref()), "view") == "programme" {
        View::Programme
    } else {
        View::Layout
    };
    let programme = programme::rows(event_id).await?;
    let preview = programme::longest(&programme);
    let spaces = event_spaces(event_id).await?;
    let with_sessions = spaces_with_sessions(event_id).await?;
    let names: Vec<TrackName> = db::query!(
        "SELECT ts.space_id AS space_id, t.name AS name FROM track_spaces ts
         JOIN track t ON t.id = ts.track_id JOIN space sp ON sp.id = ts.space_id
         WHERE sp.event_id = {event_id} ORDER BY t.name"
    )
    .select_as()
    .await?;
    let mut tracks: HashMap<i64, Vec<String>> = HashMap::new();
    for entry in names {
        tracks.entry(entry.space_id).or_default().push(entry.name);
    }
    // Preserve event_spaces' sibling order while grouping each parent's children once.
    let mut children: HashMap<Option<i64>, Vec<&SpaceRow>> = HashMap::new();
    for space in &spaces {
        children.entry(space.parent_id).or_default().push(space);
    }
    let tree = build(
        &TreeFacts {
            children,
            with_sessions: &with_sessions,
            tracks: &tracks,
        },
        None,
    );
    let no_children_reason = no_children_reason(panel.context.locale);
    panel.set_title("Venues");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render(
        "Panel/Venues",
        props! { shell, chrome, tree, noChildrenReason => no_children_reason, view, programme, preview },
    )
    .into_response())
}

/// A space of the URL's event, or a flash and the way back to the tree.
async fn space_in_event(panel: &Panel, id: i64) -> laravel::Result<Result<SpaceRow, Response>> {
    let spaces = event_spaces(panel.event.id).await?;
    if let Some(space) = spaces.into_iter().find(|space| space.id == id) {
        return Ok(Ok(space));
    }
    inertia::flash("error", panel.t("Space not found."))?;
    Ok(Err(Redirect::to(panel.url("venues/")).into_response()))
}

macro_rules! space {
    ($panel:expr, $id:expr) => {
        match space_in_event(&$panel, $id).await? {
            Ok(space) => space,
            Err(response) => return Ok(response),
        }
    };
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct SpaceFields {
    name: String,
    capacity: String,
    location: String,
    description: String,
    parent: String,
}

async fn render_form(
    panel: &Panel,
    parent: Option<SpaceRow>,
    editing: Option<(i64, Vec<Choice>)>,
    fields: SpaceFields,
) -> laravel::Result<Response> {
    let title = panel.t(if editing.is_some() { "Edit space" } else { "New space" });
    panel.set_title_text(&title);
    let parent_name = parent.map(|parent| parent.name);
    let (space_id, parent_choices) = editing.map_or((None, None), |(id, choices)| (Some(id), Some(choices)));
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render(
        "Panel/SpaceForm",
        props! {
            shell, chrome, fields,
            spaceId => space_id, parentName => parent_name, parentChoices => parent_choices,
        },
    )
    .into_response())
}

const fn blank() -> SpaceFields {
    SpaceFields {
        name: String::new(),
        capacity: String::new(),
        location: String::new(),
        description: String::new(),
        parent: String::new(),
    }
}

pub(crate) async fn create(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    render_form(&panel, None, None, blank()).await
}

pub(crate) async fn create_child(
    Params((slug, parent_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let parent = space!(panel, parent_id);
    render_form(&panel, Some(parent), None, blank()).await
}

#[laravel::input]
pub(crate) struct SpaceInput {
    name: Option<String>,
    capacity: Option<String>,
    location: Option<String>,
    description: Option<String>,
    parent: Option<String>,
}

pub(crate) struct Cleaned {
    pub(crate) name: String,
    pub(crate) capacity: Option<i64>,
    pub(crate) location: String,
    pub(crate) description: String,
}

/// Django's `SpaceForm`: a name, an optional whole capacity of at least one, a location.
fn clean(panel: &Panel, input: &SpaceInput, errors: &mut InvalidInput) -> Cleaned {
    let name = input.name.as_deref().unwrap_or_default().trim().to_owned();
    if name.is_empty() {
        errors.add("name", panel.t("Space name is required."));
    } else if name.chars().count() > TEXT_MAX_LENGTH {
        errors.add("name", panel.t("Space name is too long (max 255 characters)."));
    }
    let raw = input.capacity.as_deref().unwrap_or_default().trim();
    let capacity = if raw.is_empty() {
        None
    } else if let Ok(number) = raw.parse::<i64>() {
        if number < 1 {
            errors.add("capacity", panel.t("Capacity must be at least 1."));
        } else if number > MAX_STORED_INTEGER {
            errors.add("capacity", panel.t("Enter a smaller number."));
        }
        Some(number)
    } else {
        errors.add("capacity", panel.t("Enter a whole number."));
        None
    };
    let location = input.location.as_deref().unwrap_or_default().trim().to_owned();
    let length = location.chars().count();
    if length > TEXT_MAX_LENGTH {
        let message = too_long(panel.context.locale, TEXT_MAX_LENGTH, length);
        errors.add("location", message);
    }
    Cleaned {
        name,
        capacity,
        location,
        description: input.description.as_deref().unwrap_or_default().trim().to_owned(),
    }
}

/// Django's refusals for a new parent: it holds no session and the subtree stays shallow.
fn check_parent(
    locale: Locale,
    spaces: &[SpaceRow],
    with_sessions: &HashSet<i64>,
    parent: Option<i64>,
    height: usize,
) -> Option<String> {
    let parent = parent?;
    if with_sessions.contains(&parent) {
        return Some(no_children_reason(locale));
    }
    (depth_of(spaces, Some(parent)).saturating_add(height) > MAX_DEPTH).then(|| {
        locale
            .t("Spaces can be nested at most %(max)d levels deep.")
            .replace("%(max)d", &MAX_DEPTH.to_string())
    })
}

/// A slug free among the parent's children: the name's, then `-2`, `-3` and so on.
async fn free_slug(event_id: i64, parent: Option<i64>, name: &str, except: Option<i64>) -> laravel::Result<String> {
    let except = except.unwrap_or(0);
    slugs::numbered(slugs::base(name, "space"), |slug| async move {
        let taken = db::query!(
            "SELECT COUNT(*) FROM space WHERE event_id = {event_id} AND parent_id IS NOT DISTINCT FROM {parent}
               AND slug = {slug} AND id != {except}"
        )
        .scalar::<i64>()
        .await?;
        Ok(taken.unwrap_or(0) > 0)
    })
    .await
}

fn next_order<'a>(spaces: impl Iterator<Item = &'a SpaceRow>) -> i64 {
    spaces
        .map(|space| space.order)
        .max()
        .map_or(0, |top| top.saturating_add(1))
}

struct NewSpace<'a> {
    event_id: i64,
    parent: Option<i64>,
    fields: &'a Cleaned,
    order: i64,
}

async fn insert(space: NewSpace<'_>) -> laravel::Result<i64> {
    let NewSpace {
        event_id,
        parent,
        fields,
        order,
    } = space;
    let slug = free_slug(event_id, parent, &fields.name, None).await?;
    let now = crate::http::context::stored(laravel::now().timestamp());
    let (name, capacity, location, description) =
        (&fields.name, fields.capacity, &fields.location, &fields.description);
    db::query!(
        r#"INSERT INTO space (event_id, parent_id, name, slug, capacity, description, location, "order",
               programme_order, creation_time, modification_time)
           VALUES ({event_id}, {parent}, {name}, {slug}, {capacity}, {description}, {location}, {order},
               (SELECT COALESCE(MAX(programme_order) + 1, 0) FROM space WHERE event_id = {event_id}),
               {now}, {now})
           RETURNING id"#
    )
    .insert_returning_id()
    .await?
    .ok_or_else(|| laravel::abort(500))
}

/// Django's `SpaceTreeService.create` and `patch_space` after their input is read: a new
/// space (`space` none) or new values for one of the event's spaces, under `parent`, with
/// `Space.clean`'s refusals in `locale`. The space's id, or the refusal.
pub(crate) async fn write_space(
    locale: Locale,
    event_id: i64,
    space: Option<i64>,
    parent: Option<i64>,
    fields: &Cleaned,
) -> laravel::Result<Result<i64, String>> {
    write::transaction(async |_tx| {
        write::lock_row("event", event_id).await?;
        written(locale, event_id, (space, parent), fields).await
    })
    .await
}

/// [`write_space`] under the event's lock, which every write to its rooms, and every placement
/// in one of them, takes first.
async fn written(
    locale: Locale,
    event_id: i64,
    (space, parent): (Option<i64>, Option<i64>),
    fields: &Cleaned,
) -> laravel::Result<Result<i64, String>> {
    let spaces = event_spaces(event_id).await?;
    let known = |id: &i64| spaces.iter().any(|row| row.id == *id);
    if !space.iter().chain(&parent).all(known) {
        return Err(laravel::abort(404));
    }
    let current = space.and_then(|id| spaces.iter().find(|row| row.id == id));
    let moved = current.is_none_or(|row| row.parent_id != parent);
    if let (Some(row), Some(parent)) = (current, parent)
        && subtree(&spaces, row.id).contains(&parent)
    {
        return Ok(Err(locale.t("A space cannot be its own ancestor.")));
    }
    if moved {
        let with_sessions = spaces_with_sessions(event_id).await?;
        let height = current.map_or(1, |row| height_of(&spaces, row.id));
        if let Some(refusal) = check_parent(locale, &spaces, &with_sessions, parent, height) {
            return Ok(Err(refusal));
        }
    }
    let siblings = children_of(&spaces, parent).filter(|sibling| Some(sibling.id) != space);
    let order = match current {
        Some(row) if !moved => row.order,
        _ => next_order(siblings),
    };
    let Some(row) = current else {
        let id = insert(NewSpace {
            event_id,
            parent,
            fields,
            order,
        })
        .await?;
        return Ok(Ok(id));
    };
    let space_id = row.id;
    let new_slug = free_slug(event_id, parent, &fields.name, Some(space_id)).await?;
    let now = crate::http::context::stored(laravel::now().timestamp());
    let (name, capacity, location, description) =
        (&fields.name, fields.capacity, &fields.location, &fields.description);
    db::query!(
        r#"UPDATE space SET parent_id = {parent}, name = {name}, slug = {new_slug}, capacity = {capacity},
               description = {description}, location = {location}, "order" = {order},
               modification_time = {now}
           WHERE id = {space_id} AND event_id = {event_id}"#
    )
    .update()
    .await?;
    Ok(Ok(space_id))
}

async fn store_in(panel: &Panel, request: &Request, parent: Option<SpaceRow>) -> laravel::Result<Response> {
    let input: SpaceInput = request.parse()?;
    let mut errors = InvalidInput::new();
    let fields = clean(panel, &input, &mut errors);
    if !errors.is_empty() {
        return Err(errors.into());
    }
    let event_id = panel.event.id;
    let parent_id = parent.as_ref().map(|parent| parent.id);
    let id = match write_space(panel.context.locale, event_id, None, parent_id, &fields).await? {
        Ok(id) => id,
        Err(refusal) => {
            errors.add("", refusal);
            return Err(errors.into());
        }
    };
    crate::note!(event_id, space_id = id, user_id = panel.user_id, "space created");
    inertia::flash("success", panel.t("Space created successfully."))?;
    Ok(Redirect::to(panel.url("venues/")).into_response())
}

pub(crate) async fn store(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    store_in(&panel, &request, None).await
}

pub(crate) async fn store_child(
    Params((slug, parent_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let parent = space!(panel, parent_id);
    store_in(&panel, &request, Some(parent)).await
}

/// Django's `list_reparent_targets`: "Top level", then every space outside this one's
/// subtree that may take children, named by its path.
async fn parent_choices(panel: &Panel, space_id: i64) -> laravel::Result<Vec<Choice>> {
    let spaces = event_spaces(panel.event.id).await?;
    let with_sessions = spaces_with_sessions(panel.event.id).await?;
    let own = subtree(&spaces, space_id);
    let mut choices = vec![Choice {
        value: String::new(),
        label: panel.t("Top level"),
    }];
    let mut stack: Vec<(i64, String)> = children_of(&spaces, None)
        .rev()
        .map(|space| (space.id, space.name.clone()))
        .collect();
    while let Some((id, path)) = stack.pop() {
        if !own.contains(&id) && !with_sessions.contains(&id) {
            choices.push(Choice {
                value: id.to_string(),
                label: path.clone(),
            });
        }
        stack.extend(
            children_of(&spaces, Some(id))
                .rev()
                .map(|child| (child.id, format!("{path} > {}", child.name))),
        );
    }
    Ok(choices)
}

pub(crate) async fn edit(
    Params((slug, space_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let space = space!(panel, space_id);
    let choices = parent_choices(&panel, space.id).await?;
    let fields = SpaceFields {
        name: space.name,
        capacity: space.capacity.map_or_default(|capacity| capacity.to_string()),
        location: space.location,
        description: space.description,
        parent: space.parent_id.map_or_default(|parent| parent.to_string()),
    };
    render_form(&panel, None, Some((space.id, choices)), fields).await
}

pub(crate) async fn update(
    Params((slug, space_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let space = space!(panel, space_id);
    let input: SpaceInput = request.parse()?;
    let mut errors = InvalidInput::new();
    let fields = clean(&panel, &input, &mut errors);
    let choices = parent_choices(&panel, space.id).await?;
    let raw_parent = input.parent.as_deref().unwrap_or_default().trim().to_owned();
    if !choices.iter().any(|choice| choice.value == raw_parent) {
        let message = panel
            .t("Select a valid choice. %(value)s is not one of the available choices.")
            .replace("%(value)s", &raw_parent);
        errors.add("parent", message);
    }
    if !errors.is_empty() {
        return Err(errors.into());
    }
    let parent = raw_parent.parse::<i64>().ok();
    let event_id = panel.event.id;
    let moved = parent != space.parent_id;
    if let Err(refusal) = write_space(panel.context.locale, event_id, Some(space.id), parent, &fields).await? {
        errors.add("", refusal);
        return Err(errors.into());
    }
    crate::note!(event_id, space_id, moved, user_id = panel.user_id, "space updated");
    inertia::flash("success", panel.t("Space updated successfully."))?;
    Ok(Redirect::to(panel.url("venues/")).into_response())
}

pub(crate) async fn destroy(
    Params((slug, space_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let space = space!(panel, space_id);
    let event_id = panel.event.id;
    let removed = write::transaction(async |tx| {
        // SAFETY: a session placed in one of these rooms meanwhile would lose its room.
        write::lock_row("event", event_id).await?;
        let spaces = event_spaces(event_id).await?;
        let with_sessions = spaces_with_sessions(event_id).await?;
        let doomed = subtree(&spaces, space.id);
        if doomed.iter().any(|id| with_sessions.contains(id)) {
            return Ok(None);
        }
        let ids = crate::dialect::id_list(&doomed);
        db::query!(tx, "DELETE FROM track_spaces WHERE space_id IN ({...ids})")
            .delete()
            .await?;
        db::query!(tx, "DELETE FROM event_map_spaces WHERE space_id IN ({...ids})")
            .delete()
            .await?;
        db::query!(
            tx,
            "UPDATE schedule_change_log SET old_space_id = NULL WHERE old_space_id IN ({...ids})"
        )
        .update()
        .await?;
        db::query!(
            tx,
            "UPDATE schedule_change_log SET new_space_id = NULL WHERE new_space_id IN ({...ids})"
        )
        .update()
        .await?;
        db::query!(
            tx,
            "UPDATE agenda_item SET space_id = NULL WHERE space_id IN ({...ids})"
        )
        .update()
        .await?;
        db::query!(tx, "DELETE FROM space WHERE event_id = {event_id} AND id IN ({...ids})")
            .delete()
            .await?;
        Ok(Some(doomed.len()))
    })
    .await?;
    let Some(removed) = removed else {
        inertia::flash("error", panel.t(DELETE_REFUSED))?;
        return Ok(Redirect::to(panel.url("venues/")).into_response());
    };
    crate::note!(event_id, space_id, removed, user_id = panel.user_id, "space deleted");
    inertia::flash("success", panel.t("Space deleted successfully."))?;
    Ok(Redirect::to(panel.url("venues/")).into_response())
}

/// Django's `_copy_name`: "X (Copy)", then "X (Copy 2)" and so on.
fn copy_name(name: &str) -> String {
    let Some(base) = name.strip_suffix(')') else {
        return format!("{name} (Copy)");
    };
    if let Some(stem) = base.strip_suffix(" (Copy") {
        return format!("{stem} (Copy 2)");
    }
    if let Some((stem, count)) = base.rsplit_once(" (Copy ")
        && let Ok(count) = count.parse::<u32>()
    {
        return format!("{stem} (Copy {})", count.saturating_add(1));
    }
    format!("{name} (Copy)")
}

/// The source subtree inserted under `parent` in `event_id`, the root renamed `root_name`.
async fn clone_subtree(
    spaces: &[SpaceRow],
    source: &SpaceRow,
    event_id: i64,
    parent: Option<i64>,
    root_name: String,
) -> laravel::Result<i64> {
    let mut copied: HashMap<i64, i64> = HashMap::new();
    let mut root = 0;
    for id in subtree(spaces, source.id) {
        let Some(original) = spaces.iter().find(|space| space.id == id) else {
            continue;
        };
        let is_root = id == source.id;
        let target_parent = if is_root {
            parent
        } else {
            original.parent_id.and_then(|old| copied.get(&old).copied())
        };
        let fields = Cleaned {
            name: if is_root {
                root_name.clone()
            } else {
                original.name.clone()
            },
            capacity: original.capacity,
            location: original.location.clone(),
            description: original.description.clone(),
        };
        let new_id = insert(NewSpace {
            event_id,
            parent: target_parent,
            fields: &fields,
            order: original.order,
        })
        .await?;
        if is_root {
            root = new_id;
        }
        copied.insert(id, new_id);
    }
    Ok(root)
}

/// Django's `create_default`: an event without spaces gets one room to place sessions in.
pub(crate) async fn ensure_default_space(event_id: i64, name: String) -> laravel::Result<()> {
    if !event_spaces(event_id).await?.is_empty() {
        return Ok(());
    }
    let fields = Cleaned {
        name,
        capacity: None,
        location: String::new(),
        description: String::new(),
    };
    insert(NewSpace {
        event_id,
        parent: None,
        fields: &fields,
        order: 0,
    })
    .await?;
    Ok(())
}

pub(crate) async fn duplicate(
    Params((slug, space_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let space = space!(panel, space_id);
    let event_id = panel.event.id;
    let copy = write::transaction(async |_tx| {
        write::lock_row("event", event_id).await?;
        let spaces = event_spaces(event_id).await?;
        clone_subtree(&spaces, &space, event_id, space.parent_id, copy_name(&space.name)).await
    })
    .await?;
    crate::note!(event_id, space_id, copy, user_id = panel.user_id, "space duplicated");
    inertia::flash("success", panel.t("Space duplicated successfully."))?;
    Ok(Redirect::to(panel.url("venues/")).into_response())
}

fn copy_targets(events: &[EventOption], source_id: i64) -> impl Iterator<Item = &EventOption> {
    events.iter().filter(move |event| event.id != source_id)
}

pub(crate) async fn copy_form(
    Params((slug, space_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let space = space!(panel, space_id);
    let events = panel.events().await?;
    let targets: Vec<Choice> = copy_targets(&events, panel.event.id)
        .map(|event| Choice {
            value: event.id.to_string(),
            label: event.name.clone(),
        })
        .collect();
    if targets.is_empty() {
        inertia::flash("warning", panel.t("No other events available to copy to."))?;
        return Ok(Redirect::to(panel.url("venues/")).into_response());
    }
    panel.set_title("Copy space");
    let chrome = panel.chrome_with_events(events).await?;
    let shell = panel.shell().await?;
    Ok(inertia::render(
        "Panel/SpaceCopy",
        props! { shell, chrome, spaceId => space.id, spaceName => space.name, targets },
    )
    .into_response())
}

#[laravel::input]
pub(crate) struct CopyInput {
    target_event: Option<String>,
}

pub(crate) async fn copy(
    Params((slug, space_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let space = space!(panel, space_id);
    let input: CopyInput = request.parse()?;
    let events = panel.events().await?;
    let raw = input.target_event.unwrap_or_default();
    let Some(target) = copy_targets(&events, panel.event.id).find(|event| event.id.to_string() == raw) else {
        let mut errors = InvalidInput::new();
        let message = if raw.is_empty() {
            "Please select a target event."
        } else {
            "Invalid event selection."
        };
        errors.add("target_event", panel.t(message));
        return Err(errors.into());
    };
    let target_id = raw.parse::<i64>().map_err(|error| {
        tracing::warn!(%error, "copy target not a number");
        laravel::abort(400)
    })?;
    let spaces = event_spaces(panel.event.id).await?;
    write::transaction(async |_tx| {
        write::lock_row("event", target_id).await?;
        clone_subtree(&spaces, &space, target_id, None, space.name.clone()).await
    })
    .await?;
    crate::note!(
        event_id = panel.event.id,
        space_id,
        target_id,
        user_id = panel.user_id,
        "space copied"
    );
    let message = panel
        .t("Space copied to %(event)s successfully.")
        .replace("%(event)s", &target.name);
    inertia::flash("success", message)?;
    Ok(Redirect::to(panel.url("venues/")).into_response())
}

#[laravel::input]
pub(crate) struct ReorderInput {
    parent_pk: Option<i64>,
    space_ids: Option<Vec<i64>>,
}

/// Django's `SpaceReorderActionView`: the siblings under `parent_pk`, in the order sent.
pub(crate) async fn reorder(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let Ok(input) = request.parse::<ReorderInput>() else {
        return Ok((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "Invalid JSON" })),
        )
            .into_response());
    };
    let Some(ids) = input.space_ids else {
        return Ok((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "Invalid space_ids" })),
        )
            .into_response());
    };
    let event_id = panel.event.id;
    let now = crate::http::context::stored(laravel::now().timestamp());
    write::transaction(async |tx| {
        write::lock_row("event", event_id).await?;
        let spaces = event_spaces(event_id).await?;
        // NOTE: as Django's repository does, an id that is not a child of `parent_pk` in this
        // event is skipped, and the others take their position in the list sent.
        let siblings: HashSet<i64> = children_of(&spaces, input.parent_pk).map(|space| space.id).collect();
        let positions: Vec<_> = (0_i64..)
            .zip(ids.iter().copied())
            .filter(|(_, id)| siblings.contains(id))
            .collect();
        // NOTE: Limit the position lookup to a small batch. MAX takes the last occurrence of
        // a repeated id, and later batches still overwrite earlier ones.
        for batch in positions.chunks(64) {
            db::query!(
                tx,
                r#"WITH positions (ordinal, space_id) AS (VALUES {...batch(0, 1)})
                   UPDATE space
                   SET "order" = (SELECT MAX(ordinal) FROM positions WHERE space_id = space.id),
                       modification_time = {now}
                   WHERE event_id = {event_id} AND id IN (SELECT space_id FROM positions)"#
            )
            .update()
            .await?;
        }
        Ok(())
    })
    .await?;
    crate::note!(event_id, count = ids.len(), user_id = panel.user_id, "spaces reordered");
    Ok(Json(serde_json::json!({ "success": true })).into_response())
}

#[laravel::input]
pub(crate) struct MoveToRootInput {
    space_id: Option<i64>,
}

fn json_error(status: StatusCode, message: &str) -> Response {
    (status, Json(serde_json::json!({ "error": message }))).into_response()
}

/// Django's `SpaceMoveToRootActionView`: one of the event's spaces leaves its parent for the
/// top level, last among the top-level spaces, its slug made unique there.
pub(crate) async fn move_to_root(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let Ok(input) = request.parse::<MoveToRootInput>() else {
        return Ok(json_error(StatusCode::BAD_REQUEST, "Invalid JSON"));
    };
    let Some(space_id) = input.space_id else {
        return Ok(json_error(StatusCode::BAD_REQUEST, "Invalid space_id"));
    };
    let event_id = panel.event.id;
    let moved = write::transaction(async |tx| {
        write::lock_row("event", event_id).await?;
        let spaces = event_spaces(event_id).await?;
        let Some(space) = spaces.iter().find(|space| space.id == space_id) else {
            return Ok(None);
        };
        if space.parent_id.is_none() {
            return Ok(Some(false));
        }
        let new_slug = free_slug(event_id, None, &space.name, Some(space_id)).await?;
        let order = next_order(children_of(&spaces, None));
        let now = crate::http::context::stored(laravel::now().timestamp());
        db::query!(
            tx,
            r#"UPDATE space SET parent_id = NULL, slug = {new_slug}, "order" = {order}, modification_time = {now}
               WHERE id = {space_id} AND event_id = {event_id}"#
        )
        .update()
        .await?;
        Ok(Some(true))
    })
    .await?;
    let Some(moved) = moved else {
        return Ok(json_error(StatusCode::NOT_FOUND, "Space not found"));
    };
    if moved {
        crate::note!(
            event_id,
            space_id,
            user_id = panel.user_id,
            "space moved to the top level"
        );
    }
    Ok(Json(serde_json::json!({ "success": true })).into_response())
}
