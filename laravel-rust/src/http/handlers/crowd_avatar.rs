//! The profile's avatar page (Django's `ProfileAvatarPageView` and `AvatarForm`): pick which
//! picture others see, upload a photo, or remove it. It only ever touches the viewer's row.

use laravel::db;
use laravel::http::{Redirect, UploadedFile};
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::avatar::{Avatar, AvatarSource};
use crate::http::context::Context;
use crate::http::forms::checked;
use crate::http::handlers::crowd::{ProfileTab, sidebar, signed_in};
use crate::http::shell::{set_title, shell};
use crate::uploads;

const AVATAR_URL: &str = "/crowd/profile/avatar/";
/// Django's `ImageField` message for bytes Pillow cannot open.
const NOT_AN_IMAGE: &str = "Upload a valid image. The file you uploaded was either not an image or a corrupted image.";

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
    fn avatar(&self) -> Avatar<'_> {
        Avatar {
            source: &self.avatar_source,
            uploaded: &self.uploaded_avatar,
            provider: &self.avatar_url,
            email: &self.email,
        }
    }

    fn picture(&self, source: AvatarSource) -> Option<String> {
        self.avatar().picture(source)
    }

    fn choices(&self) -> AvatarChoices {
        AvatarChoices {
            uploaded: self.picture(AvatarSource::Uploaded),
            provider: self.picture(AvatarSource::Provider),
            gravatar: self.picture(AvatarSource::Gravatar),
            shown: self.avatar().shown(),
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
    set_title(context, &context.locale.t("Avatar"), true);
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
            crate::note!(user_id, problem, "avatar change rejected");
            return page(&context, user_id, Some(uploads::problem(locale, problem))).await;
        }
        let name = file.client_name().chars().take(255).collect::<String>();
        let before = fields(user_id).await?.uploaded_avatar;
        let photo = (uploads::store("users", &name, &bytes).await?, name);
        let stored = &photo.0;
        db::query!("UPDATE \"user\" SET uploaded_avatar = {stored}, avatar_source = 'uploaded' WHERE id = {user_id}")
            .update()
            .await?;
        uploads::delete_replaced(&before, Some(&photo)).await;
        crate::note!(user_id, "avatar photo uploaded");
        locale.t("Photo saved.")
    } else if checked(input.uploaded_avatar_clear.as_deref()) {
        let before = fields(user_id).await?.uploaded_avatar;
        db::query!("UPDATE \"user\" SET uploaded_avatar = '' WHERE id = {user_id}")
            .update()
            .await?;
        uploads::delete_replaced(&before, Some(&<(String, String)>::default())).await;
        crate::note!(user_id, "avatar photo removed");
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
        crate::note!(user_id, source = value, "avatar source set");
        locale.t("Avatar updated.")
    } else {
        inertia::flash("success", locale.t("Pick an avatar or upload a photo."))?;
        return Ok(Redirect::to(AVATAR_URL.to_owned()).into_response());
    };
    inertia::flash("success", message)?;
    Ok(Redirect::to(AVATAR_URL.to_owned()).into_response())
}
