//! The sphere's Plan & payouts page (Django's `sphere/billing.py`): its deal with Zagrajmy, and
//! its own Stripe account where ticket money lands. Every action hands the browser to Stripe and
//! Stripe hands it back here; Stripe is called outside any transaction, and only the account
//! row it names is written after.

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::deployment::request_origin;
use crate::http::panel::{SpherePanel, Writes, safe_next};
use crate::http::shell::{set_title, shell};
use crate::stamp::Stamp;
use crate::stripe::{self, AccountState};
use crate::tickets::{PayoutStatus, fee_percent, money, payout_status, plan};

const BILLING_URL: &str = "/multiverse/panel/billing/";
const RESUME_URL: &str = "/multiverse/panel/billing/do/resume";
const RETURN_URL: &str = "/multiverse/panel/billing/do/return";
/// Django's `SUPPORT_EMAIL`, behind the page's "Ask about your terms".
const SUPPORT_EMAIL: &str = "support@zagrajmy.net";
/// Django's `DEFAULT_CURRENCY`: a plan's yearly price is in złoty.
const CURRENCY: &str = "pln";

/// Django's `PayoutPageDTO`: where ticket money lands.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct PayoutsCard {
    status: PayoutStatus,
    payouts_enabled: bool,
}

/// Django's `PlanPageDTO`: what the sphere's deal gives it.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct PlanCard {
    // `platform_fee_percent|floatformat:"-1"` in the viewer's language.
    fee_percent: String,
    technical_partner: bool,
    has_deal: bool,
    // The plan's yearly price as money prints, when it has one.
    yearly_price: Option<String>,
    // `paid_until|date:"j E Y"`, when the deal is dated.
    paid_until: Option<String>,
    has_billing_history: bool,
}

#[derive(db::FromRow)]
struct Account {
    stripe_account_id: String,
    payouts_enabled: bool,
}

async fn account(sphere_id: i64) -> laravel::Result<Option<Account>> {
    db::query!("SELECT stripe_account_id, payouts_enabled FROM payout_account WHERE sphere_id = {sphere_id}")
        .select_one_as()
        .await
}

async fn admitted(request: &Request, writes: impl Into<Writes>) -> laravel::Result<Result<SpherePanel, Response>> {
    Ok(SpherePanel::load(request, writes).await?.map_err(Response::from))
}

/// Django's `_stripe_unreachable`: nothing changed, say so and go back.
fn unreachable(panel: &SpherePanel, what: &str, back: &str) -> laravel::Result<Response> {
    tracing::warn!(sphere_id = panel.context.sphere.id, what, "billing: stripe call failed");
    inertia::flash(
        "error",
        panel.t("Stripe didn't respond. Nothing was changed; try again in a moment."),
    )?;
    Ok(Redirect::to(back.to_owned()).into_response())
}

pub(crate) async fn show(request: Request) -> laravel::Result<Response> {
    let panel = match admitted(&request, false).await? {
        Ok(panel) => panel,
        Err(response) => return Ok(response),
    };
    let context = &panel.context;
    let sphere_id = context.sphere.id;
    let plan = plan(sphere_id, &context.now_stored()).await?;
    let account = account(sphere_id).await?;
    let terms = plan.terms;
    let payouts = PayoutsCard {
        status: payout_status(sphere_id).await?,
        payouts_enabled: account.as_ref().is_some_and(|account| account.payouts_enabled),
    };
    let plan = PlanCard {
        fee_percent: fee_percent(terms.ticket_fee_bps, context.locale),
        technical_partner: terms.technical_partner,
        has_deal: terms.has_deal,
        yearly_price: terms.yearly_price.map(|price| money(price, CURRENCY, context.locale)),
        paid_until: terms
            .paid_until
            .as_ref()
            .and_then(|until: &Stamp| context.local(until))
            .map(|at| crate::dates::render(context.locale, &at, "j E Y")),
        has_billing_history: stripe::enabled() && !plan.stripe_customer_id.is_empty(),
    };
    // NOTE: comms members read where the money goes; only managers move it.
    let can_manage = context
        .viewer
        .as_ref()
        .is_some_and(|viewer| viewer.is_superuser || viewer.sphere_role.as_deref() == Some("manager"));
    set_title(context, &panel.t("Plan & payouts"), false);
    let shell = shell(context).await?;
    let chrome = panel.chrome().await?;
    Ok(inertia::render(
        "Sphere/Billing",
        props! { shell, chrome, payouts, plan, canManage => can_manage, supportEmail => SUPPORT_EMAIL },
    )
    .into_response())
}

/// Django's `BillingConnectActionView`: make the sphere's Stripe account if it has none, then
/// hand the manager to Stripe's onboarding. The event's Tickets page posts here too.
pub(crate) async fn connect(request: Request) -> laravel::Result<Response> {
    let panel = match admitted(&request, true).await? {
        Ok(panel) => panel,
        Err(response) => return Ok(response),
    };
    let back = safe_next(&request, BILLING_URL.to_owned());
    let sphere_id = panel.context.sphere.id;
    let viewer_id = panel.context.viewer.as_ref().map_or(0, |viewer| viewer.id);
    let email = panel
        .context
        .viewer
        .as_ref()
        .map_or_default(|viewer| viewer.email.clone());
    if email.is_empty() {
        inertia::flash(
            "error",
            panel.t("Add an email address to your profile first: Stripe needs one."),
        )?;
        return Ok(Redirect::to(back).into_response());
    }
    if !stripe::enabled() {
        tracing::info!(sphere_id, viewer_id, "billing: connect refused, no Stripe key");
        inertia::flash(
            "warning",
            panel.t("Ticket sales aren't open on Zagrajmy yet, so Stripe can't be connected for now."),
        )?;
        return Ok(Redirect::to(back).into_response());
    }
    let account_id = if let Some(account) = account(sphere_id).await? {
        account.stripe_account_id
    } else {
        let Ok(made) = stripe::create_account(sphere_id, &email).await else {
            return unreachable(&panel, "onboarding", &back);
        };
        let now = panel.context.now_stored();
        let kept = crate::write::transaction(async |tx| {
            db::query!(
                tx,
                "INSERT INTO payout_account (stripe_account_id, details_submitted, charges_enabled, payouts_enabled,
                       creation_time, modification_time, sphere_id)
                 VALUES ({made}, FALSE, FALSE, FALSE, {now}, {now}, {sphere_id})
                 ON CONFLICT (sphere_id) DO NOTHING"
            )
            .insert()
            .await?;
            db::query!(
                tx,
                "SELECT stripe_account_id FROM payout_account WHERE sphere_id = {sphere_id}"
            )
            .scalar::<String>()
            .await
        })
        .await?
        .unwrap_or(made);
        tracing::info!(sphere_id, account = %kept, "payout account connected");
        kept
    };
    let origin = request_origin(&request);
    let Ok(url) = stripe::onboarding_url(
        &account_id,
        &format!("{origin}{RESUME_URL}"),
        &format!("{origin}{RETURN_URL}"),
    )
    .await
    else {
        return unreachable(&panel, "onboarding", &back);
    };
    tracing::info!(sphere_id, viewer_id, "billing: onboarding started");
    Ok(Redirect::to(url).into_response())
}

/// Django's `BillingResumeActionView`: where Stripe sends a manager whose onboarding link went
/// stale. A GET, since Stripe only redirects, so it makes nothing.
pub(crate) async fn resume(request: Request) -> laravel::Result<Response> {
    let panel = match admitted(&request, Writes::ManagerOnAnyMethod).await? {
        Ok(panel) => panel,
        Err(response) => return Ok(response),
    };
    let Some(account) = account(panel.context.sphere.id).await? else {
        return Ok(Redirect::to(BILLING_URL.to_owned()).into_response());
    };
    let origin = request_origin(&request);
    let Ok(url) = stripe::onboarding_url(
        &account.stripe_account_id,
        &format!("{origin}{RESUME_URL}"),
        &format!("{origin}{RETURN_URL}"),
    )
    .await
    else {
        return unreachable(&panel, "onboarding", BILLING_URL);
    };
    Ok(Redirect::to(url).into_response())
}

/// Django's `BillingReturnActionView`: Stripe's onboarding hands the manager back; its webhook
/// may lag the browser, so the account is read once here.
pub(crate) async fn finish(request: Request) -> laravel::Result<Response> {
    let panel = match admitted(&request, Writes::ManagerOnAnyMethod).await? {
        Ok(panel) => panel,
        Err(response) => return Ok(response),
    };
    let sphere_id = panel.context.sphere.id;
    if let Some(account) = account(sphere_id).await? {
        let state: AccountState = match stripe::read_account(&account.stripe_account_id).await {
            Ok(state) => state,
            Err(_) => return unreachable(&panel, "account refresh", BILLING_URL),
        };
        let (details, charges, payouts) = (state.details_submitted, state.charges_enabled, state.payouts_enabled);
        let (account_id, now) = (account.stripe_account_id, panel.context.now_stored());
        crate::write::transaction(async |tx| {
            db::query!(
                tx,
                "UPDATE payout_account SET details_submitted = {details}, charges_enabled = {charges},
                        payouts_enabled = {payouts}, modification_time = {now}
                  WHERE stripe_account_id = {account_id}"
            )
            .update()
            .await?;
            Ok(())
        })
        .await?;
    }
    let status = payout_status(sphere_id).await?;
    tracing::info!(
        sphere_id,
        active = status == PayoutStatus::Active,
        "billing: onboarding returned"
    );
    if status == PayoutStatus::Active {
        inertia::flash("success", panel.t("Stripe is connected. You can sell tickets now."))?;
    } else {
        inertia::flash(
            "info",
            panel.t("Stripe still needs a few details. Continue the setup whenever you have them at hand."),
        )?;
    }
    Ok(Redirect::to(BILLING_URL.to_owned()).into_response())
}

/// Django's `BillingPortalActionView`: the plan's invoices, in Stripe's customer portal.
pub(crate) async fn portal(request: Request) -> laravel::Result<Response> {
    let panel = match admitted(&request, true).await? {
        Ok(panel) => panel,
        Err(response) => return Ok(response),
    };
    let customer = plan(panel.context.sphere.id, &panel.context.now_stored())
        .await?
        .stripe_customer_id;
    if customer.is_empty() {
        inertia::flash("error", panel.t("This sphere has no billing history yet."))?;
        return Ok(Redirect::to(BILLING_URL.to_owned()).into_response());
    }
    let back = format!("{}{BILLING_URL}", request_origin(&request));
    let Ok(url) = stripe::billing_portal_url(&customer, &back).await else {
        return unreachable(&panel, "billing portal", BILLING_URL);
    };
    Ok(Redirect::to(url).into_response())
}
