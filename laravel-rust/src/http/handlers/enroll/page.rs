//! What the enroll page shows: the viewer, their companions, the party, and one row each.

use std::collections::{HashMap, HashSet};

use laravel::db;
use serde::Serialize;
use ts_rs::TS;

use crate::enrollment::{self as rules, Choice, Policy, Window};
use crate::http::context::{Context, Locale};
use crate::http::shell::display_name;
use crate::seats::{SessionRow, counts, host_ids, member_windows, overlapping, passes, statuses};
use crate::stamp::Stamp;

pub(super) const INCLUDE: &str = "include";

#[derive(Clone, db::FromRow)]
pub(super) struct PersonRow {
    pub(super) id: i64,
    pub(super) name: String,
    pub(super) email: String,
    pub(super) is_active: bool,
}

#[derive(db::FromRow)]
pub(super) struct CountRow {
    pub(super) user_id: i64,
    pub(super) count: i64,
}

/// A party the viewer belongs to, as the enroll page may pick it.
#[derive(Clone, db::FromRow)]
pub(super) struct PartyRow {
    pub(super) id: i64,
    leader_id: i64,
}

/// An active member of the viewer's led party, with how a signup reaches them.
#[derive(Clone, db::FromRow)]
pub(super) struct MemberRow {
    pub(super) id: i64,
    pub(super) name: String,
    pub(super) email: String,
    pub(super) is_active: bool,
    consent_mode: String,
}

/// Django's `PartyMemberFlags` for one member row.
#[derive(Clone, Copy)]
pub(super) struct Member {
    pub(super) needs_accept: bool,
    pub(super) can_enroll: bool,
}

/// Django's `ENROLL_WITHOUT_PARTY`: the viewer enrolls just themselves and their companions.
pub(super) const WITHOUT_PARTY: &str = "none";

/// What the page read, as Django's `MemberEnrollPageDTO` holds it for this slice.
pub(super) struct Page {
    pub(super) session: SessionRow,
    pub(super) windows: Vec<Window>,
    pub(super) viewer: PersonRow,
    /// The viewer first, then the companions they manage, then the members of their led party.
    pub(super) household: Vec<PersonRow>,
    /// The party the viewer enrolls as, and the value the form carries back.
    pub(super) party: Option<PartyRow>,
    pub(super) party_field: Option<String>,
    pub(super) members: HashMap<i64, Member>,
    pub(super) statuses: HashMap<i64, String>,
    pub(super) conflicted: HashSet<i64>,
    pub(super) overlapping: HashSet<i64>,
    pub(super) host_ids: Vec<i64>,
    pub(super) fields: HashMap<i64, rules::Field>,
    pub(super) passes: i64,
    pub(super) actor_configured: bool,
    pub(super) enrolled: i64,
    pub(super) waiting: i64,
    /// The guests the viewer brings; `None` when no open window takes people without an
    /// account, and the stepper is not shown.
    pub(super) guest_count: Option<i64>,
}

pub(crate) async fn people(viewer_id: i64) -> laravel::Result<Vec<PersonRow>> {
    db::query!(
        "SELECT id, COALESCE(NULLIF(name, ''), username, '') AS name, email, is_active FROM \"user\"
          WHERE id = {viewer_id} OR (user_type = 'connected' AND manager_id = {viewer_id})
          ORDER BY id = {viewer_id} DESC, id"
    )
    .select_as()
    .await
}

/// Django's `guest_count`: the seats of anonymous users that `host_id` brought to the session.
pub(super) async fn guests_brought(session_id: i64, host_id: i64) -> laravel::Result<i64> {
    Ok(db::query!(
        "SELECT COUNT(*) FROM session_participant p JOIN \"user\" u ON u.id = p.user_id
          WHERE p.session_id = {session_id} AND p.enrolled_by_id = {host_id} AND u.user_type = 'anonymous'"
    )
    .scalar::<i64>()
    .await?
    .unwrap_or(0))
}

/// Django's `_guest_count`: what the stepper starts at, or `None` when no open window takes
/// people without an account.
pub(super) async fn guests_offered(
    windows: &[Window],
    session_id: i64,
    viewer_id: i64,
) -> laravel::Result<Option<i64>> {
    if windows.iter().any(|window| window.allow_anonymous_enrollment) {
        return Ok(Some(guests_brought(session_id, viewer_id).await?));
    }
    Ok(None)
}

/// Django's `read_page` for the viewer and their companions.
/// Django's `enrollment_selection`: an explicit `none` is just the viewer, no value is their own
/// led party (else the first they belong to), and any other value must name one of theirs.
pub(super) async fn select_party(viewer_id: i64, requested: Option<&str>) -> laravel::Result<Option<Option<PartyRow>>> {
    let parties: Vec<PartyRow> = db::query!(
        "SELECT id, leader_id FROM party
          WHERE leader_id = {viewer_id}
             OR id IN (SELECT party_id FROM party_membership WHERE member_id = {viewer_id} AND status = 'active')
          ORDER BY id"
    )
    .select_as()
    .await?;
    Ok(match requested {
        Some(WITHOUT_PARTY) => Some(None),
        None => Some(
            parties
                .iter()
                .find(|party| party.leader_id == viewer_id)
                .or_else(|| parties.first())
                .cloned(),
        ),
        Some(value) => parties
            .into_iter()
            .find(|party| party.id.to_string() == value)
            .map(Some),
    })
}

/// Django's `_party_members`: the real, active members of the viewer's own led party.
pub(super) async fn party_members(party: Option<&PartyRow>, viewer_id: i64) -> laravel::Result<Vec<MemberRow>> {
    let Some(party) = party.filter(|party| party.leader_id == viewer_id) else {
        return Ok(Vec::new());
    };
    let party_id = party.id;
    db::query!(
        "SELECT u.id AS id, COALESCE(NULLIF(u.name, ''), u.username, '') AS name, u.email AS email,
                u.is_active AS is_active, m.consent_mode AS consent_mode
           FROM party_membership m JOIN \"user\" u ON u.id = m.member_id
          WHERE m.party_id = {party_id} AND m.status = 'active' AND m.member_id <> {viewer_id}
            AND u.user_type <> 'connected'
          ORDER BY m.id"
    )
    .select_as()
    .await
}

/// Django's `_with_placed_companions`: a party someone else leads drops the viewer's own
/// companions, but the ones placed in a hidden session stay in reach to give the place back.
async fn placed_companions(
    session: &SessionRow,
    viewer_id: i64,
    party: Option<&PartyRow>,
) -> laravel::Result<Vec<PersonRow>> {
    if !session.hidden() || party.is_none_or(|party| party.leader_id == viewer_id) {
        return Ok(Vec::new());
    }
    let mut companions = people(viewer_id).await?;
    let ids: Vec<i64> = companions.iter().map(|person| person.id).collect();
    let placed = statuses(session.id, &ids).await?;
    companions.retain(|person| person.id != viewer_id && placed.contains_key(&person.id));
    Ok(companions)
}

pub(super) async fn read_page(
    context: &Context,
    session: SessionRow,
    requested_party: Option<&str>,
) -> laravel::Result<Option<Page>> {
    let viewer_id = context.viewer.as_ref().map_or(0, |viewer| viewer.id);
    let now = context.now_stored();
    let Some(party) = select_party(viewer_id, requested_party).await? else {
        return Ok(None);
    };
    let windows = member_windows(&session, &now).await?;
    let (mut household, members) = roster(
        (viewer_id, party.as_ref()),
        session.event_id,
        rules::restricts_everyone(&windows),
        &now,
    )
    .await?;
    household.extend(placed_companions(&session, viewer_id, party.as_ref()).await?);
    let party_field = party_field(viewer_id, party.as_ref(), requested_party).await?;
    let viewer = household
        .iter()
        .find(|person| person.id == viewer_id)
        .cloned()
        .unwrap_or(PersonRow {
            id: viewer_id,
            name: String::new(),
            email: String::new(),
            is_active: true,
        });
    let ids: Vec<i64> = household.iter().map(|person| person.id).collect();
    let statuses = statuses(session.id, &ids).await?;
    let conflicted = overlapping(&session, &ids, false).await?;
    let overlapping = overlapping(&session, &ids, true).await?;
    let host_ids = host_ids(&session).await?;
    let passes = passes(session.event_id, &viewer.email, &now).await?;
    let policy = Policy::for_actor(&windows, passes > 0);
    let waitlisted = waitlisted(session.event_id, &ids).await?;
    let restricted_out = !windows.is_empty() && !policy.can_enroll();
    let fields = household
        .iter()
        .map(|person| {
            let member = members.get(&person.id);
            let field = rules::person_field(&rules::PersonFacts {
                status: statuses.get(&person.id).map(String::as_str),
                account: rules::Account::of(
                    member.is_some_and(|member| member.needs_accept),
                    member.is_some(),
                    member.is_none_or(|member| member.can_enroll),
                ),
                allowance: rules::Allowance {
                    can_enroll: policy.can_enroll(),
                    can_join_wl: waitlisted.get(&person.id).copied().unwrap_or(0) < policy.max_waitlist_sessions(),
                    restricted_out,
                },
                is_host: host_ids.contains(&person.id),
                has_conflict: conflicted.contains(&person.id),
                has_email: !person.email.is_empty(),
            });
            (person.id, field)
        })
        .collect();
    let (enrolled, waiting) = counts(session.id).await?;
    let guest_count = guests_offered(&windows, session.id, viewer_id).await?;
    Ok(Some(Page {
        guest_count,
        actor_configured: !viewer.email.is_empty() && passes > 0,
        session,
        windows,
        viewer,
        household,
        party,
        party_field,
        members,
        statuses,
        conflicted,
        overlapping,
        host_ids,
        fields,
        passes,
        enrolled,
        waiting,
    }))
}

/// The viewer's household and, when they lead the chosen party, its members, who
/// may be seated only while they could enroll themselves.
pub(super) async fn roster(
    (viewer_id, party): (i64, Option<&PartyRow>),
    event_id: i64,
    restricted: bool,
    now: &Stamp,
) -> laravel::Result<(Vec<PersonRow>, HashMap<i64, Member>)> {
    let mut household = people(viewer_id).await?;
    if party.is_some_and(|party| party.leader_id != viewer_id) {
        // NOTE: nobody else can seat the viewer's own companions, so a party someone else
        // leads takes them off the roster.
        household.retain(|person| person.id == viewer_id);
    }
    let mut members = HashMap::new();
    for member in party_members(party, viewer_id).await? {
        let can_enroll = !restricted || (!member.email.is_empty() && passes(event_id, &member.email, now).await? > 0);
        members.insert(
            member.id,
            Member {
                needs_accept: member.consent_mode == "accept_invites",
                can_enroll,
            },
        );
        household.push(PersonRow {
            id: member.id,
            name: member.name,
            email: member.email,
            is_active: member.is_active,
        });
    }
    Ok((household, members))
}

/// How many sessions of the event each person waits for.
pub(super) async fn waitlisted(event_id: i64, ids: &[i64]) -> laravel::Result<HashMap<i64, i64>> {
    // NOTE: the household always holds the viewer, so the list is never empty.
    let rows: Vec<CountRow> = db::query!(
        "SELECT p.user_id AS user_id, COUNT(*) AS count FROM session_participant p
           JOIN session s ON s.id = p.session_id JOIN agenda_item a ON a.session_id = s.id
          WHERE p.status = 'waiting' AND s.event_id = {event_id}
            AND p.user_id IN ({...ids}) GROUP BY p.user_id"
    )
    .select_as()
    .await?;
    Ok(rows.into_iter().map(|row| (row.user_id, row.count)).collect())
}

/// The party the form posts back: the chosen one, "none" for someone who could
/// pick one, or nothing for someone in no party at all.
pub(super) async fn party_field(
    viewer_id: i64,
    party: Option<&PartyRow>,
    requested: Option<&str>,
) -> laravel::Result<Option<String>> {
    Ok(match party {
        Some(party) => Some(party.id.to_string()),
        None if requested == Some(WITHOUT_PARTY) || has_any_party(viewer_id).await? => Some(WITHOUT_PARTY.to_owned()),
        None => None,
    })
}

pub(super) async fn has_any_party(viewer_id: i64) -> laravel::Result<bool> {
    Ok(db::query!(
        "SELECT COUNT(*) FROM party
          WHERE leader_id = {viewer_id}
             OR id IN (SELECT party_id FROM party_membership WHERE member_id = {viewer_id} AND status = 'active')"
    )
    .scalar::<i64>()
    .await?
    .unwrap_or(0)
        > 0)
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "EnrollRow")]
pub(super) struct Row {
    pub(super) user_id: i64,
    pub(super) name: String,
    avatar: Option<String>,
    is_viewer: bool,
    #[ts(type = "\"success\" | \"warning\" | \"danger\" | \"muted\"")]
    badge: &'static str,
    badge_label: String,
    reason: String,
    // Django's "needs their approval" for a member who asks first, not yet in and includable.
    approval_note: Option<String>,
    holding: Holding,
    disabled: bool,
    box_checked: bool,
}

/// What a person holds on the session now; a seat is confirmed or offered.
#[derive(Serialize, TS, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub(super) enum Holding {
    Out,
    Waiting,
    Seat,
}

impl Holding {
    pub(super) fn of(status: Option<&str>) -> Self {
        match status {
            None => Self::Out,
            Some("confirmed" | "offered") => Self::Seat,
            Some(_) => Self::Waiting,
        }
    }
}

/// Django's `enroll_row_state` and its badge.
fn row(
    page: &Page,
    (person, pictures): (&PersonRow, &HashMap<i64, String>),
    field: &rules::Field,
    locale: Locale,
) -> Row {
    let status = page.statuses.get(&person.id).map(String::as_str);
    let is_host = field.help == rules::Help::SessionHost;
    let member = page.members.get(&person.id);
    let needs_accept = member.is_some_and(|member| member.needs_accept);
    let blocked = member.is_some_and(|member| !member.can_enroll);
    let (badge, label) = match status {
        Some("confirmed") => ("success", "Already enrolled"),
        Some("offered") if needs_accept => ("warning", "Seat held — awaiting their approval"),
        Some("offered") => ("warning", "Spot offered"),
        Some("waiting") => ("warning", "On the waiting list"),
        _ if is_host => ("muted", "Runs this session"),
        _ if page.overlapping.contains(&person.id) => ("danger", "Time conflict"),
        _ if blocked => ("muted", "Access required"),
        _ => ("muted", "Available"),
    };
    let holding = Holding::of(status);
    let current_in = holding != Holding::Out;
    let includable = field
        .choices
        .iter()
        .any(|choice| matches!(choice, Choice::Enroll | Choice::Waitlist));
    let (disabled, reason) = if current_in {
        let disabled = !field.choices.contains(&Choice::Cancel);
        (
            disabled,
            if disabled {
                "They manage their own enrollment"
            } else {
                ""
            },
        )
    } else {
        let reason = if is_host {
            "Runs this session"
        } else if page.overlapping.contains(&person.id) {
            "Time conflict"
        } else if blocked || (member.is_some() && !includable) {
            "Access required"
        } else if !includable {
            "Enrollment not available"
        } else {
            ""
        };
        (!reason.is_empty(), reason)
    };
    let is_viewer = person.id == page.viewer.id;
    Row {
        user_id: person.id,
        name: display_name(&person.name, &person.email),
        avatar: pictures.get(&person.id).cloned(),
        is_viewer,
        badge,
        badge_label: locale.t(label),
        reason: if reason.is_empty() || reason == label {
            String::new()
        } else {
            locale.t(reason)
        },
        approval_note: (needs_accept && !current_in && !disabled).then(|| locale.t("needs their approval")),
        holding,
        disabled,
        box_checked: current_in || (is_viewer && !disabled),
    }
}

/// One row for each person the viewer may enroll.
pub(super) fn rows(page: &Page, pictures: &HashMap<i64, String>, locale: Locale) -> Vec<Row> {
    page.household
        .iter()
        .filter_map(|person| {
            page.fields
                .get(&person.id)
                .map(|field| row(page, (person, pictures), field, locale))
        })
        .collect()
}
