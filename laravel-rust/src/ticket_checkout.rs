//! Django's `TicketSalesService.start_checkout` and `abandon_checkout`, and the panel's
//! `TicketPanelService.refund`: the writes that hold seats for a buyer, hand them to Stripe
//! Checkout, give them back, and return a paid order's money.
//!
//! A checkout holds its seats in a pending order before Stripe is asked for anything: the
//! event's ticket types are locked (row locks on Postgres, the write lock on SQLite, see
//! `crate::write`), counted with every other unpaid hold, and the order is written in that same
//! transaction, so two buyers of the last seat queue and the second finds it held. The Stripe
//! call runs after that transaction commits, so a slow Stripe keeps nobody else waiting; if it
//! fails the order moves to `failed`, which releases its seats at once.

use laravel::db;
use laravel::prelude::*;
use laravel::time::SignedDuration;
use ring::rand::{SecureRandom, SystemRandom};

use crate::http::context::stored;
use crate::http::handlers::ticket_orders::{Changes, move_order};
use crate::stamp::Stamp;
use crate::stripe::{self, CheckoutLine, CheckoutRequest};
use crate::tickets::{
    MAX_TICKETS_PER_ORDER, OfferState, counted_types_in, fee_bps, holds_after, offer_for, platform_fee,
};
use crate::write;

/// Django's `CHECKOUT_HOLD`: a minute over Stripe's 30-minute minimum for `expires_at`.
const CHECKOUT_HOLD_MINUTES: i64 = 31;
/// Django's `GUEST_HOLDS_PER_CLIENT`: a guest's network may hold this many unpaid orders.
const GUEST_HOLDS_PER_CLIENT: i64 = 3;
/// Django's `DEFAULT_CURRENCY`.
const CURRENCY: &str = "pln";

/// Django's `CheckoutOutcome`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum CheckoutOutcome {
    Started,
    NothingSelected,
    TooMany,
    SoldOut,
    NotOnSale,
    SalesClosed,
    TooManyHolds,
    ProviderError,
}

impl CheckoutOutcome {
    /// The name Django logs (`CheckoutOutcome.value`).
    pub(crate) const fn name(self) -> &'static str {
        match self {
            Self::Started => "started",
            Self::NothingSelected => "nothing_selected",
            Self::TooMany => "too_many",
            Self::SoldOut => "sold_out",
            Self::NotOnSale => "not_on_sale",
            Self::SalesClosed => "sales_closed",
            Self::TooManyHolds => "too_many_holds",
            Self::ProviderError => "provider_error",
        }
    }
}

/// Django's `CheckoutBuyer`: the account buying, or a guest known by a key of their network.
pub(crate) struct Buyer {
    pub(crate) user_id: Option<i64>,
    pub(crate) email: String,
    pub(crate) guest_client: String,
}

/// The event the checkout is for.
pub(crate) struct CheckoutEvent {
    pub(crate) id: i64,
    pub(crate) sphere_id: i64,
    pub(crate) end_time: Stamp,
}

/// Where Stripe sends the buyer back: the order page once paid, the cancel action if they leave.
pub(crate) struct ReturnUrls {
    pub(crate) origin: String,
    pub(crate) event_slug: String,
}

impl ReturnUrls {
    fn success(&self, reference: &str) -> String {
        format!("{}/event/{}/tickets/orders/{reference}/", self.origin, self.event_slug)
    }

    fn cancel(&self, reference: &str) -> String {
        format!(
            "{}/event/{}/tickets/orders/{reference}/do/cancel",
            self.origin, self.event_slug
        )
    }
}

/// What a started checkout did: its outcome, the Checkout page to send the buyer to, and the
/// order it wrote, for the wide event.
pub(crate) struct Started {
    pub(crate) outcome: CheckoutOutcome,
    pub(crate) url: String,
    pub(crate) order_id: Option<i64>,
    pub(crate) tickets: i64,
    pub(crate) total: i64,
}

impl Started {
    const fn refused(outcome: CheckoutOutcome) -> Self {
        Self {
            outcome,
            url: String::new(),
            order_id: None,
            tickets: 0,
            total: 0,
        }
    }
}

/// Django's `checkout_refusal`: why `count` seats of an offer cannot be bought now, if they cannot.
const fn refusal(state: OfferState, max_quantity: i64, count: i64) -> Option<CheckoutOutcome> {
    match state {
        OfferState::SoldOut => Some(CheckoutOutcome::SoldOut),
        OfferState::OnSale if count > max_quantity => Some(CheckoutOutcome::SoldOut),
        OfferState::OnSale => None,
        OfferState::NotYet | OfferState::Ended => Some(CheckoutOutcome::NotOnSale),
    }
}

/// Django's `_order_reference`: `secrets.token_urlsafe(16)`.
fn order_reference() -> laravel::Result<String> {
    use base64::Engine;
    let mut bytes = [0_u8; 16];
    SystemRandom::new()
        .fill(&mut bytes)
        .map_err(|_unspecified| laravel::Error::msg("no randomness for an order reference"))?;
    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes))
}

/// A line of the order as Django's `_order_lines` prices it: type, count, today's unit price, name.
struct Line {
    ticket_type_id: i64,
    quantity: i64,
    unit_price: i64,
    name: String,
}

#[derive(db::FromRow)]
struct Account {
    stripe_account_id: String,
    charges_enabled: bool,
}

/// Who is paid: the sphere's connected account, and Zagrajmy's fee on it in basis points.
struct Payee {
    account_id: String,
    bps: i64,
}

/// The pending order, written under the event's lock, or why there is none.
struct Held {
    order_id: i64,
    reference: String,
    lines: Vec<Line>,
    total: i64,
    fee: i64,
    hold_until: Stamp,
}

async fn lock_event_types(tx: &mut db::AnyTransaction<'_>, event_id: i64) -> laravel::Result<()> {
    // NOTE: locked apart from the counting query, as Django does: Postgres refuses FOR UPDATE on
    // an aggregate. On SQLite the transaction already holds the write lock.
    if tx.driver() == db::Driver::Postgres {
        db::query!(
            tx,
            "SELECT id FROM ticket_type WHERE event_id = {event_id} ORDER BY id FOR UPDATE"
        )
        .select_as::<(i64,)>()
        .await?;
    }
    Ok(())
}

async fn guest_holds(
    tx: &mut db::AnyTransaction<'_>,
    event_id: i64,
    guest_client: &str,
    holds_after: &Stamp,
) -> laravel::Result<i64> {
    Ok(db::query!(
        tx,
        "SELECT COUNT(*) FROM ticket_order
          WHERE event_id = {event_id} AND buyer_id IS NULL AND guest_client = {guest_client}
            AND (status = 'awaiting_payment' OR (status = 'pending' AND hold_until > {holds_after}))"
    )
    .scalar::<i64>()
    .await?
    .unwrap_or(0))
}

/// The locked part of `start_checkout`: count, price and write the pending order.
async fn hold(
    tx: &mut db::AnyTransaction<'_>,
    event: &CheckoutEvent,
    buyer: &Buyer,
    wanted: &[(i64, i64)],
    payee: &Payee,
) -> laravel::Result<Result<Held, CheckoutOutcome>> {
    lock_event_types(tx, event.id).await?;
    // Read the clock after the lock: a queue of buyers in a ticket drop must not eat into the
    // margin over Stripe's 30-minute minimum.
    let now = laravel::now().timestamp();
    let after = holds_after(now);
    if buyer.user_id.is_none()
        && guest_holds(tx, event.id, &buyer.guest_client, &after).await? >= GUEST_HOLDS_PER_CLIENT
    {
        tracing::warn!(event_id = event.id, "guest holds at the limit");
        return Ok(Err(CheckoutOutcome::TooManyHolds));
    }
    let types = counted_types_in(tx, event.id, &after, false).await?;
    let now_stored = stored(now);
    let mut lines = Vec::with_capacity(wanted.len());
    for &(type_id, count) in wanted {
        // An id from another event, or archived, is simply not here.
        let Some(found) = types.iter().find(|found| found.id == type_id) else {
            return Ok(Err(CheckoutOutcome::NotOnSale));
        };
        let offer = offer_for(found, &now_stored, &event.end_time);
        if let Some(refused) = refusal(offer.state, offer.max_quantity, count) {
            return Ok(Err(refused));
        }
        lines.push(Line {
            ticket_type_id: type_id,
            quantity: count,
            unit_price: found.price,
            name: found.name.clone(),
        });
    }
    let total = lines.iter().fold(0_i64, |sum, line| {
        sum.saturating_add(line.quantity.saturating_mul(line.unit_price))
    });
    let fee = platform_fee(total, payee.bps);
    let reference = order_reference()?;
    let hold_until = stored(
        now.checked_add(SignedDuration::from_mins(CHECKOUT_HOLD_MINUTES))
            .unwrap_or(now),
    );
    let (event_id, buyer_id, email, guest_client) = (event.id, buyer.user_id, &buyer.email, &buyer.guest_client);
    let order_id = db::query!(
        tx,
        "INSERT INTO ticket_order (reference, email, guest_client, status, currency, total, platform_fee,
               stripe_account_id, stripe_checkout_session_id, stripe_payment_intent_id, hold_until,
               creation_time, modification_time, buyer_id, event_id)
         VALUES ({reference}, {email}, {guest_client}, 'pending', {CURRENCY}, {total}, {fee}, {payee.account_id}, '', '',
               {hold_until}, {now_stored}, {now_stored}, {buyer_id}, {event_id})
         RETURNING id"
    )
    .insert_returning_id()
    .await?
    .or_abort(500)?;
    for line in &lines {
        let (type_id, quantity, unit_price) = (line.ticket_type_id, line.quantity, line.unit_price);
        db::query!(
            tx,
            "INSERT INTO ticket_order_line (quantity, unit_price, order_id, ticket_type_id)
             VALUES ({quantity}, {unit_price}, {order_id}, {type_id})"
        )
        .insert()
        .await?;
    }
    Ok(Ok(Held {
        order_id,
        reference,
        lines,
        total,
        fee,
        hold_until,
    }))
}

/// Django's `start_checkout`. `quantities` are the form's, whole numbers already.
///
/// # Errors
///
/// The database's errors; Stripe's become [`CheckoutOutcome::ProviderError`].
pub(crate) async fn start(
    event: &CheckoutEvent,
    buyer: &Buyer,
    quantities: &[(i64, i64)],
    urls: &ReturnUrls,
) -> laravel::Result<Started> {
    let mut wanted: Vec<(i64, i64)> = quantities.iter().copied().filter(|&(_, count)| count > 0).collect();
    wanted.sort_unstable();
    if wanted.is_empty() {
        return Ok(Started::refused(CheckoutOutcome::NothingSelected));
    }
    if wanted.iter().fold(0_i64, |sum, &(_, count)| sum.saturating_add(count)) > MAX_TICKETS_PER_ORDER {
        return Ok(Started::refused(CheckoutOutcome::TooMany));
    }
    let sphere_id = event.sphere_id;
    let account: Option<Account> =
        db::query!("SELECT stripe_account_id, charges_enabled FROM payout_account WHERE sphere_id = {sphere_id}")
            .select_one_as()
            .await?;
    let Some(account) = account.filter(|account| account.charges_enabled && stripe::enabled()) else {
        return Ok(Started::refused(CheckoutOutcome::SalesClosed));
    };
    let bps = fee_bps(sphere_id, &stored(laravel::now().timestamp())).await?;
    let payee = Payee {
        account_id: account.stripe_account_id,
        bps,
    };
    let account_id = &payee.account_id;
    let held = write::transaction(async |tx| hold(tx, event, buyer, &wanted, &payee).await).await?;
    let held = match held {
        Ok(held) => held,
        Err(outcome) => return Ok(Started::refused(outcome)),
    };
    let tickets = held
        .lines
        .iter()
        .fold(0_i64, |sum, line| sum.saturating_add(line.quantity));
    let request = CheckoutRequest {
        account_id: account_id.clone(),
        order_id: held.order_id,
        currency: CURRENCY.to_owned(),
        lines: held
            .lines
            .iter()
            .map(|line| CheckoutLine {
                name: line.name.clone(),
                unit_amount: line.unit_price,
                quantity: line.quantity,
            })
            .collect(),
        application_fee: held.fee,
        customer_email: buyer.email.clone(),
        success_url: urls.success(&held.reference),
        cancel_url: urls.cancel(&held.reference),
        expires_at: held.hold_until.clone(),
    };
    // NOTE: outside the lock: the hold is committed, so a slow Stripe call keeps nobody else
    // waiting, and a failed one releases it below.
    let order_id = held.order_id;
    let (session_id, url) = match stripe::create_checkout(&request).await {
        Ok(session) => session,
        Err(error) => {
            tracing::warn!(order_id, error = error.0, "Stripe checkout create failed");
            write::transaction(async |tx| move_order(tx, order_id, "failed", &Changes::default()).await).await?;
            return Ok(Started {
                order_id: Some(order_id),
                tickets,
                total: held.total,
                ..Started::refused(CheckoutOutcome::ProviderError)
            });
        }
    };
    let now = stored(laravel::now().timestamp());
    db::query!(
        "UPDATE ticket_order SET stripe_checkout_session_id = {session_id}, modification_time = {now}
          WHERE id = {order_id}"
    )
    .update()
    .await?;
    Ok(Started {
        outcome: CheckoutOutcome::Started,
        url,
        order_id: Some(order_id),
        tickets,
        total: held.total,
    })
}

/// Django's `AbandonOutcome`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum AbandonOutcome {
    Cancelled,
    Unconfirmed,
    Settled,
}

impl AbandonOutcome {
    pub(crate) const fn name(self) -> &'static str {
        match self {
            Self::Cancelled => "cancelled",
            Self::Unconfirmed => "unconfirmed",
            Self::Settled => "settled",
        }
    }
}

#[derive(db::FromRow)]
struct Abandoned {
    id: i64,
    event_id: i64,
    buyer_id: Option<i64>,
    status: String,
    stripe_account_id: String,
    stripe_checkout_session_id: String,
}

/// Django's `abandon_checkout`: the buyer left Checkout, so its session is expired at Stripe and
/// the order with it, which frees the seats now rather than when the hold runs out. `None` when
/// the reference names no order this viewer may follow in this event.
///
/// # Errors
///
/// The database's errors; Stripe's become [`AbandonOutcome::Unconfirmed`].
pub(crate) async fn abandon(
    event_id: i64,
    reference: &str,
    viewer_id: Option<i64>,
) -> laravel::Result<Option<(i64, AbandonOutcome)>> {
    if reference.is_empty() {
        return Ok(None);
    }
    let found: Option<Abandoned> = db::query!(
        "SELECT id, event_id, buyer_id, status, stripe_account_id, stripe_checkout_session_id
           FROM ticket_order WHERE reference = {reference}"
    )
    .select_one_as()
    .await?;
    let Some(order) =
        found.filter(|order| order.event_id == event_id && (order.buyer_id.is_none() || order.buyer_id == viewer_id))
    else {
        return Ok(None);
    };
    if order.status != "pending" {
        return Ok(Some((order.id, AbandonOutcome::Settled)));
    }
    if !order.stripe_checkout_session_id.is_empty()
        && let Err(error) = stripe::expire_checkout(&order.stripe_account_id, &order.stripe_checkout_session_id).await
    {
        // Completed in another tab, or Stripe is down: its webhook settles the order, and the
        // hold frees the seats meanwhile.
        tracing::warn!(order_id = order.id, error = error.0, "ticket checkout not expired");
        return Ok(Some((order.id, AbandonOutcome::Unconfirmed)));
    }
    let order_id = order.id;
    let expired = write::transaction(async |tx| move_order(tx, order_id, "expired", &Changes::default()).await).await?;
    Ok(Some((
        order_id,
        if expired {
            AbandonOutcome::Cancelled
        } else {
            AbandonOutcome::Settled
        },
    )))
}

/// Django's `RefundOutcome`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum RefundOutcome {
    Refunded,
    NotRefundable,
    ProviderError,
}

impl RefundOutcome {
    pub(crate) const fn name(self) -> &'static str {
        match self {
            Self::Refunded => "refunded",
            Self::NotRefundable => "not_refundable",
            Self::ProviderError => "provider_error",
        }
    }
}

#[derive(db::FromRow)]
struct Refundable {
    status: String,
    stripe_account_id: String,
    stripe_payment_intent_id: String,
}

/// Django's `TicketPanelService.refund`: under the order's lock, so the `charge.refunded` webhook
/// for this very refund waits and then finds it done. `None` for an order not of this event.
///
/// # Errors
///
/// The database's errors; Stripe's become [`RefundOutcome::ProviderError`].
pub(crate) async fn refund(event_id: i64, order_id: i64) -> laravel::Result<Option<RefundOutcome>> {
    write::transaction(async |tx| {
        if tx.driver() == db::Driver::Postgres {
            db::query!(
                tx,
                "SELECT id FROM ticket_order WHERE id = {order_id} AND event_id = {event_id} FOR UPDATE"
            )
            .select_as::<(i64,)>()
            .await?;
        }
        let order: Option<Refundable> = db::query!(
            tx,
            "SELECT status, stripe_account_id, stripe_payment_intent_id FROM ticket_order
              WHERE id = {order_id} AND event_id = {event_id}"
        )
        .select_one_as()
        .await?;
        let Some(order) = order else {
            return Ok(None);
        };
        if order.status != "paid" || order.stripe_payment_intent_id.is_empty() {
            return Ok(Some(RefundOutcome::NotRefundable));
        }
        if let Err(error) = stripe::refund(&order.stripe_account_id, &order.stripe_payment_intent_id).await {
            tracing::warn!(order_id, error = error.0, "Stripe refund failed");
            return Ok(Some(RefundOutcome::ProviderError));
        }
        let changes = Changes {
            refunded_at: Some(stored(laravel::now().timestamp())),
            ..Changes::default()
        };
        move_order(tx, order_id, "refunded", &changes).await?;
        Ok(Some(RefundOutcome::Refunded))
    })
    .await
}

/// [`refund`] for an order named within a sphere, as the staff tool names it: the order's own
/// event is found first, so the refund is the panel's in every other respect.
///
/// # Errors
///
/// The database's errors; Stripe's become [`RefundOutcome::ProviderError`].
pub(crate) async fn refund_in_sphere(sphere_id: i64, order_id: i64) -> laravel::Result<Option<RefundOutcome>> {
    let event: Option<(i64,)> = db::query!(
        "SELECT o.event_id FROM ticket_order o JOIN event e ON e.id = o.event_id
          WHERE o.id = {order_id} AND e.sphere_id = {sphere_id}"
    )
    .select_one_as()
    .await?;
    match event {
        Some((event_id,)) => refund(event_id, order_id).await,
        None => Ok(None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_offer_refuses_what_it_cannot_sell() {
        assert_eq!(refusal(OfferState::OnSale, 3, 3), None);
        assert_eq!(refusal(OfferState::OnSale, 3, 4), Some(CheckoutOutcome::SoldOut));
        assert_eq!(refusal(OfferState::SoldOut, 0, 1), Some(CheckoutOutcome::SoldOut));
        assert_eq!(refusal(OfferState::NotYet, 0, 1), Some(CheckoutOutcome::NotOnSale));
        assert_eq!(refusal(OfferState::Ended, 0, 1), Some(CheckoutOutcome::NotOnSale));
    }

    #[test]
    fn an_order_reference_is_token_urlsafe_16() {
        let reference = order_reference().unwrap_or_default();
        assert_eq!(reference.len(), 22);
        assert!(
            reference
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || b'_' == byte)
        );
    }
}
