//! The reverse proxy to Django: the request as it came, its body streamed, and Django's answer
//! back the same way. Django sees the host and client address it sees today behind Cloudflare
//! and the platform's proxy (`ALLOWED_HOSTS`, `get_client_ip`).

use std::pin::Pin;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use std::task::{Context, Poll};
use std::time::{Duration, Instant};

use http_body::{Body as HttpBody, Frame, SizeHint};
use laravel::axum::body::{Body, Bytes};
use laravel::http::{HeaderMap, HeaderValue, header};
use laravel::prelude::*;

/// What one hop says to the next and no further (RFC 9110, 7.6.1), plus whatever `Connection`
/// names: a sender of the transfer-codings header must name it there (10.1.4), so it needs no
/// entry here.
const HOP_BY_HOP: [&str; 8] = [
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "proxy-connection",
    "trailer",
    "transfer-encoding",
    "upgrade",
];

const CONNECT_TIMEOUT: Duration = Duration::from_secs(3);

/// How many proxied requests may wait for Django's answer at once, unless
/// `DJANGO_UPSTREAM_MAX_WAITING` says otherwise. Each one holds a connection to Django and
/// about 85 KB here for as long as Django takes, up to the timeout; gunicorn answers eight at a
/// time and queues the rest, so past this many the wait is already longer than anyone stays.
pub(super) const MAX_WAITING: usize = 1024;

/// Where a proxied request goes and how long it may wait.
pub(super) struct Django<'a> {
    pub(super) upstream: &'a str,
    /// The public host the request came for.
    pub(super) host: &'a str,
    pub(super) timeout: Duration,
    pub(super) waiting: usize,
}

/// A place among the requests waiting for Django, or `None` when `limit` already wait. The
/// first request sizes the queue; the setting is the same for the life of the process.
fn place(limit: usize) -> Option<tokio::sync::SemaphorePermit<'static>> {
    static WAITING: OnceLock<tokio::sync::Semaphore> = OnceLock::new();
    WAITING
        .get_or_init(|| tokio::sync::Semaphore::new(limit))
        .try_acquire()
        .ok()
}

/// The request's body, handed to the client as it arrives, counting the frames that pass. The
/// server's body type is `Send` but not `Sync`, which the client asks for; the lock is only ever
/// taken by the one task sending it.
struct Upload {
    body: Mutex<Body>,
    frames: Arc<AtomicU64>,
}

impl HttpBody for Upload {
    type Data = Bytes;
    type Error = laravel::axum::Error;

    fn poll_frame(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Result<Frame<Self::Data>, Self::Error>>> {
        let polled = {
            let mut body = self.body.lock().unwrap_or_else(PoisonError::into_inner);
            Pin::new(&mut *body).poll_frame(cx)
        };
        if polled.is_ready() {
            self.frames.fetch_add(1, Ordering::Relaxed);
        }
        polled
    }

    fn is_end_stream(&self) -> bool {
        self.body.lock().unwrap_or_else(PoisonError::into_inner).is_end_stream()
    }

    fn size_hint(&self) -> SizeHint {
        self.body.lock().unwrap_or_else(PoisonError::into_inner).size_hint()
    }
}

/// One client for every proxied request: its connections to Django are kept and reused. It
/// follows no redirect (the browser does), keeps no cookie, decodes nothing, and never goes
/// through an outbound proxy from the environment: Django is on the internal network.
fn client() -> laravel::Result<&'static reqwest::Client> {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    if let Some(client) = CLIENT.get() {
        return Ok(client);
    }
    let built = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .connect_timeout(CONNECT_TIMEOUT)
        .no_proxy()
        .http1_only()
        .build()
        .map_err(|error| laravel::Error::msg(format!("the proxy's client could not be built: {error}")))?;
    Ok(CLIENT.get_or_init(|| built))
}

/// The headers of `from` that travel past this hop.
fn end_to_end(from: &HeaderMap) -> HeaderMap {
    let named: Vec<String> = from
        .get_all(header::CONNECTION)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
        .map(|name| name.trim().to_ascii_lowercase())
        .collect();
    let mut kept = HeaderMap::with_capacity(from.len());
    for (name, value) in from {
        let hop = HOP_BY_HOP.contains(&name.as_str()) || named.iter().any(|named| named == name.as_str());
        if !hop {
            kept.append(name.clone(), value.clone());
        }
    }
    kept
}

/// The headers Django reads the request's origin from. `host` is the public host; the client's
/// address stays whatever the platform's proxy reported, or is the peer's when nothing did.
fn upstream_headers(from: &HeaderMap, host: &str, peer: std::net::IpAddr) -> HeaderMap {
    let mut headers = end_to_end(from);
    if let Ok(value) = HeaderValue::from_str(host) {
        headers.insert(header::HOST, value.clone());
        headers.insert("x-forwarded-host", value);
    }
    if !headers.contains_key("x-forwarded-for")
        && let Ok(value) = HeaderValue::from_str(&peer.to_string())
    {
        headers.insert("x-forwarded-for", value);
    }
    if !headers.contains_key("x-forwarded-proto") {
        headers.insert("x-forwarded-proto", HeaderValue::from_static("http"));
    }
    headers
}

fn refused(status: StatusCode, kind: &str, error: &dyn std::fmt::Display) -> laravel::Error {
    crate::wide_event::add("error_type", kind);
    tracing::error!(%error, kind, "Django did not answer a proxied request");
    laravel::abort(status)
}

/// Why Django's answer never began.
enum Unanswered {
    /// Nothing moved for the whole timeout.
    Silent(String),
    /// No connection, or one that broke off.
    Broken(reqwest::Error),
}

/// One attempt: the answer's head, or why there is none. `frames` counts what the request's
/// body has sent, so an upload that keeps moving is not taken for silence.
async fn attempt(
    sent: reqwest::RequestBuilder,
    frames: &AtomicU64,
    timeout: Duration,
) -> Result<reqwest::Response, Unanswered> {
    let sent = sent.send();
    tokio::pin!(sent);
    let mut seen = 0;
    loop {
        match tokio::time::timeout(timeout, &mut sent).await {
            Ok(Ok(answer)) => return Ok(answer),
            Ok(Err(error)) if error.is_timeout() => return Err(Unanswered::Silent(error.to_string())),
            Ok(Err(error)) => return Err(Unanswered::Broken(error)),
            Err(elapsed) => {
                let now = frames.load(Ordering::Relaxed);
                if now == seen {
                    return Err(Unanswered::Silent(elapsed.to_string()));
                }
                seen = now;
            }
        }
    }
}

/// Sends `request` to Django at `upstream` and hands its answer back, both bodies streamed.
///
/// A read (`GET`, `HEAD`) with no body whose connection broke off before Django answered is
/// asked once more: Django closing a kept connection just as it is reused (a recycled worker,
/// a restart) is not the reader's error. Anything else is sent once, since Django may have
/// taken it.
///
/// # Errors
///
/// 503 at once when `to.waiting` requests already wait for Django: a queue with no end helps no
/// one once Django is that far behind. 502 when Django cannot be reached or breaks off; 504 when
/// `to.timeout` passes with neither a frame of the request's body sent nor an answer begun. An
/// upload may take as long as it keeps moving, and once Django has begun to answer its body may
/// take as long as Django needs.
pub(super) async fn forward(request: Request, to: &Django<'_>) -> laravel::Result<Response> {
    let Django {
        upstream,
        host,
        timeout,
        waiting,
    } = *to;
    let Some(place) = place(waiting) else {
        crate::wide_event::add("error_type", "UpstreamBusy");
        return Err(laravel::abort(StatusCode::SERVICE_UNAVAILABLE));
    };
    let peer = request.ip();
    // NOTE: the kernel routes `/events/` as `/events`; Django is asked for what the client asked.
    let target = request.uri().path_and_query().map_or("/", |target| target.as_str());
    let url = format!("{upstream}{target}");
    let (parts, body) = request.into_http().into_parts();
    let headers = upstream_headers(&parts.headers, host, peer);
    let again = (parts.method.is_safe() && body.is_end_stream())
        .then(|| client().map(|client| client.request(parts.method.clone(), &url).headers(headers.clone())))
        .transpose()?;
    let frames = Arc::new(AtomicU64::new(0));
    let upload = Upload {
        body: Mutex::new(body),
        frames: Arc::clone(&frames),
    };
    let first = client()?
        .request(parts.method, &url)
        .headers(headers)
        .body(reqwest::Body::wrap(upload));
    let started = Instant::now();
    let answer = match (attempt(first, &frames, timeout).await, again) {
        (Err(Unanswered::Broken(error)), Some(again)) if !error.is_connect() => {
            crate::wide_event::add("upstream_retries", 1);
            tracing::warn!(%error, "Django broke off a read before answering; asking once more");
            attempt(again, &frames, timeout).await
        }
        (answer, _) => answer,
    };
    drop(place);
    let answer = match answer {
        Ok(answer) => answer,
        Err(Unanswered::Silent(error)) => {
            return Err(refused(StatusCode::GATEWAY_TIMEOUT, "UpstreamTimeout", &error));
        }
        Err(Unanswered::Broken(error)) => {
            return Err(refused(StatusCode::BAD_GATEWAY, "UpstreamUnreachable", &error));
        }
    };
    let millis = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
    crate::wide_event::add("upstream_ms", millis);
    let (mut head, answered) = laravel::axum::http::Response::<reqwest::Body>::from(answer).into_parts();
    head.headers = end_to_end(&head.headers);
    Ok(Response::from_http(laravel::axum::http::Response::from_parts(
        head,
        Body::new(answered),
    )))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn headers(pairs: &[(&'static str, &'static str)]) -> HeaderMap {
        let mut headers = HeaderMap::new();
        for (name, value) in pairs {
            headers.append(*name, HeaderValue::from_static(value));
        }
        headers
    }

    #[test]
    fn hop_by_hop_headers_stop_here_and_the_rest_travel() {
        let kept = end_to_end(&headers(&[
            ("connection", "keep-alive, X-Internal"),
            ("keep-alive", "timeout=5"),
            ("transfer-encoding", "chunked"),
            ("upgrade", "websocket"),
            ("x-internal", "1"),
            ("cookie", "sessionid=abc"),
            ("set-cookie", "a=1; Path=/"),
            ("set-cookie", "b=2; Path=/"),
            ("content-length", "12"),
        ]));
        let names: Vec<&str> = kept.keys().map(header::HeaderName::as_str).collect();
        assert_eq!(names, ["cookie", "set-cookie", "content-length"]);
        assert_eq!(kept.get_all("set-cookie").iter().count(), 2);
    }

    #[test]
    fn django_is_told_the_public_host_and_the_client_the_platform_reported() {
        let peer = std::net::IpAddr::from([10, 0, 0, 7]);
        let behind_cloudflare = upstream_headers(
            &headers(&[
                ("host", "internal:8000"),
                ("cf-connecting-ip", "203.0.113.9"),
                ("x-forwarded-for", "203.0.113.9, 172.70.1.1"),
                ("x-forwarded-proto", "https"),
            ]),
            "council.zagrajmy.net",
            peer,
        );
        let value = |name: &str| behind_cloudflare.get(name).and_then(|found| found.to_str().ok());
        assert_eq!(value("host"), Some("council.zagrajmy.net"));
        assert_eq!(value("x-forwarded-host"), Some("council.zagrajmy.net"));
        assert_eq!(value("cf-connecting-ip"), Some("203.0.113.9"));
        assert_eq!(value("x-forwarded-for"), Some("203.0.113.9, 172.70.1.1"));
        assert_eq!(value("x-forwarded-proto"), Some("https"));

        let direct = upstream_headers(
            &headers(&[("host", "council.localhost:8000")]),
            "council.localhost:8000",
            peer,
        );
        assert_eq!(
            direct.get("x-forwarded-for").and_then(|found| found.to_str().ok()),
            Some("10.0.0.7")
        );
        assert_eq!(
            direct.get("x-forwarded-proto").and_then(|found| found.to_str().ok()),
            Some("http")
        );
    }
}
