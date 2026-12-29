//! Which picture stands for a person (Django's `display_avatar_url`).

use std::collections::HashMap;

use laravel::db;
use serde::Serialize;
use sha2::{Digest, Sha256};
use ts_rs::TS;

use crate::django_session::hex;
use crate::uploads;

#[derive(Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub(crate) enum AvatarSource {
    Uploaded,
    Provider,
    Gravatar,
}

impl AvatarSource {
    pub(crate) fn parse(raw: &str) -> Option<Self> {
        match raw {
            "uploaded" => Some(Self::Uploaded),
            "provider" => Some(Self::Provider),
            "gravatar" => Some(Self::Gravatar),
            _ => None,
        }
    }

    pub(crate) const fn as_str(self) -> &'static str {
        match self {
            Self::Uploaded => "uploaded",
            Self::Provider => "provider",
            Self::Gravatar => "gravatar",
        }
    }
}

/// The columns of `user` that decide the picture.
#[derive(Clone, Copy)]
pub(crate) struct Avatar<'a> {
    /// `avatar_source`: what the person chose.
    pub(crate) source: &'a str,
    /// `uploaded_avatar`: a stored file's name.
    pub(crate) uploaded: &'a str,
    /// `avatar_url`: the picture the sign-in provider gave.
    pub(crate) provider: &'a str,
    pub(crate) email: &'a str,
}

impl Avatar<'_> {
    pub(crate) fn picture(self, source: AvatarSource) -> Option<String> {
        match source {
            AvatarSource::Uploaded => (!self.uploaded.is_empty()).then(|| uploads::url(self.uploaded)),
            AvatarSource::Provider => (!self.provider.is_empty()).then(|| self.provider.to_owned()),
            AvatarSource::Gravatar => gravatar(self.email),
        }
    }

    /// Django's `shown_avatar_source`: the choice, unless it has no picture; then the
    /// provider's, then Gravatar.
    pub(crate) fn shown(self) -> Option<AvatarSource> {
        [self.chosen(), AvatarSource::Provider, AvatarSource::Gravatar]
            .into_iter()
            .find(|source| self.picture(*source).is_some())
    }

    pub(crate) fn url(self) -> Option<String> {
        self.shown().and_then(|source| self.picture(source))
    }

    /// Django's `display_avatar_url(gravatar=no_gravatar)`: empty where only Gravatar is left,
    /// as the chat draws initials there.
    pub(crate) fn url_without_gravatar(self) -> String {
        Avatar { email: "", ..self }.url().unwrap_or_default()
    }

    fn chosen(self) -> AvatarSource {
        AvatarSource::parse(self.source).unwrap_or(AvatarSource::Provider)
    }
}

#[derive(db::FromRow)]
struct PictureRow {
    id: i64,
    source: String,
    uploaded: String,
    provider: String,
    email: String,
}

/// The picture of each of these accounts, by id; one that has none is left out.
///
/// # Errors
///
/// Returns the database's error.
pub(crate) async fn pictures(ids: &[i64]) -> laravel::Result<HashMap<i64, String>> {
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows: Vec<PictureRow> = db::query!(
        "SELECT id, avatar_source AS source, uploaded_avatar AS uploaded, avatar_url AS provider, email
           FROM \"user\" WHERE id IN ({...ids})"
    )
    .select_as()
    .await?;
    Ok(rows
        .into_iter()
        .filter_map(|row| {
            let url = Avatar {
                source: &row.source,
                uploaded: &row.uploaded,
                provider: &row.provider,
                email: &row.email,
            }
            .url()?;
            Some((row.id, url))
        })
        .collect())
}

#[must_use]
fn gravatar(email: &str) -> Option<String> {
    let normalized = email.trim().to_lowercase();
    (!normalized.is_empty()).then(|| {
        let digest = Sha256::digest(normalized.as_bytes());
        format!("https://www.gravatar.com/avatar/{}?s=64&d=blank", hex(&digest))
    })
}
