use std::collections::BTreeMap;

use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;

use crate::http::context::{Context, Locale};
use crate::http::forms::{bounded_integer, ticket_price};
use crate::http::handlers::about::CONTACT_EMAIL;
use crate::http::panel::{query_pairs, query_value};
use crate::http::shell::{set_title, shell};
use crate::tickets::{
    MAX_QUANTITY, MAX_TICKETS_PER_ORDER, MIN_PRICE, STANDARD_TICKET_FEE_BPS, STRIPE_FEE_ESTIMATE_BPS,
    STRIPE_FEE_ESTIMATE_FIXED, estimate_sales, fee_percent, money,
};

fn admission(locale: Locale, typed: &str) -> Result<i64, String> {
    let price = ticket_price(locale, typed)?;
    if price > 0 && price < MIN_PRICE {
        return Err(locale
            .t("Enter 0 for free admission or at least %(price)s for a paid ticket.")
            .replace("%(price)s", &(MIN_PRICE / 100).to_string()));
    }
    Ok(price)
}

pub(crate) async fn show(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    if !context.is_root_sphere() {
        return Ok(Redirect::to(format!("{}/pricing/", context.root_origin()))
            .permanent()
            .into_response());
    }
    let locale = context.locale;
    let shell = shell(&context).await?;
    set_title(&context, &locale.t("Pricing"), true);
    let pairs = query_pairs(context.query.as_deref());
    let (price, tickets, per_order) = if pairs.is_empty() {
        ("20.00".to_owned(), "100".to_owned(), "2".to_owned())
    } else {
        (
            query_value(&pairs, "price"),
            query_value(&pairs, "tickets"),
            query_value(&pairs, "per_order"),
        )
    };
    let mut field_errors = BTreeMap::new();
    let mut validate = |field: &'static str, result: Result<i64, String>| {
        result.map_err(|message| field_errors.insert(field, message)).ok()
    };
    let amount = validate("price", admission(locale, &price));
    let quantity = validate("tickets", bounded_integer(locale, &tickets, 0, MAX_QUANTITY));
    let size = validate(
        "per_order",
        bounded_integer(locale, &per_order, 1, MAX_TICKETS_PER_ORDER),
    );
    let estimate = match (amount, quantity, size) {
        (Some(amount), Some(quantity), Some(size)) => estimate_sales(locale, amount, quantity, size),
        _ => None,
    };
    Ok(inertia::render(
        "Pricing",
        props! {
            shell, price, tickets, per_order, estimate, field_errors,
            contact_email => CONTACT_EMAIL,
            platform_bps => STANDARD_TICKET_FEE_BPS,
            stripe_bps => STRIPE_FEE_ESTIMATE_BPS,
            stripe_fixed_minor => STRIPE_FEE_ESTIMATE_FIXED,
            platform_percent => fee_percent(STANDARD_TICKET_FEE_BPS, locale),
            stripe_percent => fee_percent(STRIPE_FEE_ESTIMATE_BPS, locale),
            stripe_fixed => money(STRIPE_FEE_ESTIMATE_FIXED, "pln", locale),
        },
    )
    .into_response())
}
