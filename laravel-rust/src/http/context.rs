//! What every page needs to know about a request: which sphere the host serves,
//! who is signed in (from Django's own session cookie), and which language to answer in.

use laravel::db;
use laravel::prelude::*;
use laravel::time::{Timestamp, tz::TimeZone};
use serde::Serialize;

use crate::django_session;

#[derive(Debug, Clone, Serialize, db::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Sphere {
    pub id: i64,
    pub name: String,
    pub logo: String,
    pub encounters_policy: String,
    pub domain: String,
}

#[derive(Debug, Clone, db::FromRow)]
pub struct Viewer {
    pub id: i64,
    pub name: String,
    pub username: String,
    pub email: String,
    pub avatar_url: String,
    pub use_gravatar: bool,
    pub is_superuser: bool,
    pub sphere_role: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Locale {
    En,
    Pl,
}

pub struct Context {
    pub sphere: Sphere,
    pub root_sphere: Sphere,
    pub viewer: Option<Viewer>,
    pub locale: Locale,
    pub path: String,
    pub query: Option<String>,
    pub now: Timestamp,
    pub zone: TimeZone,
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
        "SELECT user.id AS id, user.name AS name, user.username AS username, user.email AS email,
           CASE
             WHEN user.avatar_source = 'uploaded' AND user.uploaded_avatar <> '' THEN '/media/' || user.uploaded_avatar
             WHEN user.avatar_source = 'provider' AND user.avatar_url <> '' THEN user.avatar_url
             WHEN user.avatar_source = 'gravatar' AND user.email <> '' THEN ''
             WHEN user.avatar_url <> '' THEN user.avatar_url
             ELSE ''
           END AS avatar_url,
           (user.avatar_url = '' OR user.avatar_source = 'gravatar') AND user.email <> ''
             AND NOT (user.avatar_source = 'uploaded' AND user.uploaded_avatar <> '') AS use_gravatar,
           user.is_superuser AS is_superuser,
           (SELECT role FROM sphere_managers
              WHERE sphere_managers.sphere_id = {sphere_id} AND sphere_managers.user_id = user.id
              LIMIT 1) AS sphere_role
         FROM user WHERE user.id = {user_id} AND user.is_active = 1 LIMIT 1"
    )
    .select_one_as()
    .await
}

/// Django's `LocaleMiddleware`: the language cookie, then `Accept-Language`, then Polish.
fn negotiate(cookie: Option<&str>, header: Option<&str>) -> Locale {
    match cookie {
        Some("en") => return Locale::En,
        Some("pl") => return Locale::Pl,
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
            Some("en") => return Locale::En,
            Some("pl") => return Locale::Pl,
            _ => {}
        }
    }

    Locale::Pl
}

/// Django stores datetimes as UTC text with microseconds, which sorts and compares as text.
pub fn stored(timestamp: Timestamp) -> String {
    timestamp.strftime("%Y-%m-%d %H:%M:%S%.6f").to_string()
}

impl Context {
    pub async fn load(request: &Request) -> laravel::Result<Self> {
        let host = request.header("host").unwrap_or_default().to_owned();
        let sphere = sphere_by_domain(&host).await?.or_abort(404)?;
        let root_sphere = sphere_by_site(1).await?.or_abort(500)?;
        let now = laravel::now().timestamp();

        let user_id = match request.cookie("sessionid") {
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
        })
    }

    pub fn now_stored(&self) -> String {
        stored(self.now)
    }

    pub fn has_panel_access(&self) -> bool {
        self.viewer
            .as_ref()
            .is_some_and(|viewer| viewer.is_superuser || viewer.sphere_role.is_some())
    }

    pub fn is_root_sphere(&self) -> bool {
        self.sphere.id == self.root_sphere.id
    }

    pub fn sphere_origin(&self) -> String {
        format!("http://{}", self.sphere.domain)
    }

    pub fn root_origin(&self) -> String {
        format!("http://{}", self.root_sphere.domain)
    }

    pub fn absolute_url(&self) -> String {
        match &self.query {
            Some(query) => format!("{}{}?{query}", self.sphere_origin(), self.path),
            None => format!("{}{}", self.sphere_origin(), self.path),
        }
    }

    pub fn local(&self, stored: &str) -> Option<laravel::time::ZonedDateTime> {
        parse_stored(stored).map(|timestamp| timestamp.to_zoned_datetime(self.zone.clone()))
    }
}

pub fn parse_stored(stored: &str) -> Option<Timestamp> {
    let trimmed = stored.trim_end_matches('Z').trim_end_matches("+00:00");
    let civil: laravel::time::civil::DateTime = trimmed.replace(' ', "T").parse().ok()?;
    civil.to_zoned_datetime(TimeZone::UTC).ok().map(|zoned| zoned.timestamp())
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
