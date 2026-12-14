//! Django's `NotificationListPageView`, `NotificationOpenActionView` and
//! `NotificationsMarkReadView`: opening a bell entry marks it read, then forwards to where
//! it points (or back to the page it was opened from); "Mark all read" clears the bell.

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;

use crate::http::context::Context;
use crate::http::handlers::crowd::signed_in;
use crate::http::panel::{pages, query_pairs, safe_next};
use crate::http::shell::{Notification, set_title, shell};
use crate::write;

pub(crate) async fn index(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = match signed_in(&context) {
        Ok(viewer) => viewer,
        Err(response) => return Ok(response),
    };
    let user_id = viewer.id;
    let total = db::query!("SELECT COUNT(*) FROM notification WHERE recipient_id = {user_id}")
        .scalar::<i64>()
        .await?
        .unwrap_or(0);
    let pages = pages(&query_pairs(request.uri().query()), total);
    let limit = pages.per_page();
    let offset = pages.offset();
    let items: Vec<Notification> = db::query!(
        "SELECT id, title, body, (read_at IS NOT NULL) AS is_read, url <> '' AS has_url FROM notification
         WHERE recipient_id = {user_id} ORDER BY creation_time DESC, id DESC
         LIMIT {limit} OFFSET {offset}"
    )
    .select_as()
    .await?;
    set_title(&context, &context.locale.t("Notifications"), false);
    let shell = shell(&context).await?;
    Ok(inertia::render("Notifications", props! { shell, items, pages }).into_response())
}

/// Django's `NotificationsMarkReadView`: every unread entry of the viewer's is read now,
/// then back to the page the bell was opened on.
pub(crate) async fn mark_read(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let Some(viewer) = context.viewer.as_ref() else {
        let login = format!("/crowd/auth0/do/login?next={}", context.path);
        return Ok(Redirect::to(login).into_response());
    };
    let user_id = viewer.id;
    let now = context.now_stored();
    let marked = write::transaction(async |tx| {
        db::query!(
            tx,
            "UPDATE notification SET read_at = {now} WHERE recipient_id = {user_id} AND read_at IS NULL"
        )
        .update()
        .await
    })
    .await?;
    tracing::info!(user_id, marked, "notifications marked read");
    Ok(Redirect::to(safe_next(&request, "/".to_owned())).into_response())
}

pub(crate) async fn open(Params(notification_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let Some(viewer) = context.viewer.as_ref() else {
        let login = format!("/crowd/auth0/do/login?next={}", context.path);
        return Ok(Redirect::to(login).into_response());
    };
    let user_id = viewer.id;
    let now = context.now_stored();
    let url = db::query!("SELECT url FROM notification WHERE id = {notification_id} AND recipient_id = {user_id}")
        .scalar::<String>()
        .await?
        .ok_or_else(|| laravel::abort(404))?;
    db::query!(
        "UPDATE notification SET read_at = {now}
         WHERE id = {notification_id} AND recipient_id = {user_id} AND read_at IS NULL"
    )
    .update()
    .await?;
    tracing::info!(notification_id, user_id, "notification opened");
    let referer = crate::http::handlers::auth0::same_site_referer(&request);
    let target = Some(url)
        .filter(|url| !url.is_empty())
        .or(referer)
        .unwrap_or_else(|| "/notifications/".to_owned());
    Ok(Redirect::to(target).into_response())
}
