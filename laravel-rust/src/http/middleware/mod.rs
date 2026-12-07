mod handle_inertia_requests;

use laravel::http::{Middleware, Next};
use laravel::prelude::*;

pub(crate) use handle_inertia_requests::HandleInertiaRequests;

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
