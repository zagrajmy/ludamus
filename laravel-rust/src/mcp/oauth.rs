//! Django's `McpAuthorizationService` (`mills/mcp.py`): OAuth for MCP clients that name
//! themselves with a Client ID Metadata Document (CIMD). The rules: who the client is (its
//! `client_id` is an HTTPS URL whose JSON lists its redirect URIs), where it may return,
//! PKCE S256, and codes that live 60 seconds and redeem once.

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use laravel::db;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::mcp::tools::Scope;

pub(crate) const AUTHORIZATION_CODE_TTL_SECONDS: i64 = 60;
const CLIENT_NAME_MAX_LENGTH: usize = 100;
const LOOPBACK_HOSTS: [&str; 3] = ["localhost", "127.0.0.1", "::1"];
const FORBIDDEN_REDIRECT_SCHEMES: [&str; 4] = ["javascript", "data", "file", "vbscript"];

/// Django's `ClientRejection`: why a client cannot connect, read on the error page.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ClientRejection {
    BadClientId,
    Unreachable,
    NotPublic,
    InvalidDocument,
    ClientIdMismatch,
    ConfidentialClient,
    NoRedirectUris,
    BadRedirectUri,
    RedirectNotListed,
}

impl ClientRejection {
    /// Django's `_CLIENT_REJECTIONS`.
    pub(crate) const fn message(self) -> &'static str {
        match self {
            Self::BadClientId => "The client did not identify itself with a metadata document URL.",
            Self::Unreachable => "The client's metadata document could not be fetched.",
            Self::NotPublic => "The client's metadata document is not on a public address.",
            Self::InvalidDocument => "The client's metadata document is not valid.",
            Self::ClientIdMismatch => "The client's metadata document describes a different client.",
            Self::ConfidentialClient => "Only public clients can connect, and this one expects a secret.",
            Self::NoRedirectUris => "The client's metadata document lists no redirect addresses.",
            Self::BadRedirectUri => "The client asked to return to an address that can't be used.",
            Self::RedirectNotListed => "The client asked to return to an address its metadata doesn't list.",
        }
    }
}

/// A URL in the parts Python's `urlsplit` gives.
#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct Split {
    pub(crate) scheme: String,
    pub(crate) userinfo: Option<String>,
    pub(crate) hostname: String,
    pub(crate) port: Option<String>,
    pub(crate) path: String,
    pub(crate) query: String,
    pub(crate) fragment: Option<String>,
}

/// Python's `urlsplit`, for the URLs a client sends: scheme, `//authority`, path, query,
/// fragment. The hostname comes back lower-case, as Python's does.
pub(crate) fn split(url: &str) -> Split {
    let mut parts = Split::default();
    let (rest, fragment) = url
        .split_once('#')
        .map_or((url, None), |(rest, fragment)| (rest, Some(fragment)));
    parts.fragment = fragment.map(str::to_owned);
    let (rest, query) = rest.split_once('?').unwrap_or((rest, ""));
    query.clone_into(&mut parts.query);
    let rest = match rest.split_once(':') {
        Some((scheme, after))
            if !scheme.is_empty()
                && scheme.chars().all(|c| c.is_ascii_alphanumeric() || "+-.".contains(c))
                && scheme.starts_with(|c: char| c.is_ascii_alphabetic()) =>
        {
            parts.scheme = scheme.to_ascii_lowercase();
            after
        }
        _ => rest,
    };
    let Some(after) = rest.strip_prefix("//") else {
        rest.clone_into(&mut parts.path);
        return parts;
    };
    let (authority, path) = after.find('/').map_or((after, ""), |at| after.split_at(at));
    path.clone_into(&mut parts.path);
    let (userinfo, host_port) = authority
        .rsplit_once('@')
        .map_or((None, authority), |(userinfo, host_port)| (Some(userinfo), host_port));
    parts.userinfo = userinfo.map(str::to_owned);
    let (host, port) = host_port.strip_prefix('[').map_or_else(
        || {
            host_port
                .rsplit_once(':')
                .map_or((host_port, None), |(host, port)| (host, Some(port)))
        },
        |bracketed| {
            let (host, after_host) = bracketed.split_once(']').unwrap_or((bracketed, ""));
            (host, after_host.strip_prefix(':'))
        },
    );
    parts.hostname = host.to_ascii_lowercase();
    parts.port = port.map(str::to_owned);
    parts
}

/// Django's `_check_client_id`.
pub(crate) fn check_client_id(client_id: &str) -> Result<(), ClientRejection> {
    let parts = split(client_id);
    let bad = parts.scheme != "https"
        || parts.hostname.is_empty()
        || parts.userinfo.is_some()
        || parts.fragment.as_deref().is_some_and(|fragment| !fragment.is_empty())
        || parts.path.is_empty()
        || parts.path == "/"
        || parts.path.split('/').any(|segment| segment == "." || segment == "..");
    if bad { Err(ClientRejection::BadClientId) } else { Ok(()) }
}

/// Django's `_is_web_host`: a hostname a CSP host-source can hold, and a numeric port.
fn is_web_host(parts: &Split) -> bool {
    let port_ok = parts
        .port
        .as_deref()
        .is_none_or(|port| port.is_empty() || port.parse::<u16>().is_ok());
    port_ok
        && !parts.hostname.is_empty()
        && parts
            .hostname
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '.' || c == '-')
}

/// Django's `_check_redirect_uri`: no script or file schemes, no fragment, and plain http
/// only back to the user's own machine.
pub(crate) fn check_redirect_uri(redirect_uri: &str) -> Result<(), ClientRejection> {
    let parts = split(redirect_uri);
    if parts.scheme.is_empty()
        || FORBIDDEN_REDIRECT_SCHEMES.contains(&parts.scheme.as_str())
        || parts.fragment.as_deref().is_some_and(|fragment| !fragment.is_empty())
    {
        return Err(ClientRejection::BadRedirectUri);
    }
    if parts.scheme != "http" && parts.scheme != "https" {
        return Ok(());
    }
    if !is_web_host(&parts) || (parts.scheme == "http" && !LOOPBACK_HOSTS.contains(&parts.hostname.as_str())) {
        return Err(ClientRejection::BadRedirectUri);
    }
    Ok(())
}

/// Django's `_redirect_matches`: exact, or a loopback address on another port (RFC 8252).
fn redirect_matches(registered: &str, requested: &str) -> bool {
    if registered == requested {
        return true;
    }
    let (registered, requested) = (split(registered), split(requested));
    registered.scheme == "http"
        && requested.scheme == "http"
        && LOOPBACK_HOSTS.contains(&registered.hostname.as_str())
        && registered.hostname == requested.hostname
        && registered.path == requested.path
        && registered.query == requested.query
}

/// Django's `McpClientDTO`.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub(crate) struct VettedClient {
    pub(crate) client_id: String,
    pub(crate) client_name: String,
    pub(crate) client_host: String,
    pub(crate) redirect_uri: String,
}

/// Django's `_check_document` and `_client_name`: the document must describe this client,
/// as a public one, and list the redirect URI it asked for.
pub(crate) fn vet_document(
    document: &Value,
    client_id: &str,
    redirect_uri: &str,
) -> Result<VettedClient, ClientRejection> {
    if document.get("client_id").and_then(Value::as_str) != Some(client_id) {
        return Err(ClientRejection::ClientIdMismatch);
    }
    let methods: Vec<&str> = match document.get("token_endpoint_auth_methods_supported") {
        Some(Value::Array(methods)) => methods.iter().filter_map(Value::as_str).collect(),
        Some(_) => Vec::new(),
        None => vec![
            document
                .get("token_endpoint_auth_method")
                .and_then(Value::as_str)
                .unwrap_or("none"),
        ],
    };
    if !methods.contains(&"none") {
        return Err(ClientRejection::ConfidentialClient);
    }
    let registered: Vec<&str> = document
        .get("redirect_uris")
        .and_then(Value::as_array)
        .map_or_else(Vec::new, |uris| uris.iter().filter_map(Value::as_str).collect());
    if registered.is_empty() {
        return Err(ClientRejection::NoRedirectUris);
    }
    if !registered.iter().any(|uri| redirect_matches(uri, redirect_uri)) {
        return Err(ClientRejection::RedirectNotListed);
    }
    let host = split(client_id).hostname;
    let name = document
        .get("client_name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .map_or_else(
            || host.clone(),
            |name| name.chars().take(CLIENT_NAME_MAX_LENGTH).collect(),
        );
    Ok(VettedClient {
        client_id: client_id.to_owned(),
        client_name: name,
        client_host: host,
        redirect_uri: redirect_uri.to_owned(),
    })
}

/// Django's `McpPendingAuthorizationDTO`: a vetted request waiting for the user's decision.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub(crate) struct Pending {
    pub(crate) client: VettedClient,
    pub(crate) scope: String,
    pub(crate) code_challenge: String,
    pub(crate) state: Option<String>,
}

impl Pending {
    pub(crate) fn tier(&self) -> Scope {
        if self.scope == "organizer" {
            Scope::Organizer
        } else {
            Scope::Maintainer
        }
    }
}

/// Django's `McpIssuedCode`: what a code stands for until it is redeemed.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub(crate) struct Issued {
    pub(crate) client_id: String,
    pub(crate) redirect_uri: String,
    pub(crate) code_challenge: String,
    pub(crate) user_id: i64,
    // The organizer grant's sphere and event; none for a maintainer grant.
    pub(crate) target: Option<(i64, i64)>,
}

/// Django's `createcachetable` DDL for the `DatabaseCache` it runs in production. Django's
/// own entries are pickled under `:1:` keys; this server's are JSON under its own prefix.
const CACHE_TABLE: &str = r#"CREATE TABLE IF NOT EXISTS "cache_table" (
    "cache_key" varchar(255) NOT NULL PRIMARY KEY, "value" text NOT NULL, "expires" timestamp with time zone NOT NULL);
CREATE INDEX IF NOT EXISTS "cache_table_expires" ON "cache_table" ("expires");"#;

/// Django's `_code_key`: the table never holds a redeemable code, only its digest.
fn code_key(code: &str) -> String {
    let digest: String = Sha256::digest(code.as_bytes())
        .iter()
        .flat_map(|byte| [byte >> 4, byte & 0x0f])
        .filter_map(|nibble| char::from_digit(u32::from(nibble), 16))
        .collect();
    format!("laravel-rust:mcp-oauth-code:{digest}")
}

fn stored(seconds: i64) -> laravel::Result<crate::stamp::Stamp> {
    let timestamp = laravel::time::Timestamp::from_second(seconds).map_err(|_unrepresentable| laravel::abort(500))?;
    Ok(crate::http::context::stored(timestamp))
}

/// Django's `CacheAuthorizationCodeStore.put`: in the database, so every server instance
/// can redeem it, for `AUTHORIZATION_CODE_TTL_SECONDS`.
pub(crate) async fn put_code(code: &str, issued: &Issued, now: i64) -> laravel::Result<()> {
    db::default_connection()?.query(CACHE_TABLE).unprepared().await?;
    let key = code_key(code);
    let value = serde_json::to_string(issued).map_err(|_unserializable| laravel::abort(500))?;
    let expires = stored(now.saturating_add(AUTHORIZATION_CODE_TTL_SECONDS))?;
    let lapsed = stored(now)?;
    db::query!("DELETE FROM cache_table WHERE cache_key LIKE 'laravel-rust:mcp-oauth-code:%' AND expires <= {lapsed}")
        .delete()
        .await?;
    db::query!("INSERT INTO cache_table (cache_key, value, expires) VALUES ({key}, {value}, {expires})")
        .insert()
        .await?;
    Ok(())
}

/// Django's `AuthorizationCodeStore.take`: a code redeems once, and only before it lapses.
/// The delete is the claim, so of two concurrent redemptions only one gets the row.
pub(crate) async fn take_code(code: &str, now: i64) -> laravel::Result<Option<Issued>> {
    db::default_connection()?.query(CACHE_TABLE).unprepared().await?;
    let key = code_key(code);
    let now = stored(now)?;
    let value = db::query!("DELETE FROM cache_table WHERE cache_key = {key} AND expires > {now} RETURNING value")
        .scalar::<String>()
        .await?;
    Ok(value.and_then(|value| serde_json::from_str(&value).ok()))
}

/// Django's `_pkce_matches`: an RFC 7636 verifier whose S256 digest is the challenge.
pub(crate) fn pkce_matches(verifier: &str, challenge: &str) -> bool {
    let well_formed = (43..=128).contains(&verifier.len())
        && verifier
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-._~".contains(c));
    well_formed && URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes())) == challenge
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_client_id_must_be_a_document_url() {
        assert_eq!(check_client_id("client-123"), Err(ClientRejection::BadClientId));
        assert_eq!(
            check_client_id("https://example.com/"),
            Err(ClientRejection::BadClientId)
        );
        assert_eq!(
            check_client_id("https://a@example.com/c.json"),
            Err(ClientRejection::BadClientId)
        );
        assert_eq!(
            check_client_id("https://example.com/../c.json"),
            Err(ClientRejection::BadClientId)
        );
        assert_eq!(check_client_id("https://example.com/client.json"), Ok(()));
    }

    #[test]
    fn plain_http_returns_only_to_this_machine() {
        assert_eq!(check_redirect_uri("http://127.0.0.1:3000/cb"), Ok(()));
        assert_eq!(check_redirect_uri("https://evil.example/callback"), Ok(()));
        assert_eq!(check_redirect_uri("cursor://anysphere/cb"), Ok(()));
        assert_eq!(
            check_redirect_uri("http://evil.example/cb"),
            Err(ClientRejection::BadRedirectUri)
        );
        assert_eq!(
            check_redirect_uri("javascript:alert(1)"),
            Err(ClientRejection::BadRedirectUri)
        );
        assert_eq!(
            check_redirect_uri("https://a.example/cb#x"),
            Err(ClientRejection::BadRedirectUri)
        );
    }

    #[test]
    fn a_loopback_redirect_may_change_its_port() {
        let document = serde_json::json!({
            "client_id": "https://c.example/meta.json",
            "redirect_uris": ["http://127.0.0.1:1/cb"],
        });
        let client = vet_document(&document, "https://c.example/meta.json", "http://127.0.0.1:5555/cb");
        assert_eq!(client.map(|client| client.client_name).as_deref(), Ok("c.example"));
        assert_eq!(
            vet_document(&document, "https://c.example/meta.json", "http://127.0.0.1:5555/other").err(),
            Some(ClientRejection::RedirectNotListed)
        );
    }

    #[test]
    fn pkce_needs_the_verifier_behind_the_challenge() {
        let verifier = "a".repeat(43);
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        assert!(pkce_matches(&verifier, &challenge));
        assert!(!pkce_matches("short", &challenge));
        assert!(!pkce_matches(&"b".repeat(43), &challenge));
    }
}
