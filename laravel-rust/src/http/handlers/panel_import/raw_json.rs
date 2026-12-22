//! The settings as raw JSON.

use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde_json::Value;

use crate::http::handlers::panel_import::{ImportIntegration, action_target, load};
use crate::http::panel::{Panel, panel};
use crate::import::settings::ImportSettings;
use crate::import::{self, ImportAction};

/// Django's `_pretty_json`: `json.dumps(..., indent=2, ensure_ascii=False)`, or the text as it is.
pub(super) fn pretty_json(raw: &str) -> String {
    let text = if raw.is_empty() { "{}" } else { raw };
    let Ok(value) = serde_json::from_str::<Value>(text) else {
        return text.to_owned();
    };
    python_indented(&value, 0)
}

/// Python's `json.dumps(value, indent=2, ensure_ascii=False)`, key order kept.
pub(super) fn python_indented(value: &Value, depth: usize) -> String {
    let pad = "  ".repeat(depth.saturating_add(1));
    let close = "  ".repeat(depth);
    match value {
        Value::Object(map) if !map.is_empty() => {
            let items: Vec<String> = map
                .iter()
                .map(|(key, item)| {
                    format!(
                        "{pad}{}: {}",
                        Value::from(key.as_str()),
                        python_indented(item, depth.saturating_add(1))
                    )
                })
                .collect();
            format!("{{\n{}\n{close}}}", items.join(",\n"))
        }
        Value::Array(items) if !items.is_empty() => {
            let items: Vec<String> = items
                .iter()
                .map(|item| format!("{pad}{}", python_indented(item, depth.saturating_add(1))))
                .collect();
            format!("[\n{}\n{close}]", items.join(",\n"))
        }
        other @ (Value::Null
        | Value::Bool(_)
        | Value::Number(_)
        | Value::String(_)
        | Value::Array(_)
        | Value::Object(_)) => other.to_string(),
    }
}

pub(super) async fn json_page(
    panel: &Panel,
    integration: Option<ImportIntegration>,
    settings_json: String,
) -> laravel::Result<Response> {
    panel.set_title("Google Docs Import");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render(
        "Panel/ImportJson",
        props! { shell, chrome, integration, settingsJson => settings_json },
    )
    .into_response())
}

/// `EventImportJsonView.get`.
pub(crate) async fn json(Params((slug, pk)): Params<(String, i64)>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let integration = match load(&panel, Some(pk)).await? {
        Ok(integration) => integration,
        Err(response) => return Ok(response),
    };
    let settings_json = integration
        .as_ref()
        .map_or_default(|integration| pretty_json(&integration.settings_json));
    json_page(&panel, integration, settings_json).await
}

#[laravel::input]
pub(crate) struct JsonInput {
    pub(super) settings_json: Option<String>,
}

/// `EventImportJsonView.post`: the raw recipe saved when pydantic would read it.
pub(crate) async fn save_json(
    Params((slug, pk)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let integration = match action_target(&panel, pk).await? {
        Ok(integration) => integration,
        Err(response) => return Ok(response),
    };
    let input: JsonInput = request.parse()?;
    let trimmed = input.settings_json.unwrap_or_default().trim().to_owned();
    let raw = if trimmed.is_empty() { "{}".to_owned() } else { trimmed };
    let previous = ImportSettings::read(&integration.settings_json);
    let Ok(new_settings) = ImportSettings::parse(&raw) else {
        inertia::flash("error", panel.t("Invalid import settings JSON."))?;
        return json_page(&panel, Some(integration), raw).await;
    };
    let event_id = panel.event.id;
    import::save_settings(event_id, integration.id, &raw).await?;
    crate::note!(
        event_id,
        integration = integration.id,
        user_id = panel.user_id,
        "import settings JSON saved"
    );
    if new_settings.header_row != previous.header_row {
        import::run(
            panel.context.sphere.id,
            event_id,
            integration.id,
            ImportAction::Snapshot,
        )
        .await?;
    }
    inertia::flash("success", panel.t("Import settings saved."))?;
    Ok(Redirect::to(panel.url(&format!("import/{}/json/", integration.id))).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_json_tab_indents_as_python_does() {
        assert_eq!(
            pretty_json(r#"{"questions":{},"header_row":1,"a":["ż"]}"#),
            "{\n  \"questions\": {},\n  \"header_row\": 1,\n  \"a\": [\n    \"ż\"\n  ]\n}"
        );
        assert_eq!(pretty_json("{not valid json"), "{not valid json");
    }
}
