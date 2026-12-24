//! The signed-in person's parties and companions (Django's `user/views.py` party views,
//! `ProfileCompanionsPageView`, `PartyService` and `PartyRepository`). Every id in a request
//! is looked up through the viewer's own memberships, leadership or companions.

macro_rules! viewer_or_login {
    ($context:expr) => {
        match signed_in(&$context) {
            Ok(viewer) => viewer,
            Err(response) => return Ok(response),
        }
    };
}
mod companions;
mod invites;
mod pages;

use laravel::http::Redirect;
use laravel::prelude::*;
use laravel::{db, inertia};

use crate::http::context::Context;
use crate::http::handlers::crowd::{fields, signed_in};
use crate::parley_owned::Owner;
use crate::write;

pub(crate) use companions::{add_companion, companions_index, create_companion, update_companion};
pub(crate) use invites::{accept_invite, decline_invite, invite, invite_link, join, join_page};
pub(crate) use pages::{Consent, index, show};

const PARTIES_URL: &str = "/crowd/profile/parties/";

const NAME_MAX_LENGTH: usize = 255;

const INVITE_TOKEN_LENGTH: usize = 43;

fn party_url(party_id: i64) -> String {
    format!("{PARTIES_URL}{party_id}/")
}

fn go(to: String) -> Response {
    Redirect::to(to).into_response()
}

/// Django's `forms.CharField` with `max_length`: stripped, required, not too long.
fn clean_name(raw: Option<&String>) -> Option<String> {
    let name = raw.map_or("", |raw| raw.trim());
    (!name.is_empty() && name.chars().count() <= NAME_MAX_LENGTH).then(|| name.to_owned())
}

/// Django's `PartyCreateActionView`: the party and its leader's membership.
pub(crate) async fn create(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = viewer_or_login!(context);
    let form = fields(&request)?;
    let Some(name) = clean_name(form.get("name")) else {
        inertia::flash(
            "error",
            context
                .locale
                .t("Could not create this party. Check its name and try again."),
        )?;
        return Ok(go(PARTIES_URL.to_owned()));
    };
    let leader_id = viewer.id;
    let now = context.now_stored();
    let token = laravel::str::random(INVITE_TOKEN_LENGTH);
    let party_id = write::transaction(async |tx| {
        let party_id = db::query!(
            tx,
            "INSERT INTO party (name, created_at, leader_id, invite_token)
             VALUES ({name}, {now}, {leader_id}, {token}) RETURNING id"
        )
        .insert_returning_id()
        .await?
        .ok_or_else(|| laravel::abort(500))?;
        db::query!(
            tx,
            "INSERT INTO party_membership (consent_mode, status, member_id, party_id)
             VALUES ('accept_by_default', 'active', {leader_id}, {party_id})"
        )
        .insert()
        .await?;
        Ok(party_id)
    })
    .await?;
    crate::note!(party_id, leader_id, "party created");
    inertia::flash("success", context.locale.t("Party created."))?;
    Ok(go(party_url(party_id)))
}

/// Django's `PartyRenameActionView`: only the leader renames.
pub(crate) async fn rename(Params(party_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = viewer_or_login!(context);
    let form = fields(&request)?;
    let leader_id = viewer.id;
    let renamed = match clean_name(form.get("name")) {
        Some(name) => {
            db::query!("UPDATE party SET name = {name} WHERE id = {party_id} AND leader_id = {leader_id}")
                .update()
                .await?
                > 0
        }
        None => false,
    };
    if renamed {
        crate::note!(party_id, leader_id, "party renamed");
        inertia::flash("success", context.locale.t("Party renamed."))?;
    } else {
        inertia::flash("error", context.locale.t("Could not rename this party."))?;
    }
    Ok(go(party_url(party_id)))
}

/// Django's `PartyDeleteActionView`: the leader's party, its memberships, and the board's
/// links to it cleared (`SET_NULL`).
pub(crate) async fn destroy(Params(party_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = viewer_or_login!(context);
    let leader_id = viewer.id;
    let deleted = write::transaction(async |tx| {
        write::lock_row("party", party_id).await?;
        let owned = db::query!(
            tx,
            "SELECT COUNT(*) FROM party WHERE id = {party_id} AND leader_id = {leader_id}"
        )
        .scalar::<i64>()
        .await?
        .unwrap_or(0);
        if owned == 0 {
            return Ok(false);
        }
        db::query!(tx, "UPDATE listing SET party_id = NULL WHERE party_id = {party_id}")
            .update()
            .await?;
        db::query!(
            tx,
            "UPDATE listing_response SET party_id = NULL WHERE party_id = {party_id}"
        )
        .update()
        .await?;
        db::query!(
            tx,
            "UPDATE session_participant SET party_id = NULL WHERE party_id = {party_id}"
        )
        .update()
        .await?;
        db::query!(tx, "DELETE FROM party_membership WHERE party_id = {party_id}")
            .delete()
            .await?;
        db::query!(
            tx,
            "DELETE FROM party WHERE id = {party_id} AND leader_id = {leader_id}"
        )
        .delete()
        .await?;
        crate::parley_owned::sync(Owner::Party, party_id).await?;
        Ok(true)
    })
    .await?;
    if deleted {
        crate::note!(party_id, leader_id, "party deleted");
        inertia::flash("success", context.locale.t("Party deleted."))?;
    } else {
        inertia::flash("error", context.locale.t("Could not delete this party."))?;
    }
    Ok(go(PARTIES_URL.to_owned()))
}

/// Django's `PartyMemberRemoveActionView`: the leader removes anyone but themselves.
pub(crate) async fn remove_member(
    Params((party_id, membership_id)): Params<(i64, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = viewer_or_login!(context);
    let leader_id = viewer.id;
    let status: Option<String> = write::transaction(async |tx| {
        write::lock_row("party", party_id).await?;
        let status = db::query!(
            tx,
            "SELECT m.status FROM party_membership m JOIN party p ON p.id = m.party_id
              WHERE m.id = {membership_id} AND m.party_id = {party_id} AND p.leader_id = {leader_id}
                AND m.member_id <> {leader_id}"
        )
        .scalar::<String>()
        .await?;
        if status.is_some() {
            db::query!(tx, "DELETE FROM party_membership WHERE id = {membership_id}")
                .delete()
                .await?;
            crate::parley_owned::sync(Owner::Party, party_id).await?;
        }
        Ok(status)
    })
    .await?;
    let locale = context.locale;
    match status.as_deref() {
        Some("invited") => inertia::flash("success", locale.t("Invitation withdrawn."))?,
        Some(_) => inertia::flash("success", locale.t("Member removed."))?,
        None => inertia::flash("error", locale.t("Could not remove this member."))?,
    }
    if status.is_some() {
        crate::note!(party_id, membership_id, leader_id, "party member removed");
    }
    Ok(go(party_url(party_id)))
}

/// Django's `PartyConsentActionView`: a member who is neither the leader nor a companion
/// grants or takes back the leader's right to sign them up without asking.
pub(crate) async fn consent(Params(party_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = viewer_or_login!(context);
    let form = fields(&request)?;
    let locale = context.locale;
    let Some(mode) = form.get("mode").and_then(|raw| Consent::parse(raw)) else {
        inertia::flash("error", locale.t("Could not change this setting."))?;
        return Ok(go(party_url(party_id)));
    };
    let viewer_id = viewer.id;
    let raw_mode = mode.as_str();
    let updated = db::query!(
        "UPDATE party_membership SET consent_mode = {raw_mode}
          WHERE party_id = {party_id} AND member_id = {viewer_id} AND status = 'active'
            AND party_id NOT IN (SELECT id FROM party WHERE leader_id = {viewer_id})
            AND member_id NOT IN (SELECT id FROM \"user\" WHERE user_type = 'connected')"
    )
    .update()
    .await?;
    if updated == 0 {
        inertia::flash("error", locale.t("Could not change this setting."))?;
    } else if mode == Consent::AcceptByDefault {
        inertia::flash("success", locale.t("The leader can now sign you up without asking."))?;
    } else {
        inertia::flash("success", locale.t("We ask before each signup again."))?;
    }
    Ok(go(party_url(party_id)))
}

/// Django's `PartyLeaveActionView`: an active member who does not lead it.
pub(crate) async fn leave(Params(party_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = viewer_or_login!(context);
    let viewer_id = viewer.id;
    let left = write::transaction(async |_| {
        write::lock_row("party", party_id).await?;
        let left = db::query!(
            "DELETE FROM party_membership
              WHERE party_id = {party_id} AND member_id = {viewer_id} AND status = 'active'
                AND party_id NOT IN (SELECT id FROM party WHERE leader_id = {viewer_id})"
        )
        .delete()
        .await?;
        if left > 0 {
            crate::parley_owned::sync(Owner::Party, party_id).await?;
        }
        Ok(left)
    })
    .await?;
    if left > 0 {
        crate::note!(party_id, viewer_id, "left party");
        inertia::flash("success", context.locale.t("You left the party."))?;
    } else {
        inertia::flash("error", context.locale.t("Could not leave this party."))?;
    }
    Ok(go(PARTIES_URL.to_owned()))
}
