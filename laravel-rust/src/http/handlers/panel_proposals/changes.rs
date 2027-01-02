//! What an organizer does to proposals: status, facilitators, delete and restore.

use laravel::http::Redirect;
use laravel::prelude::*;
use laravel::{db, inertia};

use crate::http::handlers::accept;
use crate::http::handlers::panel_proposals::{back_to_list, not_found};
use crate::http::panel::{Named, Panel, panel, safe_next};
use crate::percent;
use crate::stamp::Stamp;
use crate::write;

#[derive(db::FromRow)]
pub(super) struct Placed {
    pub(super) id: i64,
    space_id: Option<i64>,
    pub(super) start_time: Stamp,
    pub(super) end_time: Stamp,
}

/// Django's `SessionDeletionService.soft_delete` by `user_id`: a placed session leaves the
/// timetable first (back to pending, with the unassignment logged), then the row is marked
/// deleted. `false` when the event has no such live session.
pub(crate) async fn soft_delete(
    (event_id, user_id): (i64, i64),
    proposal_id: i64,
    now: &Stamp,
) -> laravel::Result<bool> {
    write::transaction(async |tx| {
        write::lock_row("session", proposal_id).await?;
        let alive = db::query!(
            tx,
            "SELECT id FROM session WHERE id = {proposal_id} AND event_id = {event_id} AND deleted_at IS NULL"
        )
        .scalar::<i64>()
        .await?;
        if alive.is_none() {
            return Ok(false);
        }
        let placed: Option<Placed> = db::query!(
            tx,
            "SELECT id, space_id, start_time, end_time FROM agenda_item WHERE session_id = {proposal_id}"
        )
        .select_one_as()
        .await?;
        if let Some(Placed {
            id: agenda_id,
            space_id,
            start_time: start,
            end_time: end,
        }) = placed
        {
            db::query!(tx, "DELETE FROM agenda_item WHERE id = {agenda_id}")
                .update()
                .await?;
            db::query!(
                tx,
                "UPDATE session SET status = 'pending', schedule_confirmed = FALSE, modification_time = {now} WHERE id = {proposal_id}"
            )
            .update()
            .await?;
            db::query!(
                tx,
                "INSERT INTO schedule_change_log (action, old_start_time, old_end_time, new_start_time, new_end_time,
                     creation_time, event_id, new_space_id, old_space_id, session_id, user_id, acknowledged_by_id,
                     acknowledgement_time, important, moved_from_id)
                 VALUES ('unassign', {start}, {end}, NULL, NULL, {now}, {event_id}, NULL, {space_id}, {proposal_id},
                     {user_id}, NULL, NULL, FALSE, NULL)"
            )
            .insert()
            .await?;
        }
        db::query!(tx, "UPDATE session SET deleted_at = {now} WHERE id = {proposal_id}")
            .update()
            .await?;
        Ok(true)
    })
    .await
}

/// Django's `SessionDeletionService.restore`: `false` when the event has no such deleted session.
pub(crate) async fn restore_deleted(event_id: i64, proposal_id: i64) -> laravel::Result<bool> {
    let restored = db::query!(
        "UPDATE session SET deleted_at = NULL
         WHERE id = {proposal_id} AND event_id = {event_id} AND deleted_at IS NOT NULL"
    )
    .update()
    .await?;
    Ok(restored > 0)
}

pub(crate) async fn destroy(
    Params((slug, proposal_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let back = back_to_list(&panel, &request);
    let (event_id, user_id) = (panel.event.id, panel.user_id);
    let now = panel.context.now_stored();
    if !soft_delete((event_id, user_id), proposal_id, &now).await? {
        return not_found(&panel, back);
    }
    crate::note!(event_id, session_id = proposal_id, user_id, "proposal deleted");
    inertia::flash("success", panel.t("Proposal deleted."))?;
    Ok(Redirect::to(back).into_response())
}

pub(crate) async fn restore(
    Params((slug, proposal_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let back = back_to_list(&panel, &request);
    let event_id = panel.event.id;
    if !restore_deleted(event_id, proposal_id).await? {
        return not_found(&panel, back);
    }
    crate::note!(
        event_id,
        session_id = proposal_id,
        user_id = panel.user_id,
        "proposal restored"
    );
    inertia::flash("success", panel.t("Proposal restored."))?;
    Ok(Redirect::to(back).into_response())
}

/// Django's status transitions: the stored status and the flash each one leaves.
pub(super) const TRANSITIONS: [(&str, &str, &str); 4] = [
    ("pending", "pending", "Proposal moved back to pending."),
    ("accept", "accepted", "Proposal accepted."),
    ("hold", "on_hold", "Proposal put on hold."),
    ("reject", "rejected", "Proposal rejected."),
];

#[derive(db::FromRow)]
pub(super) struct StatusRow {
    pub(super) title: String,
    pub(super) status: String,
    pub(super) contact_email: String,
    contact_language: String,
    placed: bool,
}

pub(super) enum Transition {
    Missing,
    Scheduled,
    Done,
}

/// Django's `proposal_detail_url`: the detail page, still carrying the list's `next`.
pub(super) fn detail_with_next(panel: &Panel, request: &Request, proposal_id: i64) -> String {
    let detail = panel.url(&format!("proposals/{proposal_id}/"));
    let back = safe_next(request, String::new());
    if back.is_empty() {
        detail
    } else {
        format!("{detail}?next={}", percent::path(&back))
    }
}

/// Django's `ProposalStatusService._set_status` for one proposal of this event, with the
/// acceptance mails it owes; the caller sends them once the transaction is in.
pub(super) async fn transition(panel: &Panel, proposal_id: i64, target: &'static str) -> laravel::Result<Transition> {
    let (event_id, event_name) = (panel.event.id, panel.event.name.clone());
    let now = panel.context.now_stored();
    let url = format!("{}/event/{}/", panel.context.sphere_origin(), panel.event.slug);
    write::transaction(async |tx| {
        write::lock_row("session", proposal_id).await?;
        let row: Option<StatusRow> = db::query!(
            tx,
            "SELECT s.title AS title, s.status AS status, s.contact_email AS contact_email,
                    s.contact_language AS contact_language,
                    EXISTS (SELECT 1 FROM agenda_item a WHERE a.session_id = s.id) AS placed
             FROM session s WHERE s.id = {proposal_id} AND s.event_id = {event_id} AND s.deleted_at IS NULL"
        )
        .select_one_as()
        .await?;
        let Some(row) = row else {
            return Ok(Transition::Missing);
        };
        if target != "accepted" && row.placed {
            return Ok(Transition::Scheduled);
        }
        db::query!(
            tx,
            "UPDATE session SET status = {target}, modification_time = {now} WHERE id = {proposal_id}"
        )
        .update()
        .await?;
        if target != "accepted" || row.status == "accepted" {
            return Ok(Transition::Done);
        }
        let accepted = accept::Accepted {
            session_id: proposal_id,
            title: &row.title,
            event_name: &event_name,
            contact_email: &row.contact_email,
            contact_language: &row.contact_language,
            placed: row.placed,
        };
        let link = if row.placed {
            format!("{url}?session={proposal_id}")
        } else {
            url.clone()
        };
        accept::announce(tx, &accepted, &link, &now).await?;
        Ok(Transition::Done)
    })
    .await
}

/// Django's `ProposalStatusService._set_status`: a placed session can only be accepted,
/// and the first acceptance tells the people behind it.
pub(crate) async fn status(
    Params((slug, proposal_id, action)): Params<(String, i64, String)>,
    request: Request,
) -> laravel::Result<Response> {
    let Some(&(_, target, message)) = TRANSITIONS.iter().find(|(name, ..)| *name == action) else {
        return Err(laravel::abort(404));
    };
    let panel = panel!(request, slug, true);
    let detail = detail_with_next(&panel, &request, proposal_id);
    let event_id = panel.event.id;
    let outcome = transition(&panel, proposal_id, target).await?;
    match outcome {
        Transition::Missing => not_found(&panel, back_to_list(&panel, &request)),
        Transition::Scheduled => {
            inertia::flash(
                "error",
                panel.t("This session is scheduled and can only be accepted. Remove it from the timetable to change its status."),
            )?;
            Ok(Redirect::to(detail).into_response())
        }
        Transition::Done => {
            crate::note!(
                event_id,
                session_id = proposal_id,
                status = target,
                user_id = panel.user_id,
                "proposal status set"
            );
            inertia::flash("success", panel.t(message))?;
            Ok(Redirect::to(detail).into_response())
        }
    }
}

#[laravel::input]
pub(crate) struct BulkStatusInput {
    #[serde(default)]
    action: String,
    #[serde(default)]
    proposal_ids: Vec<i64>,
}

/// Django's `ProposalBulkStatusActionView`: one transition for each picked proposal of
/// this event, then one message for each outcome.
pub(crate) async fn bulk_status(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let back = back_to_list(&panel, &request);
    let input: BulkStatusInput = request.parse()?;
    let Some(&(_, target, _)) = TRANSITIONS.iter().find(|(name, ..)| *name == input.action) else {
        inertia::flash("error", panel.t("Unknown bulk action."))?;
        return Ok(Redirect::to(back).into_response());
    };
    let mut ids = input.proposal_ids;
    ids.sort_unstable();
    ids.dedup();
    if ids.is_empty() {
        inertia::flash("warning", panel.t("No proposals selected."))?;
        return Ok(Redirect::to(back).into_response());
    }
    let (mut applied, mut scheduled, mut missing) = (0_u64, 0_u64, 0_u64);
    for &proposal_id in &ids {
        match transition(&panel, proposal_id, target).await? {
            Transition::Done => applied = applied.saturating_add(1),
            Transition::Scheduled => scheduled = scheduled.saturating_add(1),
            Transition::Missing => missing = missing.saturating_add(1),
        }
    }
    let event_id = panel.event.id;
    crate::note!(
        event_id,
        status = target,
        applied,
        scheduled,
        missing,
        user_id = panel.user_id,
        "proposal statuses set in bulk"
    );
    let locale = panel.context.locale;
    let counted = |singular: &str, plural: &str, count: u64| {
        locale
            .n(singular, plural, count)
            .replace("%(count)d", &count.to_string())
    };
    if applied > 0 {
        inertia::flash(
            "success",
            counted("%(count)d proposal updated.", "%(count)d proposals updated.", applied),
        )?;
    }
    if scheduled > 0 {
        inertia::flash(
            "warning",
            counted(
                "%(count)d scheduled proposal was skipped; remove it from the timetable to change its status.",
                "%(count)d scheduled proposals were skipped; remove them from the timetable to change their status.",
                scheduled,
            ),
        )?;
    }
    if missing > 0 {
        inertia::flash(
            "error",
            counted(
                "%(count)d proposal could not be found.",
                "%(count)d proposals could not be found.",
                missing,
            ),
        )?;
    }
    Ok(Redirect::to(back).into_response())
}

#[laravel::input]
pub(crate) struct SetFacilitatorsInput {
    facilitator_ids: Option<String>,
}

/// Django's `parse_ids`: form posts repeat no keys here, so the ids arrive comma-joined;
/// anything that is not an id is dropped.
pub(super) fn posted_ids(raw: Option<&str>) -> Vec<i64> {
    let mut ids: Vec<i64> = raw
        .unwrap_or_default()
        .split(',')
        .filter_map(|id| id.trim().parse().ok())
        .collect();
    ids.sort_unstable();
    ids.dedup();
    ids
}

/// Django's `ProposalSetFacilitatorsActionView`: the proposal's presenters replaced by the
/// named facilitators of this event; ids of other events' facilitators are dropped.
pub(crate) async fn set_facilitators(
    Params((slug, proposal_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let input: SetFacilitatorsInput = request.parse()?;
    let wanted = posted_ids(input.facilitator_ids.as_deref());
    let event_id = panel.event.id;
    let found = write::transaction(async |tx| {
        write::lock_row("session", proposal_id).await?;
        // SAFETY: a facilitator being deleted is refused or gone before the names are read.
        write::lock_rows("facilitator", &wanted).await?;
        let exists = db::query!(
            tx,
            "SELECT id FROM session WHERE id = {proposal_id} AND event_id = {event_id} AND deleted_at IS NULL"
        )
        .scalar::<i64>()
        .await?;
        if exists.is_none() {
            return Ok(false);
        }
        let owned: Vec<Named> = db::query!(
            tx,
            "SELECT id, display_name AS name FROM facilitator WHERE event_id = {event_id} AND deleted_at IS NULL"
        )
        .select_as()
        .await?;
        db::query!(tx, "DELETE FROM session_facilitators WHERE session_id = {proposal_id}")
            .delete()
            .await?;
        for facilitator_id in wanted.iter().filter(|id| owned.iter().any(|row| row.id == **id)) {
            db::query!(
                tx,
                "INSERT INTO session_facilitators (session_id, facilitator_id) VALUES ({proposal_id}, {facilitator_id})"
            )
            .insert()
            .await?;
        }
        Ok(true)
    })
    .await?;
    if !found {
        return not_found(&panel, panel.url("proposals/"));
    }
    crate::note!(event_id, proposal_id, by = panel.user_id, "proposal facilitators set");
    inertia::flash("success", panel.t("Facilitators updated."))?;
    Ok(Redirect::to(panel.url(&format!("proposals/{proposal_id}/"))).into_response())
}
