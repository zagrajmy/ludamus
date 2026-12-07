//! Django's `NotificationOpenActionView`: opening a bell entry marks it read, then forwards
//! to where it points (or back to the page it was opened from).

use laravel::db;
use laravel::http::Redirect;
use laravel::prelude::*;

use crate::http::context::Context;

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
