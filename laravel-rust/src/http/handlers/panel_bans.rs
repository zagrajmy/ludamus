//! Django's event bans (`BansPageView`, `BanDeleteActionView`): the people banned from one
//! event, a ban added by username or email, and a ban removed. A banned person's chat pass
//! on the sphere is taken back as the ban is written. Every id the request names is scoped
//! to the event.

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::http::handlers::parley_api::full_name;
use crate::http::panel::{Panel, panel};
use crate::stamp::Stamp;
use crate::write;

/// Django's `EventBan.reason` column width.
const REASON_MAX_LENGTH: usize = 255;

#[derive(db::FromRow)]
struct BanRecord {
    id: i64,
    name: String,
    email: String,
    reason: String,
    created_at: Stamp,
}

/// Django's `EventBanDTO`, as `panel/bans.html` prints it.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct BanRow {
    id: i64,
    user_name: String,
    reason: String,
    // Django's `date:"SHORT_DATE_FORMAT"`.
    banned_on: String,
}

fn short_date(panel: &Panel, stored: &str) -> String {
    let format = match panel.context.locale {
        crate::http::context::Locale::Pl => "d.m.Y",
        crate::http::context::Locale::En => "m/d/Y",
    };
    panel.context.local(stored).map_or_else(String::new, |at| {
        crate::dates::render(panel.context.locale, &at, format)
    })
}

pub(crate) async fn index(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let event_id = panel.event.id;
    let found: Vec<BanRecord> = db::query!(
        "SELECT b.id AS id, u.name AS name, u.email AS email, b.reason AS reason,
                CAST(b.created_at AS TEXT) AS created_at
           FROM event_ban b JOIN \"user\" u ON u.id = b.user_id
          WHERE b.event_id = {event_id}
          ORDER BY u.name, b.id"
    )
    .select_as()
    .await?;
    let bans: Vec<BanRow> = found
        .into_iter()
        .map(|ban| BanRow {
            banned_on: short_date(&panel, &ban.created_at),
            user_name: full_name(&ban.name, &ban.email),
            id: ban.id,
            reason: ban.reason,
        })
        .collect();
    panel.set_title("Bans");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/Bans", props! { shell, chrome, bans }).into_response())
}

#[laravel::input]
pub(crate) struct BanInput {
    identifier: Option<String>,
    reason: Option<String>,
}

/// Django's `_resolve_user`: the oldest account whose username or email matches, ignoring case.
async fn resolve_user(identifier: &str) -> laravel::Result<Option<i64>> {
    db::query!(
        "SELECT id FROM \"user\"
          WHERE LOWER(username) = LOWER({identifier}) OR LOWER(email) = LOWER({identifier})
          ORDER BY id LIMIT 1"
    )
    .scalar::<i64>()
    .await
}

/// Django's `EventBanService.ban`: the ban (its reason replaced when the person is banned
/// already) and the revocation of their chat pass, in one transaction.
async fn ban(panel: &Panel, identifier: &str, reason: &str) -> laravel::Result<Option<i64>> {
    let event_id = panel.event.id;
    let now = panel.context.now_stored();
    let reason: String = reason.chars().take(REASON_MAX_LENGTH).collect();
    write::transaction(async |_| {
        let Some(user_id) = resolve_user(identifier).await? else {
            return Ok(None);
        };
        db::query!(
            "INSERT INTO event_ban (reason, created_at, event_id, user_id)
             VALUES ({reason}, {now}, {event_id}, {user_id})
             ON CONFLICT (event_id, user_id) DO UPDATE SET reason = excluded.reason"
        )
        .insert()
        .await?;
        crate::parley_push::revoke_event_user(event_id, user_id).await?;
        Ok(Some(user_id))
    })
    .await
}

pub(crate) async fn store(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let input: BanInput = request.parse()?;
    let identifier = input.identifier.unwrap_or_default().trim().to_owned();
    let reason = input.reason.unwrap_or_default().trim().to_owned();
    let banned = if identifier.is_empty() {
        None
    } else {
        ban(&panel, &identifier, &reason).await?
    };
    let back = panel.url("bans/");
    let Some(user_id) = banned else {
        tracing::info!(event_id = panel.event.id, "event ban refused: no such person");
        inertia::flash("error", panel.t("No user found with that username or email."))?;
        return Ok(Redirect::to(back).into_response());
    };
    tracing::info!(
        event_id = panel.event.id,
        user_id,
        by = panel.user_id,
        "event ban added"
    );
    inertia::flash("success", panel.t("User banned from the event."))?;
    Ok(Redirect::to(back).into_response())
}

/// Django's `EventBanRepository.unban`: a ban of another event matches nothing, and the
/// page says the same either way, as Django's does.
pub(crate) async fn destroy(
    Params((slug, ban_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let event_id = panel.event.id;
    let removed = write::transaction(async |_| {
        db::query!("DELETE FROM event_ban WHERE id = {ban_id} AND event_id = {event_id}")
            .update()
            .await
    })
    .await?;
    tracing::info!(event_id, ban_id, removed, by = panel.user_id, "event ban removed");
    inertia::flash("success", panel.t("Ban removed."))?;
    Ok(Redirect::to(panel.url("bans/")).into_response())
}
