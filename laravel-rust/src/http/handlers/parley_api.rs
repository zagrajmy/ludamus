//! Django's chat endpoints the client calls on every page (`gates/web/django/parley/`): the pass
//! `/parley/bootstrap/` hands out, the people search and the conversation list.

use crate::stamp::Stamp;
use crate::write;
use std::collections::{BTreeMap, BTreeSet, HashSet};

use laravel::db;
use laravel::http::Json;
use laravel::prelude::*;
use laravel::time::{SignedDuration, Timestamp};
use serde::Serialize;
use serde_json::{Map, Value, json};

use crate::http::context::Locale;
use crate::http::context::{Context, parse_stored, stored};
use crate::http::handlers::parley::{READ_ONLY_HOURS, RETENTION_HOURS};
use crate::http::middleware::MalformedBody;
use crate::parley_push::{Signer, jti};

/// Django's `PARLEY_PASS_MAX_LENGTH`: a browser drops a cookie past this size.
const PASS_MAX_LENGTH: usize = 2048;
/// Django's `PARLEY_TOKEN_LIFETIME`.
const TOKEN_LIFETIME_SECONDS: i64 = 12 * 60 * 60;
/// Django's `PARLEY_PEOPLE_SEARCH_MIN_LENGTH` and `PARLEY_PEOPLE_SEARCH_LIMIT`.
const SEARCH_MIN_LENGTH: usize = 2;
const SEARCH_LIMIT: i64 = 10;
/// Django's `icontains` escape character on SQLite.
const ESCAPE: &str = "\\";
/// An unnamed group goes by this many of its people, then a count of the rest.
const NAMES_SHOWN: usize = 3;
/// `User.get_full_name`'s last resort.
const DEFAULT_NAME: &str = "Andrzej";

fn refused(status: StatusCode, error: &str) -> Response {
    (status, Json(json!({ "error": error }))).into_response()
}

fn signed_in(context: &Context) -> Result<i64, Response> {
    context
        .viewer
        .as_ref()
        .map(|viewer| viewer.id)
        .ok_or_else(|| refused(StatusCode::UNAUTHORIZED, "authentication_required"))
}

/// `User.get_full_name`: never a raw email, and never empty.
pub(crate) fn full_name(name: &str, email: &str) -> String {
    let shown = crate::http::shell::display_name(name, email);
    if !shown.is_empty() {
        return shown;
    }
    let local = name.trim().split('@').next().unwrap_or_default();
    if local.is_empty() {
        DEFAULT_NAME.to_owned()
    } else {
        local.to_owned()
    }
}

/// Django's `ParleyPersonDTO`.
#[derive(Serialize, Clone)]
struct Person {
    id: String,
    name: String,
    #[serde(rename = "avatarUrl")]
    avatar_url: String,
}

#[derive(db::FromRow)]
struct PersonRow {
    id: i64,
    name: String,
    email: String,
    avatar_url: String,
}

impl PersonRow {
    fn person(&self) -> Person {
        Person {
            id: self.id.to_string(),
            name: full_name(&self.name, &self.email),
            avatar_url: self.avatar_url.clone(),
        }
    }
}

/// Django's `ParleyConversationRepository.is_eligible`: direct messages are open from 16.
async fn is_eligible(user_id: i64) -> laravel::Result<bool> {
    Ok(db::query!(
        "SELECT EXISTS (SELECT 1 FROM \"user\" WHERE id = {user_id} AND is_active AND user_type = 'active'
                          AND age_band = '16_plus')"
    )
    .scalar::<bool>()
    .await?
    .unwrap_or(false))
}

#[laravel::query]
pub(crate) struct Search {
    q: Option<String>,
}

/// Django's `ParleyConversationService.search_people`: people one may write to, by name.
pub(crate) async fn people(Query(search): Query<Search>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let user_id = match signed_in(&context) {
        Ok(user_id) => user_id,
        Err(response) => return Ok(response),
    };
    let query = search.q.unwrap_or_default().trim().to_owned();
    let found: Vec<Person> = if query.chars().count() >= SEARCH_MIN_LENGTH && is_eligible(user_id).await? {
        let pattern = format!(
            "%{}%",
            query.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_")
        );
        // NOTE: `display_avatar_url(gravatar=no_gravatar)`: the chat draws initials where a
        // picture is missing.
        let rows: Vec<PersonRow> = db::query!(
            "SELECT u.id, u.name, u.email,
                    CASE WHEN u.avatar_source = 'uploaded' AND u.uploaded_avatar <> ''
                         THEN '/media/' || u.uploaded_avatar ELSE u.avatar_url END AS avatar_url
               FROM \"user\" u
              WHERE u.is_active AND u.user_type = 'active' AND u.age_band = '16_plus'
                AND (LOWER(u.name) LIKE LOWER({pattern}) ESCAPE {ESCAPE} OR LOWER(u.username) = LOWER({query}))
                AND u.id <> {user_id}
                AND u.id NOT IN (SELECT blocked_id FROM parley_block WHERE blocker_id = {user_id})
                AND u.id NOT IN (SELECT blocker_id FROM parley_block WHERE blocked_id = {user_id})
              ORDER BY u.name, u.id LIMIT {SEARCH_LIMIT}"
        )
        .select_as()
        .await?;
        rows.iter().map(PersonRow::person).collect()
    } else {
        Vec::new()
    };
    crate::note!(user_id, found = found.len(), "parley people searched");
    Ok(Json(json!({ "people": found })).into_response())
}

#[derive(db::FromRow)]
struct MemberRow {
    conversation_id: i64,
    kind: String,
    given_name: String,
    created_at: Stamp,
    member_id: i64,
    user_id: i64,
    state: String,
    is_admin: bool,
    name: String,
    email: String,
    avatar_url: String,
}

/// Django's `ParleyConversationDTO`.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Conversation {
    id: String,
    kind: String,
    title: String,
    name: String,
    state: String,
    can_write: bool,
    is_admin: bool,
    members: Vec<Person>,
    created_at: i64,
}

const fn one_to_one(kind: &str) -> bool {
    matches!(kind.as_bytes(), b"direct")
}

/// Django's `CONVERSATION_POLICIES[kind].needs_direct`.
fn needs_direct(kind: &str) -> bool {
    matches!(kind, "direct" | "group")
}

/// Django's `CONVERSATION_POLICIES[kind].pair_needs_direct`.
fn pair_needs_direct(kind: &str) -> bool {
    matches!(kind, "party" | "encounter")
}

/// Django's `_writable` for the caller's own membership, given everyone else's, departed included.
fn writable(kind: &str, own: &MemberRow, others: &[&MemberRow], blocked: &HashSet<i64>) -> bool {
    if own.state != "active" {
        return false;
    }
    if one_to_one(kind) {
        return others
            .iter()
            .all(|other| other.state != "left" && !blocked.contains(&other.user_id));
    }
    let present: Vec<&&MemberRow> = others.iter().filter(|other| other.state != "left").collect();
    match present.as_slice() {
        [only] if pair_needs_direct(kind) => !blocked.contains(&only.user_id),
        _ => true,
    }
}

fn person(row: &MemberRow) -> Person {
    Person {
        id: row.user_id.to_string(),
        name: full_name(&row.name, &row.email),
        avatar_url: row.avatar_url.clone(),
    }
}

/// Django's `ParleyConversationRepository.list_for` then `visible_conversations`: the
/// conversations one is in or asked into, newest first, those needing direct messages only
/// where they are open.
async fn conversations_of(user_id: i64, direct: bool) -> laravel::Result<Vec<Conversation>> {
    let rows: Vec<MemberRow> = db::query!(
        "SELECT c.id AS conversation_id, c.kind,
                COALESCE(CASE WHEN c.party_id IS NOT NULL THEN (SELECT name FROM party WHERE id = c.party_id)
                              WHEN c.encounter_id IS NOT NULL THEN (SELECT title FROM encounter WHERE id = c.encounter_id)
                              ELSE c.title END, '') AS given_name,
                c.created_at, m.id AS member_id, m.user_id, m.state, m.is_admin, u.name, u.email,
                CASE WHEN u.avatar_source = 'uploaded' AND u.uploaded_avatar <> ''
                     THEN '/media/' || u.uploaded_avatar ELSE u.avatar_url END AS avatar_url
           FROM parley_conversation c
           JOIN parley_conversation_member m ON m.conversation_id = c.id
           JOIN \"user\" u ON u.id = m.user_id
          WHERE c.id IN (SELECT conversation_id FROM parley_conversation_member
                          WHERE user_id = {user_id} AND state IN ('active', 'request'))
          ORDER BY c.created_at DESC, c.id DESC, m.joined_at, m.id"
    )
    .select_as()
    .await?;
    let blocked: HashSet<i64> = db::query!(
        "SELECT CASE WHEN blocker_id = {user_id} THEN blocked_id ELSE blocker_id END AS other
           FROM parley_block WHERE blocker_id = {user_id} OR blocked_id = {user_id}"
    )
    .select_as::<(i64,)>()
    .await?
    .into_iter()
    .map(|(other,)| other)
    .collect();
    let mut conversations = Vec::new();
    for group in rows.chunk_by(|left, right| left.conversation_id == right.conversation_id) {
        let Some(own) = group
            .iter()
            .find(|row| row.user_id == user_id && matches!(row.state.as_str(), "active" | "request"))
        else {
            continue;
        };
        if !direct && needs_direct(&own.kind) {
            continue;
        }
        let everyone_else: Vec<&MemberRow> = group.iter().filter(|row| row.member_id != own.member_id).collect();
        let present: Vec<&MemberRow> = group
            .iter()
            .filter(|row| matches!(row.state.as_str(), "active" | "request"))
            .collect();
        let others: Vec<&&MemberRow> = present.iter().filter(|row| row.user_id != user_id).collect();
        let title = if !own.given_name.is_empty() {
            own.given_name.clone()
        } else if one_to_one(&own.kind) {
            // The other person, or the last one there was once they have gone.
            others
                .first()
                .map(|other| person(other).name)
                .or_else(|| {
                    everyone_else
                        .iter()
                        .min_by_key(|row| row.member_id)
                        .map(|row| person(row).name)
                })
                .unwrap_or_default()
        } else {
            let names: Vec<String> = others.iter().map(|other| person(other).name).collect();
            let shown = names.iter().take(NAMES_SHOWN).cloned().collect::<Vec<_>>().join(", ");
            match names.len().checked_sub(NAMES_SHOWN) {
                Some(hidden) if hidden > 0 => format!("{shown} +{hidden}"),
                _ => shown,
            }
        };
        conversations.push(Conversation {
            id: format!("conversation:{}", own.conversation_id),
            kind: own.kind.clone(),
            title,
            name: own.given_name.clone(),
            state: own.state.clone(),
            can_write: writable(&own.kind, own, &everyone_else, &blocked),
            is_admin: own.is_admin,
            members: present.iter().map(|row| person(row)).collect(),
            created_at: parse_stored(&own.created_at).map_or(0, Timestamp::as_millisecond),
        });
    }
    Ok(conversations)
}

/// Django's `conversation_list`.
pub(crate) async fn conversation_list(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let user_id = match signed_in(&context) {
        Ok(user_id) => user_id,
        Err(response) => return Ok(response),
    };
    let conversations = conversations_of(user_id, is_eligible(user_id).await?).await?;
    Ok(Json(json!({ "conversations": conversations })).into_response())
}

/// Django's `ParleyConversationRepository.list_blocked`.
async fn blocked_by(user_id: i64) -> laravel::Result<Vec<Person>> {
    let rows: Vec<PersonRow> = db::query!(
        "SELECT u.id, u.name, u.email,
                CASE WHEN u.avatar_source = 'uploaded' AND u.uploaded_avatar <> ''
                     THEN '/media/' || u.uploaded_avatar ELSE u.avatar_url END AS avatar_url
           FROM parley_block b JOIN \"user\" u ON u.id = b.blocked_id
          WHERE b.blocker_id = {user_id}
          ORDER BY u.name, b.blocked_id"
    )
    .select_as()
    .await?;
    Ok(rows.iter().map(PersonRow::person).collect())
}

#[derive(db::FromRow)]
struct RoomRow {
    kind: String,
    sphere_id: i64,
    pk: i64,
    event_pk: i64,
    title: String,
    can_write: bool,
    own: bool,
    starts_at: Stamp,
    ends_at: Stamp,
    created_at: Option<Stamp>,
}

/// Django's `ParleyRoomDTO`, with what stays out of the browser's copy.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Room {
    kind: &'static str,
    sphere: i64,
    title: String,
    can_write: bool,
    can_moderate: bool,
    moderating: bool,
    created_at: i64,
    id: String,
    #[serde(skip)]
    pk: i64,
    #[serde(skip)]
    event_pk: i64,
    #[serde(skip)]
    starts_at: i64,
    #[serde(skip)]
    ends_at: i64,
}

impl Room {
    /// Django's `_granted`: the rooms the pass names one by one.
    fn granted(&self) -> bool {
        match self.kind {
            "session" => !self.can_moderate,
            kind => kind == "event",
        }
    }

    fn event_key(&self) -> String {
        format!("{}:{}", self.sphere, self.event_pk)
    }

    /// How far the room's event is from now; nothing while it is on.
    fn away(&self, at: i64) -> i64 {
        self.starts_at
            .saturating_sub(at)
            .max(at.saturating_sub(self.ends_at))
            .max(0)
    }
}

fn ago(now: Timestamp, hours: i64) -> Stamp {
    stored(
        now.saturating_sub(SignedDuration::from_hours(hours))
            .unwrap_or(Timestamp::MIN),
    )
}

fn epoch(stored_at: &str) -> i64 {
    parse_stored(stored_at).map_or(0, Timestamp::as_second)
}

/// The organizers' rooms of the spheres one moderates, where they are open.
async fn organizers_rooms(user_id: i64) -> laravel::Result<Vec<Room>> {
    Ok(db::query!(
        "SELECT s.id, s.name FROM sphere s
          WHERE s.parley_enabled AND s.parley_organizers_enabled
            AND s.id IN (SELECT sphere_id FROM sphere_managers WHERE user_id = {user_id} AND role = 'manager')
          ORDER BY s.name, s.id"
    )
    .select_as::<(i64, String)>()
    .await?
    .into_iter()
    .map(|(sphere, title)| Room {
        kind: "organizers",
        sphere,
        title,
        can_write: true,
        can_moderate: true,
        moderating: false,
        created_at: 0,
        id: format!("organizers:{sphere}"),
        pk: 0,
        event_pk: 0,
        starts_at: 0,
        ends_at: 0,
    })
    .collect())
}

/// Django's `ParleyRepository.read_access` rooms: the organizers' rooms of the spheres one
/// moderates, then the events and programme points one is in (every one of the sphere the chat
/// opens on, where one moderates it), within the retention window.
async fn rooms_of(
    user_id: i64,
    moderated: &BTreeSet<i64>,
    watched: &BTreeSet<i64>,
    now: Timestamp,
) -> laravel::Result<Vec<Room>> {
    let retained_after = ago(now, RETENTION_HOURS);
    let writable_after = ago(now, READ_ONLY_HOURS);
    let watched = crate::dialect::id_list(watched);
    let mut rooms = organizers_rooms(user_id).await?;
    let rows: Vec<RoomRow> = db::query!(
        "WITH retained AS (
           SELECT e.* FROM event e JOIN sphere s ON s.id = e.sphere_id
            WHERE s.parley_enabled AND e.end_time > {retained_after} AND e.deleted_at IS NULL
              AND e.id NOT IN (SELECT event_id FROM event_ban WHERE user_id = {user_id})
         ),
         own_events AS (
           SELECT ses.event_id FROM session ses
             LEFT JOIN session_participant p ON p.session_id = ses.id AND p.user_id = {user_id}
             LEFT JOIN session_facilitators sf ON sf.session_id = ses.id
             LEFT JOIN facilitator f ON f.id = sf.facilitator_id AND f.user_id = {user_id}
            WHERE p.id IS NOT NULL OR (f.id IS NOT NULL AND ses.status = 'accepted')
         ),
         own_sessions AS (
           SELECT ses.id FROM session ses
             LEFT JOIN session_participant p
                    ON p.session_id = ses.id AND p.user_id = {user_id} AND p.status = 'confirmed'
             LEFT JOIN session_facilitators sf ON sf.session_id = ses.id
             LEFT JOIN facilitator f ON f.id = sf.facilitator_id AND f.user_id = {user_id}
            WHERE p.id IS NOT NULL OR f.id IS NOT NULL
         )
         SELECT 'event' AS kind, e.sphere_id, e.id AS pk, e.id AS event_pk, e.name AS title,
                e.end_time > {writable_after} AS can_write, e.id IN (SELECT event_id FROM own_events) AS own,
                e.start_time AS starts_at, e.end_time AS ends_at, e.publication_time AS created_at,
                0 AS place, e.start_time AS sort_time, e.name AS sort_title
           FROM retained e JOIN sphere s ON s.id = e.sphere_id
          WHERE COALESCE(e.parley_enabled, s.parley_events_enabled)
            AND (e.sphere_id IN ({...watched}) OR e.id IN (SELECT event_id FROM own_events))
         UNION ALL
         SELECT 'session', e.sphere_id, ses.id, e.id, ses.title,
                ses.status = 'accepted' AND e.end_time > {writable_after}, ses.id IN (SELECT id FROM own_sessions),
                e.start_time, e.end_time, ses.creation_time, 1, e.start_time, ses.title
           FROM session ses JOIN retained e ON e.id = ses.event_id
          WHERE ses.deleted_at IS NULL
            AND (e.sphere_id IN ({...watched}) OR ses.id IN (SELECT id FROM own_sessions))
          ORDER BY place, sort_time, sort_title, pk"
    )
    .select_as()
    .await?;
    rooms.extend(rows.into_iter().map(|row| {
        let kind = if row.kind == "event" { "event" } else { "session" };
        let name = format!("{}:{}", row.sphere_id, row.pk);
        Room {
            kind,
            sphere: row.sphere_id,
            title: row.title,
            can_write: row.can_write,
            can_moderate: moderated.contains(&row.sphere_id),
            moderating: !row.own,
            created_at: row
                .created_at
                .as_deref()
                .and_then(parse_stored)
                .map_or(0, Timestamp::as_millisecond),
            id: format!("{kind}:{name}"),
            pk: row.pk,
            event_pk: row.event_pk,
            starts_at: epoch(&row.starts_at),
            ends_at: epoch(&row.ends_at),
        }
    }));
    Ok(rooms)
}

/// Django's `ParleyEventGrant`.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EventGrant {
    ends_at: i64,
    writable: bool,
    chat: bool,
    sessions: BTreeMap<String, bool>,
}

/// Django's `ParleyCapabilityClaims`, in its field order.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CapabilityClaims<'a> {
    iss: &'a str,
    aud: &'a str,
    sub: String,
    name: &'a str,
    avatar: &'a str,
    managed: BTreeMap<String, Value>,
    events: BTreeMap<String, EventGrant>,
    read_only_after: i64,
    retain_for: i64,
    direct: bool,
    iat: i64,
    exp: i64,
    jti: String,
}

/// Django's `_event_grants`.
fn event_grants(rooms: &[Room]) -> BTreeMap<String, EventGrant> {
    let mut grants: BTreeMap<String, EventGrant> = BTreeMap::new();
    for room in rooms.iter().filter(|room| room.granted()) {
        let grant = grants.entry(room.event_key()).or_insert_with(|| EventGrant {
            ends_at: room.ends_at,
            writable: false,
            chat: false,
            sessions: BTreeMap::new(),
        });
        if room.kind == "event" {
            grant.chat = true;
            grant.writable = room.can_write;
        } else {
            grant.sessions.insert(room.pk.to_string(), room.can_write);
        }
    }
    grants
}

/// Who the pass is for.
struct Holder {
    id: i64,
    name: String,
    avatar: String,
    direct: bool,
}

fn sign_pass(
    signer: &Signer,
    holder: &Holder,
    rooms: &[Room],
    moderated: &BTreeSet<i64>,
    now: Timestamp,
) -> laravel::Result<String> {
    let open: BTreeSet<i64> = rooms
        .iter()
        .filter(|room| room.kind == "organizers")
        .map(|room| room.sphere)
        .collect();
    let issued_at = now.as_second();
    signer.sign(&CapabilityClaims {
        iss: "ludamus",
        aud: "parley",
        sub: holder.id.to_string(),
        name: &holder.name,
        avatar: &holder.avatar,
        managed: moderated
            .iter()
            .map(|sphere| (sphere.to_string(), json!({ "organizers": open.contains(sphere) })))
            .collect(),
        events: event_grants(rooms),
        read_only_after: READ_ONLY_HOURS * 3600,
        retain_for: RETENTION_HOURS * 3600,
        direct: holder.direct,
        iat: issued_at,
        exp: issued_at.saturating_add(TOKEN_LIFETIME_SECONDS),
        jti: jti()?,
    })
}

/// Django's `_fitted`: drop the rooms of the events furthest from now until the pass fits; an
/// event on now is never dropped.
fn fitted(
    rooms: &[Room],
    now: Timestamp,
    fits: &mut dyn FnMut(&[Room]) -> laravel::Result<bool>,
) -> laravel::Result<Vec<Room>> {
    let at = now.as_second();
    let mut away: Vec<(String, i64)> = Vec::new();
    for room in rooms.iter().filter(|room| room.granted()) {
        let key = room.event_key();
        if !away.iter().any(|(seen, _)| *seen == key) {
            away.push((key, room.away(at)));
        }
    }
    away.retain(|(_, distance)| *distance > 0);
    away.sort_by_key(|(_, distance)| std::cmp::Reverse(*distance));
    let mut dropped: HashSet<String> = HashSet::new();
    let mut kept = rooms.to_vec();
    for (key, _) in away {
        if fits(&kept)? {
            break;
        }
        dropped.insert(key);
        kept = rooms
            .iter()
            .filter(|room| !room.granted() || !dropped.contains(&room.event_key()))
            .cloned()
            .collect();
    }
    Ok(kept)
}

#[derive(db::FromRow)]
struct HolderRow {
    name: String,
    email: String,
    avatar_url: String,
    age_band: String,
}

/// The pass holder's row, while they may sign in.
async fn holder_row(user_id: i64) -> laravel::Result<Option<HolderRow>> {
    db::query!(
        "SELECT u.name, u.email, u.age_band,
                CASE WHEN u.avatar_source = 'uploaded' AND u.uploaded_avatar <> ''
                     THEN '/media/' || u.uploaded_avatar ELSE u.avatar_url END AS avatar_url
           FROM \"user\" u WHERE u.id = {user_id} AND u.is_active AND u.user_type = 'active'"
    )
    .select_one_as::<HolderRow>()
    .await
}

/// Django's `_moderated`: the spheres with a chat whose managers moderate it.
async fn moderated_spheres(user_id: i64) -> laravel::Result<BTreeSet<i64>> {
    Ok(db::query!(
        "SELECT sm.sphere_id FROM sphere_managers sm JOIN sphere s ON s.id = sm.sphere_id
          WHERE sm.user_id = {user_id} AND sm.role = 'manager' AND s.parley_enabled"
    )
    .select_as::<(i64,)>()
    .await?
    .into_iter()
    .map(|(sphere,)| sphere)
    .collect())
}

/// Django's `_scope`: of the spheres one moderates, the one the chat is open on; rooms one only
/// moderates are read on that sphere's own page.
fn watched_on(moderated: &BTreeSet<i64>, sphere_id: i64) -> BTreeSet<i64> {
    moderated
        .iter()
        .copied()
        .filter(|sphere| *sphere == sphere_id)
        .collect()
}

/// Django's `bootstrap`: the pass to the Worker, the rooms and conversations it opens, and the
/// chat's copy in the viewer's language. Nowhere to chat is a 404.
pub(crate) async fn bootstrap(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let user_id = match signed_in(&context) {
        Ok(user_id) => user_id,
        Err(response) => return Ok(response),
    };
    let unavailable = || Ok(refused(StatusCode::NOT_FOUND, "parley_unavailable"));
    let Some(row) = holder_row(user_id).await? else {
        return unavailable();
    };
    let moderated = moderated_spheres(user_id).await?;
    let watched = watched_on(&moderated, context.sphere.id);
    let now = context.now;
    let all_rooms = rooms_of(user_id, &moderated, &watched, now).await?;
    let direct = row.age_band == "16_plus";
    let conversations = conversations_of(user_id, direct).await?;
    if !direct && all_rooms.is_empty() && conversations.is_empty() {
        return unavailable();
    }
    let signer = Signer::load()?;
    let holder = Holder {
        id: user_id,
        name: full_name(&row.name, &row.email),
        avatar: row.avatar_url.clone(),
        direct,
    };
    let rooms = fitted(&all_rooms, now, &mut |kept| {
        Ok(sign_pass(&signer, &holder, kept, &moderated, now)?.len() <= PASS_MAX_LENGTH)
    })?;
    let capability_token = sign_pass(&signer, &holder, &rooms, &moderated, now)?;
    let fits = capability_token.len() <= PASS_MAX_LENGTH;
    if rooms.len() < all_rooms.len() || !fits {
        tracing::warn!(
            user_id,
            kept = rooms.len(),
            of = all_rooms.len(),
            fits,
            "parley pass over its size"
        );
    }
    crate::note!(
        user_id,
        rooms = rooms.len(),
        conversations = conversations.len(),
        managed = moderated.len(),
        "parley pass issued"
    );
    let age_gate = match (direct, row.age_band.as_str()) {
        (false, "unknown") => Some("unconfirmed"),
        (false, "13_15") => Some("under_16"),
        _ => None,
    };
    let has_moderated_rooms = rooms.iter().any(|room| room.moderating);
    let mut response = Json(json!({
        "user": { "id": user_id.to_string(), "name": holder.name, "avatarUrl": holder.avatar },
        "rooms": rooms,
        "canMessage": direct,
        "ageGate": age_gate,
        "conversations": conversations,
        "blocked": blocked_by(user_id).await?,
        "capabilityToken": capability_token,
        "agentHost": signer.agent_host,
        "moderationUrl": has_moderated_rooms.then_some("/multiverse/panel/chats/"),
        "copy": copy(context.locale),
        // NOTE: the page that fetches this was given the session's token in `XSRF-TOKEN`. Reading
        // it there keeps this route off the session, which a request rewrites whole when it ends.
        "csrfToken": request.cookie("XSRF-TOKEN").unwrap_or_default(),
        "ageUrl": "/crowd/profile/privacy/",
    }))
    .into_response();
    response.headers_mut().insert(
        "Cache-Control",
        "max-age=0, no-cache, no-store, must-revalidate, private".parse()?,
    );
    Ok(response)
}

/// Django's `gettext_noop`: marks a phrase for the catalog; the copy translates it per request.
const fn t(msgid: &'static str) -> &'static str {
    msgid
}

/// Django's `ngettext_noop`.
const fn n(singular: &'static str, plural: &'static str) -> (&'static str, &'static str) {
    (singular, plural)
}

/// Django's `_copy`, `_conversation_copy` and `_reaction_copy`: the chat's phrases by key.
const PHRASES: &[(&str, &str)] = &[
    ("title", t("Chat")),
    ("closeLabel", t("Close chat")),
    ("loading", t("Gathering conversations…")),
    ("offline", t("Connection lost. Reconnecting…")),
    (
        "emptyEvent",
        t("Quiet in here. Say hello before someone starts a rules debate."),
    ),
    (
        "emptyOrganizers",
        t("Just the organizers in here. Plan away, nobody else can read it."),
    ),
    ("emptyParty", t("Your party's own chat. Say hello to everyone.")),
    (
        "emptyEncounter",
        t("A chat for everyone signed up for this encounter. Say hello to everyone."),
    ),
    (
        "emptySession",
        t("You found the table first. Leave a note for the others."),
    ),
    ("readOnly", t("You can read this conversation, but not write in it.")),
    ("emptyReadOnly", t("Nobody has written here yet.")),
    ("deleteConfirm", t("Delete this message for everyone?")),
    ("muteConfirm", t("Mute this person indefinitely? They can still read.")),
    ("muted", t("Writing access limited.")),
    ("writingRestored", t("Writing access restored.")),
    ("messageLabel", t("Message")),
    ("messageListLabel", t("Messages")),
    ("scrollLatest", t("Jump to the latest messages")),
    ("sendLabel", t("Send message")),
    ("roomsLabel", t("Conversations")),
    ("backLabel", t("Back to conversations")),
    ("loadEarlier", t("Load earlier messages")),
    ("historyFailed", t("Could not load messages.")),
    ("retentionNote", t("Messages disappear a year after they are written.")),
    ("deletedMessage", t("Message deleted")),
    ("retry", t("Try again")),
    ("sending", t("Sending…")),
    ("waitingToSend", t("Waiting for connection")),
    ("notSent", t("Not sent")),
    ("discardMessage", t("Discard")),
    ("writePlaceholder", t("Write a message…")),
    ("connectionError", t("Could not connect to the chat.")),
    ("messageTooLong", t("Messages can be up to 1,000 characters.")),
    ("errorArchived", t("This conversation is archived.")),
    ("errorForbidden", t("You do not have permission to do that.")),
    ("errorInvalid", t("That message could not be sent.")),
    ("errorMuted", t("Your writing access is currently muted.")),
    ("errorRateLimited", t("Too many messages. Wait a moment and try again.")),
    ("errorUnknown", t("Something went wrong. Try again.")),
    ("deleteLabel", t("Delete message")),
    ("messageActions", t("Message actions")),
    ("linkCopied", t("Link copied.")),
    ("sessionRoom", t("Programme point")),
    ("eventRoom", t("Event chat")),
    ("organizersRoom", t("Organizers")),
    ("partyRoom", t("Party")),
    (
        "partyHint",
        t("Everyone in your party is here. To leave this chat, leave the party."),
    ),
    ("encounterRoom", t("Encounter")),
    (
        "encounterHint",
        t("The organizer and everyone signed up are here. To leave this chat, cancel your signup."),
    ),
    ("moderatorDelete", t("Delete as moderator")),
    ("muteOneHour", t("Mute for 1 hour")),
    ("muteOneDay", t("Mute for 24 hours")),
    ("muteSevenDays", t("Mute for 7 days")),
    ("muteIndefinitely", t("Mute indefinitely")),
    ("muteLabel", t("Change writing access")),
    ("restoreWriting", t("Restore writing access")),
    ("unread", t("Unread")),
    ("copyLink", t("Copy message link")),
    ("reportMessage", t("Report message")),
    ("reported", t("Message reported. Zagrajmy staff will write to you.")),
    (
        "reportConfirm",
        t(
            "Report this message to Zagrajmy staff? You confirm you are reporting it in good faith and that the report is accurate.",
        ),
    ),
    ("cancelLabel", t("Cancel")),
    ("mutedUntil", t("Your writing access is muted until %(time)s.")),
    ("typingOne", t("%(name)s is typing…")),
    ("typingTwo", t("%(first)s and %(second)s are typing…")),
    ("typingMany", t("Several people are typing…")),
    ("typingSomeone", t("Someone")),
    ("newMessage", t("New message")),
    ("newGroup", t("New group")),
    ("searchPeople", t("Find a person")),
    ("searchHint", t("Type at least two letters of their name.")),
    ("searching", t("Searching…")),
    ("nobodyFound", t("Nobody by that name you can write to.")),
    ("groupName", t("Name (optional)")),
    ("groupPeople", t("People in the group")),
    ("groupNeedsPeople", t("Add at least one person.")),
    ("groupTitleTooLong", t("Group names can be up to 80 characters.")),
    ("createGroup", t("Create group")),
    ("removeSelected", t("Remove %(name)s")),
    ("directMessage", t("Direct message")),
    ("requests", t("Requests")),
    ("onThisPage", t("On this page")),
    ("allChats", t("All chats")),
    ("moderation", t("Moderation")),
    (
        "linkUnavailable",
        t("That chat can't be opened here. It may have closed, or your access to it has changed."),
    ),
    ("moderatorView", t("Moderator view")),
    ("moderatorReading", t("You are reading this chat as a moderator.")),
    ("writeAsOrganizer", t("Write as organizer")),
    ("organizerPlaceholder", t("Write to everyone in this chat…")),
    (
        "messagingNeedsAge",
        t("To message people directly, confirm you're 16 or older."),
    ),
    ("confirmAge", t("Confirm your age")),
    ("messagingUnder16", t("Direct messages open once you turn 16.")),
    ("requestFrom", t("Wants to message you")),
    ("requestQuestion", t("%(name)s wants to message you.")),
    ("accept", t("Accept")),
    ("decline", t("Decline")),
    ("block", t("Block")),
    ("blockPerson", t("Block %(name)s")),
    (
        "blockConfirm",
        t("Block %(name)s? Neither of you will be able to write to the other."),
    ),
    (
        "emptyDirect",
        t("Say hello. Until they accept, they will see only your first message."),
    ),
    ("emptyGroup", t("A brand new group. Say hello to everyone.")),
    (
        "errorPending",
        t("They have not accepted your message yet. You can write more once they do."),
    ),
    (
        "errorNotFound",
        t("That person or conversation is no longer available."),
    ),
    ("errorTooMany", t("A group can have up to 50 people.")),
    ("detailsLabel", t("Conversation details")),
    ("backToConversation", t("Back to the conversation")),
    ("membersLabel", t("People")),
    ("mentionedYou", t("Mentioned you")),
    ("mentionPeople", t("People in this conversation")),
    ("you", t("(you)")),
    ("addPeople", t("Add people")),
    ("memberAdded", t("%(name)s added.")),
    ("removeMember", t("Remove %(name)s from the group")),
    ("removeConfirm", t("Remove %(name)s from the group?")),
    ("removeLabel", t("Remove")),
    ("leaveGroup", t("Leave group")),
    (
        "leaveGroupConfirm",
        t("Leave this group? Its messages will stop reaching you."),
    ),
    ("leaveConversation", t("Leave conversation")),
    ("backToNewMessage", t("Back to new message")),
    ("nameLabel", t("Conversation name")),
    (
        "nameHint",
        t("Everyone in it sees this name. Leave it empty to go back to the default."),
    ),
    ("nameSaved", t("Name saved.")),
    ("saveName", t("Save name")),
    ("blockedMessage", t("A message from someone you blocked.")),
    ("blockedNotice", t("%(name)s blocked.")),
    ("blockedPeople", t("Blocked people")),
    (
        "blockedHint",
        t("They cannot start a conversation with you, and their messages stay hidden from you."),
    ),
    (
        "blockHideConfirm",
        t(
            "Block %(name)s? Their messages will be hidden from you, and they will not be able to start a conversation with you.",
        ),
    ),
    ("nobodyBlocked", t("You have not blocked anyone.")),
    ("unblock", t("Unblock")),
    ("unblocked", t("%(name)s unblocked.")),
    ("unblockPerson", t("Unblock %(name)s")),
    (
        "leaveConversationConfirm",
        t("Leave this conversation? It will disappear from your list."),
    ),
    ("react", t("React")),
    ("reactionsLabel", t("Reactions")),
    ("reactionThumbsUp", t("Thumbs up")),
    ("reactionHeart", t("Heart")),
    ("reactionLaugh", t("Laughing")),
    ("reactionSurprised", t("Surprised")),
    ("reactionSad", t("Sad")),
    ("reactionDice", t("Dice")),
    ("errorReactionGone", t("That message no longer takes reactions.")),
    (
        "errorReactionRateLimited",
        t("Too many reactions. Wait a moment and try again."),
    ),
    (
        "errorReactionFull",
        t("This message has as many kinds of reaction as it takes."),
    ),
    ("addReaction", t("Add a reaction")),
    ("reactionPicker", t("Choose an emoji")),
    ("searchEmoji", t("Search emoji")),
    ("loadingEmoji", t("Loading emoji…")),
    ("noEmoji", t("No emoji found.")),
    ("reactorYou", t("you")),
    ("reactorBlocked", t("someone you blocked")),
];

/// The phrases that change with a count. Each ships the catalog's forms for the counts Polish
/// tells apart (1, 2, 5); the client fills in `%(count)s` itself.
const PLURALS: &[(&str, (&str, &str))] = &[
    (
        "moderatedRooms",
        n("%(count)s chat you moderate", "%(count)s chats you moderate"),
    ),
    ("presence", n("%(count)s person here", "%(count)s people here")),
    (
        "unreadCount",
        n("%(count)s unread conversation", "%(count)s unread conversations"),
    ),
    ("members", n("%(count)s member", "%(count)s members")),
    (
        "reactionCount",
        n("%(reaction)s: %(count)s person", "%(reaction)s: %(count)s people"),
    ),
];

/// The chat's words in the viewer's language.
fn copy(locale: Locale) -> Map<String, Value> {
    let mut copy = Map::new();
    for (key, (singular, plural)) in PLURALS {
        for (suffix, count) in [("One", 1), ("Few", 2), ("Many", 5)] {
            copy.insert(
                format!("{key}{suffix}"),
                Value::String(locale.n(singular, plural, count)),
            );
        }
    }
    for (key, msgid) in PHRASES {
        copy.insert((*key).to_owned(), Value::String(locale.t(msgid)));
    }
    copy
}

/// Django's `_Someone`: the JSON body's `userId`, a positive whole number.
fn someone(request: &Request) -> Option<i64> {
    let body = body_object(request)?;
    let field = body.get("userId")?;
    let user_id = field
        .as_i64()
        .or_else(|| field.as_str().and_then(|text| text.trim().parse().ok()))?;
    (user_id > 0).then_some(user_id)
}

/// Django's `conversations_with`: every conversation the two share, so each hears its member
/// list again.
async fn shared_conversations(first_id: i64, second_id: i64) -> laravel::Result<Vec<i64>> {
    Ok(db::query!(
        "SELECT DISTINCT conversation_id FROM parley_conversation_member
          WHERE user_id = {first_id}
            AND conversation_id IN (SELECT conversation_id FROM parley_conversation_member WHERE user_id = {second_id})
          ORDER BY conversation_id"
    )
    .select_as::<(i64,)>()
    .await?
    .into_iter()
    .map(|(conversation_id,)| conversation_id)
    .collect())
}

/// Django's `ParleyConversationService.block`: anyone at all may be blocked, so a minor's
/// messages in a sphere's room can be hidden too; every conversation the two share hears its
/// member list again, queued in the same transaction.
pub(crate) async fn block(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let user_id = match signed_in(&context) {
        Ok(user_id) => user_id,
        Err(response) => return Ok(response),
    };
    let Some(blocked_id) = someone(&request) else {
        return Ok(refused(StatusCode::UNPROCESSABLE_ENTITY, "invalid"));
    };
    if blocked_id == user_id {
        return Ok(refused(StatusCode::UNPROCESSABLE_ENTITY, "invalid"));
    }
    let exists = db::query!("SELECT EXISTS (SELECT 1 FROM \"user\" WHERE id = {blocked_id})")
        .scalar::<bool>()
        .await?
        .unwrap_or(false);
    if !exists {
        return Ok(refused(StatusCode::NOT_FOUND, "not_found"));
    }
    let now = context.now_stored();
    write::transaction(async |_| {
        db::query!(
            "INSERT INTO parley_block (created_at, blocker_id, blocked_id)
             SELECT {now}, {user_id}, {blocked_id}
              WHERE NOT EXISTS (SELECT 1 FROM parley_block WHERE blocker_id = {user_id} AND blocked_id = {blocked_id})"
        )
        .update()
        .await?;
        crate::parley_push::sync_conversations(&shared_conversations(user_id, blocked_id).await?).await
    })
    .await?;
    crate::note!(user_id, "parley person blocked");
    Ok(StatusCode::NO_CONTENT.into_response())
}

/// Django's `ParleyConversationService.unblock`: only one's own block goes.
pub(crate) async fn unblock(Params(blocked_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let user_id = match signed_in(&context) {
        Ok(user_id) => user_id,
        Err(response) => return Ok(response),
    };
    write::transaction(async |_| {
        db::query!("DELETE FROM parley_block WHERE blocker_id = {user_id} AND blocked_id = {blocked_id}")
            .update()
            .await?;
        crate::parley_push::sync_conversations(&shared_conversations(user_id, blocked_id).await?).await
    })
    .await?;
    crate::note!(user_id, "parley person unblocked");
    Ok(StatusCode::NO_CONTENT.into_response())
}

/// Django's `PARLEY_GROUP_TITLE_MAX_LENGTH`.
const TITLE_MAX_LENGTH: usize = 80;

#[derive(db::FromRow)]
struct Membership {
    kind: String,
    state: String,
}

/// Django's `read_member`: one's place in a conversation, where one has any.
async fn membership(conversation_id: i64, user_id: i64) -> laravel::Result<Option<Membership>> {
    db::query!(
        "SELECT c.kind, m.state FROM parley_conversation_member m
           JOIN parley_conversation c ON c.id = m.conversation_id
          WHERE m.conversation_id = {conversation_id} AND m.user_id = {user_id}"
    )
    .select_one_as()
    .await
}

/// Django's `CONVERSATION_POLICIES[kind].self_managed`.
fn self_managed(kind: &str) -> bool {
    matches!(kind, "direct" | "group")
}

async fn set_state(conversation_id: i64, user_id: i64, state: &str, now: &Stamp) -> laravel::Result<()> {
    db::query!(
        "UPDATE parley_conversation_member SET state = {state}, is_admin = FALSE, updated_at = {now}
          WHERE conversation_id = {conversation_id} AND user_id = {user_id}"
    )
    .update()
    .await?;
    Ok(())
}

/// The conversation as the caller now sees it, or Django's `not_found`.
async fn conversation_answer(conversation_id: i64, user_id: i64) -> laravel::Result<Response> {
    let id = format!("conversation:{conversation_id}");
    Ok(conversations_of(user_id, true)
        .await?
        .into_iter()
        .find(|conversation| conversation.id == id)
        .map_or_else(
            || refused(StatusCode::NOT_FOUND, "not_found"),
            |conversation| Json(conversation).into_response(),
        ))
}

/// Django's `ParleyConversationRepository.read_for(...).title`: the name the person sees a
/// conversation they are in by.
pub(crate) async fn title_for(conversation_id: i64, user_id: i64) -> laravel::Result<Option<String>> {
    let id = format!("conversation:{conversation_id}");
    Ok(conversations_of(user_id, true)
        .await?
        .into_iter()
        .find(|conversation| conversation.id == id)
        .map(|conversation| conversation.title))
}

/// Django's `_answer`: a request one was sent, answered; anything else is `not_found`.
async fn answer(request: &Request, conversation_id: i64, state: &str) -> laravel::Result<Result<i64, Response>> {
    let context = Context::load(request).await?;
    let user_id = match signed_in(&context) {
        Ok(user_id) => user_id,
        Err(response) => return Ok(Err(response)),
    };
    let now = context.now_stored();
    let answered = write::transaction(async |_| {
        let asked = membership(conversation_id, user_id)
            .await?
            .is_some_and(|member| member.state == "request");
        if asked {
            set_state(conversation_id, user_id, state, &now).await?;
            crate::parley_push::sync_conversations(&[conversation_id]).await?;
        }
        Ok(asked)
    })
    .await?;
    if !answered {
        return Ok(Err(refused(StatusCode::NOT_FOUND, "not_found")));
    }
    crate::note!(conversation_id, user_id, state, "parley request answered");
    Ok(Ok(user_id))
}

/// Django's `accept`.
pub(crate) async fn accept(Params(conversation_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    match answer(&request, conversation_id, "active").await? {
        Ok(user_id) => conversation_answer(conversation_id, user_id).await,
        Err(response) => Ok(response),
    }
}

/// Django's `decline`.
pub(crate) async fn decline(Params(conversation_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    Ok(match answer(&request, conversation_id, "left").await? {
        Ok(_) => StatusCode::NO_CONTENT.into_response(),
        Err(response) => response,
    })
}

/// Django's `leave`: only a conversation people manage themselves; a party's chat is left by
/// leaving the party.
pub(crate) async fn leave(Params(conversation_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let user_id = match signed_in(&context) {
        Ok(user_id) => user_id,
        Err(response) => return Ok(response),
    };
    let now = context.now_stored();
    let refusal = write::transaction(async |_| {
        let refusal = match membership(conversation_id, user_id).await? {
            Some(member) if matches!(member.state.as_str(), "active" | "request") => {
                (!self_managed(&member.kind)).then_some((StatusCode::FORBIDDEN, "forbidden"))
            }
            _ => Some((StatusCode::NOT_FOUND, "not_found")),
        };
        if refusal.is_none() {
            set_state(conversation_id, user_id, "left", &now).await?;
            crate::parley_push::sync_conversations(&[conversation_id]).await?;
        }
        Ok(refusal)
    })
    .await?;
    if let Some((status, error)) = refusal {
        return Ok(refused(status, error));
    }
    crate::note!(conversation_id, user_id, "parley conversation left");
    Ok(StatusCode::NO_CONTENT.into_response())
}

/// Django's `rename`: anyone in a conversation they manage themselves names it for everyone;
/// no name clears it.
pub(crate) async fn rename(Params(conversation_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let user_id = match signed_in(&context) {
        Ok(user_id) => user_id,
        Err(response) => return Ok(response),
    };
    let Some(given) = body_object(&request).and_then(|body| text_field(&body, "name")) else {
        return Ok(refused(StatusCode::UNPROCESSABLE_ENTITY, "invalid"));
    };
    let name = match valid_name(&given) {
        Ok(name) => name,
        Err(code) => return Ok(conversation_error(code)),
    };
    match membership(conversation_id, user_id).await? {
        Some(member) if matches!(member.state.as_str(), "active" | "request") => {
            if member.state != "active" || !self_managed(&member.kind) {
                return Ok(refused(StatusCode::FORBIDDEN, "forbidden"));
            }
        }
        _ => return Ok(refused(StatusCode::NOT_FOUND, "not_found")),
    }
    db::query!("UPDATE parley_conversation SET title = {name} WHERE id = {conversation_id}")
        .update()
        .await?;
    crate::note!(
        conversation_id,
        user_id,
        named = !name.is_empty(),
        "parley conversation renamed"
    );
    conversation_answer(conversation_id, user_id).await
}

/// Django's `PARLEY_GROUP_MAX_MEMBERS`, the creator counted.
const GROUP_MAX_MEMBERS: usize = 50;

/// Django's `ParleyConversationError` as its answer: `not_found` and `forbidden` keep their
/// status, every other code is a 422.
fn conversation_error(code: &str) -> Response {
    let status = match code {
        "not_found" => StatusCode::NOT_FOUND,
        "forbidden" => StatusCode::FORBIDDEN,
        _ => StatusCode::UNPROCESSABLE_ENTITY,
    };
    refused(status, code)
}

/// The JSON body as Django's `_body` reads it: no body is an empty object, and a body that
/// does not parse is nothing at all (a 422 `invalid`).
fn body_object(request: &Request) -> Option<Map<String, Value>> {
    if request.extension::<MalformedBody>().is_some() {
        return None;
    }
    match request.parse::<Value>() {
        Ok(Value::Object(object)) => Some(object),
        Ok(_) | Err(_) => Some(Map::new()),
    }
}

/// A `PositiveInt` as pydantic's lax mode reads one from JSON: a whole number, or text of one.
fn positive_id(field: &Value) -> Option<i64> {
    let id = field
        .as_i64()
        .or_else(|| field.as_str().and_then(|text| text.trim().parse().ok()))?;
    (id > 0).then_some(id)
}

/// Django's `_People.member_ids` and `_Members.member_ids`: a list of positive ids, or nothing
/// when the field may be left out.
fn member_ids(body: &Map<String, Value>, required: bool) -> Option<Vec<i64>> {
    match body.get("memberIds") {
        None | Some(Value::Null) if !required => Some(Vec::new()),
        Some(Value::Array(items)) => items.iter().map(positive_id).collect(),
        _ => None,
    }
}

/// A text field that may be left out; the framework hands an empty one over as null.
fn text_field(body: &Map<String, Value>, key: &str) -> Option<String> {
    match body.get(key) {
        None | Some(Value::Null) => Some(String::new()),
        Some(Value::String(text)) => Some(text.clone()),
        Some(_) => None,
    }
}

/// Django's `_valid_name`.
fn valid_name(name: &str) -> Result<String, &'static str> {
    let name = name.trim();
    if name.chars().count() > TITLE_MAX_LENGTH {
        return Err("invalid_title");
    }
    Ok(name.to_owned())
}

/// Django's `blocked_between`: a block either way.
async fn blocked_between(first_id: i64, second_id: i64) -> laravel::Result<bool> {
    Ok(db::query!(
        "SELECT EXISTS (SELECT 1 FROM parley_block
                         WHERE (blocker_id = {first_id} AND blocked_id = {second_id})
                            OR (blocker_id = {second_id} AND blocked_id = {first_id}))"
    )
    .scalar::<bool>()
    .await?
    .unwrap_or(false))
}

/// Django's `_reachable`: someone who may message directly, with no block between the two.
async fn reachable(user_id: i64, other_id: i64) -> laravel::Result<bool> {
    Ok(is_eligible(other_id).await? && !blocked_between(user_id, other_id).await?)
}

/// Django's `_addable`: the people asked for, once each in the order given, leaving out oneself
/// and anyone one cannot reach without saying why.
async fn addable(user_id: i64, wanted: &[i64]) -> laravel::Result<Vec<i64>> {
    let mut added = Vec::new();
    for &member_id in wanted {
        if member_id != user_id && !added.contains(&member_id) && reachable(user_id, member_id).await? {
            added.push(member_id);
        }
    }
    Ok(added)
}

fn present(member: Option<&Membership>) -> bool {
    member.is_some_and(|member| matches!(member.state.as_str(), "active" | "request"))
}

/// Django's `set_member`: `update_or_create` on the conversation and person.
async fn set_member(
    conversation_id: i64,
    user_id: i64,
    state: &str,
    is_admin: bool,
    now: &Stamp,
) -> laravel::Result<()> {
    db::query!(
        "INSERT INTO parley_conversation_member (state, is_admin, joined_at, updated_at, conversation_id, user_id)
         VALUES ({state}, {is_admin}, {now}, {now}, {conversation_id}, {user_id})
         ON CONFLICT (conversation_id, user_id)
         DO UPDATE SET state = excluded.state, is_admin = excluded.is_admin, updated_at = excluded.updated_at"
    )
    .update()
    .await?;
    Ok(())
}

/// Django's `_kept`: one already there keeps their state.
async fn kept(conversation_id: i64, user_id: i64, otherwise: &'static str) -> laravel::Result<String> {
    Ok(match membership(conversation_id, user_id).await? {
        Some(member) if present(Some(&member)) => member.state,
        _ => otherwise.to_owned(),
    })
}

fn pair_key(first_id: i64, second_id: i64) -> String {
    format!("{}:{}", first_id.min(second_id), first_id.max(second_id))
}

/// Django's `ParleyConversationService.start_direct` up to its read: the pair's one direct
/// conversation, made or reopened. The starter is back in, the other asked (again).
async fn open_direct(user_id: i64, recipient_id: i64, now: &Stamp) -> laravel::Result<Result<i64, &'static str>> {
    if !is_eligible(user_id).await? {
        return Ok(Err("forbidden"));
    }
    if user_id == recipient_id || !reachable(user_id, recipient_id).await? {
        return Ok(Err("not_found"));
    }
    let key = pair_key(user_id, recipient_id);
    write::transaction(async |_| {
        let found = db::query!("SELECT id FROM parley_conversation WHERE pair_key = {key}")
            .scalar::<i64>()
            .await?;
        let conversation_id = match found {
            Some(conversation_id) => conversation_id,
            None => db::query!(
                "INSERT INTO parley_conversation (kind, title, created_at, pair_key, created_by_id, party_id, encounter_id)
                 VALUES ('direct', '', {now}, {key}, {user_id}, NULL, NULL) RETURNING id"
            )
            .insert_returning_id()
            .await?
            .or_abort(500)?,
        };
        let starter = kept(conversation_id, user_id, "active").await?;
        set_member(conversation_id, user_id, &starter, false, now).await?;
        let recipient = kept(conversation_id, recipient_id, "request").await?;
        set_member(conversation_id, recipient_id, &recipient, false, now).await?;
        crate::parley_push::sync_conversations(&[conversation_id]).await?;
        Ok(Ok(conversation_id))
    })
    .await
}

/// The conversation as its caller now sees it, with the status Django answers it with.
async fn conversation_with_status(conversation_id: i64, user_id: i64, status: StatusCode) -> laravel::Result<Response> {
    let mut response = conversation_answer(conversation_id, user_id).await?;
    if response.status() == StatusCode::OK {
        *response.status_mut() = status;
    }
    Ok(response)
}

/// Django's `start_direct`.
pub(crate) async fn start_direct(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let user_id = match signed_in(&context) {
        Ok(user_id) => user_id,
        Err(response) => return Ok(response),
    };
    let Some(recipient_id) = body_object(&request).and_then(|body| body.get("userId").and_then(positive_id)) else {
        return Ok(refused(StatusCode::UNPROCESSABLE_ENTITY, "invalid"));
    };
    let conversation_id = match open_direct(user_id, recipient_id, &context.now_stored()).await? {
        Ok(conversation_id) => conversation_id,
        Err(code) => return Ok(conversation_error(code)),
    };
    crate::note!(conversation_id, user_id, "parley direct conversation started");
    conversation_with_status(conversation_id, user_id, StatusCode::CREATED).await
}

/// Django's `find_group`: the newest group whose people now are exactly these.
async fn find_group(people: &BTreeSet<i64>) -> laravel::Result<Option<i64>> {
    let first = people.first().copied().unwrap_or_default();
    let rows: Vec<(i64, i64)> = db::query!(
        "SELECT m.conversation_id, m.user_id FROM parley_conversation_member m
          WHERE m.state IN ('active', 'request')
            AND m.conversation_id IN (
                SELECT g.conversation_id FROM parley_conversation_member g
                  JOIN parley_conversation c ON c.id = g.conversation_id
                 WHERE g.user_id = {first} AND g.state IN ('active', 'request') AND c.kind = 'group')
          ORDER BY m.conversation_id"
    )
    .select_as()
    .await?;
    let mut groups: BTreeMap<i64, BTreeSet<i64>> = BTreeMap::new();
    for (conversation_id, member_id) in rows {
        groups.entry(conversation_id).or_default().insert(member_id);
    }
    Ok(groups
        .into_iter()
        .rev()
        .find(|(_, members)| members == people)
        .map(|(conversation_id, _)| conversation_id))
}

/// Django's `_named`: an existing conversation keeps its name unless a new one was given.
async fn named(conversation_id: i64, name: &str) -> laravel::Result<()> {
    if !name.is_empty() {
        db::query!("UPDATE parley_conversation SET title = {name} WHERE id = {conversation_id}")
            .update()
            .await?;
    }
    Ok(())
}

/// Django's `ParleyConversationService.create_group`: talk with these people, in the
/// conversation already with them or a new one.
async fn open_group(
    user_id: i64,
    title: &str,
    wanted: &[i64],
    now: &Stamp,
) -> laravel::Result<Result<i64, &'static str>> {
    if !is_eligible(user_id).await? {
        return Ok(Err("forbidden"));
    }
    let name = match valid_name(title) {
        Ok(name) => name,
        Err(code) => return Ok(Err(code)),
    };
    let added = addable(user_id, wanted).await?;
    match added.as_slice() {
        [] => return Ok(Err("no_people")),
        [recipient_id] => {
            let opened = open_direct(user_id, *recipient_id, now).await?;
            if let Ok(conversation_id) = opened {
                named(conversation_id, &name).await?;
            }
            return Ok(opened);
        }
        // The creator makes one more.
        _ if added.len() >= GROUP_MAX_MEMBERS => return Ok(Err("too_many")),
        _ => {}
    }
    let people: BTreeSet<i64> = added.iter().copied().chain([user_id]).collect();
    write::transaction(async |_| {
        if let Some(existing) = find_group(&people).await? {
            named(existing, &name).await?;
            return Ok(Ok(existing));
        }
        let conversation_id = db::query!(
            "INSERT INTO parley_conversation (kind, title, created_at, pair_key, created_by_id, party_id, encounter_id)
             VALUES ('group', {name}, {now}, NULL, {user_id}, NULL, NULL) RETURNING id"
        )
        .insert_returning_id()
        .await?
        .or_abort(500)?;
        set_member(conversation_id, user_id, "active", true, now).await?;
        for &member_id in &added {
            set_member(conversation_id, member_id, "active", false, now).await?;
        }
        crate::parley_push::sync_conversations(&[conversation_id]).await?;
        Ok(Ok(conversation_id))
    })
    .await
}

/// Django's `create_group`.
pub(crate) async fn create_group(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let user_id = match signed_in(&context) {
        Ok(user_id) => user_id,
        Err(response) => return Ok(response),
    };
    let body = body_object(&request);
    let Some((title, wanted)) = body
        .as_ref()
        .and_then(|body| Some((text_field(body, "title")?, member_ids(body, false)?)))
    else {
        return Ok(refused(StatusCode::UNPROCESSABLE_ENTITY, "invalid"));
    };
    let conversation_id = match open_group(user_id, &title, &wanted, &context.now_stored()).await? {
        Ok(conversation_id) => conversation_id,
        Err(code) => return Ok(conversation_error(code)),
    };
    crate::note!(conversation_id, user_id, "parley conversation opened with people");
    conversation_with_status(conversation_id, user_id, StatusCode::CREATED).await
}

#[derive(db::FromRow)]
struct GroupPlace {
    kind: String,
    state: String,
    is_admin: bool,
}

/// Django's `_require_admin`: a group one is in and runs.
async fn require_admin(conversation_id: i64, user_id: i64) -> laravel::Result<Result<(), &'static str>> {
    let member: Option<GroupPlace> = db::query!(
        "SELECT c.kind, m.state, m.is_admin FROM parley_conversation_member m
           JOIN parley_conversation c ON c.id = m.conversation_id
          WHERE m.conversation_id = {conversation_id} AND m.user_id = {user_id}"
    )
    .select_one_as()
    .await?;
    Ok(match member {
        Some(member) if matches!(member.state.as_str(), "active" | "request") => {
            if member.kind == "group" && member.is_admin {
                Ok(())
            } else {
                Err("forbidden")
            }
        }
        _ => Err("not_found"),
    })
}

/// Django's `add_members`: the group's admin adds the people they can reach who are not in it.
pub(crate) async fn add_members(Params(conversation_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let user_id = match signed_in(&context) {
        Ok(user_id) => user_id,
        Err(response) => return Ok(response),
    };
    let Some(wanted) = body_object(&request).and_then(|body| member_ids(&body, true)) else {
        return Ok(refused(StatusCode::UNPROCESSABLE_ENTITY, "invalid"));
    };
    let now = context.now_stored();
    let outcome = write::transaction(async |_| {
        if let Err(code) = require_admin(conversation_id, user_id).await? {
            return Ok(Err(code));
        }
        let mut added = Vec::new();
        for member_id in addable(user_id, &wanted).await? {
            if !present(membership(conversation_id, member_id).await?.as_ref()) {
                added.push(member_id);
            }
        }
        let count = db::query!(
            "SELECT COUNT(*) FROM parley_conversation_member
              WHERE conversation_id = {conversation_id} AND state IN ('active', 'request')"
        )
        .scalar::<i64>()
        .await?
        .unwrap_or_default();
        if usize::try_from(count).unwrap_or(usize::MAX).saturating_add(added.len()) > GROUP_MAX_MEMBERS {
            return Ok(Err("too_many"));
        }
        for &member_id in &added {
            set_member(conversation_id, member_id, "active", false, &now).await?;
        }
        crate::parley_push::sync_conversations(&[conversation_id]).await?;
        Ok(Ok(added.len()))
    })
    .await?;
    match outcome {
        Ok(added) => {
            crate::note!(conversation_id, user_id, added, "parley group members added");
            conversation_answer(conversation_id, user_id).await
        }
        Err(code) => Ok(conversation_error(code)),
    }
}

/// Django's `remove_member`: the group's admin takes someone else out of it.
pub(crate) async fn remove_member(
    Params((conversation_id, member_id)): Params<(i64, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let user_id = match signed_in(&context) {
        Ok(user_id) => user_id,
        Err(response) => return Ok(response),
    };
    let now = context.now_stored();
    let outcome = write::transaction(async |_| {
        if let Err(code) = require_admin(conversation_id, user_id).await? {
            return Ok(Err(code));
        }
        if member_id == user_id || !present(membership(conversation_id, member_id).await?.as_ref()) {
            return Ok(Err("not_found"));
        }
        set_member(conversation_id, member_id, "left", false, &now).await?;
        crate::parley_push::sync_conversations(&[conversation_id]).await?;
        Ok(Ok(()))
    })
    .await?;
    if let Err(code) = outcome {
        return Ok(conversation_error(code));
    }
    crate::note!(conversation_id, member_id, user_id, "parley group member removed");
    Ok(StatusCode::NO_CONTENT.into_response())
}

/// Django's `ParleyReportData.reason` limit.
const REASON_MAX_LENGTH: usize = 255;

/// Django's `_conversation_seen_by` and `_room_seen_by`: the sphere or the conversation a room
/// the reporter can see belongs to. A report names its room, so every room of every sphere the
/// reporter moderates counts, whichever site the chat is open on.
async fn seen_by(user_id: i64, room_id: &str, now: Timestamp) -> laravel::Result<Option<(Option<i64>, Option<i64>)>> {
    if let Some(key) = room_id.strip_prefix("conversation:") {
        let Some(conversation_id) = (!key.is_empty() && key.bytes().all(|byte| byte.is_ascii_digit()))
            .then(|| key.parse::<i64>().ok())
            .flatten()
        else {
            return Ok(None);
        };
        let seen = present(membership(conversation_id, user_id).await?.as_ref());
        return Ok(seen.then_some((None, Some(conversation_id))));
    }
    let moderated = moderated_spheres(user_id).await?;
    let rooms = rooms_of(user_id, &moderated, &moderated, now).await?;
    Ok(rooms
        .iter()
        .find(|room| room.id == room_id)
        .map(|room| (Some(room.sphere), None)))
}

/// Django's `report`: a message the reporter can see and did not write, kept for staff with
/// what the room says it said, then Django's `ChatReportIntakeService.take`.
pub(crate) async fn report(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let user_id = match signed_in(&context) {
        Ok(user_id) => user_id,
        Err(response) => return Ok(response),
    };
    let invalid = || Ok(refused(StatusCode::UNPROCESSABLE_ENTITY, "invalid_report"));
    let input = crate::http::handlers::crowd::fields(&request).unwrap_or_default();
    // DSA Art. 16(2)(d): the reporter vouches for the report.
    if input.get("good_faith").map(String::as_str) != Some("1") {
        return invalid();
    }
    let Some(room_id) = input.get("room_id").cloned() else {
        return invalid();
    };
    let Some(message_id) = input
        .get("message_id")
        .and_then(|text| text.trim().parse::<i64>().ok())
        .filter(|id| *id > 0)
    else {
        return invalid();
    };
    let reason = input.get("reason").cloned().unwrap_or_default();
    if reason.chars().count() > REASON_MAX_LENGTH {
        return invalid();
    }
    let now = context.now;
    let Some((sphere_id, conversation_id)) = seen_by(user_id, &room_id, now).await? else {
        return invalid();
    };
    let message = match crate::parley_push::read_message(&room_id, message_id, now).await? {
        crate::parley_push::Lookup::Found(message) if message.author_id == user_id.to_string() => return invalid(),
        crate::parley_push::Lookup::Found(message) => Some(message),
        crate::parley_push::Lookup::Missing => return invalid(),
        crate::parley_push::Lookup::Unavailable => {
            tracing::warn!(room_id, message_id, "parley report kept without its message");
            None
        }
    };
    let stored_now = context.now_stored();
    let root_domain = context.root_sphere.domain.clone();
    write::transaction(async |_| {
        save_report(
            &Report {
                reporter_id: user_id,
                sphere_id,
                conversation_id,
                room_id: &room_id,
                message_id,
                reason: &reason,
            },
            message.as_ref(),
            &stored_now,
        )
        .await?;
        take_report(user_id, &room_id, message_id, &stored_now, &root_domain).await
    })
    .await?;
    crate::note!(message_id, room_id, user_id, "parley message reported");
    Ok((StatusCode::CREATED, Json(json!({}))).into_response())
}

/// Django's `ParleyReportRecord`.
struct Report<'a> {
    reporter_id: i64,
    sphere_id: Option<i64>,
    conversation_id: Option<i64>,
    room_id: &'a str,
    message_id: i64,
    reason: &'a str,
}

fn moment(milliseconds: i64) -> Option<Stamp> {
    Timestamp::from_millisecond(milliseconds).ok().map(stored)
}

/// Django's `ParleyRepository.save_report`: reporting the same message again keeps the first
/// report.
async fn save_report(
    report: &Report<'_>,
    message: Option<&crate::parley_push::ReportedMessage>,
    now: &Stamp,
) -> laravel::Result<()> {
    let Report {
        reporter_id,
        sphere_id,
        conversation_id,
        room_id,
        message_id,
        reason,
    } = *report;
    let author_name = message.map_or_else(String::new, |found| found.author_name.clone());
    let body = message.map_or_else(String::new, |found| found.body.clone());
    let written_at = message.and_then(|found| moment(found.created_at));
    let deleted_at = message.and_then(|found| found.deleted_at).and_then(moment);
    // NOTE: the Worker takes authors from passes, whose subjects are Django user ids.
    let author = message
        .and_then(|found| found.author_id.parse::<i64>().ok())
        .unwrap_or_default();
    db::query!(
        "INSERT INTO parley_report (room_id, message_id, reason, created_at, resolved_at, reporter_id, sphere_id,
               author_name, body, conversation_id, deleted_at, reported_user_id, written_at, decision,
               decision_text, ground, legal_provision, status, suspended_until, case_id)
         VALUES ({room_id}, {message_id}, {reason}, {now}, NULL, {reporter_id}, {sphere_id}, {author_name}, {body},
               {conversation_id}, {deleted_at}, (SELECT id FROM \"user\" WHERE id = {author}), {written_at}, '', '', '',
               '', 'open', NULL, NULL)
         ON CONFLICT (reporter_id, room_id, message_id) DO NOTHING"
    )
    .update()
    .await?;
    Ok(())
}

/// Django's `ChatReportIntakeService.take`: everyone reporting one message joins one case, so
/// its author gets one statement however many reported it; a new case tells staff.
async fn take_report(
    reporter_id: i64,
    room_id: &str,
    message_id: i64,
    now: &Stamp,
    root_domain: &str,
) -> laravel::Result<()> {
    let report: Option<(i64, Option<i64>, String)> = db::query!(
        "SELECT id, case_id, reason FROM parley_report
          WHERE reporter_id = {reporter_id} AND room_id = {room_id} AND message_id = {message_id}"
    )
    .select_one_as()
    .await?;
    let Some((report_id, None, reason)) = report else {
        return Ok(());
    };
    let shared = db::query!(
        "SELECT case_id FROM parley_report
          WHERE room_id = {room_id} AND message_id = {message_id} AND case_id IS NOT NULL
          ORDER BY id LIMIT 1"
    )
    .scalar::<i64>()
    .await?;
    let case_id = match shared {
        Some(case_id) => case_id,
        None => db::query!("INSERT INTO moderation_case (created_at, status) VALUES ({now}, 'open') RETURNING id")
            .insert_returning_id()
            .await?
            .or_abort(500)?,
    };
    let attached =
        db::query!("UPDATE parley_report SET case_id = {case_id} WHERE id = {report_id} AND case_id IS NULL")
            .update()
            .await?;
    if attached == 0 {
        return Ok(());
    }
    let case = crate::moderation_mail::reference(case_id);
    if shared.is_some() {
        crate::note!(case, report_id, "chat report joined its message's case");
        return Ok(());
    }
    crate::moderation_mail::alert_staff(crate::moderation_mail::StaffAlert {
        case_id,
        record_id: report_id,
        category: None,
        location: room_id,
        explanation: &reason,
        root_domain,
    })
    .await?;
    crate::note!(case, report_id, "chat report filed");
    Ok(())
}
