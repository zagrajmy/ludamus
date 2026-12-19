//! The panel's facilitator pages for an event: Django's `FacilitatorsPageView`, the bin,
//! the detail page, create and edit, and the delete and restore actions. Every write
//! runs in one transaction on Django's tables and leaves the change-log row Django writes.

use crate::write;
use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::validation::InvalidInput;
use serde::Serialize;
use serde_json::Map;
use ts_rs::TS;

use crate::http::context::{Context, stored};
use crate::http::handlers::panel_columns as columns;
use crate::http::handlers::panel_facilitator_fields::{self as personal, Shown};
use crate::http::handlers::panel_facilitator_guild::{self as guilds, GuildMark};
use crate::http::panel::{Choice, Panel, panel, safe_next};
use crate::http::shell::display_name;
use crate::propose_form::{Errors, Input};
use crate::stamp::Stamp;

pub(crate) const ACCREDITATION_TYPES: [(&str, &str); 5] = [
    ("none", "None"),
    ("standard", "Standard"),
    ("guest", "Guest"),
    ("honorary", "Honorary"),
    ("creator", "Program creator"),
];
const DISPLAY_NAME_MAX_LENGTH: usize = 255;
const SLUG_MAX_LENGTH: usize = 50;
const SLUG_ATTEMPTS: usize = 8;
const SLUG_SUFFIX_LENGTH: usize = 5;
const DELETED_LOG_VALUE: &str = "yes";
fn accreditation_choices(context: &Context) -> Vec<Choice> {
    ACCREDITATION_TYPES
        .iter()
        .map(|(value, label)| Choice {
            value: (*value).to_owned(),
            label: context.locale.t(label),
        })
        .collect()
}

fn accreditation_label(context: &Context, value: &str) -> String {
    let label = ACCREDITATION_TYPES
        .iter()
        .find(|(key, _)| *key == value)
        .map_or("None", |(_, label)| label);
    context.locale.t(label)
}

/// Django's `slugify` after `unidecode`: ASCII, lower case, word characters, single dashes.
pub(crate) fn slugify(value: &str) -> String {
    let ascii = value.ascii().to_lowercase();
    let kept: String = ascii
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-' || c.is_whitespace())
        .collect();
    let mut slug = String::new();
    for c in kept.chars() {
        if c == '-' || c.is_whitespace() {
            if !slug.ends_with('-') {
                slug.push('-');
            }
        } else {
            slug.push(c);
        }
    }
    let trimmed = slug.trim_matches('-');
    trimmed
        .chars()
        .take(SLUG_MAX_LENGTH)
        .collect::<String>()
        .trim_matches('-')
        .to_owned()
}

async fn slug_taken(event_id: i64, slug: &str) -> laravel::Result<bool> {
    let found = db::query!("SELECT COUNT(*) FROM facilitator WHERE event_id = {event_id} AND slug = {slug}")
        .scalar::<i64>()
        .await?;
    Ok(found.unwrap_or(0) > 0)
}

/// Django's `unique_slug`: the name's slug, else a random five-character suffix, eight tries.
async fn unique_slug(event_id: i64, name: &str) -> laravel::Result<String> {
    let base = Some(slugify(name))
        .filter(|slug| !slug.is_empty())
        .unwrap_or_else(|| "facilitator".to_owned());
    let mut slug = base.clone();
    for _ in 0..SLUG_ATTEMPTS {
        if !slug_taken(event_id, &slug).await? {
            return Ok(slug);
        }
        let suffix = laravel::str::random(SLUG_SUFFIX_LENGTH).to_lowercase();
        let room = SLUG_MAX_LENGTH.saturating_sub(SLUG_SUFFIX_LENGTH).saturating_sub(1);
        slug = format!(
            "{}-{suffix}",
            base.chars().take(room).collect::<String>().trim_end_matches('-')
        );
    }
    Err(laravel::abort(500))
}

#[derive(Serialize, db::FromRow)]
#[serde(rename_all = "camelCase")]
struct ListRow {
    id: i64,
    slug: String,
    display_name: String,
    linked: bool,
    guild_id: Option<i64>,
    guild_name: Option<String>,
    guild_logo: Option<String>,
    sessions: i64,
    accreditation_type: String,
    organizer_id: Option<i64>,
    organizer_name: Option<String>,
    organizer_email: Option<String>,
    deleted_at: Option<Stamp>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "Facilitator")]
struct ListItem {
    slug: String,
    display_name: String,
    linked: String,
    guild: Option<GuildMark>,
    sessions: i64,
    accreditation_type: String,
    accreditation: String,
    organizer: Option<String>,
    can_step_down: bool,
    is_unassigned: bool,
    deleted_at: Option<String>,
}

fn list_item(panel: &Panel, row: ListRow) -> ListItem {
    let context = &panel.context;
    let is_superuser = context.viewer.as_ref().is_some_and(|viewer| viewer.is_superuser);
    ListItem {
        linked: context.locale.t(if row.linked { "Linked" } else { "None" }),
        accreditation: accreditation_label(context, &row.accreditation_type),
        organizer: row
            .organizer_name
            .as_deref()
            .map(|name| display_name(name, row.organizer_email.as_deref().unwrap_or_default())),
        can_step_down: row.organizer_id.is_some_and(|id| id == panel.user_id || is_superuser),
        is_unassigned: row.organizer_id.is_none(),
        deleted_at: row
            .deleted_at
            .as_deref()
            .and_then(|at| context.local(at))
            .map(|at| crate::dates::render(context.locale, &at, "d.m.Y H:i")),
        slug: row.slug,
        display_name: row.display_name,
        guild: GuildMark::from_columns(row.guild_id, row.guild_name, row.guild_logo),
        sessions: row.sessions,
        accreditation_type: row.accreditation_type,
    }
}

#[laravel::query]
#[derive(Default, Serialize, TS)]
#[ts(export, rename = "FacilitatorFilters")]
pub(crate) struct Filters {
    #[serde(default)]
    search: Option<String>,
    #[serde(default)]
    accreditation: Option<String>,
    #[serde(default)]
    organizer: Option<String>,
}

impl Filters {
    /// Django's `read_discount_query`: the roster page renders one filter, so it reads one.
    pub(crate) fn accreditation_only(self) -> Self {
        Self {
            accreditation: self.accreditation,
            ..Self::default()
        }
    }
}

/// Django's `read_facilitator_query`: the one reader of the list's filters, for the list
/// and its exports alike. Returns the rows and the filters as applied.
async fn filtered(panel: &Panel, filters: &Filters) -> laravel::Result<(Vec<ListRow>, String, String, String)> {
    let event_id = panel.event.id;
    let search = filters.search.clone().unwrap_or_default();
    let pattern = format!("%{search}%");
    let accreditation = filters
        .accreditation
        .clone()
        .filter(|value| ACCREDITATION_TYPES.iter().any(|(key, _)| key == value))
        .unwrap_or_default();
    let organizer = filters
        .organizer
        .clone()
        .filter(|value| value == "mine" || value == "unassigned")
        .unwrap_or_default();
    let user_id = panel.user_id;
    let rows: Vec<ListRow> = db::query!(
        "SELECT f.id AS id, f.slug AS slug, f.display_name AS display_name, f.user_id IS NOT NULL AS linked,
                guild.id AS guild_id, guild.name AS guild_name, guild.logo AS guild_logo,
                (SELECT COUNT(DISTINCT s.id) FROM session_facilitators sf JOIN session s ON s.id = sf.session_id
                 WHERE sf.facilitator_id = f.id AND s.deleted_at IS NULL) AS sessions, f.accreditation_type AS accreditation_type,
                f.organizer_id AS organizer_id, organizer.name AS organizer_name,
                organizer.email AS organizer_email, f.deleted_at AS deleted_at
         FROM facilitator f
         LEFT JOIN \"user\" organizer ON organizer.id = f.organizer_id
         LEFT JOIN \"user\" linked ON linked.id = f.user_id
         LEFT JOIN event fe ON fe.id = f.event_id
         LEFT JOIN guild_membership gm
                ON f.user_id IS NOT NULL AND gm.member_id = f.user_id AND gm.sphere_id = fe.sphere_id
         LEFT JOIN guild ON guild.sphere_id = fe.sphere_id
                AND guild.id = CASE WHEN f.user_id IS NULL THEN f.guild_id ELSE gm.guild_id END
         WHERE f.event_id = {event_id} AND f.deleted_at IS NULL
           AND ({search} = '' OR LOWER(f.display_name) LIKE LOWER({pattern}) OR LOWER(linked.name) LIKE LOWER({pattern}) OR LOWER(linked.email) LIKE LOWER({pattern}))
           AND ({accreditation} = '' OR f.accreditation_type = {accreditation})
           AND ({organizer} = '' OR ({organizer} = 'mine' AND f.organizer_id = {user_id})
                OR ({organizer} = 'unassigned' AND f.organizer_id IS NULL))
         ORDER BY f.display_name, f.id"
    )
    .select_as()
    .await?;
    Ok((rows, search, accreditation, organizer))
}

/// The filtered list's built-in cells by column key, with each facilitator's id.
pub(crate) async fn export_rows(
    panel: &Panel,
    filters: &Filters,
) -> laravel::Result<Vec<crate::http::handlers::panel_export::ExportRow>> {
    let (rows, ..) = filtered(panel, filters).await?;
    Ok(rows
        .into_iter()
        .map(|row| {
            let id = row.id;
            let item = list_item(panel, row);
            let cells = vec![
                ("name", item.display_name),
                ("linked", item.linked),
                ("guild", item.guild.map_or_default(|guild| guild.name)),
                ("sessions", item.sessions.to_string()),
                ("accreditation", item.accreditation),
                ("organizer", item.organizer.unwrap_or_default()),
            ];
            (id, cells)
        })
        .collect())
}

pub(crate) async fn index(
    Params(slug): Params<String>,
    Query(filters): Query<Filters>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let (rows, search, accreditation, organizer) = filtered(&panel, &filters).await?;
    let filters_active = !(search.is_empty() && accreditation.is_empty() && organizer.is_empty());
    let facilitators: Vec<ListItem> = rows.into_iter().map(|row| list_item(&panel, row)).collect();
    panel.set_title("Facilitators");

    let columns = columns::shown(&panel, columns::List::Facilitators).await?;
    let guild_options = guilds::options(&panel).await?;
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    let shown_filters = Filters {
        search: Some(search),
        accreditation: Some(accreditation),
        organizer: Some(organizer),
    };
    Ok(inertia::render(
        "Panel/Facilitators",
        props! {
            shell,
            chrome,
            tab => "list",
            facilitators,
            filters => shown_filters,
            filtersActive => filters_active,
            accreditationTypes => accreditation_choices(&panel.context),
            columns,
            guildOptions => guild_options,
        },
    )
    .into_response())
}

pub(crate) async fn bin(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let event_id = panel.event.id;
    let rows: Vec<ListRow> = db::query!(
        "SELECT f.id AS id, f.slug AS slug, f.display_name AS display_name, f.user_id IS NOT NULL AS linked,
                NULL AS guild_id, NULL AS guild_name, NULL AS guild_logo, 0 AS sessions, f.accreditation_type AS accreditation_type,
                f.organizer_id AS organizer_id, NULL AS organizer_name, NULL AS organizer_email,
                f.deleted_at AS deleted_at
         FROM facilitator f
         WHERE f.event_id = {event_id} AND f.deleted_at IS NOT NULL
         ORDER BY f.deleted_at DESC, f.display_name, f.id"
    )
    .select_as()
    .await?;
    let facilitators: Vec<ListItem> = rows.into_iter().map(|row| list_item(&panel, row)).collect();
    panel.set_title_text(&format!("{} • {}", panel.t("Bin"), panel.t("Facilitators")));

    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render(
        "Panel/Facilitators",
        props! {
            shell,
            chrome,
            tab => "bin",
            facilitators,
            filters => Filters::default(),
            filtersActive => false,
            accreditationTypes => accreditation_choices(&panel.context),
            columns => Vec::<columns::Column>::new(),
            guildOptions => Vec::<GuildMark>::new(),
        },
    )
    .into_response())
}

#[derive(db::FromRow)]
struct FacilitatorRow {
    id: i64,
    slug: String,
    display_name: String,
    accreditation_type: String,
    is_collective: bool,
    internal_comment: String,
    deleted_at: Option<Stamp>,
    linked_name: Option<String>,
    linked_email: Option<String>,
    organizer_name: Option<String>,
    organizer_email: Option<String>,
    guild_id: Option<i64>,
    guild_name: Option<String>,
    guild_logo: Option<String>,
}

async fn facilitator(event_id: i64, slug: &str, include_deleted: bool) -> laravel::Result<Option<FacilitatorRow>> {
    db::query!(
        "SELECT f.id AS id, f.slug AS slug, f.display_name AS display_name,
                f.accreditation_type AS accreditation_type, f.is_collective AS is_collective,
                f.internal_comment AS internal_comment, f.deleted_at AS deleted_at,
                linked.name AS linked_name, linked.email AS linked_email,
                organizer.name AS organizer_name, organizer.email AS organizer_email,
                guild.id AS guild_id, guild.name AS guild_name, guild.logo AS guild_logo
         FROM facilitator f
         LEFT JOIN \"user\" linked ON linked.id = f.user_id AND linked.is_active = TRUE
         LEFT JOIN \"user\" organizer ON organizer.id = f.organizer_id
         LEFT JOIN event fe ON fe.id = f.event_id
         LEFT JOIN guild_membership gm
                ON f.user_id IS NOT NULL AND gm.member_id = f.user_id AND gm.sphere_id = fe.sphere_id
         LEFT JOIN guild ON guild.sphere_id = fe.sphere_id
                AND guild.id = CASE WHEN f.user_id IS NULL THEN f.guild_id ELSE gm.guild_id END
         WHERE f.event_id = {event_id} AND f.slug = {slug}
           AND ({include_deleted} OR f.deleted_at IS NULL)"
    )
    .select_one_as()
    .await
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "FacilitatorDetail")]
struct Detail {
    slug: String,
    display_name: String,
    accreditation_type: String,
    accreditation: String,
    is_collective: bool,
    internal_comment: String,
    is_deleted: bool,
    linked_user: Option<String>,
    organizer: Option<String>,
    guild: Option<GuildMark>,
}

fn detail(context: &Context, row: FacilitatorRow) -> Detail {
    Detail {
        accreditation: accreditation_label(context, &row.accreditation_type),
        is_deleted: row.deleted_at.is_some(),
        linked_user: row.linked_name.as_deref().map(|name| {
            let email = row.linked_email.as_deref().unwrap_or_default();
            let shown = display_name(name, email);
            if email.is_empty() {
                shown
            } else {
                format!("{shown} · {email}")
            }
        }),
        organizer: row
            .organizer_name
            .as_deref()
            .map(|name| display_name(name, row.organizer_email.as_deref().unwrap_or_default())),
        slug: row.slug,
        display_name: row.display_name,
        accreditation_type: row.accreditation_type,
        is_collective: row.is_collective,
        internal_comment: row.internal_comment,
        guild: GuildMark::from_columns(row.guild_id, row.guild_name, row.guild_logo),
    }
}

#[derive(Serialize, TS, db::FromRow)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "FacilitatorSession")]
struct SessionRow {
    id: i64,
    title: String,
    status: String,
    is_deleted: bool,
    is_scheduled: bool,
}

fn not_found(panel: &Panel) -> laravel::Result<Response> {
    inertia::flash("error", panel.t("Facilitator not found."))?;
    Ok(Redirect::to(panel.url("facilitators/")).into_response())
}

pub(crate) async fn show(
    Params((slug, facilitator_slug)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let Some(row) = facilitator(panel.event.id, &facilitator_slug, true).await? else {
        return not_found(&panel);
    };
    let facilitator_id = row.id;
    let sessions: Vec<SessionRow> = db::query!(
        "SELECT s.id AS id, s.title AS title, s.status AS status, s.deleted_at IS NOT NULL AS is_deleted,
                EXISTS (SELECT 1 FROM agenda_item a WHERE a.session_id = s.id) AS is_scheduled
         FROM session s JOIN session_facilitators sf ON sf.session_id = s.id
         WHERE sf.facilitator_id = {facilitator_id} ORDER BY s.title, s.id"
    )
    .select_as()
    .await?;
    let facilitator = detail(&panel.context, row);
    panel.set_title_text(&format!("{} • {}", facilitator.display_name, panel.t("Facilitators")));

    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render(
        "Panel/FacilitatorDetail",
        props! { shell, chrome, facilitator, sessions },
    )
    .into_response())
}

#[laravel::input]
pub(crate) struct FacilitatorInput {
    display_name: Option<String>,
    accreditation_type: Option<String>,
    #[serde(default)]
    is_collective: bool,
    #[serde(default)]
    assign_me: bool,
    internal_comment: Option<String>,
}

/// Django's `FacilitatorFieldsForm.accreditation_type`: blank means "none", anything else
/// must be one of the choices.
fn clean_accreditation(context: &Context, value: Option<&str>, errors: &mut InvalidInput) -> String {
    match value {
        None => "none".to_owned(),
        Some(value) if ACCREDITATION_TYPES.iter().any(|(key, _)| *key == value) => value.to_owned(),
        Some(value) => {
            let message = context
                .locale
                .t("Select a valid choice. %(value)s is not one of the available choices.");
            errors.add("accreditation_type", message.replace("%(value)s", value));
            "none".to_owned()
        }
    }
}

fn form_page(component_props: inertia::Props) -> Response {
    inertia::render("Panel/FacilitatorForm", component_props).into_response()
}

pub(crate) async fn create(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    panel.set_title("New Facilitator");
    let fields = personal::fields(panel.event.id).await?;
    let personal = personal::descriptors(panel.context.locale, &fields, &Shown::Stored(&Map::new()));
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(form_page(props! {
        shell,
        chrome,
        facilitator => None::<Detail>,
        accreditationTypes => accreditation_choices(&panel.context),
        personal,
    }))
}

pub(crate) async fn store(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let input: FacilitatorInput = request.parse()?;
    let fields = personal::fields(panel.event.id).await?;
    let typed: Input = request.parse()?;
    let mut refused = Errors::new();
    let answers = personal::check(&fields, &typed, &mut refused);
    let mut errors = personal_errors(&panel, &fields, &typed, &refused);
    let display_name = input.display_name.unwrap_or_default();
    if display_name.is_empty() {
        errors.add("display_name", panel.t("Display name is required."));
    } else if display_name.chars().count() > DISPLAY_NAME_MAX_LENGTH {
        errors.add(
            "display_name",
            panel.t("Display name is too long (max 255 characters)."),
        );
    }
    let accreditation = clean_accreditation(&panel.context, input.accreditation_type.as_deref(), &mut errors);
    if !errors.is_empty() {
        return Err(errors.into());
    }

    let event_id = panel.event.id;
    let organizer_id = input.assign_me.then_some(panel.user_id);
    let is_collective = input.is_collective;
    let now = stored(laravel::now().timestamp());
    let facilitator_id = write::transaction_with_attempts(WRITE_ATTEMPTS, async |tx| {
        let id = insert_facilitator(
            tx,
            NewFacilitator {
                event_id,
                display_name: &display_name,
                accreditation: &accreditation,
                organizer_id,
                is_collective,
            },
        )
        .await?;
        if let Some(id) = id {
            let changes = personal::save(tx, (event_id, id), &answers, &now).await?;
            log_changes_in(tx, (&panel, id), &changes, &now).await?;
        }
        Ok(id)
    })
    .await?;
    crate::note!(
        event_id,
        ?facilitator_id,
        user_id = panel.user_id,
        "facilitator created"
    );

    inertia::flash("success", panel.t("Facilitator created successfully."))?;
    Ok(Redirect::to(panel.url("facilitators/")).into_response())
}

pub(crate) async fn edit(
    Params((slug, facilitator_slug)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let Some(row) = facilitator(panel.event.id, &facilitator_slug, false).await? else {
        return not_found(&panel);
    };
    panel.set_title("Edit Facilitator");
    let fields = personal::fields(panel.event.id).await?;
    let answers = personal::stored(panel.event.id, row.id).await?;
    let personal = personal::descriptors(panel.context.locale, &fields, &Shown::Stored(&answers));
    let guild_options = guilds::options(&panel).await?;
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(form_page(props! {
        shell,
        chrome,
        facilitator => Some(detail(&panel.context, row)),
        accreditationTypes => accreditation_choices(&panel.context),
        personal,
        guildOptions => guild_options,
    }))
}

/// One change-log entry, in the shape Django's `log_facilitator_changes` stores.
async fn log_changes(panel: &Panel, facilitator_id: i64, changes: &[serde_json::Value]) -> laravel::Result<()> {
    log_changes_by((panel.event.id, panel.user_id), facilitator_id, changes).await
}

/// [`log_changes`] for the event and the acting account named outright.
async fn log_changes_by(
    (event_id, user_id): (i64, i64),
    facilitator_id: i64,
    changes: &[serde_json::Value],
) -> laravel::Result<()> {
    if changes.is_empty() {
        return Ok(());
    }
    let changes = serde_json::Value::Array(changes.to_vec()).to_string();
    let now = stored(laravel::now().timestamp());
    let changes = crate::dialect::JsonText(&changes);
    db::query!(
        "INSERT INTO facilitator_change_log (changes, creation_time, event_id, facilitator_id, user_id)
         VALUES ({changes}, {now}, {event_id}, {facilitator_id}, {user_id})"
    )
    .insert()
    .await?;
    Ok(())
}

/// [`log_changes`] inside the transaction that makes the changes.
pub(crate) async fn log_changes_in(
    tx: &mut db::AnyTransaction<'_>,
    (panel, facilitator_id): (&Panel, i64),
    changes: &[serde_json::Value],
    now: &Stamp,
) -> laravel::Result<()> {
    if changes.is_empty() {
        return Ok(());
    }
    let changes = serde_json::Value::Array(changes.to_vec()).to_string();
    let (event_id, user_id) = (panel.event.id, panel.user_id);
    let changes = crate::dialect::JsonText(&changes);
    db::query!(
        tx,
        "INSERT INTO facilitator_change_log (changes, creation_time, event_id, facilitator_id, user_id)
         VALUES ({changes}, {now}, {event_id}, {facilitator_id}, {user_id})"
    )
    .insert()
    .await?;
    Ok(())
}

/// The personal-data refusals as the form's errors, the first message per field.
fn personal_errors(panel: &Panel, fields: &[personal::Field], typed: &Input, refused: &Errors) -> InvalidInput {
    let mut errors = InvalidInput::new();
    for field in personal::descriptors(panel.context.locale, fields, &Shown::Typed(typed, refused)) {
        if let Some(message) = field.first_error() {
            errors.add(field.key(), message.to_owned());
        }
    }
    errors
}

fn change(field: &str, old: impl Serialize, new: impl Serialize) -> serde_json::Value {
    serde_json::json!({ "field": field, "field_id": null, "old": old, "new": new })
}

pub(crate) async fn update(
    Params((slug, facilitator_slug)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let input: FacilitatorInput = request.parse()?;
    let fields = personal::fields(panel.event.id).await?;
    let typed: Input = request.parse()?;
    let mut refused = Errors::new();
    let answers = personal::check(&fields, &typed, &mut refused);
    let mut errors = personal_errors(&panel, &fields, &typed, &refused);
    let accreditation = clean_accreditation(&panel.context, input.accreditation_type.as_deref(), &mut errors);
    if !errors.is_empty() {
        return Err(errors.into());
    }
    let comment = input.internal_comment.unwrap_or_default();
    let is_collective = input.is_collective;
    let event_id = panel.event.id;

    let updated = write::transaction_with_attempts(WRITE_ATTEMPTS, async |tx| {
        let Some(row) = facilitator(event_id, &facilitator_slug, false).await? else {
            return Ok(false);
        };
        let mut changes = Vec::new();
        if row.accreditation_type != accreditation {
            changes.push(change("accreditation_type", &row.accreditation_type, &accreditation));
        }
        if row.internal_comment != comment {
            changes.push(change("internal_comment", &row.internal_comment, &comment));
        }
        if row.is_collective != is_collective {
            changes.push(change("is_collective", row.is_collective, is_collective));
        }
        let id = row.id;
        db::query!(
            tx,
            "UPDATE facilitator SET accreditation_type = {accreditation}, internal_comment = {comment},
                 is_collective = {is_collective}
             WHERE id = {id} AND event_id = {event_id} AND deleted_at IS NULL"
        )
        .update()
        .await?;
        let now = stored(laravel::now().timestamp());
        changes.extend(personal::save(tx, (event_id, id), &answers, &now).await?);
        log_changes_in(tx, (&panel, id), &changes, &now).await?;
        Ok(true)
    })
    .await?;
    if !updated {
        return not_found(&panel);
    }
    crate::note!(event_id, facilitator = %facilitator_slug, user_id = panel.user_id, "facilitator updated");

    inertia::flash("success", panel.t("Facilitator updated successfully."))?;
    Ok(Redirect::to(panel.url(&format!("facilitators/{facilitator_slug}/"))).into_response())
}

/// Django's `safe_next_url`: a same-site path from the form, else the facilitator list.
fn back(panel: &Panel, request: &Request) -> String {
    safe_next(request, panel.url("facilitators/"))
}

#[derive(db::FromRow)]
pub(crate) struct SessionCounts {
    pub(crate) live: i64,
    pub(crate) deleted: i64,
}

#[expect(
    clippy::literal_string_with_formatting_args,
    reason = "the `{count}` placeholders are Django's msgids, looked up verbatim in its catalogue"
)]
fn named_on_message(panel: &Panel, counts: &SessionCounts) -> String {
    let total = counts.live.saturating_add(counts.deleted);
    let count = u64::try_from(total).unwrap_or_default();
    let locale = panel.context.locale;
    if counts.deleted == 0 {
        return locale
            .n(
                "This facilitator is named on {count} session. Remove them from it before deleting.",
                "This facilitator is named on {count} sessions. Remove them from those before deleting.",
                count,
            )
            .replace("{count}", &total.to_string());
    }
    locale
        .n(
            "This facilitator is named on {count} session, {deleted} of them deleted. Remove them from all of these first — the deleted ones are in the {bin_link}.",
            "This facilitator is named on {count} sessions, {deleted} of them deleted. Remove them from all of these first — the deleted ones are in the {bin_link}.",
            count,
        )
        .replace("{count}", &total.to_string())
        .replace("{deleted}", &counts.deleted.to_string())
        .replace("{bin_link}", &locale.t("proposal bin"))
}

/// What a facilitator's deletion came to.
pub(crate) enum Deletion {
    Missing,
    NamedOn(SessionCounts),
    Deleted,
}

/// Django's `FacilitatorPanelService.delete` by `user_id`: refused while the facilitator is
/// named on any session, deleted ones included.
pub(crate) async fn soft_delete(
    (event_id, user_id): (i64, i64),
    facilitator_slug: &str,
    now: &Stamp,
) -> laravel::Result<Deletion> {
    // NOTE: the transaction holds SQLite's write lock from its first statement, so the count
    // and the update see the same rows only because Django's writers queue on that lock too.
    let outcome = write::transaction(async |tx| {
        let Some(row) = facilitator(event_id, facilitator_slug, false).await? else {
            return Ok(Deletion::Missing);
        };
        let id = row.id;
        write::lock_row("facilitator", id).await?;
        let counts: SessionCounts = db::query!(
            tx,
            "SELECT COUNT(DISTINCT CASE WHEN s.deleted_at IS NULL THEN s.id END) AS live,
                    COUNT(DISTINCT CASE WHEN s.deleted_at IS NOT NULL THEN s.id END) AS deleted
             FROM session_facilitators sf JOIN session s ON s.id = sf.session_id
             WHERE sf.facilitator_id = {id}"
        )
        .select_one_as()
        .await?
        .unwrap_or(SessionCounts { live: 0, deleted: 0 });
        if counts.live > 0 || counts.deleted > 0 {
            return Ok(Deletion::NamedOn(counts));
        }
        db::query!(
            tx,
            "UPDATE facilitator SET deleted_at = {now} WHERE id = {id} AND deleted_at IS NULL"
        )
        .update()
        .await?;
        log_changes_by((event_id, user_id), id, &[change("deleted", "", DELETED_LOG_VALUE)]).await?;
        Ok(Deletion::Deleted)
    })
    .await?;
    match &outcome {
        Deletion::NamedOn(counts) => {
            crate::note!(event_id, facilitator = %facilitator_slug, live = counts.live, deleted = counts.deleted, "facilitator delete refused");
        }
        Deletion::Deleted => {
            crate::note!(event_id, facilitator = %facilitator_slug, user_id, "facilitator deleted");
        }
        Deletion::Missing => {}
    }
    Ok(outcome)
}

pub(crate) async fn destroy(
    Params((slug, facilitator_slug)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let back = back(&panel, &request);
    let now = panel.context.now_stored();
    match soft_delete((panel.event.id, panel.user_id), &facilitator_slug, &now).await? {
        Deletion::Missing => not_found(&panel),
        Deletion::NamedOn(counts) => {
            inertia::flash("error", named_on_message(&panel, &counts))?;
            Ok(Redirect::to(back).into_response())
        }
        Deletion::Deleted => {
            inertia::flash("success", panel.t("Facilitator deleted."))?;
            Ok(Redirect::to(back).into_response())
        }
    }
}

/// Django's `FacilitatorPanelService.restore` by `user_id`: the dead row back, and who did it
/// logged.
pub(crate) async fn restore_deleted((event_id, user_id): (i64, i64), facilitator_slug: &str) -> laravel::Result<bool> {
    let restored = write::transaction(async |tx| {
        let Some(row) = facilitator(event_id, facilitator_slug, true).await? else {
            return Ok(false);
        };
        let id = row.id;
        db::query!(tx, "UPDATE facilitator SET deleted_at = NULL WHERE id = {id}")
            .update()
            .await?;
        log_changes_by((event_id, user_id), id, &[change("deleted", DELETED_LOG_VALUE, "")]).await?;
        Ok(true)
    })
    .await?;
    if restored {
        crate::note!(event_id, facilitator = %facilitator_slug, user_id, "facilitator restored");
    }
    Ok(restored)
}

pub(crate) async fn restore(
    Params((slug, facilitator_slug)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let back = back(&panel, &request);
    if !restore_deleted((panel.event.id, panel.user_id), &facilitator_slug).await? {
        return not_found(&panel);
    }
    inertia::flash("success", panel.t("Facilitator restored."))?;
    Ok(Redirect::to(back).into_response())
}

/// Django's `FacilitatorMarkGuestActionView`: one facilitator of this event made a guest.
pub(crate) async fn mark_guest(
    Params((slug, facilitator_slug)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let back = back(&panel, &request);
    if !mark_guest_one(&panel, &facilitator_slug).await? {
        return not_found(&panel);
    }
    inertia::flash("success", panel.t("Facilitator marked as guest."))?;
    Ok(Redirect::to(back).into_response())
}

/// Django's `FacilitatorPanelService.set_accreditation` to guest: logged only when it changes.
async fn mark_guest_one(panel: &Panel, facilitator_slug: &str) -> laravel::Result<bool> {
    let event_id = panel.event.id;
    let found = write::transaction(async |tx| {
        let Some(row) = facilitator(event_id, facilitator_slug, false).await? else {
            return Ok(false);
        };
        if row.accreditation_type == GUEST {
            return Ok(true);
        }
        let id = row.id;
        db::query!(
            tx,
            "UPDATE facilitator SET accreditation_type = {GUEST} WHERE id = {id} AND event_id = {event_id}"
        )
        .update()
        .await?;
        log_changes(
            panel,
            id,
            &[change("accreditation_type", &row.accreditation_type, GUEST)],
        )
        .await?;
        Ok(true)
    })
    .await?;
    if found {
        crate::note!(event_id, facilitator = %facilitator_slug, user_id = panel.user_id, "facilitator marked as guest");
    }
    Ok(found)
}

const GUEST: &str = "guest";
/// SQLite refuses a read transaction's upgrade to a write while another writer holds the
/// lock, without waiting; the form's write starts again from its reads instead.
/// What Django's `FacilitatorRepository.create` writes for a new facilitator.
pub(crate) struct NewFacilitator<'a> {
    pub(crate) event_id: i64,
    pub(crate) display_name: &'a str,
    pub(crate) accreditation: &'a str,
    pub(crate) organizer_id: Option<i64>,
    pub(crate) is_collective: bool,
}

/// Django's `create_facilitator` row: a slug free in the event, no account, no guild.
pub(crate) async fn insert_facilitator(
    tx: &mut db::AnyTransaction<'_>,
    new: NewFacilitator<'_>,
) -> laravel::Result<Option<i64>> {
    let NewFacilitator {
        event_id,
        display_name,
        accreditation,
        organizer_id,
        is_collective,
    } = new;
    let fresh_slug = unique_slug(event_id, display_name).await?;
    db::query!(
        tx,
        "INSERT INTO facilitator (display_name, slug, event_id, user_id, accreditation_type,
             internal_comment, organizer_id, ident, guild_id, is_collective, deleted_at)
         VALUES ({display_name}, {fresh_slug}, {event_id}, NULL, {accreditation}, '', {organizer_id}, '',
             NULL, {is_collective}, NULL)
         RETURNING id"
    )
    .insert_returning_id()
    .await
}

const WRITE_ATTEMPTS: u32 = 3;
const HAS_SESSIONS: &str =
    "This facilitator is named on sessions, deleted ones included. Remove them from those sessions first.";

/// What one bulk action did to one facilitator.
enum Outcome {
    Applied,
    Missing,
    Refused,
}

async fn apply(panel: &Panel, action: BulkAction, facilitator_slug: &str) -> laravel::Result<Outcome> {
    let found = match action {
        BulkAction::Restore => restore_deleted((panel.event.id, panel.user_id), facilitator_slug).await?,
        BulkAction::MarkGuest => mark_guest_one(panel, facilitator_slug).await?,
        BulkAction::Delete => match soft_delete(
            (panel.event.id, panel.user_id),
            facilitator_slug,
            &panel.context.now_stored(),
        )
        .await?
        {
            Deletion::Deleted => true,
            Deletion::Missing => false,
            Deletion::NamedOn(_) => return Ok(Outcome::Refused),
        },
    };
    Ok(if found { Outcome::Applied } else { Outcome::Missing })
}

/// Django's `BULK_FACILITATOR_ACTIONS` that change rows; `merge` only forwards the selection.
#[derive(Clone, Copy)]
enum BulkAction {
    Delete,
    MarkGuest,
    Restore,
}

impl BulkAction {
    fn parse(value: Option<&str>) -> Option<Self> {
        match value? {
            "delete" => Some(Self::Delete),
            "mark-guest" => Some(Self::MarkGuest),
            "restore" => Some(Self::Restore),
            _ => None,
        }
    }
}

#[laravel::input]
pub(crate) struct BulkInput {
    action: Option<String>,
    #[serde(default)]
    facilitator_slugs: Vec<String>,
}

/// Django's `FacilitatorBulkActionView`: one triage action over the selection, where one
/// refusal skips that row only.
pub(crate) async fn bulk(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let back = back(&panel, &request);
    let input: BulkInput = request.parse()?;
    let Some(action) = BulkAction::parse(input.action.as_deref()) else {
        inertia::flash("error", panel.t("Unknown bulk action."))?;
        return Ok(Redirect::to(back).into_response());
    };
    if input.facilitator_slugs.is_empty() {
        inertia::flash("error", panel.t("No facilitators selected."))?;
        return Ok(Redirect::to(back).into_response());
    }
    let (mut applied, mut missing, mut refused) = (0_u64, 0_u64, 0_u64);
    for facilitator_slug in &input.facilitator_slugs {
        let tally = match apply(&panel, action, facilitator_slug).await? {
            Outcome::Applied => &mut applied,
            Outcome::Missing => &mut missing,
            Outcome::Refused => &mut refused,
        };
        *tally = tally.saturating_add(1);
    }
    let locale = panel.context.locale;
    if applied > 0 {
        let message = locale.n(
            "%(count)d facilitator updated.",
            "%(count)d facilitators updated.",
            applied,
        );
        inertia::flash("success", message.replace("%(count)d", &applied.to_string()))?;
    }
    let mut problems = Vec::new();
    if missing > 0 {
        let message = locale.n(
            "%(count)d facilitator could not be found.",
            "%(count)d facilitators could not be found.",
            missing,
        );
        problems.push(message.replace("%(count)d", &missing.to_string()));
    }
    if refused > 0 {
        let message = locale.n(
            "%(count)d facilitator was skipped: %(reason)s",
            "%(count)d facilitators were skipped: %(reason)s",
            refused,
        );
        problems.push(
            message
                .replace("%(count)d", &refused.to_string())
                .replace("%(reason)s", &locale.t(HAS_SESSIONS)),
        );
    }
    if !problems.is_empty() {
        inertia::flash("error", problems.join(" "))?;
    }
    Ok(Redirect::to(back).into_response())
}
