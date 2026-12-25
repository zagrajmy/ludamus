//! One spreadsheet download per organizer list (Django's `PanelExportPageView`): every row
//! the list's filters match, in the columns ticked on the Export tab.

use std::collections::{HashMap, HashSet};

use laravel::db;
use laravel::http::header;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::http::handlers::panel_columns::{self as columns, Column};
use crate::http::handlers::panel_facilitator_list::{self as facilitators, Scope};
use crate::http::handlers::panel_proposals as proposals;
use crate::http::panel::{Panel, panel, query_pairs};
use crate::stamp::Stamp;

const ODS_CONTENT_TYPE: &str = "application/vnd.oasis.opendocument.spreadsheet";
const FIELD_PREFIX: &str = "field_";
const DISCOUNT_KEYS: [&str; 3] = ["discount_kind", "discount_value", "discount_note"];
const SCHEDULE_KEYS: [&str; 2] = ["scheduled_sessions", "scheduled_hours"];
/// The accreditation sheet has no chooser: the desk's four columns, always.
const ACCREDITATION_KEYS: [&str; 4] = ["name", "discount_kind", "discount_value", "discount_note"];

/// Which list a download reads; the chooser page words itself after it.
#[derive(Clone, Copy, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, rename = "ExportList")]
pub(crate) enum List {
    Facilitators,
    Proposals,
}

impl List {
    const fn columns(self) -> columns::List {
        match self {
            Self::Facilitators => columns::List::Facilitators,
            Self::Proposals => columns::List::Proposals,
        }
    }

    /// The columns only the file offers, beside the list's own.
    const fn export_only(self) -> &'static [(&'static str, &'static str)] {
        match self {
            Self::Facilitators => &[
                ("scheduled_sessions", "Scheduled sessions"),
                ("scheduled_hours", "Scheduled hours"),
                ("discount_kind", "Discount kind"),
                ("discount_value", "Discount value"),
                ("discount_note", "Note"),
            ],
            Self::Proposals => &[("scheduled", "Scheduled")],
        }
    }
}

/// Django's `offered_columns`: the list's chosen columns, then the rest, then the
/// export-only ones, each key once.
async fn offered(panel: &Panel, list: List) -> laravel::Result<(Vec<Column>, Vec<Column>)> {
    let (chosen, mut available) = columns::chooser(panel, list.columns()).await?;
    for (key, label) in list.export_only() {
        if !chosen.iter().chain(&available).any(|column| column.key == *key) {
            available.push(Column {
                key: (*key).to_owned(),
                label: panel.t(label),
                personal: columns::PERSONAL_BUILTIN_KEYS.contains(key),
            });
        }
    }
    Ok((chosen, available))
}

/// Django's `export_columns`: a key that is not one this event offers is dropped, never
/// looked up, so a `field_<pk>` of another event reads nothing.
fn picked(offered: &[Column], keys: &[String]) -> Vec<Column> {
    let mut picked: Vec<Column> = Vec::new();
    for key in keys {
        if picked.iter().any(|column| column.key == *key) {
            continue;
        }
        if let Some(column) = offered.iter().find(|column| column.key == *key) {
            picked.push(column.clone());
        }
    }
    picked
}

#[derive(db::FromRow)]
struct ValueRow {
    owner_id: i64,
    field_id: i64,
    value: String,
}

#[derive(db::FromRow)]
struct DiscountRow {
    facilitator_id: i64,
    kind: String,
    value: String,
    note: String,
}

#[derive(db::FromRow)]
struct ScheduleRow {
    facilitator_id: i64,
    session_id: i64,
    start_time: Stamp,
    end_time: Stamp,
}

pub(crate) type Cells = HashMap<i64, HashMap<String, String>>;
/// One list row for a file: its id and its built-in cells by column key.
pub(crate) type ExportRow = (i64, Vec<(&'static str, String)>);

/// The field answers the picked `field_<pk>` columns read, by row then column key.
pub(crate) async fn field_cells(
    panel: &Panel,
    list: List,
    ids: &[i64],
    picked: &[Column],
    cells: &mut Cells,
) -> laravel::Result<()> {
    let field_ids: Vec<i64> = picked
        .iter()
        .filter_map(|column| column.key.strip_prefix(FIELD_PREFIX)?.parse().ok())
        .collect();
    if field_ids.is_empty() || ids.is_empty() {
        return Ok(());
    }
    let rows: Vec<ValueRow> = match list {
        List::Proposals => {
            db::query!(
                "SELECT session_id AS owner_id, field_id, CAST(value AS TEXT) AS value FROM session_field_value
                 WHERE session_id IN ({...ids}) AND field_id IN ({...field_ids})"
            )
            .select_as()
            .await?
        }
        List::Facilitators => {
            db::query!(
                "SELECT facilitator_id AS owner_id, field_id, CAST(value AS TEXT) AS value
                 FROM personal_data_field_value
                 WHERE facilitator_id IN ({...ids}) AND field_id IN ({...field_ids})"
            )
            .select_as()
            .await?
        }
    };
    for row in rows {
        let value = serde_json::from_str(&row.value).unwrap_or(serde_json::Value::String(row.value));
        cells.entry(row.owner_id).or_default().insert(
            format!("{FIELD_PREFIX}{}", row.field_id),
            proposals::value_text(panel, &value),
        );
    }
    Ok(())
}

/// Django's `_facilitator_computed`: one query per source, and none for a source nobody ticked.
async fn facilitator_cells(panel: &Panel, picked: &[Column], cells: &mut Cells) -> laravel::Result<()> {
    let event_id = panel.event.id;
    let ticked = |keys: &[&str]| picked.iter().any(|column| keys.contains(&column.key.as_str()));
    if ticked(&DISCOUNT_KEYS) {
        let discounts: Vec<DiscountRow> = db::query!(
            "SELECT facilitator_id, kind, CAST(value AS TEXT) AS value, note FROM discount
             WHERE event_id = {event_id} AND deleted_at IS NULL"
        )
        .select_as()
        .await?;
        for discount in discounts {
            let kind = panel.t(if discount.kind == "percent" {
                "Percent"
            } else {
                "Amount"
            });
            let row = cells.entry(discount.facilitator_id).or_default();
            row.insert("discount_kind".to_owned(), kind);
            row.insert("discount_value".to_owned(), discount.value);
            row.insert("discount_note".to_owned(), discount.note);
        }
    }
    if ticked(&SCHEDULE_KEYS) {
        let schedule: Vec<ScheduleRow> = db::query!(
            "SELECT sf.facilitator_id AS facilitator_id, s.id AS session_id,
                    a.start_time AS start_time, a.end_time AS end_time
               FROM session_facilitators sf
               JOIN session s ON s.id = sf.session_id AND s.deleted_at IS NULL AND s.event_id = {event_id}
               JOIN agenda_item a ON a.session_id = s.id"
        )
        .select_as()
        .await?;
        let mut scheduled: HashMap<i64, (HashSet<i64>, f64)> = HashMap::new();
        for row in schedule {
            let (sessions, minutes) = scheduled.entry(row.facilitator_id).or_default();
            sessions.insert(row.session_id);
            if let (Some(start), Some(end)) = (row.start_time.timestamp(), row.end_time.timestamp()) {
                *minutes += end.duration_since(start).as_secs_f64() / 60.0;
            }
        }
        for (facilitator_id, (sessions, minutes)) in scheduled {
            let hours = (minutes.round() / 60.0).to_string();
            let cells = cells.entry(facilitator_id).or_default();
            cells.insert("scheduled_sessions".to_owned(), sessions.len().to_string());
            cells.insert("scheduled_hours".to_owned(), hours);
        }
    }
    Ok(())
}

fn download(panel: &Panel, part: &str, sheet_title: &str, table: &[Vec<String>]) -> Response {
    let today = panel
        .context
        .local(&panel.context.now_stored())
        .map_or_default(|at| at.strftime("%Y-%m-%d").to_string());
    let filename = format!("{}-{part}-{today}.ods", panel.event.slug);
    let disposition = format!("attachment; filename=\"{filename}\"");
    let bytes = crate::ods::spreadsheet_bytes(table, &panel.t(sheet_title));
    crate::note!(
        event_id = panel.event.id,
        user_id = panel.user_id,
        part,
        rows = table.len(),
        "panel list exported"
    );
    (
        [
            (header::CONTENT_TYPE, ODS_CONTENT_TYPE.to_owned()),
            (header::CONTENT_DISPOSITION, disposition),
        ],
        bytes,
    )
        .into_response()
}

fn table(picked: &[Column], rows: Vec<ExportRow>, mut computed: Cells) -> Vec<Vec<String>> {
    let header = picked.iter().map(|column| column.label.clone()).collect();
    let body = rows.into_iter().map(|(id, builtins)| {
        let mut values: HashMap<String, String> = builtins
            .into_iter()
            .map(|(key, value)| (key.to_owned(), value))
            .collect();
        values.extend(computed.remove(&id).unwrap_or_default());
        picked
            .iter()
            .map(|column| values.get(&column.key).cloned().unwrap_or_default())
            .collect()
    });
    std::iter::once(header).chain(body).collect()
}

/// The filters the organizer arrived with, which the chooser carries as hidden inputs.
fn hidden_params(panel: &Panel) -> Vec<(String, String)> {
    query_pairs(panel.context.query.as_deref())
        .into_iter()
        .filter(|(name, _)| name != "columns")
        .collect()
}

async fn page(panel: &Panel, list: List, error: Option<String>) -> laravel::Result<Response> {
    let (chosen, available) = offered(panel, list).await?;
    panel.set_title("Export");
    let hidden = hidden_params(panel);
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render(
        "Panel/ListExport",
        props! { shell, chrome, list, chosen, available, hidden, error },
    )
    .into_response())
}

/// The chooser, or the file when the chooser's `columns` came with the request.
async fn export(
    panel: &Panel,
    list: List,
    rows: impl Future<Output = laravel::Result<Vec<ExportRow>>>,
) -> laravel::Result<Response> {
    let pairs = query_pairs(panel.context.query.as_deref());
    if !pairs.iter().any(|(name, _)| name == "columns") {
        return page(panel, list, None).await;
    }
    let keys: Vec<String> = pairs
        .into_iter()
        .filter(|(name, _)| name == "columns")
        .map(|(_, value)| value)
        .collect();
    let (chosen, available) = offered(panel, list).await?;
    let offered: Vec<Column> = chosen.into_iter().chain(available).collect();
    let picked = picked(&offered, &keys);
    if picked.is_empty() {
        return page(panel, list, Some(panel.t("Pick at least one column to export."))).await;
    }
    let rows = rows.await?;
    let ids: Vec<i64> = rows.iter().map(|(id, _)| *id).collect();
    let mut computed = Cells::new();
    field_cells(panel, list, &ids, &picked, &mut computed).await?;
    let (part, title) = match list {
        List::Proposals => ("proposals", "Proposals"),
        List::Facilitators => {
            facilitator_cells(panel, &picked, &mut computed).await?;
            ("facilitators", "Facilitators")
        }
    };
    Ok(download(panel, part, title, &table(&picked, rows, computed)))
}

pub(crate) async fn proposals(
    Params(slug): Params<String>,
    Query(filters): Query<proposals::Filters>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let (_, track_id) = filters.tracks(&panel).await?;
    let rows = proposals::export_rows(&panel, &filters, track_id);
    export(&panel, List::Proposals, rows).await
}

pub(crate) async fn facilitators(
    Params(slug): Params<String>,
    Query(filters): Query<facilitators::Filters>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let rows = facilitators::export_rows(&panel, &filters, Scope::List);
    export(&panel, List::Facilitators, rows).await
}

/// The accreditation sheet: the roster's one filter, the desk's four columns, at once.
pub(crate) async fn accreditation(
    Params(slug): Params<String>,
    Query(filters): Query<facilitators::Filters>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let rows = facilitators::export_rows(&panel, &filters.accreditation_only(), Scope::AccreditationOnly).await?;
    let (chosen, available) = offered(&panel, List::Facilitators).await?;
    let keys: Vec<String> = ACCREDITATION_KEYS.iter().map(|key| (*key).to_owned()).collect();
    let offered: Vec<Column> = chosen.into_iter().chain(available).collect();
    let picked = picked(&offered, &keys);
    let mut computed = Cells::new();
    facilitator_cells(&panel, &picked, &mut computed).await?;
    Ok(download(
        &panel,
        "accreditation",
        "Accreditation sheet",
        &table(&picked, rows, computed),
    ))
}
