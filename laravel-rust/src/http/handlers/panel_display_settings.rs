//! The event settings' Display tab (Django's `EventDisplaySettingsPageView`): which public
//! session fields show as tags on session cards.

use crate::write;
use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::http::panel::panel;

#[derive(db::FromRow, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct DisplayField {
    id: i64,
    name: String,
    icon: String,
    show_on_cards: bool,
}

#[derive(db::FromRow)]
struct FieldCount {
    total: i64,
}

pub(crate) async fn show(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let event_id = panel.event.id;
    let fields: Vec<DisplayField> = db::query!(
        "SELECT id, name, icon, show_on_cards FROM session_field
         WHERE event_id = {event_id} AND is_public ORDER BY \"order\", name, id"
    )
    .select_as()
    .await?;
    let counted: Option<FieldCount> =
        db::query!("SELECT COUNT(*) AS total FROM session_field WHERE event_id = {event_id}")
            .select_one_as()
            .await?;
    let has_any_fields = counted.is_some_and(|row| row.total > 0);
    panel.set_title("Display Settings");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render(
        "Panel/DisplaySettings",
        props! { shell, chrome, fields, hasAnyFields => has_any_fields },
    )
    .into_response())
}

#[laravel::input]
pub(crate) struct DisplaySettingsInput {
    show_on_cards: Option<String>,
}

/// Django's `parse_ids` over `getlist("show_on_cards")`, here comma-joined: one id that
/// does not parse refuses the whole selection.
fn selected_ids(raw: Option<&str>) -> Option<Vec<i64>> {
    raw.unwrap_or_default()
        .split(',')
        .filter(|id| !id.is_empty())
        .map(|id| id.trim().parse::<i64>().ok().filter(|id| *id > 0))
        .collect()
}

pub(crate) async fn update(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let input: DisplaySettingsInput = request.parse()?;
    let back = panel.url("settings/display/");
    let Some(ids) = selected_ids(input.show_on_cards.as_deref()) else {
        inertia::flash("error", panel.t("Invalid field selection."))?;
        return Ok(Redirect::to(back).into_response());
    };
    let event_id = panel.event.id;
    write::transaction(async |tx| {
        db::query!(
            tx,
            "UPDATE session_field SET show_on_cards = FALSE WHERE event_id = {event_id} AND is_public"
        )
        .update()
        .await?;
        if !ids.is_empty() {
            db::query!(
                tx,
                "UPDATE session_field SET show_on_cards = TRUE
                 WHERE event_id = {event_id} AND is_public AND id IN ({...ids})"
            )
            .update()
            .await?;
        }
        Ok(())
    })
    .await?;
    tracing::info!(event_id, user_id = panel.user_id, fields = ?ids, "session fields on cards saved");
    inertia::flash("success", panel.t("Display settings saved successfully."))?;
    Ok(Redirect::to(back).into_response())
}
