//! The sphere panel's organization announcements (Django's `AnnouncementsPageView` and its
//! create, edit and delete pages). Every id is looked up within the current sphere.

use crate::write;
use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::validation::InvalidInput;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::{Context, stored};
use crate::http::handlers::sphere_settings::refusal;
use crate::http::panel::SpherePanel;
use crate::http::shell::{set_title, shell};
use crate::jobs::{self, Job};

const LIST_URL: &str = "/multiverse/panel/announcements/";
const TITLE_MAX_LENGTH: usize = 255;
const CONTENT_MAX_LENGTH: usize = 50_000;

#[derive(Serialize, TS, db::FromRow)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "PanelAnnouncement")]
struct AnnouncementRow {
    id: i64,
    title: String,
    content: String,
    is_published: bool,
}

async fn find(sphere_id: i64, id: i64) -> laravel::Result<Option<AnnouncementRow>> {
    db::query!("SELECT id, title, content, is_published FROM announcement WHERE id = {id} AND sphere_id = {sphere_id}")
        .select_one_as()
        .await
}

fn not_found(context: &Context) -> laravel::Result<Response> {
    inertia::flash("error", context.locale.t("Announcement not found."))?;
    Ok(Redirect::to(LIST_URL.to_owned()).into_response())
}

pub(crate) async fn index(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if let Some(response) = refusal(&context, &request, false)? {
        return Ok(response);
    }
    let sphere_id = context.sphere.id;
    let announcements: Vec<AnnouncementRow> = db::query!(
        "SELECT id, title, content, is_published FROM announcement WHERE sphere_id = {sphere_id}
         ORDER BY creation_time DESC, id DESC"
    )
    .select_as()
    .await?;
    set_title(&context, &context.locale.t("Organization announcements"), false);
    let shell = shell(&context).await?;
    let chrome = SpherePanel { context }.chrome().await?;
    Ok(inertia::render("SphereAnnouncements", props! { shell, chrome, announcements }).into_response())
}

async fn form_page(context: Context, announcement: Option<AnnouncementRow>) -> laravel::Result<Response> {
    let title = if announcement.is_some() {
        "Edit announcement"
    } else {
        "New announcement"
    };
    set_title(&context, &context.locale.t(title), false);
    let shell = shell(&context).await?;
    let chrome = SpherePanel { context }.chrome().await?;
    Ok(inertia::render("SphereAnnouncementForm", props! { shell, chrome, announcement }).into_response())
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
        Some(announcement) => form_page(context, Some(announcement)).await,
        None => not_found(&context),
    }
}

pub(crate) async fn confirm_delete(Params(id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if let Some(response) = refusal(&context, &request, false)? {
        return Ok(response);
    }
    let Some(announcement) = find(context.sphere.id, id).await? else {
        return not_found(&context);
    };
    set_title(&context, &context.locale.t("Delete announcement"), false);
    let shell = shell(&context).await?;
    let chrome = SpherePanel { context }.chrome().await?;
    Ok(inertia::render("SphereAnnouncementDelete", props! { shell, chrome, announcement }).into_response())
}

#[laravel::input]
pub(crate) struct AnnouncementInput {
    #[serde(default)]
    title: String,
    #[serde(default)]
    content: String,
    #[serde(default)]
    is_published: String,
}

/// Django's `AnnouncementForm`: a stripped title and the content, both required.
fn clean(context: &Context, input: AnnouncementInput) -> laravel::Result<(String, String, bool)> {
    let title = input.title.trim().to_owned();
    let text = input.content;
    let mut errors = InvalidInput::new();
    if title.is_empty() {
        errors.add("title", context.locale.t("This field is required."));
    } else if title.chars().count() > TITLE_MAX_LENGTH {
        errors.add(
            "title",
            context.locale.t("Ensure this value has at most 255 characters."),
        );
    }
    if text.trim().is_empty() {
        errors.add("content", context.locale.t("This field is required."));
    } else if text.chars().count() > CONTENT_MAX_LENGTH {
        errors.add(
            "content",
            context.locale.t("Ensure this value has at most 50000 characters."),
        );
    }
    if !errors.is_empty() {
        return Err(errors.into());
    }
    Ok((title, text, matches!(input.is_published.as_str(), "on" | "1" | "true")))
}

/// Django's `AnnouncementService._schedule_fanout`: published and never announced, whether
/// just created that way or a draft flipped by an edit. The job re-checks and stamps
/// `notified_at`, so a second one is harmless.
async fn fan_out(announcement_id: i64) -> laravel::Result<()> {
    jobs::dispatch(&Job::AnnouncementFanout { announcement_id }).await
}

/// Django's `AnnouncementRepository.create`: a new announcement of the sphere.
pub(crate) async fn insert(sphere_id: i64, title: &str, text: &str, published: bool) -> laravel::Result<i64> {
    let now = stored(laravel::now().timestamp());
    let id = write::transaction(async |_| {
        let id = db::query!(
            "INSERT INTO announcement (title, content, is_published, creation_time, modification_time, sphere_id)
             VALUES ({title}, {text}, {published}, {now}, {now}, {sphere_id})
             RETURNING id"
        )
        .insert_returning_id()
        .await?;
        if let Some(announcement_id) = id.filter(|_| published) {
            fan_out(announcement_id).await?;
        }
        Ok(id)
    })
    .await?;
    Ok(id.unwrap_or_default())
}

/// Django's `AnnouncementRepository.update`, scoped to the sphere: how many rows it changed.
pub(crate) async fn rewrite(sphere_id: i64, id: i64, title: &str, text: &str, published: bool) -> laravel::Result<u64> {
    let now = stored(laravel::now().timestamp());
    write::transaction(async |_| {
        let changed = db::query!(
            "UPDATE announcement SET title = {title}, content = {text}, is_published = {published},
                 modification_time = {now}
             WHERE id = {id} AND sphere_id = {sphere_id}"
        )
        .update()
        .await?;
        let unannounced = db::query!(
            "SELECT COUNT(*) FROM announcement
             WHERE id = {id} AND sphere_id = {sphere_id} AND is_published AND notified_at IS NULL"
        )
        .scalar::<i64>()
        .await?
        .unwrap_or(0);
        if unannounced > 0 {
            fan_out(id).await?;
        }
        Ok(changed)
    })
    .await
}

/// Django's `AnnouncementRepository.delete`, scoped to the sphere: how many rows it removed.
pub(crate) async fn remove(sphere_id: i64, id: i64) -> laravel::Result<u64> {
    db::query!("DELETE FROM announcement WHERE id = {id} AND sphere_id = {sphere_id}")
        .delete()
        .await
}

pub(crate) async fn store(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if let Some(response) = refusal(&context, &request, true)? {
        return Ok(response);
    }
    let (title, text, published) = clean(&context, request.parse()?)?;
    let sphere_id = context.sphere.id;
    let id = insert(sphere_id, &title, &text, published).await?;
    crate::note!(sphere_id, announcement_id = id, published, "announcement created");
    inertia::flash("success", context.locale.t("Announcement created successfully."))?;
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
    let (title, text, published) = clean(&context, request.parse()?)?;
    rewrite(sphere_id, id, &title, &text, published).await?;
    crate::note!(sphere_id, announcement_id = id, published, "announcement updated");
    inertia::flash("success", context.locale.t("Announcement updated successfully."))?;
    Ok(Redirect::to(LIST_URL.to_owned()).into_response())
}

pub(crate) async fn destroy(Params(id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if let Some(response) = refusal(&context, &request, true)? {
        return Ok(response);
    }
    let sphere_id = context.sphere.id;
    if remove(sphere_id, id).await? == 0 {
        return not_found(&context);
    }
    crate::note!(sphere_id, announcement_id = id, "announcement deleted");
    inertia::flash("success", context.locale.t("Announcement deleted successfully."))?;
    Ok(Redirect::to(LIST_URL.to_owned()).into_response())
}
