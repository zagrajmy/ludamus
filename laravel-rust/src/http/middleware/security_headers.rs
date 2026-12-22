//! Django's `SecurityMiddleware`, `ContentSecurityPolicyMiddleware`, `XFrameOptionsMiddleware`
//! and `PermissionsPolicyMiddleware` with the settings `edges/settings.py` gives them.
//!
//! Every response gets what Django's defaults send everywhere (`nosniff`, a referrer policy,
//! the opener policy, `X-Frame-Options: DENY`, the permissions policy). Production also
//! redirects plain HTTP to HTTPS and sends HSTS. The enforcing content security policy is sent
//! where Django's `ENABLE_CSP` is on, with a fresh script nonce per request that every inline
//! `<script>` the page template writes carries.

use laravel::http::{HeaderValue, Middleware, Next, Redirect};
use laravel::prelude::*;

use crate::deployment;

/// Django's `PERMISSIONS_POLICY`, sent in every environment.
const PERMISSIONS_POLICY: &str = "camera=(), microphone=(), geolocation=(), payment=(), usb=(), display-capture=()";
/// Django's `SECURE_HSTS_SECONDS`, `SECURE_HSTS_INCLUDE_SUBDOMAINS` and `SECURE_HSTS_PRELOAD`.
const HSTS: &str = "max-age=31536000; includeSubDomains; preload";
/// An uploaded file is shown, never run: an SVG among them cannot script this origin.
const MEDIA_POLICY: &str = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
/// Django's `SECURE_REDIRECT_EXEMPT` names its health check, `/healthz/`; the framework's is `/up`.
const HEALTH_PATHS: [&str; 2] = ["/healthz/", "/up"];
const NONCE_LENGTH: usize = 22;

/// The hosts a page frames, which its policy's `frame-src` names (Django's `tool_page`
/// override); a page without it frames nothing.
#[derive(Debug, Clone, Default)]
pub(crate) struct FrameHosts(pub(crate) Vec<String>);

tokio::task_local! {
    static NONCE: String;
}

/// The nonce this request's inline scripts carry, empty where no policy is sent.
#[must_use]
pub(crate) fn csp_nonce() -> String {
    NONCE.try_with(Clone::clone).unwrap_or_default()
}

/// Django's `CSP_POLICY`, in its directive order, with the `PostHog` and Parley additions.
fn content_security_policy(nonce: &str, settings: &deployment::Deployment, frames: Option<&FrameHosts>) -> String {
    let mut connect = vec!["'self'".to_owned()];
    let analytics = !settings.posthog_api_key.is_empty();
    if analytics {
        let mut hosts = vec![settings.posthog_host.clone(), settings.posthog_assets_host.clone()];
        hosts.sort();
        hosts.dedup();
        connect.extend(hosts);
    }
    if let Some(host) = deployment::parley_agent_host(settings) {
        let local = parley_is_local(&host);
        let (http, websocket) = if local { ("http", "ws") } else { ("https", "wss") };
        connect.push(format!("{http}://{host}"));
        connect.push(format!("{websocket}://{host}"));
    }
    let mut directives = vec![
        "default-src 'none'".to_owned(),
        format!("script-src 'self' 'nonce-{nonce}'"),
        "style-src 'self' 'unsafe-inline'".to_owned(),
        "img-src 'self' data: blob: https:".to_owned(),
        "font-src 'self'".to_owned(),
        format!("connect-src {}", connect.join(" ")),
        "object-src 'none'".to_owned(),
        "base-uri 'self'".to_owned(),
        "form-action 'self'".to_owned(),
        "frame-ancestors 'none'".to_owned(),
    ];
    if analytics {
        directives.push("worker-src 'self' blob:".to_owned());
    }
    if let Some(FrameHosts(hosts)) = frames {
        let sources: Vec<String> = hosts.iter().map(|host| format!("https://{host}")).collect();
        directives.push(format!("frame-src {}", sources.join(" ")).trim_end().to_owned());
    }
    directives.join("; ")
}

/// Django's `PARLEY_IS_LOCAL`: the Worker on this machine speaks plain HTTP.
fn parley_is_local(host: &str) -> bool {
    let name = host
        .strip_prefix('[')
        .and_then(|rest| rest.split_once(']'))
        .map_or_else(
            || host.rsplit_once(':').map_or(host, |(name, _)| name),
            |(name, _)| name,
        )
        .to_ascii_lowercase();
    matches!(name.as_str(), "localhost" | "127.0.0.1" | "::1") || name.ends_with(".localhost")
}

/// Django's value wins over one the framework set (it sends `X-Frame-Options: SAMEORIGIN`).
fn set(response: &mut Response, name: &'static str, value: &str) {
    if let Ok(value) = HeaderValue::from_str(value) {
        response.headers_mut().insert(name, value);
    }
}

#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct SecurityHeaders;

impl Middleware for SecurityHeaders {
    async fn handle(&self, request: Request, next: Next) -> laravel::Result<Response> {
        let production = deployment::is_production();
        let secure = deployment::request_scheme(&request) == "https";
        let path = request.uri().path().to_owned();
        if production && !secure && !HEALTH_PATHS.contains(&path.as_str()) && !path.starts_with("/up/") {
            let host = request.header("host").unwrap_or_default();
            let target = request
                .uri()
                .path_and_query()
                .map_or_else(|| path.clone(), |whole| whole.as_str().to_owned());
            tracing::debug!(path, "plain HTTP sent on to HTTPS");
            return Ok(Redirect::to(format!("https://{host}{target}"))
                .permanent()
                .into_response());
        }

        let media = path.starts_with("/media/");
        let settings = deployment::settings();
        let nonce = (!media && deployment::csp_enabled()).then(|| laravel::str::random(NONCE_LENGTH));
        let mut response = match &nonce {
            Some(nonce) => NONCE.scope(nonce.clone(), next.run(request)).await,
            None => next.run(request).await,
        };

        if let Some(nonce) = &nonce {
            let frames = response.extensions().get::<FrameHosts>();
            let policy = content_security_policy(nonce, &settings, frames);
            set(&mut response, "content-security-policy", &policy);
        }
        if media {
            set(&mut response, "content-security-policy", MEDIA_POLICY);
        }
        set(&mut response, "x-content-type-options", "nosniff");
        let referrer = if production {
            "strict-origin-when-cross-origin"
        } else {
            "same-origin"
        };
        set(&mut response, "referrer-policy", referrer);
        set(&mut response, "cross-origin-opener-policy", "same-origin");
        set(&mut response, "x-frame-options", "DENY");
        set(&mut response, "permissions-policy", PERMISSIONS_POLICY);
        if production && secure {
            set(&mut response, "strict-transport-security", HSTS);
        }
        Ok(response)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_worker_on_this_machine_is_local() {
        assert!(parley_is_local("localhost:8787"));
        assert!(parley_is_local("chat.localhost"));
        assert!(parley_is_local("[::1]:8787"));
        assert!(!parley_is_local("parley.zagrajmy.net"));
    }
}
