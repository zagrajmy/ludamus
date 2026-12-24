//! One proposal.

use laravel::db;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::http::handlers::event::duration_label;
use crate::http::handlers::panel_proposal_cards as cards;
use crate::http::handlers::panel_proposals::{back_to_list, formats, local_label, not_found};
use crate::http::panel::{Panel, panel};
use crate::stamp::Stamp;

#[derive(db::FromRow)]
pub(super) struct DetailRow {
    pub(super) id: i64,
    pub(super) title: String,
    pub(super) slug: String,
    description: String,
    pub(super) status: String,
    pub(super) creation_time: Stamp,
    modification_time: Stamp,
    participants_limit: i64,
    min_age: i64,
    duration: String,
    pub(super) contact_email: String,
    pub(super) facilitator_name: String,
    cover_image: String,
    pub(super) category_name: Option<String>,
    presenter_name: Option<String>,
    presenter_email: Option<String>,
}

#[derive(db::FromRow)]
pub(super) struct AgendaRow {
    space_name: Option<String>,
    pub(super) start_time: Stamp,
    pub(super) end_time: Stamp,
}

#[derive(db::FromRow)]
pub(super) struct AnswerRow {
    pub(super) name: String,
    pub(super) value: String,
    is_public: bool,
}

/// A session field's answer as the detail page shows it.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ProposalFieldAnswer")]
pub(super) struct FieldAnswer {
    pub(super) name: String,
    pub(super) value: String,
    /// A public field's answer shows on the schedule; a private one is masked in session replay.
    is_public: bool,
}

/// Django's `format_field_value`: a list joined with commas, a flag as Yes or No.
pub(crate) fn value_text(panel: &Panel, value: &serde_json::Value) -> String {
    match value {
        serde_json::Value::Array(items) => items
            .iter()
            .map(|item| item.as_str().map_or_else(|| item.to_string(), str::to_owned))
            .collect::<Vec<_>>()
            .join(", "),
        serde_json::Value::Bool(flag) => panel.t(if *flag { "Yes" } else { "No" }),
        serde_json::Value::String(text) => text.clone(),
        other @ (serde_json::Value::Null | serde_json::Value::Number(_) | serde_json::Value::Object(_)) => {
            other.to_string()
        }
    }
}

/// A proposal's session field answers, in the fields' order.
pub(super) async fn field_answers(panel: &Panel, proposal_id: i64) -> laravel::Result<Vec<FieldAnswer>> {
    let event_id = panel.event.id;
    let answers: Vec<AnswerRow> = db::query!(
        "SELECT f.name AS name, CAST(v.value AS TEXT) AS value, f.is_public AS is_public
         FROM session_field_value v JOIN session_field f ON f.id = v.field_id
         WHERE v.session_id = {proposal_id} AND f.event_id = {event_id}
         ORDER BY f.\"order\", f.name"
    )
    .select_as()
    .await?;
    Ok(answers
        .into_iter()
        .map(|answer| FieldAnswer {
            value: serde_json::from_str(&answer.value).map_or(answer.value, |parsed| value_text(panel, &parsed)),
            name: answer.name,
            is_public: answer.is_public,
        })
        .collect())
}

#[derive(Serialize, TS, db::FromRow)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(super) struct FacilitatorLink {
    pub(super) slug: String,
    display_name: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ProposalDetailData")]
pub(super) struct Detail {
    pub(super) id: i64,
    pub(super) title: String,
    pub(super) slug: String,
    description: String,
    pub(super) status: String,
    pub(super) created: String,
    modified: String,
    participants_limit: i64,
    min_age: i64,
    duration: String,
    pub(super) contact_email: String,
    pub(super) host: String,
    pub(super) category: Option<String>,
    presenter: Option<String>,
    pub(super) scheduled: Option<String>,
}

pub(crate) async fn show(
    Params((slug, proposal_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let event_id = panel.event.id;
    let back = back_to_list(&panel, &request);
    let row: Option<DetailRow> = db::query!(
        "SELECT s.id AS id, s.title AS title, s.slug AS slug, s.description AS description, s.status AS status,
                s.creation_time AS creation_time, s.modification_time AS modification_time,
                s.participants_limit AS participants_limit, s.min_age AS min_age, s.duration AS duration,
                s.contact_email AS contact_email, s.facilitator_name AS facilitator_name,
                s.cover_image AS cover_image,
                c.name AS category_name, u.name AS presenter_name, u.email AS presenter_email
         FROM session s
         LEFT JOIN proposal_category c ON c.id = s.category_id
         LEFT JOIN \"user\" u ON u.id = s.presenter_id
         WHERE s.id = {proposal_id} AND s.event_id = {event_id} AND s.deleted_at IS NULL"
    )
    .select_one_as()
    .await?;
    let Some(row) = row else {
        return not_found(&panel, panel.url("proposals/"));
    };
    let agenda: Option<AgendaRow> = db::query!(
        "SELECT sp.name AS space_name, a.start_time AS start_time, a.end_time AS end_time
         FROM agenda_item a LEFT JOIN space sp ON sp.id = a.space_id WHERE a.session_id = {proposal_id}"
    )
    .select_one_as()
    .await?;
    let facilitators: Vec<FacilitatorLink> = db::query!(
        "SELECT f.slug AS slug, f.display_name AS display_name
         FROM session_facilitators sf JOIN facilitator f ON f.id = sf.facilitator_id
         WHERE sf.session_id = {proposal_id} AND f.event_id = {event_id} AND f.deleted_at IS NULL
         ORDER BY f.display_name, f.id"
    )
    .select_as()
    .await?;
    let field_values = field_answers(&panel, proposal_id).await?;
    let known = cards::Known {
        id: proposal_id,
        cover_image: &row.cover_image,
        starts: agenda.as_ref().map(|item| &item.start_time),
    };
    let cards = cards::load(&panel, &known).await?;

    let (date_time, time) = formats(panel.context.locale);
    let scheduled = agenda.map(|item| {
        let space = item.space_name.unwrap_or_else(|| panel.t("No space"));
        panel
            .t("Scheduled in %(space)s, %(start)s – %(end)s")
            .replace("%(space)s", &space)
            .replace("%(start)s", &local_label(&panel, &item.start_time, date_time))
            .replace("%(end)s", &local_label(&panel, &item.end_time, time))
    });
    let detail = Detail {
        created: local_label(&panel, &row.creation_time, date_time),
        modified: local_label(&panel, &row.modification_time, date_time),
        duration: duration_label(&row.duration),
        presenter: row
            .presenter_name
            .zip(row.presenter_email)
            .map(|(name, email)| format!("{name} · {email}")),
        id: row.id,
        title: row.title,
        slug: row.slug,
        description: row.description,
        status: row.status,
        participants_limit: row.participants_limit,
        min_age: row.min_age,
        contact_email: row.contact_email,
        host: row.facilitator_name,
        category: row.category_name,
        scheduled,
    };
    panel.set_title_text(&format!("{} • {}", detail.title, panel.t("Proposals")));

    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render(
        "Panel/ProposalDetail",
        props! { shell, chrome, proposal => detail, facilitators, fieldValues => field_values, cards, back },
    )
    .into_response())
}
