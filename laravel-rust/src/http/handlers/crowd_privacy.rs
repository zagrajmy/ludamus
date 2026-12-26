//! The profile's Privacy tab and its age range page (Django's `ProfilePrivacyPageView` and
//! `ProfileAgeRangePageView`). Both only read and write the viewer's own row.

use crate::write;
use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Context;
use crate::http::handlers::crowd::{ProfileTab, fields, sidebar, signed_in};
use crate::http::shell::{set_title, shell};

const PRIVACY_URL: &str = "/crowd/profile/privacy/";
/// Django's `_UNDER_MIN_AGE` answer.
const UNDER_MIN_AGE: &str = "under_13";

/// Django's `AgeBand`, with `under_13` for the answer that has no band.
#[derive(Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub(crate) enum AgeAnswer {
    #[serde(rename = "16_plus")]
    SixteenPlus,
    #[serde(rename = "13_15")]
    ThirteenToFifteen,
    #[serde(rename = "under_13")]
    UnderThirteen,
    #[serde(rename = "unknown")]
    Unknown,
}

impl AgeAnswer {
    pub(crate) fn parse(raw: &str) -> Option<Self> {
        match raw {
            "16_plus" => Some(Self::SixteenPlus),
            "13_15" => Some(Self::ThirteenToFifteen),
            UNDER_MIN_AGE => Some(Self::UnderThirteen),
            _ => None,
        }
    }

    pub(crate) const fn as_str(self) -> &'static str {
        match self {
            Self::SixteenPlus => "16_plus",
            Self::ThirteenToFifteen => "13_15",
            Self::UnderThirteen => UNDER_MIN_AGE,
            Self::Unknown => "unknown",
        }
    }
}

async fn age_band(user_id: i64) -> laravel::Result<AgeAnswer> {
    let raw = db::query!("SELECT age_band FROM \"user\" WHERE id = {user_id}")
        .scalar::<String>()
        .await?
        .unwrap_or_default();
    Ok(AgeAnswer::parse(&raw).unwrap_or(AgeAnswer::Unknown))
}

pub(crate) async fn show(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = match signed_in(&context) {
        Ok(viewer) => viewer,
        Err(response) => return Ok(response),
    };
    let age = age_band(viewer.id).await?;
    let sidebar = sidebar(&context, viewer, ProfileTab::Privacy).await?;
    set_title(&context, &context.locale.t("Privacy"), true);
    let shell = shell(&context).await?;
    Ok(inertia::render("Profile/Privacy", props! { shell, sidebar, age }).into_response())
}

async fn age_page(
    context: &Context,
    chosen: Option<AgeAnswer>,
    error: Option<String>,
    confirm_disable: bool,
) -> laravel::Result<Response> {
    let viewer = context.viewer.as_ref().ok_or_else(|| laravel::abort(404))?;
    let sidebar = sidebar(context, viewer, ProfileTab::Privacy).await?;
    set_title(context, &context.locale.t("Confirm age range"), true);
    let shell = shell(context).await?;
    Ok(inertia::render(
        "Profile/AgeRange",
        props! { shell, sidebar, chosen, error, confirmDisable => confirm_disable },
    )
    .into_response())
}

pub(crate) async fn age(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let user_id = match signed_in(&context) {
        Ok(viewer) => viewer.id,
        Err(response) => return Ok(response),
    };
    let current = age_band(user_id).await?;
    age_page(
        &context,
        (current != AgeAnswer::Unknown).then_some(current),
        None,
        false,
    )
    .await
}

/// What [`set_age`] did.
pub(crate) enum AgeSet {
    /// Declared below the minimum age: the account is disabled.
    Disabled,
    /// The range is saved; `dropped` spheres' email went off with the old one.
    Saved { dropped: u64 },
}

/// Django's `confirm_age` / `disable_underage_account`: a new range takes a new privacy
/// revision and the chat hears of it; only an account that was and stays 16+ keeps its sphere
/// subscriptions; below 13 the account is disabled and loses its chat passes.
///
/// # Errors
///
/// Returns the database's error, or the chat Worker's.
pub(crate) async fn set_age(user_id: i64, answer: AgeAnswer) -> laravel::Result<AgeSet> {
    let previous = age_band(user_id).await?;
    let revision = crate::dialect::DjangoUuid::random();
    if answer == AgeAnswer::UnderThirteen {
        write::transaction(async |_tx| {
            db::query!(
                "UPDATE \"user\" SET age_band = 'unknown', privacy_revision = {revision}, is_active = FALSE WHERE id = {user_id}"
            )
            .update()
            .await?;
            db::query!(
                "UPDATE notification_subscription SET email_consent_time = NULL
                  WHERE user_id = {user_id} AND email_consent_time IS NOT NULL"
            )
            .update()
            .await?;
            crate::parley_push::revoke_user(user_id).await
        })
        .await?;
        crate::note!(user_id, "account disabled: declared below minimum age");
        return Ok(AgeSet::Disabled);
    }
    let band = answer.as_str();
    if previous != answer {
        write::transaction(async |_tx| {
            db::query!("UPDATE \"user\" SET age_band = {band}, privacy_revision = {revision} WHERE id = {user_id}")
                .update()
                .await?;
            crate::parley_push::age_changed(user_id).await
        })
        .await?;
    }
    let keeps = previous == AgeAnswer::SixteenPlus && answer == AgeAnswer::SixteenPlus;
    let dropped = if keeps {
        0
    } else {
        db::query!(
            "UPDATE notification_subscription SET email_consent_time = NULL
              WHERE user_id = {user_id} AND email_consent_time IS NOT NULL"
        )
        .update()
        .await?
    };
    crate::note!(user_id, band, "account age range updated");
    Ok(AgeSet::Saved { dropped })
}

/// Django's `ProfileAgeRangePageView.post` with `confirm_age` / `disable_underage_account`.
pub(crate) async fn update_age(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let user_id = match signed_in(&context) {
        Ok(viewer) => viewer.id,
        Err(response) => return Ok(response),
    };
    let input = fields(&request)?;
    let locale = context.locale;
    let Some(answer) = input.get("age_band").and_then(|raw| AgeAnswer::parse(raw)) else {
        return age_page(&context, None, Some(locale.t("This field is required.")), false).await;
    };
    if answer == AgeAnswer::UnderThirteen && input.get("confirm").map(String::as_str) != Some("disable") {
        return age_page(&context, Some(answer), None, true).await;
    }
    let dropped = match set_age(user_id, answer).await? {
        AgeSet::Disabled => {
            if let Some(key) = crate::django_session::session_key(&request) {
                db::query!("DELETE FROM django_session WHERE session_key = {key}")
                    .delete()
                    .await?;
            }
            return Ok(Redirect::to("/".to_owned()).into_response());
        }
        AgeSet::Saved { dropped } => dropped,
    };
    let message = if dropped == 0 {
        "Age range saved. Your bookings are unchanged."
    } else if answer == AgeAnswer::SixteenPlus {
        "Age range saved. Your bookings are unchanged. Emails about new sphere events were turned off; turn them on again from your dashboard."
    } else {
        "Age range saved. Your bookings are unchanged. Emails about new sphere events were turned off."
    };
    inertia::flash("success", locale.t(message))?;
    Ok(Redirect::to(PRIVACY_URL.to_owned()).into_response())
}
