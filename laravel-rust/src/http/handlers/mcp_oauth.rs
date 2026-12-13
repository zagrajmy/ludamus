//! Django's OAuth gate for MCP clients (`gates/web/django/mcp/oauth.py`): the discovery
//! documents, the consent page and the code-for-token exchange. The rules are in
//! `crate::mcp::oauth`; this maps HTTP onto them. The vetted request waits in the session
//! between the consent page and the decision, so the decision neither refetches the
//! client's document nor trusts echoed form fields.

use laravel::db;
use laravel::http::{Redirect, client};
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::stream::StreamExt;
use serde::Serialize;
use serde_json::{Value, json};
use std::net::{IpAddr, SocketAddr};
use std::time::Duration;
use ts_rs::TS;

use crate::http::context::Context;
use crate::http::handlers::mcp::origin;
use crate::http::panel::Named;
use crate::http::shell::{set_title, shell};
use crate::mcp::json::dumps;
use crate::mcp::oauth::{
    ClientRejection, Issued, Pending, VettedClient, check_client_id, check_redirect_uri, pkce_matches, put_code, split,
    take_code, vet_document,
};
use crate::mcp::tokens::{self, TOKEN_MAX_AGE_DAYS};
use crate::mcp::tools::Scope;
use crate::stamp::Stamp;

const PENDING_SESSION_KEY: &str = "mcp_oauth_pending_v2";
const RESOURCE_METADATA_PREFIX: &str = "/.well-known/oauth-protected-resource";
/// The CIMD draft suggests authorization servers cap documents at 5 KB.
const MAX_DOCUMENT_BYTES: usize = 5 * 1024;
const DEADLINE: Duration = Duration::from_secs(5);
const INVALID_GRANT: &str = "The authorization code is invalid or was issued for another request.";
const EXPIRED: &str = "This connection request expired. Start again from your client.";

fn json_answer(status: StatusCode, body: &Value) -> Response {
    let mut response = (
        status,
        [(laravel::http::header::CONTENT_TYPE, "application/json")],
        dumps(body),
    )
        .into_response();
    response.headers_mut().insert(
        laravel::http::header::CACHE_CONTROL,
        laravel::http::HeaderValue::from_static("no-store"),
    );
    response
}

/// Django's `protected_resource_metadata` (RFC 9728): which server guards the endpoint.
pub(crate) async fn protected_resource(request: Request) -> laravel::Result<Response> {
    let path = request.uri().path();
    let resource = path.strip_prefix(RESOURCE_METADATA_PREFIX).unwrap_or(path);
    let scope = if resource.trim_end_matches('/').ends_with("/organizer") {
        "organizer"
    } else {
        "maintainer"
    };
    let issuer = origin(&request);
    Ok(Json(json!({
        "resource": format!("{issuer}{resource}"),
        "authorization_servers": [issuer],
        "bearer_methods_supported": ["header"],
        "resource_name": format!("Zagrajmy MCP ({scope})"),
    }))
    .into_response())
}

/// Django's `authorization_server_metadata` (RFC 8414), advertising CIMD.
pub(crate) async fn authorization_server(request: Request) -> laravel::Result<Response> {
    let issuer = origin(&request);
    Ok(Json(json!({
        "issuer": issuer,
        "authorization_endpoint": format!("{issuer}/mcp/oauth/authorize/"),
        "token_endpoint": format!("{issuer}/mcp/oauth/token/"),
        "response_types_supported": ["code"],
        "grant_types_supported": ["authorization_code"],
        "code_challenge_methods_supported": ["S256"],
        "token_endpoint_auth_methods_supported": ["none"],
        "client_id_metadata_document_supported": true,
        "authorization_response_iss_parameter_supported": true,
    }))
    .into_response())
}

/// Django's `links/client_metadata.py`: the document behind a URL a stranger chose. The host
/// is resolved once, every address must be public, and the connection goes to the checked
/// address (TLS still verifies the real name); no redirects, a 5-second deadline, 5 KB.
async fn fetch_document(client_id: &str) -> Result<Value, ClientRejection> {
    let parts = split(client_id);
    let port = parts.port.as_deref().and_then(|port| port.parse().ok()).unwrap_or(443);
    let found: Vec<SocketAddr> =
        tokio::time::timeout(DEADLINE, tokio::net::lookup_host((parts.hostname.as_str(), port)))
            .await
            .map_err(|_elapsed| ClientRejection::Unreachable)?
            .map_err(|_unresolved| ClientRejection::Unreachable)?
            .collect();
    if found.is_empty() || !found.iter().all(|address| is_global(address.ip())) {
        tracing::warn!(host = parts.hostname, "CIMD fetch refused for a non-public host");
        return Err(ClientRejection::NotPublic);
    }
    let (host, pinned) = (parts.hostname.clone(), found.clone());
    let response = client::get(client_id)
        .header("Accept", "application/json")
        .timeout(DEADLINE)
        .configure_transport(move |transport| {
            transport
                .redirect(reqwest::redirect::Policy::none())
                .resolve_to_addrs(&host, &pinned)
        })
        .stream()
        .await
        .map_err(|error| {
            tracing::info!(%error, "CIMD fetch failed");
            ClientRejection::Unreachable
        })?;
    if response.status() != StatusCode::OK {
        tracing::info!(status = %response.status(), "CIMD fetch got a non-200 answer");
        return Err(ClientRejection::Unreachable);
    }
    let mut chunks = response.chunks();
    let mut body = Vec::new();
    while let Some(chunk) = chunks.next().await {
        body.extend_from_slice(&chunk.map_err(|_broken| ClientRejection::Unreachable)?);
        if body.len() > MAX_DOCUMENT_BYTES {
            return Err(ClientRejection::Unreachable);
        }
    }
    serde_json::from_slice::<Value>(&body)
        .ok()
        .filter(Value::is_object)
        .ok_or(ClientRejection::InvalidDocument)
}

/// Python's `ipaddress.is_global`, for the ranges a document host could hide behind.
const fn is_global(address: IpAddr) -> bool {
    match address {
        IpAddr::V4(v4) => {
            let [a, b, ..] = v4.octets();
            !(v4.is_private()
                || v4.is_loopback()
                || v4.is_link_local()
                || v4.is_broadcast()
                || v4.is_documentation()
                || v4.is_unspecified()
                || a == 0
                || (a == 100 && b >= 64 && b < 128)
                || (a == 192 && b == 0)
                || (a == 198 && (b == 18 || b == 19))
                || a >= 240)
        }
        IpAddr::V6(v6) => {
            let first = v6.segments()[0];
            !(v6.is_loopback()
                || v6.is_unspecified()
                || (first & 0xfe00) == 0xfc00
                || (first & 0xffc0) == 0xfe80
                || first == 0x2001 && v6.segments()[1] < 0x0200
                || first == 0x2001 && v6.segments()[1] == 0x0db8
                || v6.to_ipv4_mapped().is_some())
        }
    }
}

/// The consent page's props: an error, or the vetted client and what it asks for.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct McpConsent {
    client_error: Option<String>,
    client_name: String,
    client_host: String,
    scope: Option<McpScope>,
    may_grant: bool,
    wants_event: bool,
    events: Vec<Named>,
    can_approve: bool,
    pending: String,
    token_max_age_days: i64,
    event_error: Option<String>,
}

#[derive(Clone, Copy, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
enum McpScope {
    Maintainer,
    Organizer,
}

async fn page(context: &Context, consent: McpConsent, status: StatusCode) -> laravel::Result<Response> {
    set_title(context, &context.locale.t("Connect an MCP client"), true);
    let shell = shell(context).await?;
    let mut response = inertia::render("McpAuthorize", props! { shell, consent }).into_response();
    *response.status_mut() = status;
    Ok(response)
}

/// Django's `_client_error`: with no vetted redirect there is nowhere safe to send the
/// error, so the user reads it here.
async fn client_error(context: &Context, rejection: ClientRejection) -> laravel::Result<Response> {
    tracing::info!(?rejection, "MCP OAuth client rejected");
    error_page(context, rejection.message()).await
}

/// The page that says a request cannot go on, with nothing to approve.
async fn error_page(context: &Context, message: &str) -> laravel::Result<Response> {
    let consent = McpConsent {
        client_error: Some(context.locale.t(message)),
        client_name: String::new(),
        client_host: String::new(),
        scope: None,
        may_grant: false,
        wants_event: false,
        events: Vec::new(),
        can_approve: false,
        pending: String::new(),
        token_max_age_days: TOKEN_MAX_AGE_DAYS,
        event_error: None,
    };
    page(context, consent, StatusCode::BAD_REQUEST).await
}

/// Django's `_redirect`: back to the vetted client, with the issuer and the state.
fn redirect_to_client(request: &Request, redirect_uri: &str, state: Option<&str>, params: &[(&str, &str)]) -> Response {
    let issuer = origin(request);
    let mut pairs: Vec<(&str, &str)> = params.to_vec();
    pairs.push(("iss", issuer.as_str()));
    if let Some(state) = state {
        pairs.push(("state", state));
    }
    let encoded = pairs
        .iter()
        .map(|(key, value)| format!("{key}={}", form_encode(value)))
        .collect::<Vec<_>>()
        .join("&");
    let (base, fragment) = redirect_uri
        .split_once('#')
        .map_or((redirect_uri, None), |(base, fragment)| (base, Some(fragment)));
    let joined = if base.contains('?') {
        format!("{base}&{encoded}")
    } else {
        format!("{base}?{encoded}")
    };
    let location = fragment.map_or_else(|| joined.clone(), |fragment| format!("{joined}#{fragment}"));
    let mut response = StatusCode::FOUND.into_response();
    if let Ok(value) = location.parse() {
        response.headers_mut().insert(laravel::http::header::LOCATION, value);
    }
    response
}

/// Python's `urlencode` of one value (`quote_plus`).
fn form_encode(value: &str) -> String {
    value
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'_' | b'.' | b'-' | b'~' => char::from(byte).to_string(),
            b' ' => "+".to_owned(),
            _ => format!("%{byte:02X}"),
        })
        .collect()
}

#[laravel::query]
pub(crate) struct AuthorizeQuery {
    client_id: Option<String>,
    redirect_uri: Option<String>,
    response_type: Option<String>,
    code_challenge: Option<String>,
    code_challenge_method: Option<String>,
    state: Option<String>,
    resource: Option<String>,
}

fn scope_for_resource(request: &Request, resource: &str) -> Option<Scope> {
    let issuer = origin(request);
    let resource = resource.trim_end_matches('/');
    if resource == format!("{issuer}/mcp") {
        Some(Scope::Maintainer)
    } else if resource == format!("{issuer}/mcp/organizer") {
        Some(Scope::Organizer)
    } else {
        None
    }
}

#[derive(db::FromRow)]
struct EventChoice {
    id: i64,
    name: String,
    start_time: Stamp,
    end_time: Stamp,
}

/// Django's `consent`: whether this user may grant the tier, and for an organizer the
/// sphere's events, upcoming soonest first, then past ones newest first.
async fn consent(context: &Context, tier: Scope) -> laravel::Result<(bool, Vec<Named>)> {
    let Some(viewer) = context.viewer.as_ref() else {
        return Ok((false, Vec::new()));
    };
    let may_grant = match tier {
        Scope::Maintainer => viewer.is_superuser,
        Scope::Organizer => viewer.is_superuser || viewer.sphere_role.as_deref() == Some("manager"),
    };
    if !may_grant || tier == Scope::Maintainer {
        return Ok((may_grant, Vec::new()));
    }
    let sphere_id = context.sphere.id;
    let mut events: Vec<EventChoice> = db::query!(
        "SELECT id, name, start_time, end_time FROM event WHERE sphere_id = {sphere_id} AND deleted_at IS NULL"
    )
    .select_as()
    .await?;
    let now = context.now_stored();
    events.sort_by(|a, b| {
        let ended = |event: &EventChoice| event.end_time < now;
        ended(a).cmp(&ended(b)).then_with(|| {
            if ended(a) {
                b.start_time.cmp(&a.start_time)
            } else {
                a.start_time.cmp(&b.start_time)
            }
        })
    });
    Ok((
        true,
        events
            .into_iter()
            .map(|event| Named {
                id: event.id,
                name: event.name,
            })
            .collect(),
    ))
}

const fn tier_name(tier: Scope) -> McpScope {
    match tier {
        Scope::Maintainer => McpScope::Maintainer,
        Scope::Organizer => McpScope::Organizer,
    }
}

async fn render_consent(
    context: &Context,
    pending: &Pending,
    id: &str,
    event_error: Option<String>,
) -> laravel::Result<Response> {
    let tier = pending.tier();
    let (may_grant, events) = consent(context, tier).await?;
    let wants_event = may_grant && tier == Scope::Organizer;
    let consent = McpConsent {
        client_error: None,
        client_name: pending.client.client_name.clone(),
        client_host: pending.client.client_host.clone(),
        scope: Some(tier_name(tier)),
        may_grant,
        wants_event,
        can_approve: may_grant && (!wants_event || !events.is_empty()),
        events,
        pending: id.to_owned(),
        token_max_age_days: TOKEN_MAX_AGE_DAYS,
        event_error,
    };
    page(
        context,
        consent,
        if may_grant {
            StatusCode::OK
        } else {
            StatusCode::FORBIDDEN
        },
    )
    .await
}

fn login(context: &Context) -> Response {
    let next = context
        .query
        .as_ref()
        .map_or_else(|| context.path.clone(), |query| format!("{}?{query}", context.path));
    Redirect::to(format!("/crowd/auth0/do/login?next={}", form_encode(&next))).into_response()
}

/// Django's `McpAuthorizeView.get`: vet the request, then ask.
pub(crate) async fn authorize(Query(query): Query<AuthorizeQuery>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if context.viewer.is_none() {
        return Ok(login(&context));
    }
    let client_id = query.client_id.unwrap_or_default();
    let redirect_uri = query.redirect_uri.unwrap_or_default();
    let vetted = match check_client_id(&client_id).and_then(|()| check_redirect_uri(&redirect_uri)) {
        Ok(()) => match fetch_document(&client_id).await {
            Ok(document) => vet_document(&document, &client_id, &redirect_uri),
            Err(rejection) => Err(rejection),
        },
        Err(rejection) => Err(rejection),
    };
    let client: VettedClient = match vetted {
        Ok(client) => client,
        Err(rejection) => return client_error(&context, rejection).await,
    };
    let state = query.state;
    let reject = |error: &str, description: &str| {
        redirect_to_client(
            &request,
            &client.redirect_uri,
            state.as_deref(),
            &[("error", error), ("error_description", description)],
        )
    };
    if query.response_type.as_deref() != Some("code") {
        return Ok(reject("unsupported_response_type", "Only code is supported."));
    }
    let challenge = query.code_challenge.unwrap_or_default();
    if query.code_challenge_method.as_deref() != Some("S256") || challenge.is_empty() {
        return Ok(reject("invalid_request", "PKCE with S256 is required."));
    }
    let Some(tier) = scope_for_resource(&request, query.resource.as_deref().unwrap_or_default()) else {
        return Ok(reject("invalid_target", "The resource must be /mcp/ here."));
    };
    let pending = Pending {
        client: client.clone(),
        scope: tier.as_str().to_owned(),
        code_challenge: challenge,
        state: state.clone(),
    };
    // Django's `secrets.token_urlsafe(16)`: the page the decision must come from.
    let id = laravel::str::random(22);
    let slot = json!({ "id": id, "pending": pending });
    request.session()?.put(PENDING_SESSION_KEY, slot.to_string());
    render_consent(&context, &pending, &id, None).await
}

/// Django's `approve`: a single-use code that stands for the grant for 60 seconds.
async fn issue(pending: &Pending, user_id: i64, target: Option<(i64, i64)>) -> laravel::Result<String> {
    let code = laravel::str::random(43);
    let now = laravel::now().timestamp().as_second();
    let issued = Issued {
        client_id: pending.client.client_id.clone(),
        redirect_uri: pending.client.redirect_uri.clone(),
        code_challenge: pending.code_challenge.clone(),
        user_id,
        target,
    };
    put_code(&code, &issued, now).await?;
    Ok(code)
}

#[laravel::input]
pub(crate) struct DecisionInput {
    pending: Option<String>,
    decision: Option<String>,
    event: Option<String>,
}

/// Django's `McpAuthorizeView.post`: carry out the user's decision on the request they saw.
pub(crate) async fn decide(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let Some(viewer) = context.viewer.as_ref() else {
        return Ok(login(&context));
    };
    let input: DecisionInput = request.parse()?;
    let session = request.session()?;
    let slot: Option<String> = session.get(PENDING_SESSION_KEY);
    session.forget(PENDING_SESSION_KEY);
    let slot: Option<Value> = slot.and_then(|slot| serde_json::from_str(&slot).ok());
    let id = input.pending.unwrap_or_default();
    let pending = slot
        .as_ref()
        .filter(|slot| slot.get("id").and_then(Value::as_str) == Some(id.as_str()))
        .and_then(|slot| serde_json::from_value::<Pending>(slot.get("pending")?.clone()).ok());
    let Some(pending) = pending else {
        return error_page(&context, EXPIRED).await;
    };

    let back = |params: &[(&str, &str)]| {
        redirect_to_client(&request, &pending.client.redirect_uri, pending.state.as_deref(), params)
    };
    if input.decision.as_deref() != Some("approve") {
        tracing::info!(
            user_id = viewer.id,
            client = pending.client.client_id,
            "MCP OAuth consent denied"
        );
        return Ok(back(&[
            ("error", "access_denied"),
            ("error_description", "The user denied access."),
        ]));
    }
    let tier = pending.tier();
    let (may_grant, events) = consent(&context, tier).await?;
    if !may_grant {
        return Ok(back(&[
            ("error", "access_denied"),
            ("error_description", "The user may not grant this access."),
        ]));
    }
    let target = if tier == Scope::Organizer {
        let chosen = input
            .event
            .as_deref()
            .and_then(|event| event.trim().parse::<i64>().ok())
            .filter(|chosen| events.iter().any(|event| event.id == *chosen));
        let Some(event_id) = chosen else {
            // Django's form error: the request stays pending for another try.
            session.put(
                PENDING_SESSION_KEY,
                slot.map_or_else(String::new, |slot| slot.to_string()),
            );
            let message = context
                .locale
                .t("Select a valid choice. That choice is not one of the available choices.");
            return render_consent(&context, &pending, &id, Some(message)).await;
        };
        Some((context.sphere.id, event_id))
    } else {
        None
    };
    let code = issue(&pending, viewer.id, target).await?;
    tracing::info!(
        user_id = viewer.id,
        client = pending.client.client_id,
        scope = tier.as_str(),
        event_id = target.map(|(_, event_id)| event_id),
        "MCP OAuth consent granted"
    );
    Ok(back(&[("code", code.as_str())]))
}

#[laravel::input]
pub(crate) struct TokenInput {
    grant_type: Option<String>,
    code: Option<String>,
    client_id: Option<String>,
    redirect_uri: Option<String>,
    code_verifier: Option<String>,
}

fn token_error(error: &str, description: &str) -> Response {
    json_answer(
        StatusCode::BAD_REQUEST,
        &json!({ "error": error, "error_description": description }),
    )
}

/// Django's `McpTokenView`: a code for the same signed token the token pages mint.
pub(crate) async fn token(request: Request) -> laravel::Result<Response> {
    let input: TokenInput = request.parse()?;
    if input.grant_type.as_deref() != Some("authorization_code") {
        return Ok(token_error(
            "unsupported_grant_type",
            "Only authorization_code is supported.",
        ));
    }
    let now = laravel::now().timestamp().as_second();
    let issued = take_code(input.code.as_deref().unwrap_or_default(), now)
        .await?
        .filter(|issued| {
            Some(issued.client_id.as_str()) == input.client_id.as_deref()
                && Some(issued.redirect_uri.as_str()) == input.redirect_uri.as_deref()
                && pkce_matches(
                    input.code_verifier.as_deref().unwrap_or_default(),
                    &issued.code_challenge,
                )
        });
    let Some(issued) = issued else {
        tracing::info!(client = input.client_id, "MCP OAuth token refused");
        return Ok(token_error("invalid_grant", INVALID_GRANT));
    };
    tracing::info!(user_id = issued.user_id, "MCP OAuth token issued");
    let access_token = match issued.target {
        Some((sphere_id, event_id)) => tokens::mint_organizer(issued.user_id, sphere_id, event_id),
        None => tokens::mint_maintainer(issued.user_id),
    };
    Ok(json_answer(
        StatusCode::OK,
        &json!({
            "access_token": access_token,
            "token_type": "Bearer",
            "expires_in": TOKEN_MAX_AGE_DAYS * 24 * 60 * 60,
        }),
    ))
}
