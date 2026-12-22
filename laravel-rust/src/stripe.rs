//! Django's `links.payment_api.stripe.StripeConnect`: the calls made on an organizer's connected
//! account (Checkout, its expiry, refunds), sent the way Django's Stripe SDK sends them: the same
//! form fields in the same order, the account in `Stripe-Account`, the SDK's pinned API version,
//! and an idempotency key on every POST (`tests/fixtures/stripe_django_requests.json` holds
//! what Django sends for one order).
//!
//! It also makes the platform's own calls: the sphere's payouts account and its onboarding, the
//! plan's billing portal, and the subscription a billing webhook reads back.
//!
//! Unconfigured (no `STRIPE_SECRET_KEY`) every call is refused, as Django's `_require` does.

use laravel::config::Section;
use laravel::http::client;
use laravel::prelude::*;

use crate::percent;
use crate::stamp::Stamp;

/// The Stripe settings Django's payment client and its webhooks read.
#[derive(Clone, Section)]
pub(crate) struct Stripe {
    #[env("STRIPE_SECRET_KEY")]
    pub(crate) secret_key: String,
    #[env("STRIPE_CONNECT_WEBHOOK_SECRET")]
    pub(crate) connect_webhook_secret: String,
    #[env("STRIPE_BILLING_WEBHOOK_SECRET")]
    pub(crate) billing_webhook_secret: String,
}

impl Stripe {
    pub(crate) fn from_config() -> Self {
        laravel::config().section::<Self>().clone()
    }
}

const API: &str = "https://api.stripe.com/v1";
/// The API version Django's SDK (stripe-python 17.1.0) pins on every request.
const API_VERSION: &str = "2026-11-18.endive";
/// Django's `_TIMEOUT_SECONDS`: under the SDK's 80 s, since a refund holds its order's row lock
/// while it waits.
const TIMEOUT_SECONDS: i64 = 20;

/// Django's payment client is configured with a Stripe key; without one nothing is sold.
pub(crate) fn enabled() -> bool {
    !Stripe::from_config().secret_key.is_empty()
}

/// Django's `PaymentProviderError`: Stripe unconfigured, unreachable, or refusing the call.
#[derive(Debug)]
pub(crate) struct ProviderError(pub(crate) String);

impl std::fmt::Display for ProviderError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

/// Django's `AccountState`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct AccountState {
    pub(crate) details_submitted: bool,
    pub(crate) charges_enabled: bool,
    pub(crate) payouts_enabled: bool,
}

/// Who a call acts for and how Stripe may replay it.
#[derive(Default)]
struct Options<'a> {
    account: Option<&'a str>,
    idempotency_key: Option<String>,
}

/// Django's `_call`: one request, any failure read as a `PaymentProviderError`.
async fn call(
    what: &str,
    method: &str,
    path: &str,
    form: &[(&str, &str)],
    options: Options<'_>,
) -> Result<serde_json::Value, ProviderError> {
    let key = Stripe::from_config().secret_key;
    if key.is_empty() {
        return Err(ProviderError("Stripe is not configured on this deployment.".to_owned()));
    }
    let url = format!("{API}{path}");
    let mut request = if method == "GET" {
        client::get(url)
    } else {
        client::post(url).form(form.to_vec())
    };
    request = request
        .timeout(TIMEOUT_SECONDS.seconds())
        .header("authorization", format!("Bearer {key}"))
        .header("stripe-version", API_VERSION);
    if let Some(account) = options.account {
        request = request.header("stripe-account", account);
    }
    if let Some(idempotency_key) = options.idempotency_key {
        request = request.header("idempotency-key", idempotency_key);
    }
    let failed = |reason: String| {
        tracing::warn!(what, reason = %reason, "stripe call failed");
        ProviderError(reason)
    };
    let answer = request.await.map_err(|error| failed(error.to_string()))?;
    let status = answer.status().as_u16();
    let body: serde_json::Value = serde_json::from_str(&answer.text()).unwrap_or(serde_json::Value::Null);
    if !(200..300).contains(&status) {
        let message = body
            .pointer("/error/message")
            .and_then(serde_json::Value::as_str)
            .map_or_else(|| format!("Stripe answered {status}"), str::to_owned);
        return Err(failed(message));
    }
    Ok(body)
}

fn text(body: &serde_json::Value, key: &str) -> String {
    body.get(key)
        .and_then(serde_json::Value::as_str)
        .unwrap_or_default()
        .to_owned()
}

fn flag(body: &serde_json::Value, key: &str) -> bool {
    body.get(key).and_then(serde_json::Value::as_bool).unwrap_or(false)
}

/// Django's `StripeConnect.create_account`: a full Stripe account the organizer owns, made once
/// per sphere however many managers click at once.
pub(crate) async fn create_account(sphere_id: i64, email: &str) -> Result<String, ProviderError> {
    let namespace = crate::deployment::settings().root_domain;
    let sphere = sphere_id.to_string();
    let body = call(
        "account create",
        "POST",
        "/accounts",
        &[
            ("email", email),
            ("controller[fees][payer]", "account"),
            ("controller[losses][payments]", "stripe"),
            ("controller[stripe_dashboard][type]", "full"),
            ("metadata[sphere_id]", &sphere),
        ],
        Options {
            idempotency_key: Some(format!("{namespace}-payout-account-{sphere_id}")),
            ..Options::default()
        },
    )
    .await?;
    Ok(text(&body, "id"))
}

/// Django's `StripeConnect.onboarding_url`: an account link Stripe's onboarding opens.
pub(crate) async fn onboarding_url(
    account_id: &str,
    refresh_url: &str,
    return_url: &str,
) -> Result<String, ProviderError> {
    let body = call(
        "account link",
        "POST",
        "/account_links",
        &[
            ("account", account_id),
            ("refresh_url", refresh_url),
            ("return_url", return_url),
            ("type", "account_onboarding"),
        ],
        Options::default(),
    )
    .await?;
    Ok(text(&body, "url"))
}

/// Django's `StripeConnect.read_account`.
pub(crate) async fn read_account(account_id: &str) -> Result<AccountState, ProviderError> {
    let path = format!("/accounts/{}", percent::component(account_id));
    let body = call("account read", "GET", &path, &[], Options::default()).await?;
    Ok(AccountState {
        details_submitted: flag(&body, "details_submitted"),
        charges_enabled: flag(&body, "charges_enabled"),
        payouts_enabled: flag(&body, "payouts_enabled"),
    })
}

/// Django's `StripeBilling.billing_portal_url`: the customer portal of the sphere's plan.
pub(crate) async fn billing_portal_url(customer_id: &str, return_url: &str) -> Result<String, ProviderError> {
    let body = call(
        "billing portal",
        "POST",
        "/billing_portal/sessions",
        &[("customer", customer_id), ("return_url", return_url)],
        Options::default(),
    )
    .await?;
    Ok(text(&body, "url"))
}

/// One POST on a connected account; the answer's JSON, or why there is none.
async fn post(
    path: &str,
    account_id: &str,
    idempotency_key: String,
    form: &[(String, String)],
) -> Result<serde_json::Value, ProviderError> {
    let key = Stripe::from_config().secret_key;
    if key.is_empty() {
        return Err(ProviderError("Stripe is not configured on this deployment.".to_owned()));
    }
    let answer = client::post(format!("{API}{path}"))
        .timeout(TIMEOUT_SECONDS.seconds())
        .header("authorization", format!("Bearer {key}"))
        .header("stripe-account", account_id)
        .header("stripe-version", API_VERSION)
        .header("idempotency-key", idempotency_key)
        .form(form)
        .await
        .map_err(|error| ProviderError(format!("Stripe {path} unreachable: {error}")))?;
    if !answer.successful() {
        return Err(ProviderError(format!(
            "Stripe refused {path}: {}",
            answer.status().as_u16()
        )));
    }
    answer
        .json::<serde_json::Value>()
        .map_err(|error| ProviderError(format!("Stripe {path} answered no JSON: {error}")))
}

/// Subscription states Stripe still bills (Django's `_LIVE_SUBSCRIPTION_STATUSES`): a failed
/// renewal is retried (`past_due`) before the subscription ends.
const LIVE_SUBSCRIPTION_STATUSES: [&str; 3] = ["active", "trialing", "past_due"];

/// Django's `SubscriptionState`: whether Stripe still bills the subscription, and the end of
/// its latest paid period when it names one.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct SubscriptionState {
    pub(crate) live: bool,
    pub(crate) paid_until: Option<laravel::time::Timestamp>,
}

/// Django's `StripeBilling.read_subscription`: what a subscription on Zagrajmy's own account is
/// now, read back because Stripe delivers its events out of order.
pub(crate) async fn read_subscription(subscription_id: &str) -> Result<SubscriptionState, ProviderError> {
    let path = format!("/subscriptions/{}", percent::component(subscription_id));
    let subscription = call("subscription read", "GET", &path, &[], Options::default()).await?;
    let status = subscription
        .pointer("/status")
        .and_then(serde_json::Value::as_str)
        .unwrap_or_default();
    let period_end = subscription
        .pointer("/items/data")
        .and_then(serde_json::Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|item| item.get("current_period_end").and_then(serde_json::Value::as_i64))
        .max();
    Ok(SubscriptionState {
        live: LIVE_SUBSCRIPTION_STATUSES.contains(&status),
        paid_until: period_end.and_then(|seconds| laravel::time::Timestamp::from_second(seconds).ok()),
    })
}

/// The SDK's own key for a POST: random, so only its retries of one call share it.
fn fresh_key() -> String {
    laravel::str::uuid().to_string()
}

/// One line of a Checkout: what the buyer sees, its unit price in minor units, how many.
pub(crate) struct CheckoutLine {
    pub(crate) name: String,
    pub(crate) unit_amount: i64,
    pub(crate) quantity: i64,
}

/// Django's `CheckoutRequest`.
pub(crate) struct CheckoutRequest {
    pub(crate) account_id: String,
    pub(crate) order_id: i64,
    pub(crate) currency: String,
    pub(crate) lines: Vec<CheckoutLine>,
    pub(crate) application_fee: i64,
    pub(crate) customer_email: String,
    pub(crate) success_url: String,
    pub(crate) cancel_url: String,
    pub(crate) expires_at: Stamp,
}

/// The form Django's `create_checkout` sends, field for field and in its order.
pub(crate) fn checkout_form(request: &CheckoutRequest) -> Vec<(String, String)> {
    let reference = request.order_id.to_string();
    let mut form = vec![("mode".to_owned(), "payment".to_owned())];
    for (index, line) in request.lines.iter().enumerate() {
        let item = format!("line_items[{index}]");
        form.push((format!("{item}[quantity]"), line.quantity.to_string()));
        form.push((format!("{item}[price_data][currency]"), request.currency.clone()));
        form.push((format!("{item}[price_data][unit_amount]"), line.unit_amount.to_string()));
        form.push((format!("{item}[price_data][product_data][name]"), line.name.clone()));
    }
    if request.application_fee > 0 {
        form.push((
            "payment_intent_data[application_fee_amount]".to_owned(),
            request.application_fee.to_string(),
        ));
    }
    form.push((
        "payment_intent_data[metadata][ticket_order]".to_owned(),
        reference.clone(),
    ));
    // NOTE: without one, Checkout asks the buyer.
    if !request.customer_email.is_empty() {
        form.push(("customer_email".to_owned(), request.customer_email.clone()));
    }
    form.push(("client_reference_id".to_owned(), reference.clone()));
    form.push(("metadata[ticket_order]".to_owned(), reference));
    form.push(("success_url".to_owned(), request.success_url.clone()));
    form.push(("cancel_url".to_owned(), request.cancel_url.clone()));
    let expires_at = request
        .expires_at
        .timestamp()
        .map_or(0, laravel::time::Timestamp::as_second);
    form.push(("expires_at".to_owned(), expires_at.to_string()));
    form
}

/// Django's `create_checkout`: the Checkout Session's id and the page the buyer pays on.
///
/// # Errors
///
/// [`ProviderError`] when Stripe is unconfigured, unreachable, refuses, or answers without a URL.
pub(crate) async fn create_checkout(request: &CheckoutRequest) -> Result<(String, String), ProviderError> {
    let session = post(
        "/checkout/sessions",
        &request.account_id,
        fresh_key(),
        &checkout_form(request),
    )
    .await?;
    let text = |key: &str| {
        session
            .get(key)
            .and_then(serde_json::Value::as_str)
            .unwrap_or_default()
            .to_owned()
    };
    let (id, url) = (text("id"), text("url"));
    if id.is_empty() || url.is_empty() {
        return Err(ProviderError(
            "Stripe returned a Checkout Session without a URL.".to_owned(),
        ));
    }
    Ok((id, url))
}

/// Django's `expire_checkout`: the buyer left, so the session can no longer be paid.
///
/// # Errors
///
/// [`ProviderError`]; Stripe refuses a session already completed or expired.
pub(crate) async fn expire_checkout(account_id: &str, session_id: &str) -> Result<(), ProviderError> {
    post(
        &format!("/checkout/sessions/{session_id}/expire"),
        account_id,
        fresh_key(),
        &[],
    )
    .await
    .map(drop)
}

fn refund_form(payment_intent_id: &str) -> [(String, String); 2] {
    [
        ("payment_intent".to_owned(), payment_intent_id.to_owned()),
        // A refunded ticket was not sold: Zagrajmy's share goes back to the organizer too.
        ("refund_application_fee".to_owned(), "true".to_owned()),
    ]
}

/// Django's `refund`, the panel's: no fixed key, since Stripe would replay a refused refund for a
/// day; the order's status guard is what stops a second one.
///
/// # Errors
///
/// [`ProviderError`] when Stripe cannot be reached or refuses the refund.
pub(crate) async fn refund(account_id: &str, payment_intent_id: &str) -> Result<(), ProviderError> {
    post("/refunds", account_id, fresh_key(), &refund_form(payment_intent_id))
        .await
        .map(drop)
}

/// Django's `refund_once`: under an idempotency key, so a refund that went through but timed out
/// replays as done when it is tried again.
///
/// # Errors
///
/// Returns an error when Stripe cannot be reached or refuses the refund; the job retries it.
pub(crate) async fn refund_once(account_id: &str, payment_intent_id: &str) -> laravel::Result<()> {
    let namespace = crate::deployment::settings().root_domain;
    post(
        "/refunds",
        account_id,
        format!("{namespace}-refund-{payment_intent_id}"),
        &refund_form(payment_intent_id),
    )
    .await
    .map(drop)
    .map_err(|error| laravel::Error::msg(error.0))
}
