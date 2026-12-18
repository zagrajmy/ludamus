//! Deleting through the maintainer tier, in two forms that cannot be mistaken for each other.
//!
//! `soft_delete` is the app's own reversible form, through the code the page uses: an event
//! hides with its sessions, a session or a facilitator goes to the bin, a ticket type is
//! archived, an account is deactivated; `restore_deleted` undoes each. A model with no such
//! form refuses and names the hard delete.
//!
//! `hard_delete` removes the row for good with everything that cascades from it, and then
//! what those rows kept outside the database: stored files and chat rooms (`cascade.rs`). It
//! runs only when `confirm` repeats the row's name as `preview_hard_delete` gives it, and the
//! preview lists what would go.
//!
//! Django's admin has one delete: the rows, and nothing outside the database. That is
//! deliberately not matched here.

use std::collections::BTreeMap;

use laravel::db;
use serde_json::{Map, Value, json};

use crate::admin::{self, Flag};
use crate::cascade::{self, Deletion, Leftovers};
use crate::http::handlers::{panel_facilitators, panel_proposals, panel_tickets};
use crate::mcp::args::Args;
use crate::mcp::json::dumps;
use crate::mcp::tools::records::{self, Model};
use crate::mcp::tools::{Actor, Outcome, ToolError, refuse};
use crate::write;

const SOFT: &str = "soft_delete";
const RESTORE: &str = "restore_deleted";
const PREVIEW: &str = "preview_hard_delete";
const HARD: &str = "hard_delete";

/// The tools, in the order the catalog lists them.
pub(super) const NAMES: [&str; 4] = [SOFT, RESTORE, PREVIEW, HARD];

/// The reversible form a model has in the app.
#[derive(Clone, Copy)]
enum Reversible {
    Event,
    Session,
    Facilitator,
    TicketType,
    Account,
}

impl Reversible {
    fn of(table: &str) -> Option<Self> {
        match table {
            "event" => Some(Self::Event),
            "session" => Some(Self::Session),
            "facilitator" => Some(Self::Facilitator),
            "ticket_type" => Some(Self::TicketType),
            "user" => Some(Self::Account),
            _ => None,
        }
    }

    const fn meaning(self) -> &'static str {
        match self {
            Self::Event => "event: hidden with its sessions",
            Self::Session => "session: taken off the timetable and moved to the bin",
            Self::Facilitator => "facilitator: moved to the bin, refused while named on a session",
            Self::TicketType => "ticket_type: archived, off sale",
            Self::Account => "user: deactivated, signed out of the chat",
        }
    }
}

fn model_names() -> Vec<&'static str> {
    records::deletable().map(|(name, _)| name).collect()
}

fn find(name: &str) -> Option<&'static Model> {
    records::deletable()
        .find(|(known, _)| *known == name)
        .map(|(_, model)| model)
}

fn describe_tool(name: &str, description: &str, confirm: bool) -> Value {
    let mut properties = Map::new();
    properties.insert(
        "model".to_owned(),
        json!({ "description": "What kind of row", "enum": model_names(), "title": "Model", "type": "string" }),
    );
    properties.insert(
        "sphere_id".to_owned(),
        json!({
            "description": "The sphere the row belongs to (see list_spheres); required for every model that belongs to one",
            "title": "Sphere Id",
            "type": "integer",
        }),
    );
    properties.insert(
        "pk".to_owned(),
        json!({ "description": "The row's id", "title": "Pk", "type": "integer" }),
    );
    let mut required = vec!["model", "pk"];
    if confirm {
        properties.insert(
            "confirm".to_owned(),
            json!({
                "description": "The row named back, exactly as preview_hard_delete returns it in `confirm`: the model, a space, the id (\"event 12\")",
                "title": "Confirm",
                "type": "string",
            }),
        );
        required.push("confirm");
    }
    let title: String = name
        .split('_')
        .map(|word| {
            let mut letters = word.chars();
            letters.next().map_or_else(String::new, |first| {
                format!("{}{}", first.to_uppercase(), letters.as_str())
            })
        })
        .collect();
    json!({
        "name": name,
        "description": description,
        "inputSchema": {
            "properties": properties,
            "required": required,
            "title": format!("_{title}Input"),
            "type": "object",
        },
    })
}

/// The catalog entries of the four tools.
pub(super) fn describe() -> Vec<Value> {
    let forms = [
        Reversible::Event,
        Reversible::Session,
        Reversible::Facilitator,
        Reversible::TicketType,
        Reversible::Account,
    ]
    .map(Reversible::meaning)
    .join("; ");
    vec![
        describe_tool(
            SOFT,
            &format!(
                "Delete a row reversibly, the way the app's own pages do. Nothing is removed: no row, no file, \
                 no chat room, and restore_deleted undoes it. Only these models have a reversible form ({forms}). \
                 Any other model refuses; its only delete is hard_delete."
            ),
            false,
        ),
        describe_tool(
            RESTORE,
            "Undo soft_delete: the event comes back with the sessions it hid, the session or facilitator leaves \
             the bin, the ticket type is back on sale, the account is active again.",
            false,
        ),
        describe_tool(
            PREVIEW,
            "Show what hard_delete would remove, and remove nothing: rows per table, the stored files, the chat \
             rooms, the table that protects the row if one does, and the `confirm` text hard_delete needs.",
            false,
        ),
        describe_tool(
            HARD,
            "Delete a row for good. IRREVERSIBLE. Every row that cascades from it goes in one transaction; rows \
             that only name it keep their place without it; a protected row (an event with ticket orders, a site \
             with a sphere, a tag in use) refuses and nothing is removed. Then a queued job removes every stored \
             file no surviving row uses and deletes the chat rooms of every removed sphere, event, session and \
             conversation, after taking back the passes of the spheres they were in. Prefer soft_delete where \
             the model has one. Run preview_hard_delete first and repeat its `confirm`.",
            true,
        ),
    ]
}

/// The row a call names: its model, id, and the sphere the call places it in.
struct Named {
    name: String,
    model: &'static Model,
    pk: i64,
    sphere_id: Option<i64>,
}

impl Named {
    fn confirm(&self) -> String {
        format!("{} {}", self.name, self.pk)
    }
}

fn named(args: &mut Args) -> Option<Named> {
    let name = args.choice("model", &model_names());
    let pk = args.int("pk");
    let model = find(&name)?;
    let sphere_id = model.sphere.map(|_| args.int("sphere_id"));
    if model.sphere.is_none() {
        args.strip(&["sphere_id"]);
    }
    Some(Named {
        name,
        model,
        pk,
        sphere_id,
    })
}

/// The event a row of `table` belongs to.
async fn event_of(table: &str, pk: i64) -> laravel::Result<Option<i64>> {
    match table {
        "session" => {
            db::query!("SELECT event_id FROM session WHERE id = {pk}")
                .scalar::<i64>()
                .await
        }
        "facilitator" => {
            db::query!("SELECT event_id FROM facilitator WHERE id = {pk}")
                .scalar::<i64>()
                .await
        }
        _ => {
            db::query!("SELECT event_id FROM ticket_type WHERE id = {pk}")
                .scalar::<i64>()
                .await
        }
    }
}

async fn facilitator_slug(pk: i64) -> laravel::Result<String> {
    Ok(db::query!("SELECT slug FROM facilitator WHERE id = {pk}")
        .scalar::<String>()
        .await?
        .unwrap_or_default())
}

async fn username(pk: i64) -> laravel::Result<String> {
    Ok(db::query!("SELECT username FROM \"user\" WHERE id = {pk}")
        .scalar::<String>()
        .await?
        .unwrap_or_default())
}

/// Runs the model's reversible delete, or its undo, through the page's own code. `Ok(false)`
/// when the row is not in the state the step starts from (already deleted, or not deleted).
async fn reverse(
    form: Reversible,
    row: &Named,
    actor: &Actor,
    delete: bool,
) -> laravel::Result<Result<bool, ToolError>> {
    let pk = row.pk;
    let stamp = crate::http::context::stored(laravel::now().timestamp());
    let done = match form {
        Reversible::Event if delete => {
            let sphere_id = row.sphere_id.unwrap_or_default();
            write::transaction(async |_| admin::soft_delete_event(pk, sphere_id, &stamp).await).await?
        }
        Reversible::Event => admin::restore_event(pk).await?,
        Reversible::Session => {
            let event_id = event_of("session", pk).await?.unwrap_or_default();
            if delete {
                panel_proposals::soft_delete((event_id, actor.user_id), pk, &stamp).await?
            } else {
                panel_proposals::restore_deleted(event_id, pk).await?
            }
        }
        Reversible::Facilitator => {
            let event_id = event_of("facilitator", pk).await?.unwrap_or_default();
            let slug = facilitator_slug(pk).await?;
            if delete {
                match panel_facilitators::soft_delete((event_id, actor.user_id), &slug, &stamp).await? {
                    panel_facilitators::Deletion::Deleted => true,
                    panel_facilitators::Deletion::Missing => false,
                    panel_facilitators::Deletion::NamedOn(counts) => {
                        return Ok(Err(ToolError::Message(format!(
                            "The facilitator is named on {} live and {} deleted sessions: remove them from those first.",
                            counts.live, counts.deleted
                        ))));
                    }
                }
            } else {
                panel_facilitators::restore_deleted((event_id, actor.user_id), &slug).await?
            }
        }
        Reversible::TicketType => {
            let event_id = event_of("ticket_type", pk).await?.unwrap_or_default();
            panel_tickets::archive_type(event_id, pk, delete, &stamp).await?
        }
        Reversible::Account => admin::set_flag(&username(pk).await?, Flag::Active, !delete)
            .await?
            .is_some(),
    };
    Ok(Ok(done))
}

async fn soft(actor: &Actor, mut args: Args, delete: bool) -> Outcome {
    let row = named(&mut args);
    refuse!(args.finish());
    let Some(row) = row else {
        return Ok(Err(ToolError::NotFound));
    };
    let Some(form) = Reversible::of(row.model.table) else {
        return Ok(Err(ToolError::Message(format!(
            "A {} has no reversible delete: nothing in the app hides or archives one. Its only delete is \
             hard_delete, which is permanent; run preview_hard_delete first.",
            row.name.replace('_', " ")
        ))));
    };
    if !records::owned(row.model, row.pk, row.sphere_id).await? {
        return Ok(Err(ToolError::NotFound));
    }
    if !refuse!(reverse(form, &row, actor, delete).await?) {
        let state = if delete { "already deleted" } else { "not deleted" };
        return Ok(Err(ToolError::Message(format!(
            "The {} is {state}: nothing changed.",
            row.name.replace('_', " ")
        ))));
    }
    tracing::info!(
        table = row.model.table,
        pk = row.pk,
        by = actor.user_id,
        delete,
        "row soft-deleted or restored through MCP"
    );
    Ok(Ok(dumps(&if delete {
        json!({ "soft_deleted": row.pk, "model": row.name, "undo": RESTORE })
    } else {
        json!({ "restored": row.pk, "model": row.name })
    })))
}

fn counted<T: Copy + Into<u64>>(rows: &BTreeMap<&'static str, T>) -> Value {
    Value::Object(
        rows.iter()
            .map(|(table, count)| ((*table).to_owned(), json!((*count).into())))
            .filter(|(_, count)| count.as_u64() != Some(0))
            .collect(),
    )
}

fn sized(rows: BTreeMap<&'static str, usize>) -> BTreeMap<&'static str, u64> {
    rows.into_iter()
        .map(|(table, count)| (table, u64::try_from(count).unwrap_or(u64::MAX)))
        .collect()
}

async fn preview(mut args: Args) -> Outcome {
    let row = named(&mut args);
    refuse!(args.finish());
    let Some(row) = row else {
        return Ok(Err(ToolError::NotFound));
    };
    let planned = write::transaction(async |_| {
        if !records::owned(row.model, row.pk, row.sphere_id).await? {
            return Ok(None);
        }
        if row.model.table == "user" {
            let (rows, leftovers) = crate::account_deletion::preview(row.pk).await?;
            return Ok(Some((sized(rows), leftovers, None)));
        }
        let plan = cascade::plan(row.model.table, row.pk).await?;
        Ok(Some((sized(plan.rows()), plan.leftovers.clone(), plan.protected_by)))
    })
    .await?;
    let Some((rows, leftovers, protected_by)) = planned else {
        return Ok(Err(ToolError::NotFound));
    };
    Ok(Ok(dumps(&json!({
        "model": row.name,
        "pk": row.pk,
        "rows": counted(&rows),
        "files": leftovers.files,
        "rooms": leftovers.rooms,
        "spheres_signed_out_of_chat": leftovers.spheres,
        "protected_by": protected_by,
        "confirm": row.confirm(),
        "reversible_alternative": Reversible::of(row.model.table).map(|_| SOFT),
    }))))
}

enum Hard {
    Missing,
    Protected(&'static str),
    /// Rows by table, what was queued, and the accounts taken (the one named and its companions).
    Deleted(BTreeMap<&'static str, u64>, Leftovers, Vec<i64>),
}

async fn hard(actor: &Actor, mut args: Args) -> Outcome {
    let row = named(&mut args);
    let confirm = args.string("confirm");
    refuse!(args.finish());
    let Some(row) = row else {
        return Ok(Err(ToolError::NotFound));
    };
    let outcome = write::transaction(async |_| {
        if !records::owned(row.model, row.pk, row.sphere_id).await? {
            return Ok(Ok(Hard::Missing));
        }
        if confirm != row.confirm() {
            return Ok(Err(ToolError::Message(format!(
                "confirm must be \"{}\" to delete this row for good. Run preview_hard_delete to see what goes \
                 with it.",
                row.confirm()
            ))));
        }
        if row.model.table == "user" {
            let deleted = crate::account_deletion::cascade(row.pk).await?;
            return Ok(Ok(Hard::Deleted(deleted.rows, deleted.leftovers, deleted.user_ids)));
        }
        Ok(Ok(match cascade::delete(row.model.table, row.pk).await? {
            Deletion::Protected(table) => Hard::Protected(table),
            Deletion::Deleted(rows, leftovers) => Hard::Deleted(rows, leftovers, Vec::new()),
        }))
    })
    .await?;
    match refuse!(outcome) {
        Hard::Missing => Ok(Err(ToolError::NotFound)),
        Hard::Protected(table) => Ok(Err(ToolError::Message(format!(
            "Cannot delete the {}: rows of {table} are protected from it.",
            row.name.replace('_', " ")
        )))),
        Hard::Deleted(rows, leftovers, accounts) => {
            let taken: u64 = rows.values().sum();
            tracing::info!(
                table = row.model.table,
                pk = row.pk,
                by = actor.user_id,
                rows = taken,
                files = leftovers.files.len(),
                rooms = leftovers.rooms.len(),
                "row hard-deleted through MCP"
            );
            Ok(Ok(dumps(&json!({
                "deleted": row.pk,
                "model": row.name,
                "rows": counted(&rows),
                "accounts": accounts,
                "files_queued_for_removal": leftovers.files.len(),
                "rooms_queued_for_removal": leftovers.rooms.len(),
            }))))
        }
    }
}

/// Runs one of the four tools; `None` when `name` is none of them.
pub(super) async fn call(actor: &Actor, name: &str, args: Args) -> Option<Outcome> {
    Some(match name {
        SOFT => soft(actor, args, true).await,
        RESTORE => soft(actor, args, false).await,
        PREVIEW => preview(args).await,
        HARD => hard(actor, args).await,
        _ => return None,
    })
}
