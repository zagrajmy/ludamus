//! The party list and one party's page.

use std::collections::{HashMap, HashSet};

use laravel::db;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::dates;
use crate::http::context::{Context, Viewer};
use crate::http::handlers::board_responses;
use crate::http::handlers::crowd::{AvatarRow, ProfileTab, sidebar, signed_in};
use crate::http::handlers::event::{Card, closed_cards};
use crate::http::shell::{display_name, set_title, shell};
use crate::stamp::Stamp;

/// Django's `MAX_COMPANIONS`.
pub(super) const MAX_COMPANIONS: i64 = 6;

/// Django's `STACK_LIMIT`: faces a party card shows before "+n".
pub(super) const STACK_LIMIT: usize = 5;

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
    pub(super) fn parse(raw: &str) -> Option<Self> {
        match raw {
            "accept_invites" => Some(Self::AcceptInvites),
            "accept_by_default" => Some(Self::AcceptByDefault),
            _ => None,
        }
    }

    pub(super) const fn as_str(self) -> &'static str {
        match self {
            Self::AcceptInvites => "accept_invites",
            Self::AcceptByDefault => "accept_by_default",
        }
    }
}

#[derive(db::FromRow)]
pub(super) struct PartyRow {
    pub(super) id: i64,
    pub(super) name: String,
    created_at: Stamp,
    pub(super) leader_id: i64,
    pub(super) leader_name: String,
    pub(super) leader_email: String,
}

#[derive(db::FromRow)]
pub(super) struct MemberRow {
    pub(super) party_id: i64,
    pub(super) membership_id: i64,
    pub(super) user_id: i64,
    pub(super) name: String,
    email: String,
    pub(super) slug: String,
    is_login_less: bool,
    consent_mode: String,
    pub(super) status: String,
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
    pub(super) membership_id: i64,
    pub(super) user_id: i64,
    pub(super) name: String,
    pub(super) slug: String,
    avatar_url: Option<String>,
    is_leader: bool,
    is_login_less: bool,
    is_viewer: bool,
    is_managed_by_viewer: bool,
    consent_mode: Consent,
    pub(super) status: Status,
    // The companion's claim link token, only for the companion's own manager.
    claim_token: String,
}

/// Django's `PartyDTO` as the pages read it.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct PartySummary {
    pub(super) id: i64,
    pub(super) name: String,
    pub(super) leader_name: String,
    pub(super) created: String,
    is_leader: bool,
    is_active_member: bool,
    members: Vec<PartyMember>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct PartyInvite {
    pub(super) membership_id: i64,
    pub(super) party_name: String,
    pub(super) leader_name: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct Companion {
    pub(super) slug: String,
    pub(super) name: String,
    avatar_url: Option<String>,
    claim_token: String,
}

/// A refused dialog's field, echoed back so the reopened dialog keeps what was typed.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct FieldEcho {
    pub(super) value: String,
    pub(super) error: Option<String>,
}

/// A refused companion edit, echoed back so its row reopens in edit mode.
#[derive(Serialize, TS)]
#[ts(export)]
pub(crate) struct CompanionEcho {
    pub(super) slug: String,
    pub(super) field: FieldEcho,
}

pub(super) fn user_name(name: &str, email: &str) -> String {
    let shown = display_name(name, email);
    if shown.is_empty() { "Andrzej".to_owned() } else { shown }
}

/// Django's `_parties_of`, with each party's memberships in id order and the leader first.
pub(super) async fn parties_of(
    context: &Context,
    viewer_id: i64,
    only: Option<i64>,
) -> laravel::Result<Vec<PartySummary>> {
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

pub(super) fn summary(context: &Context, party: PartyRow, rows: Vec<MemberRow>, viewer_id: i64) -> PartySummary {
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
pub(super) const fn date_format(context: &Context) -> &'static str {
    match context.locale {
        crate::http::context::Locale::En => "N j, Y",
        crate::http::context::Locale::Pl => "j E Y",
    }
}

#[derive(db::FromRow)]
pub(super) struct InviteRow {
    pub(super) membership_id: i64,
    pub(super) party_name: String,
    pub(super) leader: String,
    email: String,
}

pub(super) async fn invites(viewer_id: i64) -> laravel::Result<Vec<PartyInvite>> {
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
pub(super) struct CompanionRow {
    pub(super) slug: String,
    pub(super) name: String,
    email: String,
    claim_token: String,
    avatar_url: String,
    use_gravatar: bool,
}

pub(super) async fn companions(viewer_id: i64) -> laravel::Result<Vec<Companion>> {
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
pub(super) async fn parties_page(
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
    set_title(context, &context.locale.t("Parties"), true);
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
pub(super) struct PartyHistoryGroup {
    event_name: String,
    event_slug: String,
    cards: Vec<Card>,
}

#[derive(db::FromRow)]
pub(super) struct SharedSessionRow {
    session_id: i64,
    event_id: i64,
    event_name: String,
    event_slug: String,
}

/// Django's `list_for_party`: the scheduled sessions where the party holds a confirmed seat,
/// grouped by event, the event of the latest session first.
pub(super) async fn history(context: &Context, party_id: i64) -> laravel::Result<Vec<PartyHistoryGroup>> {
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

pub(super) async fn detail_page(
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
    set_title(context, &title, true);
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
