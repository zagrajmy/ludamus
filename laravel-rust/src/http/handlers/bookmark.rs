//! Django's `SessionBookmarkToggleView`: a signed-in viewer stars or unstars a session of this
//! sphere and gets the fresh total back.

use laravel::db;
use laravel::http::Json;
use laravel::prelude::*;

use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Context;

/// What the star toggle answers: the viewer's flag and the session's new total.
#[derive(Serialize, TS)]
#[ts(export, rename = "Mark")]
struct Toggled {
    bookmarked: bool,
    count: i64,
}

/// Why the toggle was refused.
#[derive(Serialize, TS)]
#[ts(export, rename = "MarkRefusal")]
struct Refusal<'a> {
    #[ts(type = "\"auth\" | \"not-found\"")]
    error: &'a str,
}

fn refused(status: StatusCode, error: &str) -> Response {
    (status, Json(Refusal { error })).into_response()
}

pub(crate) async fn toggle(Params(session_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let Some(user_id) = context.viewer.as_ref().map(|viewer| viewer.id) else {
        return Ok(refused(StatusCode::UNAUTHORIZED, "auth"));
    };
    let sphere_id = context.sphere.id;
    let visible = db::query!(
        "SELECT session.id FROM session JOIN event ON event.id = session.event_id
          WHERE session.id = {session_id} AND event.sphere_id = {sphere_id}
            AND session.deleted_at IS NULL AND event.deleted_at IS NULL"
    )
    .scalar::<i64>()
    .await?;
    if visible.is_none() {
        return Ok(refused(StatusCode::NOT_FOUND, "not-found"));
    }
    let now = context.now_stored();
    let deleted = db::query!("DELETE FROM session_bookmark WHERE user_id = {user_id} AND session_id = {session_id}")
        .update()
        .await?;
    if deleted == 0 {
        db::query!(
            "INSERT INTO session_bookmark (creation_time, session_id, user_id) VALUES ({now}, {session_id}, {user_id})
             ON CONFLICT (user_id, session_id) DO NOTHING"
        )
        .update()
        .await?;
    }
    let count = db::query!("SELECT COUNT(*) FROM session_bookmark WHERE session_id = {session_id}")
        .scalar::<i64>()
        .await?
        .unwrap_or(0);
    let bookmarked =
        db::query!("SELECT id FROM session_bookmark WHERE session_id = {session_id} AND user_id = {user_id}")
            .scalar::<i64>()
            .await?
            .is_some();
    crate::note!(session_id, user_id, bookmarked, "bookmark toggled");
    Ok(Json(Toggled { bookmarked, count }).into_response())
}
