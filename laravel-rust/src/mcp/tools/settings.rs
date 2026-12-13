//! Django's settings tools (`event_tools.py`, `sphere_tools.py` and `create_event` in
//! `tools.py`): the token event's own settings and images, the sphere's settings and logo, and
//! a new event, each through the writer the panel uses.

use crate::http::context::Locale;
use crate::http::handlers::panel_event_create::{self, NewEvent, slug_taken};
use crate::http::handlers::panel_event_settings::{Change, EventPatch, EventRefusal, dates_refusal, patch_event};
use crate::http::handlers::sphere_settings::{self, SpherePatch};
use crate::mcp::args::Args;
use crate::mcp::json::pretty;
use crate::mcp::tools::events::{event_in_sphere, event_json, event_view, token_event};
use crate::mcp::tools::sphere::sphere_row;
use crate::mcp::tools::{Actor, Outcome, ToolError, refuse};
use crate::mcp::upload;
use crate::uploads;

/// Django's `LANGUAGE_CODE`, the language a tool call's refusals are in.
pub(super) const TOOL_LOCALE: Locale = Locale::Pl;
const SLUG_MAX_LENGTH: usize = 50;
const ADDRESS_MAX_LENGTH: usize = 255;
const VISIBILITIES: [&str; 2] = ["public", "unlisted"];
const SPHERE_VISIBILITIES: [&str; 3] = ["public", "unlisted", "private"];
const ENCOUNTER_POLICIES: [&str; 3] = ["none", "managers", "everyone"];
const IMAGE_KINDS: [&str; 2] = ["cover", "logo"];
const CREATE_EVENT_FIELDS: [&str; 7] = [
    "name",
    "slug",
    "description",
    "start_time",
    "end_time",
    "publication_time",
    "auto_confirm_sessions",
];

/// Django's `event_refusal`: `create_event` and `update_event` refuse in the same words.
fn refusal(refused: &EventRefusal, slug: Option<&str>) -> ToolError {
    ToolError::Message(match refused {
        EventRefusal::Dates => "end_time must be after start_time".to_owned(),
        EventRefusal::Publication => "publication_time must not be after start_time".to_owned(),
        EventRefusal::SlugTaken => format!("Slug already taken: {}", slug.unwrap_or("None")),
    })
}

/// Django's `validate_slug` on a slug pydantic has already capped: stripped, and only the
/// alphabet the URL converter routes.
fn slug(args: &mut Args, required: bool) -> Option<String> {
    if !required && !args.sent("slug") {
        return None;
    }
    let raw = if required {
        args.text("slug", SLUG_MAX_LENGTH)
    } else {
        let value = args.optional_string("slug")?;
        if value.chars().count() > SLUG_MAX_LENGTH {
            args.invalid_length("slug", SLUG_MAX_LENGTH);
            return Some(value);
        }
        value
    };
    let stripped = raw.trim().to_owned();
    let routable = !stripped.is_empty()
        && stripped
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || matches!(character, '-' | '_'));
    if args.is_string("slug") && raw.chars().count() <= SLUG_MAX_LENGTH && !routable {
        args.invalid(
            "slug",
            "slug must contain only letters, numbers, hyphens, or underscores",
        );
    }
    Some(stripped)
}

/// A nullable datetime setting: left out keeps it, null clears it.
fn clearable_time(args: &mut Args, field: &str) -> Change<crate::stamp::Stamp> {
    if args.sent(field) {
        Change::To(args.optional_datetime(field).map(|at| at.stored))
    } else {
        Change::Keep
    }
}

/// A nullable switch: left out keeps it, null follows the sphere.
fn clearable_flag(args: &mut Args, field: &str) -> Change<bool> {
    if args.sent(field) {
        Change::To(args.optional_flag(field))
    } else {
        Change::Keep
    }
}

/// Django's `_UpdateEventInput`, as the patch the sent settings make.
fn read_event_patch(args: &mut Args) -> EventPatch {
    let name = args.name("name", false);
    let slug = slug(args, false);
    let description = args.optional_string("description");
    let address = args.optional_string("address");
    if address
        .as_ref()
        .is_some_and(|address| address.chars().count() > ADDRESS_MAX_LENGTH)
    {
        args.invalid_length("address", ADDRESS_MAX_LENGTH);
    }
    let start_time = args.optional_datetime("start_time").map(|at| at.stored);
    let end_time = args.optional_datetime("end_time").map(|at| at.stored);
    let publication_time = clearable_time(args, "publication_time");
    let visibility = args.optional_choice("visibility", &VISIBILITIES);
    let proposal_start_time = clearable_time(args, "proposal_start_time");
    let proposal_end_time = clearable_time(args, "proposal_end_time");
    let allow_facilitator_session_edit = clearable_flag(args, "allow_facilitator_session_edit");
    let require_session_space = clearable_flag(args, "require_session_space");
    let auto_confirm_sessions = args.optional_flag("auto_confirm_sessions");
    let use_session_cover_placeholders = args.optional_flag("use_session_cover_placeholders");
    let use_participants_label = args.optional_flag("use_participants_label");
    let parley_enabled = clearable_flag(args, "parley_enabled");
    EventPatch {
        name,
        slug,
        description,
        address,
        start_time,
        end_time,
        visibility,
        auto_confirm_sessions,
        use_session_cover_placeholders,
        use_participants_label,
        publication_time,
        proposal_start_time,
        proposal_end_time,
        allow_facilitator_session_edit,
        require_session_space,
        parley_enabled,
        cover_image: None,
        logo: None,
    }
}

const fn is_empty(patch: &EventPatch) -> bool {
    patch.name.is_none()
        && patch.slug.is_none()
        && patch.description.is_none()
        && patch.address.is_none()
        && patch.start_time.is_none()
        && patch.end_time.is_none()
        && patch.visibility.is_none()
        && patch.auto_confirm_sessions.is_none()
        && patch.use_session_cover_placeholders.is_none()
        && patch.use_participants_label.is_none()
        && matches!(patch.publication_time, Change::Keep)
        && matches!(patch.proposal_start_time, Change::Keep)
        && matches!(patch.proposal_end_time, Change::Keep)
        && matches!(patch.allow_facilitator_session_edit, Change::Keep)
        && matches!(patch.require_session_space, Change::Keep)
        && matches!(patch.parley_enabled, Change::Keep)
}

/// Django's `_apply_event_update`: the patch on the token event, answered with the event.
async fn apply(actor: &Actor, patch: &EventPatch) -> Outcome {
    let sphere_id = refuse!(actor.sphere());
    let event = refuse!(token_event(actor).await?);
    if let Err(refused) = patch_event(sphere_id, event.pk, patch).await? {
        return Ok(Err(refusal(&refused, patch.slug.as_deref())));
    }
    tracing::info!(sphere_id, event_id = event.pk, "event settings saved over MCP");
    let saved = refuse!(token_event(actor).await?);
    Ok(Ok(event_json(sphere_id, saved).await?))
}

/// Django's `OrganizerUpdateEventTool`.
pub(super) async fn update_event(actor: &Actor, mut args: Args) -> Outcome {
    let patch = read_event_patch(&mut args);
    refuse!(args.finish());
    if is_empty(&patch) {
        return Ok(Err(ToolError::Message(
            "Provide at least one field to update".to_owned(),
        )));
    }
    apply(actor, &patch).await
}

/// Django's `ImageUploadInput`: the file's name and its base64 content.
pub(super) fn read_upload(args: &mut Args) -> (String, String) {
    let filename = args.name("filename", true).unwrap_or_default();
    (filename, args.string("content_base64"))
}

/// Django's `OrganizerSetEventImageTool`.
pub(super) async fn set_event_image(actor: &Actor, mut args: Args) -> Outcome {
    let (filename, content) = read_upload(&mut args);
    let kind = args.choice("kind", &IMAGE_KINDS);
    refuse!(args.finish());
    let check = if kind == "cover" {
        uploads::check_image
    } else {
        uploads::check_logo
    };
    let bytes = refuse!(upload::decode(&content, check, TOOL_LOCALE));
    let sphere_id = refuse!(actor.sphere());
    refuse!(token_event(actor).await?);
    let stored = upload::store("events", &filename, &bytes).await?;
    tracing::info!(sphere_id, kind, "event image set over MCP");
    let patch = if kind == "cover" {
        EventPatch {
            cover_image: Some(stored),
            ..EventPatch::default()
        }
    } else {
        EventPatch {
            logo: Some(stored),
            ..EventPatch::default()
        }
    };
    apply(actor, &patch).await
}

/// The sphere as Django's `SpherePanelService.read` gives it.
async fn sphere_json(sphere_id: i64) -> Outcome {
    let sphere = refuse!(sphere_row(sphere_id).await?.ok_or(ToolError::NotFound));
    Ok(Ok(pretty(&sphere.view())))
}

/// Django's `OrganizerUpdateSphereSettingsTool`.
pub(super) async fn update_sphere_settings(actor: &Actor, mut args: Args) -> Outcome {
    const SETTINGS: [&str; 8] = [
        "allow_facilitator_session_edit",
        "require_session_space",
        "event_cover_buttons_at_bottom",
        "visibility",
        "encounters_policy",
        "parley_enabled",
        "parley_organizers_enabled",
        "parley_events_enabled",
    ];
    let provided = SETTINGS.iter().filter(|field| args.sent(field)).count();
    let patch = SpherePatch {
        allow_facilitator_session_edit: args.optional_flag("allow_facilitator_session_edit"),
        require_session_space: args.optional_flag("require_session_space"),
        event_cover_buttons_at_bottom: args.optional_flag("event_cover_buttons_at_bottom"),
        visibility: args.optional_choice("visibility", &SPHERE_VISIBILITIES),
        encounters_policy: args.optional_choice("encounters_policy", &ENCOUNTER_POLICIES),
        parley_enabled: args.optional_flag("parley_enabled"),
        parley_organizers_enabled: args.optional_flag("parley_organizers_enabled"),
        parley_events_enabled: args.optional_flag("parley_events_enabled"),
        logo: None,
    };
    let confirmed = args.flag("confirmed_encounters_disable", false);
    refuse!(args.finish());
    if provided == 0 {
        return Ok(Err(ToolError::Message(
            "Provide at least one sphere setting to update".to_owned(),
        )));
    }
    let changes = [
        patch.allow_facilitator_session_edit.is_some(),
        patch.require_session_space.is_some(),
        patch.event_cover_buttons_at_bottom.is_some(),
        patch.visibility.is_some(),
        patch.encounters_policy.is_some(),
        patch.parley_enabled.is_some(),
        patch.parley_organizers_enabled.is_some(),
        patch.parley_events_enabled.is_some(),
    ]
    .into_iter()
    .filter(|changed| *changed)
    .count();
    if changes < provided {
        return Ok(Err(ToolError::Message(
            "Omit unchanged settings instead of passing null".to_owned(),
        )));
    }
    let sphere_id = refuse!(actor.sphere());
    let current = refuse!(sphere_row(sphere_id).await?.ok_or(ToolError::NotFound));
    if sphere_settings::needs_confirmation(
        sphere_id,
        current.encounters_policy(),
        patch.encounters_policy.as_deref(),
        confirmed,
    )
    .await?
    {
        return Ok(Err(ToolError::Message(
            "This sphere has encounters. Retry with confirmed_encounters_disable=true to hide them.".to_owned(),
        )));
    }
    sphere_settings::save(sphere_id, &patch).await?;
    tracing::info!(sphere_id, "sphere settings saved over MCP");
    sphere_json(sphere_id).await
}

/// Django's `OrganizerSetSphereLogoTool`.
pub(super) async fn set_sphere_logo(actor: &Actor, mut args: Args) -> Outcome {
    let (filename, content) = read_upload(&mut args);
    refuse!(args.finish());
    let sphere_id = refuse!(actor.sphere());
    let bytes = refuse!(upload::decode(&content, uploads::check_logo, TOOL_LOCALE));
    let logo = upload::store("spheres", &filename, &bytes).await?;
    sphere_settings::save(
        sphere_id,
        &SpherePatch {
            logo: Some(logo),
            ..SpherePatch::default()
        },
    )
    .await?;
    tracing::info!(sphere_id, "sphere logo set over MCP");
    sphere_json(sphere_id).await
}

/// Django's `OrganizerCreateEventTool`.
pub(super) async fn create_event(actor: &Actor, mut args: Args) -> Outcome {
    let name = args.name("name", true).unwrap_or_default();
    let slug = slug(&mut args, true).unwrap_or_default();
    let description = args.string_or("description", "");
    let start = args.datetime("start_time");
    let end = args.datetime("end_time");
    let publication = args.optional_datetime("publication_time");
    let auto_confirm = args.flag("auto_confirm_sessions", false);
    args.forbid_extra(&CREATE_EVENT_FIELDS);
    refuse!(args.finish());
    let new = NewEvent {
        name,
        slug,
        description,
        start: start.stored,
        end: end.stored,
        publication: publication.map(|at| at.stored),
        auto_confirm,
        based_on: None,
    };
    if let Some(refused) = dates_refusal(&new.start, &new.end, new.publication.as_deref()) {
        return Ok(Err(refusal(&refused, Some(&new.slug))));
    }
    let sphere_id = refuse!(actor.sphere());
    if sphere_row(sphere_id).await?.is_none() {
        return Ok(Err(ToolError::NotFound));
    }
    if slug_taken(sphere_id, &new.slug).await? {
        return Ok(Err(refusal(&EventRefusal::SlugTaken, Some(&new.slug))));
    }
    let event_id = panel_event_create::create(sphere_id, &new, TOOL_LOCALE.t("Main room")).await?;
    let event = refuse!(
        event_in_sphere(sphere_id, Some(event_id), "")
            .await?
            .ok_or(ToolError::NotFound)
    );
    Ok(Ok(pretty(&event_view(&event))))
}
