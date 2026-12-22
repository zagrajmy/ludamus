//! The navbar, footer and command menu data every page renders.

use laravel::db;
use laravel::head::{self, Head};
use serde::Serialize;
use sha2::{Digest, Sha256};
use ts_rs::TS;

use crate::analytics::{self, PosthogConfig};
use crate::django_session::hex;
use crate::http::context::{Context, Locale, Viewer};
use crate::http::handlers::parley;

const NAVBAR_NOTIFICATION_LIMIT: i64 = 10;
const SUPPORT_EMAIL: &str = "support@zagrajmy.net";

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct Links {
    home: String,
    sphere_home: String,
    about: String,
    dashboard: String,
    login: String,
    logout: &'static str,
    profile: &'static str,
    panel: Option<&'static str>,
    board: Option<String>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct ShellViewer {
    name: String,
    email: String,
    avatar_url: Option<String>,
}

#[derive(Serialize, TS, db::FromRow)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct Notification {
    id: i64,
    title: String,
    body: String,
    is_read: bool,
    // Content notifications have no destination and open in the overlay.
    has_url: bool,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct Notifications {
    items: Vec<Notification>,
    unread: i64,
}

/// Django's `email-verification-banner.html`: which of its two sentences the nag shows.
#[derive(Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub(crate) enum EmailNag {
    /// An address is on file, or one is pending: verify it.
    Verify,
    /// No address at all: add one.
    Add,
}

fn email_nag(context: &Context) -> Option<EmailNag> {
    let viewer = context.viewer.as_ref()?;
    if viewer.email_verified || context.email_nag_dismissed {
        return None;
    }
    Some(if viewer.email.is_empty() && viewer.pending_email.is_empty() {
        EmailNag::Add
    } else {
        EmailNag::Verify
    })
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ShellProps")]
pub(crate) struct Shell {
    locale: Locale,
    path: String,
    request_url: String,
    sphere_name: String,
    sphere_logo: Option<String>,
    is_root_sphere: bool,
    links: Links,
    viewer: Option<ShellViewer>,
    notifications: Option<Notifications>,
    support_email: &'static str,
    year: i16,
    // Django's `posthog_config`: present only where the consent banner may ask.
    posthog: Option<PosthogConfig>,
    // Django's `PARLEY_OPEN`: the chat's root and launcher are drawn.
    parley_open: bool,
    // The nag for a signed-in person whose address is not verified, unless they put it off.
    email_nag: Option<EmailNag>,
}

/// Django's `display_name`: the name unless it is empty or an email, else the email's local part.
#[must_use]
pub(crate) fn display_name(name: &str, email: &str) -> String {
    let name = name.trim();
    if !name.is_empty() && !name.contains('@') {
        return name.to_owned();
    }
    email.split('@').next().unwrap_or_default().to_owned()
}

#[must_use]
pub(crate) fn gravatar(email: &str) -> Option<String> {
    let normalized = email.trim().to_lowercase();
    (!normalized.is_empty()).then(|| {
        let digest = Sha256::digest(normalized.as_bytes());
        format!("https://www.gravatar.com/avatar/{}?s=64&d=blank", hex(&digest))
    })
}

fn shell_viewer(viewer: &Viewer) -> ShellViewer {
    let shown = display_name(&viewer.name, &viewer.email);
    ShellViewer {
        name: if shown.is_empty() {
            viewer.username.clone()
        } else {
            shown
        },
        email: viewer.email.clone(),
        avatar_url: if viewer.use_gravatar || viewer.avatar_url.is_empty() {
            gravatar(&viewer.email)
        } else {
            Some(viewer.avatar_url.clone())
        },
    }
}

/// The viewer's newest notifications, newest first.
pub(crate) async fn recent_notifications(user_id: i64, limit: i64) -> laravel::Result<Vec<Notification>> {
    db::query!(
        "SELECT id, title, body, (read_at IS NOT NULL) AS is_read, url <> '' AS has_url FROM notification
         WHERE recipient_id = {user_id} ORDER BY creation_time DESC, id DESC
         LIMIT {limit}"
    )
    .select_as()
    .await
}

async fn notifications(user_id: i64) -> laravel::Result<Notifications> {
    let items = recent_notifications(user_id, NAVBAR_NOTIFICATION_LIMIT).await?;
    let unread = db::query!("SELECT COUNT(*) FROM notification WHERE recipient_id = {user_id} AND read_at IS NULL")
        .scalar::<i64>()
        .await?
        .unwrap_or(0);

    Ok(Notifications { items, unread })
}

pub(crate) fn encode_next(url: &str) -> String {
    url.bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' | b'/' => char::from(byte).to_string(),
            _ => format!("%{byte:02X}"),
        })
        .collect()
}

pub(crate) async fn shell(context: &Context) -> laravel::Result<Shell> {
    let root = context.root_origin();
    let notifications = match &context.viewer {
        Some(viewer) => Some(notifications(viewer.id).await?),
        None => None,
    };

    Ok(Shell {
        locale: context.locale,
        path: context.path.clone(),
        // NOTE: Django's `report_url`: the page without its query string, which may carry a token.
        request_url: format!("{}{}", context.sphere_origin(), context.path),
        sphere_name: context.sphere.name.clone(),
        sphere_logo: (!context.sphere.logo.is_empty()).then(|| crate::uploads::url(&context.sphere.logo)),
        is_root_sphere: context.is_root_sphere(),
        links: Links {
            home: format!("{root}/"),
            sphere_home: format!("{}/", context.sphere_origin()),
            about: format!("{root}/about/"),
            dashboard: format!("{root}/dashboard/"),
            login: format!("/crowd/auth0/do/login?next={}", encode_next(&context.absolute_url())),
            logout: "/crowd/auth0/do/logout",
            profile: "/crowd/profile/",
            panel: context.has_panel_access().then_some("/panel/"),
            board: crate::deployment::board_public(&crate::deployment::settings()).then(|| format!("{root}/board/")),
        },
        viewer: context.viewer.as_ref().map(shell_viewer),
        notifications,
        support_email: SUPPORT_EMAIL,
        year: context.now.to_zoned_datetime(context.zone.clone()).year(),
        posthog: context
            .viewer
            .as_ref()
            .and_then(|viewer| analytics::config(viewer.id, &viewer.age_band, &viewer.privacy_revision)),
        parley_open: parley::is_open(context).await?,
        email_nag: email_nag(context),
    })
}

/// Django's `<title>`: the page, the sphere when the page asks for it, and "Zagrajmy" off the root sphere.
#[must_use]
pub(crate) fn page_title(context: &Context, name: &str, sphere_suffix: bool) -> String {
    let mut parts = vec![name.to_owned()];
    if sphere_suffix {
        parts.push(context.sphere.name.clone());
    }
    if !context.is_root_sphere() {
        parts.push("Zagrajmy".to_owned());
    }
    parts.retain(|part| !part.is_empty());
    parts.join(" • ")
}

/// Puts a title made by [`page_title`] in the page's `<head>`.
pub(crate) fn show_title(title: String) {
    head::merge(Head::new().exact_title(title));
}

/// [`page_title`] straight into the page's `<head>`.
pub(crate) fn set_title(context: &Context, name: &str, sphere_suffix: bool) {
    let title = page_title(context, name, sphere_suffix);
    // Django's `base.html` blocks: every page unfurls with its title and the default
    // description unless it sets its own preview afterwards.
    set_preview(
        context,
        &Preview {
            title: &title,
            description: &default_description(context),
            image: None,
        },
    );
    show_title(title);
}

/// Django's link-preview tags from `base.html`: what a crawler that runs no script unfurls.
pub(crate) struct Preview<'a> {
    pub(crate) title: &'a str,
    pub(crate) description: &'a str,
    pub(crate) image: Option<&'a str>,
}

/// Django's `default_description` in `base.html`: a sphere's programme, or the product's pitch
/// on the root sphere.
#[must_use]
pub(crate) fn default_description(context: &Context) -> String {
    if context.is_root_sphere() {
        context.locale.t(
            "A convention without spreadsheet chaos. Programme proposals, a schedule of rooms and tracks, sign-ups with seat limits and a waitlist.",
        )
    } else {
        context
            .locale
            .t("Programme and sign-ups for %(sphere)s.")
            .replace("%(sphere)s", &context.sphere.name)
    }
}

pub(crate) fn set_preview(context: &Context, preview: &Preview<'_>) {
    let origin = context.sphere_origin();
    let image = match preview.image.filter(|url| !url.is_empty()) {
        Some(url) if url.starts_with("http") => url.to_owned(),
        Some(url) => format!("{origin}{url}"),
        None => format!("{origin}/static/og-image.jpg"),
    };
    head::merge(
        Head::new()
            .meta("description", preview.description)
            .meta("og:type", "website")
            .meta("og:url", context.absolute_url())
            .meta("og:site_name", context.sphere.name.clone())
            .meta("og:title", preview.title)
            .meta("og:description", preview.description)
            .meta("og:image", image.clone())
            .meta("twitter:card", "summary_large_image")
            .meta("twitter:title", preview.title)
            .meta("twitter:description", preview.description)
            .meta("twitter:image", image),
    );
}

/// Django's `Truncator(..).words(20)` over the plain text of a description.
#[must_use]
pub(crate) fn summary(plain: &str) -> String {
    const SUMMARY_WORDS: usize = 20;
    let words: Vec<&str> = plain.split_whitespace().collect();
    if words.len() <= SUMMARY_WORDS {
        return words.join(" ");
    }
    format!(
        "{}…",
        words.iter().take(SUMMARY_WORDS).copied().collect::<Vec<_>>().join(" ")
    )
}
