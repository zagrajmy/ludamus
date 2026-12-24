//! The sphere panel's settings page (Django's `SphereSettingsPageView`): sphere-wide
//! defaults, the event-cover button placement, who may organize encounters, and the logo,
//! which is checked as Django's `validate_uploaded_logo` checks it.
//!
//! NOTE: the three chat switches are saved, but not what Django schedules when one turns a
//! chat off (revoking the passes already issued) or flips the sphere's chat (resyncing
//! encounter chats): those run in Django's background worker.

use crate::http::forms::checked;
use crate::write;
use laravel::db;
use laravel::http::{Redirect, UploadedFile};
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::validation::InvalidInput;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Context;
use crate::http::panel::{Choice, SpherePanel};
use crate::http::shell::{set_title, shell};
use crate::uploads;

const POLICIES: [(&str, &str); 3] = [
    ("none", "Nobody (encounters are off here)"),
    ("managers", "Sphere managers only"),
    ("everyone", "Everyone"),
];
const LOGO_ACCEPT: &str = "image/jpeg,image/png,image/webp,image/avif,image/svg+xml";

#[derive(Serialize, TS, db::FromRow)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "SphereSettings")]
struct SettingsRow {
    name: String,
    allow_facilitator_session_edit: bool,
    require_session_space: bool,
    event_cover_buttons_at_bottom: bool,
    encounters_policy: String,
    logo: String,
    logo_original_name: String,
}

/// The sphere's three chat switches (Django's `SphereChatSettings`).
#[derive(Serialize, TS, db::FromRow)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "SphereChatSettings")]
struct ChatSettings {
    parley_enabled: bool,
    parley_organizers_enabled: bool,
    parley_events_enabled: bool,
}

/// Django's `_closes_chat`: a part of the chat switched off still lives in the passes issued.
const fn closes_chat(was: &ChatSettings, chat: bool, organizers_room: bool, event_chats: bool) -> bool {
    (was.parley_enabled && !chat)
        || (was.parley_organizers_enabled && !organizers_room)
        || (was.parley_events_enabled && !event_chats)
}

async fn chat_settings(sphere_id: i64) -> laravel::Result<ChatSettings> {
    let row: Option<ChatSettings> = db::query!(
        "SELECT parley_enabled, parley_organizers_enabled, parley_events_enabled FROM sphere WHERE id = {sphere_id}"
    )
    .select_one_as()
    .await?;
    row.ok_or_else(|| laravel::abort(404))
}

/// Django's `SphereSettingsPatch`: each setting to change, `None` keeping it.
#[derive(Default)]
pub(crate) struct SpherePatch {
    pub(crate) allow_facilitator_session_edit: Option<bool>,
    pub(crate) require_session_space: Option<bool>,
    pub(crate) event_cover_buttons_at_bottom: Option<bool>,
    pub(crate) visibility: Option<String>,
    pub(crate) encounters_policy: Option<String>,
    pub(crate) parley_enabled: Option<bool>,
    pub(crate) parley_organizers_enabled: Option<bool>,
    pub(crate) parley_events_enabled: Option<bool>,
    // NOTE: the stored path and original name of a new logo; empty strings clear it.
    pub(crate) logo: Option<(String, String)>,
}

/// Django's `NEEDS_CONFIRMATION`: turning encounters off in a sphere that has some hides them,
/// so it takes a second, confirmed save.
pub(crate) async fn needs_confirmation(
    sphere_id: i64,
    current_policy: &str,
    policy: Option<&str>,
    confirmed: bool,
) -> laravel::Result<bool> {
    if confirmed || policy != Some("none") || current_policy == "none" {
        return Ok(false);
    }
    let encounters = db::query!("SELECT COUNT(*) FROM encounter WHERE sphere_id = {sphere_id}")
        .scalar::<i64>()
        .await?
        .unwrap_or(0);
    Ok(encounters > 0)
}

/// Django's `SpherePanelService._save`: the patch, and the passes a chat switched off takes
/// back, queued in the same transaction.
pub(crate) async fn save(sphere_id: i64, patch: &SpherePatch) -> laravel::Result<()> {
    let SpherePatch {
        allow_facilitator_session_edit: allow_edit,
        require_session_space: require_space,
        event_cover_buttons_at_bottom: at_bottom,
        visibility,
        encounters_policy: policy,
        parley_enabled: chat,
        parley_organizers_enabled: organizers_room,
        parley_events_enabled: event_chats,
        logo,
    } = patch;
    let replaces_logo = logo.is_some();
    let (logo_path, logo_name) = logo.clone().unwrap_or_default();
    write::transaction(async |_tx| {
        // SAFETY: two saves at once must not both read the chat as it was before either.
        write::lock_row("sphere", sphere_id).await?;
        let was = chat_settings(sphere_id).await?;
        let closes = closes_chat(
            &was,
            chat.unwrap_or(was.parley_enabled),
            organizers_room.unwrap_or(was.parley_organizers_enabled),
            event_chats.unwrap_or(was.parley_events_enabled),
        );
        db::query!(
            "UPDATE sphere SET
                 allow_facilitator_session_edit = COALESCE({allow_edit}, allow_facilitator_session_edit),
                 require_session_space = COALESCE({require_space}, require_session_space),
                 event_cover_buttons_at_bottom = COALESCE({at_bottom}, event_cover_buttons_at_bottom),
                 visibility = COALESCE({visibility}, visibility),
                 encounters_policy = COALESCE({policy}, encounters_policy),
                 parley_enabled = COALESCE({chat}, parley_enabled),
                 parley_organizers_enabled = COALESCE({organizers_room}, parley_organizers_enabled),
                 parley_events_enabled = COALESCE({event_chats}, parley_events_enabled),
                 logo = CASE WHEN {replaces_logo} THEN {logo_path} ELSE logo END,
                 logo_original_name = CASE WHEN {replaces_logo} THEN {logo_name} ELSE logo_original_name END
             WHERE id = {sphere_id}"
        )
        .update()
        .await?;
        if closes {
            crate::parley_push::revoke_sphere(sphere_id).await?;
        }
        // Django's `_follow_chat_switch`.
        if chat.is_some_and(|chat| chat != was.parley_enabled) {
            crate::parley_owned::sphere_chat_switched(sphere_id).await?;
        }
        Ok(())
    })
    .await
}

async fn settings(sphere_id: i64) -> laravel::Result<SettingsRow> {
    let row: Option<SettingsRow> = db::query!(
        "SELECT name, allow_facilitator_session_edit, require_session_space, event_cover_buttons_at_bottom,
                encounters_policy, logo, logo_original_name
         FROM sphere WHERE id = {sphere_id}"
    )
    .select_one_as()
    .await?;
    row.ok_or_else(|| laravel::abort(404))
}

/// Django's `SphereAccessMixin`: a sign-in first, then a role in this sphere; changing
/// anything takes the manager role.
pub(crate) fn refusal(context: &Context, request: &Request, writes: bool) -> laravel::Result<Option<Response>> {
    let Some(viewer) = context.viewer.as_ref() else {
        let login = format!("/crowd/auth0/do/login?next={}", context.path);
        return Ok(Some(Redirect::to(login).into_response()));
    };
    if !(viewer.is_superuser || viewer.sphere_role.is_some()) {
        inertia::flash(
            "error",
            context
                .locale
                .t("You don't have permission to access the sphere panel."),
        )?;
        return Ok(Some(Redirect::to("/".to_owned()).into_response()));
    }
    if writes && !viewer.may_write_panel() {
        inertia::flash(
            "error",
            context
                .locale
                .t("Your role can read the panel, but not make changes here."),
        )?;
        let back = crate::http::handlers::auth0::same_site_referer(request).unwrap_or_else(|| "/".to_owned());
        return Ok(Some(Redirect::to(back).into_response()));
    }
    Ok(None)
}

pub(crate) async fn show(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if let Some(response) = refusal(&context, &request, false)? {
        return Ok(response);
    }
    let settings = settings(context.sphere.id).await?;
    let chat = chat_settings(context.sphere.id).await?;
    let logo_url = (!settings.logo.is_empty()).then(|| uploads::url(&settings.logo));
    let policies: Vec<Choice> = POLICIES
        .iter()
        .map(|(value, label)| Choice {
            value: (*value).to_owned(),
            label: context.locale.t(label),
        })
        .collect();
    set_title(&context, &context.locale.t("Sphere settings"), true);
    let shell = shell(&context).await?;
    let chrome = SpherePanel { context }.chrome().await?;
    Ok(inertia::render(
        "SphereSettings",
        props! { shell, chrome, settings, chat, logoUrl => logo_url, policies, logoAccept => LOGO_ACCEPT },
    )
    .into_response())
}

/// NOTE: read through `request.validate()`, the only reader that carries uploaded files;
/// `refusal` has already checked who may submit it.
#[derive(serde::Deserialize, laravel::validation::Validate)]
#[validate(anyone)]
pub(crate) struct SettingsInput {
    allow_facilitator_session_edit: Option<String>,
    require_session_space: Option<String>,
    parley_enabled: Option<String>,
    parley_organizers_enabled: Option<String>,
    parley_events_enabled: Option<String>,
    event_cover_buttons_at_bottom: Option<String>,
    encounters_policy: Option<String>,
    confirmed_encounters_disable: Option<String>,
    logo: Option<UploadedFile>,
    #[serde(rename = "logo-clear")]
    logo_clear: Option<String>,
}

/// The logo to store: a checked upload, `""` to remove the stored one, or `None` to keep it.
async fn logo_change(
    context: &Context,
    input: &SettingsInput,
    errors: &mut InvalidInput,
) -> laravel::Result<Option<(String, String)>> {
    if let Some(file) = input.logo.as_ref() {
        let bytes = file.bytes().await.map_err(|error| {
            tracing::warn!(%error, "sphere logo upload unreadable");
            laravel::abort(400)
        })?;
        if let Err(problem) = uploads::check_logo(&bytes) {
            errors.add("logo", uploads::problem(context.locale, problem));
            return Ok(None);
        }
        let name = file.client_name().chars().take(255).collect::<String>();
        let stored = uploads::store("spheres", &name, &bytes).await?;
        return Ok(Some((stored, name)));
    }
    if checked(input.logo_clear.as_deref()) {
        return Ok(Some((String::new(), String::new())));
    }
    Ok(None)
}

pub(crate) async fn update(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if let Some(response) = refusal(&context, &request, true)? {
        return Ok(response);
    }
    let input: SettingsInput = request.validate().await?;
    let mut errors = InvalidInput::new();
    let policy = input.encounters_policy.clone().unwrap_or_default();
    if !POLICIES.iter().any(|(value, _)| *value == policy) {
        let message = context
            .locale
            .t("Select a valid choice. %(value)s is not one of the available choices.")
            .replace("%(value)s", &policy);
        errors.add("encounters_policy", message);
    }
    let sphere_id = context.sphere.id;
    let current = settings(sphere_id).await?;
    let was = chat_settings(sphere_id).await?.parley_enabled;
    let confirmed = checked(input.confirmed_encounters_disable.as_deref());
    if errors.is_empty() && needs_confirmation(sphere_id, &current.encounters_policy, Some(&policy), confirmed).await? {
        errors.add(
            "confirm_encounters",
            context
                .locale
                .t("Turning them off hides them from everyone. Save again to confirm."),
        );
    }
    if !errors.is_empty() {
        return Err(errors.into());
    }
    let logo = logo_change(&context, &input, &mut errors).await?;
    if !errors.is_empty() {
        return Err(errors.into());
    }
    let chat = checked(input.parley_enabled.as_deref());
    let replaces_logo = logo.is_some();
    save(
        sphere_id,
        &SpherePatch {
            allow_facilitator_session_edit: Some(checked(input.allow_facilitator_session_edit.as_deref())),
            require_session_space: Some(checked(input.require_session_space.as_deref())),
            event_cover_buttons_at_bottom: Some(checked(input.event_cover_buttons_at_bottom.as_deref())),
            visibility: None,
            encounters_policy: Some(policy),
            parley_enabled: Some(chat),
            parley_organizers_enabled: Some(checked(input.parley_organizers_enabled.as_deref())),
            parley_events_enabled: Some(checked(input.parley_events_enabled.as_deref())),
            logo,
        },
    )
    .await?;
    crate::note!(
        sphere_id,
        user_id = context.viewer.as_ref().map(|viewer| viewer.id),
        replaces_logo,
        chat,
        chat_switched = chat != was,
        "sphere settings saved"
    );
    inertia::flash("success", context.locale.t("Sphere settings saved successfully."))?;
    Ok(Redirect::to("/multiverse/panel/".to_owned()).into_response())
}
