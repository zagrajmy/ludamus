//! A `Set-Cookie` line as Django writes it: Python's `Morsel.OutputString`, which puts the
//! attributes in alphabetical order, with Django's `SameSite=Lax` and `Path=/`. The cookies Django
//! and this server both set (`sessionid`, `django_language`, `ludamus.privacy`) are then the same
//! bytes from either, so a switch between them changes nothing a browser keeps.

/// The attributes of one cookie.
#[derive(Debug, Clone, Default)]
pub(crate) struct Attributes {
    pub(crate) domain: Option<String>,
    /// `Max-Age`, with the `expires` Django writes beside it, counted from `now`.
    pub(crate) max_age: Option<i64>,
    pub(crate) now: i64,
    pub(crate) http_only: bool,
    pub(crate) secure: bool,
}

/// Django's `SESSION_COOKIE_DOMAIN`, which its language cookie shares (`LANGUAGE_COOKIE_DOMAIN`).
#[must_use]
pub(crate) fn session_domain() -> Option<String> {
    let domain = crate::deployment::settings().session_cookie_domain;
    (!domain.is_empty()).then_some(domain)
}

/// Django's `SESSION_COOKIE_SECURE`, `CSRF_COOKIE_SECURE` and `LANGUAGE_COOKIE_SECURE`: on in
/// production, from `ENV` rather than a variable of their own.
#[must_use]
pub(crate) fn secure() -> bool {
    crate::deployment::is_production()
}

/// `name=value; Domain=…; expires=…; HttpOnly; Max-Age=…; Path=/; SameSite=Lax; Secure`.
#[must_use]
pub(crate) fn header(name: &str, value: &str, attributes: &Attributes) -> String {
    let value = if value.is_empty() { "\"\"" } else { value };
    let mut parts = vec![format!("{name}={value}")];
    if let Some(domain) = &attributes.domain {
        parts.push(format!("Domain={domain}"));
    }
    if let Some(age) = attributes.max_age {
        let expires = laravel::time::Timestamp::from_second(attributes.now.saturating_add(age))
            .unwrap_or(laravel::time::Timestamp::MAX)
            .strftime("%a, %d %b %Y %H:%M:%S GMT");
        parts.push(format!("expires={expires}"));
    }
    if attributes.http_only {
        parts.push("HttpOnly".to_owned());
    }
    if let Some(age) = attributes.max_age {
        parts.push(format!("Max-Age={age}"));
    }
    parts.push("Path=/".to_owned());
    parts.push("SameSite=Lax".to_owned());
    if attributes.secure {
        parts.push("Secure".to_owned());
    }
    parts.join("; ")
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What Django 5.2's `SessionMiddleware` and `response.delete_cookie` send under production
    /// settings with `SESSION_COOKIE_DOMAIN=.zagrajmy.net` (printed by Django itself).
    #[test]
    fn the_bytes_are_djangos() {
        let session = Attributes {
            domain: Some(".zagrajmy.net".to_owned()),
            max_age: Some(2_592_000),
            now: 1_797_179_810,
            http_only: true,
            secure: true,
        };
        assert_eq!(
            header("sessionid", "x3gycmws3drwi2gtyvkkxz7bxm8fu1ex", &session),
            "sessionid=x3gycmws3drwi2gtyvkkxz7bxm8fu1ex; Domain=.zagrajmy.net; \
             expires=Tue, 12 Jan 2027 16:36:50 GMT; HttpOnly; Max-Age=2592000; Path=/; SameSite=Lax; Secure"
        );
        let cleared = Attributes {
            domain: Some(".zagrajmy.net".to_owned()),
            max_age: Some(0),
            now: 0,
            http_only: false,
            secure: false,
        };
        assert_eq!(
            header("sessionid", "", &cleared),
            "sessionid=\"\"; Domain=.zagrajmy.net; expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; Path=/; SameSite=Lax"
        );
        let language = Attributes {
            domain: Some(".zagrajmy.net".to_owned()),
            max_age: Some(31_536_000),
            now: 1_797_179_810,
            http_only: false,
            secure: true,
        };
        assert_eq!(
            header("django_language", "en", &language),
            "django_language=en; Domain=.zagrajmy.net; expires=Mon, 13 Dec 2027 16:36:50 GMT; \
             Max-Age=31536000; Path=/; SameSite=Lax; Secure"
        );
    }
}
