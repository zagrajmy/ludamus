//! The profile's avatar page (Django's `ProfileAvatarPageView` and `AvatarForm`): pick which
//! picture others see, upload a photo, or remove it. It only ever touches the viewer's row.

use laravel::db;
use laravel::http::{Redirect, UploadedFile};
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Context;
use crate::http::handlers::crowd::{ProfileTab, sidebar, signed_in};
use crate::http::shell::{gravatar, set_title, shell};
use crate::uploads;

const AVATAR_URL: &str = "/crowd/profile/avatar/";
/// Django's `ImageField` message for bytes Pillow cannot open.
const NOT_AN_IMAGE: &str = "Upload a valid image. The file you uploaded was either not an image or a corrupted image.";

#[derive(Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub(crate) enum AvatarSource {
    Uploaded,
    Provider,
    Gravatar,
}

impl AvatarSource {
    fn parse(raw: &str) -> Option<Self> {
        match raw {
            "uploaded" => Some(Self::Uploaded),
            "provider" => Some(Self::Provider),
            "gravatar" => Some(Self::Gravatar),
            _ => None,
        }
    }

    const fn as_str(self) -> &'static str {
        match self {
            Self::Uploaded => "uploaded",
            Self::Provider => "provider",
            Self::Gravatar => "gravatar",
        }
    }
}

/// Django's `AvatarPageDTO`: the picture behind each source that has one, and the one shown.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct AvatarChoices {
    uploaded: Option<String>,
    provider: Option<String>,
    gravatar: Option<String>,
    shown: Option<AvatarSource>,
}

#[derive(db::FromRow)]
struct AvatarFields {
    email: String,
    avatar_url: String,
    uploaded_avatar: String,
    avatar_source: String,
}

impl AvatarFields {
    fn picture(&self, source: AvatarSource) -> Option<String> {
        match source {
            AvatarSource::Uploaded => {
                (!self.uploaded_avatar.is_empty()).then(|| format!("/media/{}", self.uploaded_avatar))
            }
            AvatarSource::Provider => (!self.avatar_url.is_empty()).then(|| self.avatar_url.clone()),
            AvatarSource::Gravatar => gravatar(&self.email),
        }
    }

    /// Django's `shown_avatar_source`: the choice, unless it has no picture; then the
    /// provider's, then Gravatar.
    fn choices(&self) -> AvatarChoices {
        let chosen = AvatarSource::parse(&self.avatar_source).unwrap_or(AvatarSource::Provider);
        let shown = [chosen, AvatarSource::Provider, AvatarSource::Gravatar]
            .into_iter()
            .find(|source| self.picture(*source).is_some());
        AvatarChoices {
            uploaded: self.picture(AvatarSource::Uploaded),
            provider: self.picture(AvatarSource::Provider),
            gravatar: self.picture(AvatarSource::Gravatar),
            shown,
        }
    }
}

async fn fields(user_id: i64) -> laravel::Result<AvatarFields> {
    db::query!("SELECT email, avatar_url, uploaded_avatar, avatar_source FROM \"user\" WHERE id = {user_id}")
        .select_one_as()
        .await?
        .ok_or_else(|| laravel::abort(404))
}

async fn page(context: &Context, user_id: i64, error: Option<String>) -> laravel::Result<Response> {
    let viewer = context.viewer.as_ref().ok_or_else(|| laravel::abort(404))?;
    let avatar = fields(user_id).await?.choices();
    let sidebar = sidebar(context, viewer, ProfileTab::Avatar).await?;
    set_title(context, &context.locale.t("Avatar"), false);
    let shell = shell(context).await?;
    let refused = error.is_some();
    let mut page = inertia::render("Profile/Avatar", props! { shell, sidebar, avatar, error });
    if refused {
        page = page.flash("warning", context.locale.t("Please correct the errors below."));
    }
    Ok(page.into_response())
}

pub(crate) async fn show(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let user_id = match signed_in(&context) {
        Ok(viewer) => viewer.id,
        Err(response) => return Ok(response),
    };
    page(&context, user_id, None).await
}

#[derive(serde::Deserialize, laravel::validation::Validate)]
#[validate(anyone)]
pub(crate) struct AvatarInput {
    uploaded_avatar: Option<UploadedFile>,
    #[serde(rename = "uploaded_avatar-clear")]
    uploaded_avatar_clear: Option<String>,
    avatar_source: Option<String>,
}

/// Pillow opens these even where the upload check then refuses the format.
fn opens_as_image(bytes: &[u8]) -> bool {
    [
        &b"\x89PNG"[..],
        b"\xff\xd8\xff",
        b"GIF8",
        b"BM",
        b"II*\0",
        b"MM\0*",
        b"RIFF",
    ]
    .iter()
    .any(|magic| bytes.starts_with(magic))
        || bytes.get(4..8) == Some(b"ftyp")
}

pub(crate) async fn update(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let user_id = match signed_in(&context) {
        Ok(viewer) => viewer.id,
        Err(response) => return Ok(response),
    };
    let input: AvatarInput = request.validate().await?;
    let locale = context.locale;
    let message = if let Some(file) = input.uploaded_avatar.as_ref() {
        let bytes = file.bytes().await.map_err(|error| {
            tracing::warn!(%error, "avatar upload unreadable");
            laravel::abort(400)
        })?;
        if let Err(problem) = uploads::check_image(&bytes) {
            let problem = if opens_as_image(&bytes) { problem } else { NOT_AN_IMAGE };
            tracing::info!(user_id, problem, "avatar change rejected");
            return page(&context, user_id, Some(uploads::problem(locale, problem))).await;
        }
        let name = file.client_name().chars().take(255).collect::<String>();
        let stored = uploads::store("users", &name, &bytes)?;
        db::query!("UPDATE \"user\" SET uploaded_avatar = {stored}, avatar_source = 'uploaded' WHERE id = {user_id}")
            .update()
            .await?;
        tracing::info!(user_id, "avatar photo uploaded");
        locale.t("Photo saved.")
    } else if matches!(input.uploaded_avatar_clear.as_deref(), Some("on" | "1" | "true")) {
        db::query!("UPDATE \"user\" SET uploaded_avatar = '' WHERE id = {user_id}")
            .update()
            .await?;
        tracing::info!(user_id, "avatar photo removed");
        locale.t("Photo removed.")
    } else if let Some(raw) = input.avatar_source.as_deref().filter(|raw| !raw.is_empty()) {
        let current = fields(user_id).await?;
        let Some(source) = AvatarSource::parse(raw).filter(|source| current.picture(*source).is_some()) else {
            return page(
                &context,
                user_id,
                Some(locale.t("That picture is no longer available.")),
            )
            .await;
        };
        let value = source.as_str();
        db::query!("UPDATE \"user\" SET avatar_source = {value} WHERE id = {user_id}")
            .update()
            .await?;
        tracing::info!(user_id, source = value, "avatar source set");
        locale.t("Avatar updated.")
    } else {
        inertia::flash("success", locale.t("Pick an avatar or upload a photo."))?;
        return Ok(Redirect::to(AVATAR_URL.to_owned()).into_response());
    };
    inertia::flash("success", message)?;
    Ok(Redirect::to(AVATAR_URL.to_owned()).into_response())
}
