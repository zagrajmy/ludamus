//! The passes a seating window grants one address (Django's `window_slots` and
//! `get_or_create_user_enrollment_config`), asking the event's ticketing integration when the
//! stored answer is missing or a stale "none" (Django's `EventIntegrationsService.resolve`).
//!
//! The shop is asked inside the request that needs the answer, as Django asks it, and never
//! inside a transaction: the write that stores the answer is its own.

use laravel::db;
use laravel::time::{SignedDuration, Timestamp};
use serde_json::Value;

use crate::integrations::{Implementation, IntegrationKind};
use crate::sklep_kapitularz::{self, Config};
use crate::stamp::Stamp;

/// Django's `MEMBERSHIP_CHECK_INTERVAL_MINUTES`: how long a "no membership" answer stands before
/// the shop is asked again.
const MEMBERSHIP_CHECK_INTERVAL_MINUTES: i64 = 15;

/// A ticketing integration with its credentials attached (Django's `_BoundTicketApi`).
struct TicketApi {
    secret: Vec<u8>,
    config: Config,
    integration_id: i64,
}

#[derive(db::FromRow)]
struct IntegrationRow {
    id: i64,
    implementation: String,
    config_json: String,
    connection_id: i64,
    sphere_id: i64,
}

#[derive(db::FromRow)]
struct StoredPass {
    id: i64,
    allowed_slots: i64,
    stale: bool,
}

/// Where the lookup of an event's ticket API stands.
enum Resolved {
    NotYet,
    Bound(TicketApi),
    Nothing,
}

/// One event's ticket API, looked up the first time a pass needs it.
pub(crate) struct Tickets {
    event_id: i64,
    resolved: Resolved,
}

impl Tickets {
    pub(crate) const fn for_event(event_id: i64) -> Self {
        Self {
            event_id,
            resolved: Resolved::NotYet,
        }
    }

    /// Django's `fetch_membership_count` through the resolved integration; `None` is Django's
    /// `MembershipAPIError`, which no integration at all also reads as.
    async fn membership_count(&mut self, email: &str) -> laravel::Result<Option<i64>> {
        if matches!(self.resolved, Resolved::NotYet) {
            self.resolved = resolve(self.event_id).await?.map_or(Resolved::Nothing, Resolved::Bound);
        }
        let Resolved::Bound(api) = &self.resolved else {
            return Ok(None);
        };
        match sklep_kapitularz::membership_count(&api.secret, &api.config, email).await {
            Ok(count) => Ok(Some(count)),
            Err(error) => {
                tracing::warn!(
                    integration_id = api.integration_id,
                    reason = error.0,
                    "membership API gave no answer"
                );
                Ok(None)
            }
        }
    }

    /// Django's `window_slots(...).user_slots`: the passes `window_id` grants `email` itself,
    /// stored, refreshed or first fetched.
    pub(crate) async fn user_slots(&mut self, window_id: i64, email: &str, now: &Stamp) -> laravel::Result<i64> {
        let threshold = Stamp::at(
            now.timestamp()
                .unwrap_or_else(Timestamp::now)
                .checked_sub(SignedDuration::from_mins(MEMBERSHIP_CHECK_INTERVAL_MINUTES))
                .unwrap_or_else(|_| Timestamp::now()),
        );
        let stored: Option<StoredPass> = db::query!(
            "SELECT id, allowed_slots, (last_check IS NULL OR last_check < {threshold}) AS stale
               FROM user_enrollment_config WHERE enrollment_config_id = {window_id} AND user_email = {email}"
        )
        .select_one_as()
        .await?;
        match stored {
            Some(pass) if pass.allowed_slots > 0 || !pass.stale => Ok(pass.allowed_slots),
            Some(pass) => {
                let Some(count) = self.membership_count(email).await? else {
                    // NOTE: the passes stored at the last check stand until the shop answers.
                    return Ok(pass.allowed_slots);
                };
                let id = pass.id;
                crate::write::transaction(async |tx| {
                    db::query!(
                        tx,
                        "UPDATE user_enrollment_config SET allowed_slots = {count}, last_check = {now} WHERE id = {id}"
                    )
                    .update()
                    .await?;
                    Ok(())
                })
                .await?;
                Ok(count)
            }
            None => {
                let Some(count) = self.membership_count(email).await? else {
                    return Ok(0);
                };
                crate::write::transaction(async |tx| {
                    db::query!(
                        tx,
                        "INSERT INTO user_enrollment_config
                               (user_email, allowed_slots, fetched_from_api, enrollment_config_id, last_check)
                         VALUES ({email}, {count}, TRUE, {window_id}, {now})
                         ON CONFLICT (enrollment_config_id, user_email) DO NOTHING"
                    )
                    .insert()
                    .await?;
                    Ok(())
                })
                .await?;
                Ok(count)
            }
        }
    }
}

/// Django's `domain_config.allowed_slots_per_user` for `email`'s domain in `window_id`.
pub(crate) async fn domain_slots(window_id: i64, email: &str) -> laravel::Result<i64> {
    let Some((_, domain)) = email.rsplit_once('@') else {
        return Ok(0);
    };
    let domain = domain.to_lowercase();
    let slots = db::query!(
        "SELECT allowed_slots_per_user FROM domain_enrollment_config
          WHERE enrollment_config_id = {window_id} AND domain = {domain}"
    )
    .scalar::<i64>()
    .await?;
    Ok(slots.unwrap_or(0))
}

/// Django's `_resolve_ticket_api`: the first ticketing integration of the event that binds (a
/// known implementation, a valid config, a connection of the event's own sphere with a secret
/// that opens); a row that does not bind is skipped with a warning, never an error.
async fn resolve(event_id: i64) -> laravel::Result<Option<TicketApi>> {
    let kind = IntegrationKind::Ticketing.value();
    let rows: Vec<IntegrationRow> = db::query!(
        "SELECT i.id AS id, i.implementation AS implementation, i.config_json AS config_json,
                i.connection_id AS connection_id, e.sphere_id AS sphere_id
           FROM event_integration i JOIN event e ON e.id = i.event_id
          WHERE i.event_id = {event_id} AND i.kind = {kind}
          ORDER BY i.kind, i.display_name"
    )
    .select_as()
    .await?;
    for row in rows {
        if Implementation::parse(&row.implementation) != Some(Implementation::SklepKapitularz) {
            continue;
        }
        let config = match serde_json::from_str::<Value>(&row.config_json) {
            Ok(Value::Object(config))
                if Implementation::SklepKapitularz
                    .config_errors(&row.config_json)
                    .is_empty() =>
            {
                Config::from_fields(&config)
            }
            Ok(_) | Err(_) => {
                tracing::warn!(integration_id = row.id, "ticketing integration has an invalid config");
                continue;
            }
        };
        let secret = match crate::http::handlers::sphere_connections::secret(row.sphere_id, row.connection_id).await {
            Ok(Some(secret)) if !secret.is_empty() => secret,
            Ok(Some(_)) => {
                tracing::warn!(
                    integration_id = row.id,
                    "ticketing integration uses a connection with no secret"
                );
                continue;
            }
            Ok(None) => {
                tracing::warn!(
                    integration_id = row.id,
                    "ticketing integration points at a missing connection"
                );
                continue;
            }
            Err(error) => {
                tracing::warn!(
                    integration_id = row.id,
                    reason = %error,
                    "ticketing integration's secret does not decrypt"
                );
                continue;
            }
        };
        return Ok(Some(TicketApi {
            secret,
            config,
            integration_id: row.id,
        }));
    }
    Ok(None)
}
