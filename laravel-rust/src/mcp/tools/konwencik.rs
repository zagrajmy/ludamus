//! Django's Konwencik tools (`konwencik_tools.py`): the token event's Konwencik exports with
//! what their settings page offers, and a patch of their track colours and category icons,
//! through the panel page's scoping and readers.

use crate::write;
use laravel::db;
use laravel::time::tz::TimeZone;
use serde_json::{Map, Value, json};

use crate::http::handlers::panel_konwencik::{
    self, KONWENCIK, Named, categories, combinations, public_tracks, session_fields,
};
use crate::mcp::args::Args;
use crate::mcp::json::pretty;
use crate::mcp::tools::events::token_event;
use crate::mcp::tools::{Actor, Outcome, ToolError, refuse};

const ICON_MAX_LENGTH: usize = 64;
/// Django's `TIME_ZONE`, the zone Konwencik's one-midnight rule is read in.
const ZONE: &str = "Europe/Warsaw";

fn named(items: &[Named]) -> Value {
    Value::Array(
        items
            .iter()
            .map(|item| json!({"pk": item.id, "name": item.name}))
            .collect(),
    )
}

/// Django's `KonwencikExportSettings` as pydantic reads the stored blob: every field, the
/// stored value or its default, the overrides in the order they were stored.
fn settings(raw: &str) -> Map<String, Value> {
    let stored: Map<String, Value> = serde_json::from_str(raw).unwrap_or_default();
    let mut settings = Map::new();
    for (field, default) in [
        ("category_icons", json!({})),
        ("track_colors", json!({})),
        ("photo_url_field_pk", Value::Null),
        ("icon_field_pk", Value::Null),
        ("sync_enabled", Value::Bool(false)),
        ("export_lock_time", Value::Null),
    ] {
        settings.insert(field.to_owned(), stored.get(field).cloned().unwrap_or(default));
    }
    settings
}

/// Django's `_last_run`: the stored outcome, or `None` for a blob that is not one.
fn last_run(raw: &str) -> Value {
    let Ok(Value::Object(stored)) = serde_json::from_str::<Value>(raw) else {
        return Value::Null;
    };
    let (Some(time), Some(ok)) = (
        stored.get("time").filter(|time| time.is_string()),
        stored.get("ok").and_then(Value::as_bool),
    ) else {
        return Value::Null;
    };
    json!({
        "time": time,
        "ok": ok,
        "rows_written": stored.get("rows_written").cloned().unwrap_or_else(|| json!(0)),
        "skipped": stored.get("skipped").cloned().unwrap_or_else(|| json!({})),
        "error_hint": stored.get("error_hint").cloned().unwrap_or_else(|| json!("")),
    })
}

#[derive(db::FromRow)]
struct Export {
    id: i64,
    settings_json: String,
    last_run_json: String,
}

/// Django's `OrganizerGetKonwencikSettingsTool`.
pub(super) async fn get_konwencik_settings(actor: &Actor, args: Args) -> Outcome {
    refuse!(args.finish());
    let event = refuse!(token_event(actor).await?);
    let event_id = event.pk;
    let exports: Vec<Export> = db::query!(
        "SELECT id, settings_json, last_run_json FROM event_integration
          WHERE event_id = {event_id} AND kind = 'export' AND implementation = {KONWENCIK} ORDER BY id"
    )
    .select_as()
    .await?;
    let zone = TimeZone::get(ZONE).unwrap_or(TimeZone::UTC);
    let mut listed = Vec::with_capacity(exports.len());
    for export in exports {
        let pairs: Vec<Value> = combinations(event_id, &zone)
            .await?
            .into_iter()
            .map(|(category, track)| json!([category, track]))
            .collect();
        listed.push(json!({
            "integration_id": export.id,
            "context": {
                "categories": named(&categories(event_id).await?),
                "tracks": named(&public_tracks(event_id).await?),
                "session_fields": named(&session_fields(event_id).await?),
                "settings": settings(&export.settings_json),
                "last_run": last_run(&export.last_run_json),
                "programme_combinations": pairs,
            },
        }));
    }
    Ok(Ok(pretty(&listed)))
}

/// A `dict[int, str]` argument: its keys read as pydantic reads an int key, its values
/// checked by `check`; every problem noted.
fn styles(args: &mut Args, field: &str, check: fn(&str) -> Result<String, String>) -> Vec<(i64, String)> {
    let Some(sent) = args.raw(field) else {
        return Vec::new();
    };
    let Value::Object(map) = sent else {
        args.problem(field, "Input should be a valid dictionary");
        return Vec::new();
    };
    let mut read = Vec::with_capacity(map.len());
    for (key, value) in map {
        let id = key.trim().parse::<i64>();
        if id.is_err() {
            args.problem(
                &format!("{field}.{key}.[key]"),
                "Input should be a valid integer, unable to parse string as an integer",
            );
        }
        let text = value
            .as_str()
            .map_or_else(|| Err("Input should be a valid string".to_owned()), check);
        match (id, text) {
            (Ok(id), Ok(text)) => read.push((id, text)),
            (_, Err(message)) => args.problem(&format!("{field}.{key}"), &message),
            (Err(_), Ok(_)) => {}
        }
    }
    read
}

fn color(text: &str) -> Result<String, String> {
    let hex = text
        .strip_prefix('#')
        .is_some_and(|digits| digits.len() == 6 && digits.chars().all(|digit| digit.is_ascii_hexdigit()));
    if text.is_empty() || hex {
        Ok(text.to_owned())
    } else {
        Err("String should match pattern '^(#[0-9a-fA-F]{6})?$'".to_owned())
    }
}

fn icon(text: &str) -> Result<String, String> {
    let stripped = text.trim();
    if stripped.chars().count() > ICON_MAX_LENGTH {
        return Err(format!("String should have at most {ICON_MAX_LENGTH} characters"));
    }
    Ok(stripped.to_owned())
}

/// Django's `OrganizerUpdateKonwencikStylesTool` (`KonwencikExportService.update_styles`).
pub(super) async fn update_konwencik_styles(actor: &Actor, mut args: Args) -> Outcome {
    let integration_id = args.int("integration_id");
    let colors = styles(&mut args, "track_colors", color);
    let icons = styles(&mut args, "category_icons", icon);
    args.forbid_extra(&["integration_id", "track_colors", "category_icons"]);
    refuse!(args.finish());
    let event = refuse!(token_event(actor).await?);
    let event_id = event.pk;
    if panel_konwencik::integration(event_id, Some(integration_id))
        .await?
        .is_none()
    {
        return Ok(Err(ToolError::NotFound));
    }
    let tracks: Vec<i64> = public_tracks(event_id).await?.iter().map(|track| track.id).collect();
    let known: Vec<i64> = categories(event_id).await?.iter().map(|category| category.id).collect();
    if colors.iter().any(|(id, _)| !tracks.contains(id)) || icons.iter().any(|(id, _)| !known.contains(id)) {
        return Ok(Err(ToolError::NotFound));
    }
    let patched = write::transaction(async |_tx| {
        let raw: Option<String> = db::query!(
            "SELECT settings_json FROM event_integration WHERE id = {integration_id} AND event_id = {event_id}"
        )
        .scalar::<String>()
        .await?;
        let mut settings = settings(raw.as_deref().unwrap_or("{}"));
        for (field, patch) in [("track_colors", &colors), ("category_icons", &icons)] {
            if let Some(Value::Object(target)) = settings.get_mut(field) {
                for (id, value) in patch {
                    if value.is_empty() {
                        target.remove(&id.to_string());
                    } else {
                        target.insert(id.to_string(), Value::String(value.clone()));
                    }
                }
            }
        }
        let stored = serde_json::to_string(&settings).map_err(|error| laravel::Error::msg(error.to_string()))?;
        db::query!(
            "UPDATE event_integration SET settings_json = {stored} WHERE id = {integration_id} AND event_id = {event_id}"
        )
        .update()
        .await?;
        Ok(settings)
    })
    .await?;
    tracing::info!(event_id, integration_id, "Konwencik styles patched over MCP");
    Ok(Ok(pretty(&patched)))
}
