//! The switches Django's settings derive from `ENV` and its neighbours: whether this is
//! production, which scheme a request came in on, and which origin a link built away from a
//! request (a mail, a notification, a job) names.

use laravel::config::Section;
use laravel::prelude::*;

#[derive(Clone, Section)]
pub(crate) struct Deployment {
    #[env("ENV")]
    pub(crate) env: String,
}

#[must_use]
pub(crate) fn settings() -> Deployment {
    laravel::config().section::<Deployment>().clone()
}

/// Django's `IS_PRODUCTION`.
#[must_use]
pub(crate) fn is_production() -> bool {
    settings().env == "production"
}

/// Django's `request.scheme`: this server speaks plain HTTP, and only production trusts the
/// proxy's `X-Forwarded-Proto` (`SECURE_PROXY_SSL_HEADER`).
#[must_use]
pub(crate) fn request_scheme(request: &Request) -> &'static str {
    if is_production() && request.header("x-forwarded-proto") == Some("https") {
        "https"
    } else {
        "http"
    }
}

/// Django's `request.build_absolute_uri("/")` without the slash: the request's scheme and host.
#[must_use]
pub(crate) fn request_origin(request: &Request) -> String {
    format!(
        "{}://{}",
        request_scheme(request),
        request.header("host").unwrap_or_default()
    )
}

/// Django's `links.absolute_url`: a link built without a request names a sphere's domain over
/// HTTPS, except on a local domain.
#[must_use]
pub(crate) fn link_origin(domain: &str) -> String {
    let scheme = if domain.contains("localhost") { "http" } else { "https" };
    format!("{scheme}://{domain}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_link_names_https_except_on_a_local_domain() {
        assert_eq!(link_origin("zagrajmy.net"), "https://zagrajmy.net");
        assert_eq!(link_origin("ludamus.localhost:8000"), "http://ludamus.localhost:8000");
    }
}
