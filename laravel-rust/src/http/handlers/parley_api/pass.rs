//! The signed pass the chat Worker admits a person with, and the bootstrap that carries it.

use std::collections::{BTreeMap, BTreeSet, HashSet};

use laravel::db;
use laravel::http::Json;
use laravel::prelude::*;
use laravel::time::Timestamp;
use serde::Serialize;
use serde_json::{Value, json};

use crate::avatar::Avatar;
use crate::http::context::Context;
use crate::http::handlers::parley::{READ_ONLY_HOURS, RETENTION_HOURS};
use crate::http::handlers::parley_api::conversations::conversations_of;
use crate::http::handlers::parley_api::copy::copy;
use crate::http::handlers::parley_api::directory::{blocked_by, full_name};
use crate::http::handlers::parley_api::rooms::{Room, moderated_spheres, rooms_of};
use crate::http::handlers::parley_api::{refused, signed_in};
use crate::parley_push::{Signer, jti};

/// Django's `PARLEY_PASS_MAX_LENGTH`: a browser drops a cookie past this size.
pub(super) const PASS_MAX_LENGTH: usize = 2048;

/// Django's `PARLEY_TOKEN_LIFETIME`.
pub(super) const TOKEN_LIFETIME_SECONDS: i64 = 12 * 60 * 60;

/// Django's `ParleyEventGrant`.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct EventGrant {
    pub(super) ends_at: i64,
    pub(super) writable: bool,
    chat: bool,
    sessions: BTreeMap<String, bool>,
}

/// Django's `ParleyCapabilityClaims`, in its field order.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct CapabilityClaims<'a> {
    iss: &'a str,
    aud: &'a str,
    sub: String,
    pub(super) name: &'a str,
    avatar: &'a str,
    managed: BTreeMap<String, Value>,
    events: BTreeMap<String, EventGrant>,
    read_only_after: i64,
    retain_for: i64,
    pub(super) direct: bool,
    iat: i64,
    exp: i64,
    jti: String,
}

/// Django's `_event_grants`.
pub(super) fn event_grants(rooms: &[Room]) -> BTreeMap<String, EventGrant> {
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
pub(super) struct Holder {
    pub(super) id: i64,
    pub(super) name: String,
    avatar: String,
    pub(super) direct: bool,
}

pub(super) fn sign_pass(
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
pub(super) fn fitted(
    rooms: &[Room],
    now: Timestamp,
    fits: &mut dyn FnMut(&[Room]) -> laravel::Result<bool>,
) -> laravel::Result<Vec<Room>> {
    let at = now.as_second();
    let mut seen = HashSet::new();
    let mut away = Vec::new();
    for room in rooms.iter().filter(|room| room.granted()) {
        let key = room.event_key();
        if seen.insert(key.clone()) {
            away.push((key, room.away(at)));
        }
    }
    away.retain(|(_, distance)| *distance > 0);
    if away.is_empty() || fits(rooms)? {
        return Ok(rooms.to_vec());
    }
    away.sort_by_key(|(_, distance)| std::cmp::Reverse(*distance));
    let keep_after = |count| {
        let dropped: HashSet<_> = away.iter().take(count).map(|(key, _)| key.as_str()).collect();
        rooms
            .iter()
            .filter(|room| !room.granted() || !dropped.contains(room.event_key().as_str()))
            .cloned()
            .collect::<Vec<_>>()
    };

    // Removing an event only shortens the grants. The other claims, including the
    // random token id, and the signature have fixed lengths during this request.
    // Find the shortest prefix to drop, keeping live rooms even if none fits.
    let mut low = 1_usize;
    let mut high = away.len();
    while low < high {
        // For a small overflow, try dropping 1, 2, 4, ... events before bisecting.
        let mid = low.midpoint(high).min(low.next_power_of_two());
        if fits(&keep_after(mid))? {
            high = mid;
        } else {
            low = mid.saturating_add(1);
        }
    }
    Ok(keep_after(low))
}

#[derive(db::FromRow)]
pub(super) struct HolderRow {
    pub(super) name: String,
    pub(super) email: String,
    pub(super) avatar_url: String,
    uploaded_avatar: String,
    avatar_source: String,
    age_band: String,
}

/// The pass holder's row, while they may sign in.
pub(super) async fn holder_row(user_id: i64) -> laravel::Result<Option<HolderRow>> {
    db::query!(
        "SELECT u.name, u.email, u.age_band,
                u.avatar_source, u.uploaded_avatar, u.avatar_url
           FROM \"user\" u WHERE u.id = {user_id} AND u.is_active AND u.user_type = 'active'"
    )
    .select_one_as::<HolderRow>()
    .await
}

/// Django's `_scope`: of the spheres one moderates, the one the chat is open on; rooms one only
/// moderates are read on that sphere's own page.
pub(super) fn watched_on(moderated: &BTreeSet<i64>, sphere_id: i64) -> BTreeSet<i64> {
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
        avatar: Avatar {
            source: &row.avatar_source,
            uploaded: &row.uploaded_avatar,
            provider: &row.avatar_url,
            email: &row.email,
        }
        .url_without_gravatar(),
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
