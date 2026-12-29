//! What an author does to their own listing (Django's `ListingPublishActionView`,
//! `ListingCloseActionView` and `ListingReopenActionView`): publish, close and reopen.

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia;
use laravel::prelude::*;

use crate::http::context::Context;
use crate::http::handlers::board::{BOARD_URL, contact_channels, contact_missing, contact_name, gate, read, sign_in};
use crate::http::handlers::board_limits;
use crate::write;

/// Django's `_ListingActionView`: the author's own listing, in the state the action needs.
async fn act(request: &Request, id: i64, from: &str, to: &str) -> laravel::Result<Result<Context, Response>> {
    let context = Context::load(request).await?;
    gate(&context)?;
    let Some(viewer) = context.viewer.as_ref() else {
        return Ok(Err(sign_in(&context)));
    };
    let author_id = viewer.id;
    let sphere_id = context.sphere.id;
    let row = read(sphere_id, id).await?;
    let Some(row) = row.filter(|row| row.author_id == author_id) else {
        return Err(laravel::abort(404));
    };
    if row.status != from {
        inertia::flash(
            "error",
            context.locale.t("This listing has already changed. Nothing was done."),
        )?;
        return Ok(Err(Redirect::to(format!("{BOARD_URL}{id}/")).into_response()));
    }
    if to == "open" {
        let channels = contact_channels(author_id).await?;
        if !channels.iter().any(|contact| contact_name(*contact) == row.contact) {
            inertia::flash("error", contact_missing(&context, &row.contact))?;
            return Ok(Err(Redirect::to(format!("{BOARD_URL}{id}/")).into_response()));
        }
        if let Err(throttled) = board_limits::take_opening(author_id, context.now).await? {
            inertia::flash("error", throttled.message(&context))?;
            return Ok(Err(Redirect::to(format!("{BOARD_URL}{id}/")).into_response()));
        }
        let now = context.now_stored();
        db::query!(
            "UPDATE listing SET status = 'open', opened_at = {now}
              WHERE id = {id} AND sphere_id = {sphere_id} AND author_id = {author_id} AND status = {from}"
        )
        .update()
        .await?;
    } else {
        let now = context.now_stored();
        write::transaction(async |tx| {
            let changed = db::query!(
                tx,
                "UPDATE listing SET status = {to}
                  WHERE id = {id} AND sphere_id = {sphere_id} AND author_id = {author_id} AND status = {from}"
            )
            .update()
            .await?;
            // Django's `ListingService.close`: whoever still waits hears the listing closed.
            if changed > 0 && to == "closed" {
                crate::jobs::dismiss_waiting_responders(&[id], &now).await?;
            }
            Ok(())
        })
        .await?;
    }
    crate::note!(listing = id, from, to, "listing status changed by its author");
    Ok(Ok(context))
}

async fn action(request: Request, id: i64, from: &str, to: &str) -> laravel::Result<Response> {
    let context = match act(&request, id, from, to).await? {
        Ok(context) => context,
        Err(response) => return Ok(response),
    };
    let done = match from {
        "draft" => context.locale.t("Listing published."),
        "open" => context.locale.t("Listing closed."),
        _ => context.locale.t("Listing reopened."),
    };
    inertia::flash("success", done)?;
    Ok(Redirect::to(format!("{BOARD_URL}{id}/")).into_response())
}

pub(crate) async fn publish(Params(id): Params<i64>, request: Request) -> laravel::Result<Response> {
    action(request, id, "draft", "open").await
}

pub(crate) async fn close(Params(id): Params<i64>, request: Request) -> laravel::Result<Response> {
    action(request, id, "open", "closed").await
}

pub(crate) async fn reopen(Params(id): Params<i64>, request: Request) -> laravel::Result<Response> {
    action(request, id, "closed", "open").await
}
