//! Django's `command_menu_entries`: what the command menu can find beyond its fixed commands,
//! fetched on its first open and searched in the browser from then on. Everything in it
//! belongs to the sphere being served: what the viewer may create here, the events they
//! manage here and the encounters they organize here.

use laravel::db;
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::dates;
use crate::http::context::Context;
use crate::http::handlers::feed::CreateOption;
use crate::stamp::Stamp;

/// Django's `ORGANIZED_ENCOUNTERS_LIMIT`.
const ORGANIZED_ENCOUNTERS_LIMIT: i64 = 200;

/// One link the menu finds by its label, with its date beside it.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct CommandEntry {
    label: String,
    href: String,
    // Django's `date:"j M Y"`, empty when the row has no date.
    when: String,
}

/// Django's `command-menu-entries.html`: the create options, then the two search-only groups.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct CommandEntries {
    create: Vec<CreateOption>,
    events: Vec<CommandEntry>,
    encounters: Vec<CommandEntry>,
}

#[derive(db::FromRow)]
struct Row {
    label: String,
    code: String,
    start_time: Option<Stamp>,
}

fn entry(context: &Context, row: Row, href: String) -> CommandEntry {
    let when = row
        .start_time
        .as_deref()
        .and_then(|stored| context.local(stored))
        .map_or_else(String::new, |at| dates::render(context.locale, &at, "j M Y"));
    CommandEntry {
        label: row.label,
        href,
        when,
    }
}

/// Django's `create_options`: an event needs the panel's write capability off the root
/// sphere; an encounter follows the sphere's encounters policy.
fn create_options(context: &Context) -> Vec<CreateOption> {
    let Some(viewer) = context.viewer.as_ref() else {
        return Vec::new();
    };
    let manages = viewer.is_superuser || viewer.sphere_role.as_deref() == Some("manager");
    let mut options = Vec::new();
    if manages && !context.is_root_sphere() {
        options.push(CreateOption::Event);
    }
    let encounters = match context.sphere.encounters_policy.as_str() {
        "everyone" => true,
        "managers" => manages,
        _ => false,
    };
    if encounters {
        options.push(CreateOption::Encounter);
    }
    options
}

pub(crate) async fn show(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let sphere_id = context.sphere.id;
    let events = if context.has_panel_access() {
        db::query!(
            "SELECT name AS label, slug AS code, start_time FROM event
              WHERE sphere_id = {sphere_id} AND deleted_at IS NULL ORDER BY start_time DESC"
        )
        .select_as::<Row>()
        .await?
        .into_iter()
        .map(|row| {
            let href = format!("/panel/event/{}/", row.code);
            entry(&context, row, href)
        })
        .collect()
    } else {
        Vec::new()
    };
    let encounters = match context.viewer.as_ref() {
        Some(viewer) if context.sphere.encounters_policy != "none" => {
            let user_id = viewer.id;
            db::query!(
                "SELECT title AS label, share_code AS code, start_time FROM encounter
                  WHERE sphere_id = {sphere_id} AND creator_id = {user_id}
                  ORDER BY start_time DESC LIMIT {ORGANIZED_ENCOUNTERS_LIMIT}"
            )
            .select_as::<Row>()
            .await?
            .into_iter()
            .map(|row| {
                let href = format!("/e/{}/", row.code);
                entry(&context, row, href)
            })
            .collect()
        }
        _ => Vec::new(),
    };
    Ok(Json(CommandEntries {
        create: create_options(&context),
        events,
        encounters,
    })
    .into_response())
}
