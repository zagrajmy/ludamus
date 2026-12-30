//! Encounters (Django's `encounter` views): the create form, the shared detail page under
//! `/e/<share code>/`, its calendar file, and the signed-in guest's join and leave. Every
//! encounter is read by share code within the sphere the host serves, and a sphere whose
//! policy turns encounters off answers 404 on every route.

mod calendar;
mod detail;
mod form;
mod invites;

use laravel::http::Redirect;
use laravel::prelude::*;
use laravel::rate_limit::Limit;
use laravel::{db, inertia};

use crate::http::context::Context;
use crate::http::handlers::crowd::signed_in;
use crate::stamp::Stamp;
use crate::{encounter_mail, write};

pub(crate) use calendar::{CalendarEntry, calendar_encounter, ics, ics_document};
pub(crate) use detail::show;
pub(crate) use form::{Cleaned, EncounterFormValues, EncounterInput, clean, create, store};
pub(crate) use invites::{check_invite_limit, limit_error};

/// Django's `ENCOUNTER_RSVP_THROTTLE_SECONDS`.
const RSVP_THROTTLE_SECONDS: i64 = 60;

/// Django's `_EncounterGate`: whether the sphere runs encounters at all.
pub(super) fn enabled(context: &Context) -> bool {
    context.sphere.encounters_policy != "none"
}

/// Django's `EncounterService.can_create`.
pub(super) fn can_create(context: &Context) -> bool {
    let Some(viewer) = context.viewer.as_ref() else {
        return false;
    };
    match context.sphere.encounters_policy.as_str() {
        "everyone" => true,
        "managers" => viewer.is_superuser || viewer.sphere_role.as_deref() == Some("manager"),
        _ => false,
    }
}

#[derive(db::FromRow)]
pub(crate) struct EncounterRow {
    pub(super) id: i64,
    pub(super) title: String,
    pub(super) description: String,
    pub(super) game: String,
    pub(super) start_time: Stamp,
    pub(super) end_time: Option<Stamp>,
    pub(super) place: String,
    pub(super) max_participants: i64,
    pub(super) share_code: String,
    pub(super) is_public: bool,
    pub(super) header_image: String,
    pub(super) header_image_original_name: String,
    pub(super) creator_id: i64,
    pub(super) creator_name: String,
    pub(super) creator_email: String,
}

pub(super) async fn encounter(context: &Context, code: &str) -> laravel::Result<Option<EncounterRow>> {
    if !enabled(context) {
        return Ok(None);
    }
    encounter_in(context.sphere.id, code).await
}

/// The encounter `code` names in sphere `sphere_id`.
pub(super) async fn encounter_in(sphere_id: i64, code: &str) -> laravel::Result<Option<EncounterRow>> {
    db::query!(
        "SELECT e.id AS id, e.title AS title, e.description AS description, e.game AS game,
                e.start_time AS start_time, e.end_time AS end_time, e.place AS place,
                e.max_participants AS max_participants, e.share_code AS share_code, e.is_public AS is_public,
                e.header_image AS header_image, e.header_image_original_name AS header_image_original_name,
                e.creator_id AS creator_id, u.name AS creator_name, u.email AS creator_email
           FROM encounter e JOIN \"user\" u ON u.id = e.creator_id
          WHERE e.share_code = {code} AND e.sphere_id = {sphere_id}"
    )
    .select_one_as()
    .await
}

/// Signups plus accepted invitees who hold a spot without one (Django's `has_room` count).
pub(super) async fn taken(encounter_id: i64) -> laravel::Result<i64> {
    Ok(db::query!(
        "SELECT (SELECT COUNT(*) FROM encounter_rsvp WHERE encounter_id = {encounter_id})
              + (SELECT COUNT(*) FROM encounter_invitee i
                  WHERE i.encounter_id = {encounter_id} AND i.status = 'accepted'
                    AND NOT EXISTS (SELECT 1 FROM encounter_rsvp r JOIN \"user\" u ON u.id = r.user_id
                                     WHERE r.encounter_id = {encounter_id} AND lower(u.email) = lower(i.email)))"
    )
    .scalar::<i64>()
    .await?
    .unwrap_or(0))
}

/// Mails the guests a change touches, in the surrounding transaction; nothing that changes who
/// is invited is charged here, so the budget never refuses.
async fn tell(
    context: &Context,
    row: &EncounterRow,
    reason: encounter_mail::Reason,
    guests: &[encounter_mail::Guest],
) -> laravel::Result<()> {
    let calendar = calendar_encounter(row, context.sphere.id);
    let sender = encounter_mail::sender(&calendar, context.sphere_origin()).await?;
    if encounter_mail::send((&calendar, reason, guests), &sender, context.now)
        .await?
        .is_err()
    {
        tracing::error!(
            encounter_id = row.id,
            "an uncharged encounter mail was refused a budget"
        );
    }
    Ok(())
}

/// Django's `EncounterQrView`: the page's absolute link as an SVG QR code.
pub(crate) async fn qr(Params(code): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let Some(row) = encounter(&context, &code).await? else {
        return Err(laravel::abort(404));
    };
    let page_url = format!("{}/e/{}/", context.sphere_origin(), row.share_code);
    let body = crate::http::handlers::print::qr_svg_in(&page_url, "#1f2937");
    Ok((
        [
            ("content-type", "image/svg+xml"),
            ("cache-control", "public, max-age=86400"),
        ],
        body,
    )
        .into_response())
}

fn back(code: &str) -> Response {
    Redirect::to(format!("/e/{code}/")).into_response()
}

/// Deletes the encounter in the caller's transaction as Django's cascade does: its signups go,
/// its invitations stay without it (`SET_NULL`), and its chat is emptied.
pub(crate) async fn remove(encounter_id: i64) -> laravel::Result<()> {
    db::query!("DELETE FROM encounter_rsvp WHERE encounter_id = {encounter_id}")
        .delete()
        .await?;
    db::query!("UPDATE encounter_invitee SET encounter_id = NULL WHERE encounter_id = {encounter_id}")
        .update()
        .await?;
    db::query!("DELETE FROM encounter WHERE id = {encounter_id}")
        .delete()
        .await?;
    crate::parley_owned::sync(crate::parley_owned::Owner::Encounter, encounter_id).await
}

/// Django's `EncounterDeleteActionView` and `EncounterService.delete_owned`: the creator's own
/// encounter of this sphere, its signups with it, its invitations kept without it (Django's
/// `SET_NULL`), and its chat emptied in the same transaction.
pub(crate) async fn destroy(Params(encounter_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if !enabled(&context) {
        return Err(laravel::abort(404));
    }
    let user_id = match signed_in(&context) {
        Ok(viewer) => viewer.id,
        Err(response) => return Ok(response),
    };
    let sphere_id = context.sphere.id;
    let deleted = write::transaction(async |_| {
        write::lock_row("encounter", encounter_id).await?;
        let owned: Option<String> = db::query!(
            "SELECT share_code FROM encounter WHERE id = {encounter_id} AND sphere_id = {sphere_id} AND creator_id = {user_id}"
        )
        .scalar()
        .await?;
        let Some(row) = (match owned {
            Some(code) => encounter(&context, &code).await?,
            None => None,
        }) else {
            return Ok(false);
        };
        // NOTE: read before the delete; signups and invitees go with it.
        let guests = encounter_mail::guests(&calendar_encounter(&row, sphere_id)).await?;
        remove(encounter_id).await?;
        tell(&context, &row, encounter_mail::Reason::Deleted, &guests).await?;
        Ok(true)
    })
    .await?;
    if !deleted {
        return Err(laravel::abort(404));
    }
    crate::note!(encounter_id, user_id, "encounter deleted");
    inertia::flash("success", context.locale.t("Encounter deleted."))?;
    Ok(Redirect::to("/".to_owned()).into_response())
}

pub(crate) async fn rsvp(Params(code): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let Some(row) = encounter(&context, &code).await? else {
        return Err(laravel::abort(404));
    };
    let (user_id, email, viewer_name) = match signed_in(&context) {
        Ok(viewer) => (viewer.id, viewer.email.clone(), viewer.name.clone()),
        Err(response) => return Ok(response),
    };
    let locale = context.locale;
    let key = format!("encounter_rsvp_rate:{}", crate::http::context::client_ip(&request));
    if laravel::rate_limit::attempt(&key, Limit::per(1, RSVP_THROTTLE_SECONDS.seconds()))
        .await?
        .is_err()
    {
        inertia::flash("error", locale.t("Please wait a moment before signing up again."))?;
        return Ok(back(&code));
    }
    let encounter_id = row.id;
    let now = context.now_stored();
    let outcome = write::transaction(async |tx| {
        // SAFETY: two signups at once must not both count a free place and overbook, and the
        // creator may lower the limit or delete the encounter just before.
        write::lock_row("encounter", encounter_id).await?;
        let Some(max) = db::query!(tx, "SELECT max_participants FROM encounter WHERE id = {encounter_id}")
            .scalar::<i64>()
            .await?
        else {
            return Err(laravel::abort(404));
        };
        let already = db::query!(
            tx,
            "SELECT COUNT(*) FROM encounter_rsvp WHERE encounter_id = {encounter_id} AND user_id = {user_id}"
        )
        .scalar::<i64>()
        .await?
        .unwrap_or(0);
        if already > 0 {
            return Ok("already");
        }
        let accepted = db::query!(
            tx,
            "SELECT COUNT(*) FROM encounter_invitee WHERE encounter_id = {encounter_id}
               AND lower(email) = lower({email}) AND status = 'accepted'"
        )
        .scalar::<i64>()
        .await?
        .unwrap_or(0);
        if max > 0 && accepted == 0 && taken(encounter_id).await? >= max {
            return Ok("full");
        }
        db::query!(
            tx,
            "INSERT INTO encounter_rsvp (creation_time, encounter_id, user_id) VALUES ({now}, {encounter_id}, {user_id})"
        )
        .insert()
        .await?;
        db::query!(
            tx,
            "UPDATE encounter_invitee SET status = 'accepted'
              WHERE encounter_id = {encounter_id} AND lower(email) = lower({email}) AND status <> 'removed'"
        )
        .update()
        .await?;
        crate::parley_owned::sync(crate::parley_owned::Owner::Encounter, encounter_id).await?;
        let guest = encounter_mail::guest_for(&viewer_name, &email, true);
        tell(&context, &row, encounter_mail::Reason::Joined, &[guest]).await?;
        Ok("created")
    })
    .await?;
    crate::note!(encounter_id, user_id, outcome, "encounter rsvp");
    match outcome {
        "full" => inertia::flash("error", locale.t("This encounter is full."))?,
        "already" => inertia::flash("warning", locale.t("You have already signed up."))?,
        _ => inertia::flash("success", locale.t("You have signed up!"))?,
    }
    Ok(back(&code))
}

/// Django's `EncounterService.cancel_rsvp`.
pub(crate) async fn cancel_rsvp(Params(code): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let Some(row) = encounter(&context, &code).await? else {
        return Err(laravel::abort(404));
    };
    let (user_id, email, viewer_name) = match signed_in(&context) {
        Ok(viewer) => (viewer.id, viewer.email.clone(), viewer.name.clone()),
        Err(response) => return Ok(response),
    };
    let encounter_id = row.id;
    write::transaction(async |tx| {
        write::lock_row("encounter", encounter_id).await?;
        let removed = db::query!(
            tx,
            "DELETE FROM encounter_rsvp WHERE encounter_id = {encounter_id} AND user_id = {user_id}"
        )
        .delete()
        .await?;
        if removed > 0 {
            db::query!(
                tx,
                "UPDATE encounter_invitee SET status = 'declined'
                  WHERE encounter_id = {encounter_id} AND lower(email) = lower({email}) AND status <> 'removed'"
            )
            .update()
            .await?;
            crate::parley_owned::sync(crate::parley_owned::Owner::Encounter, encounter_id).await?;
            let guest = encounter_mail::guest_for(&viewer_name, &email, true);
            tell(&context, &row, encounter_mail::Reason::Left, &[guest]).await?;
        }
        Ok(())
    })
    .await?;
    crate::note!(encounter_id, user_id, "encounter rsvp cancelled");
    inertia::flash(
        "success",
        context.locale.t("You have been removed from this encounter."),
    )?;
    Ok(back(&code))
}
