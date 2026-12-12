//! Django's `tool_page`: an active catalogue tool in a sandboxed frame between the site's header
//! and footer. Tools are not a sphere's own: every sphere finds every active one.
//! NOTE: Django also widens its policy's `frame-src` to the tool's hosts; this server sends no
//! policy, so the frame loads without it.

use laravel::db;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use laravel::routing::Params;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Context;
use crate::http::shell::{set_title, shell};

/// What the page shows of a tool: its name and the https address the frame opens.
#[derive(Serialize, TS, db::FromRow)]
#[ts(export)]
pub(crate) struct Tool {
    name: String,
    url: String,
}

pub(crate) async fn show(Params(slug): Params<String>, request: Request) -> laravel::Result<Page> {
    let context = Context::load(&request).await?;
    let tool: Option<Tool> = db::query!("SELECT name, url FROM external_tool WHERE slug = {slug} AND is_active = 1")
        .select_one_as()
        .await?;
    let Some(tool) = tool else {
        return Err(laravel::abort(404));
    };
    set_title(&context, &tool.name, true);
    let shell = shell(&context).await?;
    Ok(inertia::render("Tool", props! { shell, tool }))
}
