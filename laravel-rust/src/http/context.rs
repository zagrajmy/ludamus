//! What every page needs to know about a request: which sphere the host serves,
//! who is signed in (from Django's own session cookie), and which language to answer in.

use laravel::db;
use laravel::prelude::*;
use laravel::time::{Timestamp, tz::TimeZone};
use serde::Serialize;
use ts_rs::TS;

use crate::avatar::Avatar;
use crate::django_session;
use crate::http::panel::MANAGER_ROLE;
use crate::http::shell::display_name;
use crate::stamp::Stamp;

#[derive(Debug, Clone, Serialize, db::FromRow)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Sphere {
    pub(crate) id: i64,
    pub(crate) name: String,
    pub(crate) logo: String,
    pub(crate) encounters_policy: String,
    pub(crate) domain: String,
}

#[derive(Debug, Clone, db::FromRow)]
pub(crate) struct Viewer {
    pub(crate) id: i64,
    pub(crate) name: String,
    pub(crate) username: String,
    pub(crate) email: String,
    pub(crate) avatar_url: String,
    pub(crate) uploaded_avatar: String,
    pub(crate) avatar_source: String,
    pub(crate) is_superuser: bool,
    pub(crate) sphere_role: Option<String>,
    pub(crate) language: String,
    pub(crate) age_band: String,
    pub(crate) privacy_revision: String,
    pub(crate) email_verified: bool,
    pub(crate) pending_email: String,
}

impl Viewer {
    /// Django's `display_avatar_url`.
    pub(crate) fn avatar(&self) -> Option<String> {
        Avatar {
            source: &self.avatar_source,
            uploaded: &self.uploaded_avatar,
            provider: &self.avatar_url,
            email: &self.email,
        }
        .url()
    }

    /// The name others see, or the username where that leaves nothing.
    pub(crate) fn shown_name(&self) -> String {
        let shown = display_name(&self.name, &self.email);
        if shown.is_empty() { self.username.clone() } else { shown }
    }

    /// Django's `Capability.PANEL_WRITE`: the sphere's manager role, or a superuser.
    pub(crate) fn may_write_panel(&self) -> bool {
        self.is_superuser || self.sphere_role.as_deref() == Some(MANAGER_ROLE)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub(crate) enum Locale {
    En,
    Pl,
}

impl Locale {
    pub(crate) const fn code(self) -> &'static str {
        match self {
            Self::En => "en",
            Self::Pl => "pl",
        }
    }
}

pub(crate) struct Context {
    pub(crate) sphere: Sphere,
    pub(crate) root_sphere: Sphere,
    pub(crate) viewer: Option<Viewer>,
    pub(crate) locale: Locale,
    pub(crate) path: String,
    pub(crate) query: Option<String>,
    pub(crate) now: Timestamp,
    pub(crate) zone: TimeZone,
    pub(crate) scheme: &'static str,
    /// Django's `hide_email_verification_banner` cookie: the visitor put the nag off for a while.
    pub(crate) email_nag_dismissed: bool,
}

async fn sphere_by_domain(domain: &str) -> laravel::Result<Option<Sphere>> {
    db::query!(
        "SELECT sphere.id AS id, sphere.name AS name, sphere.logo AS logo, sphere.encounters_policy AS encounters_policy, django_site.domain AS domain \
         FROM sphere JOIN django_site ON django_site.id = sphere.site_id \
         WHERE django_site.domain = {domain} LIMIT 1"
    )
    .select_one_as()
    .await
}

/// The root sphere's site: Django's `SITE_ID`.
const ROOT_SITE: i64 = 1;

#[derive(db::FromRow)]
struct Placed {
    site_id: i64,
    id: i64,
    name: String,
    logo: String,
    encounters_policy: String,
    domain: String,
}

/// The sphere `domain` serves and the root sphere, read together: every page needs both, and on
/// the root's own domain they are one row.
async fn sphere_and_root(domain: &str) -> laravel::Result<(Option<Sphere>, Option<Sphere>)> {
    // Keep both alternatives on django_site so its domain and primary key indexes can be used before the join.
    let placed: Vec<Placed> = db::query!(
        "SELECT sphere.site_id AS site_id, sphere.id AS id, sphere.name AS name, sphere.logo AS logo, \
                sphere.encounters_policy AS encounters_policy, django_site.domain AS domain \
         FROM sphere JOIN django_site ON django_site.id = sphere.site_id \
         WHERE django_site.domain = {domain} OR django_site.id = {ROOT_SITE} LIMIT 2"
    )
    .select_as()
    .await?;
    let sphere = |wanted: &dyn Fn(&Placed) -> bool| {
        placed.iter().find(|row| wanted(row)).map(|row| Sphere {
            id: row.id,
            name: row.name.clone(),
            logo: row.logo.clone(),
            encounters_policy: row.encounters_policy.clone(),
            domain: row.domain.clone(),
        })
    };
    Ok((
        sphere(&|row| row.domain == domain),
        sphere(&|row| row.site_id == ROOT_SITE),
    ))
}

/// The root sphere's domain, where links to the site's own pages point.
///
/// # Errors
///
/// Returns the database's error, or a 500 when the root sphere is missing.
pub(crate) async fn root_domain() -> laravel::Result<String> {
    Ok(sphere_by_site(ROOT_SITE).await?.or_abort(500)?.domain)
}

async fn sphere_by_site(site_id: i64) -> laravel::Result<Option<Sphere>> {
    db::query!(
        "SELECT sphere.id AS id, sphere.name AS name, sphere.logo AS logo, sphere.encounters_policy AS encounters_policy, django_site.domain AS domain \
         FROM sphere JOIN django_site ON django_site.id = sphere.site_id \
         WHERE sphere.site_id = {site_id} LIMIT 1"
    )
    .select_one_as()
    .await
}

async fn viewer(user_id: i64, sphere_id: i64) -> laravel::Result<Option<Viewer>> {
    db::query!(
        "SELECT \"user\".id AS id, \"user\".name AS name, \"user\".username AS username, \"user\".email AS email,
           \"user\".avatar_source AS avatar_source, \"user\".uploaded_avatar AS uploaded_avatar, \"user\".avatar_url AS avatar_url,
           \"user\".is_superuser AS is_superuser,
           (SELECT role FROM sphere_managers
              WHERE sphere_managers.sphere_id = {sphere_id} AND sphere_managers.user_id = \"user\".id
              LIMIT 1) AS sphere_role,
           \"user\".language AS language, \"user\".age_band AS age_band, CAST(\"user\".privacy_revision AS TEXT) AS privacy_revision,
           \"user\".email_verified AS email_verified, \"user\".pending_email AS pending_email
         FROM \"user\" WHERE \"user\".id = {user_id} AND \"user\".is_active = TRUE LIMIT 1"
    )
    .select_one_as()
    .await
}

/// Django's `LocaleMiddleware`: the language cookie, then `Accept-Language`, then Polish.
fn negotiate(cookie: Option<&str>, header: Option<&str>) -> Locale {
    stated(cookie, header).unwrap_or(Locale::Pl)
}

/// The request's language for a page drawn without a [`Context`], such as the error page.
pub(crate) fn request_locale(request: &Request) -> Locale {
    negotiate(
        request.cookie("django_language").as_deref(),
        request.header("accept-language"),
    )
}

/// The language the browser names (the cookie, then `Accept-Language` by quality up to `*`),
/// without `LocaleMiddleware`'s fallback.
fn stated(cookie: Option<&str>, header: Option<&str>) -> Option<Locale> {
    match cookie {
        Some("en") => return Some(Locale::En),
        Some("pl") => return Some(Locale::Pl),
        _ => {}
    }

    let mut ranges: Vec<(f32, &str)> = header
        .unwrap_or("")
        .split(',')
        .filter_map(|range| {
            let mut parts = range.trim().split(';');
            let tag = parts.next()?.trim();
            let quality = parts
                .find_map(|part| part.trim().strip_prefix("q="))
                .map_or(1.0, |q| q.parse().unwrap_or(0.0));
            (!tag.is_empty()).then_some((quality, tag))
        })
        .collect();
    ranges.sort_by(|left, right| right.0.total_cmp(&left.0));

    for (_, tag) in ranges {
        if tag == "*" {
            break;
        }
        match tag.split('-').next().map(str::to_ascii_lowercase).as_deref() {
            Some("en") => return Some(Locale::En),
            Some("pl") => return Some(Locale::Pl),
            _ => {}
        }
    }

    None
}

/// Django's `UserLanguageMiddleware`: a signed-in browser's stated language is recorded on
/// the account, which notifications to it are written in; only a change is written.
async fn remember_language(viewer: &Viewer, stated: Option<Locale>) -> laravel::Result<()> {
    let Some(stated) = stated else {
        return Ok(());
    };
    let code = stated.code();
    if viewer.language == code {
        return Ok(());
    }
    let user_id = viewer.id;
    db::query!("UPDATE \"user\" SET language = {code} WHERE id = {user_id}")
        .update()
        .await?;
    tracing::debug!(user_id, language = code, "user now browses in a new language");
    Ok(())
}

/// Django's `_subscribe_visit` middleware: a signed-in visit follows the sphere, once.
async fn subscribe_visit(user_id: i64, sphere_id: i64, now: &Stamp) -> laravel::Result<()> {
    // NOTE: read first, so a visit that changes nothing takes no write lock.
    let known = db::query!(
        "SELECT COUNT(*) FROM notification_subscription WHERE user_id = {user_id} AND sphere_id = {sphere_id}"
    )
    .scalar::<i64>()
    .await?
    .unwrap_or(0);
    if known > 0 {
        return Ok(());
    }
    let added = db::query!(
        "INSERT INTO notification_subscription (muted, source, creation_time, sphere_id, user_id)
         VALUES (FALSE, 'visit', {now}, {sphere_id}, {user_id})
         ON CONFLICT (user_id, sphere_id) DO NOTHING"
    )
    .update()
    .await?;
    if added > 0 {
        crate::note!(user_id, sphere_id, "sphere followed on visit");
    }
    Ok(())
}

/// The time as Django keeps it (`crate::stamp`).
#[must_use]
pub(crate) fn stored(timestamp: Timestamp) -> Stamp {
    Stamp::at(timestamp)
}

/// The 404 for a path no route answers. Django's middleware has resolved the sphere and the
/// language by then, so its event names both; so does this one.
pub(crate) async fn unrouted(request: Request) -> laravel::Result<Response> {
    let host = request.header("host").unwrap_or_default().to_owned();
    if let Some(sphere) = sphere_by_domain(&host).await? {
        crate::wide_event::annotate(&request, "sphere_id", sphere.id);
    }
    let locale = negotiate(
        request.cookie("django_language").as_deref(),
        request.header("accept-language"),
    );
    crate::wide_event::annotate(&request, "language", locale.code());
    if let Some(recovered) = crate::http::url_recovery::recover(&request).await? {
        return Ok(recovered);
    }
    if request.method().as_str() == "GET" {
        let context = Context::load(&request).await?;
        return crate::http::handlers::not_found::page(&context).await;
    }
    Err(laravel::abort(404))
}

impl Context {
    pub(crate) async fn load(request: &Request) -> laravel::Result<Self> {
        let host = request.header("host").unwrap_or_default().to_owned();
        let (sphere, root_sphere) = sphere_and_root(&host).await?;
        let sphere = sphere.or_abort(404)?;
        let root_sphere = root_sphere.or_abort(500)?;
        let now = laravel::now().timestamp();

        let user_id = match django_session::session_key(request) {
            Some(key) => {
                let secret = laravel::config().section::<django_session::Django>().secret_key.clone();
                django_session::user_id(&key, &secret, &stored(now)).await?
            }
            None => None,
        };
        let viewer = match user_id {
            Some(id) => viewer(id, sphere.id).await?,
            None => None,
        };

        let language = request.cookie("django_language");
        let locale = negotiate(language.as_deref(), request.header("accept-language"));
        if let Some(viewer) = viewer.as_ref() {
            remember_language(viewer, stated(language.as_deref(), request.header("accept-language"))).await?;
            subscribe_visit(viewer.id, sphere.id, &stored(now)).await?;
        }
        crate::wide_event::annotate(request, "sphere_id", sphere.id);
        crate::wide_event::annotate(request, "user_id", viewer.as_ref().map(|viewer| viewer.id));
        if viewer.as_ref().is_some_and(|viewer| viewer.is_superuser) {
            crate::wide_event::annotate(request, "user_staff", true);
        }
        crate::wide_event::annotate(request, "language", locale.code());
        let uri = request.uri();

        Ok(Self {
            sphere,
            root_sphere,
            viewer,
            locale,
            path: uri.path().to_owned(),
            query: uri.query().map(str::to_owned),
            now,
            zone: TimeZone::get("Europe/Warsaw").unwrap_or(TimeZone::UTC),
            scheme: crate::deployment::request_scheme(request),
            email_nag_dismissed: request
                .cookie("hide_email_verification_banner")
                .is_some_and(|value| !value.is_empty()),
        })
    }

    #[must_use]
    pub(crate) fn now_stored(&self) -> Stamp {
        stored(self.now)
    }

    #[must_use]
    pub(crate) fn may_write_panel(&self) -> bool {
        self.viewer.as_ref().is_some_and(Viewer::may_write_panel)
    }

    /// Django's `read_public_event`: an event is open once published, or when unlisted, and to
    /// the panel's people before that.
    #[must_use]
    pub(crate) fn may_open(&self, publication_time: Option<&str>, visibility: &str) -> bool {
        let published = publication_time.is_some_and(|at| at <= self.now_stored().as_str());
        published || visibility == "unlisted" || self.has_panel_access()
    }

    #[must_use]
    pub(crate) fn has_panel_access(&self) -> bool {
        self.viewer
            .as_ref()
            .is_some_and(|viewer| viewer.is_superuser || viewer.sphere_role.is_some())
    }

    /// Django's `SHORT_DATETIME_FORMAT` in the reader's language and zone (Polish `d-m-Y  H:i`,
    /// its two spaces collapsed as HTML shows them).
    pub(crate) fn short_datetime(&self, stored: &str) -> String {
        let format = match self.locale {
            Locale::Pl => "d-m-Y H:i",
            Locale::En => "m/d/Y P",
        };
        self.local(stored)
            .map_or_default(|at| crate::dates::render(self.locale, &at, format))
    }

    #[must_use]
    pub(crate) const fn is_root_sphere(&self) -> bool {
        self.sphere.id == self.root_sphere.id
    }

    #[must_use]
    pub(crate) fn sphere_origin(&self) -> String {
        format!("{}://{}", self.scheme, self.sphere.domain)
    }

    #[must_use]
    pub(crate) fn root_origin(&self) -> String {
        format!("{}://{}", self.scheme, self.root_sphere.domain)
    }

    #[must_use]
    pub(crate) fn absolute_url(&self) -> String {
        self.query.as_ref().map_or_else(
            || format!("{}{}", self.sphere_origin(), self.path),
            |query| format!("{}{}?{query}", self.sphere_origin(), self.path),
        )
    }

    /// Django's `request.get_full_path`: the path with its query string.
    #[must_use]
    pub(crate) fn full_path(&self) -> String {
        self.query
            .as_ref()
            .map_or_else(|| self.path.clone(), |query| format!("{}?{query}", self.path))
    }

    /// Django's `redirect_to_login`: the page that says why a sign-in is needed, then back here.
    pub(crate) fn sign_in_first(&self) -> Response {
        let next = crate::percent::path(&self.full_path());
        Redirect::to(format!("/crowd/login-required/?next={next}")).into_response()
    }

    #[must_use]
    pub(crate) fn local(&self, stored: &str) -> Option<laravel::time::ZonedDateTime> {
        parse_stored(stored).map(|timestamp| timestamp.to_zoned_datetime(self.zone.clone()))
    }

    /// A stored datetime as a `datetime-local` input shows it, in the event's zone.
    #[must_use]
    pub(crate) fn local_input(&self, stored: &str) -> String {
        self.local(stored)
            .map_or_default(|at| at.strftime("%Y-%m-%dT%H:%M").to_string())
    }

    /// Django's `DateTimeField` with the `%Y-%m-%dT%H:%M` input format: a `datetime-local`
    /// value read in the event's zone, stored as UTC text; `None` for a moment no column holds.
    #[must_use]
    pub(crate) fn stored_from_input(&self, value: &str) -> Option<Stamp> {
        let civil: laravel::time::civil::DateTime = value.trim().parse().ok()?;
        let at = civil.to_zoned_datetime(self.zone.clone()).ok()?.timestamp();
        // NOTE: the first hours of year 1 east of Greenwich are in year 0 in UTC, and Postgres has
        // no year 0.
        (at.to_zoned_datetime(TimeZone::UTC).year() > 0).then(|| stored(at))
    }
}

/// Django's `get_client_ip`: Cloudflare's `CF-Connecting-IP`, else the rightmost
/// `X-Forwarded-For` entry (the one our own proxy appended), else the peer; the first that
/// parses as an address wins.
#[must_use]
pub(crate) fn client_ip(request: &Request) -> String {
    let parsed = |value: &str| value.trim().parse::<std::net::IpAddr>().ok();
    request
        .header("cf-connecting-ip")
        .and_then(parsed)
        .or_else(|| {
            request
                .header("x-forwarded-for")
                .and_then(|list| list.rsplit(',').next())
                .and_then(parsed)
        })
        .unwrap_or_else(|| request.ip())
        .to_string()
}

#[must_use]
pub(crate) fn parse_stored(stored: &str) -> Option<Timestamp> {
    let trimmed = stored.trim_end_matches('Z').trim_end_matches("+00:00");
    let civil: laravel::time::civil::DateTime = trimmed.replace(' ', "T").parse().ok()?;
    civil
        .to_zoned_datetime(TimeZone::UTC)
        .ok()
        .map(|zoned| zoned.timestamp())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_language_cookie_wins_over_the_header() {
        assert_eq!(negotiate(Some("en"), Some("pl")), Locale::En);
    }

    #[test]
    fn the_header_is_read_by_quality() {
        assert_eq!(negotiate(None, Some("de;q=0.9, en-US;q=0.8, pl;q=0.1")), Locale::En);
        assert_eq!(negotiate(None, Some("fr")), Locale::Pl);
    }
}
