//! Invitations: by name, by link, and the answer to one.

use laravel::db;
use laravel::inertia::{self, props};
use laravel::prelude::*;

use crate::bell::{self, Bell};
use crate::http::context::{Context, Locale};
use crate::http::handlers::crowd::{fields, signed_in};
use crate::http::handlers::crowd_parties::pages::user_name;
use crate::http::handlers::crowd_parties::{INVITE_TOKEN_LENGTH, PARTIES_URL, go, party_url};
use crate::http::shell::{set_title, shell};
use crate::parley_owned::Owner;
use crate::stamp::Stamp;
use crate::write;

#[derive(db::FromRow)]
pub(super) struct InvitableRow {
    pub(super) id: i64,
    language: String,
}

/// Django's `PartyRepository.find_invitable_users`: an active account by email, else by
/// Discord username (two at most, to tell an ambiguous one).
pub(super) async fn invitable(identifier: &str) -> laravel::Result<Vec<InvitableRow>> {
    let identifier = identifier.trim().trim_start_matches('@').to_owned();
    if identifier.is_empty() {
        return Ok(Vec::new());
    }
    let by_email: Vec<InvitableRow> = db::query!(
        "SELECT id, language FROM \"user\" WHERE user_type = 'active' AND LOWER(email) = LOWER({identifier})
          ORDER BY id LIMIT 1"
    )
    .select_as()
    .await?;
    if !by_email.is_empty() {
        return Ok(by_email);
    }
    db::query!(
        "SELECT id, language FROM \"user\" WHERE user_type = 'active' AND LOWER(discord_username) = LOWER({identifier})
          ORDER BY id LIMIT 2"
    )
    .select_as()
    .await
}

#[derive(db::FromRow)]
pub(super) struct ActiveMembership {
    pub(super) party_name: String,
    actor_name: String,
    actor_email: String,
}

/// Django's `read_active_member_party`: the party the viewer is an active member of.
pub(super) async fn active_membership(viewer_id: i64, party_id: i64) -> laravel::Result<Option<ActiveMembership>> {
    db::query!(
        "SELECT p.name AS party_name, u.name AS actor_name, u.email AS actor_email
           FROM party_membership m JOIN party p ON p.id = m.party_id JOIN \"user\" u ON u.id = m.member_id
          WHERE m.party_id = {party_id} AND m.member_id = {viewer_id} AND m.status = 'active'"
    )
    .select_one_as()
    .await
}

pub(super) enum InviteOutcome {
    Invited,
    AlreadyMember,
    Ambiguous,
    NoSuchUser,
}

/// Django's `notify_party_invite`: the invitee's bell and mail, in the invitee's language.
pub(super) async fn ring_invitee(
    lead: &ActiveMembership,
    user: &InvitableRow,
    url: &str,
    now: &Stamp,
) -> laravel::Result<()> {
    let speaks = Locale::of(&user.language);
    let party_name = if lead.party_name.is_empty() {
        speaks.t("their party")
    } else {
        lead.party_name.clone()
    };
    let title = speaks
        .t("%(member)s invited you to %(party)s")
        .replace("%(member)s", &user_name(&lead.actor_name, &lead.actor_email))
        .replace("%(party)s", &party_name);
    let body = speaks.t(
        "Join to enroll in sessions together. We ask before each signup unless you allow the leader to sign you up directly.",
    );
    bell::deliver(
        user.id,
        Bell {
            kind: "party_invite",
            title: &title,
            body: &body,
            url,
            payload: "{}",
        },
        now,
    )
    .await
}

/// Django's `PartyInviteActionView` and `PartyService.invite`, with the invitee's bell.
pub(crate) async fn invite(Params(party_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = viewer_or_login!(context);
    let form = fields(&request)?;
    let identifier = form.get("identifier").map_or("", |raw| raw.trim()).to_owned();
    let locale = context.locale;
    if identifier.is_empty() {
        inertia::flash("error", locale.t("Enter an email or Discord username."))?;
        return Ok(go(party_url(party_id)));
    }
    let viewer_id = viewer.id;
    let now = context.now_stored();
    let url = format!("{}{PARTIES_URL}", context.root_origin());
    // The membership, its bell and its mail job commit together.
    let outcome = write::transaction(async |_| {
        write::lock_row("party", party_id).await?;
        let Some(lead) = active_membership(viewer_id, party_id).await? else {
            return Ok(InviteOutcome::NoSuchUser);
        };
        let matches = invitable(&identifier).await?;
        let [user] = matches.as_slice() else {
            return Ok(if matches.is_empty() {
                InviteOutcome::NoSuchUser
            } else {
                InviteOutcome::Ambiguous
            });
        };
        let user_id = user.id;
        let created = db::query!(
            "INSERT INTO party_membership (consent_mode, status, member_id, party_id)
             VALUES ('accept_invites', 'invited', {user_id}, {party_id})
             ON CONFLICT (party_id, member_id) DO NOTHING"
        )
        .update()
        .await?;
        if created == 0 {
            return Ok(InviteOutcome::AlreadyMember);
        }
        ring_invitee(&lead, user, &url, &now).await?;
        Ok(InviteOutcome::Invited)
    })
    .await?;
    match outcome {
        InviteOutcome::Invited => {
            crate::note!(party_id, viewer_id, "party invite sent");
            inertia::flash("success", locale.t("Invitation sent."))?;
        }
        InviteOutcome::AlreadyMember => inertia::flash("success", locale.t("This person is already in the party."))?,
        InviteOutcome::Ambiguous => inertia::flash(
            "error",
            locale.t("More than one account uses that Discord username. Invite them by email instead."),
        )?,
        InviteOutcome::NoSuchUser => inertia::flash(
            "error",
            locale.t(
                "No account matches that email or Discord username. Ask them to sign up first, share your invite link, or add them as a companion you enroll yourself.",
            ),
        )?,
    }
    Ok(go(party_url(party_id)))
}

/// Django's `PartyInviteLinkActionView`: a fresh join token for the leader's party.
pub(crate) async fn invite_link(Params(party_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = viewer_or_login!(context);
    let leader_id = viewer.id;
    let token = laravel::str::random(INVITE_TOKEN_LENGTH);
    let updated =
        db::query!("UPDATE party SET invite_token = {token} WHERE id = {party_id} AND leader_id = {leader_id}")
            .update()
            .await?;
    if updated > 0 {
        crate::note!(party_id, leader_id, "party invite link regenerated");
        inertia::flash("success", context.locale.t("Invite link regenerated."))?;
    } else {
        inertia::flash("error", context.locale.t("Could not regenerate the invite link."))?;
    }
    Ok(go(party_url(party_id)))
}

/// Django's `PartyInviteAcceptActionView` and `PartyInviteDeclineActionView`: only the
/// invitee's own pending invitation.
pub(crate) async fn accept_invite(Params(membership_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = viewer_or_login!(context);
    let viewer_id = viewer.id;
    let accepted = write::transaction(async |_| {
        let party_id =
            db::query!("SELECT party_id FROM party_membership WHERE id = {membership_id} AND member_id = {viewer_id}")
                .scalar::<i64>()
                .await?
                .unwrap_or_default();
        // SAFETY: every write to a party's members takes the party first, or this and the
        // party's deletion wait for each other.
        write::lock_row("party", party_id).await?;
        let accepted = db::query!(
            "UPDATE party_membership SET status = 'active'
              WHERE id = {membership_id} AND member_id = {viewer_id} AND status = 'invited'"
        )
        .update()
        .await?;
        if accepted > 0 {
            crate::parley_owned::sync(Owner::Party, party_id).await?;
        }
        Ok(accepted)
    })
    .await?;
    if accepted > 0 {
        crate::note!(membership_id, viewer_id, "party invite accepted");
        inertia::flash("success", context.locale.t("You joined the party."))?;
    } else {
        inertia::flash("error", context.locale.t("This invitation is no longer valid."))?;
    }
    Ok(go(PARTIES_URL.to_owned()))
}

pub(crate) async fn decline_invite(Params(membership_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = viewer_or_login!(context);
    let viewer_id = viewer.id;
    let declined = db::query!(
        "DELETE FROM party_membership WHERE id = {membership_id} AND member_id = {viewer_id} AND status = 'invited'"
    )
    .delete()
    .await?;
    if declined > 0 {
        crate::note!(membership_id, viewer_id, "party invite declined");
        inertia::flash("success", context.locale.t("Invitation declined."))?;
    } else {
        inertia::flash("error", context.locale.t("This invitation is no longer valid."))?;
    }
    Ok(go(PARTIES_URL.to_owned()))
}

#[derive(db::FromRow)]
pub(super) struct InvitableParty {
    pub(super) id: i64,
    pub(super) name: String,
    pub(super) leader_name: String,
    pub(super) leader_email: String,
    already_member: bool,
}

/// Django's `read_party_by_invite_token`: the party the link names, if any.
pub(super) async fn invitable_party(token: &str, viewer_id: i64) -> laravel::Result<Option<InvitableParty>> {
    if token.is_empty() {
        return Ok(None);
    }
    db::query!(
        "SELECT p.id AS id, p.name AS name, u.name AS leader_name, u.email AS leader_email,
                EXISTS (SELECT 1 FROM party_membership m WHERE m.party_id = p.id
                          AND m.member_id = {viewer_id} AND m.status = 'active') AS already_member
           FROM party p JOIN \"user\" u ON u.id = p.leader_id
          WHERE p.invite_token = {token}
          ORDER BY p.id LIMIT 1"
    )
    .select_one_as()
    .await
}

/// Django's `PartyJoinPageView.get`: who invites, and a button to join.
pub(crate) async fn join_page(Params(token): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = viewer_or_login!(context);
    let Some(party) = invitable_party(&token, viewer.id).await? else {
        inertia::flash("error", context.locale.t("This invite link is invalid."))?;
        return Ok(go(PARTIES_URL.to_owned()));
    };
    if party.already_member {
        return Ok(go(party_url(party.id)));
    }
    let leader = crate::http::handlers::parley_api::full_name(&party.leader_name, &party.leader_email);
    set_title(&context, &context.locale.t("Join party"), true);
    let shell = shell(&context).await?;
    Ok(inertia::render("Profile/PartyJoin", props! { shell, name => party.name, leader }).into_response())
}

/// Django's `PartyService.join_via_link`: an active membership, from an invitation or anew,
/// and the party's chat in step, in one transaction. `None` where the token names no party.
pub(super) async fn join_via_link(token: &str, user_id: i64) -> laravel::Result<Option<(i64, bool)>> {
    if token.is_empty() {
        return Ok(None);
    }
    write::transaction(async |_| {
        let Some(party_id) = db::query!("SELECT id FROM party WHERE invite_token = {token} ORDER BY id LIMIT 1")
            .scalar::<i64>()
            .await?
        else {
            return Ok(None);
        };
        if !write::lock_row("party", party_id).await? {
            return Ok(None);
        }
        let created = db::query!(
            "INSERT INTO party_membership (consent_mode, status, member_id, party_id)
             VALUES ('accept_invites', 'active', {user_id}, {party_id})
             ON CONFLICT (party_id, member_id) DO NOTHING"
        )
        .update()
        .await?;
        let accepted = db::query!(
            "UPDATE party_membership SET status = 'active'
              WHERE party_id = {party_id} AND member_id = {user_id} AND status = 'invited'"
        )
        .update()
        .await?;
        let joined = created > 0 || accepted > 0;
        if joined {
            crate::parley_owned::sync(Owner::Party, party_id).await?;
        }
        Ok(Some((party_id, joined)))
    })
    .await
}

/// Django's `PartyJoinPageView.post`.
pub(crate) async fn join(Params(token): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = viewer_or_login!(context);
    let viewer_id = viewer.id;
    let Some((party_id, joined)) = join_via_link(&token, viewer_id).await? else {
        crate::note!(viewer_id, "party join refused: the link names no party");
        inertia::flash("error", context.locale.t("This invite link is invalid."))?;
        return Ok(go(PARTIES_URL.to_owned()));
    };
    if joined {
        crate::note!(party_id, viewer_id, "joined party by link");
        inertia::flash("success", context.locale.t("You joined the party."))?;
    } else {
        inertia::flash("info", context.locale.t("You're already in this party."))?;
    }
    Ok(go(party_url(party_id)))
}
