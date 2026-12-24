//! The cover image a proposer picks, kept aside until the proposal is sent.

use laravel::http::UploadedFile;

use crate::http::handlers::propose::wizard::State;
use crate::uploads;

// ---- the cover stash -----------------------------------------------------------------------

/// The cover the session step posts beside its fields (Django's `image_form`).
#[derive(serde::Deserialize, laravel::validation::Validate)]
#[validate(anyone)]
pub(crate) struct CoverInput {
    pub(super) cover_image: Option<UploadedFile>,
    #[serde(rename = "cover_image-clear")]
    pub(super) cover_image_clear: Option<String>,
}

/// Django's `_discard_stored_cover`: cleanup only, so a refused delete is a warning.
pub(super) async fn delete_cover(state: &mut State) {
    if let Some(path) = state.cover_image_temp.take() {
        uploads::delete(&path).await;
    }
    state.cover_image_temp_name = None;
}

/// Django's `stash_wizard_cover`: the picked cover waits under `propose-wizard/` until the
/// proposal is sent, so a step back and forth keeps it.
pub(super) async fn stash_cover(state: &mut State, file: &UploadedFile) -> laravel::Result<Result<(), &'static str>> {
    let bytes = file.bytes().await.map_err(|error| {
        tracing::warn!(%error, "proposal cover unreadable");
        laravel::abort(400)
    })?;
    if let Err(problem) = uploads::check_image(&bytes) {
        return Ok(Err(problem));
    }
    delete_cover(state).await;
    let name = file.client_name().chars().take(255).collect::<String>();
    let name = if name.is_empty() { "cover".to_owned() } else { name };
    state.cover_image_temp = Some(uploads::store("propose-wizard", &name, &bytes).await?);
    state.cover_image_temp_name = Some(name);
    Ok(Ok(()))
}

/// Django's `pop_wizard_cover`: the stashed cover becomes the session's, under `sessions/`.
pub(super) async fn pop_cover(state: &State) -> laravel::Result<(String, String)> {
    let Some(path) = state.cover_image_temp.as_deref() else {
        return Ok((String::new(), String::new()));
    };
    let Some(bytes) = uploads::read(path).await? else {
        return Ok((String::new(), String::new()));
    };
    let name = state
        .cover_image_temp_name
        .clone()
        .unwrap_or_else(|| "cover".to_owned());
    let stored = uploads::store("sessions", &name, &bytes).await?;
    uploads::delete(path).await;
    Ok((stored, name))
}
