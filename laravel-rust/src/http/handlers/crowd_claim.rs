//! A companion's claim link (Django's `ClaimPageView`, `ProfileCompanionClaimLinkActionView`)
//! and deleting a companion (`ProfileCompanionDeleteActionView`). The manager mints the link;
//! whoever opens it signed out may sign in and take the profile over as their own account.
//! Only the viewer's own companions are touched: another person's is a 404 and nothing changes.

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::dialect::on_postgres;
use crate::http::context::Context;
use crate::http::handlers::crowd::signed_in;
use crate::http::handlers::offers::TOKEN_LENGTH;
use crate::http::shell::{set_title, shell};
use crate::write;

const PARTIES_URL: &str = "/crowd/profile/parties/";

/// Django's `ClaimableProfileDTO`.
#[derive(Serialize, TS, db::FromRow)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct Claimable {
    name: String,
    manager_name: String,
}

/// Django's `ClaimRepository.read_claimable`: a companion still waiting for the token.
async fn claimable(token: &str) -> laravel::Result<Option<Claimable>> {
    if token.is_empty() {
        return Ok(None);
    }
    db::query!(
        "SELECT u.name AS name, COALESCE(m.name, '') AS manager_name
           FROM \"user\" u LEFT JOIN \"user\" m ON m.id = u.manager_id
          WHERE u.claim_token = {token} AND u.user_type = 'connected'
          ORDER BY u.id LIMIT 1"
    )
    .select_one_as()
    .await
}

fn invalid_link(context: &Context) -> laravel::Result<Response> {
    inertia::flash(
        "error",
        context.locale.t("This claim link is invalid or has already been used."),
    )?;
    Ok(Redirect::to("/").into_response())
}

pub(crate) async fn show(Params(token): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if context.viewer.is_some() {
        inertia::flash(
            "info",
            context
                .locale
                .t("You're already signed in. Log out first to claim this profile into a new account."),
        )?;
        return Ok(Redirect::to("/").into_response());
    }
    let Some(claimable) = claimable(&token).await? else {
        return invalid_link(&context);
    };
    set_title(&context, &context.locale.t("Claim your profile"), false);
    let shell = shell(&context).await?;
    Ok(inertia::render("Profile/Claim", props! { shell, claimable, token }).into_response())
}

pub(crate) async fn claim(Params(token): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if context.viewer.is_some() {
        return Ok(Redirect::to("/").into_response());
    }
    if claimable(&token).await?.is_none() {
        return invalid_link(&context);
    }
    tracing::info!("claim link opened; sign-in follows");
    crate::http::handlers::auth0::sign_in_to_claim(&request, &token, "/crowd/profile/").await
}

/// Django's `ClaimService.issue`: a fresh token on one of the viewer's own companions, which
/// retires the link before it.
pub(crate) async fn claim_link(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = match signed_in(&context) {
        Ok(viewer) => viewer,
        Err(response) => return Ok(response),
    };
    let manager_id = viewer.id;
    let token = laravel::str::random(TOKEN_LENGTH);
    let issued = db::query!(
        "UPDATE \"user\" SET claim_token = {token}
          WHERE slug = {slug} AND manager_id = {manager_id} AND user_type = 'connected'"
    )
    .update()
    .await?;
    if issued == 0 {
        tracing::info!(manager_id, "claim link refused: not the viewer's companion");
        inertia::flash(
            "error",
            context.locale.t("Could not create a claim link for this person."),
        )?;
    } else {
        tracing::info!(manager_id, "claim link created");
        inertia::flash("success", context.locale.t("Claim link created."))?;
    }
    Ok(Redirect::to(PARTIES_URL).into_response())
}

enum Deleted {
    Done,
    NotTheirs,
}

pub(crate) async fn destroy(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = match signed_in(&context) {
        Ok(viewer) => viewer,
        Err(response) => return Ok(response),
    };
    let manager_id = viewer.id;
    let outcome = write::transaction(async |_| {
        // The person's row first, as the seat lock order takes it (Django's `select_for_update`).
        let found = if on_postgres() {
            db::query!(
                "SELECT id FROM \"user\"
                  WHERE slug = {slug} AND manager_id = {manager_id} AND user_type = 'connected' FOR UPDATE"
            )
            .scalar::<i64>()
            .await?
        } else {
            db::query!(
                "SELECT id FROM \"user\" WHERE slug = {slug} AND manager_id = {manager_id} AND user_type = 'connected'"
            )
            .scalar::<i64>()
            .await?
        };
        let Some(user_id) = found else {
            return Ok(Deleted::NotTheirs);
        };
        crate::account_deletion::cascade(user_id).await?;
        Ok(Deleted::Done)
    })
    .await?;
    match outcome {
        Deleted::NotTheirs => {
            tracing::info!(manager_id, "companion delete refused: not the viewer's companion");
            Err(laravel::abort(404))
        }
        Deleted::Done => {
            tracing::info!(manager_id, "companion deleted");
            inertia::flash("success", context.locale.t("Companion deleted successfully."))?;
            Ok(Redirect::to(PARTIES_URL).into_response())
        }
    }
}
