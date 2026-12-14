//! Django's `specs.tickets`, `specs.billing.current_terms` and the counts the ticket
//! repositories annotate: what a ticket type has sold and holds, what Zagrajmy and Stripe
//! take, and how money prints. The panel's Tickets page and the event's shop share them.

use laravel::config::Section;
use laravel::db;
use laravel::time::{SignedDuration, Timestamp};
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::{Locale, stored};
use crate::stamp::Stamp;

const BPS: i64 = 10_000;
/// Django's `STANDARD_TICKET_FEE_BPS`: the fee of a sphere without a deal.
const STANDARD_TICKET_FEE_BPS: i64 = 350;
/// Stripe's headline card rate, used only to show organizers what they keep.
const STRIPE_FEE_ESTIMATE_BPS: i64 = 290;
const STRIPE_FEE_ESTIMATE_FIXED: i64 = 30;
/// Django's `WEBHOOK_GRACE`: a checkout's seats stay held this long past its hold.
const WEBHOOK_GRACE_HOURS: i64 = 1;
/// Django's `MAX_TICKETS_PER_ORDER`.
pub(crate) const MAX_TICKETS_PER_ORDER: i64 = 10;
/// At or below this many left, the shop says how many.
const FEW_TICKETS_LEFT: i64 = 20;

/// Django's `PayoutStatus`: whether the sphere's Stripe account may take payments.
#[derive(Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub(crate) enum PayoutStatus {
    NotConnected,
    Incomplete,
    Active,
}

/// The sphere's payout account, as Django's `payout_status` reads it.
pub(crate) async fn payout_status(sphere_id: i64) -> laravel::Result<PayoutStatus> {
    let charges: Option<bool> = db::query!("SELECT charges_enabled FROM payout_account WHERE sphere_id = {sphere_id}")
        .scalar::<bool>()
        .await?;
    Ok(match charges {
        None => PayoutStatus::NotConnected,
        Some(true) => PayoutStatus::Active,
        Some(false) => PayoutStatus::Incomplete,
    })
}

#[derive(db::FromRow)]
struct PlanRow {
    technical_partner: bool,
    ticket_fee_bps: Option<i64>,
    yearly_price: Option<i64>,
    source: String,
    paid_until: Option<Stamp>,
    stripe_customer_id: String,
}

/// Django's `PlanTermsDTO`: what a sphere's deal gives it right now.
pub(crate) struct Terms {
    pub(crate) technical_partner: bool,
    pub(crate) ticket_fee_bps: i64,
    pub(crate) yearly_price: Option<i64>,
    pub(crate) paid_until: Option<Stamp>,
    pub(crate) has_deal: bool,
}

/// The sphere's plan as its page reads it: the terms that hold now, and the Stripe customer
/// its invoices are billed to (empty when none).
pub(crate) struct Plan {
    pub(crate) terms: Terms,
    pub(crate) stripe_customer_id: String,
}

/// Django's `specs.billing.current_terms`: a deal holds while `paid_until` has not passed (no
/// date holds until someone says otherwise, unless Stripe bills it); a row naming no terms is
/// no deal.
pub(crate) async fn plan(sphere_id: i64, now: &Stamp) -> laravel::Result<Plan> {
    let row: Option<PlanRow> = db::query!(
        "SELECT technical_partner, ticket_fee_bps, yearly_price, source, paid_until, stripe_customer_id
           FROM sphere_plan WHERE sphere_id = {sphere_id}"
    )
    .select_one_as()
    .await?;
    let stripe_customer_id = row.as_ref().map_or_default(|row| row.stripe_customer_id.clone());
    let held = row.filter(|plan| {
        let dated = plan
            .paid_until
            .as_deref()
            .map_or_else(|| plan.source != "stripe", |until| until > now);
        dated && (plan.technical_partner || plan.ticket_fee_bps.is_some() || plan.yearly_price.is_some())
    });
    let terms = held.map_or(
        Terms {
            technical_partner: false,
            ticket_fee_bps: STANDARD_TICKET_FEE_BPS,
            yearly_price: None,
            paid_until: None,
            has_deal: false,
        },
        |plan| Terms {
            technical_partner: plan.technical_partner,
            ticket_fee_bps: plan.ticket_fee_bps.unwrap_or(STANDARD_TICKET_FEE_BPS),
            yearly_price: plan.yearly_price,
            paid_until: plan.paid_until,
            has_deal: true,
        },
    );
    Ok(Plan {
        terms,
        stripe_customer_id,
    })
}

/// Django's `current_terms(...).ticket_fee_bps`: the sphere's deal while it holds, else
/// the standard fee.
pub(crate) async fn fee_bps(sphere_id: i64, now: &Stamp) -> laravel::Result<i64> {
    Ok(plan(sphere_id, now).await?.terms.ticket_fee_bps)
}

/// Integer round half up, so a 10 000 zł order is as exact as a 10 zł one.
const fn share(total: i64, bps: i64) -> i64 {
    total.saturating_mul(bps).saturating_add(BPS / 2) / BPS
}

pub(crate) const fn platform_fee(total: i64, bps: i64) -> i64 {
    share(total, bps)
}

/// Stripe's likely take on `orders` charges worth `gross` together.
pub(crate) const fn estimated_stripe_fees(gross: i64, orders: i64) -> i64 {
    share(gross, STRIPE_FEE_ESTIMATE_BPS).saturating_add(STRIPE_FEE_ESTIMATE_FIXED.saturating_mul(orders))
}

/// What the organizer keeps of one ticket at `price`.
pub(crate) const fn estimated_net(price: i64, bps: i64) -> i64 {
    price
        .saturating_sub(platform_fee(price, bps))
        .saturating_sub(estimated_stripe_fees(price, 1))
}

/// Django's `platform_fee_percent|floatformat:"-1"`.
pub(crate) fn fee_percent(bps: i64, locale: Locale) -> String {
    let whole = bps / 100;
    let tenths = (bps % 100) / 10;
    let hundredths = bps % 10;
    let separator = decimal_separator(locale);
    if bps % 100 == 0 {
        whole.to_string()
    } else if hundredths == 0 {
        format!("{whole}{separator}{tenths}")
    } else {
        format!("{whole}{separator}{:02}", bps % 100)
    }
}

const fn decimal_separator(locale: Locale) -> char {
    match locale {
        Locale::En => '.',
        Locale::Pl => ',',
    }
}

/// Django's `money` filter: minor units as the locale writes money, grouped, with the
/// currency after a no-break space.
pub(crate) fn money(amount: i64, currency: &str, locale: Locale) -> String {
    let (decimal, thousands) = match locale {
        Locale::En => ('.', ","),
        Locale::Pl => (',', "\u{a0}"),
    };
    let sign = if amount < 0 { "-" } else { "" };
    let absolute = amount.unsigned_abs();
    let whole = (absolute / 100).to_string();
    let mut grouped = String::new();
    for (index, digit) in whole.chars().enumerate() {
        if index > 0 && whole.len().saturating_sub(index).is_multiple_of(3) {
            grouped.push_str(thousands);
        }
        grouped.push(digit);
    }
    let symbol = if currency.eq_ignore_ascii_case("pln") {
        "zł".to_owned()
    } else {
        currency.to_uppercase()
    };
    format!("{sign}{grouped}{decimal}{:02}\u{a0}{symbol}", absolute % 100)
}

/// Django's `_holds_after`: a checkout holds its seats until its hold and the grace pass.
pub(crate) fn holds_after(now: Timestamp) -> Stamp {
    stored(
        now.saturating_sub(SignedDuration::from_hours(WEBHOOK_GRACE_HOURS))
            .unwrap_or(now),
    )
}

/// A ticket type with what it has sold and what unpaid orders hold of it.
#[derive(db::FromRow)]
pub(crate) struct CountedType {
    pub(crate) id: i64,
    pub(crate) name: String,
    pub(crate) description: String,
    pub(crate) price: i64,
    pub(crate) currency: String,
    pub(crate) quantity: Option<i64>,
    pub(crate) sales_start: Option<Stamp>,
    pub(crate) sales_end: Option<Stamp>,
    pub(crate) is_archived: bool,
    pub(crate) sold: i64,
    pub(crate) held: i64,
}

/// Django's `TicketTypeRepository.list_for_event`, archived types included when asked.
pub(crate) async fn counted_types(
    event_id: i64,
    holds_after: &Stamp,
    with_archived: bool,
) -> laravel::Result<Vec<CountedType>> {
    db::query!(
        "SELECT t.id AS id, t.name AS name, t.description AS description, t.price AS price,
                t.currency AS currency, t.quantity AS quantity, t.sales_start AS sales_start,
                t.sales_end AS sales_end, t.is_archived AS is_archived,
                COALESCE((SELECT SUM(l.quantity) FROM ticket_order_line l
                            JOIN ticket_order o ON o.id = l.order_id
                           WHERE l.ticket_type_id = t.id AND o.status = 'paid'), 0) AS sold,
                COALESCE((SELECT SUM(l.quantity) FROM ticket_order_line l
                            JOIN ticket_order o ON o.id = l.order_id
                           WHERE l.ticket_type_id = t.id
                             AND (o.status = 'awaiting_payment'
                                  OR (o.status = 'pending' AND o.hold_until > {holds_after}))), 0) AS held
           FROM ticket_type t
          WHERE t.event_id = {event_id} AND ({with_archived} OR t.is_archived = FALSE)
          ORDER BY t.\"order\", t.id"
    )
    .select_as()
    .await
}

/// Django's `OfferState`: what a buyer may do with a ticket type right now.
#[derive(Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub(crate) enum OfferState {
    OnSale,
    SoldOut,
    NotYet,
    Ended,
}

pub(crate) struct Offer {
    pub(crate) state: OfferState,
    pub(crate) remaining: Option<i64>,
    pub(crate) few_left: bool,
    pub(crate) max_quantity: i64,
}

/// Django's `offer_for`: `closes_at` is the event's end, for a type without its own.
pub(crate) fn offer_for(ticket_type: &CountedType, now: &Stamp, closes_at: &str) -> Offer {
    let remaining = ticket_type.quantity.map(|quantity| {
        quantity
            .saturating_sub(ticket_type.sold)
            .saturating_sub(ticket_type.held)
            .max(0)
    });
    let ends = ticket_type.sales_end.as_deref().unwrap_or(closes_at);
    let state = if now >= ends {
        OfferState::Ended
    } else if ticket_type.sales_start.as_deref().is_some_and(|start| now < start) {
        OfferState::NotYet
    } else if remaining == Some(0) {
        OfferState::SoldOut
    } else {
        OfferState::OnSale
    };
    let max_quantity = if state == OfferState::OnSale {
        remaining.map_or(MAX_TICKETS_PER_ORDER, |left| left.min(MAX_TICKETS_PER_ORDER))
    } else {
        0
    };
    Offer {
        state,
        remaining,
        few_left: remaining.is_some_and(|left| left <= FEW_TICKETS_LEFT),
        max_quantity,
    }
}

/// Django's `EventShopDTO`: the event's offers, whether its sphere takes payments, and how
/// many valid tickets the viewer holds.
pub(crate) struct Shop {
    pub(crate) offers: Vec<(CountedType, Offer)>,
    pub(crate) accepting_payments: bool,
    pub(crate) viewer_tickets: i64,
}

impl Shop {
    pub(crate) const fn has_tickets(&self) -> bool {
        !self.offers.is_empty()
    }

    pub(crate) fn on_sale(&self) -> bool {
        self.accepting_payments && self.offers.iter().any(|(_, offer)| offer.state == OfferState::OnSale)
    }
}

/// The Stripe settings Django's payment client and its Connect webhook read.
#[derive(Clone, Section)]
pub(crate) struct Stripe {
    #[env("STRIPE_SECRET_KEY")]
    pub(crate) secret_key: String,
    #[env("STRIPE_CONNECT_WEBHOOK_SECRET")]
    pub(crate) connect_webhook_secret: String,
}

impl Stripe {
    pub(crate) fn from_config() -> Self {
        laravel::config().section::<Self>().clone()
    }
}

/// Django's payment client is configured with a Stripe key; without one nothing is sold.
fn payments_enabled() -> bool {
    crate::stripe::enabled()
}

/// Django's `StripeConnect.refund_once`, as the refund job runs it.
///
/// # Errors
///
/// Returns an error when Stripe cannot be reached or refuses the refund; the job retries it.
pub(crate) async fn refund_once(account_id: &str, payment_intent_id: &str) -> laravel::Result<()> {
    crate::stripe::refund_once(account_id, payment_intent_id)
        .await
        .map_err(|error| laravel::Error::msg(format!("Stripe refused the refund: {error}")))
}

/// Django's `TicketSalesService.shop`. `closes_at` is the event's end.
pub(crate) async fn shop(
    event_id: i64,
    sphere_id: i64,
    closes_at: &str,
    now: Timestamp,
    viewer_id: Option<i64>,
) -> laravel::Result<Shop> {
    let types = counted_types(event_id, &holds_after(now), false).await?;
    let viewer_tickets = match viewer_id {
        Some(holder_id) => db::query!(
            "SELECT COUNT(*) FROM ticket t JOIN ticket_order o ON o.id = t.order_id
              WHERE o.event_id = {event_id} AND o.status = 'paid' AND t.holder_id = {holder_id}"
        )
        .scalar::<i64>()
        .await?
        .unwrap_or(0),
        None => 0,
    };
    let accepting_payments =
        !types.is_empty() && payments_enabled() && payout_status(sphere_id).await? == PayoutStatus::Active;
    let now = stored(now);
    let offers = types
        .into_iter()
        .map(|found| {
            let offer = offer_for(&found, &now, closes_at);
            (found, offer)
        })
        .collect();
    Ok(Shop {
        offers,
        accepting_payments,
        viewer_tickets,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn money_prints_as_the_locale_writes_it() {
        assert_eq!(money(12_000, "pln", Locale::En), "120.00\u{a0}zł");
        assert_eq!(money(1_234_567, "pln", Locale::Pl), "12\u{a0}345,67\u{a0}zł");
    }

    #[test]
    fn fees_round_half_up() {
        assert_eq!(platform_fee(12_000, 350), 420);
        assert_eq!(estimated_net(12_000, 350), 12_000 - 420 - 348 - 30);
        assert_eq!(fee_percent(350, Locale::En), "3.5");
        assert_eq!(fee_percent(300, Locale::Pl), "3");
    }
}

/// What asking for a refund came to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Refund {
    NotFound,
    NotRefundable,
    Refunded,
}

#[derive(laravel::db::FromRow)]
struct Refundable {
    status: String,
    stripe_account_id: String,
    stripe_payment_intent_id: String,
}

/// Django's `TicketPanelService.refund`, with the payment given back by the refund job: a paid
/// order, named within the event (`event_id`) or the sphere (`sphere_id`), moves to refunded
/// under its lock, and the job asks Stripe (with Django's idempotency key, retried until it
/// goes through) in the same transaction. Its tickets stop admitting anyone with the status.
///
/// # Errors
///
/// Returns the database's error.
pub(crate) async fn refund_order(
    event_id: Option<i64>,
    sphere_id: Option<i64>,
    order_id: i64,
) -> laravel::Result<Refund> {
    use laravel::db;
    crate::write::transaction(async |_| {
        let lock = if crate::dialect::on_postgres() {
            " FOR UPDATE"
        } else {
            ""
        };
        let found: Option<Refundable> = db::default_connection()?
            .query(db::sqlx::AssertSqlSafe(format!(
                "SELECT o.status, o.stripe_account_id, o.stripe_payment_intent_id FROM ticket_order o
                  WHERE o.id = {order_id}
                    AND ({event} IS NULL OR o.event_id = {event})
                    AND ({sphere} IS NULL OR o.event_id IN (SELECT id FROM event WHERE sphere_id = {sphere})){lock}",
                event = event_id.map_or_else(|| "NULL".to_owned(), |id| id.to_string()),
                sphere = sphere_id.map_or_else(|| "NULL".to_owned(), |id| id.to_string()),
            )))
            .select_one_as()
            .await?;
        let Some(order) = found else {
            return Ok(Refund::NotFound);
        };
        if order.status != "paid" || order.stripe_payment_intent_id.is_empty() {
            return Ok(Refund::NotRefundable);
        }
        let now = stored(laravel::now().timestamp());
        let moved = db::query!(
            "UPDATE ticket_order SET status = 'refunded', refunded_at = {now}, modification_time = {now},
                    guest_client = ''
              WHERE id = {order_id} AND status = 'paid'"
        )
        .update()
        .await?;
        if moved == 0 {
            return Ok(Refund::NotRefundable);
        }
        crate::jobs::dispatch(&crate::jobs::Job::StripeRefund {
            account_id: order.stripe_account_id,
            payment_intent_id: order.stripe_payment_intent_id,
        })
        .await?;
        tracing::info!(order_id, "ticket order refunded");
        Ok(Refund::Refunded)
    })
    .await
}
