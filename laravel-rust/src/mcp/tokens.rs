//! Django's MCP tokens (`gates/web/django/mcp/tokens.py`): no table, just values signed with
//! `django.core.signing` over `SECRET_KEY` under the `ludamus.mcp` salt, so a token either
//! server mints works on the other. Every request re-checks the holder's standing.

use laravel::db;
use serde_json::{Value, json};

use crate::django_session::{dumps, loads};
use crate::mcp::tools::{Actor, Grant, live_event_in_sphere};

const SIGNING_SALT: &str = "ludamus.mcp";
pub(crate) const TOKEN_MAX_AGE_DAYS: i64 = 30;
const TOKEN_MAX_AGE_SECONDS: i64 = TOKEN_MAX_AGE_DAYS * 24 * 60 * 60;

fn secret() -> String {
    laravel::config()
        .section::<crate::django_session::Django>()
        .secret_key
        .clone()
}

fn now() -> i64 {
    laravel::now().timestamp().as_second()
}

/// Django's `mint_token`: a maintainer token.
pub(crate) fn mint_maintainer(user_id: i64) -> String {
    dumps(
        &json!({ "user_id": user_id }).to_string(),
        SIGNING_SALT,
        &secret(),
        now(),
    )
}

/// Django's `mint_organizer_token`, keys in Django's order.
pub(crate) fn mint_organizer(user_id: i64, sphere_id: i64, event_id: i64) -> String {
    let payload =
        format!(r#"{{"user_id":{user_id},"scope":"organizer","sphere_id":{sphere_id},"event_id":{event_id}}}"#);
    dumps(&payload, SIGNING_SALT, &secret(), now())
}

/// Django's `mint_sphere_organizer_token`: no implicit event.
pub(crate) fn mint_sphere_organizer(user_id: i64, sphere_id: i64) -> String {
    let payload = format!(r#"{{"user_id":{user_id},"scope":"sphere_organizer","sphere_id":{sphere_id}}}"#);
    dumps(&payload, SIGNING_SALT, &secret(), now())
}

/// Every refusal is the same 401 to the caller; the log says which one.
fn refuse<T>(reason: &str) -> Option<T> {
    crate::note!(reason, "MCP token refused");
    None
}

fn payload(header: Option<&str>) -> Option<Value> {
    let Some(token) = header.and_then(|header| header.strip_prefix("Bearer ")) else {
        return refuse("no bearer token");
    };
    let Some(payload) = loads(token, SIGNING_SALT, &secret(), now(), TOKEN_MAX_AGE_SECONDS) else {
        return refuse("bad or expired token");
    };
    if !payload.is_object() {
        return refuse("token is not a mapping");
    }
    Some(payload)
}

#[derive(db::FromRow)]
struct Found {
    id: i64,
}

/// Django's `authenticate_maintainer`: an active superuser's token, of either shape.
pub(crate) async fn maintainer(header: Option<&str>) -> laravel::Result<Option<Actor>> {
    let Some(payload) = payload(header) else {
        return Ok(None);
    };
    if !matches!(payload.get("scope"), None | Some(Value::Null))
        && payload.get("scope").and_then(Value::as_str) != Some("maintainer")
    {
        return Ok(refuse("not a maintainer token"));
    }
    let Some(user_id) = payload.get("user_id").and_then(Value::as_i64) else {
        return Ok(refuse("maintainer token without a user id"));
    };
    let user: Option<Found> =
        db::query!("SELECT id FROM \"user\" WHERE id = {user_id} AND is_active = TRUE AND is_superuser = TRUE")
            .select_one_as()
            .await?;
    if user.is_none_or(|found| found.id != user_id) {
        return Ok(refuse("user is no longer an active superuser"));
    }
    Ok(Some(Actor {
        user_id,
        scope: Grant::Maintainer,
        sphere_id: None,
        event_id: None,
    }))
}

/// Django's `authenticate_organizer`: the holder still writes the current sphere's programme
/// and any event named in the token still belongs to that sphere.
pub(crate) async fn organizer(header: Option<&str>, host: &str) -> laravel::Result<Option<Actor>> {
    let Some(payload) = payload(header) else {
        return Ok(None);
    };
    let id = |key: &str| payload.get(key).and_then(Value::as_i64).filter(|id| *id > 0);
    let (Some(user_id), Some(sphere_id)) = (id("user_id"), id("sphere_id")) else {
        return Ok(refuse("organizer token without user or sphere id"));
    };
    let event_id = id("event_id");
    let scope = match payload.get("scope").and_then(Value::as_str) {
        Some("organizer") if event_id.is_some() => Grant::Organizer,
        Some("sphere_organizer") if payload.get("event_id").is_none() => Grant::SphereOrganizer,
        _ => return Ok(refuse("invalid organizer scope or event id")),
    };
    let writer: Option<Found> = db::query!(
        "SELECT \"user\".id AS id FROM \"user\"
          WHERE \"user\".id = {user_id} AND \"user\".is_active = TRUE
            AND EXISTS (SELECT 1 FROM sphere JOIN django_site ON django_site.id = sphere.site_id
                         WHERE sphere.id = {sphere_id} AND django_site.domain = {host})
            AND (\"user\".is_superuser = TRUE OR EXISTS (
                 SELECT 1 FROM sphere_managers m
                  WHERE m.user_id = \"user\".id AND m.sphere_id = {sphere_id} AND m.role = 'manager'))"
    )
    .select_one_as()
    .await?;
    if writer.is_none_or(|found| found.id != user_id) {
        return Ok(refuse("user is gone, inactive or may not write the sphere"));
    }
    if let Some(event_id) = event_id
        && !live_event_in_sphere(sphere_id, event_id).await?
    {
        return Ok(refuse("event is not in the sphere"));
    }
    Ok(Some(Actor {
        user_id,
        scope,
        sphere_id: Some(sphere_id),
        event_id,
    }))
}
