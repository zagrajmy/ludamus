//! The event settings' Integrations tab (Django's `EventIntegrationSettingsPageView`) and its
//! create, edit, delete and check views (`event/panel/views/integrations.py`). An integration
//! names an implementation from the registry, a connection of the current sphere and a JSON
//! config; a save needs a passing check for the connection and config it saves, unless neither
//! changed. Every id is read within the current event or sphere.

use crate::write;
use laravel::db;
use laravel::http::{Json, Redirect};
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::validation::InvalidInput;
use serde::Serialize;
use serde_json::Value;
use ts_rs::TS;

use crate::http::handlers::sphere_connections;
use crate::http::panel::{Panel, panel};
use crate::integrations::{self, Implementation, IntegrationKind};

const DISPLAY_NAME_MAX_LENGTH: usize = 255;

/// Django's `EventIntegrationDTO`, as the list and the form show it.
#[derive(Serialize, TS, db::FromRow)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct EventIntegration {
    pub(crate) id: i64,
    pub(crate) kind: String,
    pub(crate) implementation: String,
    pub(crate) connection_id: i64,
    pub(crate) connection_display_name: String,
    pub(crate) display_name: String,
    pub(crate) config_json: String,
}

/// One option of a select.
#[derive(Serialize, TS)]
#[ts(export, rename = "IntegrationChoice")]
pub(crate) struct Choice {
    value: String,
    label: String,
}

/// The integration form's choices.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct IntegrationFormOptions {
    implementations: Vec<Choice>,
    connections: Vec<Choice>,
}

/// Django's `EventIntegrationsRepository.list_for_event`, ordered as its model is.
pub(crate) async fn list_for_event(
    event_id: i64,
    kind: Option<IntegrationKind>,
) -> laravel::Result<Vec<EventIntegration>> {
    let kind = kind.map_or("", IntegrationKind::value);
    db::query!(
        "SELECT i.id, i.kind, i.implementation, i.connection_id, c.display_name AS connection_display_name,
                i.display_name, i.config_json
           FROM event_integration i JOIN connection c ON c.id = i.connection_id
          WHERE i.event_id = {event_id} AND ({kind} = '' OR i.kind = {kind})
          ORDER BY i.kind, i.display_name, i.id"
    )
    .select_as()
    .await
}

/// Django's `EventIntegrationsRepository.get`.
pub(crate) async fn find(event_id: i64, id: i64) -> laravel::Result<Option<EventIntegration>> {
    db::query!(
        "SELECT i.id, i.kind, i.implementation, i.connection_id, c.display_name AS connection_display_name,
                i.display_name, i.config_json
           FROM event_integration i JOIN connection c ON c.id = i.connection_id
          WHERE i.event_id = {event_id} AND i.id = {id}"
    )
    .select_one_as()
    .await
}

fn settings_url(panel: &Panel) -> String {
    format!("/panel/event/{}/settings/integrations/", panel.event.slug)
}

fn not_found(panel: &Panel) -> laravel::Result<Response> {
    inertia::flash("error", panel.context.locale.t("Integration not found."))?;
    Ok(Redirect::to(settings_url(panel)).into_response())
}

pub(crate) async fn index(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let integrations = list_for_event(panel.event.id, None).await?;
    panel.set_title("Integrations");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/Integrations", props! { shell, chrome, integrations }).into_response())
}

async fn options(panel: &Panel, kind: Option<IntegrationKind>) -> laravel::Result<IntegrationFormOptions> {
    let connections = sphere_connections::list(panel.context.sphere.id).await?;
    Ok(IntegrationFormOptions {
        implementations: integrations::choices(kind)
            .into_iter()
            .map(|(value, label)| Choice { value, label })
            .collect(),
        connections: connections
            .into_iter()
            .map(|connection| Choice {
                value: connection.id.to_string(),
                label: connection.display_name,
            })
            .collect(),
    })
}

async fn form_page(panel: &Panel, integration: Option<EventIntegration>) -> laravel::Result<Response> {
    let kind = integration
        .as_ref()
        .and_then(|integration| Implementation::parse(&integration.implementation))
        .map(Implementation::kind);
    let options = options(panel, kind).await?;
    panel.set_title(if integration.is_some() {
        "Edit integration"
    } else {
        "New integration"
    });
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/IntegrationForm", props! { shell, chrome, integration, options }).into_response())
}

pub(crate) async fn create(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    form_page(&panel, None).await
}

pub(crate) async fn edit(Params((slug, id)): Params<(String, i64)>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    match find(panel.event.id, id).await? {
        Some(integration) => form_page(&panel, Some(integration)).await,
        None => not_found(&panel),
    }
}

pub(crate) async fn confirm_delete(
    Params((slug, id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let Some(integration) = find(panel.event.id, id).await? else {
        return not_found(&panel);
    };
    panel.set_title("Delete integration");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/IntegrationDelete", props! { shell, chrome, integration }).into_response())
}

#[laravel::input]
pub(crate) struct IntegrationInput {
    display_name: Option<String>,
    implementation: Option<String>,
    connection: Option<String>,
    config_json: Option<String>,
    last_ok_signature: Option<String>,
}

/// A clean form: what Django's `EventIntegrationForm.cleaned_data` carries.
struct Cleaned {
    display_name: String,
    implementation: Implementation,
    connection_id: i64,
    config_json: String,
}

/// Django's `clean_config_json` and the implementation's config model: a JSON object the model
/// takes.
fn config_problems(
    panel: &Panel,
    implementation: Option<Implementation>,
    config_json: &str,
    errors: &mut InvalidInput,
) {
    let t = |msgid: &str| panel.context.locale.t(msgid);
    match serde_json::from_str::<Value>(config_json) {
        Err(error) => {
            errors.add(
                "config_json",
                t("Not valid JSON: %(error)s").replace("%(error)s", &python_json_error(&error)),
            );
        }
        Ok(Value::Object(_)) => {
            let problems =
                implementation.map_or_else(Vec::new, |implementation| implementation.config_errors(config_json));
            for problem in problems {
                errors.add("config_json", problem);
            }
        }
        Ok(_) => {
            errors.add("config_json", t("Configuration must be a JSON object."));
        }
    }
}

/// Django's `ChoiceField` over the implementations a new integration may name (any), or the
/// one an existing integration keeps.
fn chosen_implementation(
    panel: &Panel,
    raw: &str,
    locked: Option<Implementation>,
    errors: &mut InvalidInput,
) -> Option<Implementation> {
    let implementation = Implementation::parse(raw)
        .filter(|implementation| locked.is_none_or(|locked| locked.kind() == implementation.kind()));
    if raw.is_empty() {
        errors.add("implementation", panel.context.locale.t("This field is required."));
    } else if implementation.is_none() {
        errors.add(
            "implementation",
            panel
                .context
                .locale
                .t("Select a valid choice. %(value)s is not one of the available choices.")
                .replace("%(value)s", raw),
        );
    }
    implementation
}

/// Django's `ChoiceField` over the sphere's connections.
async fn chosen_connection(panel: &Panel, raw: &str, errors: &mut InvalidInput) -> laravel::Result<Option<i64>> {
    let connections = sphere_connections::list(panel.context.sphere.id).await?;
    let connection_id = raw
        .parse::<i64>()
        .ok()
        .filter(|id| connections.iter().any(|connection| connection.id == *id));
    if raw.is_empty() {
        errors.add("connection", panel.context.locale.t("This field is required."));
    } else if connection_id.is_none() {
        errors.add(
            "connection",
            panel
                .context
                .locale
                .t("Select a valid choice. %(value)s is not one of the available choices.")
                .replace("%(value)s", raw),
        );
    }
    Ok(connection_id)
}

/// Django's `_enforce_unique_display_name`: one name per kind in the event.
async fn name_taken(
    event_id: i64,
    kind: IntegrationKind,
    display_name: &str,
    existing: Option<&EventIntegration>,
) -> laravel::Result<bool> {
    Ok(list_for_event(event_id, Some(kind)).await?.into_iter().any(|other| {
        other.display_name == display_name && Some(other.id) != existing.map(|integration| integration.id)
    }))
}

/// Django's `_enforce_check_signature`: the signature a passing check handed out, for this
/// connection and config.
fn signed(connection_id: i64, config_json: &str, provided: &str) -> bool {
    let secret_key = laravel::config()
        .section::<crate::django_session::Django>()
        .secret_key
        .clone();
    let expected = integrations::signature(connection_id, config_json, &secret_key);
    constant_time_eq(provided.trim().as_bytes(), expected.as_bytes())
}

/// Django's `EventIntegrationForm.clean`, with the field checks it runs before: the display name
/// unique per kind in the event, the implementation known, the connection the sphere's, the
/// config a JSON object the implementation's model takes, and a passing check's signature
/// unless the connection and config are what the integration already had.
async fn clean(
    panel: &Panel,
    input: IntegrationInput,
    existing: Option<&EventIntegration>,
) -> laravel::Result<Cleaned> {
    let t = |msgid: &str| panel.context.locale.t(msgid);
    let mut errors = InvalidInput::new();
    let display_name = input.display_name.as_deref().unwrap_or_default().trim().to_owned();
    if display_name.is_empty() {
        errors.add("display_name", t("This field is required."));
    } else if display_name.chars().count() > DISPLAY_NAME_MAX_LENGTH {
        errors.add("display_name", t("Ensure this value has at most 255 characters."));
    }
    // NOTE: Django disables the field on edit, so the stored implementation wins over the post.
    let locked = existing.and_then(|integration| Implementation::parse(&integration.implementation));
    let raw_implementation = existing
        .map(|integration| integration.implementation.as_str())
        .or(input.implementation.as_deref())
        .unwrap_or_default();
    let implementation = chosen_implementation(panel, raw_implementation, locked, &mut errors);
    let connection_id = chosen_connection(
        panel,
        input.connection.as_deref().unwrap_or_default().trim(),
        &mut errors,
    )
    .await?;
    let config_json = input.config_json.unwrap_or_else(|| "{}".to_owned());
    config_problems(panel, implementation, &config_json, &mut errors);
    if let Some(kind) = locked.or(implementation).map(Implementation::kind)
        && !display_name.is_empty()
        && name_taken(panel.event.id, kind, &display_name, existing).await?
    {
        errors.add(
            "display_name",
            t("An integration with this name already exists for this kind."),
        );
    }
    let (Some(implementation), Some(connection_id), true) = (implementation, connection_id, errors.is_empty()) else {
        return Err(errors.into());
    };
    let unchanged = existing.is_some_and(|integration| {
        integration.connection_id == connection_id && integration.config_json == config_json
    });
    if !unchanged
        && !signed(
            connection_id,
            &config_json,
            input.last_ok_signature.as_deref().unwrap_or_default(),
        )
    {
        errors.add(
            "__all__",
            t("Run \"Check integration\" against the current connection and configuration before saving."),
        );
        return Err(errors.into());
    }
    Ok(Cleaned {
        display_name,
        implementation,
        connection_id,
        config_json,
    })
}

fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    left.len() == right.len()
        && left
            .iter()
            .zip(right)
            .fold(0u8, |difference, (a, b)| difference | (a ^ b))
            == 0
}

/// Python's `JSONDecodeError` text for where the parse stopped.
fn python_json_error(error: &serde_json::Error) -> String {
    format!(
        "Expecting value: line {} column {} (char {})",
        error.line(),
        error.column(),
        error.column().saturating_sub(1)
    )
}

pub(crate) async fn store(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let cleaned = clean(&panel, request.parse()?, None).await?;
    let event_id = panel.event.id;
    let (kind, implementation, display_name, config_json, connection_id) = (
        cleaned.implementation.kind().value(),
        cleaned.implementation.id(),
        cleaned.display_name.as_str(),
        cleaned.config_json.as_str(),
        cleaned.connection_id,
    );
    let id = write::transaction(async |_| {
        db::query!(
            "INSERT INTO event_integration (kind, implementation, display_name, config_json, connection_id, event_id,
                                            settings_json, questions_snapshot_json, last_run_json)
             VALUES ({kind}, {implementation}, {display_name}, {config_json}, {connection_id}, {event_id}, '{{}}', '[]', '{{}}')
             RETURNING id"
        )
        .insert_returning_id()
        .await
    })
    .await?;
    tracing::info!(event_id, integration_id = id, implementation, "integration created");
    inertia::flash("success", panel.context.locale.t("Integration created."))?;
    Ok(Redirect::to(settings_url(&panel)).into_response())
}

pub(crate) async fn update(Params((slug, id)): Params<(String, i64)>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let event_id = panel.event.id;
    let Some(existing) = find(event_id, id).await? else {
        return not_found(&panel);
    };
    let cleaned = clean(&panel, request.parse()?, Some(&existing)).await?;
    let (display_name, config_json, connection_id) = (
        cleaned.display_name.as_str(),
        cleaned.config_json.as_str(),
        cleaned.connection_id,
    );
    write::transaction(async |_| {
        db::query!(
            "UPDATE event_integration SET display_name = {display_name}, connection_id = {connection_id},
                    config_json = {config_json}
              WHERE id = {id} AND event_id = {event_id}"
        )
        .update()
        .await
    })
    .await?;
    tracing::info!(event_id, integration_id = id, "integration updated");
    inertia::flash("success", panel.context.locale.t("Integration updated."))?;
    Ok(Redirect::to(settings_url(&panel)).into_response())
}

pub(crate) async fn destroy(Params((slug, id)): Params<(String, i64)>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let event_id = panel.event.id;
    if find(event_id, id).await?.is_none() {
        return not_found(&panel);
    }
    write::transaction(async |_| {
        db::query!("DELETE FROM import_log_entry WHERE integration_id = {id}")
            .delete()
            .await?;
        db::query!("DELETE FROM event_integration WHERE id = {id} AND event_id = {event_id}")
            .delete()
            .await
    })
    .await?;
    tracing::info!(event_id, integration_id = id, "integration deleted");
    inertia::flash("success", panel.context.locale.t("Integration deleted."))?;
    Ok(Redirect::to(settings_url(&panel)).into_response())
}

/// Django's `_check_result.html`: whether the check passed, the hint, and the signature the
/// form sends back to save.
#[derive(Serialize, TS)]
#[ts(export)]
pub(crate) struct CheckAnswer {
    passed: bool,
    hint: String,
    signature: String,
}

fn answer(passed: bool, hint: String, signature: String) -> Response {
    Json(CheckAnswer {
        passed,
        hint,
        signature,
    })
    .into_response()
}

/// Django's `IntegrationCheckActionView`: the implementation's check against the connection's
/// secret, answered in place.
pub(crate) async fn check(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let input: IntegrationInput = request.parse()?;
    let t = |msgid: &str| panel.context.locale.t(msgid);
    let raw_implementation = input.implementation.as_deref().unwrap_or_default().trim();
    let raw_connection = input.connection.as_deref().unwrap_or_default().trim();
    if raw_implementation.is_empty() || raw_connection.is_empty() {
        return Ok(answer(
            false,
            t("Pick an implementation and a connection before running the check."),
            String::new(),
        ));
    }
    let Some(implementation) = Implementation::parse(raw_implementation) else {
        return Ok(answer(
            false,
            t("Unknown implementation: %(id)s").replace("%(id)s", raw_implementation),
            String::new(),
        ));
    };
    let Ok(connection_id) = raw_connection.parse::<i64>() else {
        return Ok((StatusCode::BAD_REQUEST, "Bad connection id").into_response());
    };
    let config_json = input.config_json.unwrap_or_else(|| "{}".to_owned());
    let config = match serde_json::from_str::<Value>(&config_json) {
        Err(error) => return Ok(answer(false, python_json_error(&error), String::new())),
        Ok(Value::Object(config)) => config,
        Ok(_) => return Ok(answer(false, t("Configuration must be a JSON object."), String::new())),
    };
    let problems = implementation.config_errors(&config_json);
    if !problems.is_empty() {
        return Ok(answer(
            false,
            format!("Invalid config: {}", problems.join("; ")),
            String::new(),
        ));
    }
    let event_id = panel.event.id;
    let sphere_id = panel.context.sphere.id;
    let secret = match sphere_connections::secret(sphere_id, connection_id).await {
        Ok(Some(secret)) => secret,
        Ok(None) => return Ok(answer(false, "Connection not found.".to_owned(), String::new())),
        Err(error) => return Ok(answer(false, error.to_string(), String::new())),
    };
    let result = implementation.check(&secret, &config).await;
    let passed = result.outcome == crate::google::Outcome::Ok;
    tracing::info!(
        event_id,
        connection_id,
        implementation = implementation.id(),
        passed,
        "integration checked"
    );
    let signature = if passed {
        let secret_key = laravel::config()
            .section::<crate::django_session::Django>()
            .secret_key
            .clone();
        integrations::signature(connection_id, &config_json, &secret_key)
    } else {
        String::new()
    };
    Ok(answer(passed, result.hint, signature))
}
