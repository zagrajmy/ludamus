//! Django's MCP gates (`gates/web/django/mcp/views.py`, `event/panel/views/mcp_token.py`):
//! the two JSON-RPC endpoints, the maintainer's `/mcp/token/` page and the event settings'
//! MCP access tab, where a token is minted and shown once.

use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use serde_json::{Value, json};
use ts_rs::TS;

use crate::http::context::{Context, Viewer};
use crate::http::middleware::drop_nul;
use crate::http::panel::panel;
use crate::http::shell::{set_title, shell};
use crate::mcp::json::dumps;
use crate::mcp::protocol::{PARSE_ERROR, error_response, handle};
use crate::mcp::tokens::{self, TOKEN_MAX_AGE_DAYS};
use crate::mcp::tools::{Actor, Grant, Scope};
use crate::slugs::slugify;

/// RFC 9728 §3.1: a resource's metadata lives at this prefix plus its path.
const RESOURCE_METADATA_PREFIX: &str = "/.well-known/oauth-protected-resource";

/// Django's `build_absolute_uri`: the request's own scheme and host.
pub(crate) fn origin(request: &Request) -> String {
    crate::deployment::request_origin(request)
}

fn json_answer(status: StatusCode, body: &Value) -> Response {
    (
        status,
        [(laravel::http::header::CONTENT_TYPE, "application/json")],
        dumps(body),
    )
        .into_response()
}

/// Django's `_unauthorized`: the 401 whose header points a client at OAuth.
fn unauthorized(request: &Request, scope: Scope) -> Response {
    let metadata = format!("{}{RESOURCE_METADATA_PREFIX}{}", origin(request), request.uri().path());
    let mut response = json_answer(
        StatusCode::UNAUTHORIZED,
        &json!({ "error": format!("A valid {} Bearer token is required.", scope.as_str()) }),
    );
    if let Ok(value) = format!(r#"Bearer resource_metadata="{metadata}""#).parse() {
        response
            .headers_mut()
            .insert(laravel::http::header::WWW_AUTHENTICATE, value);
    }
    response
}

/// Django's `_dispatch`: one JSON-RPC message in, one answer out (none for a notification).
async fn dispatch(request: &Request, actor: &Actor) -> laravel::Result<Response> {
    let raw = request.content().map_or_default(|bytes| bytes.to_vec());
    let mut parsed = serde_json::from_slice::<Value>(&raw);
    if let Ok(message) = &mut parsed {
        drop_nul(message);
    }
    let message = match parsed {
        Ok(Value::Object(message)) => message,
        Ok(_) => {
            let error = error_response(&Value::Null, PARSE_ERROR, "Expected a JSON-RPC object");
            return Ok(json_answer(StatusCode::BAD_REQUEST, &error));
        }
        Err(_) => {
            let error = error_response(&Value::Null, PARSE_ERROR, "Parse error");
            return Ok(json_answer(StatusCode::BAD_REQUEST, &error));
        }
    };
    Ok(handle(actor, &message).await?.map_or_else(
        || StatusCode::ACCEPTED.into_response(),
        |answer| json_answer(StatusCode::OK, &answer),
    ))
}

/// Django's `McpEndpointView`: the maintainer endpoint.
pub(crate) async fn maintainer_endpoint(request: Request) -> laravel::Result<Response> {
    let Some(actor) = tokens::maintainer(request.header("authorization")).await? else {
        return Ok(unauthorized(&request, Scope::Maintainer));
    };
    dispatch(&request, &actor).await
}

/// Django's `McpOrganizerEndpointView`: the sphere-scoped organizer endpoint.
pub(crate) async fn organizer_endpoint(request: Request) -> laravel::Result<Response> {
    let host = request.header("host").unwrap_or_default();
    let Some(actor) = tokens::organizer(request.header("authorization"), host).await? else {
        return Ok(unauthorized(&request, Scope::Organizer));
    };
    dispatch(&request, &actor).await
}

/// The token a page has just minted, shown once with the command that connects a client.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct McpAccess {
    can_mint: bool,
    token: Option<String>,
    #[ts(type = "\"organizer\" | \"sphere_organizer\" | \"maintainer\" | null")]
    scope: Option<&'static str>,
    // The `claude mcp add` server name: the sphere's name slugified, else its domain's.
    server_name: String,
    endpoint_url: String,
    token_max_age_days: i64,
}

fn server_name(context: &Context) -> String {
    let name = slugify(&context.sphere.name);
    if name.is_empty() {
        slugify(&context.sphere.domain)
    } else {
        name
    }
}

#[laravel::input]
pub(crate) struct MintInput {
    scope: Option<String>,
}

async fn event_page(request: Request, slug: String, mint: bool) -> laravel::Result<Response> {
    let panel = panel!(request, slug, mint);
    let (token, scope) = if mint {
        let input: MintInput = request.parse()?;
        let user_id = panel.user_id;
        let sphere_id = panel.context.sphere.id;
        match input.scope.as_deref() {
            None | Some("organizer") => {
                let event_id = panel.event.id;
                let token = tokens::mint_organizer(user_id, sphere_id, event_id);
                crate::note!(user_id, sphere_id, event_id, "organizer MCP token minted");
                (Some(token), Some(Grant::Organizer.as_str()))
            }
            Some("sphere_organizer") => {
                let token = tokens::mint_sphere_organizer(user_id, sphere_id);
                crate::note!(user_id, sphere_id, "sphere organizer MCP token minted");
                (Some(token), Some(Grant::SphereOrganizer.as_str()))
            }
            Some(_) => return Err(laravel::abort(422)),
        }
    } else {
        (None, None)
    };
    let access = McpAccess {
        can_mint: panel.context.viewer.as_ref().is_some_and(Viewer::may_write_panel),
        token,
        scope,
        server_name: server_name(&panel.context),
        endpoint_url: format!("{}/mcp/organizer/", origin(&request)),
        token_max_age_days: TOKEN_MAX_AGE_DAYS,
    };
    panel.set_title("MCP access");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/McpToken", props! { shell, chrome, access }).into_response())
}

/// Django's `EventMcpTokenPageView.get`.
pub(crate) async fn event_token(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    event_page(request, slug, false).await
}

/// A token for this event unless the manager explicitly requests the whole sphere.
pub(crate) async fn event_token_mint(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    event_page(request, slug, true).await
}

async fn maintainer_page(request: Request, mint: bool) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let Some(viewer) = context.viewer.as_ref() else {
        return Ok(context.sign_in_first());
    };
    if !viewer.is_superuser {
        return Err(laravel::abort(404));
    }
    let token = mint.then(|| tokens::mint_maintainer(viewer.id));
    if mint {
        crate::note!(user_id = viewer.id, "maintainer MCP token minted");
    }
    let access = McpAccess {
        can_mint: true,
        token,
        scope: mint.then_some(Grant::Maintainer.as_str()),
        server_name: server_name(&context),
        endpoint_url: format!("{}/mcp/", origin(&request)),
        token_max_age_days: TOKEN_MAX_AGE_DAYS,
    };
    set_title(&context, &context.locale.t("MCP access token"), true);
    let shell = shell(&context).await?;
    Ok(inertia::render("McpToken", props! { shell, access }).into_response())
}

/// Django's `McpTokenPageView.get`: superusers only, everyone else a 404.
pub(crate) async fn maintainer_token(request: Request) -> laravel::Result<Response> {
    maintainer_page(request, false).await
}

/// Django's `McpTokenPageView.post`.
pub(crate) async fn maintainer_token_mint(request: Request) -> laravel::Result<Response> {
    maintainer_page(request, true).await
}
