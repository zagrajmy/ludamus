//! The public print page, Django's `PublicEventPrintView`: the participants' programme, the
//! timetable (whole event, a space subtree or a track), door cards, and the per-room
//! descriptions pages, each as A4 sheets the browser prints. Every control in the sidebar
//! rewrites its own query parameter, so each parameter falls back on bad input.

use std::collections::HashSet;

use laravel::db;
use laravel::inertia::{Page, props};
use laravel::prelude::*;
use laravel::time::civil::DateTime;
use laravel::time::{SignedDuration, Timestamp};
use qrcode::QrCode;
use qrcode::render::svg;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::{Context, Locale, parse_stored};
use crate::http::shell::{page_title, shell, show_title};
use crate::printing::{
    AreaSpace, Clock, DoorCard, Item, ScopeOption, Selection, SessionListSheet, Space, TimetableSheet, area_schedule,
    door_cards, resolve_scope, scope_options, session_list, timetable,
};
use crate::stamp::Stamp;

/// Django's `DEFAULT_RANGE_HOURS`: a start past the event's end still prints this long.
const DEFAULT_RANGE_HOURS: i64 = 6;
/// Django's `MAX_RANGE_HOURS`.
const MAX_RANGE_HOURS: i64 = 72;
/// Django's `MAX_ID_DIGITS` for an id read from the request.
const MAX_ID_DIGITS: usize = 18;
const MANAGER_ROLE: &str = "manager";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "kebab-case")]
#[ts(export, rename = "PrintMaterial")]
pub(crate) enum Material {
    SessionList,
    Timetable,
    TrackTimetable,
    DoorCards,
}

/// How a material narrows what it prints.
#[derive(PartialEq, Eq)]
enum ScopeKind {
    Event,
    Space,
    Track,
}

impl Material {
    /// The session list comes first and is the default: what a participant arriving from the
    /// event page wants to carry around.
    const ALL: [Self; 4] = [
        Self::SessionList,
        Self::Timetable,
        Self::TrackTimetable,
        Self::DoorCards,
    ];

    const fn value(self) -> &'static str {
        match self {
            Self::SessionList => "session-list",
            Self::Timetable => "timetable",
            Self::TrackTimetable => "track-timetable",
            Self::DoorCards => "door-cards",
        }
    }

    fn label(self, locale: Locale) -> String {
        match self {
            Self::SessionList => locale.t("Program for participants"),
            Self::Timetable => locale.t("Timetable"),
            Self::TrackTimetable => locale.t("Track timetable"),
            Self::DoorCards => locale.t("Door cards"),
        }
    }

    const fn scope(self) -> ScopeKind {
        match self {
            Self::SessionList => ScopeKind::Event,
            Self::Timetable | Self::DoorCards => ScopeKind::Space,
            Self::TrackTimetable => ScopeKind::Track,
        }
    }

    /// The descriptions toggle swaps the grid or the door cards for the per-room descriptions
    /// pages; the session list folds them into its rows.
    const fn swaps_for_descriptions(self) -> bool {
        matches!(self, Self::Timetable | Self::TrackTimetable | Self::DoorCards)
    }
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct MaterialOption {
    pub(crate) value: Material,
    pub(crate) label: String,
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "PrintTrack")]
pub(crate) struct TrackOption {
    pub(crate) slug: String,
    pub(crate) name: String,
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct PrintControls {
    pub(crate) materials: Vec<MaterialOption>,
    pub(crate) material: Material,
    // Offered only for a material scoped by a space subtree, and only when there is a tree.
    pub(crate) scopes: Vec<ScopeOption>,
    pub(crate) selected_scope: String,
    // Offered only for the track timetable.
    pub(crate) tracks: Vec<TrackOption>,
    pub(crate) selected_track: String,
    pub(crate) descriptions: bool,
    // The time window, offered for the timetable and the door cards.
    pub(crate) show_range: bool,
    pub(crate) range_start: String,
    pub(crate) range_hours: Option<i64>,
}

/// What every sheet's header carries.
#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct PrintHeader {
    pub(crate) event_name: String,
    pub(crate) logo: Option<String>,
    pub(crate) dates: String,
    pub(crate) qr_svg: String,
}

#[derive(Debug, Serialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export, rename = "PrintDocument")]
pub(crate) enum Document {
    Timetable(TimetableDocument),
    DoorCards(DoorCardsDocument),
    AreaSchedule(AreaScheduleDocument),
    SessionList(SessionListDocument),
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct TimetableDocument {
    pub(crate) scope_name: Option<String>,
    // False once narrowed to rooms, a track or a time window: such a sheet is a subset, so
    // its QR code is labelled as the way to the full schedule.
    pub(crate) unscoped: bool,
    pub(crate) pages: Vec<TimetableSheet>,
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct DoorCardsDocument {
    pub(crate) scope_name: Option<String>,
    pub(crate) cards: Vec<DoorCard>,
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct AreaScheduleDocument {
    pub(crate) scope_name: Option<String>,
    pub(crate) range: String,
    pub(crate) spaces: Vec<AreaSpace>,
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct SessionListDocument {
    pub(crate) pages: Vec<SessionListSheet>,
}

#[laravel::query]
#[derive(Default)]
pub(crate) struct PrintQuery {
    #[serde(default)]
    material: Option<String>,
    #[serde(default)]
    scope: Option<String>,
    #[serde(default)]
    track: Option<String>,
    #[serde(default)]
    descriptions: Option<String>,
    #[serde(default)]
    start: Option<String>,
    #[serde(default)]
    hours: Option<String>,
}

#[derive(db::FromRow)]
struct EventRow {
    id: i64,
    name: String,
    start_time: Stamp,
    end_time: Stamp,
    publication_time: Option<Stamp>,
    visibility: String,
    logo: String,
}

#[derive(db::FromRow)]
struct SpaceRow {
    id: i64,
    name: String,
    parent_id: Option<i64>,
    sort_order: i64,
    programme_order: i64,
    capacity: Option<i64>,
}

#[derive(db::FromRow)]
struct ItemRow {
    id: i64,
    start_time: Stamp,
    end_time: Stamp,
    space_id: Option<i64>,
    space_name: String,
    title: String,
    description: String,
    presenter: String,
}

#[derive(db::FromRow)]
struct TrackRow {
    id: i64,
    name: String,
    slug: String,
}

#[derive(db::FromRow)]
struct SpaceIdRow {
    space_id: i64,
}

async fn event_row(sphere_id: i64, slug: &str) -> laravel::Result<Option<EventRow>> {
    db::query!(
        "SELECT id, name, start_time, end_time, publication_time, visibility, logo
           FROM event
          WHERE sphere_id = {sphere_id} AND slug = {slug} AND deleted_at IS NULL
          LIMIT 1"
    )
    .select_one_as()
    .await
}

async fn spaces(event_id: i64) -> laravel::Result<Vec<Space>> {
    let rows: Vec<SpaceRow> = db::query!(
        r#"SELECT id, name, parent_id, "order" AS sort_order, programme_order, capacity
             FROM space WHERE event_id = {event_id} LIMIT 5000"#
    )
    .select_as()
    .await?;
    Ok(rows
        .into_iter()
        .map(|row| Space {
            id: row.id,
            name: row.name,
            parent_id: row.parent_id,
            order: row.sort_order,
            programme_order: row.programme_order,
            capacity: row.capacity,
        })
        .collect())
}

/// Django's `list_by_event` / `list_by_track` with `public_only`: scheduled, not deleted, and
/// in no private track. `track` keeps the sessions of one of this event's tracks.
async fn items(event_id: i64, track: Option<i64>) -> laravel::Result<Vec<Item>> {
    let every_track = track.is_none();
    let track = track.unwrap_or(0);
    let rows: Vec<ItemRow> = db::query!(
        "SELECT a.id AS id, a.start_time AS start_time, a.end_time AS end_time,
                a.space_id AS space_id, COALESCE(sp.name, '') AS space_name,
                s.title AS title, s.description AS description, s.facilitator_name AS presenter
           FROM agenda_item a
           JOIN session s ON s.id = a.session_id
           LEFT JOIN space sp ON sp.id = a.space_id
          WHERE s.event_id = {event_id} AND s.deleted_at IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM session_tracks pst JOIN track pt ON pt.id = pst.track_id
               WHERE pst.session_id = s.id AND pt.is_public = FALSE)
            AND ({every_track} OR EXISTS (
              SELECT 1 FROM session_tracks st WHERE st.session_id = s.id AND st.track_id = {track}))
          ORDER BY a.id
          LIMIT 5000"
    )
    .select_as()
    .await?;
    Ok(rows
        .into_iter()
        .filter_map(|row| {
            Some(Item {
                id: row.id,
                start: parse_stored(&row.start_time)?,
                end: parse_stored(&row.end_time)?,
                space_id: row.space_id,
                space_name: row.space_name,
                title: row.title,
                description: row.description,
                presenter: row.presenter,
            })
        })
        .collect())
}

async fn public_tracks(event_id: i64) -> laravel::Result<Vec<TrackRow>> {
    db::query!(
        "SELECT id, name, slug FROM track
          WHERE event_id = {event_id} AND is_public = TRUE
          ORDER BY name LIMIT 500"
    )
    .select_as()
    .await
}

async fn track_spaces(track_id: i64) -> laravel::Result<HashSet<i64>> {
    let rows: Vec<SpaceIdRow> = db::query!("SELECT space_id FROM track_spaces WHERE track_id = {track_id} LIMIT 5000")
        .select_as()
        .await?;
    Ok(rows.into_iter().map(|row| row.space_id).collect())
}

/// A manager opening the page is the signal that the organisers have printed, which
/// suppresses the pre-event reminder.
async fn mark_printed(context: &Context, event_id: i64) -> laravel::Result<()> {
    let now = context.now_stored();
    db::query!("UPDATE event SET printables_last_printed_at = {now} WHERE id = {event_id}")
        .update()
        .await?;
    tracing::info!(event_id, "printables marked printed");
    Ok(())
}

/// Django's `parse_id`: ASCII digits only, at most 18 of them.
fn parse_id(raw: Option<&str>) -> Option<i64> {
    let text = raw?.trim();
    if text.is_empty() || text.len() > MAX_ID_DIGITS || !text.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    text.parse().ok()
}

/// Python's `int()` on the hours field: surrounding blanks and a sign are allowed.
fn parse_hours(raw: Option<&str>) -> Option<i64> {
    let text = raw?.trim();
    let digits = text.strip_prefix('+').unwrap_or(text);
    let hours: i64 = digits.replace('_', "").parse().ok()?;
    Some(hours.clamp(1, MAX_RANGE_HOURS))
}

/// Django's `parse_datetime`: with an offset it names an instant, without one it is read in the
/// event's zone.
fn parse_start(context: &Context, raw: Option<&str>) -> Option<Timestamp> {
    let text = raw?.trim();
    if text.is_empty() {
        return None;
    }
    if let Ok(at) = text.parse::<Timestamp>() {
        return Some(at);
    }
    let civil: DateTime = text.parse().ok()?;
    civil
        .to_zoned_datetime(context.zone.clone())
        .ok()
        .map(|at| at.timestamp())
}

struct Range {
    start: Timestamp,
    hours: Option<i64>,
    // The requested window; `None` when neither parameter was given, which must not clip.
    window: Option<(Timestamp, Timestamp)>,
}

fn resolve_range(context: &Context, query: &PrintQuery, event: (Timestamp, Timestamp)) -> Range {
    let hours = parse_hours(query.hours.as_deref().filter(|raw| !raw.is_empty()));
    let explicit = parse_start(context, query.start.as_deref());
    let start = explicit.unwrap_or(event.0);
    if hours.is_none() && explicit.is_none() {
        return Range {
            start,
            hours,
            window: None,
        };
    }
    let end = hours.map_or_else(
        || {
            event.1.max(
                start
                    .saturating_add(SignedDuration::from_hours(DEFAULT_RANGE_HOURS))
                    .unwrap_or(start),
            )
        },
        |hours| start.saturating_add(SignedDuration::from_hours(hours)).unwrap_or(start),
    );
    Range {
        start,
        hours,
        window: Some((start, end)),
    }
}

/// Django's `qr_svg`: inline SVG, dark modules `#111827` at four pixels each, no XML declaration.
fn qr_svg(url: &str) -> String {
    qr_svg_in(url, "#111827")
}

/// Django's `qr_svg` with its `dark` colour.
pub(crate) fn qr_svg_in(url: &str, dark: &str) -> String {
    QrCode::new(url.as_bytes()).map_or_default(|code| {
        let image = code
            .render::<svg::Color<'_>>()
            .module_dimensions(4, 4)
            .dark_color(svg::Color(dark))
            .light_color(svg::Color("#ffffff"))
            .build();
        image
            .find("<svg")
            .and_then(|at| image.get(at..))
            .unwrap_or_default()
            .to_owned()
    })
}

fn header(context: &Context, event: &EventRow, slug: &str, clock: &Clock) -> PrintHeader {
    let logo = if event.logo.is_empty() {
        context.sphere.logo.as_str()
    } else {
        event.logo.as_str()
    };
    let start = parse_stored(&event.start_time).unwrap_or(Timestamp::UNIX_EPOCH);
    let end = parse_stored(&event.end_time).unwrap_or(Timestamp::UNIX_EPOCH);
    PrintHeader {
        event_name: event.name.clone(),
        logo: (!logo.is_empty()).then(|| crate::uploads::url(logo)),
        dates: format!("{}–{}", clock.format(start, "j E Y"), clock.format(end, "j E Y")),
        qr_svg: qr_svg(&format!("{}/event/{slug}/", context.sphere_origin())),
    }
}

/// Who may open the page: anyone while the event is published or unlisted, the panel's
/// people always. Returns whether the viewer manages the event.
fn admit(context: &Context, event: &EventRow) -> laravel::Result<bool> {
    let now = context.now_stored();
    let published = event.publication_time.as_deref().is_some_and(|at| at <= now.as_str());
    let is_open = published || event.visibility == "unlisted";
    if !is_open && !context.has_panel_access() {
        return Err(laravel::abort(404));
    }
    Ok(context
        .viewer
        .as_ref()
        .is_some_and(|viewer| viewer.is_superuser || viewer.sphere_role.as_deref() == Some(MANAGER_ROLE)))
}

/// What the query asks for, after every fallback.
struct Choice<'a> {
    material: Material,
    available: Vec<Material>,
    descriptions: bool,
    track: Option<&'a TrackRow>,
}

fn choose<'a>(query: &PrintQuery, tracks: &'a [TrackRow]) -> Choice<'a> {
    let requested = query.material.as_deref().unwrap_or_default();
    // A retired material still reachable from old bookmarks: the timetable with descriptions.
    let legacy = requested == "timetable-descriptions";
    let wanted_track = query.track.as_deref().unwrap_or_default();
    // A stale slug must not print the whole event: it falls back to the first track.
    let track = tracks
        .iter()
        .find(|track| !wanted_track.is_empty() && track.slug == wanted_track)
        .or_else(|| tracks.first());
    let available: Vec<Material> = Material::ALL
        .into_iter()
        .filter(|option| !tracks.is_empty() || option.scope() != ScopeKind::Track)
        .collect();
    let material = if legacy {
        Material::Timetable
    } else {
        available
            .iter()
            .copied()
            .find(|option| option.value() == requested)
            .unwrap_or(Material::SessionList)
    };
    Choice {
        material,
        available,
        descriptions: legacy || query.descriptions.as_deref() == Some("1"),
        track,
    }
}

/// The event's facts every document reads.
struct Source<'a> {
    event_id: i64,
    bounds: (Timestamp, Timestamp),
    spaces: &'a [Space],
    clock: &'a Clock,
}

async fn document(
    source: &Source<'_>,
    choice: &Choice<'_>,
    scope: Option<&(HashSet<i64>, String)>,
    window: Option<(Timestamp, Timestamp)>,
) -> laravel::Result<Document> {
    let material = choice.material;
    let clock = source.clock;
    let event_items = items(source.event_id, None).await?;
    if material == Material::SessionList {
        return Ok(Document::SessionList(SessionListDocument {
            pages: session_list(clock, source.spaces, &event_items, choice.descriptions),
        }));
    }
    let track = choice.track.filter(|_| material.scope() == ScopeKind::Track);
    let track_ids = match track {
        Some(track) => Some(track_spaces(track.id).await?),
        None => None,
    };
    let space_scope = scope.filter(|_| material.scope() == ScopeKind::Space);
    let scope_name = space_scope
        .map(|(_, name)| name.clone())
        .or_else(|| track.map(|track| track.name.clone()));
    let selection = Selection {
        spaces: source.spaces,
        scope: space_scope.map(|(ids, _)| ids),
        track_spaces: track_ids.as_ref(),
        window,
    };
    if material == Material::DoorCards && !choice.descriptions {
        return Ok(Document::DoorCards(DoorCardsDocument {
            scope_name,
            cards: door_cards(clock, &selection, &event_items),
        }));
    }
    let scoped_items = match track {
        Some(track) => items(source.event_id, Some(track.id)).await?,
        None => event_items,
    };
    if choice.descriptions && material.swaps_for_descriptions() {
        let (rooms, range) = area_schedule(clock, &selection, &scoped_items, source.bounds);
        return Ok(Document::AreaSchedule(AreaScheduleDocument {
            scope_name,
            range,
            spaces: rooms,
        }));
    }
    Ok(Document::Timetable(TimetableDocument {
        scope_name,
        unscoped: space_scope.is_none() && track.is_none() && window.is_none(),
        pages: timetable(clock, &selection, &scoped_items),
    }))
}

fn controls(
    context: &Context,
    choice: &Choice<'_>,
    tracks: &[TrackRow],
    source: &Source<'_>,
    query: (Option<i64>, &Range),
) -> PrintControls {
    let (scope_id, range) = query;
    let material = choice.material;
    PrintControls {
        materials: choice
            .available
            .iter()
            .map(|option| MaterialOption {
                value: *option,
                label: option.label(context.locale),
            })
            .collect(),
        material,
        scopes: if material.scope() == ScopeKind::Space {
            scope_options(source.spaces)
        } else {
            Vec::new()
        },
        selected_scope: scope_id.map_or_default(|id| id.to_string()),
        tracks: tracks
            .iter()
            .filter(|_| material.scope() == ScopeKind::Track)
            .map(|track| TrackOption {
                slug: track.slug.clone(),
                name: track.name.clone(),
            })
            .collect(),
        selected_track: choice.track.map_or_default(|track| track.slug.clone()),
        descriptions: choice.descriptions,
        show_range: material.scope() != ScopeKind::Event,
        range_start: source.clock.local(range.start).strftime("%Y-%m-%dT%H:%M").to_string(),
        range_hours: range.hours,
    }
}

pub(crate) async fn show(
    Params(slug): Params<String>,
    Query(query): Query<PrintQuery>,
    request: Request,
) -> laravel::Result<Page> {
    let context = Context::load(&request).await?;
    let event = event_row(context.sphere.id, &slug).await?.or_abort(404)?;
    let manages = admit(&context, &event)?;
    let spaces = spaces(event.id).await?;
    let scope_id = parse_id(query.scope.as_deref());
    let scope = match scope_id {
        Some(id) => Some(resolve_scope(&spaces, id).or_abort(404)?),
        None => None,
    };
    if manages {
        mark_printed(&context, event.id).await?;
    }

    let clock = Clock {
        locale: context.locale,
        zone: context.zone.clone(),
    };
    let source = Source {
        event_id: event.id,
        bounds: (
            parse_stored(&event.start_time).unwrap_or(Timestamp::UNIX_EPOCH),
            parse_stored(&event.end_time).unwrap_or(Timestamp::UNIX_EPOCH),
        ),
        spaces: &spaces,
        clock: &clock,
    };
    let range = resolve_range(&context, &query, source.bounds);
    let tracks = public_tracks(event.id).await?;
    let choice = choose(&query, &tracks);
    let document = document(&source, &choice, scope.as_ref(), range.window).await?;
    let controls = controls(&context, &choice, &tracks, &source, (scope_id, &range));
    let print_header = header(&context, &event, &slug, &clock);
    show_title(page_title(
        &context,
        &format!("{} • {}", event.name, context.locale.t("Print")),
        true,
    ));
    let shell = shell(&context).await?;
    Ok(laravel::inertia::render(
        "Print",
        props! { shell, controls, header => print_header, document },
    ))
}
