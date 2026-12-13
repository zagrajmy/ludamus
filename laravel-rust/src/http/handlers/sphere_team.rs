//! The sphere panel's Team page and the invitation links that grow the team (Django's
//! `sphere/team.py`). Only a token's SHA-256 is stored; the link itself exists once, in an
//! encrypted cookie the invite action hands to the next Team page render. Every invitation
//! id and token is read against the sphere the host serves.

use crate::write;
use laravel::cookie::Cookie;
use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use sha2::{Digest, Sha256};
use ts_rs::TS;

use crate::django_session::hex;
use crate::http::context::{Context, parse_stored, stored};
use crate::http::panel::{Refusal, SpherePanel};
use crate::http::shell::{encode_next, set_title, shell};
use crate::stamp::Stamp;

const TEAM_URL: &str = "/multiverse/panel/team/";
const ISSUED_COOKIE: &str = "sphere_invitation_issued";
const ISSUED_MAX_AGE_SECONDS: i64 = 300;
const TOKEN_LENGTH: usize = 43;
const NOTE_MAX_LENGTH: usize = 100;
const LIFETIME_SECONDS: i64 = 7 * 24 * 60 * 60;
const SECONDS_PER_DAY: i64 = 24 * 60 * 60;
const SECONDS_PER_HOUR: i64 = 60 * 60;
const SECONDS_PER_MINUTE: i64 = 60;

/// Django's `SphereRole`.
#[derive(Serialize, TS, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
#[ts(export, rename = "TeamRole")]
pub(crate) enum Role {
    Manager,
    Comms,
}

impl Role {
    fn parse(value: &str) -> Option<Self> {
        match value {
            "manager" => Some(Self::Manager),
            "comms" => Some(Self::Comms),
            _ => None,
        }
    }

    const fn stored(self) -> &'static str {
        match self {
            Self::Manager => "manager",
            Self::Comms => "comms",
        }
    }
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct TeamMember {
    user_id: i64,
    name: String,
    email: Option<String>,
    role: Role,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct OpenInvitation {
    id: i64,
    role: Role,
    note: String,
    invited_by: String,
    expires_in: String,
    // The full link, on the one render right after it was created or reissued.
    link: Option<String>,
}

/// What a join link offers, and to whom.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct JoinPage {
    sphere_name: String,
    // The role the open invitation grants, absent when the link no longer works.
    offered_role: Option<Role>,
    invited_by: String,
    // Set when the viewer is already on the team, whatever the link's state.
    member_role: Option<Role>,
    // "Name (email)" or the email, for a signed-in viewer.
    joining_as: Option<String>,
    login_url: String,
}

#[derive(db::FromRow)]
struct MemberRow {
    user_id: i64,
    name: String,
    email: String,
    role: String,
}

#[derive(db::FromRow)]
struct InvitationRow {
    id: i64,
    role: String,
    note: String,
    invited_by: String,
    expires_at: Stamp,
}

fn token_hash(token: &str) -> String {
    hex(&Sha256::digest(token.as_bytes()))
}

/// Django's `timeuntil(moment, depth=1)`: the largest whole unit left.
fn expires_in(context: &Context, expires_at: &str) -> String {
    let left = parse_stored(expires_at).map_or(0, |at| at.as_second().saturating_sub(context.now.as_second()));
    let (count, singular, plural) = if left >= SECONDS_PER_DAY {
        (left / SECONDS_PER_DAY, "%(num)d day", "%(num)d days")
    } else if left >= SECONDS_PER_HOUR {
        (left / SECONDS_PER_HOUR, "%(num)d hour", "%(num)d hours")
    } else {
        (left / SECONDS_PER_MINUTE, "%(num)d minute", "%(num)d minutes")
    };
    let count = u64::try_from(count).unwrap_or(0);
    context
        .locale
        .n(singular, plural, count)
        .replace("%(num)d", &count.to_string())
}

async fn admitted(request: &Request, writes: bool) -> laravel::Result<Result<SpherePanel, Response>> {
    Ok(SpherePanel::load(request, writes)
        .await?
        .map_err(|refusal: Refusal| Response::from(refusal)))
}

fn can_invite(context: &Context) -> bool {
    context
        .viewer
        .as_ref()
        .is_some_and(|viewer| viewer.is_superuser || viewer.sphere_role.as_deref() == Some("manager"))
}

/// The `pk:token` the invite action left for this render, if it is still fresh.
fn issued(request: &Request) -> Option<(i64, String)> {
    let value = request.cookie(ISSUED_COOKIE)?;
    let (pk, token) = value.split_once(':')?;
    let pk = pk.parse::<i64>().ok()?;
    if token.is_empty() {
        tracing::warn!("sphere invitation: malformed issued-link cookie ignored");
        return None;
    }
    Some((pk, token.to_owned()))
}

pub(crate) async fn index(request: Request) -> laravel::Result<Response> {
    let panel = match admitted(&request, false).await? {
        Ok(panel) => panel,
        Err(response) => return Ok(response),
    };
    let context = &panel.context;
    let sphere_id = context.sphere.id;
    let rows: Vec<MemberRow> = db::query!(
        "SELECT m.user_id AS user_id, u.name AS name, COALESCE(u.email, '') AS email, m.role AS role
           FROM sphere_managers m JOIN \"user\" u ON u.id = m.user_id
          WHERE m.sphere_id = {sphere_id} ORDER BY u.name, m.id"
    )
    .select_as()
    .await?;
    let members: Vec<TeamMember> = rows
        .into_iter()
        .filter_map(|row| {
            Some(TeamMember {
                role: Role::parse(&row.role)?,
                user_id: row.user_id,
                name: row.name,
                email: Some(row.email).filter(|email| !email.is_empty()),
            })
        })
        .collect();
    let invites = can_invite(context);
    let issued = if invites { issued(&request) } else { None };
    let invitations: Vec<OpenInvitation> = if invites {
        let now = context.now_stored();
        let open: Vec<InvitationRow> = db::query!(
            "SELECT si.id AS id, si.role AS role, si.note AS note, COALESCE(u.name, '') AS invited_by,
                    si.expires_at AS expires_at
               FROM sphere_invitation si LEFT JOIN \"user\" u ON u.id = si.created_by_id
              WHERE si.sphere_id = {sphere_id} AND si.accepted_at IS NULL AND si.expires_at > {now}
              ORDER BY si.creation_time DESC, si.id DESC"
        )
        .select_as()
        .await?;
        open.into_iter()
            .filter_map(|row| {
                let link = issued
                    .as_ref()
                    .filter(|(pk, _)| *pk == row.id)
                    .map(|(_, token)| format!("{}/multiverse/join/{token}/", context.sphere_origin()));
                Some(OpenInvitation {
                    role: Role::parse(&row.role)?,
                    expires_in: expires_in(context, &row.expires_at),
                    id: row.id,
                    note: row.note,
                    invited_by: row.invited_by,
                    link,
                })
            })
            .collect()
    } else {
        Vec::new()
    };
    set_title(context, &panel.t("Team"), false);
    let shell = shell(context).await?;
    let chrome = panel.chrome().await?;
    let response = inertia::render(
        "Sphere/Team",
        props! { shell, chrome, members, invitations, canInvite => invites, viewerId => context.viewer.as_ref().map(|viewer| viewer.id) },
    )
    .into_response();
    Ok(if request.cookie(ISSUED_COOKIE).is_some() {
        response.without_cookie(Cookie::new(ISSUED_COOKIE, "").path(TEAM_URL))
    } else {
        response
    })
}

fn hand_over(id: i64, token: &str) -> Response {
    Redirect::to(TEAM_URL.to_owned())
        .with_cookie(
            Cookie::new(ISSUED_COOKIE, format!("{id}:{token}"))
                .path(TEAM_URL)
                .max_age(laravel::time::SignedDuration::from_secs(ISSUED_MAX_AGE_SECONDS))
                .http_only(true),
        )
        .into_response()
}

#[laravel::input]
pub(crate) struct InviteInput {
    role: Option<String>,
    note: Option<String>,
}

pub(crate) async fn invite(request: Request) -> laravel::Result<Response> {
    let panel = match admitted(&request, true).await? {
        Ok(panel) => panel,
        Err(response) => return Ok(response),
    };
    let input: InviteInput = request.parse()?;
    let note = input.note.unwrap_or_default().trim().to_owned();
    let role = input.role.as_deref().and_then(Role::parse);
    let Some(role) = role.filter(|_| note.chars().count() <= NOTE_MAX_LENGTH) else {
        let message = if note.chars().count() > NOTE_MAX_LENGTH {
            panel
                .t("Keep the note to %(limit)d characters.")
                .replace("%(limit)d", &NOTE_MAX_LENGTH.to_string())
        } else {
            panel.t("Pick a role for the invitation.")
        };
        inertia::flash("error", message)?;
        return Ok(Redirect::to(TEAM_URL.to_owned()).into_response());
    };
    let context = &panel.context;
    let token = laravel::str::random(TOKEN_LENGTH);
    let hash = token_hash(&token);
    let (sphere_id, now) = (context.sphere.id, context.now_stored());
    let expires = stored(
        context
            .now
            .checked_add(laravel::time::SignedDuration::from_secs(LIFETIME_SECONDS))
            .unwrap_or(context.now),
    );
    let user_id = context.viewer.as_ref().map(|viewer| viewer.id);
    let role_value = role.stored();
    let id = db::query!(
        "INSERT INTO sphere_invitation (role, token_hash, note, creation_time, expires_at, created_by_id, sphere_id)
         VALUES ({role_value}, {hash}, {note}, {now}, {expires}, {user_id}, {sphere_id}) RETURNING id"
    )
    .insert_returning_id()
    .await?
    .ok_or_else(|| laravel::abort(500))?;
    tracing::info!(
        sphere_id,
        invitation_id = id,
        role = role_value,
        user_id,
        "sphere invitation created"
    );
    let message = if note.is_empty() {
        panel.t("Invitation link ready. Copy it below and send it to the person you're inviting.")
    } else {
        panel
            .t("Invitation link ready. Copy it below and send it to %(name)s.")
            .replace("%(name)s", &note)
    };
    inertia::flash("success", message)?;
    Ok(hand_over(id, &token))
}

/// Django's `reissue`: same role and note, a new token, issuer and week; the old link dies.
pub(crate) async fn reissue(Params(id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let panel = match admitted(&request, true).await? {
        Ok(panel) => panel,
        Err(response) => return Ok(response),
    };
    let context = &panel.context;
    let token = laravel::str::random(TOKEN_LENGTH);
    let hash = token_hash(&token);
    let (sphere_id, now) = (context.sphere.id, context.now_stored());
    let expires = stored(
        context
            .now
            .checked_add(laravel::time::SignedDuration::from_secs(LIFETIME_SECONDS))
            .unwrap_or(context.now),
    );
    let user_id = context.viewer.as_ref().map(|viewer| viewer.id);
    let rotated = db::query!(
        "UPDATE sphere_invitation
            SET token_hash = {hash}, created_by_id = {user_id}, creation_time = {now}, expires_at = {expires}
          WHERE id = {id} AND sphere_id = {sphere_id} AND accepted_at IS NULL AND expires_at > {now}"
    )
    .update()
    .await?;
    tracing::info!(
        sphere_id,
        invitation_id = id,
        reissued = rotated > 0,
        user_id,
        "sphere invitation reissue"
    );
    if rotated == 0 {
        inertia::flash("error", panel.t("That invitation was already used or has expired."))?;
        return Ok(Redirect::to(TEAM_URL.to_owned()).into_response());
    }
    inertia::flash(
        "success",
        panel.t("New link ready. Copy it below: the old one no longer works."),
    )?;
    Ok(hand_over(id, &token))
}

pub(crate) async fn revoke(Params(id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let panel = match admitted(&request, true).await? {
        Ok(panel) => panel,
        Err(response) => return Ok(response),
    };
    let (sphere_id, now) = (panel.context.sphere.id, panel.context.now_stored());
    let deleted = db::query!(
        "DELETE FROM sphere_invitation
          WHERE id = {id} AND sphere_id = {sphere_id} AND accepted_at IS NULL AND expires_at > {now}"
    )
    .delete()
    .await?;
    tracing::info!(
        sphere_id,
        invitation_id = id,
        withdrawn = deleted > 0,
        "sphere invitation withdraw"
    );
    if deleted > 0 {
        inertia::flash("success", panel.t("Invitation withdrawn."))?;
    } else {
        inertia::flash("error", panel.t("That invitation was already used or has expired."))?;
    }
    Ok(Redirect::to(TEAM_URL.to_owned()).into_response())
}

#[derive(db::FromRow)]
struct OpenRow {
    id: i64,
    role: String,
    invited_by: String,
}

async fn open_invitation(context: &Context, token: &str) -> laravel::Result<Option<OpenRow>> {
    let (sphere_id, now, hash) = (context.sphere.id, context.now_stored(), token_hash(token));
    db::query!(
        "SELECT si.id AS id, si.role AS role, COALESCE(u.name, '') AS invited_by
           FROM sphere_invitation si LEFT JOIN \"user\" u ON u.id = si.created_by_id
          WHERE si.sphere_id = {sphere_id} AND si.token_hash = {hash}
            AND si.accepted_at IS NULL AND si.expires_at > {now}"
    )
    .select_one_as()
    .await
}

async fn member_role(sphere_id: i64, user_id: i64) -> laravel::Result<Option<Role>> {
    let role: Option<String> = db::query!(
        "SELECT role FROM sphere_managers WHERE sphere_id = {sphere_id} AND user_id = {user_id} ORDER BY id LIMIT 1"
    )
    .scalar()
    .await?;
    Ok(role.as_deref().and_then(Role::parse))
}

async fn render_join(context: &Context, token: &str) -> laravel::Result<Response> {
    let open = open_invitation(context, token).await?;
    let member = match context.viewer.as_ref() {
        Some(viewer) => member_role(context.sphere.id, viewer.id).await?,
        None => None,
    };
    let page = JoinPage {
        sphere_name: context.sphere.name.clone(),
        offered_role: open.as_ref().and_then(|row| Role::parse(&row.role)),
        invited_by: open.map_or_default(|row| row.invited_by),
        member_role: member,
        joining_as: context.viewer.as_ref().map(|viewer| {
            if viewer.name.is_empty() {
                viewer.email.clone()
            } else {
                format!("{} ({})", viewer.name, viewer.email)
            }
        }),
        login_url: format!("/crowd/auth0/do/login?next={}", encode_next(&context.path)),
    };
    // NOTE: rendered in place, never redirected: in a private sphere every other page is a 404
    // to someone not on the team yet. A link that grants nothing is gone.
    let gone = page.offered_role.is_none() && page.member_role.is_none();
    set_title(context, &context.locale.t("Join the team"), false);
    let shell = shell(context).await?;
    let mut response = inertia::render("Sphere/Join", props! { shell, page }).into_response();
    if gone {
        *response.status_mut() = StatusCode::GONE;
    }
    Ok(response)
}

/// Where a link lands: anyone holding it may read what it grants; joining is the POST.
pub(crate) async fn join(Params(token): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    render_join(&context, &token).await
}

pub(crate) async fn accept(Params(token): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let Some(user_id) = context.viewer.as_ref().map(|viewer| viewer.id) else {
        return Ok(Redirect::to(format!("/crowd/auth0/do/login?next={}", encode_next(&context.path))).into_response());
    };
    let sphere_id = context.sphere.id;
    let now = context.now_stored();
    let hash = token_hash(&token);
    let joined = write::transaction(async |tx| {
        let already: Option<String> = db::query!(
            tx,
            "SELECT role FROM sphere_managers WHERE sphere_id = {sphere_id} AND user_id = {user_id} LIMIT 1"
        )
        .scalar()
        .await?;
        if already.is_some() {
            return Ok(false);
        }
        let open: Option<OpenRow> = db::query!(
            tx,
            "SELECT si.id AS id, si.role AS role, '' AS invited_by FROM sphere_invitation si
              WHERE si.sphere_id = {sphere_id} AND si.token_hash = {hash}
                AND si.accepted_at IS NULL AND si.expires_at > {now}"
        )
        .select_one_as()
        .await?;
        let Some(open) = open else {
            return Ok(false);
        };
        let (id, role) = (open.id, open.role);
        let spent = db::query!(
            tx,
            "UPDATE sphere_invitation SET accepted_by_id = {user_id}, accepted_at = {now}
              WHERE id = {id} AND accepted_at IS NULL"
        )
        .update()
        .await?;
        if spent == 0 {
            return Ok(false);
        }
        db::query!(
            tx,
            "INSERT INTO sphere_managers (sphere_id, user_id, role) VALUES ({sphere_id}, {user_id}, {role})"
        )
        .insert()
        .await?;
        Ok(true)
    })
    .await?;
    tracing::info!(sphere_id, user_id, joined, "sphere invitation accept");
    if joined {
        inertia::flash("success", context.locale.t("You joined the sphere's team."))?;
        return Ok(Redirect::to(TEAM_URL.to_owned()).into_response());
    }
    render_join(&context, &token).await
}
