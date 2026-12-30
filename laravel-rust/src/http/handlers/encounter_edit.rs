//! Django's `EncounterEditPageView` and `EncounterService.update_owned`: the creator edits their
//! encounter of this sphere. A change a calendar shows mails every guest an update, an address
//! taken off the invitee list is told it is no longer invited, and a new one is invited. An
//! owner the sphere's policy no longer lets create may still edit, but neither list the
//! encounter nor invite anyone.

use std::collections::BTreeSet;

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::encounter_mail::{self, Guest, OverBudget, Reason};
use crate::http::context::Context;
use crate::http::handlers::crowd::signed_in;
use crate::http::handlers::encounters::{
    Cleaned, EncounterFormValues, EncounterInput, EncounterRow, calendar_encounter, can_create, check_invite_limit,
    clean, enabled, encounter, limit_error,
};
use crate::http::shell::{set_title, shell};
use crate::write;

/// Where the edit form posts, and the encounter's delete action beside it.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct EncounterEditing {
    action: String,
    delete_action: String,
}

#[derive(db::FromRow)]
struct Invitee {
    email: String,
    status: String,
}

/// The creator's own encounter of this sphere, or `None`.
async fn owned(context: &Context, encounter_id: i64, user_id: i64) -> laravel::Result<Option<EncounterRow>> {
    let sphere_id = context.sphere.id;
    let code: Option<String> = db::query!(
        "SELECT share_code FROM encounter WHERE id = {encounter_id} AND sphere_id = {sphere_id} AND creator_id = {user_id}"
    )
    .scalar()
    .await?;
    match code {
        Some(code) => encounter(context, &code).await,
        None => Ok(None),
    }
}

/// Django's `list_by_encounter`: every address still on the list, declined ones included.
async fn invitees(encounter_id: i64) -> laravel::Result<Vec<Invitee>> {
    db::query!(
        "SELECT email, status FROM encounter_invitee
          WHERE encounter_id = {encounter_id} AND status <> 'removed' ORDER BY creation_time, id"
    )
    .select_as()
    .await
}

pub(crate) async fn edit(Params(encounter_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if !enabled(&context) {
        return Err(laravel::abort(404));
    }
    let user_id = match signed_in(&context) {
        Ok(viewer) => viewer.id,
        Err(response) => return Ok(response),
    };
    let Some(row) = owned(&context, encounter_id, user_id).await? else {
        return Err(laravel::abort(404));
    };
    // NOTE: a guest who declined stays declined whatever the list says, so the list offers only
    // those still asked.
    let asked: Vec<String> = invitees(encounter_id)
        .await?
        .into_iter()
        .filter(|invitee| invitee.status != "declined")
        .map(|invitee| invitee.email)
        .collect();
    let values = EncounterFormValues {
        title: row.title.clone(),
        description: row.description.clone(),
        game: row.game.clone(),
        start_time: context.local_input(&row.start_time),
        end_time: row.end_time.as_ref().map_or_default(|end| context.local_input(end)),
        place: row.place.clone(),
        max_participants: row.max_participants.to_string(),
        is_public: row.is_public,
        invitees: asked.join("\n"),
        header_image_url: if row.header_image.is_empty() {
            String::new()
        } else {
            crate::uploads::url(&row.header_image)
        },
        header_image_name: row.header_image_original_name.clone(),
    };
    let editing = EncounterEditing {
        action: format!("/encounters/{encounter_id}/edit/"),
        delete_action: format!("/encounters/{encounter_id}/do/delete"),
    };
    let can_publish = can_create(&context);
    set_title(&context, &context.locale.t("Edit Encounter"), true);
    let shell = shell(&context).await?;
    Ok(inertia::render(
        "EncounterCreate",
        props! { shell, values, editing, canPublish => can_publish },
    )
    .into_response())
}

/// Django's `_calendar_view`: only what a guest's calendar shows; a capacity or visibility
/// change is no reason to mail everyone.
fn calendar_view(row: &EncounterRow) -> (&str, &str, &str, Option<&str>, &str) {
    (
        &row.title,
        &row.description,
        &row.start_time,
        row.end_time.as_deref(),
        &row.place,
    )
}

/// Mails `guests` about `row`; a reason the creator's day pays for can be refused.
async fn mail(
    context: &Context,
    row: &EncounterRow,
    reason: Reason,
    guests: &[Guest],
) -> laravel::Result<Result<(), OverBudget>> {
    let calendar = calendar_encounter(row, context.sphere.id);
    let sender = encounter_mail::sender(&calendar, context.sphere_origin()).await?;
    encounter_mail::send((&calendar, reason, guests), &sender, context.now).await
}

pub(crate) async fn update(Params(encounter_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if !enabled(&context) {
        return Err(laravel::abort(404));
    }
    let (user_id, creator_email) = match signed_in(&context) {
        Ok(viewer) => (viewer.id, viewer.email.to_lowercase()),
        Err(response) => return Ok(response),
    };
    let Some(before) = owned(&context, encounter_id, user_id).await? else {
        return Err(laravel::abort(404));
    };
    let input: EncounterInput = request.validate().await?;
    let cleaned = clean(&context, &input.text()).map_err(laravel::Error::from)?;
    let cover = input.cover(&context).await?;
    // NOTE: inviting mails strangers from our domain, so it follows the policy that governs
    // creating, like publishing does.
    let may_create = can_create(&context);
    let current: BTreeSet<String> = invitees(encounter_id)
        .await?
        .into_iter()
        .map(|invitee| invitee.email)
        .collect();
    let wanted: BTreeSet<String> = if may_create {
        cleaned
            .invitees
            .iter()
            .filter(|email| **email != creator_email)
            .cloned()
            .collect()
    } else {
        current.clone()
    };
    let added: Vec<&String> = wanted.difference(&current).collect();
    let removed: Vec<&String> = current.difference(&wanted).collect();
    check_invite_limit(&context, user_id, &added).await?;
    let code = before.share_code.clone();
    write::transaction(async |_| {
        let dropped: Vec<Guest> = encounter_mail::guests(&calendar_encounter(&before, context.sphere.id))
            .await?
            .into_iter()
            .filter(|guest| guest.invited_only && removed.contains(&&guest.email))
            .collect();
        save(encounter_id, &cleaned, may_create).await?;
        if let Some((path, name)) = &cover {
            db::query!(
                "UPDATE encounter SET header_image = {path}, header_image_original_name = {name}
                  WHERE id = {encounter_id}"
            )
            .update()
            .await?;
        }
        replace_invitees(&context, encounter_id, user_id, (&added, &removed)).await?;
        let Some(after) = encounter(&context, &code).await? else {
            return Err(laravel::abort(404));
        };
        let refused = mail(&context, &after, Reason::Uninvited, &dropped).await?.is_err();
        let guests = encounter_mail::guests(&calendar_encounter(&after, context.sphere.id)).await?;
        let (new, kept): (Vec<Guest>, Vec<Guest>) = guests.into_iter().partition(|guest| added.contains(&&guest.email));
        let changed = calendar_view(&after) != calendar_view(&before);
        let refused = refused
            || (changed && mail(&context, &after, Reason::Changed, &kept).await?.is_err())
            || mail(&context, &after, Reason::Invited, &new).await?.is_err();
        if refused {
            return Err(limit_error(&context));
        }
        Ok(())
    })
    .await?;
    crate::uploads::delete_replaced(&before.header_image, cover.as_ref()).await;
    crate::note!(
        encounter_id,
        user_id,
        invited = added.len(),
        uninvited = removed.len(),
        "encounter updated"
    );
    inertia::flash("success", context.locale.t("Encounter updated."))?;
    Ok(Redirect::to(format!("/e/{code}/")).into_response())
}

/// Writes the form's fields; the listing only for an owner the policy still lets create.
async fn save(encounter_id: i64, cleaned: &Cleaned, may_create: bool) -> laravel::Result<()> {
    let Cleaned {
        title,
        description,
        game,
        start,
        end,
        place,
        max_participants,
        is_public,
        ..
    } = cleaned;
    db::query!(
        "UPDATE encounter SET title = {title}, description = {description}, game = {game}, start_time = {start},
                end_time = {end}, place = {place}, max_participants = {max_participants},
                is_public = CASE WHEN {may_create} THEN {is_public} ELSE is_public END
          WHERE id = {encounter_id}"
    )
    .update()
    .await?;
    Ok(())
}

/// Django's `replace_invitees` writes: a removed address is kept as removed (the day's cap
/// still counts it) unless it declined, and a re-added one is asked again from today.
async fn replace_invitees(
    context: &Context,
    encounter_id: i64,
    creator_id: i64,
    (added, removed): (&[&String], &[&String]),
) -> laravel::Result<()> {
    let now = context.now_stored();
    for email in removed.iter().map(|email| email.as_str()) {
        db::query!(
            "UPDATE encounter_invitee SET status = 'removed'
              WHERE encounter_id = {encounter_id} AND email = {email} AND status <> 'declined'"
        )
        .update()
        .await?;
    }
    for email in added.iter().map(|email| email.as_str()) {
        db::query!(
            "UPDATE encounter_invitee SET status = 'invited', creation_time = {now}
              WHERE encounter_id = {encounter_id} AND email = {email} AND status = 'removed'"
        )
        .update()
        .await?;
        db::query!(
            "INSERT INTO encounter_invitee (email, status, creation_time, creator_id, encounter_id)
             VALUES ({email}, 'invited', {now}, {creator_id}, {encounter_id})
             ON CONFLICT (encounter_id, email) DO NOTHING"
        )
        .insert()
        .await?;
    }
    Ok(())
}
