//! A report of a chat message.

use laravel::db;
use laravel::http::Json;
use laravel::prelude::*;
use laravel::time::Timestamp;
use serde_json::json;

use crate::http::context::{Context, stored};
use crate::http::handlers::parley_api::membership::{membership, present};
use crate::http::handlers::parley_api::rooms::{moderated_spheres, rooms_of};
use crate::http::handlers::parley_api::{refused, signed_in};
use crate::stamp::Stamp;
use crate::write;

/// Django's `ParleyReportData.reason` limit.
pub(super) const REASON_MAX_LENGTH: usize = 255;

/// Django's `_conversation_seen_by` and `_room_seen_by`: the sphere or the conversation a room
/// the reporter can see belongs to. A report names its room, so every room of every sphere the
/// reporter moderates counts, whichever site the chat is open on.
pub(super) async fn seen_by(
    user_id: i64,
    room_id: &str,
    now: Timestamp,
) -> laravel::Result<Option<(Option<i64>, Option<i64>)>> {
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
pub(super) struct Report<'a> {
    reporter_id: i64,
    pub(super) sphere_id: Option<i64>,
    pub(super) conversation_id: Option<i64>,
    room_id: &'a str,
    message_id: i64,
    reason: &'a str,
}

pub(super) fn moment(milliseconds: i64) -> Option<Stamp> {
    Timestamp::from_millisecond(milliseconds).ok().map(stored)
}

/// Django's `ParleyRepository.save_report`: reporting the same message again keeps the first
/// report.
pub(super) async fn save_report(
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
pub(super) async fn take_report(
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
