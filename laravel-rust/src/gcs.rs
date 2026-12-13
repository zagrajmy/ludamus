//! Django's media storage on Google Cloud Storage (`storages.backends.gcloud`, set up in
//! `edges/settings.py` when `GS_BUCKET_NAME`, `GS_CREDENTIALS_JSON` and `GS_LOCATION` are all
//! set), spoken over the JSON API: the same bucket, the same object names (`GS_LOCATION`, then
//! the stored name), the content type Python's `mimetypes` guesses, no ACL and no
//! `Cache-Control` of its own, and the public URL `blob.public_url` gives. So an object either
//! server wrote, the other reads.
//!
//! `STORAGE_EMULATOR_HOST` points the API elsewhere, as it does for Google's Python client.

use std::sync::Mutex;

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use laravel::http::client;
use laravel::time::{Timestamp, ToSpan};
use ring::rand::SystemRandom;
use ring::signature::{RSA_PKCS1_SHA256, RsaKeyPair};
use serde::{Deserialize, Serialize};

const PUBLIC_HOST: &str = "https://storage.googleapis.com";
const TOKEN_URI: &str = "https://oauth2.googleapis.com/token";
const SCOPE: &str = "https://www.googleapis.com/auth/devstorage.read_write";
const TIMEOUT_SECONDS: i64 = 30;
/// A token is used until a minute before Google says it lapses.
const TOKEN_MARGIN_SECONDS: i64 = 60;

/// The service account in `GS_CREDENTIALS_JSON`, the fields the token exchange needs.
#[derive(Clone, Deserialize)]
struct ServiceAccount {
    client_email: String,
    private_key: String,
    #[serde(default)]
    token_uri: Option<String>,
}

impl std::fmt::Debug for ServiceAccount {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ServiceAccount")
            .field("client_email", &self.client_email)
            .finish_non_exhaustive()
    }
}

/// A bucket, the prefix inside it, and who writes there.
#[derive(Debug, Clone)]
pub(crate) struct Bucket {
    name: String,
    location: String,
    account: ServiceAccount,
    api: String,
}

/// The access token last had: whose it is (account and token endpoint), the token, and the
/// second it lapses.
static TOKEN: Mutex<Option<(String, String, i64)>> = Mutex::new(None);

#[derive(Serialize)]
struct Claims<'a> {
    iss: &'a str,
    scope: &'a str,
    aud: &'a str,
    iat: i64,
    exp: i64,
}

#[derive(Deserialize)]
struct Grant {
    access_token: String,
    #[serde(default)]
    expires_in: Option<i64>,
}

/// `urllib.parse.quote(value, safe=safe)`.
fn quote(value: &str, safe: &[u8]) -> String {
    value.bytes().fold(String::new(), |mut quoted, byte| {
        if byte.is_ascii_alphanumeric() || b"-._~".contains(&byte) || safe.contains(&byte) {
            quoted.push(char::from(byte));
        } else {
            quoted.push('%');
            quoted.extend(
                [byte >> 4, byte & 0x0f]
                    .into_iter()
                    .filter_map(|nibble| char::from_digit(u32::from(nibble), 16))
                    .map(|digit| digit.to_ascii_uppercase()),
            );
        }
        quoted
    })
}

/// Python's `mimetypes.guess_type` for the suffixes an upload keeps; Google's client sends
/// `application/octet-stream` for anything else.
#[must_use]
pub(crate) fn content_type(name: &str) -> &'static str {
    let suffix = name.rsplit_once('.').map(|(_, suffix)| suffix.to_ascii_lowercase());
    match suffix.as_deref() {
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        Some("avif") => "image/avif",
        Some("svg") => "image/svg+xml",
        Some("gif") => "image/gif",
        _ => "application/octet-stream",
    }
}

impl Bucket {
    /// The bucket the three `GS_` settings name, or `None` when any is unset (Django then keeps
    /// media on disk).
    ///
    /// # Errors
    ///
    /// Returns why `GS_CREDENTIALS_JSON` is not a service-account key, as Django's settings fail
    /// to load then.
    pub(crate) fn from_settings(
        name: &str,
        credentials: &str,
        location: &str,
        emulator: &str,
    ) -> Result<Option<Self>, String> {
        if [name, credentials, location]
            .iter()
            .any(|value| value.trim().is_empty())
        {
            return Ok(None);
        }
        let account: ServiceAccount = serde_json::from_str(credentials)
            .map_err(|error| format!("GS_CREDENTIALS_JSON is not a service-account key: {error}"))?;
        crate::parley_push::load_key(&account.private_key)
            .map_err(|_unloadable| "GS_CREDENTIALS_JSON holds no RSA private key".to_owned())?;
        let api = if emulator.trim().is_empty() {
            PUBLIC_HOST.to_owned()
        } else if emulator.contains("://") {
            emulator.trim().trim_end_matches('/').to_owned()
        } else {
            format!("http://{}", emulator.trim().trim_end_matches('/'))
        };
        Ok(Some(Self {
            name: name.trim().to_owned(),
            location: location.trim().trim_matches('/').to_owned(),
            account,
            api,
        }))
    }

    /// django-storages' `_normalize_name`: `safe_join(GS_LOCATION, name)`.
    fn object(&self, stored: &str) -> String {
        format!("{}/{}", self.location, stored.trim_start_matches('/'))
    }

    /// `blob.public_url`, which Django links since `querystring_auth` is off.
    #[must_use]
    pub(crate) fn url(&self, stored: &str) -> String {
        format!("{}/{}/{}", self.api, self.name, quote(&self.object(stored), b"/~"))
    }

    fn object_url(&self, stored: &str) -> String {
        format!(
            "{}/storage/v1/b/{}/o/{}",
            self.api,
            quote(&self.name, b""),
            quote(&self.object(stored), b"")
        )
    }

    /// An OAuth access token for the service account, from the JWT-bearer grant.
    async fn token(&self) -> laravel::Result<String> {
        let now = Timestamp::now().as_second();
        let token_uri = self.account.token_uri.as_deref().unwrap_or(TOKEN_URI);
        let holder = format!("{} {token_uri}", self.account.client_email);
        if let Ok(cached) = TOKEN.lock()
            && let Some((whose, token, lapses)) = cached.as_ref()
            && *whose == holder
            && *lapses > now
        {
            return Ok(token.clone());
        }
        let key = crate::parley_push::load_key(&self.account.private_key)?;
        let assertion = sign(
            &key,
            &Claims {
                iss: &self.account.client_email,
                scope: SCOPE,
                aud: token_uri,
                iat: now,
                exp: now.saturating_add(3600),
            },
        )?;
        let answer = client::post(token_uri)
            .timeout(TIMEOUT_SECONDS.seconds())
            .form([
                ("grant_type", "urn:ietf:params:oauth:grant-type:jwt-bearer"),
                ("assertion", assertion.as_str()),
            ])
            .await?;
        if !answer.successful() {
            return Err(laravel::Error::msg(format!(
                "Google refused the storage token: {}",
                answer.status().as_u16()
            )));
        }
        let grant: Grant = answer.json()?;
        let lapses = now
            .saturating_add(grant.expires_in.unwrap_or(3600))
            .saturating_sub(TOKEN_MARGIN_SECONDS);
        if let Ok(mut cached) = TOKEN.lock() {
            *cached = Some((holder, grant.access_token.clone(), lapses));
        }
        Ok(grant.access_token)
    }

    /// django-storages' `_save`: a media upload with the guessed content type and no ACL.
    ///
    /// # Errors
    ///
    /// Returns why Google did not take the object.
    pub(crate) async fn put(&self, stored: &str, bytes: Vec<u8>) -> laravel::Result<()> {
        let url = format!(
            "{}/upload/storage/v1/b/{}/o?uploadType=media&name={}",
            self.api,
            quote(&self.name, b""),
            quote(&self.object(stored), b"")
        );
        let answer = client::post(url)
            .timeout(TIMEOUT_SECONDS.seconds())
            .token(self.token().await?)
            .body(bytes, content_type(stored))
            .await?;
        if !answer.successful() {
            return Err(laravel::Error::msg(format!(
                "Google refused the upload: {}",
                answer.status().as_u16()
            )));
        }
        Ok(())
    }

    /// The object's bytes, or `None` when there is no such object.
    ///
    /// # Errors
    ///
    /// Returns why Google did not answer.
    pub(crate) async fn get(&self, stored: &str) -> laravel::Result<Option<Vec<u8>>> {
        let answer = client::get(format!("{}?alt=media", self.object_url(stored)))
            .timeout(TIMEOUT_SECONDS.seconds())
            .token(self.token().await?)
            .await?;
        if answer.status().as_u16() == 404 {
            return Ok(None);
        }
        if !answer.successful() {
            return Err(laravel::Error::msg(format!(
                "Google did not hand over the object: {}",
                answer.status().as_u16()
            )));
        }
        Ok(Some(answer.bytes().to_vec()))
    }

    /// django-storages' `delete`: a missing object is already gone.
    ///
    /// # Errors
    ///
    /// Returns why Google did not delete it.
    pub(crate) async fn delete(&self, stored: &str) -> laravel::Result<()> {
        let answer = client::delete(self.object_url(stored))
            .timeout(TIMEOUT_SECONDS.seconds())
            .token(self.token().await?)
            .await?;
        if answer.successful() || answer.status().as_u16() == 404 {
            return Ok(());
        }
        Err(laravel::Error::msg(format!(
            "Google did not delete the object: {}",
            answer.status().as_u16()
        )))
    }
}

/// An RS256 JWT, as Google's `service_account.Credentials` signs its assertion.
fn sign(key: &RsaKeyPair, claims: &impl Serialize) -> laravel::Result<String> {
    let header = URL_SAFE_NO_PAD.encode(br#"{"alg":"RS256","typ":"JWT"}"#);
    let payload =
        URL_SAFE_NO_PAD.encode(serde_json::to_vec(claims).map_err(|error| laravel::Error::msg(error.to_string()))?);
    let unsigned = format!("{header}.{payload}");
    let mut signature = vec![0; key.public().modulus_len()];
    key.sign(
        &RSA_PKCS1_SHA256,
        &SystemRandom::new(),
        unsigned.as_bytes(),
        &mut signature,
    )
    .map_err(|error| laravel::Error::msg(format!("RSA signing failed: {error}")))?;
    Ok(format!("{unsigned}.{}", URL_SAFE_NO_PAD.encode(signature)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_and_urls_are_django_storages() {
        assert_eq!(quote("media/sessions/a b+c.jpg", b"/~"), "media/sessions/a%20b%2Bc.jpg");
        assert_eq!(quote("media/x.jpg", b""), "media%2Fx.jpg");
        assert_eq!(content_type("sessions/ab.JPG"), "image/jpeg");
        assert_eq!(content_type("spheres/ab.svg"), "image/svg+xml");
        assert_eq!(content_type("spheres/ab"), "application/octet-stream");
    }
}
