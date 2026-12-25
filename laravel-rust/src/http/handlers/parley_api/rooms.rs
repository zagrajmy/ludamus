//! The session, event and organizer rooms a person may enter.

use std::collections::BTreeSet;

use laravel::db;
use laravel::time::{SignedDuration, Timestamp};
use serde::Serialize;

use crate::http::context::{parse_stored, stored};
use crate::http::handlers::parley::{READ_ONLY_HOURS, RETENTION_HOURS};
use crate::stamp::Stamp;

#[derive(db::FromRow)]
pub(super) struct RoomRow {
    pub(super) kind: String,
    pub(super) sphere_id: i64,
    pub(super) pk: i64,
    event_pk: i64,
    pub(super) title: String,
    pub(super) can_write: bool,
    pub(super) own: bool,
    starts_at: Stamp,
    pub(super) ends_at: Stamp,
    pub(super) created_at: Option<Stamp>,
}

/// Django's `ParleyRoomDTO`, with what stays out of the browser's copy.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(super) struct Room {
    pub(super) kind: &'static str,
    pub(super) sphere: i64,
    pub(super) title: String,
    pub(super) can_write: bool,
    can_moderate: bool,
    pub(super) moderating: bool,
    pub(super) created_at: i64,
    pub(super) id: String,
    #[serde(skip)]
    pub(super) pk: i64,
    #[serde(skip)]
    event_pk: i64,
    #[serde(skip)]
    starts_at: i64,
    #[serde(skip)]
    pub(super) ends_at: i64,
}

impl Room {
    /// Django's `_granted`: the rooms the pass names one by one.
    pub(super) fn granted(&self) -> bool {
        match self.kind {
            "session" => !self.can_moderate,
            kind => kind == "event",
        }
    }

    pub(super) fn event_key(&self) -> String {
        format!("{}:{}", self.sphere, self.event_pk)
    }

    /// How far the room's event is from now; nothing while it is on.
    pub(super) fn away(&self, at: i64) -> i64 {
        self.starts_at
            .saturating_sub(at)
            .max(at.saturating_sub(self.ends_at))
            .max(0)
    }
}

pub(super) fn ago(now: Timestamp, hours: i64) -> Stamp {
    stored(
        now.saturating_sub(SignedDuration::from_hours(hours))
            .unwrap_or(Timestamp::MIN),
    )
}

pub(super) fn epoch(stored_at: &str) -> i64 {
    parse_stored(stored_at).map_or(0, Timestamp::as_second)
}

/// The organizers' rooms of the spheres one moderates, where they are open.
pub(super) async fn organizers_rooms(user_id: i64) -> laravel::Result<Vec<Room>> {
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
pub(super) async fn rooms_of(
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
            WHERE ses.event_id IN (SELECT id FROM retained)
              AND (p.id IS NOT NULL OR (f.id IS NOT NULL AND ses.status = 'accepted'))
         ),
         own_sessions AS (
           SELECT ses.id FROM session ses
             LEFT JOIN session_participant p
                    ON p.session_id = ses.id AND p.user_id = {user_id} AND p.status = 'confirmed'
             LEFT JOIN session_facilitators sf ON sf.session_id = ses.id
             LEFT JOIN facilitator f ON f.id = sf.facilitator_id AND f.user_id = {user_id}
            WHERE ses.event_id IN (SELECT id FROM retained)
              AND (p.id IS NOT NULL OR f.id IS NOT NULL)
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

/// Django's `_moderated`: the spheres with a chat whose managers moderate it.
pub(super) async fn moderated_spheres(user_id: i64) -> laravel::Result<BTreeSet<i64>> {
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
