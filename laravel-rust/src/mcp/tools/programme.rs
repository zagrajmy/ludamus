//! Django's programme reads (`gates/mcp/programme_tools.py`, `map_tools.py`): each takes an
//! `event_id` and reads any event of the actor's sphere, the way Django's `require_event`
//! scopes it.

use laravel::db;
use serde::Serialize;
use serde_json::{Value, json};
use std::fmt::Write as _;

use crate::http::handlers::event_maps;
use crate::mcp::args::Args;
use crate::mcp::json::{dumps, iso, pretty};
use crate::mcp::tools::events::{require_event, token_event};
use crate::mcp::tools::settings::{TOOL_LOCALE, read_upload};
use crate::mcp::tools::sphere::media;
use crate::mcp::tools::{Actor, Outcome, ToolError, refuse};
use crate::mcp::upload;
use crate::stamp::Stamp;
use crate::uploads;

/// Django's `EventIdInput` and `require_event`: an event of the actor's sphere, by id.
async fn scoped(actor: &Actor, mut args: Args) -> laravel::Result<Result<i64, ToolError>> {
    let event_id = args.int("event_id");
    if let Err(error) = args.finish() {
        return Ok(Err(error));
    }
    Ok(require_event(actor, event_id).await?.map(|event| event.pk))
}

#[derive(Clone, db::FromRow)]
struct SpaceRow {
    id: i64,
    parent_id: Option<i64>,
    name: String,
    capacity: Option<i64>,
}

/// Django's `_SpaceLeaf`.
#[derive(Serialize)]
struct SpaceLeaf {
    pk: i64,
    name: String,
    path: String,
    capacity: Option<i64>,
    parent_id: Option<i64>,
}

/// Django's `_flatten_spaces` over `list_tree`: depth first, siblings in their order, each
/// labelled with its path from the venue down.
fn flatten(spaces: &[SpaceRow], parent: Option<i64>, prefix: &str, include_internal: bool, out: &mut Vec<SpaceLeaf>) {
    for space in spaces.iter().filter(|space| space.parent_id == parent) {
        let path = if prefix.is_empty() {
            space.name.clone()
        } else {
            format!("{prefix} > {}", space.name)
        };
        let is_leaf = !spaces.iter().any(|child| child.parent_id == Some(space.id));
        if include_internal || is_leaf {
            out.push(SpaceLeaf {
                pk: space.id,
                name: space.name.clone(),
                path: path.clone(),
                capacity: space.capacity,
                parent_id: space.parent_id,
            });
        }
        flatten(spaces, Some(space.id), &path, include_internal, out);
    }
}

/// Django's `OrganizerListSpacesTool`.
pub(super) async fn list_spaces(actor: &Actor, mut args: Args) -> Outcome {
    let event_id = args.int("event_id");
    let include_internal = args.flag("include_internal", false);
    refuse!(args.finish());
    let event_id = refuse!(require_event(actor, event_id).await?).pk;
    let spaces: Vec<SpaceRow> = db::query!(
        r#"SELECT id, parent_id, name, capacity FROM space WHERE event_id = {event_id} ORDER BY "order", name, id"#
    )
    .select_as()
    .await?;
    let mut out = Vec::new();
    flatten(&spaces, None, "", include_internal, &mut out);
    Ok(Ok(pretty(&out)))
}

#[derive(db::FromRow)]
struct SlotRow {
    end_time: Stamp,
    pk: i64,
    start_time: Stamp,
}

/// Django's `TimeSlotDTO`.
#[derive(Serialize)]
struct Slot {
    end_time: String,
    pk: i64,
    start_time: String,
}

/// Django's `OrganizerListTimeSlotsTool`: the event's slots by start.
pub(super) async fn list_time_slots(actor: &Actor, args: Args) -> Outcome {
    let event_id = refuse!(scoped(actor, args).await?);
    let rows: Vec<SlotRow> = db::query!(
        "SELECT end_time, id AS pk, start_time FROM time_slot WHERE event_id = {event_id} ORDER BY start_time, id"
    )
    .select_as()
    .await?;
    let slots: Vec<Slot> = rows
        .into_iter()
        .map(|row| Slot {
            end_time: iso(&row.end_time),
            pk: row.pk,
            start_time: iso(&row.start_time),
        })
        .collect();
    Ok(Ok(pretty(&slots)))
}

#[derive(db::FromRow)]
struct TrackRow {
    pk: i64,
    name: String,
    slug: String,
    is_public: bool,
}

#[derive(db::FromRow)]
struct Linked {
    track_id: i64,
    id: i64,
    name: String,
}

/// Django's `_TrackListItem`.
#[derive(Serialize)]
struct TrackItem {
    pk: i64,
    name: String,
    slug: String,
    is_public: bool,
    space_names: Vec<String>,
    manager_names: Vec<String>,
    space_ids: Vec<i64>,
}

/// Django's `OrganizerListTracksTool`: tracks by name, their spaces' and managers' names
/// sorted, and their space ids in id order.
pub(super) async fn list_tracks(actor: &Actor, args: Args) -> Outcome {
    let event_id = refuse!(scoped(actor, args).await?);
    let tracks: Vec<TrackRow> =
        db::query!("SELECT id AS pk, name, slug, is_public FROM track WHERE event_id = {event_id} ORDER BY name, id")
            .select_as()
            .await?;
    let spaces: Vec<Linked> = db::query!(
        "SELECT ts.track_id AS track_id, s.id AS id, s.name AS name FROM track_spaces ts
           JOIN space s ON s.id = ts.space_id JOIN track t ON t.id = ts.track_id
          WHERE t.event_id = {event_id} ORDER BY s.name, s.id"
    )
    .select_as()
    .await?;
    let managers: Vec<Linked> = db::query!(
        "SELECT tm.track_id AS track_id, u.id AS id, u.name AS name FROM track_managers tm
           JOIN \"user\" u ON u.id = tm.user_id JOIN track t ON t.id = tm.track_id
          WHERE t.event_id = {event_id} ORDER BY u.name, u.id"
    )
    .select_as()
    .await?;
    let items: Vec<TrackItem> = tracks
        .into_iter()
        .map(|track| {
            let mut space_ids: Vec<i64> = spaces
                .iter()
                .filter(|space| space.track_id == track.pk)
                .map(|space| space.id)
                .collect();
            space_ids.sort_unstable();
            TrackItem {
                space_names: spaces
                    .iter()
                    .filter(|space| space.track_id == track.pk)
                    .map(|space| space.name.clone())
                    .collect(),
                manager_names: managers
                    .iter()
                    .filter(|manager| manager.track_id == track.pk)
                    .map(|manager| manager.name.clone())
                    .collect(),
                space_ids,
                pk: track.pk,
                name: track.name,
                slug: track.slug,
                is_public: track.is_public,
            }
        })
        .collect();
    Ok(Ok(pretty(&items)))
}

#[derive(db::FromRow)]
struct CategoryRow {
    asks_availability: bool,
    description: String,
    durations: String,
    end_time: Option<Stamp>,
    max_participants_limit: i64,
    min_participants_limit: i64,
    name: String,
    offer_claim_window: String,
    pk: i64,
    promotion_mode: String,
    slug: String,
    start_time: Option<Stamp>,
}

/// Django's `ProposalCategoryDTO`.
#[derive(Serialize)]
struct Category {
    asks_availability: bool,
    description: String,
    durations: Vec<String>,
    end_time: Option<String>,
    max_participants_limit: i64,
    min_participants_limit: i64,
    name: String,
    offer_claim_window: String,
    pk: i64,
    promotion_mode: String,
    slug: String,
    start_time: Option<String>,
}

/// pydantic's ISO 8601 duration for a `timedelta` Django stores in microseconds.
fn duration(microseconds: i64) -> String {
    let (days, rest) = (
        microseconds.div_euclid(86_400_000_000),
        microseconds.rem_euclid(86_400_000_000),
    );
    let (hours, rest) = (rest / 3_600_000_000, rest % 3_600_000_000);
    let (minutes, rest) = (rest / 60_000_000, rest % 60_000_000);
    let (seconds, micros) = (rest / 1_000_000, rest % 1_000_000);
    let mut out = String::from("P");
    if days != 0 {
        write!(out, "{days}D").unwrap_or_default();
    }
    if hours != 0 || minutes != 0 || seconds != 0 || micros != 0 {
        out.push('T');
        if hours != 0 {
            write!(out, "{hours}H").unwrap_or_default();
        }
        if minutes != 0 {
            write!(out, "{minutes}M").unwrap_or_default();
        }
        if micros != 0 {
            let fraction = format!("{micros:06}");
            write!(out, "{seconds}.{}S", fraction.trim_end_matches('0')).unwrap_or_default();
        } else if seconds != 0 {
            write!(out, "{seconds}S").unwrap_or_default();
        }
    }
    if out == "P" { "PT0S".to_owned() } else { out }
}

/// Django's `ProposalCategoryDTO`s of the event (or of its one category), by name.
async fn categories(event_id: i64, only: Option<i64>) -> laravel::Result<Vec<Category>> {
    let rows: Vec<CategoryRow> = db::query!(
        "SELECT asks_availability, description, CAST(durations AS TEXT) AS durations, end_time, max_participants_limit,
                min_participants_limit, name, CAST(offer_claim_window AS TEXT) AS offer_claim_window, id AS pk, promotion_mode, slug, start_time
           FROM proposal_category WHERE event_id = {event_id} AND ({only} IS NULL OR id = {only})
          ORDER BY name, id"
    )
    .select_as()
    .await?;
    Ok(rows
        .into_iter()
        .map(|row| Category {
            asks_availability: row.asks_availability,
            description: row.description,
            durations: serde_json::from_str(&row.durations).unwrap_or_default(),
            end_time: row.end_time.as_deref().map(iso),
            max_participants_limit: row.max_participants_limit,
            min_participants_limit: row.min_participants_limit,
            name: row.name,
            offer_claim_window: duration(crate::dialect::micros_from_text(&row.offer_claim_window).unwrap_or_default()),
            pk: row.pk,
            promotion_mode: row.promotion_mode,
            slug: row.slug,
            start_time: row.start_time.as_deref().map(iso),
        })
        .collect())
}

/// Django's `OrganizerListProposalCategoriesTool`: the event's categories by name.
pub(super) async fn list_proposal_categories(actor: &Actor, args: Args) -> Outcome {
    let event_id = refuse!(scoped(actor, args).await?);
    Ok(Ok(pretty(&categories(event_id, None).await?)))
}

/// Django's `OrganizerCreateProposalCategoryTool`: a new category of the token's event.
pub(super) async fn create_proposal_category(actor: &Actor, mut args: Args) -> Outcome {
    let name = args.name("name", true).unwrap_or_default();
    refuse!(args.finish());
    let event = refuse!(token_event(actor).await?);
    let (id, slug) = crate::http::handlers::panel_cfp::create_category(event.pk, &name).await?;
    tracing::info!(event_id = event.pk, category = %slug, "category created over MCP");
    let created = categories(event.pk, Some(id)).await?.into_iter().next();
    Ok(created.map(|category| pretty(&category)).ok_or(ToolError::NotFound))
}

#[derive(db::FromRow)]
#[expect(
    clippy::struct_excessive_bools,
    reason = "a row of Django's table: independent flags the tool reports as they are"
)]
struct FieldRow {
    allow_custom: bool,
    field_type: String,
    help_text: String,
    is_multiple: bool,
    is_public: bool,
    is_required: bool,
    max_length: i64,
    name: String,
    order: i64,
    pk: i64,
    question: String,
    slug: String,
}

#[derive(Serialize, db::FromRow)]
struct FieldOption {
    #[serde(skip)]
    field_id: i64,
    label: String,
    value: String,
    order: i64,
    pk: i64,
}

/// Django's `OrganizerListPersonalDataFieldsTool`: the fields in the organizer's order.
/// Django's `OrganizerFieldDTO` for a personal-data field: no icon, shown on cards.
fn field_json(row: &FieldRow, options: &[FieldOption]) -> Value {
    let own: Vec<&FieldOption> = options.iter().filter(|option| option.field_id == row.pk).collect();
    json!({
        "allow_custom": row.allow_custom,
        "field_type": &row.field_type,
        "help_text": &row.help_text,
        "icon": "",
        "is_multiple": row.is_multiple,
        "is_public": row.is_public,
        "is_required": row.is_required,
        "max_length": row.max_length,
        "name": &row.name,
        "options": own,
        "order": row.order,
        "pk": row.pk,
        "question": &row.question,
        "show_on_cards": true,
        "slug": &row.slug,
    })
}

/// The event's personal-data fields as Django's `OrganizerFieldDTO`s, in the panel's order;
/// with `only`, just that one.
pub(super) async fn personal_data_fields(event_id: i64, only: Option<i64>) -> laravel::Result<Vec<Value>> {
    let rows: Vec<FieldRow> = db::query!(
        r#"SELECT allow_custom, field_type, help_text, is_multiple, is_public, is_required, max_length, name,
                  "order" AS "order", id AS pk, question, slug
             FROM personal_data_field WHERE event_id = {event_id} ORDER BY "order", id"#
    )
    .select_as()
    .await?;
    let options: Vec<FieldOption> = db::query!(
        r#"SELECT o.field_id AS field_id, o.label AS label, o.value AS value, o."order" AS "order", o.id AS pk
             FROM personal_data_field_option o JOIN personal_data_field f ON f.id = o.field_id
            WHERE f.event_id = {event_id} ORDER BY o."order", o.id"#
    )
    .select_as()
    .await?;
    Ok(rows
        .into_iter()
        .filter(|row| only.is_none_or(|pk| row.pk == pk))
        .map(|row| field_json(&row, &options))
        .collect())
}

pub(super) async fn list_personal_data_fields(actor: &Actor, args: Args) -> Outcome {
    let event_id = refuse!(scoped(actor, args).await?);
    let fields = personal_data_fields(event_id, None).await?;
    Ok(Ok(pretty(&fields)))
}

#[derive(db::FromRow)]
struct SessionRow {
    category_name: String,
    creation_time: Stamp,
    facilitator_name: String,
    is_scheduled: bool,
    pk: i64,
    status: String,
    title: String,
}

/// Django's `SessionListItemDTO`.
#[derive(Serialize)]
struct SessionItem {
    category_name: String,
    creation_time: String,
    facilitator_name: String,
    is_scheduled: bool,
    pk: i64,
    status: String,
    title: String,
    is_deleted: bool,
}

/// Django's `OrganizerListSessionsTool`: the proposal list unfiltered, newest first.
pub(super) async fn list_sessions(actor: &Actor, args: Args) -> Outcome {
    let event_id = refuse!(scoped(actor, args).await?);
    let rows: Vec<SessionRow> = db::query!(
        "SELECT COALESCE(c.name, '') AS category_name, s.creation_time AS creation_time,
                s.facilitator_name AS facilitator_name,
                EXISTS (SELECT 1 FROM agenda_item a WHERE a.session_id = s.id) AS is_scheduled,
                s.id AS pk, s.status AS status, s.title AS title
           FROM session s LEFT JOIN proposal_category c ON c.id = s.category_id
          WHERE s.event_id = {event_id} AND s.deleted_at IS NULL
          ORDER BY s.creation_time DESC, s.id DESC"
    )
    .select_as()
    .await?;
    let items: Vec<SessionItem> = rows
        .into_iter()
        .map(|row| SessionItem {
            category_name: row.category_name,
            creation_time: iso(&row.creation_time),
            facilitator_name: row.facilitator_name,
            is_scheduled: row.is_scheduled,
            pk: row.pk,
            status: row.status,
            title: row.title,
            is_deleted: false,
        })
        .collect();
    Ok(Ok(pretty(&items)))
}

#[derive(db::FromRow)]
struct FacilitatorRow {
    accreditation_type: String,
    deleted_at: Option<Stamp>,
    display_name: String,
    guild_id: Option<i64>,
    guild_name: Option<String>,
    guild_logo: Option<String>,
    organizer_id: Option<i64>,
    organizer_name: Option<String>,
    pk: i64,
    session_count: i64,
    slug: String,
    user_id: Option<i64>,
}

/// Django's `GuildMarkDTO`.
#[derive(Serialize)]
struct GuildMark {
    pk: i64,
    name: String,
    logo_url: String,
}

/// Django's `FacilitatorListItemDTO`.
#[derive(Serialize)]
struct FacilitatorItem {
    accreditation_type: String,
    deleted_at: Option<String>,
    display_name: String,
    guild: Option<GuildMark>,
    organizer_id: Option<i64>,
    organizer_name: Option<String>,
    pk: i64,
    session_count: i64,
    slug: String,
    user_id: Option<i64>,
}

/// Django's `OrganizerListFacilitatorsTool`: the panel's facilitator list, unfiltered, by name.
pub(super) async fn list_facilitators(actor: &Actor, args: Args) -> Outcome {
    let event_id = refuse!(scoped(actor, args).await?);
    let rows: Vec<FacilitatorRow> = db::query!(
        "SELECT f.accreditation_type AS accreditation_type, f.deleted_at AS deleted_at,
                f.display_name AS display_name, guild.id AS guild_id, guild.name AS guild_name,
                guild.logo AS guild_logo, f.organizer_id AS organizer_id, organizer.name AS organizer_name,
                f.id AS pk,
                (SELECT COUNT(DISTINCT s.id) FROM session_facilitators sf JOIN session s ON s.id = sf.session_id
                  WHERE sf.facilitator_id = f.id AND s.deleted_at IS NULL) AS session_count,
                f.slug AS slug, f.user_id AS user_id
           FROM facilitator f
           LEFT JOIN \"user\" organizer ON organizer.id = f.organizer_id
           LEFT JOIN event fe ON fe.id = f.event_id
           LEFT JOIN guild_membership gm
                  ON f.user_id IS NOT NULL AND gm.member_id = f.user_id AND gm.sphere_id = fe.sphere_id
           LEFT JOIN guild ON guild.sphere_id = fe.sphere_id
                  AND guild.id = CASE WHEN f.user_id IS NULL THEN f.guild_id ELSE gm.guild_id END
          WHERE f.event_id = {event_id} AND f.deleted_at IS NULL
          ORDER BY f.display_name, f.id"
    )
    .select_as()
    .await?;
    let items: Vec<FacilitatorItem> = rows
        .into_iter()
        .map(|row| FacilitatorItem {
            accreditation_type: row.accreditation_type,
            deleted_at: row.deleted_at.as_deref().map(iso),
            display_name: row.display_name,
            guild: row.guild_id.map(|pk| GuildMark {
                pk,
                name: row.guild_name.unwrap_or_default(),
                logo_url: media(row.guild_logo.as_deref().unwrap_or_default()),
            }),
            organizer_id: row.organizer_id,
            organizer_name: row.organizer_name,
            pk: row.pk,
            session_count: row.session_count,
            slug: row.slug,
            user_id: row.user_id,
        })
        .collect();
    Ok(Ok(pretty(&items)))
}

#[derive(db::FromRow)]
struct MapRow {
    pk: i64,
    event_id: i64,
    name: String,
}

#[derive(db::FromRow)]
struct PageRow {
    map_id: i64,
    pk: i64,
    image: String,
    image_original_name: String,
}

#[derive(db::FromRow)]
struct MapSpace {
    map_id: i64,
    space_id: i64,
}

/// Django's `EventMapPageDTO`.
#[derive(Serialize)]
struct MapPage {
    pk: i64,
    image_url: String,
    image_original_name: String,
}

/// Django's `EventMapRecordDTO`.
#[derive(Serialize)]
struct MapItem {
    pk: i64,
    event_id: i64,
    name: String,
    pages: Vec<MapPage>,
    space_pks: Vec<i64>,
}

/// Django's `EventMapRecordDTO`s of the event (or of its one map), by name, their pages
/// in reading order.
async fn map_items(event_id: i64, only: Option<i64>) -> laravel::Result<Vec<MapItem>> {
    let maps: Vec<MapRow> = db::query!(
        "SELECT id AS pk, event_id, name FROM event_map
          WHERE event_id = {event_id} AND ({only} IS NULL OR id = {only}) ORDER BY name, id"
    )
    .select_as()
    .await?;
    let pages: Vec<PageRow> = db::query!(
        r#"SELECT p.event_map_id AS map_id, p.id AS pk, p.image AS image, p.image_original_name AS image_original_name
             FROM event_map_page p JOIN event_map m ON m.id = p.event_map_id
            WHERE m.event_id = {event_id} ORDER BY p."order", p.id"#
    )
    .select_as()
    .await?;
    let spaces: Vec<MapSpace> = db::query!(
        "SELECT ms.eventmap_id AS map_id, ms.space_id AS space_id FROM event_map_spaces ms
           JOIN event_map m ON m.id = ms.eventmap_id WHERE m.event_id = {event_id} ORDER BY ms.space_id"
    )
    .select_as()
    .await?;
    Ok(maps
        .into_iter()
        .map(|map| MapItem {
            pages: pages
                .iter()
                .filter(|page| page.map_id == map.pk)
                .map(|page| MapPage {
                    pk: page.pk,
                    image_url: media(&page.image),
                    image_original_name: page.image_original_name.clone(),
                })
                .collect(),
            space_pks: spaces
                .iter()
                .filter(|space| space.map_id == map.pk)
                .map(|space| space.space_id)
                .collect(),
            pk: map.pk,
            event_id: map.event_id,
            name: map.name,
        })
        .collect())
}

/// Django's `_validated_pages`: each page decoded and checked as the panel checks a plan's
/// picture, the first refusal ending the call.
fn validated_pages(pages: Vec<(String, String)>) -> Result<Vec<event_maps::Page>, ToolError> {
    pages
        .into_iter()
        .map(|(original, content)| {
            let bytes = upload::decode(&content, uploads::check_image, TOOL_LOCALE)?;
            Ok(event_maps::Page { bytes, original })
        })
        .collect()
}

/// The one plan as Django's `EventMapRecordDTO`.
async fn map_json(event_id: i64, map_id: i64) -> Outcome {
    let items = map_items(event_id, Some(map_id)).await?;
    Ok(items.first().map(pretty).ok_or_else(|| no_map(map_id)))
}

/// Django's `OrganizerCreateMapTool`.
pub(super) async fn create_map(actor: &Actor, mut args: Args) -> Outcome {
    let name = args.name("name", true).unwrap_or_default();
    let pages = args.models("pages", "ImageUploadInput", (1, usize::MAX), read_upload);
    refuse!(args.finish());
    let event = refuse!(token_event(actor).await?);
    let pages = refuse!(validated_pages(pages.unwrap_or_default()));
    let now = crate::http::context::stored(laravel::now().timestamp());
    let map_id = event_maps::create_map(event.pk, &name, &now, &pages).await?;
    tracing::info!(
        map_id,
        event_id = event.pk,
        pages = pages.len(),
        "event map added over MCP"
    );
    map_json(event.pk, map_id).await
}

/// Django's `OrganizerUpdateMapTool`.
pub(super) async fn update_map(actor: &Actor, mut args: Args) -> Outcome {
    let map_id = args.int("map_id");
    let name = args.name("name", true).unwrap_or_default();
    let pages = if args.sent("pages") && !args.is_null("pages") {
        args.models("pages", "ImageUploadInput", (0, usize::MAX), read_upload)
    } else {
        None
    };
    refuse!(args.finish());
    let event = refuse!(token_event(actor).await?);
    if !event_maps::owned(event.pk, map_id).await? {
        return Ok(Err(no_map(map_id)));
    }
    let pages = match pages {
        Some(pages) => Some(refuse!(validated_pages(pages))),
        None => None,
    };
    let now = crate::http::context::stored(laravel::now().timestamp());
    event_maps::update_map(event.pk, map_id, &name, &now, pages.as_deref()).await?;
    tracing::info!(map_id, event_id = event.pk, "event map saved over MCP");
    map_json(event.pk, map_id).await
}

#[derive(db::FromRow)]
struct TreeSpace {
    id: i64,
    name: String,
    parent_id: Option<i64>,
}

/// Django's `_SpaceTree`: the event's venue tree, read for each plan's view of it.
struct SpaceTree {
    spaces: Vec<TreeSpace>,
}

impl SpaceTree {
    fn children(&self, parent: Option<i64>) -> impl Iterator<Item = &TreeSpace> {
        self.spaces.iter().filter(move |space| space.parent_id == parent)
    }

    fn has_children(&self, id: i64) -> bool {
        self.children(Some(id)).next().is_some()
    }

    /// The schedule's `?space=` value for a node: a room, a venue of rooms, else none.
    fn schedule_filter(&self, id: i64) -> Option<String> {
        if !self.has_children(id) {
            return Some(id.to_string());
        }
        self.children(Some(id))
            .all(|child| !self.has_children(child.id))
            .then(|| format!("venue:{id}"))
    }

    fn node(&self, space: &TreeSpace, attached: &[i64], visible: &[i64]) -> Value {
        let children: Vec<Value> = self
            .children(Some(space.id))
            .filter(|child| visible.contains(&child.id))
            .map(|child| self.node(child, attached, visible))
            .collect();
        json!({
            "pk": space.id,
            "name": space.name,
            "attached": attached.contains(&space.id),
            "has_children": self.has_children(space.id),
            "schedule_filter": self.schedule_filter(space.id),
            "children": children,
        })
    }

    /// Django's `for_map`: attached nodes and their ancestors, in the tree's own order.
    fn for_map(&self, space_pks: &[i64]) -> Vec<Value> {
        let attached: Vec<i64> = space_pks
            .iter()
            .copied()
            .filter(|id| self.spaces.iter().any(|space| space.id == *id))
            .collect();
        let mut visible = Vec::new();
        for id in &attached {
            let mut current = Some(*id);
            while let Some(space) = current.and_then(|step| self.spaces.iter().find(|space| space.id == step)) {
                if !visible.contains(&space.id) {
                    visible.push(space.id);
                }
                current = space.parent_id;
            }
        }
        self.children(None)
            .filter(|space| visible.contains(&space.id))
            .map(|space| self.node(space, &attached, &visible))
            .collect()
    }
}

/// Django's `OrganizerListMapsTool`: the event's plans (`EventMapDTO`, each with its tree).
pub(super) async fn list_maps(actor: &Actor, args: Args) -> Outcome {
    let event_id = refuse!(scoped(actor, args).await?);
    let items = map_items(event_id, None).await?;
    if items.is_empty() {
        return Ok(Ok(pretty(&items)));
    }
    let spaces: Vec<TreeSpace> =
        db::query!(r#"SELECT id, name, parent_id FROM space WHERE event_id = {event_id} ORDER BY "order", name, id"#)
            .select_as()
            .await?;
    let tree = SpaceTree { spaces };
    let maps: Vec<Value> = items
        .iter()
        .map(|item| {
            let mut view = serde_json::to_value(item).unwrap_or(Value::Null);
            if let Some(fields) = view.as_object_mut() {
                fields.insert("tree".to_owned(), Value::Array(tree.for_map(&item.space_pks)));
            }
            view
        })
        .collect();
    Ok(Ok(pretty(&maps)))
}

fn no_map(map_id: i64) -> ToolError {
    ToolError::Message(format!("No map {map_id} in this token's event"))
}

/// Django's `OrganizerSetMapSpacesTool`: the whole set of spaces a map of the token's event
/// draws, each one of the event's.
pub(super) async fn set_map_spaces(actor: &Actor, mut args: Args) -> Outcome {
    let map_id = args.int("map_id");
    let mut space_ids = args.ints("space_ids");
    refuse!(args.finish());
    let event = refuse!(token_event(actor).await?);
    if !event_maps::owned(event.pk, map_id).await? {
        return Ok(Err(no_map(map_id)));
    }
    if event_maps::attach_spaces(event.pk, map_id, &mut space_ids)
        .await?
        .is_err()
    {
        return Ok(Err(ToolError::Message(
            "A space id does not belong to this event".to_owned(),
        )));
    }
    let item = map_items(event.pk, Some(map_id)).await?.into_iter().next();
    Ok(item.map(|item| pretty(&item)).ok_or_else(|| no_map(map_id)))
}

/// Django's `OrganizerDeleteMapTool`: a map of the token's event, pictures and all, as
/// `json.dumps({"deleted": pk, "name": name}, indent=2)`.
pub(super) async fn delete_map(actor: &Actor, mut args: Args) -> Outcome {
    let map_id = args.int("map_id");
    refuse!(args.finish());
    let event = refuse!(token_event(actor).await?);
    let Some(name) = event_maps::delete(event.pk, map_id).await? else {
        return Ok(Err(no_map(map_id)));
    };
    tracing::info!(map_id, event_id = event.pk, "event map deleted over MCP");
    Ok(Ok(format!(
        "{{\n  \"deleted\": {map_id},\n  \"name\": {}\n}}",
        dumps(&name)
    )))
}
