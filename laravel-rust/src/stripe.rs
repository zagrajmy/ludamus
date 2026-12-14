//! Stripe, the payment provider (Django's `links/payment_api/stripe.py`): the calls the sphere's
//! payouts account, its plan's billing portal and a buyer's abandoned checkout make. Each is one
//! form-encoded request with the secret key, answered within Django's 20 seconds.
//!
//! Without `STRIPE_SECRET_KEY` every call is refused, as Django's `_require` refuses it.

use laravel::http::client;
use laravel::time::ToSpan;
use serde_json::Value;

const STRIPE_API: &str = "https://api.stripe.com/v1";
/// Django's `_TIMEOUT_SECONDS`.
const TIMEOUT_SECONDS: i64 = 20;

/// Django's `PaymentProviderError`: Stripe is not configured, did not answer, or refused.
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

/// Django's `enabled`: a secret key is configured.
pub(crate) fn enabled() -> bool {
    !crate::tickets::Stripe::from_config().secret_key.is_empty()
}

fn secret_key() -> Result<String, ProviderError> {
    let key = crate::tickets::Stripe::from_config().secret_key;
    if key.is_empty() {
        return Err(ProviderError("Stripe is not configured on this deployment.".to_owned()));
    }
    Ok(key)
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
) -> Result<Value, ProviderError> {
    let key = secret_key()?;
    let url = format!("{STRIPE_API}{path}");
    let mut request = if method == "GET" {
        client::get(url)
    } else {
        client::post(url).form(form.to_vec())
    };
    request = request
        .timeout(TIMEOUT_SECONDS.seconds())
        .header("authorization", format!("Bearer {key}"));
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
    let body: Value = serde_json::from_str(&answer.text()).unwrap_or(Value::Null);
    if !(200..300).contains(&status) {
        let message = body
            .pointer("/error/message")
            .and_then(Value::as_str)
            .map_or_else(|| format!("Stripe answered {status}"), str::to_owned);
        return Err(failed(message));
    }
    Ok(body)
}

fn text(body: &Value, key: &str) -> String {
    body.get(key).and_then(Value::as_str).unwrap_or_default().to_owned()
}

fn flag(body: &Value, key: &str) -> bool {
    body.get(key).and_then(Value::as_bool).unwrap_or(false)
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
    let path = format!("/accounts/{}", crate::google::quote(account_id));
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

/// Django's `StripeConnect.expire_checkout`: the buyer left Checkout, so its session closes.
pub(crate) async fn expire_checkout(account_id: &str, session_id: &str) -> Result<(), ProviderError> {
    let path = format!("/checkout/sessions/{}/expire", crate::google::quote(session_id));
    call(
        "checkout expire",
        "POST",
        &path,
        &[],
        Options {
            account: Some(account_id),
            ..Options::default()
        },
    )
    .await?;
    Ok(())
}

/// Django's `StripeConnect.refund_once`: the payment goes back in full, Zagrajmy's fee with it,
/// under an idempotency key, so a refund that went through but timed out replays as done.
pub(crate) async fn refund_once(account_id: &str, payment_intent_id: &str) -> Result<(), ProviderError> {
    let namespace = crate::deployment::settings().root_domain;
    call(
        "refund",
        "POST",
        "/refunds",
        &[
            ("payment_intent", payment_intent_id),
            ("refund_application_fee", "true"),
        ],
        Options {
            account: Some(account_id),
            idempotency_key: Some(format!("{namespace}-refund-{payment_intent_id}")),
        },
    )
    .await?;
    Ok(())
}
