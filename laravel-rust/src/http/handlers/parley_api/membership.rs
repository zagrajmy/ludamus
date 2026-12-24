//! The viewer's place in one conversation: accept, decline, leave and rename.

use laravel::db;
use laravel::prelude::*;

use crate::http::context::Context;
use crate::http::handlers::parley_api::conversations::conversation_answer;
use crate::http::handlers::parley_api::{body_object, conversation_error, refused, signed_in, text_field};
use crate::stamp::Stamp;
use crate::write;

/// Django's `PARLEY_GROUP_TITLE_MAX_LENGTH`.
pub(super) const TITLE_MAX_LENGTH: usize = 80;

#[derive(db::FromRow)]
pub(super) struct Membership {
    pub(super) kind: String,
    pub(super) state: String,
}

/// Django's `read_member`: one's place in a conversation, where one has any.
pub(super) async fn membership(conversation_id: i64, user_id: i64) -> laravel::Result<Option<Membership>> {
    db::query!(
        "SELECT c.kind, m.state FROM parley_conversation_member m
           JOIN parley_conversation c ON c.id = m.conversation_id
          WHERE m.conversation_id = {conversation_id} AND m.user_id = {user_id}"
    )
    .select_one_as()
    .await
}

/// Django's `CONVERSATION_POLICIES[kind].self_managed`.
pub(super) fn self_managed(kind: &str) -> bool {
    matches!(kind, "direct" | "group")
}

pub(super) async fn set_state(conversation_id: i64, user_id: i64, state: &str, now: &Stamp) -> laravel::Result<()> {
    db::query!(
        "UPDATE parley_conversation_member SET state = {state}, is_admin = FALSE, updated_at = {now}
          WHERE conversation_id = {conversation_id} AND user_id = {user_id}"
    )
    .update()
    .await?;
    Ok(())
}

/// Django's `_answer`: a request one was sent, answered; anything else is `not_found`.
pub(super) async fn answer(
    request: &Request,
    conversation_id: i64,
    state: &str,
) -> laravel::Result<Result<i64, Response>> {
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

/// Django's `_valid_name`.
pub(super) fn valid_name(name: &str) -> Result<String, &'static str> {
    let name = name.trim();
    if name.chars().count() > TITLE_MAX_LENGTH {
        return Err("invalid_title");
    }
    Ok(name.to_owned())
}

pub(super) fn present(member: Option<&Membership>) -> bool {
    member.is_some_and(|member| matches!(member.state.as_str(), "active" | "request"))
}

/// Django's `set_member`: `update_or_create` on the conversation and person.
pub(super) async fn set_member(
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
pub(super) async fn kept(conversation_id: i64, user_id: i64, otherwise: &'static str) -> laravel::Result<String> {
    Ok(match membership(conversation_id, user_id).await? {
        Some(member) if present(Some(&member)) => member.state,
        _ => otherwise.to_owned(),
    })
}

/// Django's `_named`: an existing conversation keeps its name unless a new one was given.
pub(super) async fn named(conversation_id: i64, name: &str) -> laravel::Result<()> {
    if !name.is_empty() {
        db::query!("UPDATE parley_conversation SET title = {name} WHERE id = {conversation_id}")
            .update()
            .await?;
    }
    Ok(())
}
