mod handle_inertia_requests;
mod security_headers;

use laravel::http::{HeaderValue, Middleware, Next};
use laravel::prelude::*;

pub(crate) use handle_inertia_requests::HandleInertiaRequests;
pub(crate) use security_headers::{FrameHosts, SecurityHeaders, csp_nonce};

/// Django's CSRF header name: a script that read the token from a `csrfmiddlewaretoken`
/// field sends it as `X-CSRFToken`, which `PreventRequestForgery` checks as `X-CSRF-TOKEN`.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct DjangoCsrfHeader;

impl Middleware for DjangoCsrfHeader {
    async fn handle(&self, mut request: Request, next: Next) -> laravel::Result<Response> {
        let django = request.headers().get("x-csrftoken").cloned();
        if let Some(token) = django
            && !request.headers().contains_key("x-csrf-token")
        {
            request.headers_mut().insert("x-csrf-token", token);
        }
        Ok(next.run(request).await)
    }
}

/// Vite names every file under `/build/assets/` after a hash of its contents, so a browser can
/// keep one for a year without asking again; a new build links new names.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct ImmutableBuildAssets;

impl Middleware for ImmutableBuildAssets {
    async fn handle(&self, request: Request, next: Next) -> laravel::Result<Response> {
        let hashed = request.uri().path().starts_with("/build/assets/");
        let mut response = next.run(request).await;
        if hashed && response.status().is_success() {
            response.headers_mut().insert(
                "cache-control",
                HeaderValue::from_static("public, max-age=31536000, immutable"),
            );
        }
        Ok(response)
    }
}
