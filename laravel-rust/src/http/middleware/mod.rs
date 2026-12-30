mod framed_not_found;
mod handle_inertia_requests;
mod security_headers;

use laravel::http::{HeaderValue, Middleware, Next};
use laravel::prelude::*;

pub(crate) use framed_not_found::{FramedNotFound, UnknownSphere, mark as mark_raised_not_found};
pub(crate) use handle_inertia_requests::HandleInertiaRequests;
pub(crate) use security_headers::{FrameHosts, SecurityHeaders, csp_nonce};

/// Django's workers run a request to its end whatever its client does. Hyper drops the handler of
/// a client that disconnects, and with it any transaction still open, so a write the page already
/// showed as done (the enroll footer answers a Cancel at once) was rolled back when the tab
/// closed first. A request that can write runs on a task of its own, which a departing client
/// does not cancel and which graceful shutdown waits for.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct FinishWrites;

impl Middleware for FinishWrites {
    async fn handle(&self, request: Request, next: Next) -> laravel::Result<Response> {
        if request.method().is_safe() {
            return Ok(next.run(request).await);
        }
        let (answer, answered) = tokio::sync::oneshot::channel();
        laravel::task::background(async move {
            // NOTE: a client that left no longer waits for the answer.
            drop(answer.send(next.run(request).await));
            Ok(())
        })?;
        answered
            .await
            .map_err(|error| laravel::Error::msg(format!("the request's task ended without an answer: {error}")))
    }
}

/// Keeps a toast, validation errors and old input for the page that shows them.
///
/// NOTE: the Inertia layer drops `inertia.flash_data` and `inertia.errors` on any answer that is
/// neither a page nor a redirect, and `StartSession` ages the session's own flash data on every
/// request. So a request that answers no page (a JSON or fetch endpoint, media, an error), from
/// the same tab's scripts or from another tab, used up the toast before the redirected page
/// read it. Django's messages wait until a template iterates them; this gives the same wait.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct KeepFlash;

/// Where the Inertia layer keeps what one request hands to the next page.
const HANDOFF_KEYS: [&str; 2] = ["inertia.flash_data", "inertia.errors"];

impl Middleware for KeepFlash {
    async fn handle(&self, request: Request, next: Next) -> laravel::Result<Response> {
        let Some(session) = request.session().ok().cloned() else {
            return Ok(next.run(request).await);
        };
        let held = HANDOFF_KEYS.map(|key| session.get::<serde_json::Value>(key));
        let response = next.run(request).await;
        if !shows_flash(&response) {
            session.reflash();
            for (key, value) in HANDOFF_KEYS.into_iter().zip(held) {
                if let Some(value) = value
                    && session.get::<serde_json::Value>(key).is_none()
                {
                    session.put(key, value);
                }
            }
        }
        Ok(response)
    }
}

/// A page that renders the flash region: an HTML document or an Inertia page answer.
fn shows_flash(response: &Response) -> bool {
    let html = response
        .headers()
        .get("content-type")
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.starts_with("text/html"));
    response.status().is_success() && (html || response.headers().contains_key("x-inertia"))
}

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

/// Django's `USE_X_FORWARDED_HOST`, on in production: the host a request names is the proxy's
/// `X-Forwarded-Host` when it sends one, and the handlers read it as `Host`. The kernel has already
/// dropped the header from a peer that is not a trusted proxy.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct ForwardedHost;

impl Middleware for ForwardedHost {
    async fn handle(&self, mut request: Request, next: Next) -> laravel::Result<Response> {
        if let Some(host) = request.headers().get("x-forwarded-host").cloned() {
            request.headers_mut().insert("host", host);
        }
        Ok(next.run(request).await)
    }
}

/// Django's `CSRF_COOKIE_*` on the framework's `XSRF-TOKEN` cookie: `HttpOnly`, in Django's
/// attribute order, Secure in production. No script reads it; pages hand the token to scripts as
/// the `csrfToken` prop (`resources/js/csrf.ts`), as Django's pages hand it over in the markup.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct DjangoCsrfCookie;

impl Middleware for DjangoCsrfCookie {
    async fn handle(&self, request: Request, next: Next) -> laravel::Result<Response> {
        let mut response = next.run(request).await;
        let cookies: Vec<HeaderValue> = response.headers().get_all("set-cookie").iter().cloned().collect();
        response.headers_mut().remove("set-cookie");
        for cookie in cookies {
            let rewritten = cookie
                .to_str()
                .ok()
                .and_then(|line| line.strip_prefix("XSRF-TOKEN="))
                .and_then(|rest| {
                    let mut parts = rest.split(';').map(str::trim);
                    let value = parts.next()?;
                    let max_age = parts.find_map(|part| part.strip_prefix("Max-Age=")?.parse().ok());
                    let line = crate::django_cookie::header(
                        "XSRF-TOKEN",
                        value,
                        &crate::django_cookie::Attributes {
                            domain: None,
                            max_age,
                            now: laravel::time::Timestamp::now().as_second(),
                            http_only: true,
                            secure: crate::django_cookie::secure(),
                        },
                    );
                    HeaderValue::from_str(&line).ok()
                });
            response.headers_mut().append("set-cookie", rewritten.unwrap_or(cookie));
        }
        Ok(response)
    }
}

/// A body under `/parley/` that does not parse for its content type: the chat's endpoints
/// answer it in JSON, as Django's `_guarded` does, after their sign-in check.
#[derive(Debug, Clone, Copy)]
pub(crate) struct MalformedBody;

/// The framework reads a request's body before the handler runs and answers a body that does
/// not parse with its own 400 page. Under `/parley/` this reads it first and, when it does not
/// parse, leaves the input empty and marks the request with [`MalformedBody`] instead.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct ParleyBody;

impl Middleware for ParleyBody {
    async fn handle(&self, mut request: Request, next: Next) -> laravel::Result<Response> {
        if request.uri().path().starts_with("/parley/")
            && let Err(error) = request.load_input().await
        {
            if error.status() != StatusCode::BAD_REQUEST {
                return Err(error);
            }
            crate::note!(path = request.uri().path(), "parley request body does not parse");
            request.extensions_mut().insert(MalformedBody);
        }
        Ok(next.run(request).await)
    }
}

/// Postgres keeps no NUL character in a text column, and answers an error to any query that
/// carries one. Nobody types it, so an address that holds one is no page of ours, a query string
/// that holds one is a bad request, and a posted field loses it before the handler reads it.
/// Django's form fields refuse such a field with "Null characters are not allowed.". A handler
/// that parses the body itself calls [`drop_nul`].
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct NoNulCharacters;

impl Middleware for NoNulCharacters {
    async fn handle(&self, mut request: Request, next: Next) -> laravel::Result<Response> {
        const ENCODED: &str = "%00";
        if request.uri().path().contains(ENCODED) {
            return Err(laravel::abort(404));
        }
        if request.uri().query().is_some_and(|query| query.contains(ENCODED)) {
            return Err(laravel::abort(400));
        }
        request.transform_input(|fields| fields.values_mut().for_each(drop_nul));
        Ok(next.run(request).await)
    }
}

/// Takes the NUL characters out of every text in `value`.
pub(crate) fn drop_nul(value: &mut serde_json::Value) {
    match value {
        serde_json::Value::String(text) => text.retain(|character| character != '\0'),
        serde_json::Value::Array(values) => values.iter_mut().for_each(drop_nul),
        serde_json::Value::Object(fields) => fields.values_mut().for_each(drop_nul),
        serde_json::Value::Null | serde_json::Value::Bool(_) | serde_json::Value::Number(_) => {}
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
