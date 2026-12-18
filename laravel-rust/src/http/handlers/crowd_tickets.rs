//! The profile's Tickets page (Django's `ProfileTicketsPageView`): the paid tickets the
//! signed-in person holds for this sphere's events, grouped by event, each with its QR.

use laravel::db;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::dates;
use crate::http::context::Context;
use crate::http::handlers::crowd::{ProfileTab, sidebar, signed_in};
use crate::http::handlers::ticket_orders::qr_data_url;
use crate::http::shell::{set_title, shell};
use crate::stamp::Stamp;

#[derive(db::FromRow)]
struct OwnedRow {
    code: String,
    type_name: String,
    event_name: String,
    event_slug: String,
    event_start: Stamp,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct OwnedTicket {
    code: String,
    type_name: String,
    // The QR image as Django's `qr_data_url` draws it.
    qr: String,
}

/// One event's tickets, as Django's `{% regroup tickets by event_slug %}` groups them.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct TicketEvent {
    name: String,
    slug: String,
    // ISO 8601, for the `<time>` element.
    start: String,
    // `j E Y, G:i` in the viewer's language.
    start_label: String,
    tickets: Vec<OwnedTicket>,
}

/// Django's `list_owned_tickets`: paid orders only, the events in start order.
async fn owned(context: &Context, sphere_id: i64, holder_id: i64) -> laravel::Result<Vec<TicketEvent>> {
    let rows: Vec<OwnedRow> = db::query!(
        "SELECT t.code AS code, y.name AS type_name, e.name AS event_name, e.slug AS event_slug,
                e.start_time AS event_start
           FROM ticket t
           JOIN ticket_order o ON o.id = t.order_id
           JOIN event e ON e.id = o.event_id
           JOIN ticket_type y ON y.id = t.ticket_type_id
          WHERE e.sphere_id = {sphere_id} AND o.status = 'paid' AND t.holder_id = {holder_id}
          ORDER BY e.start_time, o.event_id, o.id, t.id"
    )
    .select_as()
    .await?;
    let mut events: Vec<TicketEvent> = Vec::new();
    for row in rows {
        let ticket = OwnedTicket {
            qr: qr_data_url(&row.code),
            code: row.code,
            type_name: row.type_name,
        };
        match events.last_mut() {
            Some(last) if last.slug == row.event_slug => last.tickets.push(ticket),
            _ => {
                let local = context.local(&row.event_start);
                events.push(TicketEvent {
                    name: row.event_name,
                    slug: row.event_slug,
                    start: local
                        .as_ref()
                        .map_or_default(|at| at.strftime("%Y-%m-%dT%H:%M:%S%:z").to_string()),
                    start_label: local.map_or_default(|at| dates::render(context.locale, &at, "j E Y, G:i")),
                    tickets: vec![ticket],
                });
            }
        }
    }
    Ok(events)
}

pub(crate) async fn show(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let viewer = match signed_in(&context) {
        Ok(viewer) => viewer,
        Err(response) => return Ok(response),
    };
    let events = owned(&context, context.sphere.id, viewer.id).await?;
    let sidebar = sidebar(&context, viewer, ProfileTab::Tickets).await?;
    set_title(&context, &context.locale.t("Tickets"), true);
    let shell = shell(&context).await?;
    Ok(inertia::render("Profile/Tickets", props! { shell, sidebar, events }).into_response())
}
