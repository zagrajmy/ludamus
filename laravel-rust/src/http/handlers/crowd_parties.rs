//! The signed-in person's parties and companions (Django's `user/views.py` party views,
//! `ProfileCompanionsPageView`, `PartyService` and `PartyRepository`). Every id in a request
//! is looked up through the viewer's own memberships, leadership or companions.

use crate::parley_owned::Owner;
use crate::write;
use std::collections::{HashMap, HashSet};

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::dates;
use crate::http::context::{Context, Viewer};
use crate::http::handlers::board_responses;
use crate::http::handlers::crowd::{AvatarRow, ProfileTab, fields, sidebar, signed_in};
use crate::http::handlers::event::{Card, closed_cards};
use crate::http::shell::{display_name, set_title, shell};
use crate::stamp::Stamp;

const PARTIES_URL: &str = "/crowd/profile/parties/";
/// Django's `MAX_COMPANIONS`.
const MAX_COMPANIONS: i64 = 6;
/// Django's `STACK_LIMIT`: faces a party card shows before "+n".
const STACK_LIMIT: usize = 5;
const NAME_MAX_LENGTH: usize = 255;
const INVITE_TOKEN_LENGTH: usize = 43;

fn party_url(party_id: i64) -> String {
    format!("{PARTIES_URL}{party_id}/")
}

fn go(to: String) -> Response {
    Redirect::to(to).into_response()
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, rename = "PartyMembershipStatus")]
pub(crate) enum Status {
    Active,
    Invited,
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, rename = "PartyConsentMode")]
pub(crate) enum Consent {
    AcceptInvites,
    AcceptByDefault,
}

impl Consent {
    fn parse(raw: &str) -> Option<Self> {
        match raw {
            "accept_invites" => Some(Self::AcceptInvites),
            "accept_by_default" => Some(Self::AcceptByDefault),
            _ => None,
        }
    }

    const fn as_str(self) -> &'static str {
        match self {
            Self::AcceptInvites => "accept_invites",
            Self::AcceptByDefault => "accept_by_default",
        }
    }
}

#[derive(db::FromRow)]
struct PartyRow {
    id: i64,
    name: String,
    created_at: Stamp,
    leader_id: i64,
    leader_name: String,
    leader_email: String,
}

#[derive(db::FromRow)]
struct MemberRow {
    party_id: i64,
    membership_id: i64,
    user_id: i64,
    name: String,
    email: String,
    slug: String,
    is_login_less: bool,
    consent_mode: String,
    status: String,
    claim_token: String,
    is_managed_by_viewer: bool,
    avatar_url: String,
    use_gravatar: bool,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
#[expect(
    clippy::struct_excessive_bools,
    reason = "independent facts about one member as the viewer sees them, not states of one machine"
)]
pub(crate) struct PartyMember {
    membership_id: i64,
    user_id: i64,
    name: String,
    slug: String,
    avatar_url: Option<String>,
    is_leader: bool,
    is_login_less: bool,
    is_viewer: bool,
    is_managed_by_viewer: bool,
    consent_mode: Consent,
    status: Status,
    // The companion's claim link token, only for the companion's own manager.
    claim_token: String,
}

/// Django's `PartyDTO` as the pages read it.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct PartySummary {
    id: i64,
    name: String,
    leader_name: String,
    created: String,
    is_leader: bool,
    is_active_member: bool,
    members: Vec<PartyMember>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct PartyInvite {
    membership_id: i64,
    party_name: String,
    leader_name: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct Companion {
    slug: String,
    name: String,
    avatar_url: Option<String>,
    claim_token: String,
}

/// A refused dialog's field, echoed back so the reopened dialog keeps what was typed.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct FieldEcho {
    value: String,
    error: Option<String>,
}

/// A refused companion edit, echoed back so its row reopens in edit mode.
#[derive(Serialize, TS)]
#[ts(export)]
pub(crate) struct CompanionEcho {
    slug: String,
    field: FieldEcho,
}

fn user_name(name: &str, email: &str) -> String {
    let shown = display_name(name, email);
    if shown.is_empty() { "Andrzej".to_owned() } else { shown }
}

/// Django's `_parties_of`, with each party's memberships in id order and the leader first.
async fn parties_of(context: &Context, viewer_id: i64, only: Option<i64>) -> laravel::Result<Vec<PartySummary>> {
    let any = only.is_none();
    let only = only.unwrap_or(0);
    let parties: Vec<PartyRow> = db::query!(
        "SELECT p.id AS id, p.name AS name, p.created_at AS created_at, p.leader_id AS leader_id,
                l.name AS leader_name, l.email AS leader_email
           FROM party p JOIN \"user\" l ON l.id = p.leader_id
          WHERE (p.leader_id = {viewer_id} OR p.id IN
                  (SELECT party_id FROM party_membership WHERE member_id = {viewer_id} AND status = 'active'))
            AND ({any} OR p.id = {only})
          ORDER BY p.id"
    )
    .select_as()
    .await?;
    let ids = crate::dialect::id_list(parties.iter().map(|party| &party.id));
    let rows: Vec<MemberRow> = db::query!(
        "SELECT m.party_id AS party_id, m.id AS membership_id, m.member_id AS user_id, u.name AS name,
                u.email AS email, u.slug AS slug, u.user_type = 'connected' AS is_login_less,
                m.consent_mode AS consent_mode, m.status AS status,
                CASE WHEN u.manager_id = {viewer_id} THEN u.claim_token ELSE '' END AS claim_token,
                COALESCE(u.manager_id = {viewer_id}, FALSE) AS is_managed_by_viewer,
                CASE
                  WHEN u.avatar_source = 'uploaded' AND u.uploaded_avatar <> '' THEN '/media/' || u.uploaded_avatar
                  WHEN u.avatar_source = 'provider' AND u.avatar_url <> '' THEN u.avatar_url
                  WHEN u.avatar_source = 'gravatar' AND u.email <> '' THEN ''
                  WHEN u.avatar_url <> '' THEN u.avatar_url
                  ELSE ''
                END AS avatar_url,
                (u.avatar_url = '' OR u.avatar_source = 'gravatar') AND u.email <> ''
                  AND NOT (u.avatar_source = 'uploaded' AND u.uploaded_avatar <> '') AS use_gravatar
           FROM party_membership m JOIN \"user\" u ON u.id = m.member_id
          WHERE m.party_id IN ({...ids})
          ORDER BY m.id"
    )
    .select_as()
    .await?;
    let mut by_party: HashMap<i64, Vec<MemberRow>> = HashMap::new();
    for row in rows {
        by_party.entry(row.party_id).or_default().push(row);
    }
    Ok(parties
        .into_iter()
        .map(|party| {
            let members = by_party.remove(&party.id).unwrap_or_default();
            summary(context, party, members, viewer_id)
        })
        .collect())
}

fn summary(context: &Context, party: PartyRow, rows: Vec<MemberRow>, viewer_id: i64) -> PartySummary {
    let mut members: Vec<PartyMember> = rows
        .into_iter()
        .map(|row| row.into_member(party.leader_id, viewer_id))
        .collect();
    members.sort_by_key(|member| !member.is_leader);
    let is_active_member = members
        .iter()
        .any(|member| member.is_viewer && member.status == Status::Active);
    let created = context.local(&party.created_at).map_or_else(String::new, |at| {
        dates::render(context.locale, &at, date_format(context))
    });
    PartySummary {
        id: party.id,
        name: party.name,
        leader_name: user_name(&party.leader_name, &party.leader_email),
        created,
        is_leader: party.leader_id == viewer_id,
        is_active_member,
        members,
    }
}

impl MemberRow {
    fn into_member(self, leader_id: i64, viewer_id: i64) -> PartyMember {
        let avatar = AvatarRow {
            avatar_url: self.avatar_url,
            use_gravatar: self.use_gravatar,
            email: self.email.clone(),
        };
        PartyMember {
            membership_id: self.membership_id,
            user_id: self.user_id,
            name: user_name(&self.name, &self.email),
            slug: self.slug,
            avatar_url: avatar.url(),
            is_leader: self.user_id == leader_id,
            is_login_less: self.is_login_less,
            is_viewer: self.user_id == viewer_id,
            is_managed_by_viewer: self.is_managed_by_viewer,
            consent_mode: Consent::parse(&self.consent_mode).unwrap_or(Consent::AcceptInvites),
            status: if self.status == "invited" {
                Status::Invited
            } else {
                Status::Active
            },
            claim_token: self.claim_token,
        }
    }
}

/// Django's `DATE_FORMAT` for the active language.
const fn date_format(context: &Context) -> &'static str {
    match context.locale {
        crate::http::context::Locale::En => "N j, Y",
        crate::http::context::Locale::Pl => "j E Y",
    }
}

#[derive(db::FromRow)]
struct InviteRow {
    membership_id: i64,
    party_name: String,
    leader: String,
    email: String,
}

async fn invites(viewer_id: i64) -> laravel::Result<Vec<PartyInvite>> {
    let rows: Vec<InviteRow> = db::query!(
        "SELECT m.id AS membership_id, p.name AS party_name, l.name AS leader, l.email AS email
           FROM party_membership m
           JOIN party p ON p.id = m.party_id JOIN \"user\" l ON l.id = p.leader_id
          WHERE m.member_id = {viewer_id} AND m.status = 'invited'
          ORDER BY m.id"
    )
    .select_as()
    .await?;
    Ok(rows
        .into_iter()
        .map(|row| PartyInvite {
            membership_id: row.membership_id,
            party_name: row.party_name,
            leader_name: user_name(&row.leader, &row.email),
        })
        .collect())
}

#[derive(db::FromRow)]
struct CompanionRow {
    slug: String,
    name: String,
    email: String,
    claim_token: String,
    avatar_url: String,
    use_gravatar: bool,
}

async fn companions(viewer_id: i64) -> laravel::Result<Vec<Companion>> {
    let rows: Vec<CompanionRow> = db::query!(
        "SELECT slug, name, email, claim_token,
                CASE
                  WHEN avatar_source = 'uploaded' AND uploaded_avatar <> '' THEN '/media/' || uploaded_avatar
                  WHEN avatar_source = 'provider' AND avatar_url <> '' THEN avatar_url
                  WHEN avatar_source = 'gravatar' AND email <> '' THEN ''
                  WHEN avatar_url <> '' THEN avatar_url
                  ELSE ''
                END AS avatar_url,
                (avatar_url = '' OR avatar_source = 'gravatar') AND email <> ''
                  AND NOT (avatar_source = 'uploaded' AND uploaded_avatar <> '') AS use_gravatar
           FROM \"user\" WHERE user_type = 'connected' AND manager_id = {viewer_id} ORDER BY id"
    )
    .select_as()
    .await?;
    Ok(rows
        .into_iter()
        .map(|row| {
            let avatar = AvatarRow {
                avatar_url: row.avatar_url,
                use_gravatar: row.use_gravatar,
                email: row.email.clone(),
            };
            Companion {
                slug: row.slug,
                name: user_name(&row.name, &row.email),
                avatar_url: avatar.url(),
                claim_token: row.claim_token,
            }
        })
        .collect())
}

/// Django's `PartiesPageView` (and the companions page that re-renders it on a refusal).
async fn parties_page(
    context: &Context,
    viewer: &Viewer,
    (companion, editing): (Option<FieldEcho>, Option<CompanionEcho>),
    flash: Option<(&str, String)>,
) -> laravel::Result<Response> {
    let viewer_id = viewer.id;
    let parties = parties_of(context, viewer_id, None).await?;
    let invites = invites(viewer_id).await?;
    let companions = companions(viewer_id).await?;
    let sidebar = sidebar(context, viewer, ProfileTab::Parties).await?;
    set_title(context, &context.locale.t("Parties"), false);
    let shell = shell(context).await?;
    let max_companions = MAX_COMPANIONS;
    let stack_limit = STACK_LIMIT;
    let mut page = inertia::render(
        "Profile/Parties",
        props! { shell, sidebar, parties, invites, companions, maxCompanions => max_companions,
        stackLimit => stack_limit, companion, editing },
    );
    if let Some((level, message)) = flash {
        page = page.flash(level, message);
    }
    Ok(page.into_response())
}

pub(crate) async fn index(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = match signed_in(&context) {
        Ok(viewer) => viewer,
        Err(response) => return Ok(response),
    };
    parties_page(&context, viewer, (None, None), None).await
}

/// One event's sessions the party sat at together.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct PartyHistoryGroup {
    event_name: String,
    event_slug: String,
    cards: Vec<Card>,
}

#[derive(db::FromRow)]
struct SharedSessionRow {
    session_id: i64,
    event_id: i64,
    event_name: String,
    event_slug: String,
}

/// Django's `list_for_party`: the scheduled sessions where the party holds a confirmed seat,
/// grouped by event, the event of the latest session first.
async fn history(context: &Context, party_id: i64) -> laravel::Result<Vec<PartyHistoryGroup>> {
    let rows: Vec<SharedSessionRow> = db::query!(
        "SELECT s.id AS session_id, e.id AS event_id, e.name AS event_name, e.slug AS event_slug
           FROM session s
           JOIN agenda_item a ON a.session_id = s.id
           JOIN event e ON e.id = s.event_id
          WHERE s.deleted_at IS NULL
            AND EXISTS (SELECT 1 FROM session_participant p
                         WHERE p.session_id = s.id AND p.party_id = {party_id} AND p.status = 'confirmed')
          ORDER BY a.start_time DESC, s.id DESC"
    )
    .select_as()
    .await?;
    let mut groups: Vec<(SharedSessionRow, HashSet<i64>)> = Vec::new();
    for row in rows {
        let session_id = row.session_id;
        match groups.iter_mut().find(|(first, _)| first.event_id == row.event_id) {
            Some((_, session_ids)) => {
                session_ids.insert(session_id);
            }
            None => groups.push((row, HashSet::from([session_id]))),
        }
    }
    let mut history = Vec::with_capacity(groups.len());
    for (event, session_ids) in groups {
        let cards = closed_cards(context, event.event_id, &session_ids).await?;
        if !cards.is_empty() {
            history.push(PartyHistoryGroup {
                event_name: event.event_name,
                event_slug: event.event_slug,
                cards,
            });
        }
    }
    Ok(history)
}

async fn detail_page(
    context: &Context,
    viewer: &Viewer,
    party_id: i64,
    companion: Option<FieldEcho>,
    flash: Option<(&str, String)>,
) -> laravel::Result<Response> {
    let viewer_id = viewer.id;
    let party = parties_of(context, viewer_id, Some(party_id))
        .await?
        .into_iter()
        .next()
        .ok_or_else(|| laravel::abort(404))?;
    let invite_token = if party.is_leader {
        db::query!("SELECT invite_token FROM party WHERE id = {party_id} AND leader_id = {viewer_id}")
            .scalar::<String>()
            .await?
            .unwrap_or_default()
    } else {
        String::new()
    };
    let join_url =
        (!invite_token.is_empty()).then(|| format!("{}/crowd/parties/join/{invite_token}/", context.root_origin()));
    let (listings, contacts) = board_responses::party_listings(party_id, viewer_id).await?;
    let history = history(context, party_id).await?;
    let sidebar = sidebar(context, viewer, ProfileTab::Parties).await?;
    let title = if party.name.is_empty() {
        context.locale.t("Your party")
    } else {
        party.name.clone()
    };
    set_title(context, &title, false);
    let shell = shell(context).await?;
    let mut page = inertia::render(
        "Profile/PartyDetail",
        props! { shell, sidebar, party, joinUrl => join_url, companion, listings, contacts, history, rootOrigin => context.root_origin() },
    );
    if let Some((level, message)) = flash {
        page = page.flash(level, message);
    }
    Ok(page.into_response())
}

pub(crate) async fn show(Params(party_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = match signed_in(&context) {
        Ok(viewer) => viewer,
        Err(response) => return Ok(response),
    };
    detail_page(&context, viewer, party_id, None, None).await
}

/// Django's `forms.CharField` with `max_length`: stripped, required, not too long.
fn clean_name(raw: Option<&String>) -> Option<String> {
    let name = raw.map_or("", |raw| raw.trim());
    (!name.is_empty() && name.chars().count() <= NAME_MAX_LENGTH).then(|| name.to_owned())
}

macro_rules! viewer_or_login {
    ($context:expr) => {
        match signed_in(&$context) {
            Ok(viewer) => viewer,
            Err(response) => return Ok(response),
        }
    };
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

#[derive(db::FromRow)]
struct InvitableRow {
    id: i64,
    language: String,
}

/// Django's `PartyRepository.find_invitable_users`: an active account by email, else by
/// Discord username (two at most, to tell an ambiguous one).
async fn invitable(identifier: &str) -> laravel::Result<Vec<InvitableRow>> {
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
struct ActiveMembership {
    party_name: String,
    actor_name: String,
    actor_email: String,
}

/// Django's `read_active_member_party`: the party the viewer is an active member of.
async fn active_membership(viewer_id: i64, party_id: i64) -> laravel::Result<Option<ActiveMembership>> {
    db::query!(
        "SELECT p.name AS party_name, u.name AS actor_name, u.email AS actor_email
           FROM party_membership m JOIN party p ON p.id = m.party_id JOIN \"user\" u ON u.id = m.member_id
          WHERE m.party_id = {party_id} AND m.member_id = {viewer_id} AND m.status = 'active'"
    )
    .select_one_as()
    .await
}

enum InviteOutcome {
    Invited,
    AlreadyMember,
    Ambiguous,
    NoSuchUser,
}

/// Django's `notify_party_invite`: the invitee's bell and mail, in the invitee's language.
async fn ring_invitee(lead: &ActiveMembership, user: &InvitableRow, url: &str, now: &Stamp) -> laravel::Result<()> {
    let speaks = if user.language == "en" {
        crate::http::context::Locale::En
    } else {
        crate::http::context::Locale::Pl
    };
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
    let user_id = user.id;
    db::query!(
        "INSERT INTO notification (kind, title, body, url, payload, creation_time, read_at, recipient_id)
         VALUES ('party_invite', {title}, {body}, {url}, '{{}}', {now}, NULL, {user_id})"
    )
    .insert()
    .await?;
    crate::jobs::mail_account(user_id, &title, &body, url).await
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

#[derive(db::FromRow)]
struct OwnedCompanion {
    id: i64,
    name: String,
}

enum CompanionOutcome {
    Added,
    AlreadyMember,
    Ambiguous,
    NoSuchCompanion,
}

/// Django's `PartyCompanionAddActionView`: one of the viewer's own companions, named exactly
/// (case aside), joins a party the viewer is an active member of.
pub(crate) async fn add_companion(Params(party_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = viewer_or_login!(context);
    let form = fields(&request)?;
    let typed = form.get("display_name").cloned().unwrap_or_default();
    let locale = context.locale;
    let name = typed.trim().to_owned();
    if name.is_empty() || name.chars().count() > NAME_MAX_LENGTH {
        let echo = FieldEcho {
            value: typed,
            error: Some(locale.t(if name.is_empty() {
                "This field is required."
            } else {
                "Ensure this value has at most 255 characters."
            })),
        };
        let flash = Some(("error", locale.t("Enter a companion display name.")));
        return detail_page(&context, viewer, party_id, Some(echo), flash).await;
    }
    let viewer_id = viewer.id;
    let wanted = name.to_lowercase();
    let outcome: laravel::Result<CompanionOutcome> = async {
        if active_membership(viewer_id, party_id).await?.is_none() {
            return Ok(CompanionOutcome::NoSuchCompanion);
        }
        let owned: Vec<OwnedCompanion> = db::query!(
            "SELECT id, name FROM \"user\" WHERE user_type = 'connected' AND manager_id = {viewer_id} ORDER BY id"
        )
        .select_as()
        .await?;
        let matches: Vec<i64> = owned
            .into_iter()
            .filter(|companion| companion.name.to_lowercase() == wanted)
            .map(|companion| companion.id)
            .collect();
        let [companion_id] = matches.as_slice() else {
            return Ok(if matches.is_empty() {
                CompanionOutcome::NoSuchCompanion
            } else {
                CompanionOutcome::Ambiguous
            });
        };
        let created = db::query!(
            "INSERT INTO party_membership (consent_mode, status, member_id, party_id)
             VALUES ('accept_by_default', 'active', {companion_id}, {party_id})
             ON CONFLICT (party_id, member_id) DO NOTHING"
        )
        .update()
        .await?;
        if created == 0 {
            return Ok(CompanionOutcome::AlreadyMember);
        }
        crate::parley_owned::sync(Owner::Party, party_id).await?;
        Ok(CompanionOutcome::Added)
    }
    .await;
    let outcome = outcome?;
    let refused = |message: &str| {
        let echo = FieldEcho {
            value: typed.clone(),
            error: None,
        };
        (echo, ("error", locale.t(message)))
    };
    let (echo, flash) = match outcome {
        CompanionOutcome::Added => {
            crate::note!(party_id, viewer_id, "companion added to party");
            inertia::flash("success", locale.t("Companion added to the party."))?;
            return Ok(go(party_url(party_id)));
        }
        CompanionOutcome::AlreadyMember => {
            inertia::flash("success", locale.t("This companion is already in the party."))?;
            return Ok(go(party_url(party_id)));
        }
        CompanionOutcome::Ambiguous => refused("More than one companion has that display name. Rename one first."),
        CompanionOutcome::NoSuchCompanion => refused("No companion matches that display name."),
    };
    detail_page(&context, viewer, party_id, Some(echo), Some(flash)).await
}

/// Django's `PartyInviteAcceptActionView` and `PartyInviteDeclineActionView`: only the
/// invitee's own pending invitation.
pub(crate) async fn accept_invite(Params(membership_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = viewer_or_login!(context);
    let viewer_id = viewer.id;
    let accepted = write::transaction(async |_| {
        let accepted = db::query!(
            "UPDATE party_membership SET status = 'active'
              WHERE id = {membership_id} AND member_id = {viewer_id} AND status = 'invited'"
        )
        .update()
        .await?;
        if accepted > 0 {
            crate::parley_owned::sync_owners_of(viewer_id).await?;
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

/// Django's `PartyMemberRemoveActionView`: the leader removes anyone but themselves.
pub(crate) async fn remove_member(
    Params((party_id, membership_id)): Params<(i64, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = viewer_or_login!(context);
    let leader_id = viewer.id;
    let status: Option<String> = write::transaction(async |tx| {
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

#[derive(db::FromRow)]
struct InvitableParty {
    id: i64,
    name: String,
    leader_name: String,
    leader_email: String,
    already_member: bool,
}

/// Django's `read_party_by_invite_token`: the party the link names, if any.
async fn invitable_party(token: &str, viewer_id: i64) -> laravel::Result<Option<InvitableParty>> {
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
    set_title(&context, &context.locale.t("Join party"), false);
    let shell = shell(&context).await?;
    Ok(inertia::render("Profile/PartyJoin", props! { shell, name => party.name, leader }).into_response())
}

/// Django's `PartyService.join_via_link`: an active membership, from an invitation or anew,
/// and the party's chat in step, in one transaction. `None` where the token names no party.
async fn join_via_link(token: &str, user_id: i64) -> laravel::Result<Option<(i64, bool)>> {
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

/// Django's `ProfileCompanionsPageView.get`: the companions live on the parties page.
pub(crate) async fn companions_index() -> Redirect {
    Redirect::to(PARTIES_URL.to_owned())
}

fn looks_like_email(name: &str) -> bool {
    name.split_once('@')
        .is_some_and(|(local, domain)| !local.is_empty() && domain.contains('.') && !domain.contains(' '))
}

/// Django's `BaseUserForm.clean_name`, for a companion's display name.
fn clean_companion_name(context: &Context, typed: &str) -> Result<String, String> {
    let name = typed.trim();
    if name.is_empty() {
        return Err(context.locale.t("This field is required."));
    }
    if looks_like_email(name) {
        return Err(context.locale.t("Enter a display name, not an email address."));
    }
    Ok(name.to_owned())
}

/// Django's `ProfileCompanionsPageView.post`: a login-less person the viewer manages.
pub(crate) async fn create_companion(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = viewer_or_login!(context);
    let form = fields(&request)?;
    let typed = form.get("name").cloned().unwrap_or_default();
    let locale = context.locale;
    let name = match clean_companion_name(&context, &typed) {
        Ok(name) => name,
        Err(error) => {
            let echo = FieldEcho {
                value: typed,
                error: Some(error),
            };
            let flash = Some(("warning", locale.t("Please correct the errors below.")));
            return parties_page(&context, viewer, (Some(echo), None), flash).await;
        }
    };
    let manager_id = viewer.id;
    let existing =
        db::query!("SELECT COUNT(*) FROM \"user\" WHERE user_type = 'connected' AND manager_id = {manager_id}")
            .scalar::<i64>()
            .await?
            .unwrap_or(0);
    if existing >= MAX_COMPANIONS {
        let echo = FieldEcho {
            value: typed,
            error: None,
        };
        let message = locale
            .t("You can only have up to %(max)s companions.")
            .replace("%(max)s", &MAX_COMPANIONS.to_string());
        return parties_page(&context, viewer, (Some(echo), None), Some(("error", message))).await;
    }
    let username = format!("connected|{}", laravel::str::random(67));
    let slug = username
        .chars()
        .take(50)
        .filter(|character| character.is_ascii_alphanumeric() || *character == '-' || *character == '_')
        .collect::<String>()
        .to_lowercase();
    let now = context.now_stored();
    let revision = crate::dialect::DjangoUuid::random();
    db::query!(
        "INSERT INTO \"user\" (password, last_login, is_superuser, date_joined, email, is_active, is_staff, name,
             slug, user_type, username, discord_username, avatar_url, claim_token, email_verified,
             email_verification_sent_at, pending_email, age_band, privacy_revision, language, avatar_source,
             uploaded_avatar, manager_id)
         VALUES ('', NULL, FALSE, {now}, '', TRUE, FALSE, {name}, {slug}, 'connected', {username}, '', '', '', FALSE, NULL, '',
             'unknown', {revision}, '', 'provider', '', {manager_id})"
    )
    .update()
    .await?;
    crate::note!(manager_id, "companion created");
    inertia::flash("success", locale.t("Companion added successfully!"))?;
    Ok(go(PARTIES_URL.to_owned()))
}

/// Django's `ProfileCompanionUpdateActionView`: renames a companion the viewer manages; any
/// other slug is a 404.
pub(crate) async fn update_companion(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = viewer_or_login!(context);
    let manager_id = viewer.id;
    let managed = db::query!(
        "SELECT 1 FROM \"user\" WHERE slug = {slug} AND manager_id = {manager_id} AND user_type = 'connected'"
    )
    .scalar::<i64>()
    .await?
    .is_some();
    if !managed {
        return Err(laravel::abort(404));
    }
    let form = fields(&request)?;
    let typed = form.get("name").cloned().unwrap_or_default();
    let locale = context.locale;
    let name = match clean_companion_name(&context, &typed) {
        Ok(name) => name,
        Err(error) => {
            let editing = CompanionEcho {
                slug,
                field: FieldEcho {
                    value: typed,
                    error: Some(error),
                },
            };
            let flash = Some(("warning", locale.t("Please correct the errors below.")));
            return parties_page(&context, viewer, (None, Some(editing)), flash).await;
        }
    };
    db::query!(
        "UPDATE \"user\" SET name = {name}
          WHERE slug = {slug} AND manager_id = {manager_id} AND user_type = 'connected'"
    )
    .update()
    .await?;
    crate::note!(manager_id, "companion updated");
    inertia::flash("success", locale.t("Companion updated successfully!"))?;
    Ok(go(PARTIES_URL.to_owned()))
}
