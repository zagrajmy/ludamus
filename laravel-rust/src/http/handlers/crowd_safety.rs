//! The profile's Safety page (Django's `ProfileShadowbanPageView` and `ShadowbanRepository`):
//! the people the viewer has met at sessions, who they shadowbanned, and the forms to ban or
//! unban. Every write is the viewer's own `shadowban` row; a target is named by slug or by
//! username or email, and never the viewer themself.

use std::collections::HashMap;

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::avatar::Avatar;
use crate::http::context::Context;
use crate::http::handlers::crowd::{ProfileTab, fields, sidebar, signed_in};
use crate::http::shell::{display_name, set_title, shell};
use crate::stamp::Stamp;

const SAFETY_URL: &str = "/crowd/profile/safety/";
/// Django's `DEFAULT_NAME`: the label of a person with no public name.
const DEFAULT_NAME: &str = "Andrzej";

/// A session the viewer and a player were both at (Django's `ShadowbanMeetSessionDTO`).
#[derive(Serialize, TS, db::FromRow)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct MetSession {
    #[serde(skip)]
    user_id: i64,
    session_id: i64,
    title: String,
    event_slug: String,
    event_name: String,
    sphere_name: String,
    sphere_domain: String,
}

/// Django's `ShadowbanCandidateDTO`.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct Candidate {
    name: String,
    slug: String,
    avatar_url: Option<String>,
    is_shadowbanned: bool,
    met_sessions: Vec<MetSession>,
}

#[derive(db::FromRow)]
struct PlayerRow {
    id: i64,
    name: String,
    email: String,
    slug: String,
    avatar_url: String,
    uploaded_avatar: String,
    avatar_source: String,
    banned: bool,
}

/// Django's `list_candidates`: whoever played in a session the viewer ran, played confirmed
/// beside the viewer, or was shadowbanned by them; the banned first, then by name.
async fn candidates(owner_id: i64) -> laravel::Result<Vec<Candidate>> {
    let players: Vec<PlayerRow> = db::query!(
        "SELECT u.id AS id, u.name AS name, u.email AS email, u.slug AS slug,
                u.avatar_source AS avatar_source, u.uploaded_avatar AS uploaded_avatar, u.avatar_url AS avatar_url,
                EXISTS (SELECT 1 FROM shadowban b WHERE b.owner_id = {owner_id} AND b.target_id = u.id) AS banned
           FROM \"user\" u
          WHERE u.id <> {owner_id} AND u.id IN (
                SELECT p.user_id FROM session s JOIN session_participant p ON p.session_id = s.id
                 WHERE s.presenter_id = {owner_id}
                UNION ALL
                SELECT p.user_id FROM session_participant mine
                  JOIN session_participant p ON p.session_id = mine.session_id
                 WHERE mine.user_id = {owner_id} AND mine.status = 'confirmed' AND p.status = 'confirmed'
                UNION ALL
                SELECT b.target_id FROM shadowban b WHERE b.owner_id = {owner_id})
          ORDER BY u.name"
    )
    .select_as()
    .await?;
    // A presenter can also play. Deduplicate (player, session) before fetching the session details.
    let met: Vec<MetSession> = db::query!(
        "WITH met AS (
             SELECT p.user_id, p.session_id FROM session s JOIN session_participant p ON p.session_id = s.id
              WHERE s.presenter_id = {owner_id} AND p.user_id <> {owner_id}
             UNION
             SELECT p.user_id, p.session_id FROM session_participant mine
               JOIN session_participant p ON p.session_id = mine.session_id
              WHERE mine.user_id = {owner_id} AND mine.status = 'confirmed' AND p.status = 'confirmed'
                AND p.user_id <> {owner_id}
         )
         SELECT m.user_id AS user_id, s.id AS session_id, s.title AS title, e.slug AS event_slug,
                e.name AS event_name, sp.name AS sphere_name, site.domain AS sphere_domain
           FROM met m
           JOIN session s ON s.id = m.session_id
           JOIN event e ON e.id = s.event_id
           JOIN sphere sp ON sp.id = e.sphere_id
           JOIN django_site site ON site.id = sp.site_id"
    )
    .select_as()
    .await?;
    let mut by_player: HashMap<i64, Vec<MetSession>> = HashMap::new();
    for session in met {
        by_player.entry(session.user_id).or_default().push(session);
    }
    let mut candidates: Vec<Candidate> = players
        .into_iter()
        .map(|player| {
            let mut met_sessions = by_player.remove(&player.id).unwrap_or_default();
            met_sessions.sort_by_key(|session| session.title.to_lowercase());
            let shown = display_name(&player.name, &player.email);
            Candidate {
                avatar_url: Avatar {
                    source: &player.avatar_source,
                    uploaded: &player.uploaded_avatar,
                    provider: &player.avatar_url,
                    email: &player.email,
                }
                .url(),
                name: if shown.is_empty() {
                    DEFAULT_NAME.to_owned()
                } else {
                    shown
                },
                slug: player.slug,
                is_shadowbanned: player.banned,
                met_sessions,
            }
        })
        .collect();
    candidates.sort_by_key(|candidate| !candidate.is_shadowbanned);
    Ok(candidates)
}

pub(crate) async fn show(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = match signed_in(&context) {
        Ok(viewer) => viewer,
        Err(response) => return Ok(response),
    };
    let candidates = candidates(viewer.id).await?;
    let sidebar = sidebar(&context, viewer, ProfileTab::Safety).await?;
    set_title(&context, &context.locale.t("Shadowbanned players"), true);
    let shell = shell(&context).await?;
    Ok(inertia::render("Profile/Safety", props! { shell, sidebar, candidates }).into_response())
}

/// Django's `ProfileShadowbanPageView.post`: a ban by username or email, or a ban or unban of
/// a listed person by slug. Neither says whether the person exists.
pub(crate) async fn update(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let owner_id = match signed_in(&context) {
        Ok(viewer) => viewer.id,
        Err(response) => return Ok(response),
    };
    let form = fields(&request)?;
    let field = |name: &str| form.get(name).map_or("", String::as_str);
    let now = context.now_stored();
    let locale = context.locale;
    let identifier = field("identifier").trim();
    if !identifier.is_empty() {
        let target: Option<i64> = db::query!(
            "SELECT id FROM \"user\" WHERE lower(username) = lower({identifier}) OR lower(email) = lower({identifier})
              ORDER BY id LIMIT 1"
        )
        .scalar::<i64>()
        .await?;
        if let Some(target_id) = target.filter(|target_id| *target_id != owner_id) {
            ban(owner_id, target_id, &now).await?;
        }
        inertia::flash(
            "success",
            locale.t("If a matching player exists, they have been shadowbanned."),
        )?;
        return Ok(Redirect::to(SAFETY_URL).into_response());
    }
    let slug = field("slug");
    if !slug.is_empty() {
        let target: Option<i64> = db::query!("SELECT id FROM \"user\" WHERE slug = {slug}")
            .scalar::<i64>()
            .await?;
        let target_id = target.ok_or_else(|| laravel::abort(404))?;
        let banned = field("banned") == "true";
        if target_id != owner_id {
            if banned {
                ban(owner_id, target_id, &now).await?;
            } else {
                db::query!("DELETE FROM shadowban WHERE owner_id = {owner_id} AND target_id = {target_id}")
                    .delete()
                    .await?;
            }
        }
        crate::note!(owner = owner_id, banned, "Shadowban set");
        let message = if banned {
            locale.t("Player shadowbanned.")
        } else {
            locale.t("Shadowban removed.")
        };
        inertia::flash("success", message)?;
    }
    Ok(Redirect::to(SAFETY_URL).into_response())
}

/// Django's `get_or_create`: a second ban of the same person changes nothing.
async fn ban(owner_id: i64, target_id: i64, now: &Stamp) -> laravel::Result<()> {
    db::query!(
        "INSERT INTO shadowban (created_at, owner_id, target_id) VALUES ({now}, {owner_id}, {target_id})
         ON CONFLICT (owner_id, target_id) DO NOTHING"
    )
    .insert()
    .await?;
    Ok(())
}
