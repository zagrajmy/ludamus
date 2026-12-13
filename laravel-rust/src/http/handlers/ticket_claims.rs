//! Keeping a guest's order in an account (Django's `EventTicketOrderClaimActionView`,
//! `EventTicketOrderClaimConfirmPageView` and `TicketSalesService.claim_order`).
//!
//! An account that proved the order's address takes it at once; any other account is sent a
//! link at that address, Django-signed under Django's salt, so either app opens it. Every
//! write names the order by its secret reference, scoped to the event and to an order that
//! is still a guest's or already the viewer's.

use crate::write;
use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::mail::{self, Mailable, Message};
use laravel::prelude::*;
use laravel::time::SignedDuration;
use serde::Serialize;
use ts_rs::TS;

use crate::django_session::{self, Django};
use crate::http::context::{Context, Locale, Viewer, stored};
use crate::http::shell::{display_name, encode_next, set_title, shell};
use crate::stamp::Stamp;

/// Django's `SIGNING_SALT` in `links/order_claim_tokens.py`.
const SALT: &str = "ludamus.ticket-order-claim";
/// Django's `ORDER_CLAIM_LINK_MAX_AGE`, in hours.
const LINK_HOURS: i64 = 24;
/// Django's `CLAIM_MAIL_INTERVAL`, in minutes.
const MAIL_INTERVAL_MINUTES: i64 = 10;
/// Django's `LOGIN_URL`.
const LOGIN_URL: &str = "/crowd/login-required/";

#[derive(db::FromRow)]
struct ClaimEvent {
    id: i64,
    name: String,
    slug: String,
    publication_time: Option<Stamp>,
    visibility: String,
}

#[derive(db::FromRow)]
struct ClaimOrder {
    id: i64,
    buyer_id: Option<i64>,
    email: String,
    status: String,
}

/// Django's `read_public_event`: published, unlisted, or the viewer manages the sphere.
async fn public_event(context: &Context, slug: &str) -> laravel::Result<ClaimEvent> {
    let sphere_id = context.sphere.id;
    let event: ClaimEvent = db::query!(
        "SELECT id, name, slug, publication_time, visibility FROM event
          WHERE sphere_id = {sphere_id} AND slug = {slug} AND deleted_at IS NULL"
    )
    .select_one_as()
    .await?
    .or_abort(404)?;
    let now = context.now_stored();
    let published = event.publication_time.as_deref().is_some_and(|at| at <= now.as_str());
    if published || event.visibility == "unlisted" || context.has_panel_access() {
        Ok(event)
    } else {
        Err(laravel::abort(404))
    }
}

/// Django's `_for_claim`: the event's order if it is the viewer's already, or a guest's the
/// viewer may still claim (Django's `claimable`); else 404.
async fn order_for_claim(event_id: i64, reference: &str, user_id: i64) -> laravel::Result<ClaimOrder> {
    let order: Option<ClaimOrder> = db::query!(
        "SELECT id, buyer_id, email, status FROM ticket_order
          WHERE reference = {reference} AND event_id = {event_id}"
    )
    .select_one_as()
    .await?;
    order
        .filter(|order| {
            order.buyer_id == Some(user_id)
                || (order.buyer_id.is_none()
                    && !order.email.is_empty()
                    && !matches!(order.status.as_str(), "expired" | "failed" | "refunded"))
        })
        .or_abort(404)
}

fn order_url(slug: &str, reference: &str) -> String {
    format!("/event/{slug}/tickets/orders/{reference}/")
}

fn to_login(next: &str) -> Response {
    Redirect::to(format!("{LOGIN_URL}?next={}", encode_next(next))).into_response()
}

/// Django's `OrderTicketRepository.claim`: the order and its tickets move to the account,
/// and only while the order is still a guest's.
async fn claim(order_id: i64, user_id: i64, now: &Stamp) -> laravel::Result<()> {
    write::transaction(async |tx| {
        let moved = db::query!(
            tx,
            "UPDATE ticket_order SET buyer_id = {user_id}, guest_client = '', modification_time = {now}
              WHERE id = {order_id} AND buyer_id IS NULL"
        )
        .update()
        .await?;
        if moved > 0 {
            db::query!(
                tx,
                "UPDATE ticket SET holder_id = {user_id} WHERE order_id = {order_id}"
            )
            .update()
            .await?;
        }
        Ok(())
    })
    .await?;
    tracing::info!(order = order_id, user = user_id, "Ticket order claimed");
    Ok(())
}

fn claimed_flash(locale: Locale) -> laravel::Result<()> {
    inertia::flash(
        "success",
        locale.t("The tickets are in your account. They're under My tickets."),
    )
}

fn link_invalid_flash(locale: Locale) -> laravel::Result<()> {
    inertia::flash(
        "error",
        locale.t("This link has expired or was sent for another account. Ask for a new one from the order page."),
    )
}

struct ClaimMail {
    subject: String,
    body: String,
}

impl Mailable for ClaimMail {
    fn build(&self) -> laravel::Result<Message> {
        Ok(Message::new().subject(self.subject.clone()).text(self.body.clone()))
    }
}

/// Django's `address_languages`: the account at that address speaks its language; an address
/// with no account is mailed in the site's.
async fn address_locale(address: &str) -> laravel::Result<Locale> {
    let language: Option<String> =
        db::query!("SELECT language FROM \"user\" WHERE email = {address} ORDER BY id LIMIT 1")
            .scalar::<String>()
            .await?;
    Ok(if language.as_deref() == Some("en") {
        Locale::En
    } else {
        Locale::Pl
    })
}

/// Django's `DjangoTicketMailer.send_claim_confirmation`, sent at once as Django sends it.
async fn send_claim_link(
    context: &Context,
    event: &ClaimEvent,
    reference: &str,
    order: &ClaimOrder,
    user_id: i64,
) -> laravel::Result<bool> {
    let payload = serde_json::json!({ "order_pk": order.id, "user_id": user_id }).to_string();
    let secret = laravel::config().section::<Django>().secret_key.clone();
    let token = django_session::dumps(&payload, SALT, &secret, context.now.as_second());
    let domain = context.sphere.domain.clone();
    let scheme = if domain.contains("localhost") { "http" } else { "https" };
    let url = format!("{scheme}://{domain}{}claim/{token}/", order_url(&event.slug, reference));
    let locale = address_locale(&order.email).await?;
    let hours = locale
        .n(
            "If that was you, confirm it here within %(hours)d hour:",
            "If that was you, confirm it here within %(hours)d hours:",
            LINK_HOURS.unsigned_abs(),
        )
        .replace("%(hours)d", &LINK_HOURS.to_string());
    let lines = [
        locale
            .t("Someone signed in to Zagrajmy wants to add your tickets for %(event)s to their account.")
            .replace("%(event)s", &event.name),
        hours,
        url,
        locale.t("If it wasn't, ignore this email. Your tickets stay as they are."),
    ];
    let mail = ClaimMail {
        subject: locale
            .t("Add your tickets for %(event)s to an account?")
            .replace("%(event)s", &event.name),
        body: lines.join("\n\n"),
    };
    match mail::to(order.email.as_str()).send(mail).await {
        Ok(_) => {
            tracing::info!(order = order.id, user = user_id, "Ticket order claim confirmation sent");
            Ok(true)
        }
        Err(error) => {
            tracing::error!(%error, order = order.id, "Ticket order claim mail failed");
            Ok(false)
        }
    }
}

/// Django's `owns_order_email`: the account proved the address the order was bought with.
async fn owns_order_email(viewer: &Viewer, order_email: &str) -> laravel::Result<bool> {
    let user_id = viewer.id;
    let verified: Option<bool> = db::query!("SELECT email_verified FROM \"user\" WHERE id = {user_id}")
        .scalar::<bool>()
        .await?;
    Ok(verified == Some(true) && !viewer.email.is_empty() && viewer.email.to_lowercase() == order_email.to_lowercase())
}

/// Django's `EventTicketOrderClaimActionView`.
pub(crate) async fn store(
    Params((slug, reference)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let event = public_event(&context, &slug).await?;
    let back = order_url(&event.slug, &reference);
    let Some(viewer) = context.viewer.as_ref() else {
        return Ok(to_login(&back));
    };
    let user_id = viewer.id;
    let order = order_for_claim(event.id, &reference, user_id).await?;
    let locale = context.locale;
    let now = context.now_stored();
    if order.buyer_id == Some(user_id) {
        return Ok(Redirect::to(back).into_response());
    }
    if owns_order_email(viewer, &order.email).await? {
        claim(order.id, user_id, &now).await?;
        claimed_flash(locale)?;
        return Ok(Redirect::to(back).into_response());
    }
    let order_id = order.id;
    let cutoff = stored(
        context
            .now
            .checked_sub(SignedDuration::from_mins(MAIL_INTERVAL_MINUTES))
            .unwrap_or(context.now),
    );
    let slot = db::query!(
        "UPDATE ticket_order SET claim_mailed_at = {now}, modification_time = {now}
          WHERE id = {order_id} AND (claim_mailed_at IS NULL OR claim_mailed_at <= {cutoff})"
    )
    .update()
    .await?
        > 0;
    let email = order.email.as_str();
    if !slot {
        tracing::info!(order = order_id, "Ticket order claim mail held back");
        let message = locale
            .n(
                "A confirmation link went to %(email)s recently. If it doesn't work for this account, ask again in %(minutes)d minute.",
                "A confirmation link went to %(email)s recently. If it doesn't work for this account, ask again in %(minutes)d minutes.",
                MAIL_INTERVAL_MINUTES.unsigned_abs(),
            )
            .replace("%(email)s", email)
            .replace("%(minutes)d", &MAIL_INTERVAL_MINUTES.to_string());
        inertia::flash("info", message)?;
    } else if send_claim_link(&context, &event, &reference, &order, user_id).await? {
        inertia::flash(
            "info",
            locale
                .t("These tickets were bought with %(email)s. We've sent a link there: open it while signed in to this account to add them.")
                .replace("%(email)s", email),
        )?;
    } else {
        db::query!(
            "UPDATE ticket_order SET claim_mailed_at = NULL, modification_time = {now}
              WHERE id = {order_id} AND claim_mailed_at = {now}"
        )
        .update()
        .await?;
        inertia::flash(
            "error",
            locale
                .t("We couldn't send the confirmation link to %(email)s. Try again in a moment.")
                .replace("%(email)s", email),
        )?;
    }
    Ok(Redirect::to(back).into_response())
}

/// Django's `ConfirmLinkState`.
enum Verdict {
    Ready,
    AlreadyYours,
    LinkInvalid,
}

/// Django's `_link_verdict`: the token must name this order and this account.
fn verdict(context: &Context, order: &ClaimOrder, token: &str, user_id: i64) -> Verdict {
    if order.buyer_id == Some(user_id) {
        return Verdict::AlreadyYours;
    }
    let secret = laravel::config().section::<Django>().secret_key.clone();
    let max_age = LINK_HOURS.saturating_mul(3600);
    let payload = django_session::loads(token, SALT, &secret, context.now.as_second(), max_age);
    let expected = serde_json::json!({ "order_pk": order.id, "user_id": user_id });
    if payload.as_ref() == Some(&expected) {
        Verdict::Ready
    } else {
        Verdict::LinkInvalid
    }
}

/// The confirmation page's props: who the tickets move to.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct ClaimPage {
    event_name: String,
    event_slug: String,
    account: String,
}

/// Django's `EventTicketOrderClaimConfirmPageView.get`.
pub(crate) async fn confirm(
    Params((slug, reference, token)): Params<(String, String, String)>,
    request: Request,
) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let event = public_event(&context, &slug).await?;
    let Some(viewer) = context.viewer.as_ref() else {
        return Ok(to_login(&context.path));
    };
    let order = order_for_claim(event.id, &reference, viewer.id).await?;
    match verdict(&context, &order, &token, viewer.id) {
        Verdict::Ready => {
            let shown = display_name(&viewer.name, &viewer.email);
            let page = ClaimPage {
                account: if shown.is_empty() {
                    viewer.username.clone()
                } else {
                    shown
                },
                event_name: event.name.clone(),
                event_slug: event.slug.clone(),
            };
            let title = format!("{} • {}", context.locale.t("Add tickets to your account"), event.name);
            set_title(&context, &title, true);
            let shell = shell(&context).await?;
            return Ok(inertia::render("TicketClaim", props! { shell, page }).into_response());
        }
        Verdict::LinkInvalid => link_invalid_flash(context.locale)?,
        Verdict::AlreadyYours => {}
    }
    Ok(Redirect::to(order_url(&event.slug, &reference)).into_response())
}

/// Django's `EventTicketOrderClaimConfirmPageView.post`.
pub(crate) async fn confirm_store(
    Params((slug, reference, token)): Params<(String, String, String)>,
    request: Request,
) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let event = public_event(&context, &slug).await?;
    let Some(viewer) = context.viewer.as_ref() else {
        return Ok(to_login(&context.path));
    };
    let order = order_for_claim(event.id, &reference, viewer.id).await?;
    match verdict(&context, &order, &token, viewer.id) {
        Verdict::Ready => {
            claim(order.id, viewer.id, &context.now_stored()).await?;
            claimed_flash(context.locale)?;
        }
        Verdict::LinkInvalid => {
            tracing::warn!(order = order.id, user = viewer.id, "Ticket order claim link refused");
            link_invalid_flash(context.locale)?;
        }
        Verdict::AlreadyYours => {}
    }
    Ok(Redirect::to(order_url(&event.slug, &reference)).into_response())
}
