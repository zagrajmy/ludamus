//! The switches Django's settings derive from `ENV` and its neighbours: whether this is
//! production, which scheme a request came in on, and which origin a link built away from a
//! request (a mail, a notification, a job) names.

use laravel::config::Section;
use laravel::prelude::*;

#[derive(Clone, Section)]
pub(crate) struct Deployment {
    #[env("ENV")]
    pub(crate) env: String,
    #[env("IS_STAGING")]
    pub(crate) is_staging: String,
    #[env("ENABLE_CSP")]
    pub(crate) enable_csp: String,
    #[env("ROOT_DOMAIN")]
    pub(crate) root_domain: String,
    #[env("POSTHOG_API_KEY")]
    pub(crate) posthog_api_key: String,
    #[env("POSTHOG_HOST", default = "https://eu.i.posthog.com")]
    pub(crate) posthog_host: String,
    #[env("POSTHOG_ASSETS_HOST", default = "https://eu-assets.i.posthog.com")]
    pub(crate) posthog_assets_host: String,
    #[env("PARLEY_AGENT_HOST")]
    pub(crate) parley_agent_host: String,
    #[env("MAIL_POSTAL_ADDRESS")]
    pub(crate) mail_postal_address: String,
    #[env("ENCOUNTER_REPLY_EMAIL")]
    pub(crate) encounter_reply_email: String,
    #[env("ENCOUNTER_REPLY_WEBHOOK_SECRET")]
    pub(crate) encounter_reply_webhook_secret: String,
    #[env("SESSION_COOKIE_DOMAIN")]
    pub(crate) session_cookie_domain: String,
    #[env("ALLOWED_HOSTS", default = "localhost")]
    pub(crate) allowed_hosts: String,
    #[env("GIT_COMMIT_SHA", default = "unknown")]
    pub(crate) git_commit_sha: String,
    #[env("SCHEDULER_MODE", default = "dbos")]
    pub(crate) scheduler_mode: String,
    #[env("BOARD_LIMITS_ENFORCED", default = "true")]
    pub(crate) board_limits_enforced: String,
}

/// Django's `ALLOWED_HOSTS` as the framework's `TrustHosts` patterns: `.example.com` is the domain
/// and every subdomain, `*` any host. `ENV=development` adds the local names Django adds.
#[must_use]
pub(crate) fn trusted_hosts(settings: &Deployment) -> Vec<String> {
    let local: &[&str] = if settings.env == "development" {
        &[".localhost", ".local", "localhost", "127.0.0.1"]
    } else {
        &[]
    };
    settings
        .allowed_hosts
        .split(',')
        .map(str::trim)
        .filter(|host| !host.is_empty())
        .chain(local.iter().copied())
        .flat_map(|host| {
            host.strip_prefix('.').map_or_else(
                || vec![host.to_owned()],
                |domain| vec![domain.to_owned(), format!("*.{domain}")],
            )
        })
        .collect()
}

/// Django's `IS_STAGING`, as django-environ reads it.
fn is_staging(settings: &Deployment) -> bool {
    matches!(
        settings.is_staging.trim().to_lowercase().as_str(),
        "true" | "on" | "ok" | "y" | "yes" | "1"
    )
}

/// Django's `BOARD_PUBLIC`, which is `IS_STAGING`: the board is linked from the account and
/// command menus on staging only.
#[must_use]
pub(crate) fn board_public(settings: &Deployment) -> bool {
    is_staging(settings)
}

/// Django's `branding`: the tab icon tells staging, production and a laptop apart.
#[must_use]
pub(crate) fn favicon(settings: &Deployment) -> &'static str {
    if is_staging(settings) {
        "favicon-staging.svg"
    } else if settings.env == "production" {
        "favicon.svg"
    } else {
        "favicon-dev.svg"
    }
}

#[must_use]
pub(crate) fn settings() -> Deployment {
    laravel::config().section::<Deployment>().clone()
}

/// Django's `MAIL_POSTAL_ADDRESS`: the sender's postal address a bulk mail's footer ends with,
/// where one is set.
#[must_use]
pub(crate) fn mail_postal_address() -> Option<String> {
    let address = settings().mail_postal_address.trim().to_owned();
    (!address.is_empty()).then_some(address)
}

/// Django's `SCHEDULER_MODE=cron`: an external cron runs the sweeps, one console command each,
/// instead of the serving processes.
#[must_use]
pub(crate) fn sweeps_run_by_cron() -> bool {
    settings().scheduler_mode.trim() == "cron"
}

/// Django's `identity.commit()`: the deployed commit, shortened to eight characters.
#[must_use]
pub(crate) fn commit() -> String {
    settings().git_commit_sha.chars().take(8).collect()
}

/// Django's `IS_PRODUCTION`.
#[must_use]
pub(crate) fn is_production() -> bool {
    settings().env == "production"
}

/// Django's `ENABLE_CSP`: production, or a deployment that opts in (the e2e server does).
#[must_use]
pub(crate) fn csp_enabled() -> bool {
    let settings = settings();
    settings.env == "production"
        || matches!(
            settings.enable_csp.trim().to_ascii_lowercase().as_str(),
            "1" | "true" | "yes" | "on" | "y"
        )
}

/// Django's `PARLEY_AGENT_HOST`: named, or a deployment's `parley.<ROOT_DOMAIN>`; local runs and
/// tests without one have no Worker.
#[must_use]
pub(crate) fn parley_agent_host(settings: &Deployment) -> Option<String> {
    if !settings.parley_agent_host.is_empty() {
        return Some(settings.parley_agent_host.clone());
    }
    let local = matches!(settings.env.as_str(), "development" | "test");
    (!local && !settings.root_domain.is_empty()).then(|| format!("parley.{}", settings.root_domain))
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
