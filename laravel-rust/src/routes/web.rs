use laravel::prelude::*;

use crate::http::handlers::about;

pub fn routes(route: &mut Router) {
    route.get("/about/", about::show);

    route.fallback(async || laravel::abort(404));
}
