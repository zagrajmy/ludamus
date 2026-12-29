//! The profile's Notifications tab (Django's `ProfileNotificationsPageView`, its mute action
//! and the chat mention mail switch). A subscription id is only ever the viewer's own.

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Context;
use crate::http::handlers::crowd::{ProfileTab, fields, sidebar, signed_in};
use crate::http::shell::{set_title, shell};

const NOTIFICATIONS_URL: &str = "/crowd/profile/notifications/";

#[derive(Serialize, TS, db::FromRow)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct SphereSubscription {
    id: i64,
    sphere_name: String,
    muted: bool,
    emails: bool,
}

pub(crate) async fn show(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = match signed_in(&context) {
        Ok(viewer) => viewer,
        Err(response) => return Ok(response),
    };
    let user_id = viewer.id;
    let subscriptions: Vec<SphereSubscription> = db::query!(
        "SELECT n.id AS id, s.name AS sphere_name, n.muted AS muted,
                n.email_consent_time IS NOT NULL AS emails
           FROM notification_subscription n JOIN sphere s ON s.id = n.sphere_id
          WHERE n.user_id = {user_id} ORDER BY LOWER(s.name), n.id"
    )
    .select_as()
    .await?;
    let mention_mail_enabled =
        db::query!("SELECT COUNT(*) FROM parley_mention_mail WHERE user_id = {user_id} AND enabled = FALSE")
            .scalar::<i64>()
            .await?
            .unwrap_or(0)
            == 0;
    let sidebar = sidebar(&context, viewer, ProfileTab::Notifications).await?;
    set_title(&context, &context.locale.t("Notifications"), true);
    let shell = shell(&context).await?;
    Ok(inertia::render(
        "Profile/Notifications",
        props! { shell, sidebar, subscriptions, mentionMailEnabled => mention_mail_enabled },
    )
    .into_response())
}

/// Django's `ProfileNotificationsMuteActionView`: another person's subscription is a 404.
pub(crate) async fn mute(Params(subscription_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = match signed_in(&context) {
        Ok(viewer) => viewer,
        Err(response) => return Ok(response),
    };
    let input = fields(&request)?;
    let muted = input.get("muted").map(String::as_str) == Some("true");
    let user_id = viewer.id;
    let updated = db::query!(
        "UPDATE notification_subscription SET muted = {muted} WHERE id = {subscription_id} AND user_id = {user_id}"
    )
    .update()
    .await?;
    if updated == 0 {
        return Err(laravel::abort(404));
    }
    crate::note!(user_id, subscription_id, muted, "sphere subscription muted");
    inertia::flash(
        "success",
        context.locale.t(if muted {
            "Subscription muted."
        } else {
            "Subscription unmuted."
        }),
    )?;
    Ok(Redirect::to(NOTIFICATIONS_URL.to_owned()).into_response())
}

/// Django's `ProfileMentionMailActionView`.
pub(crate) async fn mention_mail(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = match signed_in(&context) {
        Ok(viewer) => viewer,
        Err(response) => return Ok(response),
    };
    let input = fields(&request)?;
    let enabled = input.get("enabled").map(String::as_str) == Some("true");
    let user_id = viewer.id;
    db::query!(
        "INSERT INTO parley_mention_mail (user_id, enabled, last_sent_at) VALUES ({user_id}, {enabled}, NULL)
         ON CONFLICT (user_id) DO UPDATE SET enabled = excluded.enabled"
    )
    .update()
    .await?;
    crate::note!(user_id, enabled, "mention mail switched in settings");
    inertia::flash(
        "success",
        context.locale.t(if enabled {
            "Mention emails turned on."
        } else {
            "Mention emails turned off."
        }),
    )?;
    Ok(Redirect::to(NOTIFICATIONS_URL.to_owned()).into_response())
}
