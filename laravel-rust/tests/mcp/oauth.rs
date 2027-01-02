//! OAuth consent, code redemption and access to the granted MCP endpoint.

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use laravel::db;
use laravel::testing::prelude::*;
use laravel::time::ToSpan;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use super::{APP_SESSION, HOST, MAINTAINER, MANAGER, call, mcp_app, seed, sign_in};

const CLIENT: &str = "https://client.example/oauth/client.json";
const REDIRECT: &str = "http://127.0.0.1:3000/callback";
const VERIFIER: &str = "a-verifier-of-at-least-forty-three-characters-0123";
const HOST_ORIGIN: &str = "http://panel.test";
const DOCUMENT_URL: &str = "https://93.184.215.14/oauth/client.json";

/// A code as `put_code` stores it, in Django's cache table: under its digest, as JSON.
async fn store_code(code: &str, expires: &str) -> laravel::Result<()> {
    let digest: String = Sha256::digest(code.as_bytes())
        .iter()
        .flat_map(|byte| [byte >> 4, byte & 0x0f])
        .filter_map(|nibble| char::from_digit(u32::from(nibble), 16))
        .collect();
    let key = format!("laravel-rust:mcp-oauth-code:{digest}");
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(VERIFIER.as_bytes()));
    let value = json!({
        "client_id": CLIENT, "redirect_uri": REDIRECT, "code_challenge": challenge,
        "user_id": MANAGER, "target": [1, 1],
    })
    .to_string();
    db::query!(
        r#"CREATE TABLE IF NOT EXISTS "cache_table" ("cache_key" varchar(255) NOT NULL PRIMARY KEY,
               "value" text NOT NULL, "expires" timestamp with time zone NOT NULL)"#
    )
    .unprepared()
    .await?;
    // NOTE: a literal, which either database reads as a time; a text parameter is no time to Postgres.
    let sql = format!("INSERT INTO cache_table (cache_key, value, expires) VALUES ($1, $2, '{expires}')");
    db::default_connection()?
        .query(db::sqlx::AssertSqlSafe(sql))
        .bind(key)
        .bind(value)
        .insert()
        .await?;
    Ok(())
}

fn redeem(code: &str) -> [(&'static str, String); 5] {
    [
        ("grant_type", "authorization_code".to_owned()),
        ("code", code.to_owned()),
        ("client_id", CLIENT.to_owned()),
        ("redirect_uri", REDIRECT.to_owned()),
        ("code_verifier", VERIFIER.to_owned()),
    ]
}

#[laravel::test(app = mcp_app)]
async fn an_authorization_code_redeems_once_and_only_before_it_lapses(app: Application) -> laravel::Result<()> {
    seed().await?;
    store_code("fresh-code", "2999-01-01 00:00:00.000000").await?;
    store_code("lapsed-code", "2000-01-01 00:00:00.000000").await?;

    app.post("/mcp/oauth/token/")
        .form(redeem("fresh-code"))
        .await
        .assert_ok()
        .assert_json_path("token_type", "Bearer");
    app.post("/mcp/oauth/token/")
        .form(redeem("fresh-code"))
        .await
        .assert_status(400)
        .assert_json_path("error", "invalid_grant");
    app.post("/mcp/oauth/token/")
        .form(redeem("lapsed-code"))
        .await
        .assert_status(400)
        .assert_json_path("error", "invalid_grant");
    Ok(())
}

fn client_document() -> Value {
    json!({
        "client_id": DOCUMENT_URL,
        "client_name": "Test client",
        "redirect_uris": [REDIRECT],
        "token_endpoint_auth_method": "none",
    })
}

fn authorize_url(resource: &str) -> String {
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(VERIFIER.as_bytes()));
    let query = [
        ("response_type", "code"),
        ("client_id", DOCUMENT_URL),
        ("redirect_uri", REDIRECT),
        ("code_challenge", challenge.as_str()),
        ("code_challenge_method", "S256"),
        ("state", "client-state"),
        ("resource", resource),
    ]
    .iter()
    .map(|(key, value)| format!("{key}={}", percent(value)))
    .collect::<Vec<_>>()
    .join("&");
    format!("/mcp/oauth/authorize/?{query}")
}

fn percent(value: &str) -> String {
    value
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'_' | b'.' | b'-' | b'~' => char::from(byte).to_string(),
            _ => format!("%{byte:02X}"),
        })
        .collect()
}

/// The query parameters of the address the server sent the browser back to.
fn returned(location: &str) -> Vec<(String, String)> {
    let query = location
        .strip_prefix(REDIRECT)
        .and_then(|rest| rest.strip_prefix('?'))
        .unwrap_or_else(|| panic!("not back at the client: {location}"));
    query
        .split('&')
        .filter_map(|pair| pair.split_once('='))
        .map(|(key, value)| (key.to_owned(), unquote(value)))
        .collect()
}

/// Python's `unquote_plus`, for the ASCII values these redirects carry.
fn unquote(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while let Some(&byte) = bytes.get(at) {
        let escaped = bytes
            .get(at.saturating_add(1)..at.saturating_add(3))
            .and_then(|hex| u8::from_str_radix(std::str::from_utf8(hex).ok()?, 16).ok());
        match (byte, escaped) {
            (b'%', Some(decoded)) => {
                out.push(decoded);
                at = at.saturating_add(3);
            }
            (b'+', _) => {
                out.push(b' ');
                at = at.saturating_add(1);
            }
            _ => {
                out.push(byte);
                at = at.saturating_add(1);
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn param(params: &[(String, String)], name: &str) -> Option<String> {
    params
        .iter()
        .find(|(key, _)| key == name)
        .map(|(_, value)| value.clone())
}

/// A consent page the signed-in browser opened: the request's id, and the session cookie
/// it waits in.
struct Consent {
    pending: String,
    cookie: String,
}

async fn consent_page(app: &Application, session: &str, resource: &str, status: u16) -> Consent {
    let response = app.get(authorize_url(resource)).cookie("sessionid", session).await;
    response.assert_status(status);
    Consent {
        pending: response
            .assert_inertia()
            .prop("consent.pending")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned(),
        cookie: response.cookie(APP_SESSION).unwrap_or_default(),
    }
}

/// Approves the pending request, and returns where the browser was sent.
async fn approve(app: &Application, session: &str, consent: &Consent, event: Option<i64>) -> String {
    let event = event.map_or_else(String::new, |event| event.to_string());
    let response = app
        .post("/mcp/oauth/authorize/")
        .cookie("sessionid", session)
        .cookie(APP_SESSION, &consent.cookie)
        .form([
            ("pending", consent.pending.as_str()),
            ("decision", "approve"),
            ("event", event.as_str()),
        ])
        .await;
    response.assert_status(302);
    response.header("location").unwrap_or_default().to_owned()
}

/// How many authorization codes wait in the cache table.
async fn stored_codes() -> laravel::Result<Option<i64>> {
    db::query!(
        r#"CREATE TABLE IF NOT EXISTS "cache_table" ("cache_key" varchar(255) NOT NULL PRIMARY KEY,
               "value" text NOT NULL, "expires" timestamp with time zone NOT NULL)"#
    )
    .unprepared()
    .await?;
    db::default_connection()?
        .query("SELECT COUNT(*) FROM cache_table WHERE cache_key LIKE 'laravel-rust:mcp-oauth-code:%'")
        .scalar::<i64>()
        .await
}

/// A code the manager's browser was given for an organizer grant on `event`.
async fn granted_code(app: &Application, session: &str, event: Option<i64>) -> String {
    let consent = consent_page(app, session, &format!("{HOST_ORIGIN}/mcp/organizer/"), 200).await;
    param(&returned(&approve(app, session, &consent, event).await), "code").unwrap_or_default()
}

fn exchange(code: &str, verifier: &str, redirect: &str) -> [(&'static str, String); 5] {
    [
        ("grant_type", "authorization_code".to_owned()),
        ("code", code.to_owned()),
        ("client_id", DOCUMENT_URL.to_owned()),
        ("redirect_uri", redirect.to_owned()),
        ("code_verifier", verifier.to_owned()),
    ]
}

#[laravel::test(app = mcp_app)]
async fn the_full_flow_ends_in_a_token_that_calls_tools(app: Application) -> laravel::Result<()> {
    let events = seed().await?;
    let session = sign_in(MANAGER).await?;
    let http = laravel::http::client::fake()
        .with(DOCUMENT_URL, client_document())
        .prevent_stray_requests();

    let resource = app
        .get("/.well-known/oauth-protected-resource/mcp/organizer/")
        .header("Host", HOST)
        .await
        .assert_ok()
        .json();
    assert_eq!(resource["resource"], format!("http://{HOST}/mcp/organizer/"));
    let issuer = resource["authorization_servers"][0]
        .as_str()
        .unwrap_or_default()
        .to_owned();
    let server = app
        .get("/.well-known/oauth-authorization-server")
        .header("Host", HOST)
        .await
        .assert_ok()
        .json();
    assert_eq!(server["issuer"], issuer);
    assert_eq!(server["code_challenge_methods_supported"], json!(["S256"]));
    assert_eq!(server["client_id_metadata_document_supported"], true);

    let pending = consent_page(&app, &session, &format!("{issuer}/mcp/organizer/"), 200).await;
    http.assert_sent(|request| request.url() == DOCUMENT_URL);
    let location = approve(&app, &session, &pending, Some(events.ours)).await;
    let params = returned(&location);
    assert_eq!(param(&params, "state").as_deref(), Some("client-state"));
    assert_eq!(param(&params, "iss"), Some(issuer));
    let code = param(&params, "code").unwrap_or_default();

    app.post("/mcp/oauth/token/")
        .form(exchange(&code, &"x".repeat(43), REDIRECT))
        .await
        .assert_status(400)
        .assert_json_path("error", "invalid_grant");
    let fresh = granted_code(&app, &session, Some(events.ours)).await;
    let granted = app
        .post("/mcp/oauth/token/")
        .form(exchange(&fresh, VERIFIER, REDIRECT))
        .await
        .assert_ok()
        .json();
    let access = granted["access_token"].as_str().unwrap_or_default().to_owned();
    app.post("/mcp/oauth/token/")
        .form(exchange(&fresh, VERIFIER, REDIRECT))
        .await
        .assert_status(400)
        .assert_json_path("error", "invalid_grant");

    let bearer = format!("Bearer {access}");
    app.post("/mcp/organizer/")
        .header("Authorization", &bearer)
        .json(call("get_current_event", &json!({})))
        .await
        .assert_ok()
        .assert_json_path("result.isError", false);
    app.post("/mcp/organizer/")
        .header("Authorization", &bearer)
        .json(call("get_event", &json!({ "slug": "theirs" })))
        .await
        .assert_json_path("result.content.0.text", "Resource not found");
    app.post("/mcp/")
        .header("Authorization", &bearer)
        .json(json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" }))
        .await
        .assert_status(401);
    Ok(())
}

#[laravel::test(app = mcp_app)]
async fn a_code_lapses_after_a_minute(app: Application) -> laravel::Result<()> {
    let events = seed().await?;
    let session = sign_in(MANAGER).await?;
    let _http = laravel::http::client::fake()
        .with(DOCUMENT_URL, client_document())
        .prevent_stray_requests();
    let code = granted_code(&app, &session, Some(events.ours)).await;

    app.travel(61.seconds());
    app.post("/mcp/oauth/token/")
        .form(exchange(&code, VERIFIER, REDIRECT))
        .await
        .assert_status(400)
        .assert_json_path("error", "invalid_grant");
    Ok(())
}

#[laravel::test(app = mcp_app)]
async fn a_code_redeems_only_for_its_own_client_and_redirect(app: Application) -> laravel::Result<()> {
    let events = seed().await?;
    let session = sign_in(MANAGER).await?;
    let _http = laravel::http::client::fake()
        .with(DOCUMENT_URL, client_document())
        .prevent_stray_requests();
    let code = granted_code(&app, &session, Some(events.ours)).await;

    app.post("/mcp/oauth/token/")
        .form(exchange(&code, VERIFIER, "http://127.0.0.1:3000/elsewhere"))
        .await
        .assert_status(400)
        .assert_json_path("error", "invalid_grant");
    app.post("/mcp/oauth/token/")
        .form(exchange(&code, VERIFIER, REDIRECT))
        .await
        .assert_status(400);

    let second = granted_code(&app, &session, Some(events.ours)).await;
    let mut other_client = exchange(&second, VERIFIER, REDIRECT);
    other_client[2] = ("client_id", "https://93.184.215.14/other.json".to_owned());
    app.post("/mcp/oauth/token/")
        .form(other_client)
        .await
        .assert_status(400)
        .assert_json_path("error", "invalid_grant");
    Ok(())
}

#[laravel::test(app = mcp_app)]
async fn only_a_superuser_grants_the_maintainer_endpoint(app: Application) -> laravel::Result<()> {
    seed().await?;
    let manager = sign_in(MANAGER).await?;
    let maintainer = sign_in(MAINTAINER).await?;
    let _http = laravel::http::client::fake()
        .with(DOCUMENT_URL, client_document())
        .prevent_stray_requests();

    let pending = consent_page(&app, &manager, &format!("{HOST_ORIGIN}/mcp/"), 403).await;
    let params = returned(&approve(&app, &manager, &pending, None).await);
    assert_eq!(param(&params, "error").as_deref(), Some("access_denied"));
    assert_eq!(param(&params, "code"), None);
    let stored = stored_codes().await?;
    assert_eq!(stored, Some(0), "a refused grant stores no code");

    let consent = consent_page(&app, &maintainer, &format!("{HOST_ORIGIN}/mcp/"), 200).await;
    let code = param(&returned(&approve(&app, &maintainer, &consent, None).await), "code").unwrap_or_default();
    let access = app
        .post("/mcp/oauth/token/")
        .form(exchange(&code, VERIFIER, REDIRECT))
        .await
        .assert_ok()
        .json()["access_token"]
        .as_str()
        .unwrap_or_default()
        .to_owned();
    app.post("/mcp/")
        .header("Authorization", format!("Bearer {access}"))
        .json(call("list_spheres", &json!({})))
        .await
        .assert_json_path("result.isError", false);
    Ok(())
}

#[laravel::test(app = mcp_app)]
async fn an_organizer_grant_stays_in_the_managers_sphere(app: Application) -> laravel::Result<()> {
    let events = seed().await?;
    let manager = sign_in(MANAGER).await?;
    let _http = laravel::http::client::fake()
        .with(DOCUMENT_URL, client_document())
        .prevent_stray_requests();

    let pending = consent_page(&app, &manager, &format!("{HOST_ORIGIN}/mcp/organizer/"), 200).await;
    app.post("/mcp/oauth/authorize/")
        .cookie("sessionid", &manager)
        .cookie(APP_SESSION, &pending.cookie)
        .form([
            ("pending", pending.pending.as_str()),
            ("decision", "approve"),
            ("event", events.foreign.to_string().as_str()),
        ])
        .await
        .assert_status(200)
        .assert_inertia()
        .has("consent.eventError");
    let stored = stored_codes().await?;
    assert_eq!(stored, Some(0), "another sphere's event gets no code");

    let other_origin = "http://other.test";
    let response = app
        .get(authorize_url(&format!("{other_origin}/mcp/organizer/")))
        .header("Host", "other.test")
        .cookie("sessionid", &manager)
        .await;
    response.assert_status(403);
    Ok(())
}

#[laravel::test(app = mcp_app)]
async fn a_decision_needs_the_request_it_answers(app: Application) -> laravel::Result<()> {
    let events = seed().await?;
    let manager = sign_in(MANAGER).await?;
    let _http = laravel::http::client::fake()
        .with(DOCUMENT_URL, client_document())
        .prevent_stray_requests();
    let consent = consent_page(&app, &manager, &format!("{HOST_ORIGIN}/mcp/organizer/"), 200).await;
    app.post("/mcp/oauth/authorize/")
        .cookie("sessionid", &manager)
        .cookie(APP_SESSION, &consent.cookie)
        .form([
            ("pending", "forged"),
            ("decision", "approve"),
            ("event", events.ours.to_string().as_str()),
        ])
        .await
        .assert_status(400);
    Ok(())
}

#[laravel::test(app = mcp_app)]
async fn a_client_whose_document_disowns_it_gets_no_consent_page(app: Application) -> laravel::Result<()> {
    seed().await?;
    let manager = sign_in(MANAGER).await?;
    let _http = laravel::http::client::fake()
        .with(
            DOCUMENT_URL,
            json!({ "client_id": "https://93.184.215.14/someone-else.json", "redirect_uris": [REDIRECT] }),
        )
        .prevent_stray_requests();
    let response = app
        .get(authorize_url(&format!("{HOST_ORIGIN}/mcp/organizer/")))
        .cookie("sessionid", &manager)
        .await;
    response.assert_status(400);
    assert!(
        response.header("location").is_none(),
        "nothing redirects to an unvetted client"
    );
    Ok(())
}
