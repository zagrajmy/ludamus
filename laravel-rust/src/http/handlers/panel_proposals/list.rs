//! The proposal list: filters, field filters, order and pages.

use std::collections::HashMap;

use laravel::db;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::stream::StreamExt;
use serde::Serialize;
use ts_rs::TS;

use crate::http::handlers::panel_columns as columns;
use crate::http::handlers::panel_export::{self as export, Cells};
use crate::http::handlers::panel_list_order::{self as order, SortValue};
use crate::http::handlers::panel_proposals::detail::value_text;
use crate::http::handlers::panel_proposals::{
    SCHEDULED, STATUSES, TrackOption, selected_track, status_choices, track_options,
};
use crate::http::panel::{Choice, Named, Pages, Panel, pages, panel, query_pairs, query_value};
use crate::stamp::Stamp;

pub(super) const STATUS_ALL: &str = "all";

pub(super) const MULTI_TRACKS: &str = "multi";

#[derive(db::FromRow)]
pub(super) struct ListRow {
    pub(super) id: i64,
    pub(super) title: String,
    pub(super) facilitator_name: String,
    pub(super) category_name: String,
    pub(super) status: String,
    pub(super) creation_time: Stamp,
    is_scheduled: bool,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ProposalListItem")]
pub(super) struct ListItem {
    pub(super) id: i64,
    pub(super) title: String,
    pub(super) host: String,
    pub(super) category: String,
    pub(super) status: String,
    is_scheduled: bool,
    pub(super) created: String,
    /// Django's `column_values` for the `field_<pk>` columns the list shows.
    cells: HashMap<String, String>,
}

pub(super) fn list_item(panel: &Panel, row: ListRow, cells: HashMap<String, String>) -> ListItem {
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
    pub(super) status: Option<String>,
    #[serde(default)]
    pub(super) category: Option<String>,
    #[serde(default)]
    pub(super) track: Option<String>,
    #[serde(default)]
    sort: Option<String>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ProposalFilters")]
pub(super) struct Shown {
    search: String,
    pub(super) status: String,
    pub(super) category: String,
    pub(super) track: String,
    /// Django's `filter_sort`: empty when the list is in its own order, newest first.
    sort: String,
}

pub(super) struct ListQuery<'a> {
    pub(super) event_id: i64,
    category_id: Option<i64>,
    pub(super) status: &'a str,
    search: &'a str,
    track_id: Option<i64>,
    multi: bool,
}

/// Django's `list_sessions_by_event`: a status other than "scheduled" means that status
/// and off the timetable; the search reaches the stored field answers, JSON-encoded too.
pub(super) async fn list_rows(query: &ListQuery<'_>) -> laravel::Result<Vec<ListRow>> {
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

pub(super) async fn deleted_rows(event_id: i64) -> laravel::Result<Vec<ListRow>> {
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
pub(super) struct FieldFilter {
    pub(super) id: i64,
    pub(super) name: String,
    options: Vec<Choice>,
    pub(super) value: String,
}

#[derive(db::FromRow)]
struct OptionRow {
    field_id: i64,
    name: String,
    label: Option<String>,
    value: Option<String>,
}

#[derive(db::FromRow)]
pub(super) struct Answered {
    pub(super) session_id: i64,
    pub(super) value: String,
}

/// Django's `field_<pk>` filters: only the event's select fields, each an exact answer, all
/// of them at once. A key naming another event's field or a free-text one is dropped.
pub(super) async fn field_filters(
    panel: &Panel,
    mut rows: Vec<ListRow>,
) -> laravel::Result<(Vec<FieldFilter>, Vec<ListRow>)> {
    let event_id = panel.event.id;
    let options: Vec<OptionRow> = db::query!(
        "SELECT f.id AS field_id, f.name AS name, o.label AS label, o.value AS value
         FROM session_field f LEFT JOIN session_field_option o ON o.field_id = f.id
         WHERE f.event_id = {event_id} AND f.field_type = 'select'
         ORDER BY f.\"order\", f.name, f.id, o.\"order\", o.id"
    )
    .select_as()
    .await?;
    let requested = query_pairs(panel.context.query.as_deref());
    let mut filters = Vec::new();
    for group in options.chunk_by(|a, b| a.field_id == b.field_id) {
        let Some(field) = group.first() else {
            continue;
        };
        let field_id = field.field_id;
        let value = query_value(&requested, &format!("field_{field_id}"));
        filters.push(FieldFilter {
            options: group
                .iter()
                .filter_map(|option| {
                    Some(Choice {
                        value: option.value.clone()?,
                        label: option.label.clone()?,
                    })
                })
                .collect(),
            id: field_id,
            name: field.name.clone(),
            value,
        });
    }
    filter_answers(&filters, &mut rows).await?;
    Ok((filters, rows))
}

#[derive(db::FromRow)]
struct FilterAnswer {
    field_id: i64,
    session_id: i64,
    value: String,
}

async fn filter_answers(filters: &[FieldFilter], rows: &mut Vec<ListRow>) -> laravel::Result<()> {
    let wanted: HashMap<_, _> = filters
        .iter()
        .filter(|field| !field.value.is_empty())
        .map(|field| (field.id, field.value.as_str()))
        .collect();
    if wanted.is_empty() || rows.is_empty() {
        return Ok(());
    }

    // NOTE: unique_session_field_value_per_session allows at most one match per field.
    let mut matched: HashMap<_, _> = rows.iter().map(|row| (row.id, 0_usize)).collect();
    let ids: Vec<_> = wanted.keys().copied().collect();
    for field_ids in ids.chunks(500) {
        let mut answers = db::query!(
            "SELECT field_id, session_id, CAST(value AS TEXT) AS value FROM session_field_value
             WHERE field_id IN ({...field_ids})"
        )
        .cursor_as::<FilterAnswer>();
        while let Some(answer) = answers.next().await {
            let answer = answer?;
            // NOTE: Python's json.dumps escapes non-ASCII, so compare decoded strings.
            if let Some(count) = matched.get_mut(&answer.session_id)
                && let Ok(value) = serde_json::from_str::<String>(&answer.value)
                && wanted.get(&answer.field_id) == Some(&value.as_str())
            {
                *count = count.saturating_add(1);
            }
        }
    }
    rows.retain(|row| matched.get(&row.id) == Some(&wanted.len()));
    Ok(())
}

/// The list's status filter: absent means the pending backlog, unknown means every status.
pub(super) fn status_filter(raw: Option<String>) -> String {
    let raw = raw.unwrap_or_else(|| "pending".to_owned());
    if raw == SCHEDULED || STATUSES.iter().any(|(value, _)| *value == raw) {
        raw
    } else {
        String::new()
    }
}

/// Django's `_SESSION_SORT_FIELDS`.
pub(super) fn builtin_sort_value(row: &ListRow, key: &str) -> Option<SortValue> {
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
pub(super) async fn order_rows(rows: &mut [ListRow], sort: &str) -> laravel::Result<()> {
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

pub(super) struct Filtered {
    categories: Vec<Named>,
    multi: bool,
    category_id: Option<i64>,
    pub(super) status: String,
    search: String,
    sort: String,
    session_fields: Vec<FieldFilter>,
    rows: Vec<ListRow>,
}

impl Filters {
    /// A track outside this event must return 404 even on the export chooser.
    pub(crate) async fn tracks(&self, panel: &Panel) -> laravel::Result<(Vec<TrackOption>, Option<i64>)> {
        let tracks = track_options(panel.event.id, panel.user_id).await?;
        let track_id = selected_track(self.track.as_deref(), &tracks)?;
        Ok((tracks, track_id))
    }
}

/// Django's `read_proposal_query`: the one reader of the list's filters, for the list
/// and its export alike.
async fn filtered(panel: &Panel, filters: &Filters, track_id: Option<i64>) -> laravel::Result<Filtered> {
    let event_id = panel.event.id;
    let multi = filters.track.as_deref() == Some(MULTI_TRACKS);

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
        categories,
        multi,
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
    track_id: Option<i64>,
) -> laravel::Result<Vec<crate::http::handlers::panel_export::ExportRow>> {
    let rows = filtered(panel, filters, track_id).await?.rows;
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
pub(super) async fn page_items(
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
    let (tracks, track_id) = filters.tracks(&panel).await?;
    let found = filtered(&panel, &filters, track_id).await?;
    let deleted = deleted_rows(event_id).await?;
    let has_proposals = !found.rows.is_empty()
        || db::query!("SELECT id FROM session WHERE event_id = {event_id} AND deleted_at IS NULL LIMIT 1")
            .scalar::<i64>()
            .await?
            .is_some();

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
            track_id.map_or_default(|id| id.to_string())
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
            hasProposals => has_proposals,
            statusFiltered => !found.status.is_empty(),
            filters => shown,
            statuses => status_choices(&panel),
            categories => found.categories,
            tracks,
            sessionFields => found.session_fields,
            columns,
            pages,
            fullPath => panel.context.full_path(),
        },
    )
    .into_response())
}
