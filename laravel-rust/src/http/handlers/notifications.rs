//! Django's `NotificationListPageView` and `NotificationOpenActionView`: opening a bell
//! entry marks it read, then forwards to where it points (or back to the page it was
//! opened from).

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;

use crate::http::context::Context;
use crate::http::handlers::crowd::signed_in;
use crate::http::shell::{recent_notifications, set_title, shell};

// TODO: Django pages the history; the slice shows the newest page only.
const LIST_LIMIT: i64 = 50;

pub(crate) async fn index(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = match signed_in(&context) {
        Ok(viewer) => viewer,
        Err(response) => return Ok(response),
    };
    let items = recent_notifications(viewer.id, LIST_LIMIT).await?;
    set_title(&context, &context.locale.t("Notifications"), false);
    let shell = shell(&context).await?;
    Ok(inertia::render("Notifications", props! { shell, items }).into_response())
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
    let referer = request
        .header("referer")
        .filter(|back| back.starts_with(&context.sphere_origin()) || back.starts_with('/'))
        .map(str::to_owned);
    let target = Some(url)
        .filter(|url| !url.is_empty())
        .or(referer)
        .unwrap_or_else(|| "/notifications/".to_owned());
    Ok(Redirect::to(target).into_response())
}
