use laravel::inertia::Page;
use laravel::prelude::*;

use crate::http::context::Context;
use crate::http::handlers::sphere_announcements as announcements;
use crate::http::handlers::{
    about, accept, anonymous, anonymous_enroll, bookmark, content, design, enroll, event, feed, landing, media,
    notifications, panel_cfp as cfp, panel_dashboard as dashboard, panel_event_create as event_create,
    panel_event_settings as event_settings, panel_facilitator_list as facilitator_list,
    panel_facilitators as facilitators, panel_personal_data as personal_data, panel_proposal_form as proposal_form,
    panel_proposal_settings as proposal_settings, panel_proposals as proposals, panel_session_fields as session_fields,
    panel_time_slots as time_slots, panel_venues as venues, pricing, print, propose, sphere_settings, sphere_setup,
};
use crate::http::handlers::{panel_columns as columns, panel_facilitator_merge as merge, panel_tracks as tracks};

/// Django's legacy-link shim: event URLs lost their `chronology/` segment, query kept.
async fn drop_chronology(request: Request) -> Redirect {
    let uri = request.uri();
    let path = uri.path().strip_prefix("/chronology").unwrap_or_else(|| uri.path());
    let target = uri
        .query()
        .map_or_else(|| path.to_owned(), |query| format!("{path}?{query}"));
    Redirect::to(target).permanent()
}

/// Django's `legacy_feed_redirect`: the feed's old homes (`/events/`, `/timeline/`, the
/// encounters index) point at the sphere root, query kept for shared filters and tags.
async fn to_feed(request: Request) -> Redirect {
    let target = request
        .uri()
        .query()
        .map_or_else(|| "/".to_owned(), |query| format!("/?{query}"));
    Redirect::to(target).permanent()
}

/// Django's `index_page`: every other sphere's root is its feed; the root sphere
/// pitches to visitors and shows signed-in people their dashboard.
async fn home(request: Request) -> laravel::Result<Page> {
    let context = Context::load(&request).await?;
    if !context.is_root_sphere() {
        return feed::show(context).await;
    }
    if context.viewer.is_some() {
        return crate::http::handlers::crowd_dashboard::page(&context).await;
    }
    landing::show(context).await
}

pub(crate) fn routes(route: &mut Router) {
    route.get("/", home);
    route.get("/about/", about::show);
    route.get("/pricing/", pricing::show);
    route.get("/organize/setup/", sphere_setup::handle);
    route.post("/organize/setup/", sphere_setup::handle);
    route.get("/crowd/login-required/", crate::http::handlers::login_required::show);
    route.get("/auth-error/", crate::http::handlers::login_required::auth_error);
    route.get("/privacy-policy/", content::privacy);
    route.get("/terms-of-service/", content::terms);
    route.get("/page/{slug}/", content::legacy);
    route.get("/page//{slug}/", content::legacy);
    route.get("/media/{*path}", media::show);
    route.get("/notifications/{notification}/do/open", notifications::open);
    route.post("/notifications/do/mark-read", notifications::mark_read);
    route.get("/event/{slug}/", event::show);
    route.get("/event/{slug}/calendar.ics", event::ics);
    route.get("/chronology/{*rest}", drop_chronology);
    route.get("/events/", to_feed);
    route.get("/timeline/", to_feed);
    route.get("/encounters/", to_feed);
    route.get("/event/{slug}/anonymous/do/activate", anonymous::activate);
    route.post("/anonymous/do/load", anonymous::load);
    route.get("/anonymous/do/reset/", anonymous::reset);
    route.post("/session/{session}/bookmark/", bookmark::toggle);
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
    public_routes(route);
    crowd_routes(route);
    sphere_mail_routes(route);
    auth0_routes(route);

    panel_routes(route);
    sales_and_tools_routes(route);
    own_tickets_routes(route);
    organiser_round_routes(route);
    organiser_side_routes(route);
    parley_routes(route);
    organiser_back_office_routes(route);
    mcp_routes(route);
    // Django's health check, which the deploy and the e2e harness poll. Like Django's, it starts
    // no session: a probe every few seconds would leave a session file each time.
    route
        .get("/healthz/", crate::http::handlers::healthz::show)
        .without_middleware::<laravel::http::middleware::PreventRequestForgery>()
        .without_middleware::<laravel::session::StartSession>();

    route.get("/rollout/", crate::rollout::page::show);
    route.post("/rollout/", crate::rollout::page::choose);
    route.fallback(crate::http::context::unrouted);
}

/// The schedule tab, the parts its script refreshes, its writes and its other tabs, and the
/// programme room order the schedule lays its columns out in.
fn timetable_routes(route: &mut Router) {
    use crate::http::handlers::panel_timetable_writes as writes;
    use crate::http::handlers::{panel_timetable as timetable, panel_timetable_pages as pages};
    route.get("/panel/event/{slug}/timetable/", timetable::show);
    route.get("/panel/event/{slug}/timetable/parts/grid/", timetable::grid);
    route.get("/panel/event/{slug}/timetable/parts/sessions/", timetable::sessions);
    route.get("/panel/event/{slug}/timetable/parts/conflicts/", timetable::conflicts);
    route.get(
        "/panel/event/{slug}/timetable/parts/facilitators/",
        timetable::facilitators,
    );
    route.get(
        "/panel/event/{slug}/timetable/parts/session/{session}/",
        timetable::session,
    );
    route.post("/panel/event/{slug}/timetable/do/assign/", writes::assign);
    route.post("/panel/event/{slug}/timetable/do/unassign/", writes::unassign);
    route.post("/panel/event/{slug}/timetable/do/confirm/", writes::confirm);
    route.post("/panel/event/{slug}/timetable/do/revert/", writes::revert_change);
    route.get("/panel/event/{slug}/timetable/log/", pages::log);
    route.get("/panel/event/{slug}/timetable/overview/", pages::overview);
    route.get("/panel/event/{slug}/timetable/problems/", pages::problems);
    route.post(
        "/panel/event/{slug}/venues/do/reorder-programme",
        crate::http::handlers::panel_venue_programme::reorder,
    );
}

/// The public pages ported in round 14B.
fn public_routes(route: &mut Router) {
    route.get("/event/{slug}/print/", print::show);
    route.get("/design/", design::show);
    route.get("/brand/", crate::http::handlers::brand::show);
    route.get(
        "/event/{slug}/session/{session}/enrollment/anonymous",
        anonymous_enroll::show,
    );
    route.post(
        "/event/{slug}/session/{session}/enrollment/anonymous",
        anonymous_enroll::submit,
    );
}

/// The signed-in person's own pages under `/crowd/` (round 15B).
/// The pages a mailed, signed link opens: Django's `crowd:email-link` and `email-unsubscribe`.
fn sphere_mail_routes(route: &mut Router) {
    route.get("/crowd/email/link/{token}/", crate::http::handlers::crowd_email::link);
    route.post(
        "/crowd/email/link/{token}/",
        crate::http::handlers::crowd_email::redeem_link,
    );
    route.get(
        "/dashboard/unsubscribe/{token}/",
        crate::http::handlers::sphere_mail::show,
    );
    route.get(
        "/dashboard/unsubscribe/{token}/do/unsubscribe",
        crate::http::handlers::sphere_mail::to_page,
    );
    // NOTE: RFC 8058 one-click POSTs carry no CSRF token; the signed URL vouches.
    route
        .post(
            "/dashboard/unsubscribe/{token}/do/unsubscribe",
            crate::http::handlers::sphere_mail::confirm,
        )
        .without_middleware::<laravel::http::middleware::PreventRequestForgery>();
}

fn crowd_routes(route: &mut Router) {
    use crate::http::handlers::crowd_avatar as avatar;
    use crate::http::handlers::crowd_notifications as notifications;
    use crate::http::handlers::crowd_parties as parties;
    use crate::http::handlers::crowd_privacy as privacy;
    use crate::http::handlers::crowd_profile as profile;
    route.get("/crowd/profile/", profile::show);
    route.post("/crowd/profile/", profile::update);
    route.post(
        "/crowd/profile/email/do/resend",
        crate::http::handlers::crowd_email::resend,
    );
    route.get("/language/", profile::language_without_choice);
    route.post("/language/", profile::set_language);
    route.get("/crowd/profile/privacy/", privacy::show);
    route.get("/crowd/profile/privacy/age/", privacy::age);
    route.post("/crowd/profile/privacy/age/", privacy::update_age);
    route.get("/crowd/profile/avatar/", avatar::show);
    route.post("/crowd/profile/avatar/", avatar::update);
    route.get("/crowd/profile/notifications/", notifications::show);
    route.get("/notifications/", crate::http::handlers::notifications::index);
    route.get("/dashboard/", crate::http::handlers::crowd_dashboard::show);
    route.post(
        "/dashboard/spheres/{sphere}/do/subscribe",
        crate::http::handlers::crowd_dashboard::subscribe,
    );
    route.post(
        "/dashboard/spheres/{sphere}/do/unsubscribe",
        crate::http::handlers::crowd_dashboard::unsubscribe,
    );
    route.post(
        "/dashboard/sessions/{session}/do/claim-offer",
        crate::http::handlers::crowd_dashboard::claim_offer,
    );
    // Offer-and-claim: the token link is the credential, so these need no sign-in.
    route.get("/offer/{token}/claim/", crate::http::handlers::offers::show);
    route.post("/offer/{token}/claim/", crate::http::handlers::offers::claim);
    route.post("/offer/{token}/decline/", crate::http::handlers::offers::decline);
    route.post(
        "/crowd/profile/notifications/do/mention-mail",
        notifications::mention_mail,
    );
    route.post(
        "/crowd/profile/notifications/{subscription}/do/mute",
        notifications::mute,
    );
    route.get("/crowd/profile/parties/", parties::index);
    route.get("/crowd/parties/join/{token}/", parties::join_page);
    route.post("/crowd/parties/join/{token}/", parties::join);
    route.post("/crowd/profile/parties/do/create", parties::create);
    route.get("/crowd/profile/parties/{party}/", parties::show);
    route.post("/crowd/profile/parties/{party}/do/rename", parties::rename);
    route.post("/crowd/profile/parties/{party}/do/delete", parties::destroy);
    route.post("/crowd/profile/parties/{party}/do/invite", parties::invite);
    route.post("/crowd/profile/parties/{party}/do/invite-link", parties::invite_link);
    route.post(
        "/crowd/profile/parties/{party}/do/add-companion",
        parties::add_companion,
    );
    route.post("/crowd/profile/parties/{party}/do/consent", parties::consent);
    route.post("/crowd/profile/parties/{party}/do/leave", parties::leave);
    route.post(
        "/crowd/profile/parties/{party}/members/{membership}/do/remove",
        parties::remove_member,
    );
    route.post(
        "/crowd/profile/party-invites/{membership}/do/accept",
        parties::accept_invite,
    );
    route.post(
        "/crowd/profile/party-invites/{membership}/do/decline",
        parties::decline_invite,
    );
    route.get("/crowd/profile/companions/", parties::companions_index);
    route.post("/crowd/profile/companions/", parties::create_companion);
    route.post("/crowd/profile/companions/{slug}/do/update", parties::update_companion);
    claim_and_panel_routes(route);
    // NOTE: every page fetches this on its own, on a pointer over the search button. A request
    // that saves the session rewrites all of it, so one still in flight when a form post
    // flashed its toast would save its older copy over the toast. This one neither reads nor
    // writes the session: the viewer comes from Django's `sessionid`.
    route
        .get("/command-menu/", crate::http::handlers::command_menu::show)
        .without_middleware::<laravel::http::middleware::PreventRequestForgery>()
        .without_middleware::<laravel::session::StartSession>();
    route.get("/tools/{slug}/", crate::http::handlers::tools::show);
}

/// The organiser panel: the sphere's pages, then each event's.
fn panel_routes(route: &mut Router) {
    route.get("/multiverse/panel/", sphere_settings::show);
    route.post("/multiverse/panel/", sphere_settings::update);
    announcement_routes(route);
    route.get("/panel/", dashboard::root);
    route.get("/panel/events/new/", dashboard::create_event);
    route.post("/panel/events/new/", event_create::store_event);
    route.get("/panel/event/{slug}/", dashboard::index);
    timetable_routes(route);
    organiser_routes(route);
    route.get("/panel/event/{slug}/facilitators/", facilitator_list::index);
    route.get("/panel/event/{slug}/facilitators/create/", facilitators::create);
    route.post("/panel/event/{slug}/facilitators/create/", facilitators::store);
    route.get("/panel/event/{slug}/facilitators/bin/", facilitator_list::bin);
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
    route.get("/panel/event/{slug}/venues/", venues::index);
    route.get("/panel/event/{slug}/venues/create/", venues::create);
    route.post("/panel/event/{slug}/venues/create/", venues::store);
    route.get("/panel/event/{slug}/venues/{parent}/create/", venues::create_child);
    route.post("/panel/event/{slug}/venues/{parent}/create/", venues::store_child);
    route.get("/panel/event/{slug}/venues/{space}/edit/", venues::edit);
    route.post("/panel/event/{slug}/venues/{space}/edit/", venues::update);
    route.post("/panel/event/{slug}/venues/{space}/do/delete", venues::destroy);
    route.post("/panel/event/{slug}/venues/{space}/do/duplicate", venues::duplicate);
    route.get("/panel/event/{slug}/venues/{space}/do/copy", venues::copy_form);
    route.post("/panel/event/{slug}/venues/{space}/do/copy", venues::copy);
    route.post("/panel/event/{slug}/venues/do/reorder", venues::reorder);
    route.post("/panel/event/{slug}/venues/do/move-to-root", venues::move_to_root);
    route.get("/panel/event/{slug}/settings/", event_settings::show);
    route.post("/panel/event/{slug}/settings/", event_settings::update);
    route.get("/panel/event/{slug}/settings/availability/", time_slots::index);
    route.get("/panel/event/{slug}/settings/availability/create/", time_slots::create);
    route.post("/panel/event/{slug}/settings/availability/create/", time_slots::store);
    route.get(
        "/panel/event/{slug}/settings/availability/{slot}/edit/",
        time_slots::edit,
    );
    route.post(
        "/panel/event/{slug}/settings/availability/{slot}/edit/",
        time_slots::update,
    );
    route.post(
        "/panel/event/{slug}/settings/availability/{slot}/do/delete",
        time_slots::destroy,
    );
    route.get("/panel/event/{slug}/settings/proposals/", proposal_settings::show);
    route.post("/panel/event/{slug}/settings/proposals/", proposal_settings::update);
    cfp_routes(route);
    list_tool_routes(route);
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
}

/// The lists' columns choosers, the facilitators' merge tab, then the event's tracks with
/// their spaces and managers.
/// The sphere panel's organization announcements.
fn announcement_routes(route: &mut Router) {
    route.get("/multiverse/panel/announcements/", announcements::index);
    route.get("/multiverse/panel/announcements/create/", announcements::create);
    route.post("/multiverse/panel/announcements/create/", announcements::store);
    route.get("/multiverse/panel/announcements/{pk}/edit/", announcements::edit);
    route.post("/multiverse/panel/announcements/{pk}/edit/", announcements::update);
    route.get(
        "/multiverse/panel/announcements/{pk}/do/delete/",
        announcements::confirm_delete,
    );
    route.post(
        "/multiverse/panel/announcements/{pk}/do/delete/",
        announcements::destroy,
    );
}

fn list_tool_routes(route: &mut Router) {
    route.get("/panel/event/{slug}/facilitators/columns/", columns::facilitators);
    route.post("/panel/event/{slug}/facilitators/columns/", columns::store_facilitators);
    route.get("/panel/event/{slug}/proposals/columns/", columns::proposals);
    route.post("/panel/event/{slug}/proposals/columns/", columns::store_proposals);
    route.get("/panel/event/{slug}/facilitators/merge/", merge::show);
    route.post("/panel/event/{slug}/facilitators/merge/", merge::store);
    route.post("/panel/event/{slug}/proposals/do/bulk-status", proposals::bulk_status);
    route.get("/panel/event/{slug}/tracks/", tracks::index);
    route.get("/panel/event/{slug}/tracks/create/", tracks::create);
    route.post("/panel/event/{slug}/tracks/create/", tracks::store);
    route.get("/panel/event/{slug}/tracks/{track}/edit/", tracks::edit);
    route.post("/panel/event/{slug}/tracks/{track}/edit/", tracks::update);
    route.post("/panel/event/{slug}/tracks/{track}/do/delete", tracks::destroy);
}

/// The session configuration: categories, personal data fields and session fields.
fn cfp_routes(route: &mut Router) {
    route.get("/panel/event/{slug}/cfp/", cfp::index);
    route.get("/panel/event/{slug}/cfp/personal-data/", personal_data::index);
    route.get("/panel/event/{slug}/cfp/personal-data/create/", personal_data::create);
    route.post("/panel/event/{slug}/cfp/personal-data/create/", personal_data::store);
    route.get(
        "/panel/event/{slug}/cfp/personal-data/{field}/edit/",
        personal_data::edit,
    );
    route.post(
        "/panel/event/{slug}/cfp/personal-data/{field}/edit/",
        personal_data::update,
    );
    route.post(
        "/panel/event/{slug}/cfp/personal-data/{field}/do/delete",
        personal_data::destroy,
    );
    route.get("/panel/event/{slug}/cfp/session-fields/", session_fields::index);
    route.get("/panel/event/{slug}/cfp/session-fields/create/", session_fields::create);
    route.post("/panel/event/{slug}/cfp/session-fields/create/", session_fields::store);
    route.get(
        "/panel/event/{slug}/cfp/session-fields/{field}/edit/",
        session_fields::edit,
    );
    route.post(
        "/panel/event/{slug}/cfp/session-fields/{field}/edit/",
        session_fields::update,
    );
    route.post(
        "/panel/event/{slug}/cfp/session-fields/{field}/do/delete",
        session_fields::destroy,
    );
    route.get("/panel/event/{slug}/cfp/create/", cfp::create);
    route.post("/panel/event/{slug}/cfp/create/", cfp::store);
    route.get("/panel/event/{slug}/cfp/{category}/", cfp::edit);
    route.post("/panel/event/{slug}/cfp/{category}/", cfp::update);
    route.post("/panel/event/{slug}/cfp/{category}/do/delete", cfp::destroy);
}

/// Round 16A: the rest of the organiser's side.
fn organiser_routes(route: &mut Router) {
    use crate::http::handlers::panel_bans as bans;
    use crate::http::handlers::panel_confirmations as confirmations;
    use crate::http::handlers::panel_discount_rules as discount_rules;
    use crate::http::handlers::panel_discounts as discounts;
    use crate::http::handlers::panel_errata as errata;
    route.get("/panel/event/{slug}/timetable/confirmations/", confirmations::show);
    route.post(
        "/panel/event/{slug}/timetable/confirmations/do/confirm",
        confirmations::confirm,
    );
    route.post(
        "/panel/event/{slug}/facilitators/{facilitator}/do/assign-organizer",
        confirmations::claim,
    );
    route.post(
        "/panel/event/{slug}/facilitators/{facilitator}/do/unassign-organizer",
        confirmations::release,
    );
    route.get("/panel/event/{slug}/discounts/", discounts::index);
    route.post("/panel/event/{slug}/discounts/do/sync", discounts::sync);
    route.get(
        "/panel/event/{slug}/discounts/{facilitator}/assign/",
        discounts::assign_page,
    );
    route.post("/panel/event/{slug}/discounts/{facilitator}/assign/", discounts::assign);
    route.get("/panel/event/{slug}/discounts/{discount}/edit/", discounts::edit);
    route.post("/panel/event/{slug}/discounts/{discount}/edit/", discounts::update);
    route.get("/panel/event/{slug}/settings/discounts/", discount_rules::index);
    route.get("/panel/event/{slug}/settings/discounts/create/", discount_rules::create);
    route.post("/panel/event/{slug}/settings/discounts/create/", discount_rules::store);
    route.get(
        "/panel/event/{slug}/settings/discounts/{rule}/edit/",
        discount_rules::edit,
    );
    route.post(
        "/panel/event/{slug}/settings/discounts/{rule}/edit/",
        discount_rules::update,
    );
    route.post(
        "/panel/event/{slug}/settings/discounts/{rule}/do/delete",
        discount_rules::destroy,
    );
    route.post("/panel/event/{slug}/discounts/{discount}/do/delete", discounts::destroy);
    route.get("/panel/event/{slug}/bans/", bans::index);
    route.post("/panel/event/{slug}/bans/", bans::store);
    route.post("/panel/event/{slug}/bans/{ban}/do/delete", bans::destroy);
    route.get("/panel/event/{slug}/errata/", errata::index);
    route.get(
        "/panel/event/{slug}/proposals/{proposal}/history/",
        crate::http::handlers::panel_change_logs::proposal_history,
    );
    route.get(
        "/panel/event/{slug}/facilitators/{facilitator}/history/",
        crate::http::handlers::panel_change_logs::facilitator_history,
    );
    route.get(
        "/panel/event/{slug}/proposals/log/",
        crate::http::handlers::panel_change_logs::content_log,
    );
    route.post(
        "/panel/event/{slug}/proposals/log/{pk}/revert/",
        crate::http::handlers::panel_change_logs::revert_change,
    );
    route.post("/panel/event/{slug}/errata/do/{action}", errata::action);
}

/// Round 45B: the companion claim, and the panel's guest marking, presenters and card tags.
fn claim_and_panel_routes(route: &mut Router) {
    use crate::http::handlers::{
        crowd_claim, panel_display_settings as display, panel_facilitators as facilitators,
        panel_proposals as proposals,
    };
    route.post(
        "/crowd/profile/companions/{slug}/do/claim-link",
        crowd_claim::claim_link,
    );
    route.post("/crowd/profile/companions/{slug}/do/delete", crowd_claim::destroy);
    route.get("/crowd/claim/{token}/", crowd_claim::show);
    route.post("/crowd/claim/{token}/", crowd_claim::claim);
    route.post(
        "/panel/event/{slug}/facilitators/{facilitator}/do/mark-guest",
        facilitators::mark_guest,
    );
    route.post(
        "/panel/event/{slug}/proposals/{proposal}/do/set-facilitators",
        proposals::set_facilitators,
    );
    route.get("/panel/event/{slug}/settings/display/", display::show);
    route.post("/panel/event/{slug}/settings/display/", display::update);
}

/// Round 17A: tickets, exports and tools.
fn sales_and_tools_routes(route: &mut Router) {
    use crate::http::handlers::panel_enrollment_windows as windows;
    use crate::http::handlers::panel_export as export;
    use crate::http::handlers::panel_tickets as tickets;
    use crate::http::handlers::ticket_orders as orders;
    use crate::http::handlers::ticket_shop as shop;
    route.get("/event/{slug}/tickets/", shop::show);
    route.post("/event/{slug}/tickets/do/buy", shop::buy);
    route.get("/event/{slug}/tickets/orders/{reference}/", orders::show);
    route.get("/event/{slug}/tickets/orders/{reference}/do/cancel", shop::cancel);
    route
        .post("/hooks/stripe/connect", orders::webhook)
        .without_middleware::<laravel::http::middleware::PreventRequestForgery>();
    route
        .post("/hooks/stripe/billing", crate::http::handlers::billing_hook::webhook)
        .without_middleware::<laravel::http::middleware::PreventRequestForgery>();
    route.get("/panel/event/{slug}/tickets/", tickets::index);
    route.get("/panel/event/{slug}/tickets/create/", tickets::create);
    route.post("/panel/event/{slug}/tickets/create/", tickets::store);
    route.get("/panel/event/{slug}/tickets/{ticket_type}/edit/", tickets::edit);
    route.post("/panel/event/{slug}/tickets/{ticket_type}/edit/", tickets::update);
    route.post("/panel/event/{slug}/tickets/{ticket_type}/do/archive", tickets::archive);
    route.post("/panel/event/{slug}/tickets/{ticket_type}/do/restore", tickets::restore);
    route.post("/panel/event/{slug}/tickets/orders/{order}/do/refund", tickets::refund);
    route.get("/panel/event/{slug}/settings/enrollment/", windows::index);
    route.get("/panel/event/{slug}/settings/enrollment/create/", windows::create);
    route.post("/panel/event/{slug}/settings/enrollment/create/", windows::store);
    route.get("/panel/event/{slug}/settings/enrollment/{window}/edit/", windows::edit);
    route.post(
        "/panel/event/{slug}/settings/enrollment/{window}/edit/",
        windows::update,
    );
    route.post(
        "/panel/event/{slug}/settings/enrollment/{window}/do/delete",
        windows::destroy,
    );
    route.get("/panel/event/{slug}/proposals/export/", export::proposals);
    route.get("/panel/event/{slug}/facilitators/export/", export::facilitators);
    route.get("/panel/event/{slug}/discounts/export/", export::accreditation);
}

/// Round 18B: the profile's Tickets and Safety pages, and keeping a guest's order in an account.
fn own_tickets_routes(route: &mut Router) {
    use crate::http::handlers::ticket_claims as claims;
    use crate::http::handlers::{crowd_safety, crowd_tickets};
    route.get("/crowd/profile/tickets/", crowd_tickets::show);
    route.get("/crowd/profile/safety/", crowd_safety::show);
    route.post("/crowd/profile/safety/", crowd_safety::update);
    route.get("/crowd/profile/shadowbans/", async || {
        Redirect::to("/crowd/profile/safety/").permanent()
    });
    route.post("/event/{slug}/tickets/orders/{reference}/do/claim", claims::store);
    route.get(
        "/event/{slug}/tickets/orders/{reference}/claim/{token}/",
        claims::confirm,
    );
    route.post(
        "/event/{slug}/tickets/orders/{reference}/claim/{token}/",
        claims::confirm_store,
    );
}

/// Round 18A: the presenter's session edit, the event tools, encounters and guilds.
fn organiser_round_routes(route: &mut Router) {
    use crate::http::handlers::session_edit;
    route.get("/event/{slug}/session/{session}/edit/", session_edit::show);
    route.post("/event/{slug}/session/{session}/edit/", session_edit::update);
    route.post(
        "/panel/event/{slug}/settings/do/approve-deletion",
        crate::http::handlers::panel_event_deletion::approve,
    );
    route.post(
        "/panel/event/{slug}/settings/do/withdraw-deletion",
        crate::http::handlers::panel_event_deletion::withdraw,
    );
    encounter_routes(route);
    guild_routes(route);
}

/// Django's `encounter` URLs: the form under `/encounters/`, the shared page under `/e/`.
fn encounter_routes(route: &mut Router) {
    use crate::http::handlers::encounters;
    route.get("/encounters/create/", encounters::create);
    route.post("/encounters/create/", encounters::store);
    route.get(
        "/encounters/{encounter}/edit/",
        crate::http::handlers::encounter_edit::edit,
    );
    route.post(
        "/encounters/{encounter}/edit/",
        crate::http::handlers::encounter_edit::update,
    );
    route.post("/encounters/{encounter}/do/delete", encounters::destroy);
    route.post("/encounters/{code}/do/rsvp", encounters::rsvp);
    route.post("/encounters/{code}/do/cancel-rsvp", encounters::cancel_rsvp);
    route.get("/e/{code}/", encounters::show);
    route.get("/e/{code}/calendar.ics", encounters::ics);
}

/// Django's `multiverse:panel:guild*` URLs.
fn guild_routes(route: &mut Router) {
    use crate::http::handlers::sphere_guilds;
    route.get("/multiverse/panel/guilds/", sphere_guilds::index);
    route.get("/multiverse/panel/guilds/create/", sphere_guilds::create);
    route.post("/multiverse/panel/guilds/create/", sphere_guilds::store);
    route.get("/multiverse/panel/guilds/{pk}/edit/", sphere_guilds::edit);
    route.post("/multiverse/panel/guilds/{pk}/edit/", sphere_guilds::update);
    route.get(
        "/multiverse/panel/guilds/{pk}/do/delete/",
        sphere_guilds::confirm_delete,
    );
    route.post("/multiverse/panel/guilds/{pk}/do/delete/", sphere_guilds::destroy);
    route.post(
        "/multiverse/panel/guilds/{pk}/do/add-member/",
        sphere_guilds::add_member,
    );
    route.post(
        "/multiverse/panel/guilds/{pk}/members/{member}/do/remove/",
        sphere_guilds::remove_member,
    );
    route.post(
        "/multiverse/panel/guilds/{pk}/facilitators/{facilitator}/do/remove/",
        sphere_guilds::remove_facilitator,
    );
}

/// Round 19A: the rest of the organiser's side (facilitator guilds, invitations, event
/// tools, moderation and the public odds and ends).
fn organiser_side_routes(route: &mut Router) {
    use crate::http::handlers::panel_facilitator_guild;
    route.post(
        "/panel/event/{slug}/facilitators/{facilitator}/do/assign-guild",
        panel_facilitator_guild::assign,
    );
    team_routes(route);
    route.get("/event/{slug}/maps/", crate::http::handlers::event_maps::show);
    route.get("/report/", crate::http::handlers::report::show);
    route.post("/report/", crate::http::handlers::report::store);
    route.get("/dev/emails/", crate::http::handlers::staging_inbox::show);
    route.get("/e/{code}/qr.svg", crate::http::handlers::encounters::qr);
}

/// Django's `multiverse:panel:team*` URLs and the join link.
fn team_routes(route: &mut Router) {
    use crate::http::handlers::sphere_team;
    route.get("/multiverse/panel/team/", sphere_team::index);
    route.post("/multiverse/panel/team/do/invite", sphere_team::invite);
    route.post(
        "/multiverse/panel/team/invitations/{pk}/do/reissue",
        sphere_team::reissue,
    );
    route.post("/multiverse/panel/team/invitations/{pk}/do/revoke", sphere_team::revoke);
    route.get("/multiverse/join/{token}/", sphere_team::join);
    route.post("/multiverse/join/{token}/", sphere_team::accept);
}

/// Django's `parley_mention_unsubscribe*` URLs and the sphere's chat moderation page.
fn parley_routes(route: &mut Router) {
    use crate::http::handlers::{parley, parley_api};
    // NOTE: every signed-in page fetches this at load. A request that saves the session rewrites
    // all of it, so one still in flight when a form post flashed its toast saved its older copy
    // over the toast (the second tab of `guild-roster.spec.ts`).
    route
        .get("/parley/bootstrap/", parley_api::bootstrap)
        .without_middleware::<laravel::http::middleware::PreventRequestForgery>()
        .without_middleware::<laravel::session::StartSession>();
    route.get("/parley/people/", parley_api::people);
    route.get("/parley/conversations/", parley_api::conversation_list);
    route.post("/parley/conversations/direct/", parley_api::start_direct);
    route.post("/parley/conversations/groups/", parley_api::create_group);
    route.post("/parley/conversations/{pk}/members/", parley_api::add_members);
    route.post(
        "/parley/conversations/{pk}/members/{member_id}/remove/",
        parley_api::remove_member,
    );
    route.post("/parley/conversations/{pk}/accept/", parley_api::accept);
    route.post("/parley/conversations/{pk}/decline/", parley_api::decline);
    route.post("/parley/conversations/{pk}/name/", parley_api::rename);
    route.post("/parley/conversations/{pk}/leave/", parley_api::leave);
    route.post("/parley/reports/", parley_api::report);
    // NOTE: the Worker posts here; its signature, not a session, vouches for it.
    route
        .post("/parley/mentions/", crate::http::handlers::parley_mentions::unread)
        .without_middleware::<laravel::http::middleware::PreventRequestForgery>();
    route.post("/parley/blocks/", parley_api::block);
    route.post("/parley/blocks/{blocked_id}/remove/", parley_api::unblock);
    route.get("/parley/mentions/unsubscribe/{token}/", parley::mention_unsubscribe);
    // NOTE: RFC 8058 one-click POSTs carry no CSRF token; the signed URL vouches.
    route
        .post(
            "/parley/mentions/unsubscribe/{token}/do/unsubscribe",
            parley::mention_unsubscribe_confirm,
        )
        .without_middleware::<laravel::http::middleware::PreventRequestForgery>();
    route.get("/multiverse/panel/chats/", parley::chats);
    route.get("/multiverse/panel/chats/{kind}/{pk}/", parley::chat);
}

/// The organizer's controls on public pages and the back office beyond the panel: the
/// event maps' writes, moderation, the board, Konwencik and the cover designer.
fn organiser_back_office_routes(route: &mut Router) {
    use crate::http::handlers::event_maps;
    route.post("/event/{slug}/maps/do/add", event_maps::add);
    route.post("/event/{slug}/maps/{pk}/do/edit", event_maps::edit);
    route.post("/event/{slug}/maps/{pk}/do/attach", event_maps::attach);
    route.post("/event/{slug}/maps/{pk}/do/delete", event_maps::destroy);
    staff_case_routes(route);
    board_routes(route);
    cover_design_routes(route);
    konwencik_routes(route);
    integration_routes(route);
    import_routes(route);
}

/// Django's `panel:import*`: the Google Docs Import tabs and their actions.
fn import_routes(route: &mut Router) {
    use crate::http::handlers::panel_import as import;
    route.get("/panel/event/{slug}/import/", import::index);
    route.get("/panel/event/{slug}/import/{pk}/", import::show);
    route.get("/panel/event/{slug}/import/{pk}/review/", import::review);
    route.post("/panel/event/{slug}/import/{pk}/do/save-row/", import::save_row);
    route.post("/panel/event/{slug}/import/{pk}/do/refetch/", import::refetch);
    route.post(
        "/panel/event/{slug}/import/{pk}/do/import-missing-fields/",
        import::missing_fields,
    );
    route.post(
        "/panel/event/{slug}/import/{pk}/do/apply-field-layout/",
        import::apply_field_layout,
    );
    route.get("/panel/event/{slug}/import/{pk}/json/", import::json);
    route.post("/panel/event/{slug}/import/{pk}/json/", import::save_json);
    route.get("/panel/event/{slug}/import/{pk}/run/", import::run_page);
    route.post("/panel/event/{slug}/import/{pk}/do/run/", import::run);
    route.post("/panel/event/{slug}/import/{pk}/do/test/", import::sample);
    route.get("/panel/event/{slug}/import/{pk}/log/", import::log);
    route.post("/panel/event/{slug}/import/{pk}/settings/", import::save_sheet_settings);
    route.post("/panel/event/{slug}/import/{pk}/do/retry-entry/", import::retry);
    route.post("/panel/event/{slug}/import/{pk}/do/reimport-entry/", import::reimport);
}

/// Django's `multiverse:panel:billing*`, `multiverse:panel:connection*` and `panel:integration*`:
/// the sphere's Stripe account and plan, its connections, and the event integrations that speak
/// through them.
fn integration_routes(route: &mut Router) {
    use crate::http::handlers::{
        panel_integrations as integrations, sphere_billing as billing, sphere_connections as connections,
    };
    route.get("/multiverse/panel/billing/", billing::show);
    route.post("/multiverse/panel/billing/do/connect", billing::connect);
    route.get("/multiverse/panel/billing/do/resume", billing::resume);
    route.get("/multiverse/panel/billing/do/return", billing::finish);
    route.post("/multiverse/panel/billing/do/portal", billing::portal);
    route.get("/multiverse/panel/connections/", connections::index);
    route.get("/multiverse/panel/connections/create/", connections::create);
    route.post("/multiverse/panel/connections/create/", connections::store);
    route.get("/multiverse/panel/connections/{pk}/edit/", connections::edit);
    route.post("/multiverse/panel/connections/{pk}/edit/", connections::update);
    route.get(
        "/multiverse/panel/connections/{pk}/do/delete/",
        connections::confirm_delete,
    );
    route.post("/multiverse/panel/connections/{pk}/do/delete/", connections::destroy);
    route.get("/panel/event/{slug}/settings/integrations/", integrations::index);
    route.post("/panel/event/{slug}/settings/integrations/check/", integrations::check);
    route.get("/panel/event/{slug}/settings/integrations/add/", integrations::create);
    route.post("/panel/event/{slug}/settings/integrations/add/", integrations::store);
    route.get(
        "/panel/event/{slug}/settings/integrations/{pk}/edit/",
        integrations::edit,
    );
    route.post(
        "/panel/event/{slug}/settings/integrations/{pk}/edit/",
        integrations::update,
    );
    route.get(
        "/panel/event/{slug}/settings/integrations/{pk}/delete/",
        integrations::confirm_delete,
    );
    route.post(
        "/panel/event/{slug}/settings/integrations/{pk}/delete/",
        integrations::destroy,
    );
}

/// Django's `panel:konwencik-export` and `panel:konwencik-export-settings`.
fn konwencik_routes(route: &mut Router) {
    use crate::http::handlers::panel_konwencik;
    route.get("/panel/event/{slug}/export/", panel_konwencik::index);
    route.post("/panel/event/{slug}/export/", panel_konwencik::update_first);
    route.get("/panel/event/{slug}/export/{pk}/", panel_konwencik::show);
    route.post("/panel/event/{slug}/export/{pk}/", panel_konwencik::update);
    route.post("/panel/event/{slug}/export/{pk}/run/", panel_konwencik::run);
}

/// Django's `panel:event-cover-designs` and `panel:event-cover-design-asset`.
fn cover_design_routes(route: &mut Router) {
    use crate::http::handlers::panel_cover_designs;
    route.get(
        "/panel/event/{slug}/settings/cover-designs/",
        panel_cover_designs::index,
    );
    route.get(
        "/panel/event/{slug}/settings/cover-designs/{design}/images/{position}",
        panel_cover_designs::asset,
    );
}

/// Django's `web:board:*` URLs that are ported.
fn board_routes(route: &mut Router) {
    use crate::http::handlers::{board, board_actions};
    route.get("/board/", board::index);
    route.get("/board/create/", board::create);
    route.get("/board/mine/", board::mine);
    route.post("/board/create/", board::store);
    route.get("/board/{pk}/", board::show);
    route.get("/board/{pk}/edit/", crate::http::handlers::board_edit::edit);
    route.post("/board/{pk}/edit/", crate::http::handlers::board_edit::update);
    route.post("/board/{pk}/do/publish", board_actions::publish);
    route.post("/board/{pk}/do/close", board_actions::close);
    route.post("/board/{pk}/do/reopen", board_actions::reopen);
    board_response_routes(route);
}

/// Django's `web:board:respond`, `withdraw`, `responses`, `decline` and `invite`.
fn board_response_routes(route: &mut Router) {
    use crate::http::handlers::board_responses;
    route.post("/board/{pk}/do/respond", board_responses::respond);
    route.post("/board/{pk}/do/withdraw", board_responses::withdraw);
    route.get("/board/{pk}/responses/", board_responses::index);
    route.post(
        "/board/{pk}/responses/{response_pk}/do/decline",
        board_responses::decline,
    );
    route.post("/board/{pk}/responses/{response_pk}/do/invite", board_responses::invite);
}

/// Django's `web:staff:*` URLs and the posta Worker's hook, which has no login.
fn staff_case_routes(route: &mut Router) {
    use crate::http::handlers::{staff_cases, staff_mail};
    route
        .post("/hooks/staff-mail", staff_mail::hook)
        .without_middleware::<laravel::http::middleware::PreventRequestForgery>();
    route
        .post(
            "/hooks/calendar-replies",
            crate::http::handlers::encounter_replies::hook,
        )
        .without_middleware::<laravel::http::middleware::PreventRequestForgery>();
    route.get("/staff/cases/", staff_cases::index);
    route.get("/staff/cases/{pk}/", staff_cases::show);
    route.post("/staff/cases/{pk}/do/reply", staff_cases::reply);
    route.post("/staff/cases/{pk}/do/assign", staff_cases::assign);
    route.post("/staff/cases/{pk}/do/decide", staff_cases::decide);
    route.post("/staff/cases/{pk}/do/close", staff_cases::close);
}

/// Django's `mcp:*` URLs: the two JSON-RPC endpoints (answering without the slash too, since
/// MCP clients do not follow a redirect on a POST), the token pages, and the OAuth discovery
/// documents. A Bearer token, not a cookie, authenticates the endpoints, so CSRF does not apply.
fn mcp_routes(route: &mut Router) {
    use crate::http::handlers::{mcp, mcp_oauth};
    use laravel::http::middleware::PreventRequestForgery;
    use laravel::session::StartSession;
    // NOTE: the router treats a path with and without its trailing slash as one route.
    // NOTE: nor a session, which a Bearer call never sends back: each call would leave a file.
    route
        .post("/mcp/", mcp::maintainer_endpoint)
        .without_middleware::<PreventRequestForgery>()
        .without_middleware::<StartSession>();
    route
        .post("/mcp/organizer/", mcp::organizer_endpoint)
        .without_middleware::<PreventRequestForgery>()
        .without_middleware::<StartSession>();
    route.get("/mcp/token/", mcp::maintainer_token);
    route.post("/mcp/token/", mcp::maintainer_token_mint);
    route.get("/mcp/oauth/authorize/", mcp_oauth::authorize);
    route.post("/mcp/oauth/authorize/", mcp_oauth::decide);
    route
        .post("/mcp/oauth/token/", mcp_oauth::token)
        .without_middleware::<PreventRequestForgery>();
    // RFC 9728 and RFC 8414 fix these paths; MCP clients probe them verbatim.
    route.get(
        "/.well-known/oauth-protected-resource/mcp/",
        mcp_oauth::protected_resource,
    );
    route.get(
        "/.well-known/oauth-protected-resource/mcp/organizer/",
        mcp_oauth::protected_resource,
    );
    route.get(
        "/.well-known/oauth-authorization-server",
        mcp_oauth::authorization_server,
    );
    route.get("/panel/event/{slug}/settings/mcp/", mcp::event_token);
    route.post("/panel/event/{slug}/settings/mcp/", mcp::event_token_mint);
}

/// Django's `web:crowd:auth0:*` URLs: sign-in, its callback, the first sign-in's age
/// question, and sign-out.
fn auth0_routes(route: &mut Router) {
    use crate::http::handlers::auth0;
    route.get("/crowd/auth0/do/login", auth0::login);
    route.get("/crowd/auth0/do/login/callback", auth0::callback);
    route.get("/crowd/auth0/signup/age", auth0::signup_age);
    route.post("/crowd/auth0/signup/age", auth0::submit_signup_age);
    route.get("/crowd/auth0/do/logout", auth0::logout);
    route.post("/crowd/auth0/do/logout", auth0::logout);
    route.get("/crowd/auth0/do/logout/redirect", auth0::logout_redirect);
}
