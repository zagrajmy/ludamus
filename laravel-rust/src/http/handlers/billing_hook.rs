//! Django's Stripe billing webhook (`StripeBillingEndpointView` and `PlanService.handle_webhook`):
//! Zagrajmy's own account tells a sphere's plan that its subscription changed.
//!
//! Stripe does not deliver events in order, so an event only says which subscription changed.
//! What it is now is read back from Stripe while the plan's row is locked, so concurrent
//! deliveries write in the order they read and the last one writes the latest state. A deal paid
//! by transfer (`source = 'manual'`) is the maintainer's, and a webhook leaves it be.

use laravel::db;
use laravel::http::{Json, StatusCode};
use laravel::prelude::*;
use serde::Serialize;

use crate::http::context::stored;
use crate::http::handlers::ticket_orders::{Envelope, id_of, signed, text_of};
use crate::stripe::{ProviderError, SubscriptionState};
use crate::write;

/// Django's `_SUBSCRIPTION_EVENTS`.
const SUBSCRIPTION_EVENTS: [&str; 3] = [
    "customer.subscription.created",
    "customer.subscription.updated",
    "customer.subscription.deleted",
];

/// The part of Django's `WebhookOutcome` a plan's delivery can end in.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
enum Outcome {
    Subscribed,
    Renewed,
    Ended,
    Stale,
    NotOurs,
}

#[derive(db::FromRow)]
struct PlanRow {
    sphere_id: i64,
    source: String,
    stripe_subscription_id: String,
}

fn answer(status: StatusCode, error: &str) -> Response {
    (status, Json(serde_json::json!({ "error": error }))).into_response()
}

/// Django's `SpherePlanRepository.lock_by_customer`.
async fn lock_by_customer(tx: &mut db::AnyTransaction<'_>, customer_id: &str) -> laravel::Result<Option<PlanRow>> {
    if customer_id.is_empty() {
        return Ok(None);
    }
    if tx.driver() == db::Driver::Postgres {
        return db::query!(
            tx,
            "SELECT sphere_id, source, stripe_subscription_id FROM sphere_plan
              WHERE stripe_customer_id = {customer_id} ORDER BY id LIMIT 1 FOR UPDATE"
        )
        .select_one_as()
        .await;
    }
    db::query!(
        tx,
        "SELECT sphere_id, source, stripe_subscription_id FROM sphere_plan
          WHERE stripe_customer_id = {customer_id} ORDER BY id LIMIT 1"
    )
    .select_one_as()
    .await
}

/// Django's `PlanService._record`: a live subscription is the deal's, dated by its period when
/// Stripe names one; the one on record ending ends the deal now, or when its period did.
async fn record(
    tx: &mut db::AnyTransaction<'_>,
    plan: &PlanRow,
    subscription_id: &str,
    state: &SubscriptionState,
) -> laravel::Result<Outcome> {
    let on_record = plan.stripe_subscription_id == subscription_id;
    let now = laravel::now().timestamp();
    let modified = stored(now);
    let sphere_id = plan.sphere_id;
    if state.live {
        // NOTE: without a period Stripe says nothing of the end; an unset date would read as an
        // open-ended deal, so the one on record stays.
        let paid_until = state.paid_until.map(stored);
        db::query!(
            tx,
            "UPDATE sphere_plan SET stripe_subscription_id = {subscription_id},
                    paid_until = COALESCE({paid_until}, paid_until), modification_time = {modified}
              WHERE sphere_id = {sphere_id}"
        )
        .update()
        .await?;
        crate::note!(sphere_id, paid_until = ?state.paid_until, "deal paid");
        return Ok(if on_record {
            Outcome::Renewed
        } else {
            Outcome::Subscribed
        });
    }
    if !on_record {
        return Ok(Outcome::Stale);
    }
    let ended = stored(state.paid_until.map_or(now, |until| until.min(now)));
    db::query!(
        tx,
        "UPDATE sphere_plan SET paid_until = {ended}, modification_time = {modified}
          WHERE sphere_id = {sphere_id}"
    )
    .update()
    .await?;
    crate::note!(sphere_id, "deal ended");
    Ok(Outcome::Ended)
}

/// Django's `PlanService._sync`, under the plan's lock.
async fn sync(
    tx: &mut db::AnyTransaction<'_>,
    customer_id: &str,
    subscription_id: &str,
) -> laravel::Result<Result<Outcome, ProviderError>> {
    let Some(plan) = lock_by_customer(tx, customer_id).await? else {
        return Ok(Ok(Outcome::NotOurs));
    };
    if plan.source == "manual" {
        return Ok(Ok(Outcome::Stale));
    }
    // SAFETY: read under the lock, so a delivery that read an older state cannot commit after one
    // that read a newer state.
    let state = match crate::stripe::read_subscription(subscription_id).await {
        Ok(state) => state,
        Err(error) => return Ok(Err(error)),
    };
    Ok(Ok(record(tx, &plan, subscription_id, &state).await?))
}

/// Stripe billing's webhook: signed with its own secret, applied under the plan's lock,
/// answered with its outcome; Stripe unreachable asks it to retry.
pub(crate) async fn webhook(request: Request) -> laravel::Result<Response> {
    crate::wide_event::annotate(&request, "money", true);
    let payload = request.content().map_or_default(|bytes| bytes.to_vec());
    let header = request.header("stripe-signature").unwrap_or_default();
    let secret = crate::stripe::Stripe::from_config().billing_webhook_secret;
    let envelope = signed(&payload, header, &secret, laravel::now().timestamp().as_second())
        .then(|| serde_json::from_slice::<Envelope>(&payload).ok())
        .flatten();
    let Some(envelope) = envelope else {
        tracing::warn!("Stripe billing webhook refused: bad signature or payload");
        crate::wide_event::annotate(&request, "refused", true);
        return Ok(answer(StatusCode::BAD_REQUEST, "Invalid signature or payload."));
    };
    if !SUBSCRIPTION_EVENTS.contains(&envelope.kind.as_str()) {
        crate::note!(outcome = ?Outcome::NotOurs, "Stripe billing webhook");
        return Ok(Json(serde_json::json!({ "outcome": Outcome::NotOurs })).into_response());
    }
    let object = envelope.data.object;
    let subscription_id = text_of(&object, "id").to_owned();
    let customer_id = id_of(object.get("customer"));
    crate::wide_event::annotate(&request, "subscription_id", subscription_id.clone());
    let synced = write::transaction(async |tx| sync(tx, &customer_id, &subscription_id).await).await?;
    match synced {
        Ok(outcome) => {
            crate::note!(?outcome, "Stripe billing webhook");
            Ok(Json(serde_json::json!({ "outcome": outcome })).into_response())
        }
        Err(error) => {
            tracing::warn!(%error, "Stripe billing webhook deferred");
            Ok(answer(
                StatusCode::SERVICE_UNAVAILABLE,
                "Stripe could not be reached; retry later.",
            ))
        }
    }
}
