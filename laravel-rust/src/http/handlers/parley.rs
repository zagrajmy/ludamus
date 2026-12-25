//! Django's chat (parley): whether the shell draws its launcher, and the mention-mail
//! unsubscribe link.

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::routing::Params;
use laravel::time::{SignedDuration, Timestamp};
use serde::Serialize;
use ts_rs::TS;

use crate::django_session::{self, Django};
use crate::http::context::{Context, stored};
use crate::http::handlers::crowd::fields;
use crate::http::shell::{set_title, shell};

/// Django's `PARLEY_SESSION_RETENTION`: how long after an event its rooms stay listed.
pub(crate) const RETENTION_HOURS: i64 = 30 * 24;

/// Django's `chat_configured`: the chat runs only where a Worker can be reached.
fn configured() -> bool {
    crate::deployment::parley_agent_host(&crate::deployment::settings()).is_some()
}

/// Django's `PARLEY_OPEN`: someone signed in has somewhere to chat on this sphere's site.
pub(crate) async fn is_open(context: &Context) -> laravel::Result<bool> {
    let Some(viewer) = context.viewer.as_ref().filter(|_| configured()) else {
        return Ok(false);
    };
    let user_id = viewer.id;
    let sphere_id = context.sphere.id;
    let retained_after = stored(
        context
            .now
            .saturating_sub(SignedDuration::from_hours(RETENTION_HOURS))
            .unwrap_or(Timestamp::MIN),
    );
    // NOTE: Django's `is_open_to`: old enough for direct messages, a party or encounter chat, a
    // moderated sphere's organizers room, or an event or programme point of one's own (every one
    // in the sphere a moderator opens it on) whose chat is on.
    let open = db::query!(
        "SELECT EXISTS (
           SELECT 1 FROM \"user\" u WHERE u.id = {user_id} AND u.is_active AND u.user_type = 'active'
             AND (u.age_band = '16_plus'
               OR EXISTS (SELECT 1 FROM parley_conversation_member m
                            JOIN parley_conversation c ON c.id = m.conversation_id
                           WHERE m.user_id = u.id AND m.state IN ('active', 'request')
                             AND c.kind NOT IN ('direct', 'group'))
               OR EXISTS (SELECT 1 FROM sphere_managers sm JOIN sphere s ON s.id = sm.sphere_id
                           WHERE sm.user_id = u.id AND sm.role = 'manager'
                             AND s.parley_enabled AND s.parley_organizers_enabled)
               OR EXISTS (
                    SELECT 1 FROM event e JOIN sphere s ON s.id = e.sphere_id
                     WHERE s.parley_enabled AND e.end_time > {retained_after} AND e.deleted_at IS NULL
                       AND e.id NOT IN (SELECT event_id FROM event_ban WHERE user_id = u.id)
                       AND ((e.sphere_id = {sphere_id} AND EXISTS (
                               SELECT 1 FROM sphere_managers sm
                                WHERE sm.user_id = u.id AND sm.sphere_id = e.sphere_id AND sm.role = 'manager'))
                         OR (COALESCE(e.parley_enabled, s.parley_events_enabled) AND e.id IN (
                               SELECT ses.event_id FROM session ses
                                LEFT JOIN session_participant p ON p.session_id = ses.id AND p.user_id = u.id
                                LEFT JOIN session_facilitators sf ON sf.session_id = ses.id
                                LEFT JOIN facilitator f ON f.id = sf.facilitator_id AND f.user_id = u.id
                                WHERE p.id IS NOT NULL OR (f.id IS NOT NULL AND ses.status = 'accepted')))
                         OR e.id IN (
                               SELECT ses.event_id FROM session ses
                                LEFT JOIN session_participant p
                                       ON p.session_id = ses.id AND p.user_id = u.id AND p.status = 'confirmed'
                                LEFT JOIN session_facilitators sf ON sf.session_id = ses.id
                                LEFT JOIN facilitator f ON f.id = sf.facilitator_id AND f.user_id = u.id
                                WHERE p.id IS NOT NULL OR f.id IS NOT NULL))))
         )"
    )
    .scalar::<bool>()
    .await?
    .unwrap_or(false);
    Ok(open)
}

/// Django's `PARLEY_MENTION_UNSUBSCRIBE_SALT`.
pub(crate) const MENTION_UNSUBSCRIBE_SALT: &str = "ludamus.parley-mention-unsubscribe";

/// What the mention-mail unsubscribe page shows (Django's `parley/mention_unsubscribe.html`).
#[derive(Serialize, TS, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) enum MentionUnsubscribe {
    Broken,
    Confirm,
    Done,
}

/// Django's `DjangoParleyMentionUnsubscribeCodec.loads`: whose mail the link stops, if it is sound.
fn mention_token_user(token: &str) -> Option<i64> {
    let secret = laravel::config().section::<Django>().secret_key.clone();
    let payload = django_session::loads(token, MENTION_UNSUBSCRIBE_SALT, &secret, 0, i64::MAX)?;
    payload.get("user_id")?.as_i64()
}

async fn mention_page(context: &Context, token: &str, state: MentionUnsubscribe) -> laravel::Result<Response> {
    set_title(context, &context.locale.t("Chat mention emails"), true);
    let shell = shell(context).await?;
    let mut response = inertia::render(
        "Parley/MentionUnsubscribe",
        props! { shell, state, action => format!("/parley/mentions/unsubscribe/{token}/do/unsubscribe") },
    )
    .into_response();
    if state == MentionUnsubscribe::Broken {
        *response.status_mut() = StatusCode::NOT_FOUND;
    }
    Ok(response)
}

/// Django's `UnsubscribePageView`: asks first, since mail scanners prefetch links.
pub(crate) async fn mention_unsubscribe(Params(token): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let state = if mention_token_user(&token).is_some() {
        MentionUnsubscribe::Confirm
    } else {
        MentionUnsubscribe::Broken
    };
    mention_page(&context, &token, state).await
}

/// Django's `UnsubscribeActionView.post`: the signed link, not a session, names whose mail stops.
pub(crate) async fn mention_unsubscribe_confirm(
    Params(token): Params<String>,
    request: Request,
) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let input = fields(&request)?;
    if input.get("List-Unsubscribe").map(String::as_str) != Some("One-Click") {
        return Ok(Redirect::to(format!("/parley/mentions/unsubscribe/{token}/")).into_response());
    }
    let Some(user_id) = mention_token_user(&token) else {
        tracing::warn!("mention mail unsubscribe refused: bad token");
        return mention_page(&context, &token, MentionUnsubscribe::Broken).await;
    };
    db::query!(
        "INSERT INTO parley_mention_mail (user_id, enabled, last_sent_at) VALUES ({user_id}, FALSE, NULL)
         ON CONFLICT (user_id) DO UPDATE SET enabled = excluded.enabled"
    )
    .update()
    .await?;
    crate::note!(user_id, "mention mail turned off by link");
    mention_page(&context, &token, MentionUnsubscribe::Done).await
}

/// Django's `PARLEY_SESSION_READ_ONLY_DELAY`: how long after an event its rooms take posts.
pub(crate) const READ_ONLY_HOURS: i64 = 48;

/// Django's `ParleyRoomKind` for the rooms a moderator opens from the panel.
#[derive(Serialize, TS, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
#[ts(export, rename = "ModeratedRoomKind")]
pub(crate) enum RoomKind {
    Event,
    Session,
}

impl RoomKind {
    const fn as_str(self) -> &'static str {
        match self {
            Self::Event => "event",
            Self::Session => "session",
        }
    }
}

/// One room of Django's `ParleyModeratedEventDTO`.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct ModeratedRoom {
    kind: RoomKind,
    pk: i64,
    // The chat's own id, `kind:sphere:pk`.
    id: String,
    title: String,
    can_write: bool,
}

/// Django's `ParleyModeratedEventDTO`: an event's rooms the moderator is not in.
#[derive(Serialize, TS)]
#[ts(export)]
pub(crate) struct ModeratedEvent {
    title: String,
    slug: String,
    rooms: Vec<ModeratedRoom>,
}

/// Django's `ParleyService.moderates`: chat moderation is a sphere manager's, on a sphere
/// whose chat is on, where the chat runs at all.
pub(crate) async fn moderates(context: &Context) -> laravel::Result<bool> {
    let Some(viewer) = context.viewer.as_ref().filter(|_| configured()) else {
        return Ok(false);
    };
    let user_id = viewer.id;
    let sphere_id = context.sphere.id;
    Ok(db::query!(
        "SELECT EXISTS (
           SELECT 1 FROM sphere_managers sm
             JOIN sphere s ON s.id = sm.sphere_id
             JOIN \"user\" u ON u.id = sm.user_id
            WHERE sm.user_id = {user_id} AND sm.sphere_id = {sphere_id} AND sm.role = 'manager'
              AND s.parley_enabled AND u.is_active AND u.user_type = 'active')"
    )
    .scalar::<bool>()
    .await?
    .unwrap_or(false))
}

#[derive(db::FromRow)]
struct RoomRow {
    event_id: i64,
    event_name: String,
    event_slug: String,
    kind: String,
    pk: i64,
    title: String,
    can_write: bool,
}

/// Django's `ParleyRepository.list_moderated`: the sphere's event chats that are on, then
/// its programme points by title, each under its event, leaving out the moderator's own.
pub(crate) async fn moderated_rooms(context: &Context, user_id: i64) -> laravel::Result<Vec<ModeratedEvent>> {
    let sphere_id = context.sphere.id;
    let ago = |hours: i64| {
        stored(
            context
                .now
                .saturating_sub(SignedDuration::from_hours(hours))
                .unwrap_or(Timestamp::MIN),
        )
    };
    let retained_after = ago(RETENTION_HOURS);
    let writable_after = ago(READ_ONLY_HOURS);
    // Check membership only for the retained event or session. Waiting participants and
    // facilitators of proposals count differently for the two kinds of room.
    let rows: Vec<RoomRow> = db::query!(
        "WITH retained AS (
           SELECT e.* FROM event e JOIN sphere s ON s.id = e.sphere_id
            WHERE e.sphere_id = {sphere_id} AND s.parley_enabled AND e.end_time > {retained_after}
              AND e.deleted_at IS NULL
              AND e.id NOT IN (SELECT event_id FROM event_ban WHERE user_id = {user_id})
         )
         SELECT e.id AS event_id, e.name AS event_name, e.slug AS event_slug, e.start_time AS event_start,
                'event' AS kind, e.id AS pk, e.name AS title, e.end_time > {writable_after} AS can_write,
                0 AS place, '' AS sort_title
           FROM retained e JOIN sphere s ON s.id = e.sphere_id
          WHERE COALESCE(e.parley_enabled, s.parley_events_enabled)
            AND NOT EXISTS (
                  SELECT 1 FROM session ses
                    LEFT JOIN session_participant p ON p.session_id = ses.id AND p.user_id = {user_id}
                    LEFT JOIN session_facilitators sf ON sf.session_id = ses.id
                    LEFT JOIN facilitator f ON f.id = sf.facilitator_id AND f.user_id = {user_id}
                   WHERE ses.event_id = e.id
                     AND (p.id IS NOT NULL OR (f.id IS NOT NULL AND ses.status = 'accepted')))
         UNION ALL
         SELECT e.id, e.name, e.slug, e.start_time, 'session', ses.id, ses.title,
                ses.status = 'accepted' AND e.end_time > {writable_after}, 1, ses.title
           FROM session ses JOIN retained e ON e.id = ses.event_id
          WHERE ses.deleted_at IS NULL
            AND NOT EXISTS (
                  SELECT 1 FROM session s2
                    LEFT JOIN session_participant p
                           ON p.session_id = s2.id AND p.user_id = {user_id} AND p.status = 'confirmed'
                    LEFT JOIN session_facilitators sf ON sf.session_id = s2.id
                    LEFT JOIN facilitator f ON f.id = sf.facilitator_id AND f.user_id = {user_id}
                   WHERE s2.id = ses.id AND (p.id IS NOT NULL OR f.id IS NOT NULL))
         ORDER BY event_start, event_id, place, sort_title, pk"
    )
    .select_as()
    .await?;
    let mut events: Vec<ModeratedEvent> = Vec::new();
    let mut current: Option<i64> = None;
    for row in rows {
        let kind = if row.kind == "event" {
            RoomKind::Event
        } else {
            RoomKind::Session
        };
        let room = ModeratedRoom {
            kind,
            pk: row.pk,
            id: format!("{}:{sphere_id}:{}", kind.as_str(), row.pk),
            title: row.title,
            can_write: row.can_write,
        };
        match events.last_mut() {
            Some(event) if current == Some(row.event_id) => event.rooms.push(room),
            _ => {
                current = Some(row.event_id);
                events.push(ModeratedEvent {
                    title: row.event_name,
                    slug: row.event_slug,
                    rooms: vec![room],
                });
            }
        }
    }
    Ok(events)
}

/// The room a moderation page opens, with where its public page is.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct OpenedRoom {
    room: ModeratedRoom,
    event_title: String,
    public_url: String,
}

/// Django's `ChatModerationPageView`: the sphere's chats its organizer moderates without
/// being in them, and the one the URL names. A room outside that list is a 404.
async fn moderation_page(request: Request, room: Option<(String, i64)>) -> laravel::Result<Response> {
    let panel = match crate::http::panel::SpherePanel::load(&request, false).await? {
        Ok(panel) => panel,
        Err(refusal) => return Ok(Response::from(refusal)),
    };
    if !moderates(&panel.context).await? {
        return Err(laravel::abort(404));
    }
    let user_id = panel.context.viewer.as_ref().map_or_default(|viewer| viewer.id);
    let events = moderated_rooms(&panel.context, user_id).await?;
    let opened = match room {
        None => None,
        Some((kind, pk)) => {
            let found = events.iter().find_map(|event| {
                let index = event
                    .rooms
                    .iter()
                    .position(|each| each.kind.as_str() == kind && each.pk == pk)?;
                let listed = event.rooms.get(index)?;
                let event_url = format!("/event/{}/", event.slug);
                Some(OpenedRoom {
                    public_url: if listed.kind == RoomKind::Event {
                        event_url
                    } else {
                        format!("{event_url}?session={pk}")
                    },
                    room: ModeratedRoom {
                        kind: listed.kind,
                        pk: listed.pk,
                        id: listed.id.clone(),
                        title: listed.title.clone(),
                        can_write: listed.can_write,
                    },
                    event_title: event.title.clone(),
                })
            });
            Some(found.ok_or_else(|| laravel::abort(404))?)
        }
    };
    let moderation = panel.context.locale.t("Chat moderation");
    let title = opened.as_ref().map_or_else(
        || moderation.clone(),
        |opened| format!("{} · {moderation}", opened.room.title),
    );
    if let Some(opened) = opened.as_ref() {
        crate::note!(user_id, room = opened.room.id, "chat moderation room opened");
    }
    set_title(&panel.context, &title, true);
    let shell = shell(&panel.context).await?;
    let chrome = panel.chrome().await?;
    Ok(inertia::render("Sphere/Chats", props! { shell, chrome, events, opened }).into_response())
}

pub(crate) async fn chats(request: Request) -> laravel::Result<Response> {
    moderation_page(request, None).await
}

pub(crate) async fn chat(Params((kind, pk)): Params<(String, i64)>, request: Request) -> laravel::Result<Response> {
    moderation_page(request, Some((kind, pk))).await
}
