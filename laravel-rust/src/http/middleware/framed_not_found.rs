//! Django's `handler404`: every 404 a page raises renders `404_dynamic.html`, the missing-page
//! copy inside the navbar and the footer. The framework draws a raised 404 where it happens, with
//! no shell, so this redraws it with one.

use laravel::Error;
use laravel::axum::body::Body;
use laravel::axum::http::Request as HttpRequest;
use laravel::http::{Middleware, Next};
use laravel::prelude::*;

use crate::http::context::Context;

/// Marks the error page the framework drew for a raised 404, as opposed to a page a handler drew
/// with a 404 status (a broken unsubscribe link), which keeps its own content.
#[derive(Debug, Clone, Copy)]
struct Raised;

/// The error handler's responder that sets [`Raised`]; `app.rs` registers it.
pub(crate) fn mark(mut response: Response, error: &Error, _request: &Request) -> Response {
    if error.status() == StatusCode::NOT_FOUND {
        response.extensions_mut().insert(Raised);
    }
    response
}

/// Redraws a raised 404 page inside the shell. Only a page visit is redrawn: a JSON client keeps
/// the framework's JSON answer, and a write that missed answers as before.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct FramedNotFound;

impl Middleware for FramedNotFound {
    async fn handle(&self, request: Request, next: Next) -> laravel::Result<Response> {
        if request.method().as_str() != "GET" || request.wants_json() {
            return Ok(next.run(request).await);
        }
        let (parts, body) = request.into_http().into_parts();
        let kept = parts.clone();
        let response = next.run(Request::from_http(HttpRequest::from_parts(parts, body))).await;
        if response.extensions().get::<Raised>().is_none() {
            return Ok(response);
        }
        let original = Request::from_http(HttpRequest::from_parts(kept, Body::empty()));
        let mut framed = match framed(&original).await {
            Ok(framed) => framed,
            // NOTE: a 404 the shell cannot be loaded for stays the framework's 404, not a 500.
            Err(error) => {
                tracing::warn!(%error, "the missing-page frame did not load; the bare 404 is sent");
                return Ok(response);
            }
        };
        // NOTE: the cookies the inner middleware set on the raised page (the privacy band) still apply.
        for cookie in response.headers().get_all("set-cookie") {
            framed.headers_mut().append("set-cookie", cookie.clone());
        }
        Ok(framed)
    }
}

async fn framed(request: &Request) -> laravel::Result<Response> {
    let context = Context::load(request).await?;
    crate::http::handlers::not_found::page(&context).await
}
