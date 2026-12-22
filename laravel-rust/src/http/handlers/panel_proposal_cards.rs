//! The optional cards of the panel's proposal detail page: where the timetable shows it,
//! the import it came from, its cover, its tracks, the times its facilitator offered and
//! the log of its schedule changes.

use laravel::db;
use serde::Serialize;
use ts_rs::TS;

use crate::dates;
use crate::http::handlers::panel_event_settings::media_url;
use crate::http::handlers::panel_proposals::{formats, local_label};
use crate::http::handlers::panel_timetable::load_offers;
use crate::http::panel::Panel;
use crate::stamp::Stamp;

/// Django's `ScheduleChangeAction`.
#[derive(Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, rename = "ProposalChangeAction")]
enum Action {
    Assign,
    Unassign,
    Revert,
    Other,
}

/// One line of the "Schedule changes" card.
#[derive(Serialize, TS)]
#[ts(export, rename = "ProposalChange")]
struct Change {
    id: i64,
    at: String,
    action: Action,
    spaces: String,
    user: String,
}

/// The import that made the proposal: the sentence and the log entry's address under the panel.
#[derive(Serialize, TS)]
#[ts(export, rename = "ProposalImport")]
struct Imported {
    text: String,
    path: String,
}

#[derive(Serialize, TS, db::FromRow)]
#[ts(export, rename = "ProposalTrack")]
struct Track {
    slug: String,
    name: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ProposalCards")]
pub(crate) struct Cards {
    timetable_date: Option<String>,
    imported: Option<Imported>,
    cover_url: String,
    tracks: Vec<Track>,
    availability: Vec<String>,
    changes: Vec<Change>,
}

#[derive(db::FromRow)]
struct ImportRow {
    id: i64,
    attempted_at: Stamp,
    integration_id: i64,
    display_name: String,
    event_id: i64,
}

/// Django's `log_entry_for_session` and the view's check on it: the session's first log
/// entry, hidden when its integration belongs to another event.
async fn imported(panel: &Panel, proposal_id: i64) -> laravel::Result<Option<Imported>> {
    let row: Option<ImportRow> = db::query!(
        "SELECT e.id AS id, e.attempted_at AS attempted_at, i.id AS integration_id,
                i.display_name AS display_name, i.event_id AS event_id
           FROM import_log_entry e JOIN event_integration i ON i.id = e.integration_id
          WHERE e.session_id = {proposal_id}
          ORDER BY e.id LIMIT 1"
    )
    .select_one_as()
    .await?;
    let (date_time, _) = formats(panel.context.locale);
    Ok(row.filter(|row| row.event_id == panel.event.id).map(|row| Imported {
        text: panel
            .t("Imported via %(name)s on %(at)s")
            .replace("%(name)s", &row.display_name)
            .replace("%(at)s", &local_label(panel, &row.attempted_at, date_time)),
        path: format!("import/{}/log/?focus={}", row.integration_id, row.id),
    }))
}

#[derive(db::FromRow)]
struct ChangeRow {
    id: i64,
    action: String,
    creation_time: Stamp,
    user_name: Option<String>,
    old_space: Option<String>,
    new_space: Option<String>,
}

fn spaces(old: Option<&str>, new: Option<&str>) -> String {
    match (old, new) {
        (Some(old), Some(new)) => format!("{old} → {new}"),
        (None, Some(new)) => format!("→ {new}"),
        (Some(old), None) => format!("{old} →"),
        (None, None) => String::new(),
    }
}

/// Django's `list_by_session`: the session's schedule changes, newest first.
async fn changes(panel: &Panel, proposal_id: i64) -> laravel::Result<Vec<Change>> {
    let rows: Vec<ChangeRow> = db::query!(
        "SELECT l.id AS id, l.action AS action, l.creation_time AS creation_time,
                NULLIF(u.name, '') AS user_name, os.name AS old_space, ns.name AS new_space
           FROM schedule_change_log l
           LEFT JOIN \"user\" u ON u.id = l.user_id
           LEFT JOIN space os ON os.id = l.old_space_id
           LEFT JOIN space ns ON ns.id = l.new_space_id
          WHERE l.session_id = {proposal_id}
          ORDER BY l.creation_time DESC, l.id DESC"
    )
    .select_as()
    .await?;
    let (date_time, _) = formats(panel.context.locale);
    Ok(rows
        .into_iter()
        .map(|row| Change {
            id: row.id,
            at: local_label(panel, &row.creation_time, date_time),
            action: match row.action.as_str() {
                "assign" => Action::Assign,
                "unassign" => Action::Unassign,
                "revert" => Action::Revert,
                _ => Action::Other,
            },
            spaces: spaces(row.old_space.as_deref(), row.new_space.as_deref()),
            user: row.user_name.unwrap_or_else(|| "—".to_owned()),
        })
        .collect())
}

/// What `show` already read of the proposal that the cards need.
pub(crate) struct Known<'row> {
    pub(crate) id: i64,
    pub(crate) cover_image: &'row str,
    pub(crate) starts: Option<&'row Stamp>,
}

pub(crate) async fn load(panel: &Panel, known: &Known<'_>) -> laravel::Result<Cards> {
    let (event_id, proposal_id) = (panel.event.id, known.id);
    let tracks: Vec<Track> = db::query!(
        "SELECT t.slug AS slug, t.name AS name
           FROM session_tracks st JOIN track t ON t.id = st.track_id
          WHERE st.session_id = {proposal_id} AND t.event_id = {event_id}
          ORDER BY t.name, t.id"
    )
    .select_as()
    .await?;
    let availability = load_offers(&panel.context, event_id, Some(proposal_id))
        .await?
        .remove(&proposal_id)
        .unwrap_or_default()
        .into_iter()
        .map(|offered| offered.label)
        .collect();
    Ok(Cards {
        timetable_date: known
            .starts
            .and_then(|starts| panel.context.local(starts))
            .map(|at| dates::render(panel.context.locale, &at, "Y-m-d")),
        imported: imported(panel, proposal_id).await?,
        cover_url: media_url(known.cover_image).unwrap_or_default(),
        tracks,
        availability,
        changes: changes(panel, proposal_id).await?,
    })
}
