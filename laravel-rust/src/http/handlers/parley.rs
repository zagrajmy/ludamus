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

/// Django's `PARLEY_MENTION_UNSUBSCRIBE_SALT`.
const MENTION_UNSUBSCRIBE_SALT: &str = "ludamus.parley-mention-unsubscribe";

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
    set_title(context, &context.locale.t("Chat mention emails"), false);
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
        "INSERT INTO parley_mention_mail (user_id, enabled, last_sent_at) VALUES ({user_id}, 0, NULL)
         ON CONFLICT (user_id) DO UPDATE SET enabled = excluded.enabled"
    )
    .update()
    .await?;
    tracing::info!(user_id, "mention mail turned off by link");
    mention_page(&context, &token, MentionUnsubscribe::Done).await
}
