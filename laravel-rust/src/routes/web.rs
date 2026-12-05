use laravel::inertia::Page;
use laravel::prelude::*;

use crate::http::context::Context;
use crate::http::handlers::{about, feed};

/// Django's `/`: the root sphere's landing page for visitors, every other sphere's feed.
async fn home(request: Request) -> laravel::Result<Page> {
    let context = Context::load(&request).await?;
    if context.is_root_sphere() {
        // NOTE: Django sends signed-in people to their dashboard, which this slice does not port.
        Err(laravel::abort(501))
    } else {
        feed::show(context).await
    }
}

pub fn routes(route: &mut Router) {
    route.get("/", home);
    route.get("/about/", about::show);

    route.fallback(async || laravel::abort(404));
}
