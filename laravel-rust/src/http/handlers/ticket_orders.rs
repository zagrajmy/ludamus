//! Django's Stripe Connect webhook (`StripeConnectEndpointView` and
//! `TicketSalesService.handle_webhook`) and the buyer's order page
//! (`EventTicketOrderPageView`).
//!
//! An order moves only along Django's `ORDER_TRANSITIONS`, and every write is guarded by the
//! status it moves from, so a redelivered or reordered webhook finds the order already past it
//! and changes nothing. Stripe's ids arrive only in the signed payload.

use crate::write;
use hmac::{Hmac, KeyInit, Mac};
use laravel::db;
use laravel::http::{Json, Redirect, StatusCode};
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use ts_rs::TS;

use crate::http::context::{Context, Locale, stored};
use crate::http::shell::{set_title, shell};
use crate::jobs::{self, Job, Mail};
use crate::stamp::Stamp;
use crate::tickets::money;

/// Django's `_SIGNATURE_TOLERANCE_SECONDS`.
const SIGNATURE_TOLERANCE_SECONDS: i64 = 300;
const CODE_ALPHABET: &[u8] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_LENGTH: usize = 10;
const EMAIL_MAX_LENGTH: usize = 254;

#[derive(Deserialize)]
struct Envelope {
    #[serde(rename = "type")]
    kind: String,
    account: Option<String>,
    data: EnvelopeData,
}

#[derive(Deserialize)]
struct EnvelopeData {
    object: serde_json::Value,
}

/// A Stripe id, or the resource it names when Stripe sent it expanded.
fn id_of(value: Option<&serde_json::Value>) -> String {
    match value {
        Some(serde_json::Value::String(id)) => id.clone(),
        Some(serde_json::Value::Object(resource)) => resource
            .get("id")
            .and_then(serde_json::Value::as_str)
            .unwrap_or_default()
            .to_owned(),
        _ => String::new(),
    }
}

fn text_of<'a>(object: &'a serde_json::Value, key: &str) -> &'a str {
    object.get(key).and_then(serde_json::Value::as_str).unwrap_or_default()
}

fn flag_of(object: &serde_json::Value, key: &str) -> bool {
    object.get(key).and_then(serde_json::Value::as_bool).unwrap_or_default()
}

fn hex_bytes(text: &str) -> Option<Vec<u8>> {
    let digits = text.as_bytes();
    if !digits.len().is_multiple_of(2) {
        return None;
    }
    digits
        .chunks(2)
        .map(|pair| u8::from_str_radix(std::str::from_utf8(pair).ok()?, 16).ok())
        .collect()
}

/// Stripe's `WebhookSignature.verify_header`: a `v1` HMAC-SHA256 of `{t}.{payload}` under the
/// endpoint secret, with a timestamp no older than the tolerance.
fn signed(payload: &[u8], header: &str, secret: &str, now: i64) -> bool {
    if secret.is_empty() {
        return false;
    }
    let mut timestamp = None;
    let mut signatures = Vec::new();
    for part in header.split(',') {
        match part.split_once('=') {
            Some(("t", value)) => timestamp = value.trim().parse::<i64>().ok(),
            Some(("v1", value)) => signatures.extend(hex_bytes(value.trim())),
            _ => {}
        }
    }
    let Some(timestamp) = timestamp else {
        return false;
    };
    if timestamp < now.saturating_sub(SIGNATURE_TOLERANCE_SECONDS) {
        return false;
    }
    signatures.iter().any(|signature| {
        Hmac::<Sha256>::new_from_slice(secret.as_bytes()).is_ok_and(|mut mac| {
            mac.update(timestamp.to_string().as_bytes());
            mac.update(b".");
            mac.update(payload);
            mac.verify_slice(signature).is_ok()
        })
    })
}

/// Django's `WebhookOutcome`, returned to Stripe as the response body.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
enum Outcome {
    Paid,
    AwaitingPayment,
    Failed,
    Expired,
    Refunded,
    PartlyRefunded,
    AccountUpdated,
    Stale,
    NotOurs,
}

#[derive(db::FromRow)]
struct WebhookOrder {
    id: i64,
    event_id: i64,
    buyer_id: Option<i64>,
    status: String,
    stripe_account_id: String,
}

/// Django's `_move`: from the statuses `ORDER_TRANSITIONS` allows into `to`, and not at all if
/// the order moved on since; an order no longer holding unpaid seats forgets the guest's network.
async fn move_order(
    tx: &mut db::AnyTransaction<'_>,
    order_id: i64,
    to: &str,
    changes: &Changes,
) -> laravel::Result<bool> {
    let sources: &[&str] = match to {
        "paid" | "failed" => &["pending", "awaiting_payment"],
        "awaiting_payment" | "expired" => &["pending"],
        "refunded" => &["paid"],
        _ => &[],
    };
    let forget = !matches!(to, "pending" | "awaiting_payment");
    let now = stored(laravel::now().timestamp());
    let Changes {
        payment_intent,
        email,
        paid_at,
        refunded_at,
    } = changes;
    let moved = db::query!(
        tx,
        "UPDATE ticket_order
            SET status = {to}, modification_time = {now},
                stripe_payment_intent_id = COALESCE({payment_intent}, stripe_payment_intent_id),
                email = COALESCE({email}, email),
                paid_at = COALESCE({paid_at}, paid_at),
                refunded_at = COALESCE({refunded_at}, refunded_at),
                guest_client = CASE WHEN {forget} THEN '' ELSE guest_client END
          WHERE id = {order_id} AND status IN ({...sources})"
    )
    .update()
    .await?;
    Ok(moved > 0)
}

#[derive(Default)]
struct Changes {
    payment_intent: Option<String>,
    email: Option<String>,
    paid_at: Option<Stamp>,
    refunded_at: Option<Stamp>,
}

struct CheckoutEvent {
    stage: String,
    session_id: String,
    paid: bool,
    payment_intent: String,
    email: String,
}

/// `laravel::str::random`'s letters and digits: it draws each from these 62 uniformly, and 62
/// is twice the code alphabet, so a drawn character's rank folded onto it keeps every letter
/// equally likely at every position.
const RANDOM_ALPHABET: &[u8] = b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

/// Django's `_ticket_code`: `secrets.choice` over the alphabet for each position.
fn ticket_code() -> String {
    laravel::str::random(CODE_LENGTH)
        .bytes()
        .filter_map(|drawn| {
            let rank = RANDOM_ALPHABET.iter().position(|known| *known == drawn)?;
            let index = rank.checked_rem(CODE_ALPHABET.len())?;
            CODE_ALPHABET.get(index).map(|letter| char::from(*letter))
        })
        .collect()
}

/// Django's `_paid`: the order is paid and its tickets issued, one per seat.
async fn paid(
    tx: &mut db::AnyTransaction<'_>,
    order: &WebhookOrder,
    event: &CheckoutEvent,
) -> laravel::Result<Outcome> {
    let now = stored(laravel::now().timestamp());
    let changes = Changes {
        payment_intent: Some(event.payment_intent.clone()),
        email: (!event.email.is_empty()).then(|| event.email.clone()),
        paid_at: Some(now.clone()),
        refunded_at: None,
    };
    if !move_order(tx, order.id, "paid", &changes).await? {
        if matches!(order.status.as_str(), "expired" | "failed") {
            // NOTE: Django's `_refund_late`: Stripe took money for an order given up on, whose
            // seats may be gone, so nothing is issued and the money goes straight back. The call
            // is a job that runs once this commits, never inside the write.
            jobs::dispatch(&Job::StripeRefund {
                account_id: order.stripe_account_id.clone(),
                payment_intent_id: event.payment_intent.clone(),
            })
            .await?;
            tracing::warn!(
                event_id = order.event_id,
                order_id = order.id,
                status = order.status,
                "ticket order paid after it was given up on, refund queued"
            );
            return Ok(Outcome::Refunded);
        }
        return Ok(Outcome::Stale);
    }
    let order_id = order.id;
    let lines: Vec<(i64, i64)> = db::query!(
        tx,
        "SELECT ticket_type_id, quantity FROM ticket_order_line WHERE order_id = {order_id} ORDER BY id"
    )
    .select_as::<(i64, i64)>()
    .await?;
    let holder = order.buyer_id;
    let mut issued = 0_i64;
    for (ticket_type_id, quantity) in lines {
        for _ in 0..quantity {
            let code = ticket_code();
            db::query!(
                tx,
                "INSERT INTO ticket (code, creation_time, holder_id, order_id, ticket_type_id)
                 VALUES ({code}, {now}, {holder}, {order_id}, {ticket_type_id})"
            )
            .insert()
            .await?;
            issued = issued.saturating_add(1);
        }
    }
    tracing::info!(
        event_id = order.event_id,
        order_id,
        tickets = issued,
        "ticket order paid"
    );
    Ok(Outcome::Paid)
}

#[derive(db::FromRow)]
struct LinkOrder {
    reference: String,
    email: String,
    buyer_id: Option<i64>,
    event_slug: String,
    event_name: String,
    domain: String,
}

#[derive(db::FromRow)]
struct Reader {
    email: String,
    email_verified: bool,
    language: String,
}

/// Django's `TicketCheckoutService._send_link` and `DjangoTicketMailer.send_order_link`: the
/// order page's link, queued in the webhook's transaction so it goes once the order has moved.
/// An account is mailed at its proven address; a guest at the one the order was bought with.
async fn send_link(tx: &mut db::AnyTransaction<'_>, order_id: i64, typed: &str, paid: bool) -> laravel::Result<()> {
    let Some(order): Option<LinkOrder> = db::query!(
        tx,
        "SELECT o.reference AS reference, o.email AS email, o.buyer_id AS buyer_id, e.slug AS event_slug,
                e.name AS event_name, COALESCE(site.domain, '') AS domain
           FROM ticket_order o JOIN event e ON e.id = o.event_id JOIN sphere sp ON sp.id = e.sphere_id
           LEFT JOIN django_site site ON site.id = sp.site_id
          WHERE o.id = {order_id}"
    )
    .select_one_as()
    .await?
    else {
        return Ok(());
    };
    let address = if typed.is_empty() {
        order.email.clone()
    } else {
        typed.to_owned()
    };
    if address.is_empty() {
        tracing::warn!(order_id, "Ticket order has no email to send it to");
        return Ok(());
    }
    let (to, language) = if let Some(buyer_id) = order.buyer_id {
        let reader: Option<Reader> = db::query!(
            tx,
            "SELECT email, email_verified, language FROM \"user\" WHERE id = {buyer_id}"
        )
        .select_one_as()
        .await?;
        match reader {
            Some(reader) if reader.email_verified && !reader.email.is_empty() => (reader.email, reader.language),
            _ => {
                tracing::info!(order_id, "Ticket order mail skipped, no proven address");
                return Ok(());
            }
        }
    } else {
        let language = db::query!(
            tx,
            "SELECT language FROM \"user\" WHERE email = {address} ORDER BY id LIMIT 1"
        )
        .scalar::<String>()
        .await?
        .unwrap_or_default();
        (address, language)
    };
    let locale = if language == "en" { Locale::En } else { Locale::Pl };
    let scheme = if order.domain.contains("localhost") {
        "http"
    } else {
        "https"
    };
    let url = format!(
        "{scheme}://{}/event/{}/tickets/orders/{}/",
        order.domain, order.event_slug, order.reference
    );
    let mut lines = vec![
        if paid {
            locale.t("Thank you for your order. Your tickets and their QR codes are here:")
        } else {
            locale.t("Thank you for your order. Your tickets appear on this page as soon as the payment reaches us:")
        },
        url,
    ];
    if order.buyer_id.is_none() {
        lines.push(locale.t("Anyone with this link can see the tickets, so keep it to yourself."));
        lines.push(
            locale.t("To keep them in your Zagrajmy account, open the link and sign in or create an account there."),
        );
    }
    let subject = locale
        .t("Your tickets for %(event)s")
        .replace("%(event)s", &order.event_name);
    jobs::dispatch(&Job::Mail(Mail::new(to, subject, lines.join("\n\n")))).await?;
    tracing::info!(order_id, "Ticket order mail queued");
    Ok(())
}

async fn checkout(tx: &mut db::AnyTransaction<'_>, event: &CheckoutEvent) -> laravel::Result<Outcome> {
    let session_id = &event.session_id;
    if session_id.is_empty() {
        return Ok(Outcome::NotOurs);
    }
    let order: Option<WebhookOrder> = db::query!(
        tx,
        "SELECT id, event_id, buyer_id, status, stripe_account_id FROM ticket_order
          WHERE stripe_checkout_session_id = {session_id}"
    )
    .select_one_as()
    .await?;
    let Some(order) = order else {
        return Ok(Outcome::NotOurs);
    };
    let settle = async |held: &mut db::AnyTransaction<'_>, to: &str, outcome: Outcome, changes: Changes| {
        Ok::<_, laravel::Error>(if move_order(held, order.id, to, &changes).await? {
            outcome
        } else {
            Outcome::Stale
        })
    };
    match event.stage.as_str() {
        "checkout.session.completed" if !event.paid => {
            let changes = Changes {
                payment_intent: Some(event.payment_intent.clone()),
                email: (!event.email.is_empty()).then(|| event.email.clone()),
                ..Changes::default()
            };
            let outcome = settle(tx, "awaiting_payment", Outcome::AwaitingPayment, changes).await?;
            if outcome == Outcome::AwaitingPayment {
                send_link(tx, order.id, &event.email, false).await?;
            }
            Ok(outcome)
        }
        "checkout.session.completed" | "checkout.session.async_payment_succeeded" => {
            let outcome = paid(tx, &order, event).await?;
            if outcome == Outcome::Paid {
                send_link(tx, order.id, &event.email, true).await?;
            }
            Ok(outcome)
        }
        "checkout.session.async_payment_failed" => settle(tx, "failed", Outcome::Failed, Changes::default()).await,
        _ => settle(tx, "expired", Outcome::Expired, Changes::default()).await,
    }
}

async fn refunded(tx: &mut db::AnyTransaction<'_>, charge: &serde_json::Value) -> laravel::Result<Outcome> {
    let payment_intent = id_of(charge.get("payment_intent"));
    if payment_intent.is_empty() {
        return Ok(Outcome::NotOurs);
    }
    let order: Option<i64> = db::query!(
        tx,
        "SELECT id FROM ticket_order WHERE stripe_payment_intent_id = {payment_intent}"
    )
    .scalar::<i64>()
    .await?;
    let Some(order_id) = order else {
        return Ok(Outcome::NotOurs);
    };
    if !flag_of(charge, "refunded") {
        tracing::info!(order_id, "ticket order refunded in part");
        return Ok(Outcome::PartlyRefunded);
    }
    let changes = Changes {
        refunded_at: Some(stored(laravel::now().timestamp())),
        ..Changes::default()
    };
    Ok(if move_order(tx, order_id, "refunded", &changes).await? {
        tracing::info!(order_id, "ticket order refunded");
        Outcome::Refunded
    } else {
        Outcome::Stale
    })
}

async fn account_updated(
    tx: &mut db::AnyTransaction<'_>,
    envelope_account: Option<&str>,
    account: &serde_json::Value,
) -> laravel::Result<Outcome> {
    let account_id = envelope_account
        .filter(|id| !id.is_empty())
        .unwrap_or_else(|| text_of(account, "id"));
    let (details, charges, payouts) = (
        flag_of(account, "details_submitted"),
        flag_of(account, "charges_enabled"),
        flag_of(account, "payouts_enabled"),
    );
    let now = stored(laravel::now().timestamp());
    let known = db::query!(
        tx,
        "UPDATE payout_account SET details_submitted = {details}, charges_enabled = {charges},
                payouts_enabled = {payouts}, modification_time = {now}
          WHERE stripe_account_id = {account_id}"
    )
    .update()
    .await?;
    Ok(if known > 0 {
        Outcome::AccountUpdated
    } else {
        Outcome::NotOurs
    })
}

fn refused() -> Response {
    (
        StatusCode::BAD_REQUEST,
        Json(serde_json::json!({ "error": "Invalid signature or payload." })),
    )
        .into_response()
}

/// Stripe Connect's webhook: signed, applied in one transaction, answered with its outcome.
pub(crate) async fn webhook(request: Request) -> laravel::Result<Response> {
    let payload = request.content().map_or_default(|bytes| bytes.to_vec());
    let header = request.header("stripe-signature").unwrap_or_default();
    let secret = crate::tickets::Stripe::from_config().connect_webhook_secret;
    if !signed(&payload, header, &secret, laravel::now().timestamp().as_second()) {
        tracing::warn!("Stripe connect webhook refused: bad signature");
        return Ok(refused());
    }
    let Ok(envelope) = serde_json::from_slice::<Envelope>(&payload) else {
        tracing::warn!("Stripe connect webhook refused: bad payload");
        return Ok(refused());
    };
    let object = envelope.data.object;
    let kind = envelope.kind;
    let account = envelope.account;
    let outcome = write::transaction(async |tx| match kind.as_str() {
        "checkout.session.completed"
        | "checkout.session.async_payment_succeeded"
        | "checkout.session.async_payment_failed"
        | "checkout.session.expired" => {
            if text_of(&object, "mode") != "payment" {
                return Ok(Outcome::NotOurs);
            }
            let email = object
                .get("customer_details")
                .map_or_default(|details| text_of(details, "email"));
            let event = CheckoutEvent {
                stage: kind.clone(),
                session_id: text_of(&object, "id").to_owned(),
                paid: matches!(text_of(&object, "payment_status"), "paid" | "no_payment_required"),
                payment_intent: id_of(object.get("payment_intent")),
                email: if email.len() <= EMAIL_MAX_LENGTH {
                    email.to_owned()
                } else {
                    String::new()
                },
            };
            checkout(tx, &event).await
        }
        "charge.refunded" => refunded(tx, &object).await,
        "account.updated" => account_updated(tx, account.as_deref(), &object).await,
        _ => Ok(Outcome::NotOurs),
    })
    .await?;
    tracing::info!(?outcome, "Stripe connect webhook");
    Ok(Json(serde_json::json!({ "outcome": outcome })).into_response())
}

/// Django's `OrderPageState`.
#[derive(Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
enum OrderPageState {
    Paid,
    Confirming,
    ConfirmationLate,
    AwaitingTransfer,
    Refunded,
    NotCompleted,
}

#[derive(db::FromRow)]
struct OrderFound {
    id: i64,
    reference: String,
    event_id: i64,
    buyer_id: Option<i64>,
    email: String,
    status: String,
    currency: String,
    total: i64,
    hold_until: Stamp,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct IssuedTicket {
    code: String,
    type_name: String,
    // The QR image as Django's `qr_data_url` draws it.
    qr: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct BoughtLine {
    quantity: i64,
    name: String,
    subtotal: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct OrderPage {
    id: i64,
    reference: String,
    event_name: String,
    event_slug: String,
    state: OrderPageState,
    is_guest: bool,
    claimable: bool,
    email: String,
    signed_in: bool,
    tickets: Vec<IssuedTicket>,
    lines: Vec<BoughtLine>,
    total: String,
    sign_in_url: String,
    sign_up_url: String,
}

fn page_state(order: &OrderFound, now: &Stamp) -> OrderPageState {
    match order.status.as_str() {
        "paid" => OrderPageState::Paid,
        "pending" if order.hold_until.as_str() > now => OrderPageState::Confirming,
        "pending" => OrderPageState::ConfirmationLate,
        "awaiting_payment" => OrderPageState::AwaitingTransfer,
        "refunded" => OrderPageState::Refunded,
        _ => OrderPageState::NotCompleted,
    }
}

/// Django's `qr_svg(code, scale=5)` as a data URL.
pub(crate) fn qr_data_url(code: &str) -> String {
    use base64::Engine;
    use qrcode::render::svg;
    qrcode::QrCode::new(code.as_bytes()).map_or_default(|qr| {
        let image = qr
            .render::<svg::Color<'_>>()
            .module_dimensions(5, 5)
            .dark_color(svg::Color("#000000"))
            .light_color(svg::Color("#ffffff"))
            .build();
        let svg = image.find("<svg").and_then(|at| image.get(at..)).unwrap_or_default();
        format!(
            "data:image/svg+xml;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(svg)
        )
    })
}

/// Django's `_sign_in_url`: slashes left as they are, so analytics redaction finds the reference.
fn sign_in_url(next: &str, signup: bool) -> String {
    let encoded: String = next
        .chars()
        .map(|character| match character {
            'A'..='Z' | 'a'..='z' | '0'..='9' | '-' | '_' | '.' | '~' | '/' => character.to_string(),
            other => other.to_string().bytes().fold(String::new(), |mut escaped, byte| {
                escaped.push('%');
                escaped.extend(char::from_digit(u32::from(byte >> 4), 16).map(|digit| digit.to_ascii_uppercase()));
                escaped.extend(char::from_digit(u32::from(byte & 0xF), 16).map(|digit| digit.to_ascii_uppercase()));
                escaped
            }),
        })
        .collect();
    let hint = if signup { "&screen_hint=signup" } else { "" };
    format!("/crowd/auth0/do/login?next={encoded}{hint}")
}

#[derive(db::FromRow)]
struct OrderEvent {
    id: i64,
    name: String,
    slug: String,
    publication_time: Option<Stamp>,
    visibility: String,
}

/// Django's `read_public_event`: the sphere's event, published or unlisted, or any of its
/// events for whoever manages the sphere.
async fn public_event(context: &Context, slug: &str) -> laravel::Result<OrderEvent> {
    let sphere_id = context.sphere.id;
    let event: OrderEvent = db::query!(
        "SELECT id, name, slug, publication_time, visibility FROM event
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

#[derive(db::FromRow)]
struct Abandoned {
    id: i64,
    event_id: i64,
    buyer_id: Option<i64>,
    status: String,
    stripe_account_id: String,
    stripe_checkout_session_id: String,
}

/// Django's `EventTicketOrderCancelActionView` and `abandon_checkout`: Stripe's "back" link. The
/// buyer left Checkout, so its session is expired and the seats freed now, for an unpaid order
/// of this event its viewer may see, found by the secret reference in the link.
pub(crate) async fn cancel(
    Params((slug, reference)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let event = public_event(&context, &slug).await?;
    let tickets_url = format!("/event/{}/tickets/", event.slug);
    let viewer_id = context.viewer.as_ref().map(|viewer| viewer.id);
    let found: Option<Abandoned> = db::query!(
        "SELECT id, event_id, buyer_id, status, stripe_account_id, stripe_checkout_session_id
           FROM ticket_order WHERE reference = {reference}"
    )
    .select_one_as()
    .await?;
    let Some(order) =
        found.filter(|order| order.event_id == event.id && (order.buyer_id.is_none() || order.buyer_id == viewer_id))
    else {
        if viewer_id.is_none() {
            return Ok(Redirect::to(tickets_url).into_response());
        }
        return Err(laravel::abort(404));
    };
    let order_url = format!("/event/{}/tickets/orders/{reference}/", event.slug);
    if order.status != "pending" {
        return Ok(Redirect::to(order_url).into_response());
    }
    let t = |msgid: &str| context.locale.t(msgid);
    if !order.stripe_checkout_session_id.is_empty()
        && crate::stripe::expire_checkout(&order.stripe_account_id, &order.stripe_checkout_session_id)
            .await
            .is_err()
    {
        // NOTE: completed in another tab, or Stripe is down: its webhook settles the order,
        // and the hold frees the seats meanwhile.
        tracing::warn!(order_id = order.id, "ticket checkout not expired");
        inertia::flash(
            "warning",
            t(
                "Stripe didn't confirm the cancellation. If you didn't pay, the tickets go back on sale within the hour.",
            ),
        )?;
        return Ok(Redirect::to(tickets_url).into_response());
    }
    let order_id = order.id;
    let expired = write::transaction(async |tx| move_order(tx, order_id, "expired", &Changes::default()).await).await?;
    tracing::info!(order_id, expired, "ticket checkout abandoned");
    if !expired {
        return Ok(Redirect::to(order_url).into_response());
    }
    inertia::flash("info", t("Checkout cancelled. Nothing was charged."))?;
    Ok(Redirect::to(tickets_url).into_response())
}

/// The order's issued tickets (code, type) and its lines (quantity, unit price, type).
async fn order_contents(order_id: i64) -> laravel::Result<(Vec<(String, String)>, Vec<(i64, i64, String)>)> {
    let tickets: Vec<(String, String)> = db::query!(
        "SELECT t.code, y.name FROM ticket t JOIN ticket_type y ON y.id = t.ticket_type_id
          WHERE t.order_id = {order_id} ORDER BY t.id"
    )
    .select_as::<(String, String)>()
    .await?;
    let lines: Vec<(i64, i64, String)> = db::query!(
        "SELECT l.quantity, l.unit_price, y.name FROM ticket_order_line l
           JOIN ticket_type y ON y.id = l.ticket_type_id
          WHERE l.order_id = {order_id} ORDER BY l.id"
    )
    .select_as::<(i64, i64, String)>()
    .await?;
    Ok((tickets, lines))
}

/// The buyer's order: confirming, paid with its tickets, or not completed. A guest's order is
/// its link's; a claimed one is its holder's alone.
pub(crate) async fn show(
    Params((slug, reference)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let event = public_event(&context, &slug).await?;
    let now = context.now_stored();
    let viewer_id = context.viewer.as_ref().map(|viewer| viewer.id);
    let found: Option<OrderFound> = db::query!(
        "SELECT id, reference, event_id, buyer_id, email, status, currency, total, hold_until
           FROM ticket_order WHERE reference = {reference}"
    )
    .select_one_as()
    .await?;
    let order =
        found.filter(|order| order.event_id == event.id && (order.buyer_id.is_none() || order.buyer_id == viewer_id));
    let Some(order) = order else {
        if viewer_id.is_none() {
            // Claimed into an account: its holder signs in to see it.
            return Ok(Redirect::to(sign_in_url(&context.path, false)).into_response());
        }
        return Err(laravel::abort(404));
    };
    let (tickets, lines) = order_contents(order.id).await?;
    let locale = context.locale;
    let state = page_state(&order, &now);
    let is_guest = order.buyer_id.is_none();
    let claimable =
        is_guest && !order.email.is_empty() && !matches!(order.status.as_str(), "expired" | "failed" | "refunded");
    let page = OrderPage {
        id: order.id,
        event_name: event.name.clone(),
        event_slug: event.slug,
        state,
        is_guest,
        claimable,
        signed_in: viewer_id.is_some(),
        tickets: tickets
            .into_iter()
            .map(|(code, type_name)| IssuedTicket {
                qr: qr_data_url(&code),
                code,
                type_name,
            })
            .collect(),
        lines: lines
            .into_iter()
            .map(|(quantity, unit_price, name)| BoughtLine {
                subtotal: money(quantity.saturating_mul(unit_price), &order.currency, locale),
                quantity,
                name,
            })
            .collect(),
        total: money(order.total, &order.currency, locale),
        sign_in_url: sign_in_url(&context.path, false),
        sign_up_url: sign_in_url(&context.path, true),
        reference: order.reference,
        email: order.email,
    };
    set_title(&context, &format!("{} • {}", locale.t("Your order"), event.name), true);
    let shell = shell(&context).await?;
    Ok(inertia::render("TicketOrder", props! { shell, page }).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 31 letters at 400 draws each: a fair letter lands within ±7 standard deviations.
    #[test]
    fn every_position_of_a_ticket_code_is_uniform_over_the_alphabet() {
        const PER_LETTER: usize = 400;
        let draws = CODE_ALPHABET.len().saturating_mul(PER_LETTER);
        let mut counts = vec![vec![0_usize; CODE_ALPHABET.len()]; CODE_LENGTH];
        for _ in 0..draws {
            let code = ticket_code();
            assert_eq!(code.len(), CODE_LENGTH);
            for (position, letter) in code.bytes().enumerate() {
                let index = CODE_ALPHABET.iter().position(|known| *known == letter);
                let cell = index.and_then(|index| counts.get_mut(position)?.get_mut(index));
                assert!(cell.is_some(), "{code} holds a letter outside the alphabet");
                if let Some(cell) = cell {
                    *cell = cell.saturating_add(1);
                }
            }
        }
        for (position, letters) in counts.iter().enumerate() {
            for (index, count) in letters.iter().enumerate() {
                assert!(
                    (260..=540).contains(count),
                    "position {position} drew {} {count} times in {draws}",
                    char::from(CODE_ALPHABET.get(index).copied().unwrap_or_default())
                );
            }
        }
    }
}
