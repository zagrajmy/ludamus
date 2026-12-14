//! Django's `NotificationListPageView`, `NotificationOpenActionView` and
//! `NotificationsMarkReadView`: opening a bell entry marks it read, then forwards to where
//! it points (or back to the page it was opened from); "Mark all read" clears the bell.

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;

use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Context;
use crate::http::handlers::crowd::signed_in;
use crate::http::panel::{query_pairs, query_value, safe_next};
use crate::http::shell::{Notification, set_title, shell};
use crate::write;

/// Django's `PAGE_SIZES` and `DEFAULT_PAGE_SIZE` (`gates/web/django/pagination.py`).
const PAGE_SIZES: [i64; 4] = [10, 20, 50, 100];
const DEFAULT_PAGE_SIZE: i64 = 20;

/// Django's `components/_pagination.html` context: where this page sits in the history.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct Pages {
    number: i64,
    count: i64,
    total: i64,
    per_page: i64,
    sizes: Vec<i64>,
}

/// Django's `Paginator.get_page`: a page that is no number is the first, one past the end the last.
fn pages(pairs: &[(String, String)], total: i64) -> Pages {
    let per_page = query_value(pairs, "page_size")
        .parse::<i64>()
        .ok()
        .filter(|size| PAGE_SIZES.contains(size))
        .unwrap_or(DEFAULT_PAGE_SIZE);
    let count = total
        .saturating_add(per_page.saturating_sub(1))
        .checked_div(per_page)
        .unwrap_or(1)
        .max(1);
    let number = query_value(pairs, "page")
        .parse::<i64>()
        .ok()
        .filter(|page| *page >= 1)
        .map_or(1, |page| page.min(count));
    Pages {
        number,
        count,
        total,
        per_page,
        sizes: PAGE_SIZES.to_vec(),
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
    let limit = pages.per_page;
    let offset = pages.number.saturating_sub(1).saturating_mul(pages.per_page);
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
