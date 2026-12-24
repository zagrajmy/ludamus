//! The sphere panel's import connections (Django's `ConnectionsPageView` and its create, edit
//! and delete pages): a named, encrypted secret an event integration speaks through. Every id is
//! looked up within the current sphere; the secret is sealed with `CREDENTIALS_ENCRYPTION_KEY`
//! and never sent back to the browser.

use crate::http::forms::checked;
use crate::write;
use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::validation::InvalidInput;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Context;
use crate::http::handlers::sphere_settings::refusal;
use crate::http::panel::SpherePanel;
use crate::http::shell::{set_title, shell};

const LIST_URL: &str = "/multiverse/panel/connections/";
const DISPLAY_NAME_MAX_LENGTH: usize = 255;

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "PanelConnection")]
pub(crate) struct ConnectionRow {
    pub(crate) id: i64,
    pub(crate) display_name: String,
    pub(crate) has_secret: bool,
}

#[derive(db::FromRow)]
struct Stored {
    id: i64,
    display_name: String,
    secret: Vec<u8>,
}

impl From<Stored> for ConnectionRow {
    fn from(stored: Stored) -> Self {
        Self {
            id: stored.id,
            display_name: stored.display_name,
            has_secret: !stored.secret.is_empty(),
        }
    }
}

/// Django's `ConnectionsRepository.list_for_sphere`.
pub(crate) async fn list(sphere_id: i64) -> laravel::Result<Vec<ConnectionRow>> {
    let rows: Vec<Stored> = db::query!(
        "SELECT id, display_name, secret FROM connection WHERE sphere_id = {sphere_id} ORDER BY display_name, id"
    )
    .select_as()
    .await?;
    Ok(rows.into_iter().map(ConnectionRow::from).collect())
}

/// Django's `ConnectionsRepository.get`.
pub(crate) async fn find(sphere_id: i64, id: i64) -> laravel::Result<Option<ConnectionRow>> {
    let row: Option<Stored> =
        db::query!("SELECT id, display_name, secret FROM connection WHERE id = {id} AND sphere_id = {sphere_id}")
            .select_one_as()
            .await?;
    Ok(row.map(ConnectionRow::from))
}

/// Django's `ConnectionsRepository.read_secret`, opened: `None` when the connection is not the
/// sphere's, empty when it has no secret.
///
/// # Errors
///
/// Returns why the stored token does not open under `CREDENTIALS_ENCRYPTION_KEY`.
pub(crate) async fn secret(sphere_id: i64, id: i64) -> laravel::Result<Option<Vec<u8>>> {
    let row: Option<Stored> =
        db::query!("SELECT id, display_name, secret FROM connection WHERE id = {id} AND sphere_id = {sphere_id}")
            .select_one_as()
            .await?;
    let Some(row) = row else {
        return Ok(None);
    };
    if row.secret.is_empty() {
        return Ok(Some(Vec::new()));
    }
    crate::credentials::open(&row.secret)
        .map(Some)
        .map_err(|error| laravel::Error::msg(error.to_string()))
}

fn not_found(context: &Context) -> laravel::Result<Response> {
    inertia::flash("error", context.locale.t("Connection not found."))?;
    Ok(Redirect::to(LIST_URL.to_owned()).into_response())
}

pub(crate) async fn index(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if let Some(response) = refusal(&context, &request, false)? {
        return Ok(response);
    }
    let connections = list(context.sphere.id).await?;
    set_title(&context, &context.locale.t("Import connections"), true);
    let shell = shell(&context).await?;
    let chrome = SpherePanel { context }.chrome().await?;
    Ok(inertia::render("SphereConnections", props! { shell, chrome, connections }).into_response())
}

async fn form_page(context: Context, connection: Option<ConnectionRow>) -> laravel::Result<Response> {
    let title = if connection.is_some() {
        "Edit connection"
    } else {
        "New connection"
    };
    set_title(&context, &context.locale.t(title), true);
    let shell = shell(&context).await?;
    let chrome = SpherePanel { context }.chrome().await?;
    Ok(inertia::render("SphereConnectionForm", props! { shell, chrome, connection }).into_response())
}

pub(crate) async fn create(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if let Some(response) = refusal(&context, &request, false)? {
        return Ok(response);
    }
    form_page(context, None).await
}

pub(crate) async fn edit(Params(id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if let Some(response) = refusal(&context, &request, false)? {
        return Ok(response);
    }
    match find(context.sphere.id, id).await? {
        Some(connection) => form_page(context, Some(connection)).await,
        None => not_found(&context),
    }
}

pub(crate) async fn confirm_delete(Params(id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if let Some(response) = refusal(&context, &request, false)? {
        return Ok(response);
    }
    let Some(connection) = find(context.sphere.id, id).await? else {
        return not_found(&context);
    };
    set_title(&context, &context.locale.t("Delete connection"), true);
    let shell = shell(&context).await?;
    let chrome = SpherePanel { context }.chrome().await?;
    Ok(inertia::render("SphereConnectionDelete", props! { shell, chrome, connection }).into_response())
}

#[laravel::input]
pub(crate) struct ConnectionInput {
    display_name: Option<String>,
    replace_secret: Option<String>,
    secret: Option<String>,
}

/// Django's `ConnectionForm`: a stripped display name; the secret is required on create, and on
/// edit only when "Replace secret" is ticked. `None` keeps the stored secret.
fn clean(context: &Context, input: ConnectionInput, creating: bool) -> laravel::Result<(String, Option<String>)> {
    let display_name = input.display_name.unwrap_or_default().trim().to_owned();
    let replace = creating || checked(input.replace_secret.as_deref());
    let secret = input.secret.unwrap_or_default();
    let mut errors = InvalidInput::new();
    if display_name.is_empty() {
        errors.add("display_name", context.locale.t("This field is required."));
    } else if display_name.chars().count() > DISPLAY_NAME_MAX_LENGTH {
        errors.add(
            "display_name",
            context.locale.t("Ensure this value has at most 255 characters."),
        );
    }
    if creating && secret.is_empty() {
        errors.add("secret", context.locale.t("This field is required."));
    } else if replace && secret.trim().is_empty() {
        errors.add("secret", context.locale.t("Secret is required when replacing."));
    }
    if !errors.is_empty() {
        return Err(errors.into());
    }
    Ok((display_name, replace.then_some(secret)))
}

fn duplicate(context: &Context) -> laravel::Error {
    let mut errors = InvalidInput::new();
    errors.add(
        "display_name",
        context.locale.t("A connection with this display name already exists."),
    );
    errors.into()
}

fn sealed(secret: &str) -> laravel::Result<Vec<u8>> {
    crate::credentials::seal(secret.as_bytes()).map_err(|error| laravel::Error::msg(error.to_string()))
}

async fn name_taken(sphere_id: i64, display_name: &str, except: i64) -> laravel::Result<bool> {
    let count = db::query!(
        "SELECT COUNT(*) FROM connection WHERE sphere_id = {sphere_id} AND display_name = {display_name} AND id <> {except}"
    )
    .scalar::<i64>()
    .await?;
    Ok(count.unwrap_or(0) > 0)
}

/// Django's `ConnectionsService.create`: the row and its sealed secret in one transaction.
/// `None` when the sphere already has a connection of that name.
pub(crate) async fn insert(sphere_id: i64, display_name: &str, secret: &str) -> laravel::Result<Option<i64>> {
    let blob = sealed(secret)?;
    write::transaction(async |_| {
        if name_taken(sphere_id, display_name, 0).await? {
            return Ok(None);
        }
        db::query!(
            "INSERT INTO connection (display_name, sphere_id, secret)
             VALUES ({display_name}, {sphere_id}, {blob}) RETURNING id"
        )
        .insert_returning_id()
        .await
    })
    .await
}

/// What an update came to.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Updated {
    Done,
    NotFound,
    Duplicate,
}

/// Django's `ConnectionsService.update`, scoped to the sphere.
pub(crate) async fn rewrite(
    sphere_id: i64,
    id: i64,
    display_name: &str,
    secret: Option<&str>,
) -> laravel::Result<Updated> {
    let blob = secret.map(sealed).transpose()?;
    write::transaction(async |_| {
        if find(sphere_id, id).await?.is_none() {
            return Ok(Updated::NotFound);
        }
        if name_taken(sphere_id, display_name, id).await? {
            return Ok(Updated::Duplicate);
        }
        db::query!("UPDATE connection SET display_name = {display_name} WHERE id = {id} AND sphere_id = {sphere_id}")
            .update()
            .await?;
        if let Some(blob) = &blob {
            db::query!("UPDATE connection SET secret = {blob} WHERE id = {id} AND sphere_id = {sphere_id}")
                .update()
                .await?;
        }
        Ok(Updated::Done)
    })
    .await
}

/// What a delete came to: Django's `ConnectionInUseError` when an event integration uses it.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Removed {
    Done,
    NotFound,
    InUse,
}

/// Django's `ConnectionsRepository.delete`, scoped to the sphere (`on_delete=PROTECT`).
pub(crate) async fn remove(sphere_id: i64, id: i64) -> laravel::Result<Removed> {
    write::transaction(async |_| {
        if find(sphere_id, id).await?.is_none() {
            return Ok(Removed::NotFound);
        }
        let used = db::query!("SELECT COUNT(*) FROM event_integration WHERE connection_id = {id}")
            .scalar::<i64>()
            .await?
            .unwrap_or(0);
        if used > 0 {
            return Ok(Removed::InUse);
        }
        db::query!("DELETE FROM connection WHERE id = {id} AND sphere_id = {sphere_id}")
            .delete()
            .await?;
        Ok(Removed::Done)
    })
    .await
}

pub(crate) async fn store(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if let Some(response) = refusal(&context, &request, true)? {
        return Ok(response);
    }
    let (display_name, secret) = clean(&context, request.parse()?, true)?;
    let sphere_id = context.sphere.id;
    let Some(id) = insert(sphere_id, &display_name, secret.as_deref().unwrap_or_default()).await? else {
        return Err(duplicate(&context));
    };
    crate::note!(sphere_id, connection_id = id, "connection created");
    inertia::flash("success", context.locale.t("Connection created successfully."))?;
    Ok(Redirect::to(LIST_URL.to_owned()).into_response())
}

pub(crate) async fn update(Params(id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if let Some(response) = refusal(&context, &request, true)? {
        return Ok(response);
    }
    let sphere_id = context.sphere.id;
    if find(sphere_id, id).await?.is_none() {
        return not_found(&context);
    }
    let (display_name, secret) = clean(&context, request.parse()?, false)?;
    match rewrite(sphere_id, id, &display_name, secret.as_deref()).await? {
        Updated::NotFound => return not_found(&context),
        Updated::Duplicate => return Err(duplicate(&context)),
        Updated::Done => {}
    }
    crate::note!(
        sphere_id,
        connection_id = id,
        secret_replaced = secret.is_some(),
        "connection updated"
    );
    inertia::flash("success", context.locale.t("Connection updated successfully."))?;
    Ok(Redirect::to(LIST_URL.to_owned()).into_response())
}

pub(crate) async fn destroy(Params(id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if let Some(response) = refusal(&context, &request, true)? {
        return Ok(response);
    }
    let sphere_id = context.sphere.id;
    match remove(sphere_id, id).await? {
        Removed::NotFound => return not_found(&context),
        Removed::InUse => {
            crate::note!(sphere_id, connection_id = id, "connection kept: an integration uses it");
            inertia::flash(
                "error",
                context
                    .locale
                    .t("This connection is used by an event integration and cannot be deleted."),
            )?;
            return Ok(Redirect::to(LIST_URL.to_owned()).into_response());
        }
        Removed::Done => {}
    }
    crate::note!(sphere_id, connection_id = id, "connection deleted");
    inertia::flash("success", context.locale.t("Connection deleted successfully."))?;
    Ok(Redirect::to(LIST_URL.to_owned()).into_response())
}
