//! Django's Auth0 client (`gates/web/django/user/auth0_client.py`, Authlib's `OAuth` with the
//! `openid profile email` scope): the authorize URL with its nonce, the code exchange, the ID
//! token check and the logout URL, from the same `AUTH0_*` settings Django reads.
//!
//! The claims come from the ID token, checked as Authlib's `parse_id_token` checks it
//! (`crate::id_token`). Django falls back to `/userinfo` when a token answer has no ID token;
//! this port refuses such an answer instead, since `/userinfo` alone proves nothing about which
//! client the sign-in was for.

use laravel::config::Section;
use laravel::http::client;
use serde::{Deserialize, Serialize};

/// Django's `AUTH0_CLIENT_ID`, `AUTH0_CLIENT_SECRET` and `AUTH0_DOMAIN` settings.
#[derive(Clone, Section)]
pub(crate) struct Auth0 {
    #[env("AUTH0_CLIENT_ID")]
    pub(crate) client_id: String,
    #[env("AUTH0_CLIENT_SECRET")]
    pub(crate) client_secret: String,
    #[env("AUTH0_DOMAIN")]
    pub(crate) domain: String,
}

/// Authlib's `client_kwargs` scope.
const SCOPE: &str = "openid profile email";
/// Django's `MAX_AVATAR_URL_LENGTH`, the `avatar_url` column width.
pub(crate) const MAX_AVATAR_URL_LENGTH: usize = 500;

/// Why the provider did not hand over a person.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Failure {
    /// The token endpoint refused the code (a replayed or expired one, a wrong secret).
    CodeRefused(u16),
    /// The token answer had no ID token, or its ID token failed a check.
    IdToken(Option<crate::id_token::Rejection>),
    /// The claims had no `sub`, or were not JSON.
    Malformed,
    /// The provider could not be reached at all.
    Unreachable,
}

/// Django's `Auth0UserInfo`: the claims a sign-in carries.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub(crate) struct UserInfo {
    pub(crate) email: String,
    pub(crate) email_verified: bool,
    pub(crate) family_name: String,
    pub(crate) given_name: String,
    pub(crate) name: String,
    pub(crate) nickname: String,
    pub(crate) picture: String,
    pub(crate) preferred_username: String,
    pub(crate) sub: String,
}

impl UserInfo {
    /// Django's `_drop_overlong_picture`: a URL cut to the column width would be broken.
    #[must_use]
    pub(crate) fn validated(mut self) -> Option<Self> {
        if self.sub.is_empty() {
            return None;
        }
        if self.picture.chars().count() > MAX_AVATAR_URL_LENGTH {
            tracing::warn!(
                length = self.picture.chars().count(),
                "Auth0 picture dropped: longer than the avatar column"
            );
            self.picture.clear();
        }
        Some(self)
    }

    /// The account's `username`: Django's `auth0|<sub>`.
    #[must_use]
    pub(crate) fn username(&self) -> String {
        format!("auth0|{}", self.sub)
    }

    /// Django's `display_name`: the first name-like claim that is not an email address, else
    /// the email's local part.
    #[must_use]
    pub(crate) fn display_name(&self) -> Option<String> {
        let given = [self.given_name.trim(), self.family_name.trim()]
            .into_iter()
            .filter(|part| !part.is_empty())
            .collect::<Vec<_>>()
            .join(" ");
        let candidates = [
            self.name.trim().to_owned(),
            given,
            self.nickname.trim().to_owned(),
            self.preferred_username.trim().to_owned(),
        ];
        if let Some(found) = candidates
            .into_iter()
            .find(|candidate| !candidate.is_empty() && !looks_like_email(candidate))
        {
            return Some(found);
        }
        let local = email_local_part(&self.email);
        (!local.is_empty()).then_some(local)
    }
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

fn email_local_part(email: &str) -> String {
    email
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

/// `urlencode(pairs, quote_via=quote_plus)`.
#[must_use]
pub(crate) fn query(pairs: &[(&str, &str)]) -> String {
    pairs
        .iter()
        .map(|(key, value)| format!("{}={}", quote_plus(key), quote_plus(value)))
        .collect::<Vec<_>>()
        .join("&")
}

#[derive(Deserialize)]
struct TokenAnswer {
    access_token: String,
    #[serde(default)]
    id_token: Option<String>,
}

impl Auth0 {
    #[must_use]
    pub(crate) fn from_config() -> Self {
        laravel::config().section::<Self>().clone()
    }

    fn origin(&self) -> String {
        format!("https://{}", self.domain)
    }

    /// Authlib's `authorize_redirect`: the provider's sign-in page for a code sent back to
    /// `callback` with `state`.
    #[must_use]
    pub(crate) fn authorize_url(&self, callback: &str, state: &str, nonce: &str, signup: bool) -> String {
        let mut pairs = vec![
            ("response_type", "code"),
            ("client_id", self.client_id.as_str()),
            ("redirect_uri", callback),
            ("scope", SCOPE),
            ("state", state),
            ("nonce", nonce),
        ];
        if signup {
            pairs.push(("screen_hint", "signup"));
        }
        format!("{}/authorize?{}", self.origin(), query(&pairs))
    }

    /// Django's `_auth0_logout_url`: the provider forgets the sign-in, then sends the browser to
    /// `return_to`.
    #[must_use]
    pub(crate) fn logout_url(&self, return_to: &str) -> String {
        format!(
            "{}/v2/logout?{}",
            self.origin(),
            query(&[("returnTo", return_to), ("client_id", self.client_id.as_str())])
        )
    }

    /// Authlib's `authorize_access_token` with `parse_id_token`: the code, sent back with the
    /// callback URL it was issued for, buys an ID token, whose checked claims are the person.
    pub(crate) async fn exchange(&self, code: &str, callback: &str, nonce: &str) -> Result<UserInfo, Failure> {
        // NOTE: Authlib's default `client_secret_basic`: the client authenticates in the header.
        let answer = client::post(format!("{}/oauth/token", self.origin()))
            .basic_auth(&self.client_id, &self.client_secret)
            .accept_json()
            .form([
                ("grant_type", "authorization_code"),
                ("code", code),
                ("redirect_uri", callback),
            ])
            .await
            .map_err(|error| {
                tracing::warn!(%error, "Auth0 token endpoint unreachable");
                Failure::Unreachable
            })?;
        if !answer.successful() {
            let status = answer.status().as_u16();
            tracing::warn!(status, "Auth0 refused the authorization code");
            return Err(Failure::CodeRefused(status));
        }
        let token: TokenAnswer = answer.json().map_err(|error| {
            tracing::warn!(%error, "Auth0 token answer is malformed");
            Failure::Malformed
        })?;
        let Some(id_token) = token.id_token else {
            tracing::warn!("Auth0 token answer has no ID token");
            return Err(Failure::IdToken(None));
        };
        let issuer = format!("{}/", self.origin());
        let expected = crate::id_token::Expected {
            issuer: &issuer,
            client_id: &self.client_id,
            nonce,
            access_token: &token.access_token,
            now: laravel::now().timestamp().as_second(),
        };
        let jwks_uri = format!("{}/.well-known/jwks.json", self.origin());
        let claims = crate::id_token::verify(&id_token, &jwks_uri, &expected)
            .await
            .map_err(|rejection| {
                tracing::warn!(?rejection, "Auth0 ID token refused");
                Failure::IdToken(Some(rejection))
            })?;
        let info: UserInfo = serde_json::from_value(claims).map_err(|error| {
            tracing::warn!(%error, "Auth0 ID token claims are malformed");
            Failure::Malformed
        })?;
        let info = info.validated().ok_or_else(|| {
            tracing::warn!("Auth0 ID token has no sub");
            Failure::Malformed
        })?;
        tracing::info!(sub = %info.sub, has_name = !info.name.is_empty(), "Auth0 userinfo from the ID token");
        Ok(info)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_email_shaped_name_gives_way_to_other_claims() {
        let info = UserInfo {
            name: "ada@example.com".to_owned(),
            nickname: "ada".to_owned(),
            ..UserInfo::default()
        };
        assert_eq!(info.display_name().as_deref(), Some("ada"), "the nickname wins");
        let bare = UserInfo {
            name: "ada@example.com".to_owned(),
            email: "lovelace@example.com".to_owned(),
            ..UserInfo::default()
        };
        assert_eq!(
            bare.display_name().as_deref(),
            Some("lovelace"),
            "the local part is the soft default"
        );
    }

    #[test]
    fn logout_quotes_with_plus() {
        let auth0 = Auth0 {
            client_id: "id".to_owned(),
            client_secret: String::new(),
            domain: "tenant.example".to_owned(),
        };
        assert_eq!(
            auth0.logout_url("http://a.b/x?y=1 2"),
            "https://tenant.example/v2/logout?returnTo=http%3A%2F%2Fa.b%2Fx%3Fy%3D1+2&client_id=id"
        );
    }
}
