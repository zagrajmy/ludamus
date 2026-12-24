//! Writing records: the checks, the row, and its many-to-many sets.

use crate::http::context::stored;
use crate::mcp::args::Args;
use crate::mcp::json::dumps;
use crate::mcp::tools::records::models::{Field, Kind, Model, Preset, column};
use crate::mcp::tools::records::rows::fetch;
use crate::mcp::tools::records::values::{Sql, Typed, default_of, exists_in, owned, quoted, read};
use crate::mcp::tools::{Outcome, ToolError, record_models, refuse};
use crate::write;

/// Refuses values that name a foreign row or break a unique constraint.
pub(super) async fn check(
    model: &Model,
    values: &[(&'static str, Typed)],
    pk: Option<i64>,
    sphere_id: Option<i64>,
) -> laravel::Result<Result<(), ToolError>> {
    for (name, value) in values {
        let Some(field) = model.fields.iter().find(|field| field.name == *name) else {
            continue;
        };
        if let (Kind::Ref { table, sphere } | Kind::OptionalRef { table, sphere }, Typed::Int(Some(id))) =
            (field.kind, value)
            && !exists_in(table, sphere, *id, sphere_id).await?
        {
            return Ok(Err(ToolError::NotFound));
        }
        if let (Kind::Move, Typed::Int(Some(id))) = (field.kind, value)
            && !exists_in("sphere", None, *id, None).await?
        {
            return Ok(Err(ToolError::NotFound));
        }
    }
    for columns in model.unique {
        let mut sql = Sql::new(&format!("SELECT t.id FROM {} t WHERE 1 = 1", quoted(model.table)));
        let mut complete = true;
        if columns.contains(&"ident") {
            // NOTE: Django's constraint leaves rows without an ident alone.
            sql.push(" AND t.ident <> ''");
        }
        for name in *columns {
            match values.iter().find(|(sent, _)| column(sent) == *name) {
                Some((_, value)) => {
                    sql.push(&format!(" AND t.{} = ", quoted(name)));
                    sql.bind(value.clone());
                }
                None if *name == "sphere_id" => {
                    sql.push(" AND t.sphere_id = ");
                    sql.bind(Typed::Int(sphere_id));
                }
                None => match pk {
                    Some(pk) => {
                        sql.push(&format!(
                            " AND t.{0} = (SELECT u.{0} FROM {1} u WHERE u.id = ",
                            quoted(name),
                            quoted(model.table)
                        ));
                        sql.bind(Typed::Int(Some(pk)));
                        sql.push(")");
                    }
                    None => complete = false,
                },
            }
        }
        if !complete
            || (pk.is_some()
                && !columns
                    .iter()
                    .any(|name| values.iter().any(|(sent, _)| column(sent) == *name)))
        {
            continue;
        }
        if let Some(pk) = pk {
            sql.push(" AND t.id <> ");
            sql.bind(Typed::Int(Some(pk)));
        }
        if sql.query()?.scalar::<i64>().await?.is_some() {
            return Ok(Err(ToolError::Message(format!(
                "A {} with this {} already exists.",
                model.noun,
                columns.join(" and ")
            ))));
        }
    }
    Ok(Ok(()))
}

/// Columns the save writes itself: Tag's search key from its name.
pub(super) fn derived(model: &Model, values: &[(&'static str, Typed)]) -> Vec<(&'static str, Typed)> {
    let mut extra = Vec::new();
    if model.table == "tag"
        && let Some((_, Typed::Text(name))) = values.iter().find(|(column, _)| *column == "name")
    {
        extra.push((
            "search_key",
            Typed::Text(crate::http::handlers::board::search_key(name)),
        ));
    }
    extra
}

pub(super) async fn create(
    model: &Model,
    sphere_id: Option<i64>,
    mut values: Vec<(&'static str, Typed)>,
) -> laravel::Result<i64> {
    let now = stored(laravel::now().timestamp());
    for field in model.fields.iter().filter(|field| field.kind.on_create()) {
        if !values.iter().any(|(name, _)| *name == field.name) {
            values.push((field.name, default_of(field)));
        }
    }
    values.extend(derived(model, &values));
    for (column, preset) in model.tools.create.map_or(&[][..], record_models::presets) {
        values.push((
            column,
            match preset {
                Preset::Text(text) => Typed::Text((*text).to_owned()),
                Preset::Flag(flag) => Typed::Bool(*flag),
                Preset::Now => Typed::Time(Some(now.clone())),
            },
        ));
    }
    if let Some(column) = model.created_stamp {
        values.push((column, Typed::Time(Some(now.clone()))));
    }
    if let Some(column) = model.modified_stamp {
        values.push((column, Typed::Time(Some(now))));
    }
    if model.sphere == Some("t.sphere_id") {
        values.push(("sphere_id", Typed::Int(sphere_id)));
    }
    let names: Vec<String> = values.iter().map(|(name, _)| quoted(column(name))).collect();
    let mut sql = Sql::new(&format!(
        "INSERT INTO {} ({}) VALUES (",
        quoted(model.table),
        names.join(", ")
    ));
    for (index, (_, value)) in values.into_iter().enumerate() {
        if index > 0 {
            sql.push(", ");
        }
        sql.bind(value);
    }
    sql.push(") RETURNING id");
    Ok(sql.query()?.insert_returning_id().await?.unwrap_or_default())
}

pub(super) async fn update(model: &Model, pk: i64, mut values: Vec<(&'static str, Typed)>) -> laravel::Result<()> {
    values.extend(derived(model, &values));
    if let Some(column) = model.modified_stamp {
        values.push((column, Typed::Time(Some(stored(laravel::now().timestamp())))));
    }
    if values.is_empty() {
        return Ok(());
    }
    let mut sql = Sql::new(&format!("UPDATE {} SET ", quoted(model.table)));
    for (index, (name, value)) in values.into_iter().enumerate() {
        if index > 0 {
            sql.push(", ");
        }
        sql.push(&format!("{} = ", quoted(column(name))));
        sql.bind(value);
    }
    sql.push(" WHERE id = ");
    sql.bind(Typed::Int(Some(pk)));
    sql.query()?.update().await?;
    Ok(())
}

/// The many-to-many sets a call sent, each id read within the call's sphere.
pub(super) fn sets_sent(model: &'static Model, args: &mut Args) -> Vec<(&'static Field, Vec<i64>)> {
    let mut sets = Vec::new();
    for field in model.fields {
        if matches!(field.kind, Kind::Many { .. }) && args.sent(field.name) {
            sets.push((field, args.ints(field.name)));
        }
    }
    sets
}

/// Whether every id a set names is a row of its table in the call's sphere.
pub(super) async fn sets_exist(sets: &[(&'static Field, Vec<i64>)], sphere_id: Option<i64>) -> laravel::Result<bool> {
    for (field, ids) in sets {
        if let Kind::Many { table, sphere, .. } = field.kind {
            for id in ids {
                if !exists_in(table, sphere, *id, sphere_id).await? {
                    return Ok(false);
                }
            }
        }
    }
    Ok(true)
}

/// Replaces each set sent with the ids sent, as Django's admin saves a many-to-many.
pub(super) async fn replace_sets(pk: i64, sets: &[(&'static Field, Vec<i64>)]) -> laravel::Result<()> {
    for (field, ids) in sets {
        let Kind::Many {
            join, owner, column, ..
        } = field.kind
        else {
            continue;
        };
        let mut clear = Sql::new(&format!("DELETE FROM {} WHERE {} = ", quoted(join), quoted(owner)));
        clear.bind(Typed::Int(Some(pk)));
        clear.query()?.update().await?;
        let mut unique = ids.clone();
        unique.sort_unstable();
        unique.dedup();
        for id in unique {
            let mut add = Sql::new(&format!(
                "INSERT INTO {} ({}, {}) VALUES (",
                quoted(join),
                quoted(owner),
                quoted(column)
            ));
            add.bind(Typed::Int(Some(pk)))
                .push(", ")
                .bind(Typed::Int(Some(id)))
                .push(")");
            add.query()?.insert().await?;
        }
    }
    Ok(())
}

pub(super) async fn save(model: &'static Model, sphere_id: Option<i64>, mut args: Args, pk: Option<i64>) -> Outcome {
    let mut values = Vec::new();
    for field in model.fields {
        if pk.is_none() && !field.kind.on_create() {
            continue;
        }
        match read(&mut args, field) {
            Some(value) => values.push((field.name, value)),
            None if pk.is_none() && field.required => args.problem(field.name, "Field required"),
            None => {}
        }
    }
    let sets = if pk.is_some() {
        sets_sent(model, &mut args)
    } else {
        Vec::new()
    };
    refuse!(args.finish());
    let written = write::transaction(async |_| {
        if let Some(sphere_id) = sphere_id
            && !exists_in("sphere", None, sphere_id, None).await?
        {
            return Ok(Err(ToolError::NotFound));
        }
        if let Some(pk) = pk
            && !owned(model, pk, sphere_id).await?
        {
            return Ok(Err(ToolError::NotFound));
        }
        if !sets_exist(&sets, sphere_id).await? {
            return Ok(Err(ToolError::NotFound));
        }
        if let Err(refusal) = check(model, &values, pk, sphere_id).await? {
            return Ok(Err(refusal));
        }
        let id = match pk {
            Some(pk) => {
                update(model, pk, values).await?;
                replace_sets(pk, &sets).await?;
                pk
            }
            None => create(model, sphere_id, values).await?,
        };
        Ok(Ok(id))
    })
    .await;
    let id = refuse!(written?);
    tracing::info!(table = model.table, id, "admin row saved");
    Ok(Ok(dumps(&fetch(model, id).await?)))
}
