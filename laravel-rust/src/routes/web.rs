use laravel::inertia::Page;
use laravel::prelude::*;

use crate::http::context::Context;
use crate::http::handlers::{about, event, feed, landing};

/// Django's `index_page`: every other sphere's root is its feed; the root sphere
/// pitches to visitors and shows signed-in people their dashboard.
async fn home(request: Request) -> laravel::Result<Page> {
    let context = Context::load(&request).await?;
    if !context.is_root_sphere() {
        return feed::show(context).await;
    }
    if context.viewer.is_some() {
        // NOTE: the dashboard is outside this slice.
        return Err(laravel::abort(501));
    }
    landing::show(context).await
}

pub fn routes(route: &mut Router) {
    route.get("/", home);
    route.get("/about/", about::show);
    route.get("/event/{slug}/", event::show);
    // Django's liveness URL, which the e2e harness polls on every target.
    route.get("/healthz/", async || "ok");

    route.fallback(async || laravel::abort(404));
}
