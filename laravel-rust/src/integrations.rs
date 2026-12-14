//! Django's integration registry (`IntegrationImplementations`, built in `inits/`): which
//! implementations an event integration can name, what kind each serves, the config each takes
//! (its pydantic `config_model`), and the credential check the panel runs before a save.
//!
//! The check is the only network call made inside a request: it writes nothing, and its answer
//! (and the signature that lets the form save) is what the organiser waits for.

use laravel::http::client;
use laravel::time::ToSpan;
use serde::Serialize;
use serde_json::{Map, Value};
use ts_rs::TS;

use crate::google::{self, Checked, Outcome};

/// Django's `IntegrationKind`, in its declaration order.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub(crate) enum IntegrationKind {
    Import,
    Ticketing,
    Export,
}

impl IntegrationKind {
    /// Its place in Django's declaration order.
    const fn rank(self) -> u8 {
        match self {
            Self::Import => 0,
            Self::Ticketing => 1,
            Self::Export => 2,
        }
    }

    pub(crate) const fn value(self) -> &'static str {
        match self {
            Self::Import => "import",
            Self::Ticketing => "ticketing",
            Self::Export => "export",
        }
    }
}

/// Django's `IntegrationImplementationId`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Implementation {
    GoogleProposalPuller,
    KonwencikSheetPusher,
    SklepKapitularz,
}

pub(crate) const IMPLEMENTATIONS: [Implementation; 3] = [
    Implementation::GoogleProposalPuller,
    Implementation::KonwencikSheetPusher,
    Implementation::SklepKapitularz,
];

/// Google Forms' and Sheets' read scopes (Django's `GOOGLE_SCOPES`).
pub(crate) const IMPORT_SCOPES: [&str; 2] = [
    "https://www.googleapis.com/auth/spreadsheets.readonly",
    "https://www.googleapis.com/auth/forms.body.readonly",
];
/// Django's `SHEETS_WRITE_SCOPES`.
const SHEETS_WRITE_SCOPES: [&str; 1] = ["https://www.googleapis.com/auth/spreadsheets"];
/// Django's `PROBE_EMAIL`: nobody's address.
const PROBE_EMAIL: &str = "integration-check@example.invalid";
const SALT: &str = "ludamus.chronology.integration-check";

impl Implementation {
    pub(crate) fn parse(raw: &str) -> Option<Self> {
        IMPLEMENTATIONS
            .into_iter()
            .find(|implementation| implementation.id() == raw)
    }

    pub(crate) const fn id(self) -> &'static str {
        match self {
            Self::GoogleProposalPuller => "google-proposal-puller",
            Self::KonwencikSheetPusher => "konwencik-sheet-pusher",
            Self::SklepKapitularz => "sklep-kapitularz",
        }
    }

    pub(crate) const fn kind(self) -> IntegrationKind {
        match self {
            Self::GoogleProposalPuller => IntegrationKind::Import,
            Self::KonwencikSheetPusher => IntegrationKind::Export,
            Self::SklepKapitularz => IntegrationKind::Ticketing,
        }
    }

    /// The implementation's pydantic `config_model.model_validate_json`, as the form reports
    /// its errors: `path: message`, one per failure.
    pub(crate) fn config_errors(self, config_json: &str) -> Vec<String> {
        let Ok(Value::Object(config)) = serde_json::from_str::<Value>(config_json) else {
            return vec!["(root): Input should be an object".to_owned()];
        };
        let mut errors = Vec::new();
        let mut text = |field: &str, required: bool| match config.get(field) {
            None if required => errors.push(format!("{field}: Field required")),
            None | Some(Value::String(_)) => {}
            Some(_) => errors.push(format!("{field}: Input should be a valid string")),
        };
        match self {
            Self::GoogleProposalPuller => {
                text("sheet_id", true);
                text("form_id", true);
            }
            Self::KonwencikSheetPusher => {
                text("spreadsheet_id", true);
                text("tab", false);
            }
            Self::SklepKapitularz => {
                text("base_url", true);
                if let Some(Value::String(base_url)) = config.get("base_url")
                    && !base_url.starts_with("https://")
                {
                    errors.push("base_url: Value error, base_url must start with https://".to_owned());
                }
                if config
                    .get("timeout_seconds")
                    .is_some_and(|timeout| timeout_seconds(timeout).is_none())
                {
                    errors.push("timeout_seconds: Input should be a valid integer".to_owned());
                }
            }
        }
        errors
    }

    /// Django's `impl.check(secret, config)`, with the config already valid.
    pub(crate) async fn check(self, secret: &[u8], config: &Map<String, Value>) -> Checked {
        let text = |field: &str| config.get(field).and_then(Value::as_str).unwrap_or_default().to_owned();
        match self {
            Self::GoogleProposalPuller => check_import(secret, &text("sheet_id"), &text("form_id")).await,
            Self::KonwencikSheetPusher => {
                let tab = config
                    .get("tab")
                    .and_then(Value::as_str)
                    .unwrap_or("harmonogram")
                    .to_owned();
                check_export(secret, &text("spreadsheet_id"), &tab).await
            }
            Self::SklepKapitularz => {
                let timeout = config.get("timeout_seconds").and_then(timeout_seconds).unwrap_or(30);
                check_ticketing(secret, &text("base_url"), timeout).await
            }
        }
    }
}

/// pydantic's lax `int`: a whole number, or a string or float that is one.
fn timeout_seconds(value: &Value) -> Option<i64> {
    match value {
        Value::Number(number) => number.as_i64().or_else(|| {
            number
                .as_f64()
                .filter(|float| float.fract() == 0.0)
                .and_then(|float| format!("{float:.0}").parse().ok())
        }),
        Value::String(text) => text.trim().parse().ok(),
        Value::Bool(flag) => Some(i64::from(*flag)),
        Value::Null | Value::Array(_) | Value::Object(_) => None,
    }
}

async fn token(secret: &[u8], scopes: &[&str]) -> Result<String, Checked> {
    let account = google::account_from_secret(secret).map_err(|error| Checked::failed(Outcome::AuthFailed, error.0))?;
    google::access_token(&account, scopes).await.map_err(|error| {
        Checked::failed(
            Outcome::AuthFailed,
            format!("Invalid service-account credentials: {error}"),
        )
    })
}

/// Django's `GoogleDocsProposalImporter.check`: the spreadsheet, then the form.
async fn check_import(secret: &[u8], sheet_id: &str, form_id: &str) -> Checked {
    let token = match token(secret, &IMPORT_SCOPES).await {
        Ok(token) => token,
        Err(refused) => return refused,
    };
    let sheets = google::api_root("sheets");
    let sheet = google::probe_get(
        &token,
        &format!("{sheets}/v4/spreadsheets/{sheet_id}/values/A1:Z1"),
        "spreadsheet",
    )
    .await;
    if sheet.outcome != Outcome::Ok {
        return sheet;
    }
    let forms = google::api_root("forms");
    google::probe_get(&token, &format!("{forms}/v1/forms/{form_id}"), "form").await
}

/// Django's `KonwencikSheetExporter.check`: a no-op write proves editor access, then the tab.
async fn check_export(secret: &[u8], spreadsheet_id: &str, tab: &str) -> Checked {
    let token = match token(secret, &SHEETS_WRITE_SCOPES).await {
        Ok(token) => token,
        Err(refused) => return refused,
    };
    let sheets = google::api_root("sheets");
    let noop = serde_json::json!({"requests": [{"deleteDeveloperMetadata": {
        "dataFilter": {"developerMetadataLookup": {"metadataKey": "ludamus-check"}}
    }}]});
    let write = match client::post(format!("{sheets}/v4/spreadsheets/{spreadsheet_id}:batchUpdate"))
        .timeout(10.seconds())
        .token(&token)
        .json(&noop)
        .await
    {
        Ok(answer) => google::probe_result(answer.status().as_u16(), &answer.text(), "spreadsheet"),
        Err(error) => google::probe_failed(&error, "spreadsheet"),
    };
    if write.outcome == Outcome::Forbidden {
        return Checked::failed(
            Outcome::Forbidden,
            format!(
                "Share the spreadsheet as an editor with the service-account address: {}",
                write.hint
            ),
        );
    }
    if write.outcome != Outcome::Ok {
        return write;
    }
    let Some(meta) = google::get_json(
        &token,
        &format!("{sheets}/v4/spreadsheets/{spreadsheet_id}?fields=sheets.properties.title"),
        "spreadsheet",
        10,
    )
    .await
    else {
        return Checked::failed(Outcome::AuthFailed, "Spreadsheet read failed.");
    };
    let titles = tab_titles(&meta);
    let missing = if tab.is_empty() {
        titles
            .first()
            .is_none_or(String::is_empty)
            .then(|| "Spreadsheet has no sheet tab to write into.".to_owned())
    } else {
        (!titles.iter().any(|title| title == tab)).then(|| format!("Spreadsheet has no tab named \"{tab}\"."))
    };
    missing.map_or_else(Checked::passed, |reason| {
        Checked::failed(
            Outcome::NotFound,
            format!(
                "{reason} Tabs found: {}.",
                if titles.is_empty() {
                    "none".to_owned()
                } else {
                    titles.join(", ")
                }
            ),
        )
    })
}

/// The titles of a spreadsheet's tabs, from `?fields=sheets.properties.title`.
pub(crate) fn tab_titles(meta: &Value) -> Vec<String> {
    meta.get("sheets")
        .and_then(Value::as_array)
        .map_or_else(Vec::new, |sheets| {
            sheets
                .iter()
                .filter_map(|sheet| sheet.pointer("/properties/title").and_then(Value::as_str))
                .map(str::to_owned)
                .collect()
        })
}

/// Django's `SklepKapitularzIntegration.check`: nobody's membership count, read for real.
async fn check_ticketing(secret: &[u8], base_url: &str, timeout: i64) -> Checked {
    const WHAT: &str = "membership endpoint";
    if secret.is_empty() {
        return Checked::failed(Outcome::AuthFailed, "Connection has no secret.");
    }
    let url = format!(
        "{base_url}{}email={}",
        if base_url.contains('?') { '&' } else { '?' },
        google::quote(PROBE_EMAIL)
    );
    let answer = match client::get(url)
        .timeout(timeout.max(1).seconds())
        .header("authorization", format!("Token {}", String::from_utf8_lossy(secret)))
        .await
    {
        Ok(answer) => answer,
        Err(error) => return google::probe_failed(&error, WHAT),
    };
    let body = answer.text().into_owned();
    let result = google::probe_result(answer.status().as_u16(), &body, WHAT);
    if result.outcome != Outcome::Ok {
        return result;
    }
    match serde_json::from_str::<Value>(&body) {
        Ok(Value::Object(fields))
            if fields
                .get("membership_count")
                .is_none_or(|count| timeout_seconds(count).is_some()) =>
        {
            result
        }
        Ok(_) | Err(_) => Checked::failed(
            Outcome::NotFound,
            "Membership endpoint did not answer with a count: the body is not a JSON object with an integer membership_count",
        ),
    }
}

/// Django's `integration_signature`: proof that a server-run check passed for this connection
/// and this config, keyed with `SECRET_KEY` so a client cannot mint one.
pub(crate) fn signature(connection_id: i64, config_json: &str, secret_key: &str) -> String {
    let canonical = serde_json::from_str::<Value>(config_json).map_or_else(
        |_unparsed| String::new(),
        |value| crate::mcp::json::compact(&sorted(value)),
    );
    crate::django_session::salted_hmac(SALT, format!("{connection_id}:{canonical}").as_bytes(), secret_key).map_or_else(
        String::new,
        |mac| {
            mac.iter().fold(String::new(), |mut hex, byte| {
                use std::fmt::Write as _;
                write!(hex, "{byte:02x}").unwrap_or_default();
                hex
            })
        },
    )
}

/// `sort_keys=True`: serde keeps a map's keys in the order they were read.
fn sorted(value: Value) -> Value {
    match value {
        Value::Object(map) => {
            let mut entries: Vec<(String, Value)> = map.into_iter().collect();
            entries.sort_by(|left, right| left.0.cmp(&right.0));
            Value::Object(entries.into_iter().map(|(key, item)| (key, sorted(item))).collect())
        }
        Value::Array(items) => Value::Array(items.into_iter().map(sorted).collect()),
        scalar @ (Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_)) => scalar,
    }
}

/// Django's `_build_implementation_choices`: by kind, then id, labelled `Kind — id`.
pub(crate) fn choices(kind: Option<IntegrationKind>) -> Vec<(String, String)> {
    let mut implementations: Vec<Implementation> = IMPLEMENTATIONS
        .into_iter()
        .filter(|implementation| kind.is_none_or(|kind| implementation.kind() == kind))
        .collect();
    implementations.sort_by_key(|implementation| (implementation.kind().rank(), implementation.id()));
    implementations
        .into_iter()
        .map(|implementation| {
            let value = implementation.kind().value();
            let capitalized: String = value
                .chars()
                .take(1)
                .flat_map(char::to_uppercase)
                .chain(value.chars().skip(1))
                .collect();
            (
                implementation.id().to_owned(),
                format!("{capitalized} — {}", implementation.id()),
            )
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_signature_is_djangos() {
        // salted_hmac("ludamus.chronology.integration-check", "7:{\"a\":1,\"b\":\"\\u0142\"}",
        // secret="s3cret", algorithm="sha256").hexdigest(), from Django's shell.
        assert_eq!(
            signature(7, r#"{"b": "ł", "a": 1}"#, "s3cret"),
            "28ac3e23c1ff09a5b1155d60a5c559fc14ea00f5005117b1a3d559bb04bfcd9c"
        );
    }

    #[test]
    fn configs_fail_as_pydantic_says() {
        assert_eq!(
            Implementation::GoogleProposalPuller.config_errors("{}"),
            vec!["sheet_id: Field required", "form_id: Field required"]
        );
        assert_eq!(
            Implementation::SklepKapitularz.config_errors(r#"{"base_url": "http://x", "timeout_seconds": "a"}"#),
            vec![
                "base_url: Value error, base_url must start with https://",
                "timeout_seconds: Input should be a valid integer"
            ]
        );
        assert_eq!(
            Implementation::KonwencikSheetPusher.config_errors(r#"{"spreadsheet_id": "s"}"#),
            Vec::<String>::new()
        );
        assert_eq!(
            choices(None).into_iter().map(|(_, label)| label).collect::<Vec<_>>(),
            vec![
                "Import — google-proposal-puller",
                "Ticketing — sklep-kapitularz",
                "Export — konwencik-sheet-pusher"
            ]
        );
    }
}
