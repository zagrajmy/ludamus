//! The event settings page's deletion ballot (Django's `EventDeletionService` and the
//! `_event_deletion.html` card): enough of the sphere's managers approve and the event goes.
//! The rules are Django's `specs/event_deletion.py`; every write is scoped to the panel's event.

use crate::write;
use laravel::db;
use laravel::http::Redirect;
use laravel::inertia;
use laravel::prelude::*;
use laravel::validation::InvalidInput;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Locale;
use crate::http::panel::{Panel, panel};
use crate::http::shell::display_name;
use crate::stamp::Stamp;

/// Past this many approvals a large team is not made to chase everyone.
const MAX_APPROVALS_NEEDED: usize = 4;
/// Once a sphere has a second manager, no one deletes an event alone.
const MIN_APPROVALS_NEEDED_IN_A_TEAM: usize = 2;
const NOTIFICATION_TITLE_MAX_LENGTH: usize = 255;

/// Django's `approvals_needed`: half the managers rounded up, at least two in a team, at most four.
fn approvals_needed(managers: usize) -> usize {
    let half = managers.div_ceil(2);
    managers.min(MIN_APPROVALS_NEEDED_IN_A_TEAM.max(half.min(MAX_APPROVALS_NEEDED)))
}

/// What pressing the card's button would do (Django's `EventDeletionStep`).
#[derive(Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub(crate) enum DeletionStep {
    Watch,
    Request,
    Approve,
    Withdraw,
    Delete,
}

/// Django's `ApprovalDecision`.
enum Decision {
    Refused,
    AlreadyApproved(usize),
    Recorded(usize),
    Requested(usize, Vec<i64>),
    Deleted,
}

impl Decision {
    const fn step(&self) -> DeletionStep {
        match self {
            Self::Refused => DeletionStep::Watch,
            Self::AlreadyApproved(_) => DeletionStep::Withdraw,
            Self::Recorded(_) => DeletionStep::Approve,
            Self::Requested(..) => DeletionStep::Request,
            Self::Deleted => DeletionStep::Delete,
        }
    }

    const fn missing(&self) -> usize {
        match self {
            Self::Refused | Self::Deleted => 0,
            Self::AlreadyApproved(missing) | Self::Recorded(missing) | Self::Requested(missing, _) => *missing,
        }
    }
}

/// Django's `decide_approval`: only people who manage the sphere now are counted.
fn decide(managers: &[i64], approvers: &[i64], user_id: i64) -> Decision {
    if !managers.contains(&user_id) {
        return Decision::Refused;
    }
    let before: Vec<i64> = approvers.iter().copied().filter(|id| managers.contains(id)).collect();
    let approving = before.len().saturating_add(usize::from(!before.contains(&user_id)));
    let needed = approvals_needed(managers.len());
    if approving >= needed {
        return Decision::Deleted;
    }
    let missing = needed.saturating_sub(approving);
    if before.contains(&user_id) {
        return Decision::AlreadyApproved(missing);
    }
    if before.is_empty() {
        let recipients = managers.iter().copied().filter(|id| *id != user_id).collect();
        return Decision::Requested(missing, recipients);
    }
    Decision::Recorded(missing)
}

#[derive(db::FromRow)]
struct ApprovalRow {
    user_id: i64,
    name: String,
    email: String,
    creation_time: Stamp,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct DeletionApproval {
    name: String,
    approved_at: String,
    approved_label: String,
}

/// The card's state for the viewer (Django's `EventDeletionBallotDTO`).
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct DeletionBallot {
    manager_count: usize,
    approvals_needed: usize,
    approvals: Vec<DeletionApproval>,
    next_step: DeletionStep,
    missing_after_viewer: usize,
    approve_url: String,
    withdraw_url: String,
}

async fn manager_ids(sphere_id: i64) -> laravel::Result<Vec<i64>> {
    let rows: Vec<(i64,)> =
        db::query!("SELECT DISTINCT user_id FROM sphere_managers WHERE sphere_id = {sphere_id} AND role = 'manager'")
            .select_as()
            .await?;
    Ok(rows.into_iter().map(|(id,)| id).collect())
}

async fn approvals(event_id: i64) -> laravel::Result<Vec<ApprovalRow>> {
    db::query!(
        "SELECT a.user_id AS user_id, u.name AS name, u.email AS email, a.creation_time AS creation_time
           FROM event_deletion_approval a JOIN \"user\" u ON u.id = a.user_id
          WHERE a.event_id = {event_id} ORDER BY a.creation_time, a.id"
    )
    .select_as()
    .await
}

/// Django's `read_ballot` for the panel's event and viewer.
pub(crate) async fn ballot(panel: &Panel) -> laravel::Result<DeletionBallot> {
    let managers = manager_ids(panel.context.sphere.id).await?;
    let stored = approvals(panel.event.id).await?;
    let approvers: Vec<i64> = stored.iter().map(|row| row.user_id).collect();
    let decision = decide(&managers, &approvers, panel.user_id);
    let context = &panel.context;
    Ok(DeletionBallot {
        manager_count: managers.len(),
        approvals_needed: approvals_needed(managers.len()),
        approvals: stored
            .into_iter()
            .filter(|row| managers.contains(&row.user_id))
            .map(|row| {
                let at = context.local(&row.creation_time);
                DeletionApproval {
                    name: display_name(&row.name, &row.email),
                    approved_at: at.as_ref().map_or_default(ToString::to_string),
                    approved_label: at.map_or_default(|at| crate::dates::render(context.locale, &at, "d.m.Y H:i")),
                }
            })
            .collect(),
        next_step: decision.step(),
        missing_after_viewer: decision.missing(),
        approve_url: panel.url("settings/do/approve-deletion"),
        withdraw_url: panel.url("settings/do/withdraw-deletion"),
    })
}

fn back_to_ballot(panel: &Panel) -> Response {
    Redirect::to(panel.url("settings/#event-deletion")).into_response()
}

#[derive(db::FromRow)]
struct RecipientRow {
    id: i64,
    language: String,
}

/// Django's `notify_event_deletion_requested`, a bell for each other manager in their language.
async fn ask(
    tx: &mut db::AnyTransaction<'_>,
    panel: &Panel,
    requester: &str,
    recipients: &[i64],
    missing: usize,
) -> laravel::Result<()> {
    let event = &panel.event;
    let url = format!(
        "{}/panel/event/{}/settings/#event-deletion",
        panel.context.sphere_origin(),
        event.slug
    );
    let payload = serde_json::json!({ "event_slug": event.slug }).to_string();
    let now = panel.context.now_stored();
    for recipient_id in recipients {
        let row: Option<RecipientRow> = db::query!(tx, "SELECT id, language FROM \"user\" WHERE id = {recipient_id}")
            .select_one_as()
            .await?;
        let Some(recipient) = row else {
            continue;
        };
        let locale = if recipient.language == "en" {
            Locale::En
        } else {
            Locale::Pl
        };
        let title: String = locale
            .t("%(name)s wants to delete %(event)s")
            .replace("%(name)s", requester)
            .replace("%(event)s", &event.name)
            .chars()
            .take(NOTIFICATION_TITLE_MAX_LENGTH)
            .collect();
        let body = locale
            .n(
                "The event is deleted once %(count)d more manager approves. Open its settings to approve or to leave it be.",
                "The event is deleted once %(count)d more managers approve. Open its settings to approve or to leave it be.",
                u64::try_from(missing).unwrap_or(u64::MAX),
            )
            .replace("%(count)d", &missing.to_string());
        let id = recipient.id;
        let payload = crate::dialect::JsonText(&payload);
        db::query!(
            tx,
            "INSERT INTO notification (kind, title, body, url, payload, creation_time, read_at, recipient_id)
             VALUES ('event_deletion_requested', {title}, {body}, {url}, {payload}, {now}, NULL, {id})"
        )
        .insert()
        .await?;
        crate::jobs::mail_account(id, &title, &body, &url).await?;
    }
    Ok(())
}

/// Django's `approve`: reads the vote, decides, and writes what the decision says.
async fn record(panel: &Panel) -> laravel::Result<Decision> {
    let (event_id, sphere_id, user_id) = (panel.event.id, panel.context.sphere.id, panel.user_id);
    let now = panel.context.now_stored();
    write::transaction(async |tx| {
        let managers = manager_ids(sphere_id).await?;
        let approvers: Vec<(i64,)> = db::query!(
            tx,
            "SELECT user_id FROM event_deletion_approval WHERE event_id = {event_id}"
        )
        .select_as()
        .await?;
        let approvers: Vec<i64> = approvers.into_iter().map(|(id,)| id).collect();
        let decision = decide(&managers, &approvers, user_id);
        if matches!(decision, Decision::Refused) {
            return Ok(decision);
        }
        db::query!(
            tx,
            "INSERT INTO event_deletion_approval (creation_time, event_id, user_id)
             VALUES ({now}, {event_id}, {user_id}) ON CONFLICT DO NOTHING"
        )
        .insert()
        .await?;
        match &decision {
            Decision::Requested(missing, recipients) => {
                let requester: Option<(String, String)> =
                    db::query!(tx, "SELECT name, email FROM \"user\" WHERE id = {user_id}")
                        .select_one_as()
                        .await?;
                let requester = requester.map_or_default(|(name, email)| display_name(&name, &email));
                ask(tx, panel, &requester, recipients, *missing).await?;
            }
            Decision::Deleted => {
                db::query!(
                    tx,
                    "UPDATE session SET deleted_at = {now} WHERE event_id = {event_id} AND deleted_at IS NULL"
                )
                .update()
                .await?;
                db::query!(
                    tx,
                    "UPDATE event SET deleted_at = {now} WHERE id = {event_id} AND sphere_id = {sphere_id}"
                )
                .update()
                .await?;
                tracing::info!(event_id, sphere_id, "event deleted");
            }
            Decision::Refused | Decision::AlreadyApproved(_) | Decision::Recorded(_) => {}
        }
        Ok(decision)
    })
    .await
}

pub(crate) async fn approve(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let typed = crate::http::handlers::crowd::fields(&request)?
        .remove("event_name")
        .map_or_default(|name| name.trim().to_owned());
    if typed.is_empty() {
        return Err(InvalidInput::new()
            .with("event_name", panel.t("Type the event's name to confirm."))
            .into());
    }
    if typed != panel.event.name.trim() {
        return Err(InvalidInput::new()
            .with("event_name", panel.t("The name you typed does not match."))
            .into());
    }
    let (event_id, sphere_id, user_id) = (panel.event.id, panel.context.sphere.id, panel.user_id);
    let decision = record(&panel).await?;
    if matches!(decision, Decision::Refused) {
        inertia::flash("error", panel.t("Only sphere managers can delete an event."))?;
        return Ok(back_to_ballot(&panel));
    }
    let missing = decision.missing();
    tracing::info!(event_id, sphere_id, user_id, missing, "event deletion approved");
    if missing == 0 {
        inertia::flash(
            "success",
            panel.t("%(event)s is deleted.").replace("%(event)s", &panel.event.name),
        )?;
        return Ok(Redirect::to("/panel/".to_owned()).into_response());
    }
    let message = panel
        .context
        .locale
        .n(
            "Your approval is in. The event is deleted once %(count)d more manager approves.",
            "Your approval is in. The event is deleted once %(count)d more managers approve.",
            u64::try_from(missing).unwrap_or(u64::MAX),
        )
        .replace("%(count)d", &missing.to_string());
    inertia::flash("success", message)?;
    Ok(back_to_ballot(&panel))
}

pub(crate) async fn withdraw(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let (event_id, sphere_id, user_id) = (panel.event.id, panel.context.sphere.id, panel.user_id);
    if !manager_ids(sphere_id).await?.contains(&user_id) {
        inertia::flash("error", panel.t("Only sphere managers can delete an event."))?;
        return Ok(back_to_ballot(&panel));
    }
    db::query!("DELETE FROM event_deletion_approval WHERE event_id = {event_id} AND user_id = {user_id}")
        .delete()
        .await?;
    tracing::info!(event_id, sphere_id, user_id, "event deletion approval withdrawn");
    inertia::flash("success", panel.t("Your approval is withdrawn."))?;
    Ok(back_to_ballot(&panel))
}
