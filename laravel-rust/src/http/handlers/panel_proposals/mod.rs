//! The panel's proposal pages for an event: Django's `ProposalsPageView` (the filtered
//! list and its "Recently deleted" section), `ProposalDetailPageView`, and the delete and
//! restore actions. Every id in a URL is read inside the event the URL names.

mod changes;
mod detail;
mod list;

use laravel::http::Redirect;
use laravel::prelude::*;
use laravel::{db, inertia};
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Locale;
use crate::http::panel::{Choice, Panel, safe_next};

pub(crate) use changes::{bulk_status, destroy, restore, restore_deleted, set_facilitators, soft_delete, status};
pub(crate) use detail::{show, value_text};
pub(crate) use list::{Filters, export_rows, index};

const STATUSES: [(&str, &str); 4] = [
    ("pending", "Pending"),
    ("accepted", "Accepted"),
    ("on_hold", "On hold"),
    ("rejected", "Rejected"),
];

const SCHEDULED: &str = "scheduled";

#[derive(Serialize, TS, db::FromRow)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct TrackOption {
    id: i64,
    name: String,
    managed: bool,
}

/// Django's `TrackPanelService.track_filter`: an organizer who manages exactly one track
/// lands on it unless the URL names a track; a track of another event is a 404.
pub(crate) fn selected_track(requested: Option<&str>, tracks: &[TrackOption]) -> laravel::Result<Option<i64>> {
    let managed: Vec<i64> = tracks
        .iter()
        .filter(|track| track.managed)
        .map(|track| track.id)
        .collect();
    let Some(requested) = requested else {
        return Ok(match managed.as_slice() {
            [only] => Some(*only),
            _ => None,
        });
    };
    let Ok(id) = requested.trim().parse::<i64>() else {
        return Ok(None);
    };
    if tracks.iter().any(|track| track.id == id) {
        Ok(Some(id))
    } else {
        Err(laravel::abort(404))
    }
}

fn status_choices(panel: &Panel) -> Vec<Choice> {
    STATUSES
        .iter()
        .map(|(value, label)| Choice {
            value: (*value).to_owned(),
            label: panel.t(label),
        })
        .chain(std::iter::once(Choice {
            value: SCHEDULED.to_owned(),
            label: panel.t("Scheduled"),
        }))
        .collect()
}

pub(crate) async fn track_options(event_id: i64, user_id: i64) -> laravel::Result<Vec<TrackOption>> {
    db::query!(
        "SELECT t.id, t.name,
                EXISTS (SELECT 1 FROM track_managers tm WHERE tm.track_id = t.id AND tm.user_id = {user_id}) AS managed
           FROM track t WHERE t.event_id = {event_id}
          ORDER BY managed DESC, t.name, t.id"
    )
    .select_as()
    .await
}

/// Django's `DATETIME_FORMAT` and `TIME_FORMAT` for the two languages the site speaks.
pub(crate) const fn formats(locale: Locale) -> (&'static str, &'static str) {
    match locale {
        Locale::En => ("N j, Y, P", "P"),
        Locale::Pl => ("j E Y H:i", "H:i"),
    }
}

pub(crate) fn local_label(panel: &Panel, stored: &str, format: &str) -> String {
    panel
        .context
        .local(stored)
        .map_or_default(|at| crate::dates::render(panel.context.locale, &at, format))
}

fn not_found(panel: &Panel, back: String) -> laravel::Result<Response> {
    inertia::flash("error", panel.t("Proposal not found."))?;
    Ok(Redirect::to(back).into_response())
}

fn back_to_list(panel: &Panel, request: &Request) -> String {
    safe_next(request, panel.url("proposals/"))
}
