//! The viewer's conversations, as the chat lists them.

use std::collections::HashSet;

use laravel::db;
use laravel::http::Json;
use laravel::prelude::*;
use laravel::time::Timestamp;
use serde::Serialize;
use serde_json::json;

use crate::avatar::Avatar;
use crate::http::context::{Context, parse_stored};
use crate::http::handlers::parley_api::directory::{Person, full_name, is_eligible};
use crate::http::handlers::parley_api::{refused, signed_in};
use crate::stamp::Stamp;

/// An unnamed group goes by this many of its people, then a count of the rest.
pub(super) const NAMES_SHOWN: usize = 3;

#[derive(db::FromRow)]
pub(super) struct MemberRow {
    pub(super) conversation_id: i64,
    pub(super) kind: String,
    given_name: String,
    pub(super) created_at: Stamp,
    pub(super) member_id: i64,
    pub(super) user_id: i64,
    pub(super) state: String,
    pub(super) is_admin: bool,
    pub(super) name: String,
    pub(super) email: String,
    pub(super) avatar_url: String,
    uploaded_avatar: String,
    avatar_source: String,
}

/// Django's `ParleyConversationDTO`.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Conversation {
    pub(super) id: String,
    pub(super) kind: String,
    pub(super) title: String,
    pub(super) name: String,
    pub(super) state: String,
    pub(super) can_write: bool,
    pub(super) is_admin: bool,
    pub(super) members: Vec<Person>,
    pub(super) created_at: i64,
}

pub(super) const fn one_to_one(kind: &str) -> bool {
    matches!(kind.as_bytes(), b"direct")
}

/// Django's `CONVERSATION_POLICIES[kind].needs_direct`.
pub(super) fn needs_direct(kind: &str) -> bool {
    matches!(kind, "direct" | "group")
}

/// Django's `CONVERSATION_POLICIES[kind].pair_needs_direct`.
pub(super) fn pair_needs_direct(kind: &str) -> bool {
    matches!(kind, "party" | "encounter")
}

/// Django's `_writable` for the caller's own membership, given everyone else's, departed included.
pub(super) fn writable(kind: &str, own: &MemberRow, others: &[&MemberRow], blocked: &HashSet<i64>) -> bool {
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

pub(super) fn person(row: &MemberRow) -> Person {
    Person {
        id: row.user_id.to_string(),
        name: full_name(&row.name, &row.email),
        avatar_url: Avatar {
            source: &row.avatar_source,
            uploaded: &row.uploaded_avatar,
            provider: &row.avatar_url,
            email: &row.email,
        }
        .url_without_gravatar(),
    }
}

/// Django's `ParleyConversationRepository.list_for` then `visible_conversations`: the
/// conversations one is in or asked into, newest first, those needing direct messages only
/// where they are open.
pub(super) async fn conversations_of(user_id: i64, direct: bool) -> laravel::Result<Vec<Conversation>> {
    let rows: Vec<MemberRow> = db::query!(
        "SELECT c.id AS conversation_id, c.kind,
                COALESCE(CASE WHEN c.party_id IS NOT NULL THEN (SELECT name FROM party WHERE id = c.party_id)
                              WHEN c.encounter_id IS NOT NULL THEN (SELECT title FROM encounter WHERE id = c.encounter_id)
                              ELSE c.title END, '') AS given_name,
                c.created_at, m.id AS member_id, m.user_id, m.state, m.is_admin, u.name, u.email,
                u.avatar_source, u.uploaded_avatar, u.avatar_url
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

/// The conversation as the caller now sees it, or Django's `not_found`.
pub(super) async fn conversation_answer(conversation_id: i64, user_id: i64) -> laravel::Result<Response> {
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
