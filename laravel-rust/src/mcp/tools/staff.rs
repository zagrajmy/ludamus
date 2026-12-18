//! Maintainer tools for the admin's work on models a page already edits: each runs the page's
//! own write (`panel_enrollment_windows`, `panel_proposal_settings`, `panel_tickets`,
//! `encounters`), so the admin and the organizer change a row the same way. Plus the lookups an
//! admin uses to find a record before changing it: accounts and events across spheres.

use laravel::db;
use serde_json::{Value, json};

use crate::http::context::stored;
use crate::http::handlers::{encounters, panel_enrollment_windows as windows, panel_proposal_settings, panel_tickets};
use crate::mcp::args::Args;
use crate::mcp::json::{dumps, iso};
use crate::mcp::tools::settings::{TOOL_LOCALE, read_upload};
use crate::mcp::tools::{Outcome, ToolError, refuse};
use crate::mcp::upload;
use crate::stamp::Stamp;
use crate::write;

/// The most rows a lookup returns.
const FOUND_LIMIT: i64 = 50;

#[derive(db::FromRow)]
struct FoundUser {
    id: i64,
    username: String,
    email: String,
    name: String,
    slug: String,
    user_type: String,
    is_active: bool,
    is_staff: bool,
    is_superuser: bool,
    age_band: String,
    manager_id: Option<i64>,
}

/// Django's Users admin search (`search_fields = ("name", "email")`), with the username too.
pub(super) async fn find_users(mut args: Args) -> Outcome {
    let query = args.string("query");
    refuse!(args.finish());
    let pattern = format!("%{}%", query.trim().to_lowercase());
    let found = db::query!(
        "SELECT id, username, email, name, slug, user_type, is_active, is_staff, is_superuser, age_band, manager_id
           FROM \"user\"
          WHERE LOWER(name) LIKE {pattern} OR LOWER(email) LIKE {pattern} OR LOWER(username) LIKE {pattern}
          ORDER BY id LIMIT {FOUND_LIMIT}"
    )
    .select_as::<FoundUser>()
    .await?;
    let rows: Vec<Value> = found
        .into_iter()
        .map(|user| {
            json!({
                "id": user.id, "username": user.username, "email": user.email, "name": user.name,
                "slug": user.slug, "user_type": user.user_type, "is_active": user.is_active,
                "is_staff": user.is_staff, "is_superuser": user.is_superuser, "age_band": user.age_band,
                "manager_id": user.manager_id,
            })
        })
        .collect();
    Ok(Ok(dumps(&Value::Array(rows))))
}

#[derive(db::FromRow)]
struct FoundEvent {
    id: i64,
    sphere_id: i64,
    name: String,
    slug: String,
    start_time: Stamp,
    deleted_at: Option<Stamp>,
}

/// Django's Events admin list, which shows deleted events too so staff can restore them.
pub(super) async fn find_events(mut args: Args) -> Outcome {
    let query = args.string_or("query", "");
    refuse!(args.finish());
    let pattern = format!("%{}%", query.trim().to_lowercase());
    let found = db::query!(
        "SELECT id, sphere_id, name, slug, start_time, deleted_at FROM event
          WHERE LOWER(name) LIKE {pattern} OR LOWER(slug) LIKE {pattern}
          ORDER BY start_time DESC, id DESC LIMIT {FOUND_LIMIT}"
    )
    .select_as::<FoundEvent>()
    .await?;
    let rows: Vec<Value> = found
        .into_iter()
        .map(|event| {
            json!({
                "id": event.id, "sphere_id": event.sphere_id, "name": event.name, "slug": event.slug,
                "start_time": iso(&event.start_time), "deleted_at": event.deleted_at.as_ref().map(|stamp| iso(stamp)),
            })
        })
        .collect();
    Ok(Ok(dumps(&Value::Array(rows))))
}

/// Whether the event sits in the sphere.
async fn event_in(sphere_id: i64, event_id: i64) -> laravel::Result<bool> {
    Ok(
        db::query!("SELECT id FROM event WHERE id = {event_id} AND sphere_id = {sphere_id}")
            .scalar::<i64>()
            .await?
            .is_some(),
    )
}

/// The sphere and event a call names, checked together.
async fn scoped_event(args: &mut Args) -> laravel::Result<Option<i64>> {
    let sphere_id = args.int("sphere_id");
    let event_id = args.int("event_id");
    Ok(event_in(sphere_id, event_id).await?.then_some(event_id))
}

fn window_json(row: &windows::WindowRow) -> Value {
    json!({
        "id": row.id,
        "start_time": iso(&row.start_time),
        "end_time": iso(&row.end_time),
        "percentage_slots": row.percentage_slots,
        "limit_to_end_time": row.limit_to_end_time,
        "restrict_to_configured_users": row.restrict_to_configured_users,
        "allow_anonymous_enrollment": row.allow_anonymous_enrollment,
        "max_waitlist_sessions": row.max_waitlist_sessions,
        "banner_text": row.banner_text,
    })
}

pub(super) async fn list_enrollment_configs(mut args: Args) -> Outcome {
    let event = scoped_event(&mut args).await?;
    refuse!(args.finish());
    let Some(event_id) = event else {
        return Ok(Err(ToolError::NotFound));
    };
    let rows: Vec<Value> = windows::windows(event_id).await?.iter().map(window_json).collect();
    Ok(Ok(dumps(&Value::Array(rows))))
}

/// The fields of Django's `EnrollmentConfig` admin form, over the window `base` (a new one: the
/// model's defaults), checked as its constraints check them.
fn read_window(args: &mut Args, base: Option<&windows::WindowRow>) -> Option<windows::Cleaned> {
    let start = args.optional_datetime("start_time").map(|aware| aware.stored);
    let end = args.optional_datetime("end_time").map(|aware| aware.stored);
    let percentage = args.optional_int("percentage_slots");
    let waitlist = args.optional_int("max_waitlist_sessions");
    let (Some(start_time), Some(end_time)) = (
        start.or_else(|| base.map(|row| row.start_time.clone())),
        end.or_else(|| base.map(|row| row.end_time.clone())),
    ) else {
        for field in ["start_time", "end_time"] {
            if !args.sent(field) {
                args.problem(field, "Field required");
            }
        }
        return None;
    };
    let percentage_slots = percentage
        .or_else(|| base.map(|row| row.percentage_slots))
        .unwrap_or(100);
    if !(1..=100).contains(&percentage_slots) {
        args.invalid("percentage_slots", "must be between 1 and 100");
    }
    let max_waitlist_sessions = waitlist
        .or_else(|| base.map(|row| row.max_waitlist_sessions))
        .unwrap_or(0);
    args.at_least("max_waitlist_sessions", Some(max_waitlist_sessions), 0);
    if start_time >= end_time {
        args.invalid("end_time", "Enrollment must close after it opens.");
    }
    let flag = |read: &mut Args, field: &str, now: Option<bool>| read.optional_flag(field).or(now).unwrap_or(false);
    Some(windows::Cleaned {
        start_time,
        end_time,
        percentage_slots,
        max_waitlist_sessions,
        limit_to_end_time: flag(args, "limit_to_end_time", base.map(|row| row.limit_to_end_time)),
        restrict_to_configured_users: flag(
            args,
            "restrict_to_configured_users",
            base.map(|row| row.restrict_to_configured_users),
        ),
        allow_anonymous_enrollment: flag(
            args,
            "allow_anonymous_enrollment",
            base.map(|row| row.allow_anonymous_enrollment),
        ),
        banner_text: args
            .optional_string("banner_text")
            .or_else(|| base.map(|row| row.banner_text.clone()))
            .unwrap_or_default(),
    })
}

async fn window_of(event_id: i64, window_id: i64) -> laravel::Result<Option<windows::WindowRow>> {
    Ok(windows::windows(event_id)
        .await?
        .into_iter()
        .find(|row| row.id == window_id))
}

pub(super) async fn create_enrollment_config(mut args: Args) -> Outcome {
    let event = scoped_event(&mut args).await?;
    let window = read_window(&mut args, None);
    refuse!(args.finish());
    let (Some(event_id), Some(window)) = (event, window) else {
        return Ok(Err(ToolError::NotFound));
    };
    let window_id = windows::insert(event_id, window).await?;
    tracing::info!(event_id, window_id, "enrollment window created through MCP");
    let created = window_of(event_id, window_id).await?;
    Ok(Ok(dumps(&created.as_ref().map_or(Value::Null, window_json))))
}

pub(super) async fn update_enrollment_config(mut args: Args) -> Outcome {
    let event = scoped_event(&mut args).await?;
    let window_id = args.int("pk");
    let base = match event {
        Some(event_id) => window_of(event_id, window_id).await?,
        None => None,
    };
    if base.is_none() {
        return Ok(Err(ToolError::NotFound));
    }
    let window = read_window(&mut args, base.as_ref());
    refuse!(args.finish());
    let (Some(event_id), Some(_), Some(window)) = (event, base, window) else {
        return Ok(Err(ToolError::NotFound));
    };
    if !windows::save(event_id, window_id, window).await? {
        return Ok(Err(ToolError::NotFound));
    }
    tracing::info!(event_id, window_id, "enrollment window updated through MCP");
    let saved = window_of(event_id, window_id).await?;
    Ok(Ok(dumps(&saved.as_ref().map_or(Value::Null, window_json))))
}

pub(super) async fn delete_enrollment_config(mut args: Args) -> Outcome {
    let event = scoped_event(&mut args).await?;
    let window_id = args.int("pk");
    refuse!(args.finish());
    let Some(event_id) = event else {
        return Ok(Err(ToolError::NotFound));
    };
    if !windows::delete(event_id, window_id).await? {
        return Ok(Err(ToolError::NotFound));
    }
    tracing::info!(event_id, window_id, "enrollment window deleted through MCP");
    Ok(Ok(dumps(&json!({ "deleted": window_id }))))
}

#[derive(db::FromRow)]
struct ProposalSettings {
    description: String,
    allow_anonymous_proposals: bool,
}

async fn proposal_settings(event_id: i64) -> laravel::Result<Option<ProposalSettings>> {
    db::query!("SELECT description, allow_anonymous_proposals FROM event_proposal_settings WHERE event_id = {event_id}")
        .select_one_as()
        .await
}

/// Django's `EventProposalSettings` admin form, made on first save as the panel makes it.
pub(super) async fn update_proposal_settings(mut args: Args) -> Outcome {
    let event = scoped_event(&mut args).await?;
    let description = args.optional_string("description");
    let anonymous = args.optional_flag("allow_anonymous_proposals");
    refuse!(args.finish());
    let Some(event_id) = event else {
        return Ok(Err(ToolError::NotFound));
    };
    let saved = write::transaction(async |_| {
        let now = proposal_settings(event_id).await?;
        let description = description
            .or_else(|| now.as_ref().map(|row| row.description.clone()))
            .unwrap_or_default();
        let anonymous = anonymous
            .or_else(|| now.as_ref().map(|row| row.allow_anonymous_proposals))
            .unwrap_or(false);
        panel_proposal_settings::save_settings(event_id, &description, anonymous).await?;
        Ok(json!({ "event_id": event_id, "description": description, "allow_anonymous_proposals": anonymous }))
    })
    .await?;
    tracing::info!(event_id, "proposal settings saved through MCP");
    Ok(Ok(dumps(&saved)))
}

pub(super) async fn delete_proposal_settings(mut args: Args) -> Outcome {
    let event = scoped_event(&mut args).await?;
    refuse!(args.finish());
    let Some(event_id) = event else {
        return Ok(Err(ToolError::NotFound));
    };
    let deleted = db::query!("DELETE FROM event_proposal_settings WHERE event_id = {event_id}")
        .delete()
        .await?;
    if deleted == 0 {
        return Ok(Err(ToolError::NotFound));
    }
    Ok(Ok(dumps(&json!({ "deleted_for_event": event_id }))))
}

#[derive(db::FromRow)]
struct TicketTypeRow {
    id: i64,
    name: String,
    description: String,
    price: i64,
    currency: String,
    quantity: Option<i64>,
    sales_start: Option<Stamp>,
    sales_end: Option<Stamp>,
    is_archived: bool,
}

async fn ticket_types(event_id: i64) -> laravel::Result<Vec<TicketTypeRow>> {
    db::query!(
        "SELECT id, name, description, price, currency, quantity, sales_start, sales_end, is_archived
           FROM ticket_type WHERE event_id = {event_id} ORDER BY \"order\", id"
    )
    .select_as()
    .await
}

fn ticket_type_json(row: &TicketTypeRow) -> Value {
    json!({
        "id": row.id, "name": row.name, "description": row.description, "price": row.price,
        "currency": row.currency, "quantity": row.quantity,
        "sales_start": row.sales_start.as_ref().map(|stamp| iso(stamp)), "sales_end": row.sales_end.as_ref().map(|stamp| iso(stamp)),
        "is_archived": row.is_archived,
    })
}

pub(super) async fn list_ticket_types(mut args: Args) -> Outcome {
    let event = scoped_event(&mut args).await?;
    refuse!(args.finish());
    let Some(event_id) = event else {
        return Ok(Err(ToolError::NotFound));
    };
    let rows: Vec<Value> = ticket_types(event_id).await?.iter().map(ticket_type_json).collect();
    Ok(Ok(dumps(&Value::Array(rows))))
}

/// The panel's ticket type limits: Django's `TicketTypeForm`.
const TICKET_NAME_MAX: usize = 120;
const MIN_PRICE: i64 = 200;
const MAX_PRICE: i64 = 9_999_999;

/// A ticket type's fields over `base`, checked as the panel's form checks them.
fn read_ticket_type(args: &mut Args, base: Option<&TicketTypeRow>) -> panel_tickets::Cleaned {
    let name = args
        .optional_string("name")
        .map(|name| name.trim().to_owned())
        .or_else(|| base.map(|row| row.name.clone()))
        .unwrap_or_default();
    if name.is_empty() {
        args.problem("name", "Field required");
    } else if name.chars().count() > TICKET_NAME_MAX {
        args.invalid_length("name", TICKET_NAME_MAX);
    }
    let price = args
        .optional_int("price")
        .or_else(|| base.map(|row| row.price))
        .unwrap_or(0);
    if !(MIN_PRICE..=MAX_PRICE).contains(&price) {
        args.invalid("price", "a price in grosze, from 200 to 9999999");
    }
    let quantity = if args.sent("quantity") {
        args.optional_int("quantity")
    } else {
        base.and_then(|row| row.quantity)
    };
    args.at_least("quantity", quantity, 1);
    let moment = |read: &mut Args, field: &str, now: Option<Stamp>| {
        if read.sent(field) {
            read.optional_datetime(field).map(|aware| aware.stored)
        } else {
            now
        }
    };
    let sales_start = moment(args, "sales_start", base.and_then(|row| row.sales_start.clone()));
    let sales_end = moment(args, "sales_end", base.and_then(|row| row.sales_end.clone()));
    if let (Some(start), Some(end)) = (&sales_start, &sales_end)
        && start >= end
    {
        args.invalid("sales_end", "Sales have to close after they open.");
    }
    panel_tickets::Cleaned {
        name,
        description: args
            .optional_string("description")
            .or_else(|| base.map(|row| row.description.clone()))
            .unwrap_or_default(),
        price,
        quantity,
        sales_start,
        sales_end,
    }
}

async fn ticket_type_of(event_id: i64, type_id: i64) -> laravel::Result<Option<TicketTypeRow>> {
    Ok(ticket_types(event_id).await?.into_iter().find(|row| row.id == type_id))
}

async fn answer_type(event_id: i64, type_id: i64) -> Outcome {
    let row = ticket_type_of(event_id, type_id).await?;
    Ok(Ok(dumps(&row.as_ref().map_or(Value::Null, ticket_type_json))))
}

pub(super) async fn create_ticket_type(mut args: Args) -> Outcome {
    let event = scoped_event(&mut args).await?;
    let cleaned = read_ticket_type(&mut args, None);
    refuse!(args.finish());
    let Some(event_id) = event else {
        return Ok(Err(ToolError::NotFound));
    };
    let type_id = panel_tickets::insert_type(event_id, cleaned, &stored(laravel::now().timestamp())).await?;
    tracing::info!(event_id, ticket_type_id = type_id, "ticket type created through MCP");
    answer_type(event_id, type_id).await
}

pub(super) async fn update_ticket_type(mut args: Args) -> Outcome {
    let event = scoped_event(&mut args).await?;
    let type_id = args.int("pk");
    let archived = args.optional_flag("is_archived");
    let base = match event {
        Some(event_id) => ticket_type_of(event_id, type_id).await?,
        None => None,
    };
    if base.is_none() {
        return Ok(Err(ToolError::NotFound));
    }
    let cleaned = read_ticket_type(&mut args, base.as_ref());
    refuse!(args.finish());
    let (Some(event_id), Some(_)) = (event, base) else {
        return Ok(Err(ToolError::NotFound));
    };
    let now = stored(laravel::now().timestamp());
    write::transaction(async |_| {
        panel_tickets::save_type(event_id, type_id, cleaned, &now).await?;
        if let Some(archived) = archived {
            panel_tickets::archive_type(event_id, type_id, archived, &now).await?;
        }
        Ok(())
    })
    .await?;
    tracing::info!(event_id, ticket_type_id = type_id, "ticket type updated through MCP");
    answer_type(event_id, type_id).await
}

/// Django's panel refund (`crate::ticket_checkout::refund`): Stripe gives the payment back
/// first, and a paid order of the sphere then moves to refunded.
pub(super) async fn refund_ticket_order(mut args: Args) -> Outcome {
    use crate::ticket_checkout::RefundOutcome;
    let sphere_id = args.int("sphere_id");
    let order_id = args.int("pk");
    refuse!(args.finish());
    match crate::ticket_checkout::refund_in_sphere(sphere_id, order_id).await? {
        None => Ok(Err(ToolError::NotFound)),
        Some(RefundOutcome::NotRefundable) => {
            Ok(Err(ToolError::Message("Only a paid order can be refunded.".to_owned())))
        }
        Some(RefundOutcome::ProviderError) => Ok(Err(ToolError::Message(
            "Stripe didn't accept the refund. Try again, or refund the payment from the Stripe dashboard.".to_owned(),
        ))),
        Some(RefundOutcome::Refunded) => Ok(Ok(dumps(&json!({ "refunded": order_id })))),
    }
}

/// Django's Encounters admin delete, through the same removal the creator's delete runs: its
/// signups go, its invitations stay without it, its chat empties. Nobody is mailed, as the
/// admin mails nobody.
pub(super) async fn delete_encounter(mut args: Args) -> Outcome {
    let sphere_id = args.int("sphere_id");
    let encounter_id = args.int("pk");
    refuse!(args.finish());
    let deleted = write::transaction(async |_| {
        let owned = db::query!("SELECT id FROM encounter WHERE id = {encounter_id} AND sphere_id = {sphere_id}")
            .scalar::<i64>()
            .await?;
        if owned.is_none() {
            return Ok(false);
        }
        encounters::remove(encounter_id).await?;
        Ok(true)
    })
    .await?;
    if !deleted {
        return Ok(Err(ToolError::NotFound));
    }
    tracing::info!(encounter_id, sphere_id, "encounter deleted through MCP");
    Ok(Ok(dumps(&json!({ "deleted": encounter_id }))))
}

/// Django admin's image fields on an encounter (its header) and a session (its cover): the
/// file is checked and kept as the pages keep an upload, and the row of the named sphere takes
/// it with its original name.
pub(super) async fn set_admin_image(mut args: Args) -> Outcome {
    let sphere_id = args.int("sphere_id");
    let kind = args.choice("kind", &["encounter_header", "session_cover"]);
    let pk = args.int("pk");
    let (filename, content) = read_upload(&mut args);
    refuse!(args.finish());
    let bytes = refuse!(upload::decode(&content, crate::uploads::check_image, TOOL_LOCALE));
    let session = kind == "session_cover";
    let owned = if session {
        db::query!(
            "SELECT s.id FROM session s JOIN event e ON e.id = s.event_id
              WHERE s.id = {pk} AND e.sphere_id = {sphere_id}"
        )
        .scalar::<i64>()
        .await?
    } else {
        db::query!("SELECT id FROM encounter WHERE id = {pk} AND sphere_id = {sphere_id}")
            .scalar::<i64>()
            .await?
    };
    if owned.is_none() {
        return Ok(Err(ToolError::NotFound));
    }
    let (path, name) = upload::store(if session { "sessions" } else { "encounters" }, &filename, &bytes).await?;
    write::transaction(async |_| {
        if session {
            let now = stored(laravel::now().timestamp());
            db::query!(
                "UPDATE session SET cover_image = {path}, cover_image_original_name = {name},
                        modification_time = {now}
                  WHERE id = {pk}"
            )
            .update()
            .await?;
        } else {
            db::query!(
                "UPDATE encounter SET header_image = {path}, header_image_original_name = {name} WHERE id = {pk}"
            )
            .update()
            .await?;
        }
        Ok(())
    })
    .await?;
    tracing::info!(sphere_id, kind, pk, "admin image set through MCP");
    Ok(Ok(dumps(&json!({ "id": pk, "image": path, "original_name": name }))))
}

/// Django admin's `SessionFieldValue` inline: one answer of a session to one of its event's
/// fields, set, changed, or with `null` taken away.
pub(super) async fn set_session_field_value(mut args: Args) -> Outcome {
    let sphere_id = args.int("sphere_id");
    let session_id = args.int("session_id");
    let field_id = args.int("field_id");
    let value = args.raw("value");
    if !args.sent("value") {
        args.problem("value", "Field required");
    }
    refuse!(args.finish());
    let text = value.filter(|value| !value.is_null()).map(|value| value.to_string());
    let found = write::transaction(async |_| {
        let pair = db::query!(
            "SELECT s.id FROM session s JOIN event e ON e.id = s.event_id
               JOIN session_field f ON f.event_id = s.event_id
              WHERE s.id = {session_id} AND f.id = {field_id} AND e.sphere_id = {sphere_id}"
        )
        .scalar::<i64>()
        .await?;
        if pair.is_none() {
            return Ok(false);
        }
        db::query!("DELETE FROM session_field_value WHERE session_id = {session_id} AND field_id = {field_id}")
            .delete()
            .await?;
        if let Some(text) = &text {
            let (now, json) = (stored(laravel::now().timestamp()), crate::dialect::JsonText(text));
            db::query!(
                "INSERT INTO session_field_value (creation_time, modification_time, field_id, session_id, value)
                 VALUES ({now}, {now}, {field_id}, {session_id}, {json})"
            )
            .insert()
            .await?;
        }
        Ok(true)
    })
    .await?;
    if !found {
        return Ok(Err(ToolError::NotFound));
    }
    tracing::info!(sphere_id, session_id, field_id, "session field value set through MCP");
    Ok(Ok(dumps(
        &json!({ "session_id": session_id, "field_id": field_id, "set": text.is_some() }),
    )))
}
