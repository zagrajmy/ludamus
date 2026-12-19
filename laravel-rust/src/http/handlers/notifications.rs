//! Django's `NotificationListPageView`, `NotificationOpenActionView` and
//! `NotificationsMarkReadView`: opening a bell entry marks it read, then forwards to where
//! it points (or back to the page it was opened from); "Mark all read" clears the bell.

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::{Context, Locale};
use crate::http::handlers::crowd::signed_in;
use crate::http::panel::{pages, query_pairs, safe_next};
use crate::http::shell::{set_title, shell};
use crate::stamp::Stamp;
use crate::write;

#[derive(db::FromRow)]
struct HistoryRow {
    id: i64,
    title: String,
    body: String,
    is_read: bool,
    has_url: bool,
    creation_time: Stamp,
}

/// One row of Django's `notifications/index.html`: the bell's entry and when it was sent.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct HistoryNotification {
    id: i64,
    title: String,
    body: String,
    is_read: bool,
    has_url: bool,
    /// Django's `creation_time|date:"DATETIME_FORMAT"`.
    sent: String,
}

/// Django's `DATETIME_FORMAT` in the reader's language.
const fn datetime_format(locale: Locale) -> &'static str {
    match locale {
        Locale::En => "N j, Y, P",
        Locale::Pl => "j E Y H:i",
    }
}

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
    let rows: Vec<HistoryRow> = db::query!(
        "SELECT id, title, body, (read_at IS NOT NULL) AS is_read, url <> '' AS has_url, creation_time
         FROM notification WHERE recipient_id = {user_id} ORDER BY creation_time DESC, id DESC
         LIMIT {limit} OFFSET {offset}"
    )
    .select_as()
    .await?;
    let format = datetime_format(context.locale);
    let items: Vec<HistoryNotification> = rows
        .into_iter()
        .map(|row| HistoryNotification {
            sent: context
                .local(row.creation_time.as_str())
                .map_or_default(|at| crate::dates::render(context.locale, &at, format)),
            id: row.id,
            title: row.title,
            body: row.body,
            is_read: row.is_read,
            has_url: row.has_url,
        })
        .collect();
    set_title(&context, &context.locale.t("Notifications"), false);
    let shell = shell(&context).await?;
    let full_path = context.full_path();
    Ok(inertia::render("Notifications", props! { shell, items, pages, fullPath => full_path }).into_response())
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
    crate::note!(user_id, marked, "notifications marked read");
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
    crate::note!(notification_id, user_id, "notification opened");
    let referer = crate::http::handlers::auth0::same_site_referer(&request);
    let target = Some(url)
        .filter(|url| !url.is_empty())
        .or(referer)
        .unwrap_or_else(|| "/notifications/".to_owned());
    Ok(Redirect::to(target).into_response())
}
