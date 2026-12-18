//! The panel's event settings, General tab (Django's `EventSettingsPageView`): name, slug,
//! description, address, the cover image and logo, and the per-event overrides of the
//! sphere's defaults.
//! sphere's defaults, the event chat among them: closing it takes back every pass on the
//! sphere in the same transaction (`parley_push::revoke_sphere`).

use crate::write;
use laravel::db;
use laravel::http::{Redirect, UploadedFile};
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::validation::InvalidInput;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::{Context, parse_stored};
use crate::http::handlers::panel_cover_designs;
use crate::http::panel::{Choice, Panel, panel};
use crate::stamp::Stamp;
use crate::uploads;

const NAME_MAX_LENGTH: usize = 255;
const SLUG_MAX_LENGTH: usize = 50;
const ADDRESS_MAX_LENGTH: usize = 255;
const MAX_ADDRESS_LINES: usize = 2;
const COVER_ACCEPT: &str = "image/jpeg,image/png,image/webp,image/avif";
const LOGO_ACCEPT: &str = "image/jpeg,image/png,image/webp,image/avif,image/svg+xml";

#[derive(Serialize, TS, db::FromRow)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "EventSettings")]
struct SettingsRow {
    name: String,
    slug: String,
    description: String,
    address: String,
    cover_image: String,
    cover_image_original_name: String,
    logo: String,
    logo_original_name: String,
    allow_facilitator_session_edit: Option<bool>,
    require_session_space: Option<bool>,
    auto_confirm_sessions: bool,
    use_session_cover_placeholders: bool,
    use_participants_label: bool,
    parley_enabled: Option<bool>,
    #[serde(skip)]
    start_time: Stamp,
    #[serde(skip)]
    end_time: Stamp,
    #[serde(skip)]
    visibility: String,
    #[serde(skip)]
    publication_time: Option<Stamp>,
}

#[derive(db::FromRow)]
struct SphereDefaults {
    allow_facilitator_session_edit: bool,
    require_session_space: bool,
    parley_events_enabled: bool,
}

/// Django's `_follow_sphere_choices`: the empty choice names what the sphere decides now.
fn override_choices(panel: &Panel, inherited: &str, on: &str, off: &str) -> Vec<Choice> {
    let follow = panel
        .t("Use sphere default (currently: {})")
        .replace("{}", &panel.t(inherited));
    vec![
        Choice {
            value: String::new(),
            label: follow,
        },
        Choice {
            value: "true".to_owned(),
            label: panel.t(on),
        },
        Choice {
            value: "false".to_owned(),
            label: panel.t(off),
        },
    ]
}

/// Django's `PublicationChoice`: who sees the event, and from when.
#[derive(Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub(crate) enum Publication {
    LinkOnly,
    PublicNow,
    Scheduled,
}

impl Publication {
    const ALL: [Self; 3] = [Self::LinkOnly, Self::PublicNow, Self::Scheduled];

    const fn label(self) -> &'static str {
        match self {
            Self::LinkOnly => "Link only: anyone with the link can open it; never listed or announced",
            Self::PublicNow => "Public now: listed and announced to followers",
            Self::Scheduled => "Publish at a set time: listed and announced from then",
        }
    }

    const fn value(self) -> &'static str {
        match self {
            Self::LinkOnly => "link_only",
            Self::PublicNow => "public_now",
            Self::Scheduled => "scheduled",
        }
    }

    fn parse(value: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|choice| choice.value() == value)
    }

    /// Django's `EventDTO.publication_choice`: the choice that describes the event now.
    fn of(visibility: &str, publication_time: Option<&str>, now: &Stamp) -> Self {
        if visibility == UNLISTED {
            return Self::LinkOnly;
        }
        match publication_time {
            Some(published) if parse_stored(published) <= parse_stored(now) => Self::PublicNow,
            _ => Self::Scheduled,
        }
    }
}

const UNLISTED: &str = "unlisted";
const PUBLIC: &str = "public";

const COVER: (&str, &str) = ("cover_image", "events");
const LOGO: (&str, &str) = ("logo", "events");

pub(crate) fn media_url(stored: &str) -> Option<String> {
    (!stored.is_empty()).then(|| uploads::url(stored))
}

pub(crate) async fn show(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let event_id = panel.event.id;
    let settings: Option<SettingsRow> = db::query!(
        "SELECT name, slug, description, address, cover_image, cover_image_original_name, logo,
                logo_original_name, allow_facilitator_session_edit, require_session_space,
                auto_confirm_sessions, use_session_cover_placeholders, use_participants_label,
                parley_enabled, start_time, end_time, visibility, publication_time
         FROM event WHERE id = {event_id}"
    )
    .select_one_as()
    .await?;
    let settings = settings.ok_or_else(|| laravel::abort(404))?;
    let sphere_id = panel.context.sphere.id;
    let defaults: Option<SphereDefaults> = db::query!(
        "SELECT allow_facilitator_session_edit, require_session_space, parley_events_enabled
           FROM sphere WHERE id = {sphere_id}"
    )
    .select_one_as()
    .await?;
    let defaults = defaults.ok_or_else(|| laravel::abort(404))?;
    let edit_choices = override_choices(
        &panel,
        if defaults.allow_facilitator_session_edit {
            "allowed"
        } else {
            "disallowed"
        },
        "Allow",
        "Disallow",
    );
    let space_choices = override_choices(
        &panel,
        if defaults.require_session_space {
            "required"
        } else {
            "optional"
        },
        "Required",
        "Optional",
    );
    let chat_default = defaults.parley_events_enabled;
    let cover_url = media_url(&settings.cover_image);
    let logo_url = media_url(&settings.logo);
    let start_time = panel.context.local_input(&settings.start_time);
    let end_time = panel.context.local_input(&settings.end_time);
    let now = panel.context.now_stored();
    let publication = Publication::of(&settings.visibility, settings.publication_time.as_deref(), &now);
    let publication_time = settings
        .publication_time
        .as_deref()
        .map_or_else(String::new, |stored| panel.context.local_input(stored));
    let publication_choices: Vec<Choice> = Publication::ALL
        .into_iter()
        .map(|choice| Choice {
            value: choice.value().to_owned(),
            label: panel.t(choice.label()),
        })
        .collect();
    panel.set_title("Event Settings");
    let deletion = crate::http::handlers::panel_event_deletion::ballot(&panel).await?;
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render(
        "Panel/EventSettings",
        props! {
            shell, chrome, settings, deletion,
            startTime => start_time, endTime => end_time,
            publication, publicationTime => publication_time, publicationChoices => publication_choices,
            coverUrl => cover_url, logoUrl => logo_url,
            editChoices => edit_choices, spaceChoices => space_choices, chatDefault => chat_default,
            coverAccept => COVER_ACCEPT, logoAccept => LOGO_ACCEPT,
        },
    )
    .into_response())
}

/// NOTE: read through `request.validate()`, the only reader that carries uploaded files;
/// `panel!` has already checked who may submit it.
#[derive(serde::Deserialize, laravel::validation::Validate)]
#[validate(anyone)]
pub(crate) struct SettingsInput {
    name: Option<String>,
    slug: Option<String>,
    description: Option<String>,
    address: Option<String>,
    allow_facilitator_session_edit: Option<String>,
    require_session_space: Option<String>,
    auto_confirm_sessions: Option<String>,
    use_session_cover_placeholders: Option<String>,
    use_participants_label: Option<String>,
    parley_enabled: Option<String>,
    start_time: Option<String>,
    end_time: Option<String>,
    publication: Option<String>,
    publication_time: Option<String>,
    cover_image: Option<UploadedFile>,
    #[serde(rename = "cover_image-clear")]
    cover_image_clear: Option<String>,
    logo: Option<UploadedFile>,
    #[serde(rename = "logo-clear")]
    logo_clear: Option<String>,
    cover_design: Option<String>,
    cover_design_assets: Option<Vec<UploadedFile>>,
}

/// Django's `MAX_DESIGN_LENGTH` and `MAX_DESIGN_IMAGES`.
const MAX_DESIGN_LENGTH: usize = 20_000;
const MAX_DESIGN_IMAGES: usize = 7;
const UNREADABLE_DESIGN: &str = "The cover design could not be read. Open the designer and use the cover again.";

/// A design as posted and checked: its JSON and its images, in order.
struct PostedDesign {
    raw: String,
    assets: Vec<(Vec<u8>, String)>,
}

/// Django's `_design_draft` and `CoverDesignRepository.create`: a design is kept only
/// beside the new cover it made.
async fn keep_design(
    event_id: i64,
    design: Option<PostedDesign>,
    cover: Option<&UploadedFile>,
    (cover_name, now): (&str, &Stamp),
) -> laravel::Result<()> {
    let (Some(PostedDesign { raw, assets }), Some(file)) = (design, cover) else {
        return Ok(());
    };
    let preview = file.bytes().await.map_err(|error| {
        tracing::warn!(%error, "cover upload unreadable for its design");
        laravel::abort(400)
    })?;
    let draft = panel_cover_designs::Draft {
        raw,
        preview,
        preview_name: cover_name.to_owned(),
        assets,
    };
    let design_id = panel_cover_designs::keep(event_id, draft, now).await?;
    crate::note!(event_id, design_id, "cover design kept with the event");
    Ok(())
}

/// Django's `clean_cover_design` and `clean_cover_design_assets`: the design posted beside
/// the cover, its images checked, every image it names present when a new cover came with
/// it. Errors land on the cover, where the fix (making it again) happens.
async fn clean_design(
    panel: &Panel,
    input: &SettingsInput,
    errors: &mut InvalidInput,
) -> laravel::Result<Option<PostedDesign>> {
    let raw = input.cover_design.as_deref().unwrap_or_default().trim().to_owned();
    if raw.is_empty() {
        return Ok(None);
    }
    let Some(design) = (raw.chars().count() <= MAX_DESIGN_LENGTH)
        .then(|| panel_cover_designs::readable(&raw))
        .flatten()
    else {
        errors.add("cover_image", panel.t(UNREADABLE_DESIGN));
        return Ok(None);
    };
    let uploads_in = input.cover_design_assets.as_deref().unwrap_or_default();
    if uploads_in.len() > MAX_DESIGN_IMAGES {
        errors.add("cover_image", panel.t(UNREADABLE_DESIGN));
        return Ok(None);
    }
    let mut images = Vec::with_capacity(uploads_in.len());
    for file in uploads_in {
        let bytes = file.bytes().await.map_err(|error| {
            tracing::warn!(%error, "cover design image unreadable");
            laravel::abort(400)
        })?;
        if let Err(problem) = uploads::check_image(&bytes) {
            errors.add("cover_image", uploads::problem(panel.context.locale, problem));
            return Ok(None);
        }
        images.push((bytes, file.client_name().chars().take(255).collect()));
    }
    if input.cover_image.is_some() && images.len() != design.asset_positions().len() {
        errors.add("cover_image", panel.t(UNREADABLE_DESIGN));
        return Ok(None);
    }
    Ok(Some(PostedDesign { raw, assets: images }))
}

pub(crate) fn checked(value: Option<&str>) -> bool {
    matches!(value, Some("on" | "1" | "true"))
}

/// Django's `_choice_to_override`: empty follows the sphere.
fn override_value(panel: &Panel, errors: &mut InvalidInput, field: &str, value: Option<&str>) -> Option<bool> {
    match value.unwrap_or_default() {
        "" => None,
        "true" => Some(true),
        "false" => Some(false),
        other => {
            let message = panel
                .t("Select a valid choice. %(value)s is not one of the available choices.")
                .replace("%(value)s", other);
            errors.add(field, message);
            None
        }
    }
}

pub(crate) fn too_long(context: &Context, limit: usize, length: usize) -> String {
    context
        .locale
        .t("Ensure this value has at most %(limit_value)d characters (it has %(show_value)d).")
        .replace("%(limit_value)d", &limit.to_string())
        .replace("%(show_value)d", &length.to_string())
}

pub(crate) fn clean_name(context: &Context, errors: &mut InvalidInput, value: Option<&str>) -> String {
    let name = value.unwrap_or_default().trim().to_owned();
    if name.is_empty() {
        errors.add("name", context.locale.t("Event name is required."));
    } else if name.chars().count() > NAME_MAX_LENGTH {
        errors.add("name", context.locale.t("Event name is too long (max 255 characters)."));
    }
    name
}

/// Django's `SlugField`: letters, digits, hyphens and underscores, at most 50.
pub(crate) fn clean_slug(context: &Context, errors: &mut InvalidInput, value: Option<&str>) -> String {
    let slug = value.unwrap_or_default().trim().to_owned();
    let length = slug.chars().count();
    if slug.is_empty() {
        errors.add("slug", context.locale.t("Event slug is required."));
    } else if !slug
        .chars()
        .all(|letter| letter.is_ascii_alphanumeric() || matches!(letter, '-' | '_'))
    {
        errors.add(
            "slug",
            context
                .locale
                .t("Enter a valid “slug” consisting of letters, numbers, underscores or hyphens."),
        );
    } else if length > SLUG_MAX_LENGTH {
        errors.add("slug", too_long(context, SLUG_MAX_LENGTH, length));
    }
    slug
}

/// Django's `clean_address`: blank lines dropped, each line trimmed, at most two.
fn clean_address(panel: &Panel, errors: &mut InvalidInput, value: Option<&str>) -> String {
    let kept: Vec<&str> = value
        .unwrap_or_default()
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect();
    let address = kept.join("\n");
    let length = address.chars().count();
    if kept.len() > MAX_ADDRESS_LINES {
        errors.add("address", panel.t("An address can have at most two lines."));
    } else if length > ADDRESS_MAX_LENGTH {
        errors.add("address", too_long(&panel.context, ADDRESS_MAX_LENGTH, length));
    }
    address
}

/// The file to store for one upload field: a checked upload, `""` to remove the stored
/// one, or `None` to keep it.
pub(crate) async fn file_change(
    panel: &Panel,
    errors: &mut InvalidInput,
    (field, folder): (&str, &str),
    upload: (Option<&UploadedFile>, bool),
    check: fn(&[u8]) -> Result<(), &'static str>,
) -> laravel::Result<Option<(String, String)>> {
    let (file, clear) = upload;
    if let Some(file) = file {
        let bytes = file.bytes().await.map_err(|error| {
            tracing::warn!(%error, field, "event settings upload unreadable");
            laravel::abort(400)
        })?;
        if let Err(problem) = check(&bytes) {
            errors.add(field, uploads::problem(panel.context.locale, problem));
            return Ok(None);
        }
        let name = file.client_name().chars().take(255).collect::<String>();
        return Ok(Some((uploads::store(folder, &name, &bytes).await?, name)));
    }
    Ok(clear.then(|| (String::new(), String::new())))
}

struct Cleaned {
    name: String,
    slug: String,
    description: String,
    address: String,
    allow_edit: Option<bool>,
    require_space: Option<bool>,
    chat: Option<bool>,
    dates: Option<(Stamp, Stamp)>,
}

/// Django's required `DateTimeField` pair, then `EventDatesInvalidError`: the end after the start.
fn clean_dates(panel: &Panel, errors: &mut InvalidInput, input: &SettingsInput) -> Option<(Stamp, Stamp)> {
    let mut read = |field: &str, value: Option<&str>| {
        let value = value.unwrap_or_default();
        let stored = panel.context.stored_from_input(value);
        if stored.is_none() {
            let message = if value.trim().is_empty() {
                "This field is required."
            } else {
                "Enter a valid date/time."
            };
            errors.add(field, panel.t(message));
        }
        stored
    };
    let start = read("start_time", input.start_time.as_deref());
    let end = read("end_time", input.end_time.as_deref());
    let (start, end) = (start?, end?);
    if end <= start {
        errors.add("end_time", panel.t("End time must be after start time."));
        return None;
    }
    Some((start, end))
}

fn clean(panel: &Panel, input: &SettingsInput, errors: &mut InvalidInput) -> Cleaned {
    Cleaned {
        name: clean_name(&panel.context, errors, input.name.as_deref()),
        slug: clean_slug(&panel.context, errors, input.slug.as_deref()),
        description: input.description.clone().unwrap_or_default(),
        address: clean_address(panel, errors, input.address.as_deref()),
        allow_edit: override_value(
            panel,
            errors,
            "allow_facilitator_session_edit",
            input.allow_facilitator_session_edit.as_deref(),
        ),
        require_space: override_value(
            panel,
            errors,
            "require_session_space",
            input.require_session_space.as_deref(),
        ),
        chat: override_value(panel, errors, "parley_enabled", input.parley_enabled.as_deref()),
        dates: clean_dates(panel, errors, input),
    }
}

#[derive(db::FromRow)]
struct StoredPublication {
    visibility: String,
    publication_time: Option<Stamp>,
    parley_enabled: Option<bool>,
}

/// Django's `resolve_publication`: the visibility and publication time to store. Only
/// "Publish at" reads the time from the form; the other two keep the stored one, held to
/// the start, and an event going public now is published now unless it already is.
fn resolve_publication(
    panel: &Panel,
    input: &SettingsInput,
    stored: &StoredPublication,
    start_time: &str,
    errors: &mut InvalidInput,
) -> (String, Option<String>) {
    let now = panel.context.now_stored();
    let earlier = |time: &str, other: &str| {
        if parse_stored(time) <= parse_stored(other) {
            time.to_owned()
        } else {
            other.to_owned()
        }
    };
    let kept = stored.publication_time.as_deref().map(|time| earlier(time, start_time));
    let Some(choice) = input.publication.as_deref().and_then(Publication::parse) else {
        errors.add("publication", panel.t("Select a valid choice."));
        return (
            stored.visibility.clone(),
            stored.publication_time.clone().map(Stamp::into_string),
        );
    };
    match choice {
        Publication::LinkOnly => (UNLISTED.to_owned(), kept),
        Publication::PublicNow => {
            let published =
                Publication::of(&stored.visibility, stored.publication_time.as_deref(), &now) == Publication::PublicNow;
            let time = if published {
                kept
            } else {
                Some(earlier(&now, start_time))
            };
            (PUBLIC.to_owned(), time)
        }
        Publication::Scheduled => {
            let raw = input.publication_time.as_deref().unwrap_or_default();
            if raw.trim().is_empty() {
                return (PUBLIC.to_owned(), None);
            }
            let Some(chosen) = panel.context.stored_from_input(raw) else {
                errors.add("publication_time", panel.t("Enter a valid date/time."));
                return (PUBLIC.to_owned(), None);
            };
            if parse_stored(&chosen) > parse_stored(start_time) {
                errors.add(
                    "publication_time",
                    panel.t("Publication time must not be after start time."),
                );
            }
            (PUBLIC.to_owned(), Some(chosen.into_string()))
        }
    }
}

/// A nullable setting in a patch: left as it is, or set (`None` clears it).
#[derive(Clone, Default)]
pub(crate) enum Change<T> {
    #[default]
    Keep,
    To(Option<T>),
}

impl<T: Clone> Change<T> {
    /// Whether the patch sets it, and what to (`None` when it does not).
    fn split(&self) -> (bool, Option<T>) {
        match self {
            Self::Keep => (false, None),
            Self::To(value) => (true, value.clone()),
        }
    }

    fn or(&self, current: Option<T>) -> Option<T> {
        match self {
            Self::Keep => current,
            Self::To(value) => value.clone(),
        }
    }
}

/// Django's `EventUpdateData` as a patch: `None` and `Change::Keep` keep a setting.
#[derive(Default)]
pub(crate) struct EventPatch {
    pub(crate) name: Option<String>,
    pub(crate) slug: Option<String>,
    pub(crate) description: Option<String>,
    pub(crate) address: Option<String>,
    pub(crate) start_time: Option<Stamp>,
    pub(crate) end_time: Option<Stamp>,
    pub(crate) visibility: Option<String>,
    pub(crate) auto_confirm_sessions: Option<bool>,
    pub(crate) use_session_cover_placeholders: Option<bool>,
    pub(crate) use_participants_label: Option<bool>,
    pub(crate) publication_time: Change<Stamp>,
    pub(crate) proposal_start_time: Change<Stamp>,
    pub(crate) proposal_end_time: Change<Stamp>,
    pub(crate) allow_facilitator_session_edit: Change<bool>,
    pub(crate) require_session_space: Change<bool>,
    pub(crate) parley_enabled: Change<bool>,
    // NOTE: a new image's stored path and original name.
    pub(crate) cover_image: Option<(String, String)>,
    pub(crate) logo: Option<(String, String)>,
}

/// Django's `EventDatesInvalidError`, `EventPublicationInvalidError` and
/// `EventSlugConflictError`.
pub(crate) enum EventRefusal {
    Dates,
    Publication,
    SlugTaken,
}

#[derive(db::FromRow)]
struct PatchedRow {
    start_time: Stamp,
    end_time: Stamp,
    publication_time: Option<Stamp>,
    parley_enabled: Option<bool>,
    slug: String,
}

/// Django's `event_chat_may_close`: following the sphere (`None`) can go either way; turning
/// a chat on needs no revocation.
const fn event_chat_may_close(was: Option<bool>, becomes: Option<bool>) -> bool {
    let changed = !matches!(
        (was, becomes),
        (None, None) | (Some(true), Some(true)) | (Some(false), Some(false))
    );
    changed && !matches!(becomes, Some(true)) && !matches!(was, Some(false))
}

/// Django's `check_event_dates`: the end after the start, publication not after the start.
pub(crate) fn dates_refusal(start: &str, end: &str, publication: Option<&str>) -> Option<EventRefusal> {
    let (opens, closes) = (parse_stored(start), parse_stored(end));
    if closes <= opens {
        return Some(EventRefusal::Dates);
    }
    publication
        .and_then(parse_stored)
        .is_some_and(|published| opens.is_some_and(|opening| published > opening))
        .then_some(EventRefusal::Publication)
}

/// What `patch_event` refuses before writing: dates the table would refuse, a slug another
/// of the sphere's events holds.
async fn patch_refusal(
    sphere_id: i64,
    event_id: i64,
    current: &PatchedRow,
    patch: &EventPatch,
) -> laravel::Result<Option<EventRefusal>> {
    let start = patch.start_time.as_deref().unwrap_or(&current.start_time);
    let end = patch.end_time.as_deref().unwrap_or(&current.end_time);
    let publication = patch.publication_time.or(current.publication_time.clone());
    if let Some(refused) = dates_refusal(start, end, publication.as_deref()) {
        return Ok(Some(refused));
    }
    let Some(slug) = patch.slug.as_deref().filter(|slug| *slug != current.slug) else {
        return Ok(None);
    };
    let taken =
        db::query!("SELECT COUNT(*) FROM event WHERE sphere_id = {sphere_id} AND slug = {slug} AND id != {event_id}")
            .scalar::<i64>()
            .await?
            .unwrap_or(0);
    Ok((taken > 0).then_some(EventRefusal::SlugTaken))
}

/// Django's `EventSettingsService.update_general`: the dates checked as the table's
/// constraints would, the slug against the sphere's other events, the patch written, and the
/// passes a closed event chat takes back queued in the same transaction.
pub(crate) async fn patch_event(
    sphere_id: i64,
    event_id: i64,
    patch: &EventPatch,
) -> laravel::Result<Result<(), EventRefusal>> {
    let current: PatchedRow = db::query!(
        "SELECT start_time, end_time, publication_time, parley_enabled, slug FROM event
          WHERE id = {event_id} AND sphere_id = {sphere_id} AND deleted_at IS NULL"
    )
    .select_one_as()
    .await?
    .or_abort(404)?;
    if let Some(refused) = patch_refusal(sphere_id, event_id, &current, patch).await? {
        return Ok(Err(refused));
    }
    let EventPatch {
        name,
        slug,
        description,
        address,
        start_time,
        end_time,
        visibility,
        auto_confirm_sessions: auto_confirm,
        use_session_cover_placeholders: placeholders,
        use_participants_label: participants,
        ..
    } = patch;
    let (sets_publication, publication_time) = patch.publication_time.split();
    let (sets_opens, opens) = patch.proposal_start_time.split();
    let (sets_closes, closes) = patch.proposal_end_time.split();
    let (sets_edit, allow_edit) = patch.allow_facilitator_session_edit.split();
    let (sets_space, require_space) = patch.require_session_space.split();
    let (sets_chat, chat) = patch.parley_enabled.split();
    let (replaces_cover, (cover_path, cover_name)) = (
        patch.cover_image.is_some(),
        patch.cover_image.clone().unwrap_or_default(),
    );
    let (replaces_logo, (logo_path, logo_name)) = (patch.logo.is_some(), patch.logo.clone().unwrap_or_default());
    let closes_chat = sets_chat && event_chat_may_close(current.parley_enabled, chat);
    write::transaction(async |_tx| {
        db::query!(
            "UPDATE event SET name = COALESCE({name}, name), slug = COALESCE({slug}, slug),
                 description = COALESCE({description}, description), address = COALESCE({address}, address),
                 start_time = COALESCE({start_time}, start_time), end_time = COALESCE({end_time}, end_time),
                 visibility = COALESCE({visibility}, visibility),
                 auto_confirm_sessions = COALESCE({auto_confirm}, auto_confirm_sessions),
                 use_session_cover_placeholders = COALESCE({placeholders}, use_session_cover_placeholders),
                 use_participants_label = COALESCE({participants}, use_participants_label),
                 publication_time = CASE WHEN {sets_publication} THEN {publication_time} ELSE publication_time END,
                 proposal_start_time = CASE WHEN {sets_opens} THEN {opens} ELSE proposal_start_time END,
                 proposal_end_time = CASE WHEN {sets_closes} THEN {closes} ELSE proposal_end_time END,
                 allow_facilitator_session_edit =
                     CASE WHEN {sets_edit} THEN {allow_edit} ELSE allow_facilitator_session_edit END,
                 require_session_space = CASE WHEN {sets_space} THEN {require_space} ELSE require_session_space END,
                 parley_enabled = CASE WHEN {sets_chat} THEN {chat} ELSE parley_enabled END,
                 cover_image = CASE WHEN {replaces_cover} THEN {cover_path} ELSE cover_image END,
                 cover_image_original_name =
                     CASE WHEN {replaces_cover} THEN {cover_name} ELSE cover_image_original_name END,
                 logo = CASE WHEN {replaces_logo} THEN {logo_path} ELSE logo END,
                 logo_original_name = CASE WHEN {replaces_logo} THEN {logo_name} ELSE logo_original_name END
             WHERE id = {event_id} AND sphere_id = {sphere_id}"
        )
        .update()
        .await?;
        if closes_chat {
            crate::note!(event_id, to = ?chat, "parley event chat changed");
            crate::parley_push::revoke_sphere(sphere_id).await?;
        }
        Ok(())
    })
    .await?;
    Ok(Ok(()))
}

/// Django's unique `(sphere, slug)`: another event of the sphere already has this address.
async fn slug_taken(sphere_id: i64, event_id: i64, slug: &str) -> laravel::Result<bool> {
    let others =
        db::query!("SELECT COUNT(*) FROM event WHERE sphere_id = {sphere_id} AND slug = {slug} AND id != {event_id}")
            .scalar::<i64>()
            .await?;
    Ok(others.unwrap_or(0) > 0)
}

async fn stored_publication(event_id: i64) -> laravel::Result<StoredPublication> {
    let stored: Option<StoredPublication> =
        db::query!("SELECT visibility, publication_time, parley_enabled FROM event WHERE id = {event_id}")
            .select_one_as()
            .await?;
    stored.ok_or_else(|| laravel::abort(404))
}

/// What a settings save uploads, checked and stored: a new cover, a new logo, and the design
/// the cover was drawn from.
struct Files {
    cover: Option<(String, String)>,
    logo: Option<(String, String)>,
    design: Option<PostedDesign>,
}

async fn clean_files(panel: &Panel, input: &SettingsInput, errors: &mut InvalidInput) -> laravel::Result<Files> {
    let cover_upload = (input.cover_image.as_ref(), checked(input.cover_image_clear.as_deref()));
    let cover = file_change(panel, errors, COVER, cover_upload, uploads::check_image).await?;
    let logo_upload = (input.logo.as_ref(), checked(input.logo_clear.as_deref()));
    let logo = file_change(panel, errors, LOGO, logo_upload, uploads::check_logo).await?;
    let design = clean_design(panel, input, errors).await?;
    Ok(Files { cover, logo, design })
}

pub(crate) async fn update(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let input: SettingsInput = request.validate().await?;
    let mut errors = InvalidInput::new();
    let cleaned = clean(&panel, &input, &mut errors);
    let (event_id, sphere_id) = (panel.event.id, panel.context.sphere.id);
    let new_slug = cleaned.slug.clone();
    if errors.is_empty() && slug_taken(sphere_id, event_id, &new_slug).await? {
        errors.add("slug", panel.t("An event with this slug already exists."));
    }
    if !errors.is_empty() {
        return Err(errors.into());
    }
    let Files { cover, logo, design } = clean_files(&panel, &input, &mut errors).await?;
    if !errors.is_empty() {
        return Err(errors.into());
    }
    let Cleaned {
        name,
        description,
        address,
        allow_edit,
        require_space,
        chat,
        dates,
        ..
    } = cleaned;
    let (start_time, end_time) = dates.ok_or_else(|| laravel::abort(500))?;
    let stored = stored_publication(event_id).await?;
    let (visibility, publication_time) = resolve_publication(&panel, &input, &stored, &start_time, &mut errors);
    let publication_time = publication_time.as_deref().and_then(parse_stored).map(Stamp::at);
    if !errors.is_empty() {
        return Err(errors.into());
    }
    let auto_confirm = checked(input.auto_confirm_sessions.as_deref());
    let placeholders = checked(input.use_session_cover_placeholders.as_deref());
    let participants = checked(input.use_participants_label.as_deref());
    let (replaces_cover, replaces_logo) = (cover.is_some(), logo.is_some());
    let (cover_path, cover_name) = cover.unwrap_or_default();
    let (logo_path, logo_name) = logo.unwrap_or_default();
    let closes_chat = event_chat_may_close(stored.parley_enabled, chat);
    write::transaction(async |_tx| {
        db::query!(
            "UPDATE event SET name = {name}, slug = {new_slug}, description = {description}, address = {address},
                 allow_facilitator_session_edit = {allow_edit}, require_session_space = {require_space},
                 auto_confirm_sessions = {auto_confirm}, use_session_cover_placeholders = {placeholders},
                 use_participants_label = {participants}, parley_enabled = {chat},
                 start_time = {start_time}, end_time = {end_time},
                 visibility = {visibility}, publication_time = {publication_time},
                 cover_image = CASE WHEN {replaces_cover} THEN {cover_path} ELSE cover_image END,
                 cover_image_original_name = CASE WHEN {replaces_cover} THEN {cover_name} ELSE cover_image_original_name END,
                 logo = CASE WHEN {replaces_logo} THEN {logo_path} ELSE logo END,
                 logo_original_name = CASE WHEN {replaces_logo} THEN {logo_name} ELSE logo_original_name END
             WHERE id = {event_id} AND sphere_id = {sphere_id}"
        )
        .update()
        .await?;
        if closes_chat {
            crate::note!(event_id, to = ?chat, "parley event chat changed");
            crate::parley_push::revoke_sphere(sphere_id).await?;
        }
        Ok(())
    })
    .await?;
    let new_cover = input.cover_image.as_ref().filter(|_| replaces_cover);
    keep_design(event_id, design, new_cover, (&cover_name, &panel.context.now_stored())).await?;
    crate::note!(
        event_id,
        user_id = panel.user_id,
        replaces_cover,
        replaces_logo,
        "event settings saved"
    );
    inertia::flash("success", panel.t("Event settings saved successfully."))?;
    Ok(Redirect::to(format!("/panel/event/{new_slug}/settings/")).into_response())
}
