//! Companions: people without an account whom the viewer signs up.

use laravel::http::Redirect;
use laravel::prelude::*;
use laravel::{db, inertia};

use crate::http::context::Context;
use crate::http::handlers::crowd::{fields, signed_in};
use crate::http::handlers::crowd_parties::invites::active_membership;
use crate::http::handlers::crowd_parties::pages::{
    CompanionEcho, FieldEcho, MAX_COMPANIONS, detail_page, parties_page,
};
use crate::http::handlers::crowd_parties::{NAME_MAX_LENGTH, PARTIES_URL, go, party_url};
use crate::parley_owned::Owner;

#[derive(db::FromRow)]
pub(super) struct OwnedCompanion {
    pub(super) id: i64,
    pub(super) name: String,
}

pub(super) enum CompanionOutcome {
    Added,
    AlreadyMember,
    Ambiguous,
    NoSuchCompanion,
}

/// Django's `PartyCompanionAddActionView`: one of the viewer's own companions, named exactly
/// (case aside), joins a party the viewer is an active member of.
pub(crate) async fn add_companion(Params(party_id): Params<i64>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = viewer_or_login!(context);
    let form = fields(&request)?;
    let typed = form.get("display_name").cloned().unwrap_or_default();
    let locale = context.locale;
    let name = typed.trim().to_owned();
    if name.is_empty() || name.chars().count() > NAME_MAX_LENGTH {
        let echo = FieldEcho {
            value: typed,
            error: Some(locale.t(if name.is_empty() {
                "This field is required."
            } else {
                "Ensure this value has at most 255 characters."
            })),
        };
        let flash = Some(("error", locale.t("Enter a companion display name.")));
        return detail_page(&context, viewer, party_id, Some(echo), flash).await;
    }
    let viewer_id = viewer.id;
    let wanted = name.to_lowercase();
    let outcome: laravel::Result<CompanionOutcome> = async {
        if active_membership(viewer_id, party_id).await?.is_none() {
            return Ok(CompanionOutcome::NoSuchCompanion);
        }
        let owned: Vec<OwnedCompanion> = db::query!(
            "SELECT id, name FROM \"user\" WHERE user_type = 'connected' AND manager_id = {viewer_id} ORDER BY id"
        )
        .select_as()
        .await?;
        let matches: Vec<i64> = owned
            .into_iter()
            .filter(|companion| companion.name.to_lowercase() == wanted)
            .map(|companion| companion.id)
            .collect();
        let [companion_id] = matches.as_slice() else {
            return Ok(if matches.is_empty() {
                CompanionOutcome::NoSuchCompanion
            } else {
                CompanionOutcome::Ambiguous
            });
        };
        let created = db::query!(
            "INSERT INTO party_membership (consent_mode, status, member_id, party_id)
             VALUES ('accept_by_default', 'active', {companion_id}, {party_id})
             ON CONFLICT (party_id, member_id) DO NOTHING"
        )
        .update()
        .await?;
        if created == 0 {
            return Ok(CompanionOutcome::AlreadyMember);
        }
        crate::parley_owned::sync(Owner::Party, party_id).await?;
        Ok(CompanionOutcome::Added)
    }
    .await;
    let outcome = outcome?;
    let refused = |message: &str| {
        let echo = FieldEcho {
            value: typed.clone(),
            error: None,
        };
        (echo, ("error", locale.t(message)))
    };
    let (echo, flash) = match outcome {
        CompanionOutcome::Added => {
            crate::note!(party_id, viewer_id, "companion added to party");
            inertia::flash("success", locale.t("Companion added to the party."))?;
            return Ok(go(party_url(party_id)));
        }
        CompanionOutcome::AlreadyMember => {
            inertia::flash("success", locale.t("This companion is already in the party."))?;
            return Ok(go(party_url(party_id)));
        }
        CompanionOutcome::Ambiguous => refused("More than one companion has that display name. Rename one first."),
        CompanionOutcome::NoSuchCompanion => refused("No companion matches that display name."),
    };
    detail_page(&context, viewer, party_id, Some(echo), Some(flash)).await
}

/// Django's `ProfileCompanionsPageView.get`: the companions live on the parties page.
pub(crate) async fn companions_index() -> Redirect {
    Redirect::to(PARTIES_URL.to_owned())
}

pub(super) fn looks_like_email(name: &str) -> bool {
    name.split_once('@')
        .is_some_and(|(local, domain)| !local.is_empty() && domain.contains('.') && !domain.contains(' '))
}

/// Django's `BaseUserForm.clean_name`, for a companion's display name.
pub(super) fn clean_companion_name(context: &Context, typed: &str) -> Result<String, String> {
    let name = typed.trim();
    if name.is_empty() {
        return Err(context.locale.t("This field is required."));
    }
    if looks_like_email(name) {
        return Err(context.locale.t("Enter a display name, not an email address."));
    }
    Ok(name.to_owned())
}

/// Django's `ProfileCompanionsPageView.post`: a login-less person the viewer manages.
pub(crate) async fn create_companion(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = viewer_or_login!(context);
    let form = fields(&request)?;
    let typed = form.get("name").cloned().unwrap_or_default();
    let locale = context.locale;
    let name = match clean_companion_name(&context, &typed) {
        Ok(name) => name,
        Err(error) => {
            let echo = FieldEcho {
                value: typed,
                error: Some(error),
            };
            let flash = Some(("warning", locale.t("Please correct the errors below.")));
            return parties_page(&context, viewer, (Some(echo), None), flash).await;
        }
    };
    let manager_id = viewer.id;
    let existing =
        db::query!("SELECT COUNT(*) FROM \"user\" WHERE user_type = 'connected' AND manager_id = {manager_id}")
            .scalar::<i64>()
            .await?
            .unwrap_or(0);
    if existing >= MAX_COMPANIONS {
        let echo = FieldEcho {
            value: typed,
            error: None,
        };
        let message = locale
            .t("You can only have up to %(max)s companions.")
            .replace("%(max)s", &MAX_COMPANIONS.to_string());
        return parties_page(&context, viewer, (Some(echo), None), Some(("error", message))).await;
    }
    let username = format!("connected|{}", laravel::str::random(67));
    let slug = username
        .chars()
        .take(50)
        .filter(|character| character.is_ascii_alphanumeric() || *character == '-' || *character == '_')
        .collect::<String>()
        .to_lowercase();
    let now = context.now_stored();
    let revision = crate::dialect::DjangoUuid::random();
    db::query!(
        "INSERT INTO \"user\" (password, last_login, is_superuser, date_joined, email, is_active, is_staff, name,
             slug, user_type, username, discord_username, avatar_url, claim_token, email_verified,
             email_verification_sent_at, pending_email, age_band, privacy_revision, language, avatar_source,
             uploaded_avatar, manager_id)
         VALUES ('', NULL, FALSE, {now}, '', TRUE, FALSE, {name}, {slug}, 'connected', {username}, '', '', '', FALSE, NULL, '',
             'unknown', {revision}, '', 'provider', '', {manager_id})"
    )
    .update()
    .await?;
    crate::note!(manager_id, "companion created");
    inertia::flash("success", locale.t("Companion added successfully!"))?;
    Ok(go(PARTIES_URL.to_owned()))
}

/// Django's `ProfileCompanionUpdateActionView`: renames a companion the viewer manages; any
/// other slug is a 404.
pub(crate) async fn update_companion(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = viewer_or_login!(context);
    let manager_id = viewer.id;
    let managed = db::query!(
        "SELECT 1 FROM \"user\" WHERE slug = {slug} AND manager_id = {manager_id} AND user_type = 'connected'"
    )
    .scalar::<i64>()
    .await?
    .is_some();
    if !managed {
        return Err(laravel::abort(404));
    }
    let form = fields(&request)?;
    let typed = form.get("name").cloned().unwrap_or_default();
    let locale = context.locale;
    let name = match clean_companion_name(&context, &typed) {
        Ok(name) => name,
        Err(error) => {
            let editing = CompanionEcho {
                slug,
                field: FieldEcho {
                    value: typed,
                    error: Some(error),
                },
            };
            let flash = Some(("warning", locale.t("Please correct the errors below.")));
            return parties_page(&context, viewer, (None, Some(editing)), flash).await;
        }
    };
    db::query!(
        "UPDATE \"user\" SET name = {name}
          WHERE slug = {slug} AND manager_id = {manager_id} AND user_type = 'connected'"
    )
    .update()
    .await?;
    crate::note!(manager_id, "companion updated");
    inertia::flash("success", locale.t("Companion updated successfully!"))?;
    Ok(go(PARTIES_URL.to_owned()))
}
