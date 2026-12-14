//! The event settings' Call for proposals tab (Django's `EventProposalSettingsPageView`):
//! the description shown above the proposal form, the proposal window, whether the window
//! is copied onto every category, and anonymous submissions.

use crate::write;
use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::http::panel::{Panel, panel};
use crate::stamp::Stamp;

#[derive(db::FromRow)]
struct Row {
    description: Option<String>,
    allow_anonymous_proposals: Option<bool>,
    proposal_start_time: Option<Stamp>,
    proposal_end_time: Option<Stamp>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct ProposalSettings {
    description: String,
    start_time: String,
    end_time: String,
    allow_anonymous_proposals: bool,
}

pub(crate) async fn show(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let event_id = panel.event.id;
    let row: Option<Row> = db::query!(
        "SELECT p.description AS description, p.allow_anonymous_proposals AS allow_anonymous_proposals,
                e.proposal_start_time AS proposal_start_time, e.proposal_end_time AS proposal_end_time
         FROM event e LEFT JOIN event_proposal_settings p ON p.event_id = e.id
         WHERE e.id = {event_id}"
    )
    .select_one_as()
    .await?;
    let row = row.ok_or_else(|| laravel::abort(404))?;
    let local = |stored: Option<&str>| stored.map_or_default(|at| panel.context.local_input(at));
    let settings = ProposalSettings {
        start_time: local(row.proposal_start_time.as_deref()),
        end_time: local(row.proposal_end_time.as_deref()),
        description: row.description.unwrap_or_default(),
        allow_anonymous_proposals: row.allow_anonymous_proposals.unwrap_or(false),
    };
    panel.set_title("Call for proposals");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/ProposalSettings", props! { shell, chrome, settings }).into_response())
}

#[laravel::input]
pub(crate) struct ProposalSettingsInput {
    proposal_description: Option<String>,
    proposal_start_time: Option<String>,
    proposal_end_time: Option<String>,
    apply_dates_to_categories: Option<String>,
    allow_anonymous_proposals: Option<String>,
}

/// Django's optional `DateTimeField`: empty is `None`, anything else must parse.
fn optional_time(panel: &Panel, value: Option<&str>) -> Result<Option<Stamp>, String> {
    let value = value.unwrap_or_default().trim();
    if value.is_empty() {
        return Ok(None);
    }
    panel
        .context
        .stored_from_input(value)
        .map(Some)
        .ok_or_else(|| panel.t("Enter a valid date/time."))
}

fn checked(value: Option<&str>) -> bool {
    matches!(value, Some("on" | "1" | "true"))
}

/// Writes the event's proposal settings row, made on first save, in the caller's transaction.
pub(crate) async fn save_settings(event_id: i64, description: &str, anonymous: bool) -> laravel::Result<()> {
    db::query!(
        "INSERT INTO event_proposal_settings (event_id, description, allow_anonymous_proposals)
         VALUES ({event_id}, {description}, {anonymous})
         ON CONFLICT (event_id) DO UPDATE SET description = excluded.description,
             allow_anonymous_proposals = excluded.allow_anonymous_proposals"
    )
    .insert()
    .await?;
    Ok(())
}

pub(crate) async fn update(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let input: ProposalSettingsInput = request.parse()?;
    let back = panel.url("settings/proposals/");
    let times = optional_time(&panel, input.proposal_start_time.as_deref())
        .and_then(|start| Ok((start, optional_time(&panel, input.proposal_end_time.as_deref())?)));
    // NOTE: Django flashes the first error of each field and redirects back here.
    let (start_time, end_time) = match times {
        Ok(times) => times,
        Err(message) => {
            inertia::flash("error", message)?;
            return Ok(Redirect::to(back).into_response());
        }
    };
    let description = input.proposal_description.unwrap_or_default();
    let anonymous = checked(input.allow_anonymous_proposals.as_deref());
    let apply = checked(input.apply_dates_to_categories.as_deref());
    let event_id = panel.event.id;
    write::transaction(async |tx| {
        save_settings(event_id, &description, anonymous).await?;
        db::query!(
            tx,
            "UPDATE event SET proposal_start_time = {start_time}, proposal_end_time = {end_time}
             WHERE id = {event_id}"
        )
        .update()
        .await?;
        if apply {
            db::query!(
                tx,
                "UPDATE proposal_category SET start_time = {start_time}, end_time = {end_time}
                 WHERE event_id = {event_id}"
            )
            .update()
            .await?;
        }
        Ok(())
    })
    .await?;
    tracing::info!(
        event_id,
        user_id = panel.user_id,
        anonymous,
        apply,
        "proposal settings saved"
    );
    inertia::flash("success", panel.t("Proposal settings saved successfully."))?;
    Ok(Redirect::to(back).into_response())
}
