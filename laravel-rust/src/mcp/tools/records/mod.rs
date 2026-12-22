//! Django admin's change forms for the models no page edits, as maintainer tools: a model is
//! described once (its table, the sphere a row belongs to, the fields staff may set) and
//! answers `list_*`, `create_*` and `update_*` from that description, with its catalog entry
//! written from it too. A model staff may delete is named to the delete tools (`deletes.rs`). Every id a call names is read within the sphere the call
//! names, so a foreign or unknown id is `NotFound` and writes nothing.

mod models;
mod rows;
mod save;
pub(super) mod schema;
mod values;

use crate::mcp::args::Args;
use crate::mcp::json::dumps;
use crate::mcp::tools::records::models::models;
use crate::mcp::tools::records::rows::list;
use crate::mcp::tools::records::save::save;
use crate::mcp::tools::records::values::exists_in;
use crate::mcp::tools::{Outcome, ToolError, refuse};

pub(crate) use models::{
    Action, CONFIG_REF_SPHERE, EVENT, EVENT_ABOUT, EVENT_SPHERE, Kind, Model, Preset, SLUG, Tools, field, find,
};
pub(crate) use schema::describe;
pub(crate) use values::owned;

/// The models staff may delete, by the name the delete tools know each by.
pub(super) fn deletable() -> impl Iterator<Item = (&'static str, &'static Model)> {
    models().filter_map(|model| model.tools.delete.map(|name| (name, model)))
}

/// Runs one of a model's tools.
pub(super) async fn call(model: &'static Model, action: Action, mut args: Args) -> Outcome {
    let sphere_id = model.sphere.map(|_| args.int("sphere_id"));
    match action {
        Action::List => {
            let search = args.string_or("search", "");
            refuse!(args.finish());
            if let Some(sphere_id) = sphere_id
                && !exists_in("sphere", None, sphere_id, None).await?
            {
                return Ok(Err(ToolError::NotFound));
            }
            Ok(Ok(dumps(&list(model, sphere_id, &search).await?)))
        }
        Action::Create => save(model, sphere_id, args, None).await,
        Action::Update => {
            let pk = args.int("pk");
            save(model, sphere_id, args, Some(pk)).await
        }
    }
}
