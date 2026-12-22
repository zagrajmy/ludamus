//! Django's `WorkOS` `AuthKit` client (`links/workos.py`, the `workos` SDK's user management): the
//! authorization URL, the code exchange, the session id an `AuthKit` sign-in carries and the logout
//! URL, from the same `WORKOS_*` settings Django reads.
//!
//! The person comes from the code exchange itself, a request this server makes to `WorkOS` over
//! TLS with its API key, so the answer needs no signature check of its own.

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use laravel::config::Section;
use laravel::http::client;
use serde::{Deserialize, Serialize};

/// Django's `WORKOS_API_KEY`, `WORKOS_CLIENT_ID` and `WORKOS_BASE_URL` settings; the base URL
/// points at the local simulator in development and at `WorkOS` otherwise.
#[derive(Clone, Section)]
pub(crate) struct WorkOS {
    #[env("WORKOS_API_KEY")]
    pub(crate) api_key: String,
    #[env("WORKOS_CLIENT_ID")]
    pub(crate) client_id: String,
    #[env("WORKOS_BASE_URL", default = "https://api.workos.com")]
    pub(crate) base_url: String,
}

/// Django's `MAX_AVATAR_URL_LENGTH`, the `avatar_url` column width.
pub(crate) const MAX_AVATAR_URL_LENGTH: usize = 500;
/// Django's `WORKOS_USERNAME_PREFIX`.
pub(crate) const USERNAME_PREFIX: &str = "workos|";
/// Django's `AUTH0_USERNAME_PREFIX`: the accounts made before the move to `WorkOS`.
pub(crate) const LEGACY_USERNAME_PREFIX: &str = "auth0|";

/// Why the provider did not hand over a person.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Failure {
    /// `WorkOS` refused the code (a replayed or expired one, a wrong key).
    CodeRefused(u16),
    /// The answer was not the user and access token `WorkOS` sends.
    Malformed,
    /// The access token carried no session id.
    NoSession,
    /// `WorkOS` could not be reached at all.
    Unreachable,
}

/// Django's `IdentityDTO`, field for field, so a pending signup either backend holds in the
/// session reads the same in the other.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub(crate) struct Identity {
    pub(crate) provider_user_id: String,
    pub(crate) email: String,
    pub(crate) email_verified: bool,
    pub(crate) name: String,
    pub(crate) avatar_url: String,
    /// The Auth0 `user_id` the `WorkOS` import carried over as `external_id`; empty for anyone
    /// who signed up after the move.
    pub(crate) legacy_id: String,
}

/// Django's `AuthenticationDTO`: the person and the `AuthKit` session to end at sign-out.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub(crate) struct Authentication {
    pub(crate) identity: Identity,
    pub(crate) session_id: String,
}

impl Identity {
    /// The account's `username`: Django's `workos|<id>`.
    #[must_use]
    pub(crate) fn username(&self) -> String {
        format!("{USERNAME_PREFIX}{}", self.provider_user_id)
    }

    /// Django's `_avatar_url`: a URL cut to the column width would be broken, so none.
    #[must_use]
    pub(crate) fn avatar_url(&self) -> &str {
        if self.avatar_url.chars().count() > MAX_AVATAR_URL_LENGTH {
            tracing::warn!(
                length = self.avatar_url.chars().count(),
                "identity avatar dropped: longer than the avatar column"
            );
            return "";
        }
        &self.avatar_url
    }

    /// Django's `public_display_name(name=identity.name, email=identity.email)`.
    #[must_use]
    pub(crate) fn display_name(&self) -> String {
        public_display_name(&self.name, &self.email)
    }
}

/// Django's `public_display_name`: a name that is not an email address, else the local part of
/// the email, or of the email-shaped name.
#[must_use]
pub(crate) fn public_display_name(name: &str, email: &str) -> String {
    let candidate = name.trim();
    if !candidate.is_empty() && !looks_like_email(candidate) {
        return candidate.to_owned();
    }
    [email, candidate]
        .into_iter()
        .map(email_local_part)
        .find(|local| !local.is_empty())
        .unwrap_or_default()
}

/// Django's `looks_like_email`: one `@`, no space, a dot in the domain.
#[must_use]
pub(crate) fn looks_like_email(value: &str) -> bool {
    let text = value.trim();
    if text.matches('@').count() != 1 || text.contains(' ') {
        return false;
    }
    text.split_once('@')
        .is_some_and(|(local, domain)| !local.is_empty() && domain.contains('.'))
}

/// Django's `email_local_part`: what comes before the first `@`, else nothing.
fn email_local_part(value: &str) -> String {
    value
        .trim()
        .split_once('@')
        .map_or_default(|(local, _)| local.trim().to_owned())
}

/// `quote_plus`: unreserved characters stay, spaces become `+`, the rest is percent-encoded.
fn quote_plus(value: &str) -> String {
    value
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => char::from(byte).to_string(),
            b' ' => "+".to_owned(),
            other => format!("%{other:02X}"),
        })
        .collect()
}

/// `urlencode(pairs)`, as Django and the `workos` SDK build their query strings.
#[must_use]
pub(crate) fn query(pairs: &[(&str, &str)]) -> String {
    pairs
        .iter()
        .map(|(key, value)| format!("{}={}", quote_plus(key), quote_plus(value)))
        .collect::<Vec<_>>()
        .join("&")
}

/// The `WorkOS` `User` fields a sign-in reads.
#[derive(Deserialize)]
struct User {
    id: String,
    #[serde(default)]
    email: String,
    #[serde(default)]
    email_verified: bool,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    first_name: Option<String>,
    #[serde(default)]
    last_name: Option<String>,
    #[serde(default)]
    profile_picture_url: Option<String>,
    #[serde(default)]
    external_id: Option<String>,
}

impl User {
    /// Django's `_display_name`: the user's name, else first and last names joined.
    fn display_name(&self) -> String {
        if let Some(name) = self.name.as_deref().map(str::trim).filter(|name| !name.is_empty()) {
            return name.to_owned();
        }
        [self.first_name.as_deref(), self.last_name.as_deref()]
            .into_iter()
            .flatten()
            .map(str::trim)
            .filter(|part| !part.is_empty())
            .collect::<Vec<_>>()
            .join(" ")
    }
}

#[derive(Deserialize)]
struct AuthenticateAnswer {
    user: User,
    access_token: String,
}

#[derive(Deserialize)]
struct AccessTokenClaims {
    sid: String,
}

/// Django's `_session_id`: the `AuthKit` session id in the access token's claims. The token came
/// straight from `WorkOS` in the code exchange, so reading it needs no signature check.
fn session_id(access_token: &str) -> Option<String> {
    let payload = access_token.split('.').nth(1)?;
    let json = URL_SAFE_NO_PAD.decode(payload.trim_end_matches('=')).ok()?;
    let claims: AccessTokenClaims = serde_json::from_slice(&json).ok()?;
    (!claims.sid.is_empty()).then_some(claims.sid)
}

impl WorkOS {
    #[must_use]
    pub(crate) fn from_config() -> Self {
        laravel::config().section::<Self>().clone()
    }

    fn url(&self, path: &str, pairs: &[(&str, &str)]) -> String {
        format!("{}/{path}?{}", self.base_url.trim_end_matches('/'), query(pairs))
    }

    /// The SDK's `get_authorization_url(provider="authkit", …)`: `AuthKit`'s sign-in page, or its
    /// sign-up page, for a code sent back to `callback` with `state`.
    #[must_use]
    pub(crate) fn authorization_url(&self, callback: &str, state: &str, sign_up: bool) -> String {
        let mut pairs = Vec::new();
        if sign_up {
            pairs.push(("screen_hint", "sign-up"));
        }
        pairs.extend([
            ("provider", "authkit"),
            ("state", state),
            ("redirect_uri", callback),
            ("client_id", self.client_id.as_str()),
            ("response_type", "code"),
        ]);
        self.url("user_management/authorize", &pairs)
    }

    /// The SDK's `get_logout_url`: `AuthKit` ends `session_id`, then sends the browser to
    /// `return_to`.
    #[must_use]
    pub(crate) fn logout_url(&self, session_id: &str, return_to: &str) -> String {
        self.url(
            "user_management/sessions/logout",
            &[("session_id", session_id), ("return_to", return_to)],
        )
    }

    /// The SDK's `authenticate_with_code`: the code buys the person and their session.
    pub(crate) async fn authenticate(&self, code: &str) -> Result<Authentication, Failure> {
        let answer = client::post(format!(
            "{}/user_management/authenticate",
            self.base_url.trim_end_matches('/')
        ))
        .header("authorization", format!("Bearer {}", self.api_key))
        .accept_json()
        .json(serde_json::json!({
            "grant_type": "authorization_code",
            "code": code,
            "client_id": self.client_id,
            "client_secret": self.api_key,
        }))
        .await
        .map_err(|error| {
            tracing::warn!(%error, "WorkOS unreachable");
            Failure::Unreachable
        })?;
        if !answer.successful() {
            let status = answer.status().as_u16();
            tracing::warn!(status, "WorkOS rejected the authorization code");
            return Err(Failure::CodeRefused(status));
        }
        let answer: AuthenticateAnswer = answer.json().map_err(|error| {
            tracing::warn!(%error, "WorkOS authentication answer is malformed");
            Failure::Malformed
        })?;
        if answer.user.id.is_empty() {
            tracing::warn!("WorkOS authentication answer has no user id");
            return Err(Failure::Malformed);
        }
        let Some(session_id) = session_id(&answer.access_token) else {
            tracing::warn!("WorkOS access token carried no session id");
            return Err(Failure::NoSession);
        };
        let user = answer.user;
        let identity = Identity {
            name: user.display_name(),
            provider_user_id: user.id,
            email: user.email,
            email_verified: user.email_verified,
            avatar_url: user.profile_picture_url.unwrap_or_default(),
            legacy_id: user.external_id.unwrap_or_default(),
        };
        crate::note!(
            user = %identity.provider_user_id,
            has_name = !identity.name.is_empty(),
            legacy = !identity.legacy_id.is_empty(),
            "WorkOS authenticated the code"
        );
        Ok(Authentication { identity, session_id })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_email_shaped_name_gives_way_to_the_address_local_part() {
        assert_eq!(public_display_name("Ada Lovelace", "ada@example.com"), "Ada Lovelace");
        assert_eq!(
            public_display_name("ada@example.com", "lovelace@example.com"),
            "lovelace"
        );
        assert_eq!(
            public_display_name("ada@example.com", ""),
            "ada",
            "the name's own local part"
        );
        assert_eq!(public_display_name("", "no-at-sign"), "", "nothing to show");
    }

    #[test]
    fn the_session_id_is_read_from_the_access_token() {
        let token = format!(
            "{}.{}.",
            URL_SAFE_NO_PAD.encode(r#"{"alg":"none"}"#),
            URL_SAFE_NO_PAD.encode(r#"{"sid":"session_01"}"#)
        );
        assert_eq!(session_id(&token).as_deref(), Some("session_01"));
        assert_eq!(session_id("not-a-token"), None, "no claims");
        let empty = format!("x.{}.", URL_SAFE_NO_PAD.encode(r#"{"sid":""}"#));
        assert_eq!(session_id(&empty), None, "an empty sid is no session");
    }

    #[test]
    fn urls_are_built_as_the_sdk_builds_them() {
        let workos = WorkOS {
            api_key: String::new(),
            client_id: "client_01".to_owned(),
            base_url: "http://localhost:8099/".to_owned(),
        };
        assert_eq!(
            workos.logout_url("session_01", "http://a.b/x?y=1 2"),
            "http://localhost:8099/user_management/sessions/logout?session_id=session_01&return_to=http%3A%2F%2Fa.b%2Fx%3Fy%3D1+2"
        );
        assert_eq!(
            workos.authorization_url("http://a.b/cb", "st", true),
            "http://localhost:8099/user_management/authorize?screen_hint=sign-up&provider=authkit&state=st\
             &redirect_uri=http%3A%2F%2Fa.b%2Fcb&client_id=client_01&response_type=code"
        );
    }
}
