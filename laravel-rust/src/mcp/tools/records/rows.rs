//! Reading records: one, or a list.

use laravel::db::AnyRow;
use serde_json::{Map, Value, json};

use crate::dialect::micros_from_text;
use crate::mcp::json::iso;
use crate::mcp::tools::records::models::{Kind, Model, column};
use crate::mcp::tools::records::values::{MICROSECONDS_PER_MINUTE, Sql, Typed, quoted};
use crate::stamp::Stamp;

/// One row as a listing shows it: its id, the fields staff set and the columns shown.
pub(super) fn row_json(model: &Model, row: &AnyRow) -> Value {
    let mut out = Map::new();
    out.insert("id".to_owned(), json!(row.try_get::<i64>("id").unwrap_or_default()));
    if model.sphere == Some("t.sphere_id") {
        out.insert(
            "sphere_id".to_owned(),
            json!(row.try_get::<i64>("sphere_id").unwrap_or_default()),
        );
    }
    for field in model.fields {
        let value = match field.kind {
            Kind::Move | Kind::Many { .. } => continue,
            Kind::Durations => row
                .try_get::<String>(field.name)
                .ok()
                .and_then(|text| serde_json::from_str(&text).ok())
                .unwrap_or_else(|| json!([])),
            Kind::Minutes(..) => json!(
                row.try_get::<String>(field.name)
                    .ok()
                    .and_then(|text| micros_from_text(&text))
                    .map(|micros| micros.checked_div(MICROSECONDS_PER_MINUTE).unwrap_or_default())
            ),
            Kind::Text(_) | Kind::LongText | Kind::Choice(_) => json!(row.try_get::<String>(field.name).ok()),
            Kind::Bool => json!(row.try_get::<bool>(field.name).ok()),
            Kind::Int(..) | Kind::OptionalInt(..) | Kind::Ref { .. } | Kind::OptionalRef { .. } => {
                json!(row.try_get::<Option<i64>>(field.name).ok().flatten())
            }
            Kind::Time | Kind::OptionalTime => json!(
                row.try_get::<Option<Stamp>>(field.name)
                    .ok()
                    .flatten()
                    .map(|stamp| iso(&stamp))
            ),
        };
        out.insert(field.name.to_owned(), value);
    }
    for column in model.shown {
        out.insert((*column).to_owned(), shown(row, column));
    }
    Value::Object(out)
}

/// Shown columns that hold a flag.
pub(super) const FLAGS: &[&str] = &[
    "details_submitted",
    "charges_enabled",
    "payouts_enabled",
    "from_report",
    "automated",
    "allow_anonymous_proposals",
];

/// A shown column, read by what its name says it holds.
pub(super) fn shown(row: &AnyRow, column: &str) -> Value {
    if column.ends_with("_at") || column.ends_with("_time") {
        return json!(
            row.try_get::<Option<Stamp>>(column)
                .ok()
                .flatten()
                .map(|stamp| iso(&stamp))
        );
    }
    if FLAGS.contains(&column) {
        return json!(row.try_get::<bool>(column).ok());
    }
    if column.ends_with("_id") && column != "room_id" && column != "stripe_account_id" {
        return json!(row.try_get::<Option<i64>>(column).ok().flatten());
    }
    json!(row.try_get::<Option<String>>(column).ok().flatten())
}

pub(super) fn columns(model: &Model) -> String {
    let mut columns = vec!["t.id".to_owned()];
    if model.sphere == Some("t.sphere_id") {
        columns.push("t.sphere_id".to_owned());
    }
    columns.extend(model.fields.iter().filter_map(|field| match field.kind {
        Kind::Move | Kind::Many { .. } => None,
        Kind::Durations | Kind::Minutes(..) => Some(format!(
            "CAST(t.{} AS TEXT) AS {}",
            quoted(column(field.name)),
            quoted(field.name)
        )),
        Kind::Text(_)
        | Kind::LongText
        | Kind::Bool
        | Kind::Int(..)
        | Kind::OptionalInt(..)
        | Kind::Choice(_)
        | Kind::OptionalTime
        | Kind::Time
        | Kind::Ref { .. }
        | Kind::OptionalRef { .. } => Some(format!("t.{}", quoted(field.name))),
    }));
    columns.extend(model.shown.iter().map(|column| format!("t.{}", quoted(column))));
    columns.join(", ")
}

/// The most rows a listing returns.
pub(super) const LIST_LIMIT: i64 = 200;

pub(super) async fn list(model: &Model, sphere_id: Option<i64>, search: &str) -> laravel::Result<Value> {
    let mut sql = Sql::new(&format!(
        "SELECT {} FROM {} t WHERE 1 = 1",
        columns(model),
        quoted(model.table)
    ));
    if let (Some(expression), Some(sphere_id)) = (model.sphere, sphere_id) {
        sql.push(&format!(" AND {expression} = "));
        sql.bind(Typed::Int(Some(sphere_id)));
    }
    let search = search.trim().to_lowercase();
    if !search.is_empty() && !model.search.is_empty() {
        sql.push(" AND (");
        for (index, column) in model.search.iter().enumerate() {
            if index > 0 {
                sql.push(" OR ");
            }
            sql.push(&format!("LOWER(t.{}) LIKE ", quoted(column)));
            sql.bind(Typed::Text(format!("%{search}%")));
        }
        sql.push(")");
    }
    sql.push(&format!(" ORDER BY t.id DESC LIMIT {LIST_LIMIT}"));
    let rows = sql.query()?.select().await?;
    Ok(Value::Array(rows.iter().map(|row| row_json(model, row)).collect()))
}

pub(super) async fn fetch(model: &Model, pk: i64) -> laravel::Result<Value> {
    let mut sql = Sql::new(&format!(
        "SELECT {} FROM {} t WHERE t.id = ",
        columns(model),
        quoted(model.table)
    ));
    sql.bind(Typed::Int(Some(pk)));
    let Some(row) = sql.query()?.select_one().await? else {
        return Ok(Value::Null);
    };
    let mut shown = row_json(model, &row);
    for field in model.fields {
        let Kind::Many {
            join, owner, column, ..
        } = field.kind
        else {
            continue;
        };
        let mut ids = Sql::new(&format!(
            "SELECT {0} FROM {1} WHERE {2} = ",
            quoted(column),
            quoted(join),
            quoted(owner)
        ));
        ids.bind(Typed::Int(Some(pk)))
            .push(&format!(" ORDER BY {}", quoted(column)));
        let ids: Vec<(i64,)> = ids.query()?.select_as().await?;
        if let Value::Object(map) = &mut shown {
            map.insert(
                field.name.to_owned(),
                ids.into_iter().map(|(id,)| id).collect::<Vec<_>>().into(),
            );
        }
    }
    Ok(shown)
}
