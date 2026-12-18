//! Django's panel Tickets page (`EventTicketsPageView` and the ticket type and refund
//! views): what the event sells, what sold, where the money goes, a ticket type's form, taking
//! one off sale and back. Every id the request names is scoped to the event.
//!
//! The refund asks Stripe first and records it after, under the order's lock
//! (`crate::ticket_checkout::refund`).

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::validation::InvalidInput;
use serde::Serialize;
use ts_rs::TS;

use crate::dates;
use crate::http::context::Locale;
use crate::http::panel::{Panel, panel};
use crate::stamp::Stamp;
use crate::ticket_checkout::{self, RefundOutcome};
use crate::tickets::{
    counted_types, estimated_net, estimated_stripe_fees, fee_bps, fee_percent, holds_after, money, payout_status,
};
use crate::wide_event::annotate;

/// Django's `PANEL_ORDERS_SHOWN`: the newest orders; Stripe's dashboard has all.
const ORDERS_SHOWN: i64 = 100;
const NAME_MAX: usize = 120;
const DESCRIPTION_MAX: usize = 500;
const MIN_PRICE: i64 = 200;
const MAX_PRICE: i64 = 9_999_999;
const MAX_QUANTITY: i64 = 1_000_000;

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct SalesSummary {
    tickets: i64,
    gross: String,
    fees: String,
    net: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct TicketTypeRow {
    id: i64,
    name: String,
    description: String,
    price: String,
    net: String,
    sold: i64,
    quantity: Option<i64>,
    held: i64,
    // "from 12 December, 10:00", when sales open later.
    opens: Option<String>,
    // "until …", or "until the event ends".
    closes: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct ArchivedType {
    id: i64,
    name: String,
    price: String,
    sold: i64,
}

/// Django's `OrderStatus` for the orders the panel lists.
#[derive(Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
enum LedgerStatus {
    Paid,
    AwaitingPayment,
    Refunded,
}

impl LedgerStatus {
    fn parse(raw: &str) -> Option<Self> {
        match raw {
            "paid" => Some(Self::Paid),
            "awaiting_payment" => Some(Self::AwaitingPayment),
            "refunded" => Some(Self::Refunded),
            _ => None,
        }
    }
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct OrderLine {
    quantity: i64,
    name: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct OrderRow {
    id: i64,
    buyer_name: String,
    email: String,
    created: String,
    created_iso: String,
    lines: Vec<OrderLine>,
    total: String,
    status: LedgerStatus,
}

#[derive(db::FromRow)]
struct OrderFound {
    id: i64,
    buyer_name: Option<String>,
    email: String,
    status: String,
    currency: String,
    total: i64,
    creation_time: Stamp,
}

#[derive(db::FromRow)]
struct LineFound {
    order_id: i64,
    quantity: i64,
    name: String,
}

#[derive(db::FromRow)]
struct Totals {
    orders: i64,
    gross: i64,
    platform_fees: i64,
    tickets: i64,
}

fn when(panel: &Panel, stored: &str) -> String {
    panel
        .context
        .local(stored)
        .map_or_default(|at| dates::render(panel.context.locale, &at, "j E, G:i"))
}

async fn orders(panel: &Panel) -> laravel::Result<(Vec<OrderRow>, bool)> {
    let event_id = panel.event.id;
    let limit = ORDERS_SHOWN.saturating_add(1);
    let found: Vec<OrderFound> = db::query!(
        "SELECT o.id AS id, u.name AS buyer_name, o.email AS email, o.status AS status,
                o.currency AS currency, o.total AS total, o.creation_time AS creation_time
           FROM ticket_order o LEFT JOIN \"user\" u ON u.id = o.buyer_id
          WHERE o.event_id = {event_id} AND o.status IN ('paid', 'refunded', 'awaiting_payment')
          ORDER BY o.creation_time DESC, o.id DESC
          LIMIT {limit}"
    )
    .select_as()
    .await?;
    let lines: Vec<LineFound> = db::query!(
        "SELECT l.order_id AS order_id, l.quantity AS quantity, t.name AS name
           FROM ticket_order_line l
           JOIN ticket_order o ON o.id = l.order_id
           JOIN ticket_type t ON t.id = l.ticket_type_id
          WHERE o.event_id = {event_id} ORDER BY l.id"
    )
    .select_as()
    .await?;
    let more = found.len() > usize::try_from(ORDERS_SHOWN).unwrap_or(usize::MAX);
    let locale = panel.context.locale;
    let rows = found
        .into_iter()
        .take(usize::try_from(ORDERS_SHOWN).unwrap_or(usize::MAX))
        .filter_map(|order| {
            let status = LedgerStatus::parse(&order.status)?;
            let iso = panel
                .context
                .local(&order.creation_time)
                .map_or_default(|at| at.strftime("%Y-%m-%dT%H:%M:%S%:z").to_string());
            Some(OrderRow {
                lines: lines
                    .iter()
                    .filter(|line| line.order_id == order.id)
                    .map(|line| OrderLine {
                        quantity: line.quantity,
                        name: line.name.clone(),
                    })
                    .collect(),
                created: when(panel, &order.creation_time),
                created_iso: iso,
                total: money(order.total, &order.currency, locale),
                buyer_name: order.buyer_name.unwrap_or_default(),
                email: order.email,
                id: order.id,
                status,
            })
        })
        .collect();
    Ok((rows, more))
}

/// Django's `TicketSalesSummaryDTO`: what paid orders brought in and what fees take of it.
async fn summary(event_id: i64, locale: Locale) -> laravel::Result<SalesSummary> {
    let totals: Option<Totals> = db::query!(
        "SELECT COUNT(*) AS orders, COALESCE(SUM(total), 0) AS gross,
                COALESCE(SUM(platform_fee), 0) AS platform_fees,
                COALESCE((SELECT SUM(l.quantity) FROM ticket_order_line l
                            JOIN ticket_order p ON p.id = l.order_id
                           WHERE p.event_id = {event_id} AND p.status = 'paid'), 0) AS tickets
           FROM ticket_order WHERE event_id = {event_id} AND status = 'paid'"
    )
    .select_one_as()
    .await?;
    let totals = totals.unwrap_or(Totals {
        orders: 0,
        gross: 0,
        platform_fees: 0,
        tickets: 0,
    });
    let fees = totals
        .platform_fees
        .saturating_add(estimated_stripe_fees(totals.gross, totals.orders));
    Ok(SalesSummary {
        tickets: totals.tickets,
        gross: money(totals.gross, "pln", locale),
        fees: money(fees, "pln", locale),
        net: money(totals.gross.saturating_sub(fees), "pln", locale),
    })
}

/// What sold, where the money goes, and the newest orders.
pub(crate) async fn index(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let event_id = panel.event.id;
    let locale = panel.context.locale;
    let now = panel.context.now_stored();
    let bps = fee_bps(panel.context.sphere.id, &now).await?;
    let payout = payout_status(panel.context.sphere.id).await?;
    let types = counted_types(event_id, &holds_after(panel.context.now), true).await?;
    let mut rows = Vec::new();
    let mut archived = Vec::new();
    for found in types {
        let price = money(found.price, &found.currency, locale);
        if found.is_archived {
            archived.push(ArchivedType {
                id: found.id,
                name: found.name,
                price,
                sold: found.sold,
            });
            continue;
        }
        let opens = found
            .sales_start
            .as_deref()
            .map(|at| panel.t("from %(when)s").replace("%(when)s", &when(&panel, at)));
        let closes = found.sales_end.as_deref().map_or_else(
            || panel.t("until the event ends"),
            |at| panel.t("until %(when)s").replace("%(when)s", &when(&panel, at)),
        );
        rows.push(TicketTypeRow {
            net: money(estimated_net(found.price, bps), &found.currency, locale),
            id: found.id,
            name: found.name,
            description: found.description,
            price,
            sold: found.sold,
            quantity: found.quantity,
            held: found.held,
            opens,
            closes,
        });
    }
    let summary = summary(event_id, locale).await?;
    let (orders, more_orders) = orders(&panel).await?;
    let can_manage = panel
        .context
        .viewer
        .as_ref()
        .is_some_and(|viewer| viewer.is_superuser || viewer.sphere_role.as_deref() == Some("manager"));
    let fee_percent = fee_percent(bps, locale);
    let next = panel.context.path.clone();
    panel.set_title("Tickets");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render(
        "Panel/Tickets",
        props! { shell, chrome, payout, canManage => can_manage, feePercent => fee_percent, summary, rows, archived, orders, moreOrders => more_orders, next },
    )
    .into_response())
}

/// The ticket type form's fields as typed, or as stored for an edit.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct TicketTypeForm {
    id: Option<i64>,
    name: String,
    description: String,
    price: String,
    quantity: String,
    sales_start: String,
    sales_end: String,
    sold: i64,
}

async fn render_form(panel: &Panel, form: TicketTypeForm) -> laravel::Result<Response> {
    panel.set_title(if form.id.is_some() {
        "Edit ticket type"
    } else {
        "Add ticket type"
    });
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/TicketTypeForm", props! { shell, chrome, form }).into_response())
}

pub(crate) async fn create(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    render_form(
        &panel,
        TicketTypeForm {
            id: None,
            name: String::new(),
            description: String::new(),
            price: String::new(),
            quantity: String::new(),
            sales_start: String::new(),
            sales_end: String::new(),
            sold: 0,
        },
    )
    .await
}

#[laravel::input]
pub(crate) struct TicketTypeInput {
    name: Option<String>,
    description: Option<String>,
    price: Option<String>,
    quantity: Option<String>,
    sales_start: Option<String>,
    sales_end: Option<String>,
}

/// A ticket type as the form or a tool cleaned it.
pub(crate) struct Cleaned {
    pub(crate) name: String,
    pub(crate) description: String,
    /// Grosze.
    pub(crate) price: i64,
    pub(crate) quantity: Option<i64>,
    pub(crate) sales_start: Option<Stamp>,
    pub(crate) sales_end: Option<Stamp>,
}

/// Adds a ticket type to the end of the event's list, on sale, and answers its id.
pub(crate) async fn insert_type(event_id: i64, cleaned: Cleaned, now: &Stamp) -> laravel::Result<i64> {
    let Cleaned {
        name,
        description,
        price,
        quantity,
        sales_start,
        sales_end,
    } = cleaned;
    let id = db::query!(
        "INSERT INTO ticket_type (name, description, price, currency, quantity, sales_start, sales_end,
             is_archived, \"order\", creation_time, modification_time, event_id)
         SELECT {name}, {description}, {price}, 'pln', {quantity}, {sales_start}, {sales_end}, FALSE,
                COALESCE((SELECT MAX(\"order\") + 1 FROM ticket_type WHERE event_id = {event_id}), 0),
                {now}, {now}, {event_id}
         RETURNING id"
    )
    .insert_returning_id()
    .await?;
    Ok(id.unwrap_or_default())
}

/// Saves the event's ticket type `type_id`; `false` when the event has no such type.
pub(crate) async fn save_type(event_id: i64, type_id: i64, cleaned: Cleaned, now: &Stamp) -> laravel::Result<bool> {
    let Cleaned {
        name,
        description,
        price,
        quantity,
        sales_start,
        sales_end,
    } = cleaned;
    let changed = db::query!(
        "UPDATE ticket_type SET name = {name}, description = {description}, price = {price},
                quantity = {quantity}, sales_start = {sales_start}, sales_end = {sales_end},
                modification_time = {now}
          WHERE id = {type_id} AND event_id = {event_id}"
    )
    .update()
    .await?;
    Ok(changed > 0)
}

/// Takes the event's ticket type off sale, or puts it back; `false` when there is no such type.
pub(crate) async fn archive_type(event_id: i64, type_id: i64, archived: bool, now: &Stamp) -> laravel::Result<bool> {
    let changed = db::query!(
        "UPDATE ticket_type SET is_archived = {archived}, modification_time = {now}
          WHERE id = {type_id} AND event_id = {event_id}"
    )
    .update()
    .await?;
    Ok(changed > 0)
}

/// Django's `MoneyField`: złoty with two places at most, kept in grosze.
fn clean_price(panel: &Panel, typed: &str) -> Result<i64, String> {
    if typed.is_empty() {
        return Err(panel.t("This field is required."));
    }
    let (whole, places) = typed.split_once('.').unwrap_or((typed, ""));
    let digits = |part: &str| part.chars().all(|character| character.is_ascii_digit());
    if whole.is_empty() && places.is_empty() || !digits(whole) || !digits(places) {
        return Err(panel.t("Enter a number."));
    }
    if places.len() > 2 {
        return Err(panel.t("Ensure that there are no more than 2 decimal places."));
    }
    let units: i64 =
        if whole.is_empty() { Ok(0) } else { whole.parse() }.map_err(|_unparsed| panel.t("Enter a number."))?;
    let cents: i64 = format!("{places:0<2}").parse().unwrap_or(0);
    let minor = units.saturating_mul(100).saturating_add(cents);
    if minor < MIN_PRICE {
        return Err(panel
            .t("Ensure this value is greater than or equal to %(limit_value)s.")
            .replace("%(limit_value)s", "2.00"));
    }
    if minor > MAX_PRICE {
        return Err(panel
            .t("Ensure this value is less than or equal to %(limit_value)s.")
            .replace("%(limit_value)s", "99999.99"));
    }
    Ok(minor)
}

fn clean_quantity(panel: &Panel, typed: &str) -> Result<Option<i64>, String> {
    if typed.is_empty() {
        return Ok(None);
    }
    let quantity: i64 = typed.parse().map_err(|_unparsed| panel.t("Enter a whole number."))?;
    if quantity < 1 {
        return Err(panel
            .t("Ensure this value is greater than or equal to %(limit_value)s.")
            .replace("%(limit_value)s", "1"));
    }
    if quantity > MAX_QUANTITY {
        return Err(panel
            .t("Ensure this value is less than or equal to %(limit_value)s.")
            .replace("%(limit_value)s", &MAX_QUANTITY.to_string()));
    }
    Ok(Some(quantity))
}

/// Django's `TicketTypeForm`.
fn clean(panel: &Panel, input: TicketTypeInput) -> Result<Cleaned, InvalidInput> {
    let mut errors = InvalidInput::new();
    let name = input.name.unwrap_or_default().trim().to_owned();
    if name.is_empty() {
        errors.add("name", panel.t("This field is required."));
    } else if name.chars().count() > NAME_MAX {
        errors.add(
            "name",
            panel
                .t("Ensure this value has at most %(limit_value)d characters (it has %(show_value)d).")
                .replace("%(limit_value)d", &NAME_MAX.to_string())
                .replace("%(show_value)d", &name.chars().count().to_string()),
        );
    }
    let description = input.description.unwrap_or_default().trim().to_owned();
    if description.chars().count() > DESCRIPTION_MAX {
        errors.add(
            "description",
            panel
                .t("Ensure this value has at most %(limit_value)d characters (it has %(show_value)d).")
                .replace("%(limit_value)d", &DESCRIPTION_MAX.to_string())
                .replace("%(show_value)d", &description.chars().count().to_string()),
        );
    }
    let price = clean_price(panel, input.price.unwrap_or_default().trim())
        .map_err(|message| errors.add("price", message))
        .ok();
    let quantity = clean_quantity(panel, input.quantity.unwrap_or_default().trim())
        .map_err(|message| errors.add("quantity", message))
        .ok();
    let mut moment = |field: &str, typed: Option<String>| {
        let typed = typed.unwrap_or_default();
        if typed.trim().is_empty() {
            return None;
        }
        let stored = panel.context.stored_from_input(&typed);
        if stored.is_none() {
            errors.add(field, panel.t("Enter a valid date/time."));
        }
        stored
    };
    let sales_start = moment("sales_start", input.sales_start);
    let sales_end = moment("sales_end", input.sales_end);
    if let (Some(start), Some(end)) = (&sales_start, &sales_end)
        && start >= end
    {
        errors.add("sales_end", panel.t("Sales have to close after they open."));
    }
    match (price, quantity) {
        (Some(price), Some(quantity)) if errors.is_empty() => Ok(Cleaned {
            name,
            description,
            price,
            quantity,
            sales_start,
            sales_end,
        }),
        _ => Err(errors),
    }
}

fn to_list(panel: &Panel) -> Response {
    Redirect::to(panel.url("tickets/")).into_response()
}

fn not_found(panel: &Panel) -> laravel::Result<Response> {
    inertia::flash("error", panel.t("Ticket type not found."))?;
    Ok(to_list(panel))
}

pub(crate) async fn store(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let cleaned = clean(&panel, request.parse()?)?;
    let event_id = panel.event.id;
    let now = panel.context.now_stored();
    let price = cleaned.price;
    let id = insert_type(event_id, cleaned, &now).await?;
    crate::note!(
        event_id,
        ticket_type_id = id,
        price,
        user_id = panel.user_id,
        "ticket type created"
    );
    inertia::flash("success", panel.t("Ticket type added."))?;
    Ok(to_list(&panel))
}

pub(crate) async fn edit(
    Params((slug, type_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let found = counted_types(panel.event.id, &holds_after(panel.context.now), true)
        .await?
        .into_iter()
        .find(|found| found.id == type_id);
    let Some(found) = found else {
        return not_found(&panel);
    };
    let form = TicketTypeForm {
        id: Some(found.id),
        price: format!("{}.{:02}", found.price / 100, found.price % 100),
        quantity: found.quantity.map_or_default(|quantity| quantity.to_string()),
        sales_start: found
            .sales_start
            .as_deref()
            .map_or_default(|at| panel.context.local_input(at)),
        sales_end: found
            .sales_end
            .as_deref()
            .map_or_default(|at| panel.context.local_input(at)),
        name: found.name,
        description: found.description,
        sold: found.sold,
    };
    render_form(&panel, form).await
}

pub(crate) async fn update(
    Params((slug, type_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let event_id = panel.event.id;
    let owned = db::query!("SELECT COUNT(*) FROM ticket_type WHERE id = {type_id} AND event_id = {event_id}")
        .scalar::<i64>()
        .await?
        .unwrap_or(0);
    if owned == 0 {
        return not_found(&panel);
    }
    let cleaned = clean(&panel, request.parse()?)?;
    let now = panel.context.now_stored();
    if !save_type(event_id, type_id, cleaned, &now).await? {
        return not_found(&panel);
    }
    crate::note!(
        event_id,
        ticket_type_id = type_id,
        user_id = panel.user_id,
        "ticket type updated"
    );
    inertia::flash("success", panel.t("Ticket type saved."))?;
    Ok(to_list(&panel))
}

async fn set_archived(panel: &Panel, type_id: i64, archived: bool) -> laravel::Result<Response> {
    let event_id = panel.event.id;
    let now = panel.context.now_stored();
    if !archive_type(event_id, type_id, archived, &now).await? {
        return not_found(panel);
    }
    crate::note!(
        event_id,
        ticket_type_id = type_id,
        archived,
        user_id = panel.user_id,
        "ticket type sale changed"
    );
    let message = if archived {
        "Ticket type taken off sale. Tickets already sold stay valid."
    } else {
        "Ticket type is back on sale."
    };
    inertia::flash("success", panel.t(message))?;
    Ok(to_list(panel))
}

pub(crate) async fn archive(
    Params((slug, type_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    set_archived(&panel, type_id, true).await
}

pub(crate) async fn restore(
    Params((slug, type_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    set_archived(&panel, type_id, false).await
}

pub(crate) async fn refund(
    Params((slug, order_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let event_id = panel.event.id;
    let Some(outcome) = ticket_checkout::refund(event_id, order_id).await? else {
        inertia::flash("error", panel.t("Order not found."))?;
        return Ok(to_list(&panel));
    };
    annotate(&request, "money", true);
    annotate(&request, "event_id", event_id);
    annotate(&request, "order_id", order_id);
    annotate(&request, "refund_outcome", outcome.name());
    match outcome {
        RefundOutcome::Refunded => inertia::flash(
            "success",
            panel.t(
                "Order refunded. The buyer gets the money back in 5–10 days and the tickets no longer admit anyone.",
            ),
        )?,
        RefundOutcome::NotRefundable => inertia::flash("error", panel.t("Only a paid order can be refunded."))?,
        RefundOutcome::ProviderError => inertia::flash(
            "error",
            panel.t("Stripe didn't accept the refund. Try again, or refund the payment from your Stripe dashboard."),
        )?,
    }
    Ok(to_list(&panel))
}
