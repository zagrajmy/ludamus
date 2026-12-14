//! Django's ticket shop (`EventTicketsPageView`, `EventTicketsBuyActionView`): what the event
//! sells, as anyone sees it, signed in or not.
//!
//! Buying holds the seats in a pending order and hands the buyer to the Stripe Checkout Session
//! made for it (`crate::ticket_checkout`); Stripe sends them back to the order page once paid, or
//! through the cancel action here, which gives the seats back at once.

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::dates;
use crate::deployment::request_origin;
use crate::http::context::Context;
use crate::http::context::client_ip;
use crate::http::shell::{set_title, shell};
use crate::stamp::Stamp;
use crate::ticket_checkout::{self, AbandonOutcome, Buyer, CheckoutEvent, CheckoutOutcome, ReturnUrls};
use crate::tickets::{MAX_TICKETS_PER_ORDER, OfferState, money, shop};
use crate::wide_event::annotate;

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

const QUANTITY_PREFIX: &str = "quantity-";
/// Django's `_MAX_DIGITS`: far above any real ticket-type id or quantity.
const MAX_DIGITS: usize = 9;
const GUEST_CLIENT_SALT: &str = "ludamus.ticket-guest-client";

fn tickets_url(slug: &str) -> String {
    format!("/event/{slug}/tickets/")
}

/// Django's `_is_whole_number`.
fn whole_number(text: &str) -> Option<i64> {
    (!text.is_empty() && text.len() <= MAX_DIGITS && text.bytes().all(|byte| byte.is_ascii_digit()))
        .then(|| text.parse().ok())
        .flatten()
}

/// Django's `_quantities`: the form's `quantity-<id>` fields as whole numbers, `None` when one is
/// not. How many may be bought, and whether the type exists and is on sale, is the checkout's call.
fn quantities(body: &[u8]) -> Option<Vec<(i64, i64)>> {
    let mut found = Vec::new();
    for (key, value) in url::form_urlencoded::parse(body) {
        let Some(raw_id) = key.strip_prefix(QUANTITY_PREFIX) else {
            continue;
        };
        if value.is_empty() {
            continue;
        }
        found.push((whole_number(raw_id)?, whole_number(&value)?));
    }
    Some(found)
}

/// Django's `_guest_client`: a key of the guest's network, one IPv4 address or one IPv6 /64, so
/// the order row never holds the address.
fn guest_client(address: &str) -> String {
    let network = match address.parse::<std::net::IpAddr>() {
        Ok(std::net::IpAddr::V4(v4)) => format!("{v4}/32"),
        Ok(std::net::IpAddr::V6(v6)) => {
            let masked = std::net::Ipv6Addr::from_bits(v6.to_bits() & (u128::MAX << 64));
            format!("{masked}/64")
        }
        Err(_unparsed) => "unknown".to_owned(),
    };
    let secret = laravel::config()
        .section::<crate::django_session::Django>()
        .secret_key
        .clone();
    crate::django_session::salted_hmac(GUEST_CLIENT_SALT, network.as_bytes(), &secret)
        .map_or_default(|mac| crate::django_session::hex(&mac))
}

fn refusal_message(context: &Context, outcome: CheckoutOutcome) -> Option<String> {
    let locale = context.locale;
    Some(match outcome {
        CheckoutOutcome::Started => return None,
        CheckoutOutcome::NothingSelected => locale.t("Choose how many tickets you want."),
        CheckoutOutcome::TooMany => locale
            .t("You can buy up to %(limit)d tickets in one order.")
            .replace("%(limit)d", &MAX_TICKETS_PER_ORDER.to_string()),
        CheckoutOutcome::SoldOut => locale.t("Not enough tickets left. Pick fewer, or another ticket type."),
        CheckoutOutcome::NotOnSale => locale.t("That ticket isn't on sale right now."),
        CheckoutOutcome::SalesClosed => locale.t("Ticket sales for this event are paused. Try again later."),
        CheckoutOutcome::TooManyHolds => locale.t(
            "Your connection already has several unpaid orders for this event. Try again in about an hour, or sign in to buy now.",
        ),
        CheckoutOutcome::ProviderError => {
            locale.t("We couldn't reach the payment provider. Nothing was charged; try again in a moment.")
        }
    })
}

/// Django's `EventTicketsBuyActionView`: hold the seats and send the buyer to Stripe Checkout,
/// or back to the shop with why not.
pub(crate) async fn buy(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let event = public_event(&context, &slug).await?;
    let back = tickets_url(&event.slug);
    let body = request.content().map_or_default(|bytes| bytes.to_vec());
    let Some(wanted) = quantities(&body) else {
        inertia::flash("error", context.locale.t("Choose how many tickets you want."))?;
        return Ok(Redirect::to(back).into_response());
    };
    let buyer_id = context.viewer.as_ref().map(|viewer| viewer.id);
    let buyer = Buyer {
        user_id: buyer_id,
        email: context.viewer.as_ref().map_or_default(|viewer| viewer.email.clone()),
        guest_client: if buyer_id.is_none() {
            guest_client(&client_ip(&request))
        } else {
            String::new()
        },
    };
    let checkout_event = CheckoutEvent {
        id: event.id,
        sphere_id: context.sphere.id,
        end_time: event.end_time.clone(),
    };
    let urls = ReturnUrls {
        origin: request_origin(&request),
        event_slug: event.slug.clone(),
    };
    let started = ticket_checkout::start(&checkout_event, &buyer, &wanted, &urls).await?;
    annotate(&request, "money", true);
    annotate(&request, "event_id", event.id);
    annotate(&request, "checkout_outcome", started.outcome.name());
    annotate(&request, "order_id", started.order_id);
    annotate(&request, "tickets", started.tickets);
    annotate(&request, "order_total", started.total);
    annotate(&request, "guest", buyer_id.is_none());
    match refusal_message(&context, started.outcome) {
        None => Ok(Redirect::to(started.url).into_response()),
        Some(message) => {
            inertia::flash("error", message)?;
            Ok(Redirect::to(back).into_response())
        }
    }
}

/// Django's `EventTicketOrderCancelActionView`: Stripe's "back" link. A GET because Stripe can
/// only redirect; it acts only on an unpaid order its viewer may see, found by the secret
/// reference in the link handed to Stripe, so another site cannot cancel a buyer's checkout.
pub(crate) async fn cancel(
    Params((slug, reference)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let event = public_event(&context, &slug).await?;
    let viewer_id = context.viewer.as_ref().map(|viewer| viewer.id);
    let Some((order_id, outcome)) = ticket_checkout::abandon(event.id, &reference, viewer_id).await? else {
        if viewer_id.is_none() {
            return Ok(Redirect::to(tickets_url(&event.slug)).into_response());
        }
        return Err(laravel::abort(404));
    };
    annotate(&request, "money", true);
    annotate(&request, "event_id", event.id);
    annotate(&request, "order_id", order_id);
    annotate(&request, "abandon_outcome", outcome.name());
    match outcome {
        AbandonOutcome::Cancelled => {
            inertia::flash("info", context.locale.t("Checkout cancelled. Nothing was charged."))?;
        }
        AbandonOutcome::Unconfirmed => inertia::flash(
            "warning",
            context.locale.t(
                "Stripe didn't confirm the cancellation. If you didn't pay, the tickets go back on sale within the hour.",
            ),
        )?,
        AbandonOutcome::Settled => {
            return Ok(Redirect::to(format!("/event/{}/tickets/orders/{reference}/", event.slug)).into_response());
        }
    }
    Ok(Redirect::to(tickets_url(&event.slug)).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quantities_are_whole_numbers_or_nothing() {
        assert_eq!(quantities(b"quantity-3=2&quantity-4=&csrf=x"), Some(vec![(3, 2)]));
        assert_eq!(quantities(b"quantity-3=-1"), None);
        assert_eq!(quantities(b"quantity-x=1"), None);
        assert_eq!(quantities(b"quantity-3=1234567890"), None);
        assert_eq!(
            quantities(b"quantity-3=%D9%A3"),
            None,
            "Arabic-Indic digits are not ASCII"
        );
    }
}
