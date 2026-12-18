//! Django's media storage on Google Cloud Storage (`storages.backends.gcloud`, set up in
//! `edges/settings.py` when `GS_BUCKET_NAME`, `GS_CREDENTIALS_JSON` and `GS_LOCATION` are all
//! set), spoken over the JSON API: the same bucket, the same object names (`GS_LOCATION`, then
//! the stored name), the content type Python's `mimetypes` guesses, no ACL and no
//! `Cache-Control` of its own, and the public URL `blob.public_url` gives. So an object either
//! server wrote, the other reads.
//!
//! `STORAGE_EMULATOR_HOST` points the API elsewhere, as it does for Google's Python client.

use laravel::http::client;
use laravel::time::ToSpan;

use crate::google::ServiceAccount;

const PUBLIC_HOST: &str = "https://storage.googleapis.com";
const SCOPE: &str = "https://www.googleapis.com/auth/devstorage.read_write";
const TIMEOUT_SECONDS: i64 = 30;

/// A bucket, the prefix inside it, and who writes there.
#[derive(Debug, Clone)]
pub(crate) struct Bucket {
    name: String,
    location: String,
    account: ServiceAccount,
    api: String,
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
        crate::google::access_token(&self.account, &[SCOPE]).await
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
