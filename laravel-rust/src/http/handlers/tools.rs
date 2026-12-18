//! Django's `tool_page`: an active catalogue tool in a sandboxed frame between the site's header
//! and footer. Tools are not a sphere's own: every sphere finds every active one.
//! Its policy's `frame-src` names the tool's own host and the other domains it may move to.

use laravel::db;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::routing::Params;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Context;
use crate::http::middleware::FrameHosts;
use crate::http::shell::{set_title, shell};

/// What the page shows of a tool: its name and the https address the frame opens.
#[derive(Serialize, TS, db::FromRow)]
#[ts(export)]
pub(crate) struct Tool {
    name: String,
    url: String,
    #[serde(skip)]
    #[ts(skip)]
    allowed_domains: String,
}

/// Django's `frame_hosts`: the address's netloc, then the listed domains.
fn frame_hosts(tool: &Tool) -> FrameHosts {
    let after_scheme = tool.url.split_once("://").map_or(tool.url.as_str(), |(_, rest)| rest);
    let netloc = after_scheme.split(['/', '?', '#']).next().unwrap_or_default();
    let mut hosts = vec![netloc.to_owned()];
    hosts.extend(tool.allowed_domains.split_whitespace().map(str::to_owned));
    FrameHosts(hosts)
}

pub(crate) async fn show(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let tool: Option<Tool> =
        db::query!("SELECT name, url, allowed_domains FROM external_tool WHERE slug = {slug} AND is_active = TRUE")
            .select_one_as()
            .await?;
    let Some(tool) = tool else {
        return Err(laravel::abort(404));
    };
    set_title(&context, &tool.name, true);
    let shell = shell(&context).await?;
    let frames = frame_hosts(&tool);
    let mut response = inertia::render("Tool", props! { shell, tool }).into_response();
    response.extensions_mut().insert(frames);
    Ok(response)
}
