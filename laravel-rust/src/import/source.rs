//! Django's `GoogleDocsProposalImporter` (`links/google_forms.py`): a Form's questions, its
//! responses sheet's header row and its rows, read with the connection's service account.
//! Every failure reads as empty, as Django's `_get` falls back after logging; only callers
//! that leave the database call this.

use indexmap::IndexMap;
use laravel::db;
use serde_json::Value;

use crate::google;
use crate::import::mapping::ImportRow;
use crate::import::settings::{ImportSettings, SourceQuestion};
use crate::integrations::IMPORT_SCOPES;
use crate::percent;

/// Django's `_BoundImport`: an import integration's ids, its secret and its recipe.
pub(crate) struct Bound {
    pub(crate) sheet_id: String,
    pub(crate) form_id: String,
    pub(crate) secret: Vec<u8>,
    pub(crate) settings: ImportSettings,
}

#[derive(db::FromRow)]
struct Row {
    implementation: String,
    connection_id: i64,
    config_json: String,
    settings_json: String,
}

/// Django's `_bind_import`: `None` for an integration of this event that imports nothing.
///
/// # Errors
///
/// Returns the database's error, or why the connection's secret does not open.
pub(crate) async fn bind(sphere_id: i64, event_id: i64, id: i64) -> laravel::Result<Option<Bound>> {
    let row: Option<Row> = db::query!(
        "SELECT implementation, connection_id, config_json, settings_json FROM event_integration
          WHERE id = {id} AND event_id = {event_id}"
    )
    .select_one_as()
    .await?;
    let Some(row) = row else {
        return Ok(None);
    };
    if row.implementation != crate::integrations::Implementation::GoogleProposalPuller.id() {
        return Ok(None);
    }
    let config: Value = serde_json::from_str(&row.config_json).unwrap_or(Value::Null);
    let text = |key: &str| config.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
    let secret = crate::http::handlers::sphere_connections::secret(sphere_id, row.connection_id)
        .await?
        .ok_or_else(|| laravel::Error::msg("Connection not found."))?;
    Ok(Some(Bound {
        sheet_id: text("sheet_id"),
        form_id: text("form_id"),
        secret,
        settings: ImportSettings::read(&row.settings_json),
    }))
}

async fn token(secret: &[u8]) -> Option<String> {
    let account = match google::account_from_secret(secret) {
        Ok(account) => account,
        Err(error) => {
            tracing::warn!(error = error.0, "Google Forms credentials refused");
            return None;
        }
    };
    match google::access_token(&account, &IMPORT_SCOPES).await {
        Ok(token) => Some(token),
        Err(error) => {
            tracing::warn!(%error, "Google Forms credentials refused");
            None
        }
    }
}

/// Django's `_responses_tab_title`: the spreadsheet's first tab.
async fn tab_title(token: &str, sheet_id: &str) -> String {
    let sheets = google::api_root("sheets");
    let url = format!("{sheets}/v4/spreadsheets/{sheet_id}?fields=sheets.properties.title");
    google::get_json(token, &url, "spreadsheet", 10)
        .await
        .and_then(|meta| crate::integrations::tab_titles(&meta).into_iter().next())
        .unwrap_or_default()
}

async fn values(token: &str, sheet_id: &str, range: &str, what: &str, timeout: i64) -> Vec<Vec<String>> {
    let sheets = google::api_root("sheets");
    let url = format!(
        "{sheets}/v4/spreadsheets/{sheet_id}/values/{}",
        percent::component(range)
    );
    let Some(answer) = google::get_json(token, &url, what, timeout).await else {
        return Vec::new();
    };
    answer.get("values").and_then(Value::as_array).map_or_default(|rows| {
        rows.iter()
            .map(|row| {
                row.as_array()
                    .map_or_default(|cells| cells.iter().map(python_str).collect())
            })
            .collect()
    })
}

/// Python's `str()` of a JSON cell.
fn python_str(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Bool(true) => "True".to_owned(),
        Value::Bool(false) => "False".to_owned(),
        Value::Null => "None".to_owned(),
        other @ (Value::Number(_) | Value::Array(_) | Value::Object(_)) => other.to_string(),
    }
}

/// Django's `_fetch_sheet_headers`: the header row's distinct, non-blank cells.
async fn sheet_headers(token: &str, sheet_id: &str, header_row: i64) -> Vec<String> {
    if header_row < 1 {
        return Vec::new();
    }
    let title = tab_title(token, sheet_id).await;
    if title.is_empty() {
        return Vec::new();
    }
    let rows = values(
        token,
        sheet_id,
        &format!("{title}!{header_row}:{header_row}"),
        "sheet header row",
        10,
    )
    .await;
    let mut headers: Vec<String> = Vec::new();
    for cell in rows.into_iter().next().unwrap_or_default() {
        let cell = cell.trim().to_owned();
        if !cell.is_empty() && !headers.contains(&cell) {
            headers.push(cell);
        }
    }
    headers
}

/// Django's `fetch_headers`.
pub(crate) async fn fetch_headers(bound: &Bound) -> Vec<String> {
    let Some(token) = token(&bound.secret).await else {
        return Vec::new();
    };
    sheet_headers(&token, &bound.sheet_id, bound.settings.header_row).await
}

/// Django's `_source_question`: a Forms API item in the importer's words.
fn source_question(item: &Value) -> Option<SourceQuestion> {
    let title = item.get("title").and_then(Value::as_str).unwrap_or_default();
    let question_item = item.get("questionItem")?;
    if title.is_empty() || question_item.is_null() {
        return None;
    }
    let Some(choice) = question_item
        .get("question")
        .and_then(|question| question.get("choiceQuestion"))
        .filter(|choice| !choice.is_null())
    else {
        return Some(SourceQuestion::text(title));
    };
    let options: Vec<&Value> = choice
        .get("options")
        .and_then(Value::as_array)
        .map_or_default(|listed| listed.iter().collect());
    let is_other = |option: &&Value| option.get("isOther").and_then(Value::as_bool).unwrap_or(false);
    Some(SourceQuestion {
        title: title.to_owned(),
        field_type: "select".to_owned(),
        is_multiple: choice.get("type").and_then(Value::as_str) == Some("CHECKBOX"),
        allow_custom: options.iter().any(is_other),
        options: options
            .iter()
            .filter(|option| !is_other(option))
            .filter_map(|option| option.get("value").and_then(Value::as_str))
            .filter(|value| !value.is_empty())
            .map(str::to_owned)
            .collect(),
    })
}

/// Django's `fetch_questions`: the sheet's columns, each enriched by the form's question of
/// that title; the form alone when the sheet cannot be read.
///
/// # Errors
///
/// Django's `ValueError("Duplicate questions!")`: two form questions share a title but not a type.
pub(crate) async fn fetch_questions(bound: &Bound) -> laravel::Result<Vec<SourceQuestion>> {
    let Some(token) = token(&bound.secret).await else {
        return Ok(Vec::new());
    };
    let forms = google::api_root("forms");
    let Some(form) = google::get_json(&token, &format!("{forms}/v1/forms/{}", bound.form_id), "form", 10).await else {
        return Ok(Vec::new());
    };
    let mut deduped: IndexMap<String, SourceQuestion> = IndexMap::new();
    let items = form.get("items").and_then(Value::as_array).cloned().unwrap_or_default();
    for question in items.iter().filter_map(source_question) {
        match deduped.get_mut(&question.title) {
            None => {
                deduped.insert(question.title.clone(), question);
            }
            Some(existing) => {
                if existing.field_type != question.field_type {
                    return Err(laravel::Error::msg("Duplicate questions!"));
                }
                if existing.field_type == "select" {
                    existing.is_multiple |= question.is_multiple;
                    existing.allow_custom |= question.allow_custom;
                    for option in question.options {
                        if !existing.options.contains(&option) {
                            existing.options.push(option);
                        }
                    }
                }
            }
        }
    }
    let headers = sheet_headers(&token, &bound.sheet_id, bound.settings.header_row).await;
    if headers.is_empty() {
        return Ok(deduped.into_values().collect());
    }
    Ok(headers
        .iter()
        .map(|header| {
            deduped
                .get(header)
                .cloned()
                .unwrap_or_else(|| SourceQuestion::text(header))
        })
        .collect())
}

/// Django's `_disambiguate`: a repeated header gets ` (2)`, ` (3)`, ...
fn disambiguate(titles: Vec<String>) -> Vec<String> {
    let mut seen: IndexMap<String, usize> = IndexMap::new();
    titles
        .into_iter()
        .map(|title| {
            let occurrence = seen.get(&title).copied().unwrap_or(0).saturating_add(1);
            seen.insert(title.clone(), occurrence);
            if occurrence == 1 {
                title
            } else {
                format!("{title} ({occurrence})")
            }
        })
        .collect()
}

/// Django's `fetch_responses`: every row under the header row, keyed by its header.
pub(crate) async fn fetch_responses(bound: &Bound) -> Vec<ImportRow> {
    let Some(token) = token(&bound.secret).await else {
        return Vec::new();
    };
    let title = tab_title(&token, &bound.sheet_id).await;
    if title.is_empty() {
        return Vec::new();
    }
    let rows = values(&token, &bound.sheet_id, &title, "sheet responses", 30).await;
    responses(rows, bound.settings.header_row)
}

/// The rows under `header_row` (1-indexed), keyed by its cells.
pub(crate) fn responses(rows: Vec<Vec<String>>, header_row: i64) -> Vec<ImportRow> {
    let Some(header_index) = usize::try_from(header_row)
        .ok()
        .filter(|row| (1..=rows.len()).contains(row))
    else {
        return Vec::new();
    };
    let mut rows = rows.into_iter().skip(header_index.saturating_sub(1));
    let headers = disambiguate(rows.next().unwrap_or_default());
    rows.map(|cells| {
        ImportRow(
            headers
                .iter()
                .enumerate()
                .map(|(index, header)| (header.clone(), cells.get(index).cloned().unwrap_or_default()))
                .collect(),
        )
    })
    .collect()
}
