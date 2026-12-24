//! Direct and group conversations: opening them and changing who is in them.

use std::collections::{BTreeMap, BTreeSet};

use laravel::db;
use laravel::prelude::*;
use serde_json::{Map, Value};

use crate::http::context::Context;
use crate::http::handlers::parley_api::conversations::conversation_answer;
use crate::http::handlers::parley_api::directory::{is_eligible, reachable};
use crate::http::handlers::parley_api::membership::{kept, membership, named, present, set_member, valid_name};
use crate::http::handlers::parley_api::{body_object, conversation_error, refused, signed_in, text_field};
use crate::stamp::Stamp;
use crate::write;

/// Django's `PARLEY_GROUP_MAX_MEMBERS`, the creator counted.
pub(super) const GROUP_MAX_MEMBERS: usize = 50;

/// A `PositiveInt` as pydantic's lax mode reads one from JSON: a whole number, or text of one.
pub(super) fn positive_id(field: &Value) -> Option<i64> {
    let id = field
        .as_i64()
        .or_else(|| field.as_str().and_then(|text| text.trim().parse().ok()))?;
    (id > 0).then_some(id)
}

/// Django's `_People.member_ids` and `_Members.member_ids`: a list of positive ids, or nothing
/// when the field may be left out.
pub(super) fn member_ids(body: &Map<String, Value>, required: bool) -> Option<Vec<i64>> {
    match body.get("memberIds") {
        None | Some(Value::Null) if !required => Some(Vec::new()),
        Some(Value::Array(items)) => items.iter().map(positive_id).collect(),
        _ => None,
    }
}

/// Django's `_addable`: the people asked for, once each in the order given, leaving out oneself
/// and anyone one cannot reach without saying why.
pub(super) async fn addable(user_id: i64, wanted: &[i64]) -> laravel::Result<Vec<i64>> {
    let mut added = Vec::new();
    for &member_id in wanted {
        if member_id != user_id && !added.contains(&member_id) && reachable(user_id, member_id).await? {
            added.push(member_id);
        }
    }
    Ok(added)
}

pub(super) fn pair_key(first_id: i64, second_id: i64) -> String {
    format!("{}:{}", first_id.min(second_id), first_id.max(second_id))
}

/// Django's `ParleyConversationService.start_direct` up to its read: the pair's one direct
/// conversation, made or reopened. The starter is back in, the other asked (again).
pub(super) async fn open_direct(
    user_id: i64,
    recipient_id: i64,
    now: &Stamp,
) -> laravel::Result<Result<i64, &'static str>> {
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
pub(super) async fn conversation_with_status(
    conversation_id: i64,
    user_id: i64,
    status: StatusCode,
) -> laravel::Result<Response> {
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
pub(super) async fn find_group(people: &BTreeSet<i64>) -> laravel::Result<Option<i64>> {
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

/// Django's `ParleyConversationService.create_group`: talk with these people, in the
/// conversation already with them or a new one.
pub(super) async fn open_group(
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
pub(super) struct GroupPlace {
    pub(super) kind: String,
    pub(super) state: String,
    pub(super) is_admin: bool,
}

/// Django's `_require_admin`: a group one is in and runs.
pub(super) async fn require_admin(conversation_id: i64, user_id: i64) -> laravel::Result<Result<(), &'static str>> {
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
