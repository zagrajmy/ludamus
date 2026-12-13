//! The sphere panel's guilds (Django's `sphere/guilds.py`): the list, the create and edit
//! forms with the mark, the delete confirmation and the roster. Every guild id the URL
//! names is read back against the sphere the host serves, so another sphere's guild reads
//! as "Guild not found." and nothing is written.

use crate::write;
use laravel::db;
use laravel::http::{Redirect, UploadedFile};
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::validation::InvalidInput;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Context;
use crate::http::handlers::panel_facilitators::slugify;
use crate::http::panel::{Refusal, SpherePanel, safe_next};
use crate::http::shell::{set_title, shell};
use crate::stamp::Stamp;
use crate::uploads;

const LIST_URL: &str = "/multiverse/panel/guilds/";
const LOGO_ACCEPT: &str = "image/jpeg,image/png,image/webp,image/avif,image/svg+xml";
const SLUG_MAX_LENGTH: usize = 50;
const NAME_MAX_LENGTH: usize = 255;

#[derive(Serialize, TS, db::FromRow)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct GuildSummary {
    id: i64,
    name: String,
    logo: String,
    // Accounts in the guild plus the sphere's accountless presenter rows it marks.
    member_count: i64,
}

#[derive(Serialize, TS, db::FromRow)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct GuildDetail {
    id: i64,
    name: String,
    logo: String,
    logo_original_name: String,
}

/// Which store a roster row lives in, and so which remove action takes it out.
#[derive(Serialize, TS, Clone, Copy)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) enum RosterKind {
    Account,
    Imported,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct RosterRow {
    id: i64,
    kind: RosterKind,
    name: String,
    // The account's email, or the event an imported presenter row belongs to.
    subtitle: Option<String>,
}

#[derive(db::FromRow)]
struct RosterRecord {
    id: i64,
    imported: bool,
    name: String,
    subtitle: String,
}

#[derive(db::FromRow)]
struct PresenterName {
    name: String,
}

#[derive(db::FromRow)]
struct Id {
    id: i64,
}

async fn find(sphere_id: i64, id: i64) -> laravel::Result<Option<GuildDetail>> {
    db::query!("SELECT id, name, logo, logo_original_name FROM guild WHERE id = {id} AND sphere_id = {sphere_id}")
        .select_one_as()
        .await
}

fn not_found(context: &Context) -> laravel::Result<Response> {
    inertia::flash("error", context.locale.t("Guild not found."))?;
    Ok(Redirect::to(LIST_URL.to_owned()).into_response())
}

async fn admitted(request: &Request, writes: bool) -> laravel::Result<Result<SpherePanel, Response>> {
    Ok(SpherePanel::load(request, writes)
        .await?
        .map_err(|refusal: Refusal| Response::from(refusal)))
}

async fn roster(sphere_id: i64, guild_id: i64) -> laravel::Result<Vec<RosterRow>> {
    let records: Vec<RosterRecord> = db::query!(
        "SELECT gm.id AS id, FALSE AS imported, u.name AS name, COALESCE(u.email, '') AS subtitle
           FROM guild_membership gm JOIN \"user\" u ON u.id = gm.member_id
          WHERE gm.guild_id = {guild_id} AND gm.sphere_id = {sphere_id}
         UNION ALL
         SELECT f.id, TRUE, f.display_name, e.name
           FROM facilitator f JOIN event e ON e.id = f.event_id
          WHERE f.guild_id = {guild_id} AND f.user_id IS NULL AND f.deleted_at IS NULL
            AND e.sphere_id = {sphere_id}
         ORDER BY name, subtitle, id"
    )
    .select_as()
    .await?;
    Ok(records
        .into_iter()
        .map(|record| RosterRow {
            id: record.id,
            kind: if record.imported {
                RosterKind::Imported
            } else {
                RosterKind::Account
            },
            name: record.name,
            subtitle: Some(record.subtitle).filter(|subtitle| !subtitle.is_empty()),
        })
        .collect())
}

pub(crate) async fn index(request: Request) -> laravel::Result<Response> {
    let panel = match admitted(&request, false).await? {
        Ok(panel) => panel,
        Err(response) => return Ok(response),
    };
    let sphere_id = panel.context.sphere.id;
    let guilds: Vec<GuildSummary> = db::query!(
        "SELECT g.id, g.name, g.logo,
                (SELECT COUNT(*) FROM guild_membership gm WHERE gm.guild_id = g.id)
                + (SELECT COUNT(*) FROM facilitator f JOIN event e ON e.id = f.event_id
                    WHERE f.guild_id = g.id AND f.user_id IS NULL AND f.deleted_at IS NULL
                      AND e.sphere_id = {sphere_id}) AS member_count
           FROM guild g WHERE g.sphere_id = {sphere_id} ORDER BY g.name, g.id"
    )
    .select_as()
    .await?;
    set_title(&panel.context, &panel.t("Guilds"), false);
    let shell = shell(&panel.context).await?;
    let chrome = panel.chrome().await?;
    Ok(inertia::render("Sphere/Guilds", props! { shell, chrome, guilds }).into_response())
}

pub(crate) async fn create(request: Request) -> laravel::Result<Response> {
    let panel = match admitted(&request, false).await? {
        Ok(panel) => panel,
        Err(response) => return Ok(response),
    };
    set_title(&panel.context, &panel.t("New guild"), false);
    let shell = shell(&panel.context).await?;
    let chrome = panel.chrome().await?;
    let guild: Option<GuildDetail> = None;
    let roster: Vec<RosterRow> = Vec::new();
    let names: Vec<String> = Vec::new();
    Ok(inertia::render(
        "Sphere/GuildForm",
        props! { shell, chrome, guild, roster, presenterNames => names, logoAccept => LOGO_ACCEPT },
    )
    .into_response())
}

pub(crate) async fn edit(Params(id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let panel = match admitted(&request, false).await? {
        Ok(panel) => panel,
        Err(response) => return Ok(response),
    };
    let sphere_id = panel.context.sphere.id;
    let Some(guild) = find(sphere_id, id).await? else {
        return not_found(&panel.context);
    };
    let roster = roster(sphere_id, id).await?;
    let names: Vec<PresenterName> = db::query!(
        "SELECT DISTINCT f.display_name AS name FROM facilitator f JOIN event e ON e.id = f.event_id
          WHERE e.sphere_id = {sphere_id} AND f.deleted_at IS NULL AND f.display_name != ''
          ORDER BY f.display_name"
    )
    .select_as()
    .await?;
    let names: Vec<String> = names.into_iter().map(|row| row.name).collect();
    set_title(&panel.context, &guild.name, false);
    let shell = shell(&panel.context).await?;
    let chrome = panel.chrome().await?;
    let guild = Some(guild);
    Ok(inertia::render(
        "Sphere/GuildForm",
        props! { shell, chrome, guild, roster, presenterNames => names, logoAccept => LOGO_ACCEPT },
    )
    .into_response())
}

/// NOTE: read through `request.validate()`, the only reader that carries uploaded files;
/// `SpherePanel::load` has already checked who may submit it.
#[derive(serde::Deserialize, laravel::validation::Validate)]
#[validate(anyone)]
pub(crate) struct GuildInput {
    name: Option<String>,
    logo: Option<UploadedFile>,
    #[serde(rename = "logo-clear")]
    logo_clear: Option<String>,
}

/// The cleaned name and the mark to store: a checked upload, `""` to clear, `None` to keep.
async fn clean(context: &Context, input: &GuildInput) -> laravel::Result<(String, Option<(String, String)>)> {
    let mut errors = InvalidInput::new();
    let name = input.name.as_deref().unwrap_or_default().trim().to_owned();
    if name.is_empty() {
        errors.add("name", context.locale.t("This field is required."));
    } else if name.chars().count() > NAME_MAX_LENGTH {
        errors.add(
            "name",
            context.locale.t("Ensure this value has at most 255 characters."),
        );
    }
    let mut logo = None;
    if let Some(file) = input.logo.as_ref() {
        let bytes = file.bytes().await.map_err(|error| {
            tracing::warn!(%error, "guild mark upload unreadable");
            laravel::abort(400)
        })?;
        match uploads::check_logo(&bytes) {
            Err(problem) => {
                errors.add("logo", uploads::problem(context.locale, problem));
            }
            Ok(()) if errors.is_empty() => {
                let original = file.client_name().chars().take(NAME_MAX_LENGTH).collect::<String>();
                logo = Some((uploads::store("guilds", &original, &bytes).await?, original));
            }
            Ok(()) => {}
        }
    } else if matches!(input.logo_clear.as_deref(), Some("on" | "1" | "true")) {
        logo = Some((String::new(), String::new()));
    }
    if !errors.is_empty() {
        return Err(errors.into());
    }
    Ok((name, logo))
}

/// Django's `unique_slug` over the sphere's guilds; a rename keeps the slug it was given.
async fn free_slug(sphere_id: i64, name: &str) -> laravel::Result<String> {
    let base: String = Some(slugify(name))
        .filter(|slug| !slug.is_empty())
        .unwrap_or_else(|| "guild".to_owned())
        .chars()
        .take(SLUG_MAX_LENGTH)
        .collect();
    let mut slug = base.clone();
    for _ in 0..8 {
        let taken = db::query!("SELECT COUNT(*) FROM guild WHERE sphere_id = {sphere_id} AND slug = {slug}")
            .scalar::<i64>()
            .await?
            .unwrap_or(0);
        if taken == 0 {
            return Ok(slug);
        }
        let suffix = laravel::str::random(5).to_lowercase();
        let stem: String = base.chars().take(SLUG_MAX_LENGTH.saturating_sub(6)).collect();
        slug = format!("{}-{suffix}", stem.trim_end_matches('-'));
    }
    Err(laravel::abort(500))
}

pub(crate) async fn store(request: Request) -> laravel::Result<Response> {
    let panel = match admitted(&request, true).await? {
        Ok(panel) => panel,
        Err(response) => return Ok(response),
    };
    let context = &panel.context;
    let input: GuildInput = request.validate().await?;
    let (name, logo) = clean(context, &input).await?;
    let (logo, logo_name) = logo.unwrap_or_default();
    let sphere_id = context.sphere.id;
    let slug = free_slug(sphere_id, &name).await?;
    let now = context.now_stored();
    let id = db::query!(
        "INSERT INTO guild (name, slug, logo, logo_original_name, creation_time, modification_time, sphere_id)
         VALUES ({name}, {slug}, {logo}, {logo_name}, {now}, {now}, {sphere_id}) RETURNING id"
    )
    .insert_returning_id()
    .await?
    .or_abort(500)?;
    tracing::info!(guild = id, sphere = sphere_id, "guild created");
    inertia::flash("success", context.locale.t("Guild created."))?;
    Ok(Redirect::to(LIST_URL.to_owned()).into_response())
}

pub(crate) async fn update(Params(id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let panel = match admitted(&request, true).await? {
        Ok(panel) => panel,
        Err(response) => return Ok(response),
    };
    let context = &panel.context;
    let sphere_id = context.sphere.id;
    if find(sphere_id, id).await?.is_none() {
        return not_found(context);
    }
    let input: GuildInput = request.validate().await?;
    let (name, logo) = clean(context, &input).await?;
    let replaces = logo.is_some();
    let (logo, logo_name) = logo.unwrap_or_default();
    let now = context.now_stored();
    db::query!(
        "UPDATE guild SET name = {name}, modification_time = {now},
             logo = CASE WHEN {replaces} THEN {logo} ELSE logo END,
             logo_original_name = CASE WHEN {replaces} THEN {logo_name} ELSE logo_original_name END
         WHERE id = {id} AND sphere_id = {sphere_id}"
    )
    .update()
    .await?;
    inertia::flash("success", context.locale.t("Guild updated."))?;
    Ok(Redirect::to(format!("{LIST_URL}{id}/edit/")).into_response())
}

pub(crate) async fn confirm_delete(Params(id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let panel = match admitted(&request, false).await? {
        Ok(panel) => panel,
        Err(response) => return Ok(response),
    };
    let sphere_id = panel.context.sphere.id;
    let Some(guild) = find(sphere_id, id).await? else {
        return not_found(&panel.context);
    };
    let members = i64::try_from(roster(sphere_id, id).await?.len()).unwrap_or(i64::MAX);
    set_title(&panel.context, &panel.t("Delete guild"), false);
    let shell = shell(&panel.context).await?;
    let chrome = panel.chrome().await?;
    Ok(inertia::render("Sphere/GuildDelete", props! { shell, chrome, guild, members }).into_response())
}

/// Django's `on_delete`: the memberships go with the guild, imported rows lose the mark.
pub(crate) async fn destroy(Params(id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let panel = match admitted(&request, true).await? {
        Ok(panel) => panel,
        Err(response) => return Ok(response),
    };
    let context = &panel.context;
    let sphere_id = context.sphere.id;
    let deleted = write::transaction(async |_| {
        let found = db::query!("SELECT COUNT(*) FROM guild WHERE id = {id} AND sphere_id = {sphere_id}")
            .scalar::<i64>()
            .await?
            .unwrap_or(0);
        if found == 0 {
            return Ok(false);
        }
        db::query!("DELETE FROM guild_membership WHERE guild_id = {id}")
            .delete()
            .await?;
        db::query!("UPDATE facilitator SET guild_id = NULL WHERE guild_id = {id}")
            .update()
            .await?;
        db::query!("DELETE FROM guild WHERE id = {id} AND sphere_id = {sphere_id}")
            .delete()
            .await?;
        Ok(true)
    })
    .await?;
    if !deleted {
        return not_found(context);
    }
    tracing::info!(guild = id, sphere = sphere_id, "guild deleted");
    inertia::flash("success", context.locale.t("Guild deleted."))?;
    Ok(Redirect::to(LIST_URL.to_owned()).into_response())
}

#[laravel::input]
pub(crate) struct MemberInput {
    identifier: Option<String>,
}

/// Django's `AssignMemberOutcome`.
pub(crate) enum Placed {
    Assigned,
    Moved,
    AlreadyMember,
    NoSuchUser,
    Ambiguous,
}

#[derive(db::FromRow)]
struct PresenterRow {
    id: i64,
    user_id: Option<i64>,
    guild_id: Option<i64>,
}

pub(crate) async fn place_user(sphere_id: i64, guild_id: i64, user_id: i64, now: &Stamp) -> laravel::Result<Placed> {
    let current: Option<i64> = db::query!(
        "SELECT gm.guild_id FROM guild_membership gm JOIN guild g ON g.id = gm.guild_id
          WHERE gm.sphere_id = {sphere_id} AND g.sphere_id = {sphere_id} AND gm.member_id = {user_id}"
    )
    .scalar()
    .await?;
    if current == Some(guild_id) {
        return Ok(Placed::AlreadyMember);
    }
    db::query!(
        "INSERT INTO guild_membership (creation_time, guild_id, member_id, sphere_id)
         VALUES ({now}, {guild_id}, {user_id}, {sphere_id})
         ON CONFLICT (sphere_id, member_id) DO UPDATE SET guild_id = excluded.guild_id"
    )
    .insert()
    .await?;
    Ok(if current.is_some() {
        Placed::Moved
    } else {
        Placed::Assigned
    })
}

/// Every imported row by that name takes the guild; the outcome reports the most telling.
async fn place_imported(guild_id: i64, rows: &[PresenterRow]) -> laravel::Result<Placed> {
    let (mut assigned, mut moved) = (false, false);
    for row in rows {
        if row.guild_id == Some(guild_id) {
            continue;
        }
        let id = row.id;
        db::query!("UPDATE facilitator SET guild_id = {guild_id} WHERE id = {id} AND user_id IS NULL")
            .update()
            .await?;
        if row.guild_id.is_some() {
            moved = true;
        } else {
            assigned = true;
        }
    }
    Ok(if assigned {
        Placed::Assigned
    } else if moved {
        Placed::Moved
    } else {
        Placed::AlreadyMember
    })
}

/// Django's `GuildService.assign_member`: a presenter name on the sphere's programme first,
/// then an account by exact email, then by Discord username.
async fn assign(sphere_id: i64, guild_id: i64, identifier: &str, now: &Stamp) -> laravel::Result<Placed> {
    let name = identifier.trim().to_owned();
    if name.is_empty() {
        return Ok(Placed::NoSuchUser);
    }
    let rows: Vec<PresenterRow> = db::query!(
        "SELECT f.id, f.user_id, f.guild_id FROM facilitator f JOIN event e ON e.id = f.event_id
          WHERE e.sphere_id = {sphere_id} AND f.deleted_at IS NULL
            AND LOWER(f.display_name) = LOWER({name})
          ORDER BY f.id"
    )
    .select_as()
    .await?;
    if !rows.is_empty() {
        let mut accounts: Vec<i64> = rows.iter().filter_map(|row| row.user_id).collect();
        accounts.sort_unstable();
        accounts.dedup();
        return match accounts.as_slice() {
            [] => place_imported(guild_id, &rows).await,
            [user_id] => place_user(sphere_id, guild_id, *user_id, now).await,
            _ => Ok(Placed::Ambiguous),
        };
    }
    let handle = name.trim_start_matches('@').to_owned();
    let by_email: Option<i64> = db::query!(
        "SELECT id FROM \"user\" WHERE LOWER(email) = LOWER({handle}) AND user_type = 'active' ORDER BY id LIMIT 1"
    )
    .scalar()
    .await?;
    if let Some(user_id) = by_email {
        return place_user(sphere_id, guild_id, user_id, now).await;
    }
    let by_discord: Vec<Id> = db::query!(
        "SELECT id FROM \"user\" WHERE LOWER(discord_username) = LOWER({handle}) AND user_type = 'active'
          ORDER BY id LIMIT 2"
    )
    .select_as()
    .await?;
    let by_discord: Vec<i64> = by_discord.into_iter().map(|row: Id| row.id).collect();
    match by_discord.as_slice() {
        [] => Ok(Placed::NoSuchUser),
        [user_id] => place_user(sphere_id, guild_id, *user_id, now).await,
        _ => Ok(Placed::Ambiguous),
    }
}

pub(crate) async fn add_member(Params(id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let panel = match admitted(&request, true).await? {
        Ok(panel) => panel,
        Err(response) => return Ok(response),
    };
    let context = &panel.context;
    let sphere_id = context.sphere.id;
    if find(sphere_id, id).await?.is_none() {
        return not_found(context);
    }
    let input: MemberInput = request.parse()?;
    let back = safe_next(&request, format!("{LIST_URL}{id}/edit/"));
    let identifier = input.identifier.unwrap_or_default();
    if identifier.trim().is_empty() {
        inertia::flash("error", context.locale.t("Give a name, email or Discord username."))?;
        return Ok(Redirect::to(back).into_response());
    }
    let now = context.now_stored();
    let placed = write::transaction(async |_| assign(sphere_id, id, &identifier, &now).await).await?;
    let (level, message) = match placed {
        Placed::Assigned => ("success", "Presenter added."),
        Placed::Moved => ("success", "Presenter moved to this guild from another one."),
        Placed::AlreadyMember => ("warning", "That presenter is already in this guild."),
        Placed::NoSuchUser => ("error", "No presenter matches that name, email or Discord username."),
        Placed::Ambiguous => (
            "error",
            "More than one presenter matches. Use the exact email if they have an account.",
        ),
    };
    inertia::flash(level, context.locale.t(message))?;
    Ok(Redirect::to(back).into_response())
}

fn removal(context: &Context, id: i64, removed: bool) -> laravel::Result<Response> {
    if removed {
        inertia::flash("success", context.locale.t("Presenter removed."))?;
    } else {
        inertia::flash("error", context.locale.t("That presenter is not in this guild."))?;
    }
    Ok(Redirect::to(format!("{LIST_URL}{id}/edit/")).into_response())
}

pub(crate) async fn remove_member(
    Params((id, membership)): Params<(i64, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = match admitted(&request, true).await? {
        Ok(panel) => panel,
        Err(response) => return Ok(response),
    };
    let context = &panel.context;
    let sphere_id = context.sphere.id;
    if find(sphere_id, id).await?.is_none() {
        return not_found(context);
    }
    let removed = db::query!(
        "DELETE FROM guild_membership WHERE id = {membership} AND guild_id = {id} AND sphere_id = {sphere_id}"
    )
    .delete()
    .await?;
    removal(context, id, removed > 0)
}

pub(crate) async fn remove_facilitator(
    Params((id, facilitator)): Params<(i64, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = match admitted(&request, true).await? {
        Ok(panel) => panel,
        Err(response) => return Ok(response),
    };
    let context = &panel.context;
    let sphere_id = context.sphere.id;
    if find(sphere_id, id).await?.is_none() {
        return not_found(context);
    }
    let removed = db::query!(
        "UPDATE facilitator SET guild_id = NULL
          WHERE id = {facilitator} AND guild_id = {id}
            AND event_id IN (SELECT id FROM event WHERE sphere_id = {sphere_id})"
    )
    .update()
    .await?;
    removal(context, id, removed > 0)
}
