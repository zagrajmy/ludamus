//! The signed-in person's Personal Information (Django's `ProfilePageView` with `UserForm`)
//! and the language switch under it (Django's `set_language`).

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::{Context, Locale, Viewer, stored};
use crate::http::handlers::crowd::{ProfileTab, fields, sidebar, signed_in};
use crate::http::handlers::crowd_email;
use crate::http::shell::{set_title, shell};

const PROFILE_URL: &str = "/crowd/profile/";
const NAME_MAX_LENGTH: usize = 255;
/// Django's `PROFILE_DISCORD_USERNAME_MAX_LENGTH`.
const DISCORD_MAX_LENGTH: usize = 150;
/// Django's `EMAIL_LINK_MAX_AGE`: how long a pending address stays reserved.
const PENDING_EMAIL_HOURS: i64 = 24;

/// The form's fields as shown, with the errors a refused save left on them.
#[derive(Serialize, TS, Default)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct ProfileForm {
    name: String,
    email: String,
    discord_username: String,
    name_error: Option<String>,
    email_error: Option<String>,
    discord_username_error: Option<String>,
}

#[derive(db::FromRow)]
struct ProfileRow {
    slug: String,
    name: String,
    email: String,
    pending_email: String,
    discord_username: String,
}

async fn profile_row(user_id: i64) -> laravel::Result<ProfileRow> {
    db::query!("SELECT slug, name, email, pending_email, discord_username FROM \"user\" WHERE id = {user_id}")
        .select_one_as()
        .await?
        .ok_or_else(|| laravel::abort(404))
}

/// Django's `?next=` on the profile: kept only when it stays on this site.
fn safe_next(context: &Context) -> Option<String> {
    let query = context.query.as_deref()?;
    let next = query.split('&').find_map(|pair| pair.strip_prefix("next="))?;
    let next = percent_decode(next);
    (next.starts_with('/') && !next.starts_with("//")).then_some(next)
}

fn percent_decode(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while let Some(&byte) = bytes.get(at) {
        let hex = bytes
            .get(at.saturating_add(1)..at.saturating_add(3))
            .and_then(|pair| std::str::from_utf8(pair).ok())
            .and_then(|pair| u8::from_str_radix(pair, 16).ok());
        match (byte, hex) {
            (b'%', Some(decoded)) => {
                out.push(decoded);
                at = at.saturating_add(3);
            }
            (b'+', _) => {
                out.push(b' ');
                at = at.saturating_add(1);
            }
            _ => {
                out.push(byte);
                at = at.saturating_add(1);
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

async fn page(
    context: &Context,
    viewer: &Viewer,
    form: ProfileForm,
    open: bool,
    flash: Option<String>,
) -> laravel::Result<Response> {
    let sidebar = sidebar(context, viewer, ProfileTab::Profile).await?;
    set_title(context, &context.locale.t("Edit profile"), false);
    let shell = shell(context).await?;
    let next = safe_next(context);
    let verification = crowd_email::verification(viewer.id).await?;
    let mut page = inertia::render(
        "Profile/Edit",
        props! { shell, sidebar, form, next, open, verification },
    );
    if let Some(message) = flash {
        page = page.flash("warning", message);
    }
    Ok(page.into_response())
}

pub(crate) async fn show(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = match signed_in(&context) {
        Ok(viewer) => viewer,
        Err(response) => return Ok(response),
    };
    let row = profile_row(viewer.id).await?;
    let form = ProfileForm {
        name: row.name,
        // NOTE: a blank field would save as "clear my address", so it shows the one asked for.
        email: if row.pending_email.is_empty() {
            row.email
        } else {
            row.pending_email
        },
        discord_username: row.discord_username,
        ..ProfileForm::default()
    };
    let open = context.query.as_deref().is_some_and(|query| {
        query
            .split('&')
            .any(|pair| pair.starts_with("next=") || pair.starts_with("verify-email"))
    });
    page(&context, viewer, form, open, None).await
}

fn looks_like_email(name: &str) -> bool {
    name.split_once('@')
        .is_some_and(|(local, domain)| !local.is_empty() && domain.contains('.') && !domain.contains(' '))
}

/// Django's `EmailValidator`, as far as a form ever meets it.
pub(crate) fn valid_email(address: &str) -> bool {
    let Some((local, domain)) = address.rsplit_once('@') else {
        return false;
    };
    !local.is_empty()
        && !local.contains(char::is_whitespace)
        && domain.contains('.')
        && !domain.starts_with('.')
        && !domain.ends_with('.')
        && domain
            .chars()
            .all(|character| character.is_alphanumeric() || character == '-' || character == '.')
}

enum EmailChange {
    Unchanged,
    Cleared,
    Requested,
}

impl ProfileForm {
    /// Django's `UserForm` field validation.
    fn check(&mut self, locale: Locale) {
        if self.name.is_empty() {
            self.name_error = Some(locale.t("This field is required."));
        } else if self.name.chars().count() > NAME_MAX_LENGTH {
            self.name_error = Some(locale.t("Ensure this value has at most 255 characters."));
        } else if looks_like_email(&self.name) {
            self.name_error = Some(locale.t("Enter a display name, not an email address."));
        }
        if !self.email.is_empty() && !valid_email(&self.email) {
            self.email_error = Some(locale.t("Enter a valid email address."));
        }
        if self.discord_username.chars().count() > DISCORD_MAX_LENGTH {
            self.discord_username_error = Some(locale.t("Ensure this value has at most 150 characters."));
        }
    }

    const fn invalid(&self) -> bool {
        self.name_error.is_some() || self.email_error.is_some() || self.discord_username_error.is_some()
    }
}

impl EmailChange {
    fn of(row: &ProfileRow, address: &str) -> Self {
        if address.is_empty() {
            if row.email.is_empty() && row.pending_email.is_empty() {
                Self::Unchanged
            } else {
                Self::Cleared
            }
        } else if address == row.email || address == row.pending_email {
            Self::Unchanged
        } else {
            Self::Requested
        }
    }
}

/// Django's `is_email_taken`: another account's address, or one pending confirmation.
async fn email_taken(context: &Context, user_id: i64, address: &str) -> laravel::Result<bool> {
    let since = stored(
        context
            .now
            .saturating_sub(laravel::time::SignedDuration::from_hours(PENDING_EMAIL_HOURS))
            .unwrap_or(context.now),
    );
    let taken = db::query!(
        "SELECT COUNT(*) FROM \"user\" WHERE id <> {user_id}
           AND (LOWER(email) = LOWER({address})
                OR (LOWER(pending_email) = LOWER({address}) AND email_verification_sent_at >= {since}))"
    )
    .scalar::<i64>()
    .await?
    .unwrap_or(0);
    Ok(taken > 0)
}

/// Django's `ProfilePageView.post` with `EmailVerificationService.request_change`.
pub(crate) async fn update(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = match signed_in(&context) {
        Ok(viewer) => viewer,
        Err(response) => return Ok(response),
    };
    let input = fields(&request)?;
    let field = |key: &str| input.get(key).map_or("", |value| value.trim()).to_owned();
    let locale = context.locale;
    let mut form = ProfileForm {
        name: field("name"),
        email: field("email"),
        discord_username: field("discord_username"),
        ..ProfileForm::default()
    };
    form.check(locale);
    let row = profile_row(viewer.id).await?;
    let address = form.email.clone();
    let change = EmailChange::of(&row, &address);
    if !form.invalid() && matches!(change, EmailChange::Requested) && email_taken(&context, viewer.id, &address).await?
    {
        form.email_error =
            Some(locale.t("This email address is already in use. Please use a different email address."));
    }
    if form.invalid() {
        let flash = Some(locale.t("Please correct the errors below."));
        return page(&context, viewer, form, true, flash).await;
    }
    let (user_id, now) = (viewer.id, context.now_stored());
    let (name, discord) = (form.name.clone(), form.discord_username.clone());
    db::query!("UPDATE \"user\" SET name = {name}, discord_username = {discord} WHERE id = {user_id}")
        .update()
        .await?;
    let message = match change {
        EmailChange::Unchanged => locale.t("Profile updated successfully!"),
        EmailChange::Cleared => {
            db::query!(
                "UPDATE \"user\" SET email = '', email_verified = FALSE, pending_email = '', email_verification_sent_at = NULL
                  WHERE id = {user_id}"
            )
            .update()
            .await?;
            locale.t("Profile updated successfully!")
        }
        EmailChange::Requested => {
            db::query!(
                "UPDATE \"user\" SET pending_email = {address}, email_verification_sent_at = {now} WHERE id = {user_id}"
            )
            .update()
            .await?;
            crowd_email::send_confirm_link(
                &context.root_sphere.domain,
                context.now,
                user_id,
                (&address, &viewer.language),
            )
            .await?;
            crowd_email::notify_change_requested(&context.root_sphere.domain, context.now, user_id, &address).await?;
            locale
                .t("Profile updated. We sent a confirmation link to %(email)s — the address changes once you confirm it.")
                .replace("%(email)s", &address)
        }
    };
    crate::note!(user_id, slug = %row.slug, "profile updated");
    inertia::flash("success", message)?;
    Ok(Redirect::to(safe_next(&context).unwrap_or_else(|| PROFILE_URL.to_owned())).into_response())
}

/// Where Django's `set_language` goes afterwards: `next` when it is a path of this site, else
/// the page the request came from when `Referer` names this host, else the home page.
fn language_next(request: &Request, next: Option<&String>) -> String {
    next.filter(|next| next.starts_with('/') && !next.starts_with("//") && !next.starts_with("/\\"))
        .cloned()
        .or_else(|| crate::http::handlers::auth0::same_site_referer(request))
        .unwrap_or_else(|| "/".to_owned())
}

#[laravel::query]
pub(crate) struct LanguageQuery {
    next: Option<String>,
}

/// Django's `set_language` answering a GET: nothing is chosen, so no cookie; the visitor goes
/// where a POST would have sent them.
pub(crate) async fn language_without_choice(
    Query(asked): Query<LanguageQuery>,
    request: Request,
) -> laravel::Result<Response> {
    Ok(Redirect::to(language_next(&request, asked.next.as_ref())).into_response())
}

/// Django's `set_language`: the language cookie, then back to the page the form was on.
pub(crate) async fn set_language(request: Request) -> laravel::Result<Response> {
    let input = fields(&request)?;
    let redirect = Redirect::to(language_next(&request, input.get("next")));
    let code = match input.get("language").map(String::as_str) {
        Some("en") => Locale::En,
        Some("pl") => Locale::Pl,
        _ => return Ok(redirect.into_response()),
    };
    let value = match code {
        Locale::En => "en",
        Locale::Pl => "pl",
    };
    crate::note!(language = value, "language chosen");
    // Django's `LANGUAGE_COOKIE_*`: a year, on the session's domain, Secure in production.
    let cookie = crate::django_cookie::header(
        "django_language",
        value,
        &crate::django_cookie::Attributes {
            domain: crate::django_cookie::session_domain(),
            max_age: Some(LANGUAGE_COOKIE_AGE),
            now: laravel::time::Timestamp::now().as_second(),
            http_only: false,
            secure: crate::django_cookie::secure(),
        },
    );
    let mut response = redirect.into_response();
    response.headers_mut().append(
        "set-cookie",
        cookie
            .parse()
            .map_err(|error| laravel::Error::msg(format!("the language cookie: {error}")))?,
    );
    Ok(response)
}

/// Django's `LANGUAGE_COOKIE_AGE`.
const LANGUAGE_COOKIE_AGE: i64 = 60 * 60 * 24 * 365;
