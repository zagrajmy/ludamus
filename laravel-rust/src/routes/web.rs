use laravel::inertia::Page;
use laravel::prelude::*;

use crate::http::context::Context;
use crate::http::handlers::{
    about, accept, content, enroll, event, feed, landing, media, notifications, panel_cfp as cfp,
    panel_event_settings as event_settings, panel_facilitators as facilitators, panel_proposal_form as proposal_form,
    panel_proposals as proposals, propose, sphere_settings,
};

/// Django's legacy-link shim: event URLs lost their `chronology/` segment, query kept.
async fn drop_chronology(request: Request) -> Redirect {
    let uri = request.uri();
    let path = uri.path().strip_prefix("/chronology").unwrap_or_else(|| uri.path());
    let target = uri
        .query()
        .map_or_else(|| path.to_owned(), |query| format!("{path}?{query}"));
    Redirect::to(target).permanent()
}

/// Django's `index_page`: every other sphere's root is its feed; the root sphere
/// pitches to visitors and shows signed-in people their dashboard.
async fn home(request: Request) -> laravel::Result<Page> {
    let context = Context::load(&request).await?;
    if !context.is_root_sphere() {
        return feed::show(context).await;
    }
    // HACK: the signed-in dashboard is outside this slice, so a member gets the landing page,
    // which carries the navbar and its notifications.
    landing::show(context).await
}

pub(crate) fn routes(route: &mut Router) {
    route.get("/", home);
    route.get("/about/", about::show);
    route.get("/privacy-policy/", content::privacy);
    route.get("/terms-of-service/", content::terms);
    route.get("/page/{slug}/", content::legacy);
    route.get("/page//{slug}/", content::legacy);
    route.get("/media/{*path}", media::show);
    route.get("/notifications/{notification}/do/open", notifications::open);
    route.get("/event/{slug}/", event::show);
    route.get("/chronology/event/{slug}/", drop_chronology);
    route.get("/event/{slug}/session/propose/", propose::show);
    route.post("/event/{slug}/session/propose/parts/category", propose::category);
    route.post("/event/{slug}/session/propose/parts/personal", propose::personal);
    route.post("/event/{slug}/session/propose/parts/days", propose::days_step);
    route.post("/event/{slug}/session/propose/parts/details", propose::details);
    route.post("/event/{slug}/session/propose/parts/review", propose::review);
    route.post("/event/{slug}/session/propose/do/submit", propose::submit);
    route.get("/event/{slug}/session/{session}/accept/", accept::show);
    route.post("/event/{slug}/session/{session}/accept/", accept::store);
    route.get("/event/{slug}/session/{session}/enrollment/", enroll::show);
    route.post("/event/{slug}/session/{session}/enrollment/", enroll::submit);

    route.get("/multiverse/panel/", sphere_settings::show);
    route.post("/multiverse/panel/", sphere_settings::update);
    route.get("/panel/event/{slug}/facilitators/", facilitators::index);
    route.get("/panel/event/{slug}/facilitators/create/", facilitators::create);
    route.post("/panel/event/{slug}/facilitators/create/", facilitators::store);
    route.get("/panel/event/{slug}/facilitators/bin/", facilitators::bin);
    route.post("/panel/event/{slug}/facilitators/do/bulk-action", facilitators::bulk);
    route.get("/panel/event/{slug}/facilitators/{facilitator}/", facilitators::show);
    route.get(
        "/panel/event/{slug}/facilitators/{facilitator}/edit/",
        facilitators::edit,
    );
    route.post(
        "/panel/event/{slug}/facilitators/{facilitator}/edit/",
        facilitators::update,
    );
    route.post(
        "/panel/event/{slug}/facilitators/{facilitator}/do/delete",
        facilitators::destroy,
    );
    route.post(
        "/panel/event/{slug}/facilitators/{facilitator}/do/restore",
        facilitators::restore,
    );
    route.get("/panel/event/{slug}/settings/", event_settings::show);
    route.post("/panel/event/{slug}/settings/", event_settings::update);
    route.get("/panel/event/{slug}/cfp/", cfp::index);
    route.post("/panel/event/{slug}/cfp/{category}/do/delete", cfp::destroy);
    route.get("/panel/event/{slug}/proposals/", proposals::index);
    route.get("/panel/event/{slug}/proposals/create/", proposal_form::create);
    route.post("/panel/event/{slug}/proposals/create/", proposal_form::store);
    route.get("/panel/event/{slug}/proposals/{proposal}/", proposals::show);
    route.get("/panel/event/{slug}/proposals/{proposal}/edit/", proposal_form::edit);
    route.post("/panel/event/{slug}/proposals/{proposal}/edit/", proposal_form::update);
    route.post("/panel/event/{slug}/proposals/{proposal}/do/delete", proposals::destroy);
    route.post(
        "/panel/event/{slug}/proposals/{proposal}/do/restore",
        proposals::restore,
    );
    route.post(
        "/panel/event/{slug}/proposals/{proposal}/do/{action}",
        proposals::status,
    );
    // Django's liveness URL, which the e2e harness polls on every target.
    route.get("/healthz/", async || "ok");

    route.fallback(async || laravel::abort(404));
}
