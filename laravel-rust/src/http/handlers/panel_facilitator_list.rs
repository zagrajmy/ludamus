//! The panel's facilitator list and its bin: Django's `FacilitatorsPageView` and
//! `FacilitatorBinPageView`, with the one reader of the list's filters that the exports share.

use std::collections::HashMap;

use laravel::db;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use serde_json::Value;
use ts_rs::TS;

use crate::http::handlers::panel_columns as columns;
use crate::http::handlers::panel_export::{self as export, Cells, ExportRow};
use crate::http::handlers::panel_facilitator_fields::{self as personal, Field};
use crate::http::handlers::panel_facilitator_guild::{self as guilds, GuildMark};
use crate::http::handlers::panel_facilitators::{ACCREDITATION_TYPES, accreditation_choices, accreditation_label};
use crate::http::handlers::panel_list_order::{self as order, SortValue};
use crate::http::panel::{Choice, Pages, Panel, pages, panel, query_pairs, query_value};
use crate::http::shell::display_name;
use crate::stamp::Stamp;

const FIELD_PREFIX: &str = "field_";
const DEFAULT_SORT: &str = "name";

#[derive(db::FromRow)]
struct ListRow {
    id: i64,
    slug: String,
    display_name: String,
    user_id: Option<i64>,
    guild_id: Option<i64>,
    guild_name: Option<String>,
    guild_logo: Option<String>,
    sessions: i64,
    accreditation_type: String,
    organizer_id: Option<i64>,
    organizer_name: Option<String>,
    organizer_email: Option<String>,
    deleted_at: Option<Stamp>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "Facilitator")]
struct ListItem {
    slug: String,
    display_name: String,
    linked: String,
    guild: Option<GuildMark>,
    sessions: i64,
    accreditation_type: String,
    accreditation: String,
    organizer: Option<String>,
    can_step_down: bool,
    is_unassigned: bool,
    deleted_at: Option<String>,
    /// Django's `column_values` for the `field_<pk>` columns the list shows.
    cells: HashMap<String, String>,
}

fn list_item(panel: &Panel, row: ListRow, cells: HashMap<String, String>) -> ListItem {
    let context = &panel.context;
    let is_superuser = context.viewer.as_ref().is_some_and(|viewer| viewer.is_superuser);
    ListItem {
        linked: context.locale.t(if row.user_id.is_some() { "Linked" } else { "None" }),
        accreditation: accreditation_label(context, &row.accreditation_type),
        organizer: row
            .organizer_name
            .as_deref()
            .map(|name| display_name(name, row.organizer_email.as_deref().unwrap_or_default())),
        can_step_down: row.organizer_id.is_some_and(|id| id == panel.user_id || is_superuser),
        is_unassigned: row.organizer_id.is_none(),
        deleted_at: row
            .deleted_at
            .as_deref()
            .and_then(|at| context.local(at))
            .map(|at| crate::dates::render(context.locale, &at, "d.m.Y H:i")),
        slug: row.slug,
        display_name: row.display_name,
        guild: GuildMark::from_columns(row.guild_id, row.guild_name, row.guild_logo),
        sessions: row.sessions,
        accreditation_type: row.accreditation_type,
        cells,
    }
}

#[laravel::query]
#[derive(Default, Serialize, TS)]
#[ts(export, rename = "FacilitatorFilters")]
pub(crate) struct Filters {
    #[serde(default)]
    search: Option<String>,
    #[serde(default)]
    accreditation: Option<String>,
    #[serde(default)]
    organizer: Option<String>,
    #[serde(default)]
    sort: Option<String>,
}

impl Filters {
    /// Django's `read_discount_query`: the roster page renders one filter, so it reads one.
    pub(crate) fn accreditation_only(self) -> Self {
        Self {
            accreditation: self.accreditation,
            ..Self::default()
        }
    }
}

/// Which of the request's filters a reader applies.
#[derive(Clone, Copy)]
pub(crate) enum Scope {
    /// Django's `read_facilitator_query`: every filter, the personal-data ones too.
    List,
    /// Django's `read_discount_query`: the accreditation alone.
    AccreditationOnly,
}

/// One of Django's `filterable_fields`, with what the request asked of it.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "FacilitatorFieldFilter")]
struct FieldFilter {
    /// The parameter's name, `field_<pk>`.
    key: String,
    name: String,
    is_checkbox: bool,
    options: Vec<Choice>,
    value: String,
}

/// The rows the filters match, in the asked order, with the filters as applied.
struct Listing {
    rows: Vec<ListRow>,
    search: String,
    accreditation: String,
    organizer: String,
    sort: String,
    field_filters: Vec<FieldFilter>,
    /// Django's `list_context.field_filters`: a personal-data filter narrowed the rows.
    narrowed_by_field: bool,
}

async fn matching(panel: &Panel, search: &str, accreditation: &str, organizer: &str) -> laravel::Result<Vec<ListRow>> {
    let event_id = panel.event.id;
    let user_id = panel.user_id;
    let pattern = format!("%{search}%");
    // NOTE: Python's `json.dumps` escapes what it stores, so the search matches that form too.
    let encoded = format!("%{}%", Value::String(search.to_owned()).to_string().trim_matches('"'));
    db::query!(
        "SELECT f.id AS id, f.slug AS slug, f.display_name AS display_name, f.user_id AS user_id,
                guild.id AS guild_id, guild.name AS guild_name, guild.logo AS guild_logo,
                (SELECT COUNT(DISTINCT s.id) FROM session_facilitators sf JOIN session s ON s.id = sf.session_id
                 WHERE sf.facilitator_id = f.id AND s.deleted_at IS NULL) AS sessions, f.accreditation_type AS accreditation_type,
                f.organizer_id AS organizer_id, organizer.name AS organizer_name,
                organizer.email AS organizer_email, f.deleted_at AS deleted_at
         FROM facilitator f
         LEFT JOIN \"user\" organizer ON organizer.id = f.organizer_id
         LEFT JOIN \"user\" linked ON linked.id = f.user_id
         LEFT JOIN event fe ON fe.id = f.event_id
         LEFT JOIN guild_membership gm
                ON f.user_id IS NOT NULL AND gm.member_id = f.user_id AND gm.sphere_id = fe.sphere_id
         LEFT JOIN guild ON guild.sphere_id = fe.sphere_id
                AND guild.id = CASE WHEN f.user_id IS NULL THEN f.guild_id ELSE gm.guild_id END
         WHERE f.event_id = {event_id} AND f.deleted_at IS NULL
           AND ({search} = '' OR LOWER(f.display_name) LIKE LOWER({pattern}) OR LOWER(linked.name) LIKE LOWER({pattern})
                OR LOWER(linked.email) LIKE LOWER({pattern})
                OR EXISTS (SELECT 1 FROM personal_data_field_value v JOIN personal_data_field pf ON pf.id = v.field_id
                           WHERE v.facilitator_id = f.id AND pf.field_type IN ('text', 'discord')
                             AND (LOWER(CAST(v.value AS TEXT)) LIKE LOWER({pattern})
                                  OR LOWER(CAST(v.value AS TEXT)) LIKE LOWER({encoded}))))
           AND ({accreditation} = '' OR f.accreditation_type = {accreditation})
           AND ({organizer} = '' OR ({organizer} = 'mine' AND f.organizer_id = {user_id})
                OR ({organizer} = 'unassigned' AND f.organizer_id IS NULL))
         ORDER BY f.display_name, f.id"
    )
    .select_as()
    .await
}

#[derive(db::FromRow)]
struct Answered {
    facilitator_id: i64,
    value: String,
}

/// Every facilitator's stored answer to one field of the event, as the JSON it is.
async fn answers(event_id: i64, field_id: i64) -> laravel::Result<HashMap<i64, Value>> {
    let rows: Vec<Answered> = db::query!(
        "SELECT v.facilitator_id AS facilitator_id, CAST(v.value AS TEXT) AS value
           FROM personal_data_field_value v JOIN personal_data_field pf ON pf.id = v.field_id
          WHERE pf.event_id = {event_id} AND v.field_id = {field_id} AND v.facilitator_id IS NOT NULL"
    )
    .select_as()
    .await?;
    Ok(rows
        .into_iter()
        .filter_map(|row| Some((row.facilitator_id, serde_json::from_str(&row.value).ok()?)))
        .collect())
}

/// Django's `filterable_fields`: a multi-select stores a list, which an exact match never meets.
fn is_filterable(field: &Field) -> bool {
    let field = field.field();
    field.field_type == "checkbox" || (field.field_type == "select" && !field.answers.multiple)
}

/// Django's `_resolve_field_filters`: a checkbox narrows only when ticked, a select by its value.
fn wanted(is_checkbox: bool, raw: &str) -> Option<Value> {
    if is_checkbox {
        (raw == "true").then_some(Value::Bool(true))
    } else {
        (!raw.is_empty()).then(|| Value::String(raw.to_owned()))
    }
}

/// Narrows the rows by the request's `field_<pk>` parameters and returns the filters to draw.
async fn narrow_by_fields(panel: &Panel, rows: &mut Vec<ListRow>) -> laravel::Result<(Vec<FieldFilter>, bool)> {
    let fields = personal::fields(panel.event.id).await?;
    let requested = query_pairs(panel.context.query.as_deref());
    let mut shown = Vec::new();
    let mut narrowed = false;
    for field in fields.iter().filter(|field| is_filterable(field)) {
        let key = format!("{FIELD_PREFIX}{}", field.id());
        let value = query_value(&requested, &key);
        let is_checkbox = field.field().field_type == "checkbox";
        if let Some(wanted) = wanted(is_checkbox, &value) {
            let answered = answers(panel.event.id, field.id()).await?;
            rows.retain(|row| answered.get(&row.id) == Some(&wanted));
            narrowed = true;
        }
        shown.push(FieldFilter {
            key,
            name: field.field().name.clone(),
            is_checkbox,
            options: field
                .field()
                .options
                .iter()
                .map(|(option, label)| Choice {
                    value: option.clone(),
                    label: label.clone(),
                })
                .collect(),
            value,
        });
    }
    Ok((shown, narrowed))
}

/// Django's `_FACILITATOR_SORT_FIELDS`; a key it does not know sorts by the name.
fn builtin_sort_value(row: &ListRow, key: &str) -> Option<SortValue> {
    match key {
        "accreditation" => Some(SortValue::text(&row.accreditation_type)),
        "sessions" => Some(SortValue::Number(row.sessions)),
        "linked" => row.user_id.map(SortValue::Number),
        "organizer" => row.organizer_name.as_deref().map(SortValue::text),
        _ => Some(SortValue::text(&row.display_name)),
    }
}

/// Django's `_order_facilitators`: the asked column, then the name and the id going up.
async fn order(event_id: i64, rows: &mut [ListRow], sort: &str) -> laravel::Result<()> {
    let (key, descending) = order::direction(sort);
    let field_id = order::field_id(key);
    let answered = match field_id {
        Some(field_id) => answers(event_id, field_id).await?,
        None => HashMap::new(),
    };
    let value = |row: &ListRow| match field_id {
        Some(_) => answered.get(&row.id).map(|answer| SortValue::text(&answer.to_string())),
        None => builtin_sort_value(row, key),
    };
    rows.sort_by(|left, right| {
        order::by_value(value(left).as_ref(), value(right).as_ref(), descending)
            .then_with(|| left.display_name.to_lowercase().cmp(&right.display_name.to_lowercase()))
            .then_with(|| left.id.cmp(&right.id))
    });
    Ok(())
}

/// Django's `read_facilitator_query` and `list_by_event`: the one reader of the list's
/// filters, for the list and its exports alike.
async fn filtered(panel: &Panel, filters: &Filters, scope: Scope) -> laravel::Result<Listing> {
    let search = filters.search.clone().unwrap_or_default();
    let accreditation = filters
        .accreditation
        .clone()
        .filter(|value| ACCREDITATION_TYPES.iter().any(|(key, _)| key == value))
        .unwrap_or_default();
    let organizer = filters
        .organizer
        .clone()
        .filter(|value| value == "mine" || value == "unassigned")
        .unwrap_or_default();
    let sort = filters
        .sort
        .as_deref()
        .map(str::trim)
        .filter(|sort| !sort.is_empty())
        .unwrap_or(DEFAULT_SORT)
        .to_owned();
    let mut rows = matching(panel, &search, &accreditation, &organizer).await?;
    let (field_filters, narrowed_by_field) = match scope {
        Scope::List => narrow_by_fields(panel, &mut rows).await?,
        Scope::AccreditationOnly => (Vec::new(), false),
    };
    order(panel.event.id, &mut rows, &sort).await?;
    Ok(Listing {
        rows,
        search,
        accreditation,
        organizer,
        sort,
        field_filters,
        narrowed_by_field,
    })
}

/// The filtered list's built-in cells by column key, with each facilitator's id.
pub(crate) async fn export_rows(panel: &Panel, filters: &Filters, scope: Scope) -> laravel::Result<Vec<ExportRow>> {
    let listing = filtered(panel, filters, scope).await?;
    Ok(listing
        .rows
        .into_iter()
        .map(|row| {
            let id = row.id;
            let item = list_item(panel, row, HashMap::new());
            let cells = vec![
                ("name", item.display_name),
                ("linked", item.linked),
                ("guild", item.guild.map_or_default(|guild| guild.name)),
                ("sessions", item.sessions.to_string()),
                ("accreditation", item.accreditation),
                ("organizer", item.organizer.unwrap_or_default()),
            ];
            (id, cells)
        })
        .collect())
}

/// Django's `pagination_context`: the rows of the asked page.
fn page_of(rows: Vec<ListRow>, pages: &Pages) -> Vec<ListRow> {
    rows.into_iter()
        .skip(usize::try_from(pages.offset()).unwrap_or_default())
        .take(usize::try_from(pages.per_page()).unwrap_or_default())
        .collect()
}

pub(crate) async fn index(
    Params(slug): Params<String>,
    Query(filters): Query<Filters>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let listing = filtered(&panel, &filters, Scope::List).await?;
    let filters_active =
        !(listing.search.is_empty() && listing.accreditation.is_empty() && listing.organizer.is_empty())
            || listing.narrowed_by_field;
    let total = i64::try_from(listing.rows.len()).unwrap_or(i64::MAX);
    let pages = pages(&query_pairs(panel.context.query.as_deref()), total);
    let rows = page_of(listing.rows, &pages);
    let columns = columns::shown(&panel, columns::List::Facilitators).await?;
    let ids: Vec<i64> = rows.iter().map(|row| row.id).collect();
    let mut cells = Cells::new();
    export::field_cells(&panel, export::List::Facilitators, &ids, &columns, &mut cells).await?;
    let facilitators: Vec<ListItem> = rows
        .into_iter()
        .map(|row| {
            let fields = cells.remove(&row.id).unwrap_or_default();
            list_item(&panel, row, fields)
        })
        .collect();
    panel.set_title("Facilitators");

    let guild_options = guilds::options(&panel).await?;
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    let shown_filters = Filters {
        search: Some(listing.search),
        accreditation: Some(listing.accreditation),
        organizer: Some(listing.organizer),
        sort: Some(listing.sort),
    };
    Ok(inertia::render(
        "Panel/Facilitators",
        props! {
            shell,
            chrome,
            tab => "list",
            facilitators,
            filters => shown_filters,
            fieldFilters => listing.field_filters,
            filtersActive => filters_active,
            accreditationTypes => accreditation_choices(&panel.context),
            columns,
            guildOptions => guild_options,
            pages,
            fullPath => panel.context.full_path(),
        },
    )
    .into_response())
}

pub(crate) async fn bin(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let event_id = panel.event.id;
    let rows: Vec<ListRow> = db::query!(
        "SELECT f.id AS id, f.slug AS slug, f.display_name AS display_name, f.user_id AS user_id,
                NULL AS guild_id, NULL AS guild_name, NULL AS guild_logo, 0 AS sessions, f.accreditation_type AS accreditation_type,
                f.organizer_id AS organizer_id, NULL AS organizer_name, NULL AS organizer_email,
                f.deleted_at AS deleted_at
         FROM facilitator f
         WHERE f.event_id = {event_id} AND f.deleted_at IS NOT NULL
         ORDER BY f.deleted_at DESC, f.display_name, f.id"
    )
    .select_as()
    .await?;
    let total = i64::try_from(rows.len()).unwrap_or(i64::MAX);
    let pages = pages(&query_pairs(panel.context.query.as_deref()), total);
    let facilitators: Vec<ListItem> = page_of(rows, &pages)
        .into_iter()
        .map(|row| list_item(&panel, row, HashMap::new()))
        .collect();
    panel.set_title_text(&format!("{} • {}", panel.t("Bin"), panel.t("Facilitators")));

    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render(
        "Panel/Facilitators",
        props! {
            shell,
            chrome,
            tab => "bin",
            facilitators,
            filters => Filters::default(),
            fieldFilters => Vec::<FieldFilter>::new(),
            filtersActive => false,
            accreditationTypes => accreditation_choices(&panel.context),
            columns => Vec::<columns::Column>::new(),
            guildOptions => Vec::<GuildMark>::new(),
            pages,
            fullPath => panel.context.full_path(),
        },
    )
    .into_response())
}
