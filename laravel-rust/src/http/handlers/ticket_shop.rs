//! Django's ticket shop (`EventTicketsPageView`, `EventTicketsBuyActionView`): what the event
//! sells, as anyone sees it, signed in or not.
//!
//! Buying stops at the payment seam. Django holds the seats in a pending order and hands the
//! buyer to a Stripe Checkout Session it creates; this slice holds no Stripe client, so a buy
//! is answered the way Django answers Stripe being unreachable, and nothing is held.

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::dates;
use crate::http::context::Context;
use crate::http::shell::{set_title, shell};
use crate::stamp::Stamp;
use crate::tickets::{MAX_TICKETS_PER_ORDER, OfferState, money, shop};

#[derive(db::FromRow)]
struct ShopEvent {
    id: i64,
    name: String,
    slug: String,
    start_time: Stamp,
    end_time: Stamp,
    publication_time: Option<Stamp>,
    visibility: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct ShopOffer {
    id: i64,
    name: String,
    description: String,
    price: String,
    state: OfferState,
    remaining: Option<i64>,
    few_left: bool,
    max_quantity: i64,
    // "12 December, 10:00" while sales have not opened.
    opens: Option<String>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct ShopPage {
    event_name: String,
    event_slug: String,
    start_iso: String,
    start_label: String,
    viewer_tickets: i64,
    offers: Vec<ShopOffer>,
    accepting_payments: bool,
    on_sale: bool,
    signed_in: bool,
    max_per_order: i64,
    login_url: String,
}

/// Django's `read_public_event`: a published or unlisted event of this sphere; the panel's
/// people see the rest too.
async fn public_event(context: &Context, slug: &str) -> laravel::Result<ShopEvent> {
    let sphere_id = context.sphere.id;
    let event: ShopEvent = db::query!(
        "SELECT id, name, slug, start_time, end_time, publication_time, visibility FROM event
          WHERE sphere_id = {sphere_id} AND slug = {slug} AND deleted_at IS NULL"
    )
    .select_one_as()
    .await?
    .or_abort(404)?;
    let now = context.now_stored();
    let published = event.publication_time.as_deref().is_some_and(|at| at <= now.as_str());
    if !(published || event.visibility == "unlisted" || context.has_panel_access()) {
        return Err(laravel::abort(404));
    }
    Ok(event)
}

pub(crate) async fn show(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let event = public_event(&context, &slug).await?;
    let viewer_id = context.viewer.as_ref().map(|viewer| viewer.id);
    let found = shop(event.id, context.sphere.id, &event.end_time, context.now, viewer_id).await?;
    // A free event has no ticket page at all.
    if !found.has_tickets() {
        return Err(laravel::abort(404));
    }
    let locale = context.locale;
    let start = context.local(&event.start_time);
    let on_sale = found.on_sale();
    let accepting_payments = found.accepting_payments;
    let viewer_tickets = found.viewer_tickets;
    let offers = found
        .offers
        .into_iter()
        .map(|(ticket_type, offer)| ShopOffer {
            opens: (offer.state == OfferState::NotYet)
                .then(|| ticket_type.sales_start.as_deref().and_then(|at| context.local(at)))
                .flatten()
                .map(|at| dates::render(locale, &at, "j E, G:i")),
            price: money(ticket_type.price, &ticket_type.currency, locale),
            id: ticket_type.id,
            name: ticket_type.name,
            description: ticket_type.description,
            state: offer.state,
            remaining: offer.remaining,
            few_left: offer.few_left,
            max_quantity: offer.max_quantity,
        })
        .collect();
    let page = ShopPage {
        start_iso: start
            .as_ref()
            .map_or_default(|at| at.strftime("%Y-%m-%dT%H:%M:%S%:z").to_string()),
        start_label: start.as_ref().map_or_default(|at| dates::render(locale, at, "j E Y")),
        login_url: format!(
            "/crowd/auth0/do/login?next={}",
            context.path.replace('%', "%25").replace('?', "%3F").replace('&', "%26")
        ),
        event_name: event.name.clone(),
        event_slug: event.slug,
        viewer_tickets,
        offers,
        accepting_payments,
        on_sale,
        signed_in: viewer_id.is_some(),
        max_per_order: MAX_TICKETS_PER_ORDER,
    };
    set_title(
        &context,
        &format!("{} • {}", context.locale.t("Tickets"), event.name),
        true,
    );
    let shell = shell(&context).await?;
    Ok(inertia::render("Tickets", props! { shell, page }).into_response())
}

/// See the module's note: the buy goes no further than the payment seam.
pub(crate) async fn buy(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let event = public_event(&context, &slug).await?;
    tracing::warn!(
        event_id = event.id,
        "ticket checkout not started: no payment provider in this slice"
    );
    inertia::flash(
        "error",
        context
            .locale
            .t("We couldn't reach the payment provider. Nothing was charged; try again in a moment."),
    )?;
    Ok(Redirect::to(format!("/event/{}/tickets/", event.slug)).into_response())
}
