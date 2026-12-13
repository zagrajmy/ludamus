//! Django's chat (parley): whether the shell draws its launcher.

use laravel::db;
use laravel::time::{SignedDuration, Timestamp};

use crate::http::context::{Context, stored};

/// Django's `PARLEY_SESSION_RETENTION`: how long after an event its rooms stay listed.
const RETENTION_HOURS: i64 = 30 * 24;

/// Django's `chat_configured`: the chat runs only where a Worker can be reached.
fn configured() -> bool {
    std::env::var("PARLEY_AGENT_HOST").is_ok_and(|host| !host.is_empty())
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
           SELECT 1 FROM user u WHERE u.id = {user_id} AND u.is_active AND u.user_type = 'active'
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
                     WHERE s.parley_enabled AND e.end_time > {retained_after}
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
