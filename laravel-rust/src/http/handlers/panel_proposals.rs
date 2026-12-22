//! The panel's proposal pages for an event: Django's `ProposalsPageView` (the filtered
//! list and its "Recently deleted" section), `ProposalDetailPageView`, and the delete and
//! restore actions. Every id in a URL is read inside the event the URL names.

use crate::write;
use std::collections::HashMap;

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Locale;
use crate::http::handlers::accept;
use crate::http::handlers::event::duration_label;
use crate::http::handlers::panel_columns as columns;
use crate::http::handlers::panel_export::{self as export, Cells};
use crate::http::handlers::panel_list_order::{self as order, SortValue};
use crate::http::handlers::panel_proposal_cards as cards;
use crate::http::panel::{Choice, Named, Pages, Panel, pages, panel, query_pairs, query_value, safe_next};
use crate::http::shell::encode_next;
use crate::stamp::Stamp;

const STATUSES: [(&str, &str); 4] = [
    ("pending", "Pending"),
    ("accepted", "Accepted"),
    ("on_hold", "On hold"),
    ("rejected", "Rejected"),
];
const SCHEDULED: &str = "scheduled";
const STATUS_ALL: &str = "all";
const MULTI_TRACKS: &str = "multi";

#[derive(db::FromRow)]
struct Id {
    id: i64,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct TrackOption {
    id: i64,
    name: String,
    managed: bool,
}

#[derive(db::FromRow)]
struct ListRow {
    id: i64,
    title: String,
    facilitator_name: String,
    category_name: String,
    status: String,
    creation_time: Stamp,
    is_scheduled: bool,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ProposalListItem")]
struct ListItem {
    id: i64,
    title: String,
    host: String,
    category: String,
    status: String,
    is_scheduled: bool,
    created: String,
    /// Django's `column_values` for the `field_<pk>` columns the list shows.
    cells: HashMap<String, String>,
}

fn list_item(panel: &Panel, row: ListRow, cells: HashMap<String, String>) -> ListItem {
    let context = &panel.context;
    ListItem {
        cells,
        created: context
            .local(&row.creation_time)
            .map_or_default(|at| crate::dates::render(context.locale, &at, "d M Y H:i")),
        id: row.id,
        title: row.title,
        host: row.facilitator_name,
        category: row.category_name,
        status: row.status,
        is_scheduled: row.is_scheduled,
    }
}

#[laravel::query]
#[derive(Default)]
pub(crate) struct Filters {
    #[serde(default)]
    search: Option<String>,
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    category: Option<String>,
    #[serde(default)]
    track: Option<String>,
    #[serde(default)]
    sort: Option<String>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ProposalFilters")]
struct Shown {
    search: String,
    status: String,
    category: String,
    track: String,
    /// Django's `filter_sort`: empty when the list is in its own order, newest first.
    sort: String,
}

/// Django's `TrackPanelService.track_filter`: an organizer who manages exactly one track
/// lands on it unless the URL names a track; a track of another event is a 404.
pub(crate) fn selected_track(requested: Option<&str>, tracks: &[TrackOption]) -> laravel::Result<Option<i64>> {
    let managed: Vec<i64> = tracks
        .iter()
        .filter(|track| track.managed)
        .map(|track| track.id)
        .collect();
    let Some(requested) = requested else {
        return Ok(match managed.as_slice() {
            [only] => Some(*only),
            _ => None,
        });
    };
    let Ok(id) = requested.trim().parse::<i64>() else {
        return Ok(None);
    };
    if tracks.iter().any(|track| track.id == id) {
        Ok(Some(id))
    } else {
        Err(laravel::abort(404))
    }
}

fn status_choices(panel: &Panel) -> Vec<Choice> {
    STATUSES
        .iter()
        .map(|(value, label)| Choice {
            value: (*value).to_owned(),
            label: panel.t(label),
        })
        .chain(std::iter::once(Choice {
            value: SCHEDULED.to_owned(),
            label: panel.t("Scheduled"),
        }))
        .collect()
}

pub(crate) async fn track_options(event_id: i64, user_id: i64) -> laravel::Result<Vec<TrackOption>> {
    let mut tracks: Vec<TrackOption> = db::query!(
        "SELECT t.id AS id, t.name AS name FROM track t WHERE t.event_id = {event_id} ORDER BY t.name, t.id"
    )
    .select_as::<Named>()
    .await?
    .into_iter()
    .map(|track| TrackOption {
        id: track.id,
        name: track.name,
        managed: false,
    })
    .collect();
    let managed: Vec<Id> = db::query!(
        "SELECT tm.track_id AS id FROM track_managers tm JOIN track t ON t.id = tm.track_id
         WHERE t.event_id = {event_id} AND tm.user_id = {user_id}"
    )
    .select_as()
    .await?;
    for track in &mut tracks {
        track.managed = managed.iter().any(|row| row.id == track.id);
    }
    tracks.sort_by_key(|track| !track.managed);
    Ok(tracks)
}

struct ListQuery<'a> {
    event_id: i64,
    category_id: Option<i64>,
    status: &'a str,
    search: &'a str,
    track_id: Option<i64>,
    multi: bool,
}

/// Django's `list_sessions_by_event`: a status other than "scheduled" means that status
/// and off the timetable; the search reaches the stored field answers, JSON-encoded too.
async fn list_rows(query: &ListQuery<'_>) -> laravel::Result<Vec<ListRow>> {
    let ListQuery {
        event_id,
        category_id,
        status,
        search,
        track_id,
        multi,
    } = *query;
    let pattern = format!("%{search}%");
    let encoded = format!(
        "%{}%",
        serde_json::Value::String(search.to_owned())
            .to_string()
            .trim_matches('"')
    );
    db::query!(
        "SELECT s.id AS id, s.title AS title, s.facilitator_name AS facilitator_name,
                COALESCE(c.name, '') AS category_name, s.status AS status, s.creation_time AS creation_time,
                EXISTS (SELECT 1 FROM agenda_item a WHERE a.session_id = s.id) AS is_scheduled
         FROM session s LEFT JOIN proposal_category c ON c.id = s.category_id
         WHERE s.event_id = {event_id} AND s.deleted_at IS NULL
           AND ({category_id} IS NULL OR s.category_id = {category_id})
           AND ({status} = '' OR ({status} = 'scheduled' AND EXISTS (SELECT 1 FROM agenda_item a WHERE a.session_id = s.id))
                OR (s.status = {status} AND NOT EXISTS (SELECT 1 FROM agenda_item a WHERE a.session_id = s.id)))
           AND ({search} = '' OR LOWER(s.title) LIKE LOWER({pattern}) OR LOWER(s.facilitator_name) LIKE LOWER({pattern})
                OR EXISTS (SELECT 1 FROM \"user\" u WHERE u.id = s.presenter_id AND LOWER(u.name) LIKE LOWER({pattern}))
                OR EXISTS (SELECT 1 FROM session_field_value v WHERE v.session_id = s.id
                           AND (LOWER(CAST(v.value AS TEXT)) LIKE LOWER({pattern}) OR LOWER(CAST(v.value AS TEXT)) LIKE LOWER({encoded}))))
           AND ({track_id} IS NULL OR EXISTS (SELECT 1 FROM session_tracks st
                                               WHERE st.session_id = s.id AND st.track_id = {track_id}))
           AND (NOT {multi} OR (SELECT COUNT(DISTINCT mt.track_id) FROM session_tracks mt
                                WHERE mt.session_id = s.id) > 1)
         ORDER BY s.creation_time DESC, s.id DESC"
    )
    .select_as()
    .await
}

async fn deleted_rows(event_id: i64) -> laravel::Result<Vec<ListRow>> {
    db::query!(
        "SELECT s.id AS id, s.title AS title, s.facilitator_name AS facilitator_name,
                COALESCE(c.name, '') AS category_name, s.status AS status, s.creation_time AS creation_time,
                EXISTS (SELECT 1 FROM agenda_item a WHERE a.session_id = s.id) AS is_scheduled
         FROM session s LEFT JOIN proposal_category c ON c.id = s.category_id
         WHERE s.event_id = {event_id} AND s.deleted_at IS NOT NULL
         ORDER BY s.creation_time DESC, s.id DESC"
    )
    .select_as()
    .await
}

/// A select session field the list filters on, its options and the chosen one.
#[derive(Serialize, TS)]
#[ts(export, rename = "ProposalFieldFilter")]
struct FieldFilter {
    id: i64,
    name: String,
    options: Vec<Choice>,
    value: String,
}

#[derive(db::FromRow)]
struct OptionRow {
    field_id: i64,
    label: String,
    value: String,
}

#[derive(db::FromRow)]
struct Answered {
    session_id: i64,
    value: String,
}

/// Django's `field_<pk>` filters: only the event's select fields, each an exact answer, all
/// of them at once. A key naming another event's field or a free-text one is dropped.
async fn field_filters(panel: &Panel, mut rows: Vec<ListRow>) -> laravel::Result<(Vec<FieldFilter>, Vec<ListRow>)> {
    let event_id = panel.event.id;
    let fields: Vec<Named> = db::query!(
        "SELECT id, name FROM session_field WHERE event_id = {event_id} AND field_type = 'select'
         ORDER BY \"order\", name, id"
    )
    .select_as()
    .await?;
    let options: Vec<OptionRow> = db::query!(
        "SELECT o.field_id AS field_id, o.label AS label, o.value AS value FROM session_field_option o
         JOIN session_field f ON f.id = o.field_id
         WHERE f.event_id = {event_id} ORDER BY o.\"order\", o.id"
    )
    .select_as()
    .await?;
    let requested = query_pairs(panel.context.query.as_deref());
    let mut filters = Vec::with_capacity(fields.len());
    for field in fields {
        let key = format!("field_{}", field.id);
        let value = query_value(&requested, &key);
        if !value.is_empty() {
            let field_id = field.id;
            // NOTE: Python's `json.dumps` escapes non-ASCII, so the stored text is compared decoded.
            let answered: Vec<Answered> = db::query!(
                "SELECT session_id, CAST(value AS TEXT) AS value FROM session_field_value WHERE field_id = {field_id}"
            )
            .select_as()
            .await?;
            let wanted = serde_json::Value::String(value.clone());
            rows.retain(|row| {
                answered.iter().any(|answer| {
                    answer.session_id == row.id
                        && serde_json::from_str::<serde_json::Value>(&answer.value).ok().as_ref() == Some(&wanted)
                })
            });
        }
        filters.push(FieldFilter {
            options: options
                .iter()
                .filter(|option| option.field_id == field.id)
                .map(|option| Choice {
                    value: option.value.clone(),
                    label: option.label.clone(),
                })
                .collect(),
            id: field.id,
            name: field.name,
            value,
        });
    }
    Ok((filters, rows))
}

/// The list's status filter: absent means the pending backlog, unknown means every status.
fn status_filter(raw: Option<String>) -> String {
    let raw = raw.unwrap_or_else(|| "pending".to_owned());
    if raw == SCHEDULED || STATUSES.iter().any(|(value, _)| *value == raw) {
        raw
    } else {
        String::new()
    }
}

/// Django's `_SESSION_SORT_FIELDS`.
fn builtin_sort_value(row: &ListRow, key: &str) -> Option<SortValue> {
    match key {
        "title" => Some(SortValue::text(&row.title)),
        "host" => Some(SortValue::text(&row.facilitator_name)),
        "category" => (!row.category_name.is_empty()).then(|| SortValue::text(&row.category_name)),
        "status" => Some(SortValue::text(&row.status)),
        "created" => Some(SortValue::text(row.creation_time.as_str())),
        _ => None,
    }
}

/// Django's `list_sessions_by_event` order: the asked column and then the newest id first;
/// a key it does not know leaves the list as it came, newest first.
async fn order_rows(rows: &mut [ListRow], sort: &str) -> laravel::Result<()> {
    let (key, descending) = order::direction(sort);
    let field_id = order::field_id(key);
    let known = ["title", "host", "category", "status", "created"].contains(&key);
    if field_id.is_none() && !known {
        return Ok(());
    }
    let answers: Vec<Answered> =
        match field_id {
            Some(field_id) => db::query!(
                "SELECT session_id, CAST(value AS TEXT) AS value FROM session_field_value WHERE field_id = {field_id}"
            )
            .select_as()
            .await?,
            None => Vec::new(),
        };
    let answered: HashMap<i64, String> = answers
        .into_iter()
        .map(|answer| (answer.session_id, answer.value))
        .collect();
    let value = |row: &ListRow| match field_id {
        Some(_) => answered.get(&row.id).map(|answer| SortValue::text(answer)),
        None => builtin_sort_value(row, key),
    };
    rows.sort_by(|left, right| {
        order::by_value(value(left).as_ref(), value(right).as_ref(), descending).then_with(|| right.id.cmp(&left.id))
    });
    Ok(())
}

struct Filtered {
    tracks: Vec<TrackOption>,
    categories: Vec<Named>,
    multi: bool,
    track_id: Option<i64>,
    category_id: Option<i64>,
    status: String,
    search: String,
    sort: String,
    session_fields: Vec<FieldFilter>,
    rows: Vec<ListRow>,
}

/// Django's `read_proposal_query`: the one reader of the list's filters, for the list
/// and its export alike.
async fn filtered(panel: &Panel, filters: &Filters) -> laravel::Result<Filtered> {
    let (event_id, user_id) = (panel.event.id, panel.user_id);
    let tracks = track_options(event_id, user_id).await?;
    let multi = filters.track.as_deref() == Some(MULTI_TRACKS);
    let track_id = selected_track(filters.track.as_deref(), &tracks)?;

    let categories: Vec<Named> =
        db::query!("SELECT id, name FROM proposal_category WHERE event_id = {event_id} ORDER BY name, id")
            .select_as()
            .await?;
    let requested_category = filters
        .category
        .as_deref()
        .and_then(|raw| raw.trim().parse::<i64>().ok());
    let category_id = requested_category.filter(|id| categories.iter().any(|category| category.id == *id));

    let status = status_filter(filters.status.clone());
    let search = filters.search.clone().unwrap_or_default().trim().to_owned();

    let rows = list_rows(&ListQuery {
        event_id,
        category_id,
        status: &status,
        search: &search,
        track_id,
        multi,
    })
    .await?;
    let (session_fields, mut rows) = field_filters(panel, rows).await?;
    let sort = filters.sort.as_deref().map_or_default(|sort| sort.trim().to_owned());
    order_rows(&mut rows, &sort).await?;
    Ok(Filtered {
        tracks,
        categories,
        multi,
        track_id,
        category_id,
        status,
        search,
        sort,
        session_fields,
        rows,
    })
}

/// Django's `PROPOSAL_EXPORT_CELLS` over the filtered list: each row's id and its
/// built-in cells by column key.
pub(crate) async fn export_rows(
    panel: &Panel,
    filters: &Filters,
) -> laravel::Result<Vec<crate::http::handlers::panel_export::ExportRow>> {
    let rows = filtered(panel, filters).await?.rows;
    let statuses = status_choices(panel);
    Ok(rows
        .into_iter()
        .map(|row| {
            let status = statuses
                .iter()
                .find(|choice| choice.value == row.status)
                .map_or_else(|| row.status.clone(), |choice| choice.label.clone());
            let created = panel
                .context
                .local(&row.creation_time)
                .map_or_default(|at| at.strftime("%Y-%m-%d").to_string());
            let scheduled = value_text(panel, &serde_json::Value::Bool(row.is_scheduled));
            let cells = vec![
                ("title", row.title),
                ("host", row.facilitator_name),
                ("category", row.category_name),
                ("status", status),
                ("created", created),
                ("scheduled", scheduled),
            ];
            (row.id, cells)
        })
        .collect())
}

/// Django's `pagination_context` and `_build_column_values`: the rows of the asked page, each
/// with the answers its `field_<pk>` columns show.
async fn page_items(
    panel: &Panel,
    rows: Vec<ListRow>,
    pages: &Pages,
    shown: &[columns::Column],
) -> laravel::Result<Vec<ListItem>> {
    let rows: Vec<ListRow> = rows
        .into_iter()
        .skip(usize::try_from(pages.offset()).unwrap_or_default())
        .take(usize::try_from(pages.per_page()).unwrap_or_default())
        .collect();
    let ids: Vec<i64> = rows.iter().map(|row| row.id).collect();
    let mut cells = Cells::new();
    export::field_cells(panel, export::List::Proposals, &ids, shown, &mut cells).await?;
    Ok(rows
        .into_iter()
        .map(|row| {
            let fields = cells.remove(&row.id).unwrap_or_default();
            list_item(panel, row, fields)
        })
        .collect())
}

pub(crate) async fn index(
    Params(slug): Params<String>,
    Query(filters): Query<Filters>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let event_id = panel.event.id;
    let found = filtered(&panel, &filters).await?;
    let deleted = deleted_rows(event_id).await?;
    let total = db::query!("SELECT COUNT(*) FROM session WHERE event_id = {event_id} AND deleted_at IS NULL")
        .scalar::<i64>()
        .await?
        .unwrap_or(0);

    let shown = Shown {
        status: if found.status.is_empty() {
            STATUS_ALL.to_owned()
        } else {
            found.status.clone()
        },
        category: found.category_id.map_or_default(|id| id.to_string()),
        track: if found.multi {
            MULTI_TRACKS.to_owned()
        } else {
            found.track_id.map_or_default(|id| id.to_string())
        },
        search: found.search,
        sort: found.sort,
    };
    let matched = i64::try_from(found.rows.len()).unwrap_or(i64::MAX);
    let pages = pages(&query_pairs(panel.context.query.as_deref()), matched);
    let columns = columns::shown(&panel, columns::List::Proposals).await?;
    let proposals = page_items(&panel, found.rows, &pages, &columns).await?;
    let deleted: Vec<ListItem> = deleted
        .into_iter()
        .map(|row| list_item(&panel, row, HashMap::new()))
        .collect();
    panel.set_title("Proposals");

    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render(
        "Panel/Proposals",
        props! {
            shell,
            chrome,
            proposals,
            deleted,
            hasProposals => total > 0,
            statusFiltered => !found.status.is_empty(),
            filters => shown,
            statuses => status_choices(&panel),
            categories => found.categories,
            tracks => found.tracks,
            sessionFields => found.session_fields,
            columns,
            pages,
            fullPath => panel.context.full_path(),
        },
    )
    .into_response())
}

#[derive(db::FromRow)]
struct DetailRow {
    id: i64,
    title: String,
    slug: String,
    description: String,
    status: String,
    creation_time: Stamp,
    modification_time: Stamp,
    participants_limit: i64,
    min_age: i64,
    duration: String,
    contact_email: String,
    facilitator_name: String,
    cover_image: String,
    category_name: Option<String>,
    presenter_name: Option<String>,
    presenter_email: Option<String>,
}

#[derive(db::FromRow)]
struct AgendaRow {
    space_name: Option<String>,
    start_time: Stamp,
    end_time: Stamp,
}

#[derive(db::FromRow)]
struct AnswerRow {
    name: String,
    value: String,
    is_public: bool,
}

/// A session field's answer as the detail page shows it.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ProposalFieldAnswer")]
struct FieldAnswer {
    name: String,
    value: String,
    /// A public field's answer shows on the schedule; a private one is masked in session replay.
    is_public: bool,
}

/// Django's `format_field_value`: a list joined with commas, a flag as Yes or No.
pub(crate) fn value_text(panel: &Panel, value: &serde_json::Value) -> String {
    match value {
        serde_json::Value::Array(items) => items
            .iter()
            .map(|item| item.as_str().map_or_else(|| item.to_string(), str::to_owned))
            .collect::<Vec<_>>()
            .join(", "),
        serde_json::Value::Bool(flag) => panel.t(if *flag { "Yes" } else { "No" }),
        serde_json::Value::String(text) => text.clone(),
        other @ (serde_json::Value::Null | serde_json::Value::Number(_) | serde_json::Value::Object(_)) => {
            other.to_string()
        }
    }
}

/// A proposal's session field answers, in the fields' order.
async fn field_answers(panel: &Panel, proposal_id: i64) -> laravel::Result<Vec<FieldAnswer>> {
    let event_id = panel.event.id;
    let answers: Vec<AnswerRow> = db::query!(
        "SELECT f.name AS name, CAST(v.value AS TEXT) AS value, f.is_public AS is_public
         FROM session_field_value v JOIN session_field f ON f.id = v.field_id
         WHERE v.session_id = {proposal_id} AND f.event_id = {event_id}
         ORDER BY f.\"order\", f.name"
    )
    .select_as()
    .await?;
    Ok(answers
        .into_iter()
        .map(|answer| FieldAnswer {
            value: serde_json::from_str(&answer.value).map_or(answer.value, |parsed| value_text(panel, &parsed)),
            name: answer.name,
            is_public: answer.is_public,
        })
        .collect())
}

#[derive(Serialize, TS, db::FromRow)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct FacilitatorLink {
    slug: String,
    display_name: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ProposalDetailData")]
struct Detail {
    id: i64,
    title: String,
    slug: String,
    description: String,
    status: String,
    created: String,
    modified: String,
    participants_limit: i64,
    min_age: i64,
    duration: String,
    contact_email: String,
    host: String,
    category: Option<String>,
    presenter: Option<String>,
    scheduled: Option<String>,
}

/// Django's `DATETIME_FORMAT` and `TIME_FORMAT` for the two languages the site speaks.
pub(crate) const fn formats(locale: Locale) -> (&'static str, &'static str) {
    match locale {
        Locale::En => ("N j, Y, P", "P"),
        Locale::Pl => ("j E Y H:i", "H:i"),
    }
}

pub(crate) fn local_label(panel: &Panel, stored: &str, format: &str) -> String {
    panel
        .context
        .local(stored)
        .map_or_default(|at| crate::dates::render(panel.context.locale, &at, format))
}

fn not_found(panel: &Panel, back: String) -> laravel::Result<Response> {
    inertia::flash("error", panel.t("Proposal not found."))?;
    Ok(Redirect::to(back).into_response())
}

fn back_to_list(panel: &Panel, request: &Request) -> String {
    safe_next(request, panel.url("proposals/"))
}

pub(crate) async fn show(
    Params((slug, proposal_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let event_id = panel.event.id;
    let back = back_to_list(&panel, &request);
    let row: Option<DetailRow> = db::query!(
        "SELECT s.id AS id, s.title AS title, s.slug AS slug, s.description AS description, s.status AS status,
                s.creation_time AS creation_time, s.modification_time AS modification_time,
                s.participants_limit AS participants_limit, s.min_age AS min_age, s.duration AS duration,
                s.contact_email AS contact_email, s.facilitator_name AS facilitator_name,
                s.cover_image AS cover_image,
                c.name AS category_name, u.name AS presenter_name, u.email AS presenter_email
         FROM session s
         LEFT JOIN proposal_category c ON c.id = s.category_id
         LEFT JOIN \"user\" u ON u.id = s.presenter_id
         WHERE s.id = {proposal_id} AND s.event_id = {event_id} AND s.deleted_at IS NULL"
    )
    .select_one_as()
    .await?;
    let Some(row) = row else {
        return not_found(&panel, panel.url("proposals/"));
    };
    let agenda: Option<AgendaRow> = db::query!(
        "SELECT sp.name AS space_name, a.start_time AS start_time, a.end_time AS end_time
         FROM agenda_item a LEFT JOIN space sp ON sp.id = a.space_id WHERE a.session_id = {proposal_id}"
    )
    .select_one_as()
    .await?;
    let facilitators: Vec<FacilitatorLink> = db::query!(
        "SELECT f.slug AS slug, f.display_name AS display_name
         FROM session_facilitators sf JOIN facilitator f ON f.id = sf.facilitator_id
         WHERE sf.session_id = {proposal_id} AND f.event_id = {event_id} AND f.deleted_at IS NULL
         ORDER BY f.display_name, f.id"
    )
    .select_as()
    .await?;
    let field_values = field_answers(&panel, proposal_id).await?;
    let known = cards::Known {
        id: proposal_id,
        cover_image: &row.cover_image,
        starts: agenda.as_ref().map(|item| &item.start_time),
    };
    let cards = cards::load(&panel, &known).await?;

    let (date_time, time) = formats(panel.context.locale);
    let scheduled = agenda.map(|item| {
        let space = item.space_name.unwrap_or_else(|| panel.t("No space"));
        panel
            .t("Scheduled in %(space)s, %(start)s – %(end)s")
            .replace("%(space)s", &space)
            .replace("%(start)s", &local_label(&panel, &item.start_time, date_time))
            .replace("%(end)s", &local_label(&panel, &item.end_time, time))
    });
    let detail = Detail {
        created: local_label(&panel, &row.creation_time, date_time),
        modified: local_label(&panel, &row.modification_time, date_time),
        duration: duration_label(&row.duration),
        presenter: row
            .presenter_name
            .zip(row.presenter_email)
            .map(|(name, email)| format!("{name} · {email}")),
        id: row.id,
        title: row.title,
        slug: row.slug,
        description: row.description,
        status: row.status,
        participants_limit: row.participants_limit,
        min_age: row.min_age,
        contact_email: row.contact_email,
        host: row.facilitator_name,
        category: row.category_name,
        scheduled,
    };
    panel.set_title_text(&format!("{} • {}", detail.title, panel.t("Proposals")));

    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render(
        "Panel/ProposalDetail",
        props! { shell, chrome, proposal => detail, facilitators, fieldValues => field_values, cards, back },
    )
    .into_response())
}

#[derive(db::FromRow)]
struct Placed {
    id: i64,
    space_id: Option<i64>,
    start_time: Stamp,
    end_time: Stamp,
}

/// Django's `SessionDeletionService.soft_delete` by `user_id`: a placed session leaves the
/// timetable first (back to pending, with the unassignment logged), then the row is marked
/// deleted. `false` when the event has no such live session.
pub(crate) async fn soft_delete(
    (event_id, user_id): (i64, i64),
    proposal_id: i64,
    now: &Stamp,
) -> laravel::Result<bool> {
    write::transaction(async |tx| {
        let alive = db::query!(
            tx,
            "SELECT id FROM session WHERE id = {proposal_id} AND event_id = {event_id} AND deleted_at IS NULL"
        )
        .scalar::<i64>()
        .await?;
        if alive.is_none() {
            return Ok(false);
        }
        let placed: Option<Placed> = db::query!(
            tx,
            "SELECT id, space_id, start_time, end_time FROM agenda_item WHERE session_id = {proposal_id}"
        )
        .select_one_as()
        .await?;
        if let Some(Placed {
            id: agenda_id,
            space_id,
            start_time: start,
            end_time: end,
        }) = placed
        {
            db::query!(tx, "DELETE FROM agenda_item WHERE id = {agenda_id}")
                .update()
                .await?;
            db::query!(
                tx,
                "UPDATE session SET status = 'pending', schedule_confirmed = FALSE WHERE id = {proposal_id}"
            )
            .update()
            .await?;
            db::query!(
                tx,
                "INSERT INTO schedule_change_log (action, old_start_time, old_end_time, new_start_time, new_end_time,
                     creation_time, event_id, new_space_id, old_space_id, session_id, user_id, acknowledged_by_id,
                     acknowledgement_time, important, moved_from_id)
                 VALUES ('unassign', {start}, {end}, NULL, NULL, {now}, {event_id}, NULL, {space_id}, {proposal_id},
                     {user_id}, NULL, NULL, FALSE, NULL)"
            )
            .insert()
            .await?;
        }
        db::query!(tx, "UPDATE session SET deleted_at = {now} WHERE id = {proposal_id}")
            .update()
            .await?;
        Ok(true)
    })
    .await
}

/// Django's `SessionDeletionService.restore`: `false` when the event has no such deleted session.
pub(crate) async fn restore_deleted(event_id: i64, proposal_id: i64) -> laravel::Result<bool> {
    let restored = db::query!(
        "UPDATE session SET deleted_at = NULL
         WHERE id = {proposal_id} AND event_id = {event_id} AND deleted_at IS NOT NULL"
    )
    .update()
    .await?;
    Ok(restored > 0)
}

pub(crate) async fn destroy(
    Params((slug, proposal_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let back = back_to_list(&panel, &request);
    let (event_id, user_id) = (panel.event.id, panel.user_id);
    let now = panel.context.now_stored();
    if !soft_delete((event_id, user_id), proposal_id, &now).await? {
        return not_found(&panel, back);
    }
    crate::note!(event_id, session_id = proposal_id, user_id, "proposal deleted");
    inertia::flash("success", panel.t("Proposal deleted."))?;
    Ok(Redirect::to(back).into_response())
}

pub(crate) async fn restore(
    Params((slug, proposal_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let back = back_to_list(&panel, &request);
    let event_id = panel.event.id;
    if !restore_deleted(event_id, proposal_id).await? {
        return not_found(&panel, back);
    }
    crate::note!(
        event_id,
        session_id = proposal_id,
        user_id = panel.user_id,
        "proposal restored"
    );
    inertia::flash("success", panel.t("Proposal restored."))?;
    Ok(Redirect::to(back).into_response())
}

/// Django's status transitions: the stored status and the flash each one leaves.
const TRANSITIONS: [(&str, &str, &str); 4] = [
    ("pending", "pending", "Proposal moved back to pending."),
    ("accept", "accepted", "Proposal accepted."),
    ("hold", "on_hold", "Proposal put on hold."),
    ("reject", "rejected", "Proposal rejected."),
];

#[derive(db::FromRow)]
struct StatusRow {
    title: String,
    status: String,
    contact_email: String,
    contact_language: String,
    placed: bool,
}

enum Transition {
    Missing,
    Scheduled,
    Done,
}

/// Django's `proposal_detail_url`: the detail page, still carrying the list's `next`.
fn detail_with_next(panel: &Panel, request: &Request, proposal_id: i64) -> String {
    let detail = panel.url(&format!("proposals/{proposal_id}/"));
    let back = safe_next(request, String::new());
    if back.is_empty() {
        detail
    } else {
        format!("{detail}?next={}", encode_next(&back))
    }
}

/// Django's `ProposalStatusService._set_status` for one proposal of this event, with the
/// acceptance mails it owes; the caller sends them once the transaction is in.
async fn transition(panel: &Panel, proposal_id: i64, target: &'static str) -> laravel::Result<Transition> {
    let (event_id, event_name) = (panel.event.id, panel.event.name.clone());
    let now = panel.context.now_stored();
    let url = format!("{}/event/{}/", panel.context.sphere_origin(), panel.event.slug);
    write::transaction(async |tx| {
        let row: Option<StatusRow> = db::query!(
            tx,
            "SELECT s.title AS title, s.status AS status, s.contact_email AS contact_email,
                    s.contact_language AS contact_language,
                    EXISTS (SELECT 1 FROM agenda_item a WHERE a.session_id = s.id) AS placed
             FROM session s WHERE s.id = {proposal_id} AND s.event_id = {event_id} AND s.deleted_at IS NULL"
        )
        .select_one_as()
        .await?;
        let Some(row) = row else {
            return Ok(Transition::Missing);
        };
        if target != "accepted" && row.placed {
            return Ok(Transition::Scheduled);
        }
        db::query!(
            tx,
            "UPDATE session SET status = {target}, modification_time = {now} WHERE id = {proposal_id}"
        )
        .update()
        .await?;
        if target != "accepted" || row.status == "accepted" {
            return Ok(Transition::Done);
        }
        let accepted = accept::Accepted {
            session_id: proposal_id,
            title: &row.title,
            event_name: &event_name,
            contact_email: &row.contact_email,
            contact_language: &row.contact_language,
            placed: row.placed,
        };
        let link = if row.placed {
            format!("{url}?session={proposal_id}")
        } else {
            url.clone()
        };
        accept::announce(tx, &accepted, &link, &now).await?;
        Ok(Transition::Done)
    })
    .await
}

/// Django's `ProposalStatusService._set_status`: a placed session can only be accepted,
/// and the first acceptance tells the people behind it.
pub(crate) async fn status(
    Params((slug, proposal_id, action)): Params<(String, i64, String)>,
    request: Request,
) -> laravel::Result<Response> {
    let Some(&(_, target, message)) = TRANSITIONS.iter().find(|(name, ..)| *name == action) else {
        return Err(laravel::abort(404));
    };
    let panel = panel!(request, slug, true);
    let detail = detail_with_next(&panel, &request, proposal_id);
    let event_id = panel.event.id;
    let outcome = transition(&panel, proposal_id, target).await?;
    match outcome {
        Transition::Missing => not_found(&panel, back_to_list(&panel, &request)),
        Transition::Scheduled => {
            inertia::flash(
                "error",
                panel.t("This session is scheduled and can only be accepted. Remove it from the timetable to change its status."),
            )?;
            Ok(Redirect::to(detail).into_response())
        }
        Transition::Done => {
            crate::note!(
                event_id,
                session_id = proposal_id,
                status = target,
                user_id = panel.user_id,
                "proposal status set"
            );
            inertia::flash("success", panel.t(message))?;
            Ok(Redirect::to(detail).into_response())
        }
    }
}

#[laravel::input]
pub(crate) struct BulkStatusInput {
    #[serde(default)]
    action: String,
    #[serde(default)]
    proposal_ids: Vec<i64>,
}

/// Django's `ProposalBulkStatusActionView`: one transition for each picked proposal of
/// this event, then one message for each outcome.
pub(crate) async fn bulk_status(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let back = back_to_list(&panel, &request);
    let input: BulkStatusInput = request.parse()?;
    let Some(&(_, target, _)) = TRANSITIONS.iter().find(|(name, ..)| *name == input.action) else {
        inertia::flash("error", panel.t("Unknown bulk action."))?;
        return Ok(Redirect::to(back).into_response());
    };
    let mut ids = input.proposal_ids;
    ids.sort_unstable();
    ids.dedup();
    if ids.is_empty() {
        inertia::flash("warning", panel.t("No proposals selected."))?;
        return Ok(Redirect::to(back).into_response());
    }
    let (mut applied, mut scheduled, mut missing) = (0_u64, 0_u64, 0_u64);
    for &proposal_id in &ids {
        match transition(&panel, proposal_id, target).await? {
            Transition::Done => applied = applied.saturating_add(1),
            Transition::Scheduled => scheduled = scheduled.saturating_add(1),
            Transition::Missing => missing = missing.saturating_add(1),
        }
    }
    let event_id = panel.event.id;
    crate::note!(
        event_id,
        status = target,
        applied,
        scheduled,
        missing,
        user_id = panel.user_id,
        "proposal statuses set in bulk"
    );
    let locale = panel.context.locale;
    let counted = |singular: &str, plural: &str, count: u64| {
        locale
            .n(singular, plural, count)
            .replace("%(count)d", &count.to_string())
    };
    if applied > 0 {
        inertia::flash(
            "success",
            counted("%(count)d proposal updated.", "%(count)d proposals updated.", applied),
        )?;
    }
    if scheduled > 0 {
        inertia::flash(
            "warning",
            counted(
                "%(count)d scheduled proposal was skipped; remove it from the timetable to change its status.",
                "%(count)d scheduled proposals were skipped; remove them from the timetable to change their status.",
                scheduled,
            ),
        )?;
    }
    if missing > 0 {
        inertia::flash(
            "error",
            counted(
                "%(count)d proposal could not be found.",
                "%(count)d proposals could not be found.",
                missing,
            ),
        )?;
    }
    Ok(Redirect::to(back).into_response())
}

#[laravel::input]
pub(crate) struct SetFacilitatorsInput {
    facilitator_ids: Option<String>,
}

/// Django's `parse_ids`: form posts repeat no keys here, so the ids arrive comma-joined;
/// anything that is not an id is dropped.
fn posted_ids(raw: Option<&str>) -> Vec<i64> {
    let mut ids: Vec<i64> = raw
        .unwrap_or_default()
        .split(',')
        .filter_map(|id| id.trim().parse().ok())
        .collect();
    ids.sort_unstable();
    ids.dedup();
    ids
}

/// Django's `ProposalSetFacilitatorsActionView`: the proposal's presenters replaced by the
/// named facilitators of this event; ids of other events' facilitators are dropped.
pub(crate) async fn set_facilitators(
    Params((slug, proposal_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let input: SetFacilitatorsInput = request.parse()?;
    let wanted = posted_ids(input.facilitator_ids.as_deref());
    let event_id = panel.event.id;
    let found = write::transaction(async |tx| {
        let exists = db::query!(
            tx,
            "SELECT id FROM session WHERE id = {proposal_id} AND event_id = {event_id} AND deleted_at IS NULL"
        )
        .scalar::<i64>()
        .await?;
        if exists.is_none() {
            return Ok(false);
        }
        let owned: Vec<Named> = db::query!(
            tx,
            "SELECT id, display_name AS name FROM facilitator WHERE event_id = {event_id} AND deleted_at IS NULL"
        )
        .select_as()
        .await?;
        db::query!(tx, "DELETE FROM session_facilitators WHERE session_id = {proposal_id}")
            .delete()
            .await?;
        for facilitator_id in wanted.iter().filter(|id| owned.iter().any(|row| row.id == **id)) {
            db::query!(
                tx,
                "INSERT INTO session_facilitators (session_id, facilitator_id) VALUES ({proposal_id}, {facilitator_id})"
            )
            .insert()
            .await?;
        }
        Ok(true)
    })
    .await?;
    if !found {
        return not_found(&panel, panel.url("proposals/"));
    }
    crate::note!(event_id, proposal_id, by = panel.user_id, "proposal facilitators set");
    inertia::flash("success", panel.t("Facilitators updated."))?;
    Ok(Redirect::to(panel.url(&format!("proposals/{proposal_id}/"))).into_response())
}
