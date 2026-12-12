//! A facilitator's guild on the event panel (Django's `FacilitatorAssignGuildActionView`
//! and `marks_for_facilitators`): an account-linked facilitator carries the guild of her
//! sphere membership, an imported one the guild set on her own row. The attach action
//! reads the facilitator against the event and the guild against the sphere.

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia;
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::stored;
use crate::http::handlers::sphere_guilds::place_user;
use crate::http::panel::{Panel, panel, safe_next};

/// A guild as a facilitator row shows it: the name and the uploaded mark.
#[derive(Serialize, TS, db::FromRow, Clone)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct GuildMark {
    id: i64,
    pub(crate) name: String,
    // The mark's path under the media root; empty when the guild has none yet.
    logo: String,
}

impl GuildMark {
    pub(crate) fn from_columns(id: Option<i64>, name: Option<String>, logo: Option<String>) -> Option<Self> {
        Some(Self {
            id: id?,
            name: name?,
            logo: logo.unwrap_or_default(),
        })
    }
}

/// The sphere's guilds, the choices of the attach menu.
pub(crate) async fn options(panel: &Panel) -> laravel::Result<Vec<GuildMark>> {
    let sphere_id = panel.context.sphere.id;
    db::query!("SELECT id, name, logo FROM guild WHERE sphere_id = {sphere_id} ORDER BY name, id")
        .select_as()
        .await
}

#[laravel::input]
pub(crate) struct AssignInput {
    guild_pk: Option<String>,
}

#[derive(db::FromRow)]
struct Target {
    id: i64,
    user_id: Option<i64>,
}

fn back(panel: &Panel, request: &Request, level: &str, message: &str) -> laravel::Result<Response> {
    inertia::flash(level, panel.t(message))?;
    Ok(Redirect::to(safe_next(request, panel.url("facilitators/"))).into_response())
}

/// Django's `assign_guild`: an account joins the guild as a sphere member, an imported
/// row takes the guild on itself. A guild of another sphere reads as not found.
pub(crate) async fn assign(
    Params((slug, facilitator_slug)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let input: AssignInput = request.parse()?;
    let event_id = panel.event.id;
    let target: Option<Target> = db::query!(
        "SELECT id, user_id FROM facilitator
          WHERE event_id = {event_id} AND slug = {facilitator_slug} AND deleted_at IS NULL"
    )
    .select_one_as()
    .await?;
    let Some(target) = target else {
        inertia::flash("error", panel.t("Facilitator not found."))?;
        return Ok(Redirect::to(panel.url("facilitators/")).into_response());
    };
    let Some(guild_id) = input
        .guild_pk
        .as_deref()
        .and_then(|value| value.trim().parse::<i64>().ok())
    else {
        return back(&panel, &request, "error", "Pick a guild.");
    };
    let sphere_id = panel.context.sphere.id;
    let found = db::query!("SELECT COUNT(*) FROM guild WHERE id = {guild_id} AND sphere_id = {sphere_id}")
        .scalar::<i64>()
        .await?;
    if found.unwrap_or(0) == 0 {
        return back(&panel, &request, "error", "Guild not found.");
    }
    if let Some(user_id) = target.user_id {
        let now = stored(laravel::now().timestamp());
        place_user(sphere_id, guild_id, user_id, &now).await?;
    } else {
        let id = target.id;
        db::query!("UPDATE facilitator SET guild_id = {guild_id} WHERE id = {id} AND user_id IS NULL")
            .update()
            .await?;
    }
    tracing::info!(
        event_id,
        facilitator_id = target.id,
        guild_id,
        user_id = panel.user_id,
        "facilitator attached to a guild"
    );
    back(&panel, &request, "success", "Attached to this guild.")
}
