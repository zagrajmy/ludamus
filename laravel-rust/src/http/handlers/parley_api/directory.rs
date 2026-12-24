//! Who can be written to: the people search, blocks, and who may reach whom.

use laravel::db;
use laravel::http::Json;
use laravel::prelude::*;
use serde::Serialize;
use serde_json::json;

use crate::avatar::Avatar;
use crate::http::context::Context;
use crate::http::handlers::parley_api::{body_object, refused, signed_in};
use crate::write;

/// Django's `PARLEY_PEOPLE_SEARCH_MIN_LENGTH` and `PARLEY_PEOPLE_SEARCH_LIMIT`.
pub(super) const SEARCH_MIN_LENGTH: usize = 2;

pub(super) const SEARCH_LIMIT: i64 = 10;

/// Django's `icontains` escape character on SQLite.
pub(super) const ESCAPE: &str = "\\";

/// `User.get_full_name`'s last resort.
pub(super) const DEFAULT_NAME: &str = "Andrzej";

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
pub(super) struct Person {
    pub(super) id: String,
    pub(super) name: String,
    #[serde(rename = "avatarUrl")]
    pub(super) avatar_url: String,
}

#[derive(db::FromRow)]
pub(super) struct PersonRow {
    pub(super) id: i64,
    pub(super) name: String,
    pub(super) email: String,
    pub(super) avatar_url: String,
    uploaded_avatar: String,
    avatar_source: String,
}

impl PersonRow {
    fn person(&self) -> Person {
        Person {
            id: self.id.to_string(),
            name: full_name(&self.name, &self.email),
            avatar_url: Avatar {
                source: &self.avatar_source,
                uploaded: &self.uploaded_avatar,
                provider: &self.avatar_url,
                email: &self.email,
            }
            .url_without_gravatar(),
        }
    }
}

/// Django's `ParleyConversationRepository.is_eligible`: direct messages are open from 16.
pub(super) async fn is_eligible(user_id: i64) -> laravel::Result<bool> {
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
                    u.avatar_source, u.uploaded_avatar, u.avatar_url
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

/// Django's `ParleyConversationRepository.list_blocked`.
pub(super) async fn blocked_by(user_id: i64) -> laravel::Result<Vec<Person>> {
    let rows: Vec<PersonRow> = db::query!(
        "SELECT u.id, u.name, u.email,
                u.avatar_source, u.uploaded_avatar, u.avatar_url
           FROM parley_block b JOIN \"user\" u ON u.id = b.blocked_id
          WHERE b.blocker_id = {user_id}
          ORDER BY u.name, b.blocked_id"
    )
    .select_as()
    .await?;
    Ok(rows.iter().map(PersonRow::person).collect())
}

/// Django's `_Someone`: the JSON body's `userId`, a positive whole number.
pub(super) fn someone(request: &Request) -> Option<i64> {
    let body = body_object(request)?;
    let field = body.get("userId")?;
    let user_id = field
        .as_i64()
        .or_else(|| field.as_str().and_then(|text| text.trim().parse().ok()))?;
    (user_id > 0).then_some(user_id)
}

/// Django's `conversations_with`: every conversation the two share, so each hears its member
/// list again.
pub(super) async fn shared_conversations(first_id: i64, second_id: i64) -> laravel::Result<Vec<i64>> {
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

/// Django's `blocked_between`: a block either way.
pub(super) async fn blocked_between(first_id: i64, second_id: i64) -> laravel::Result<bool> {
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
pub(super) async fn reachable(user_id: i64, other_id: i64) -> laravel::Result<bool> {
    Ok(is_eligible(other_id).await? && !blocked_between(user_id, other_id).await?)
}
