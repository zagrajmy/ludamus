//! Django's MCP tool set (`gates/mcp/tools.py` and its siblings), in the order Django
//! registers it. Organizer tokens fix the sphere and either fix an event or let each call
//! select one. Maintainers supply both targets and have their own tools too.
//! What each tool tells a client about itself (description and input schema) is Django's
//! own `tools/list`, kept in `resources/mcp/`.

mod admin;
mod deletes;
mod events;
mod imports;
mod konwencik;
mod programme;
mod record_models;
mod records;
mod sessions;
mod settings;
mod sphere;
mod staff;
mod writes;

use serde_json::{Map, Value};

use crate::mcp::args::Args;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Scope {
    Maintainer,
    Organizer,
}

impl Scope {
    pub(crate) const fn as_str(self) -> &'static str {
        match self {
            Self::Maintainer => "maintainer",
            Self::Organizer => "organizer",
        }
    }
}

pub(crate) const SPHERE_ORGANIZER: &str = "sphere_organizer";

/// The signed grant, distinct from the two endpoint and OAuth scopes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Grant {
    Maintainer,
    Sphere { sphere_id: i64 },
    Event { sphere_id: i64, event_id: i64 },
}

impl Grant {
    pub(crate) const fn audit_fields(self) -> (&'static str, Option<i64>, Option<i64>) {
        match self {
            Self::Maintainer => (Scope::Maintainer.as_str(), None, None),
            Self::Sphere { sphere_id } => (SPHERE_ORGANIZER, Some(sphere_id), None),
            Self::Event { sphere_id, event_id } => (Scope::Organizer.as_str(), Some(sphere_id), Some(event_id)),
        }
    }
}

#[derive(Debug)]
pub(crate) struct Actor {
    pub(crate) user_id: i64,
    pub(crate) grant: Grant,
}

/// The event selected for one tool call. Handlers check membership before use.
struct EventTarget {
    user: i64,
    sphere: i64,
    event: i64,
}

/// What a client reads as an `isError` result.
#[derive(Debug)]
pub(crate) enum ToolError {
    /// Django's `NotFoundError`, worded "Resource not found".
    NotFound,
    Message(String),
}

pub(crate) type Outcome = laravel::Result<Result<String, ToolError>>;

#[derive(Clone, Copy)]
enum Kind {
    Maintainer,
    Sphere,
    /// Even an event grant may read a sibling event by id.
    SiblingRead,
    /// Requires a token-bound event unless the caller is a maintainer.
    BoundEvent,
    Event,
}

/// The ported tools, in Django's `build_registry()` order.
const TOOLS: &[(&str, Kind)] = &[
    ("list_spheres", Kind::Maintainer),
    ("create_announcement", Kind::Maintainer),
    ("update_announcement", Kind::Maintainer),
    ("delete_announcement", Kind::Maintainer),
    ("get_sphere", Kind::Sphere),
    ("list_events", Kind::Sphere),
    ("get_event", Kind::Sphere),
    ("get_current_event", Kind::BoundEvent),
    ("list_spaces", Kind::SiblingRead),
    ("list_time_slots", Kind::SiblingRead),
    ("list_tracks", Kind::SiblingRead),
    ("list_proposal_categories", Kind::SiblingRead),
    ("list_personal_data_fields", Kind::SiblingRead),
    ("list_sessions", Kind::SiblingRead),
    ("list_facilitators", Kind::SiblingRead),
    ("create_space", Kind::Event),
    ("create_time_slot", Kind::Event),
    ("create_track", Kind::Event),
    ("create_proposal_category", Kind::Event),
    ("find_or_create_facilitator", Kind::Event),
    ("create_session", Kind::Event),
    ("create_sessions", Kind::Event),
    ("assign_session", Kind::Event),
    ("assign_sessions", Kind::Event),
    ("update_session", Kind::Event),
    ("update_space", Kind::Event),
    ("set_personal_data_field_type", Kind::Event),
    ("update_event", Kind::Event),
    ("set_event_image", Kind::Event),
    ("update_sphere_settings", Kind::Sphere),
    ("set_sphere_logo", Kind::Sphere),
    ("list_maps", Kind::SiblingRead),
    ("create_map", Kind::Event),
    ("update_map", Kind::Event),
    ("set_map_spaces", Kind::Event),
    ("delete_map", Kind::Event),
    ("create_event", Kind::Sphere),
    ("get_konwencik_settings", Kind::Event),
    ("update_konwencik_styles", Kind::Event),
    ("list_announcements", Kind::Sphere),
    // NOTE: not Django's: the admin's work, which is not ported (see `admin.rs`).
    ("set_user_staff", Kind::Maintainer),
    ("set_user_superuser", Kind::Maintainer),
    ("set_user_active", Kind::Maintainer),
    ("set_sphere_role", Kind::Maintainer),
    ("restore_event", Kind::Maintainer),
    ("send_notification", Kind::Maintainer),
    ("decide_notice", Kind::Maintainer),
    ("decide_chat_report", Kind::Maintainer),
    ("delete_reported_messages", Kind::Maintainer),
    ("send_statement_of_reasons", Kind::Maintainer),
    ("set_user_age_band", Kind::Maintainer),
    ("create_user", Kind::Maintainer),
    ("find_users", Kind::Maintainer),
    ("find_events", Kind::Maintainer),
    ("list_enrollment_configs", Kind::Maintainer),
    ("create_enrollment_config", Kind::Maintainer),
    ("update_enrollment_config", Kind::Maintainer),
    ("update_proposal_settings", Kind::Maintainer),
    ("list_ticket_types", Kind::Maintainer),
    ("create_ticket_type", Kind::Maintainer),
    ("update_ticket_type", Kind::Maintainer),
    ("refund_ticket_order", Kind::Maintainer),
    ("set_admin_image", Kind::Maintainer),
    ("set_session_field_value", Kind::Maintainer),
];

const MAINTAINER_CATALOG: &str = include_str!("../../../resources/mcp/maintainer.jsonl");
const ORGANIZER_CATALOG: &str = include_str!("../../../resources/mcp/organizer.jsonl");
const SPHERE_ORGANIZER_CATALOG: &str = include_str!("../../../resources/mcp/sphere_organizer.jsonl");
/// The maintainer tools Django does not have, listed after its own.
const ADMIN_CATALOG: &str = include_str!("../../../resources/mcp/maintainer-admin.jsonl");

fn kind(name: &str) -> Option<Kind> {
    TOOLS
        .iter()
        .find(|(known, _)| *known == name)
        .map(|(_, kind)| *kind)
        .or_else(|| records::find(name).map(|_| Kind::Maintainer))
        .or_else(|| deletes::NAMES.contains(&name).then_some(Kind::Maintainer))
}

/// Listing and calling use the same allowlist, regardless of the token holder's role.
fn served_kind(grant: Grant, name: &str) -> Option<Kind> {
    let kind = kind(name)?;
    match (grant, kind) {
        (Grant::Maintainer, _) => Some(kind),
        (_, Kind::Maintainer) | (Grant::Sphere { .. }, Kind::BoundEvent) => None,
        _ => Some(kind),
    }
}

fn catalog_tools(grant: Grant, catalog: &str) -> Vec<Value> {
    catalog
        .lines()
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
        .filter(|tool| {
            tool.get("name")
                .and_then(Value::as_str)
                .is_some_and(|name| served_kind(grant, name).is_some())
        })
        .collect()
}

/// Django's `ToolRegistry.describe()` for the tier: the ported tools, as Django lists them.
pub(crate) fn describe(grant: Grant) -> Vec<Value> {
    match grant {
        Grant::Maintainer => {
            let mut tools = catalog_tools(grant, MAINTAINER_CATALOG);
            tools.extend(catalog_tools(grant, ADMIN_CATALOG));
            tools.extend(records::describe());
            tools.extend(deletes::describe());
            tools
        }
        Grant::Event { .. } => catalog_tools(grant, ORGANIZER_CATALOG),
        Grant::Sphere { .. } => catalog_tools(grant, SPHERE_ORGANIZER_CATALOG),
    }
}

/// `None` when the tier has no such tool (Django's `UnknownToolError`).
pub(crate) async fn call(actor: &Actor, name: &str, arguments: &Map<String, Value>) -> Option<Outcome> {
    let kind = served_kind(actor.grant, name)?;
    let mut args = Args::new(arguments.clone());
    if matches!(kind, Kind::Maintainer) {
        return Some(run_maintainer(actor, name, args).await);
    }

    // NOTE: leave any validation errors for the handler to report with its own fields.
    let sphere_id = match actor.grant {
        Grant::Maintainer => args.int("sphere_id"),
        Grant::Sphere { sphere_id } | Grant::Event { sphere_id, .. } => {
            args.forbid("sphere_id");
            sphere_id
        }
    };
    args.strip(&["sphere_id"]);
    if matches!(kind, Kind::Sphere) {
        args.forbid("event_id");
        return Some(run_sphere(sphere_id, name, args).await);
    }
    let event_id = match (kind, actor.grant) {
        (Kind::SiblingRead, _) | (_, Grant::Maintainer) => args.int("event_id"),
        (_, Grant::Sphere { .. }) => args.strict_positive_int("event_id"),
        (_, Grant::Event { event_id, .. }) => {
            args.forbid("event_id");
            event_id
        }
    };
    args.strip(&["event_id"]);
    let target = EventTarget {
        user: actor.user_id,
        sphere: sphere_id,
        event: event_id,
    };
    Some(run_event(&target, name, args).await)
}

async fn run_maintainer(actor: &Actor, name: &str, args: Args) -> Outcome {
    match name {
        "list_spheres" => sphere::list_spheres(args).await,
        "set_user_staff" => admin::set_user_staff(args).await,
        "set_user_superuser" => admin::set_user_superuser(args).await,
        "set_user_active" => admin::set_user_active(args).await,
        "set_sphere_role" => admin::set_sphere_role(args).await,
        "restore_event" => admin::restore_event(args).await,
        "send_notification" => admin::send_notification(args).await,
        "decide_notice" => admin::decide_notice(args).await,
        "decide_chat_report" => admin::decide_chat_report(args).await,
        "delete_reported_messages" => admin::delete_reported_messages(args).await,
        "send_statement_of_reasons" => admin::send_statement_of_reasons(args).await,
        "set_user_age_band" => admin::set_user_age_band(args).await,
        "create_user" => admin::create_user(args).await,
        "find_users" => staff::find_users(args).await,
        "find_events" => staff::find_events(args).await,
        "list_enrollment_configs" => staff::list_enrollment_configs(args).await,
        "create_enrollment_config" => staff::create_enrollment_config(args).await,
        "update_enrollment_config" => staff::update_enrollment_config(args).await,
        "update_proposal_settings" => staff::update_proposal_settings(args).await,
        "list_ticket_types" => staff::list_ticket_types(args).await,
        "create_ticket_type" => staff::create_ticket_type(args).await,
        "update_ticket_type" => staff::update_ticket_type(args).await,
        "refund_ticket_order" => staff::refund_ticket_order(args).await,
        "set_admin_image" => staff::set_admin_image(args).await,
        "set_session_field_value" => staff::set_session_field_value(args).await,
        "create_announcement" => sphere::create_announcement(args).await,
        "update_announcement" => sphere::update_announcement(args).await,
        "delete_announcement" => sphere::delete_announcement(args).await,
        _ => match records::find(name) {
            Some((model, action)) => records::call(model, action, args).await,
            None => deletes::call(actor, name, args)
                .await
                .unwrap_or(Ok(Err(ToolError::NotFound))),
        },
    }
}

async fn run_sphere(sphere_id: i64, name: &str, args: Args) -> Outcome {
    match name {
        "get_sphere" => sphere::get_sphere(sphere_id, args).await,
        "list_announcements" => sphere::list_announcements(sphere_id, args).await,
        "list_events" => events::list_events(sphere_id, args).await,
        "get_event" => events::get_event(sphere_id, args).await,
        "update_sphere_settings" => settings::update_sphere_settings(sphere_id, args).await,
        "set_sphere_logo" => settings::set_sphere_logo(sphere_id, args).await,
        "create_event" => settings::create_event(sphere_id, args).await,
        _ => Ok(Err(ToolError::NotFound)),
    }
}

async fn run_event(target: &EventTarget, name: &str, args: Args) -> Outcome {
    match name {
        "get_current_event" => events::get_current_event(target, args).await,
        "list_spaces" => programme::list_spaces(target, args).await,
        "list_time_slots" => programme::list_time_slots(target, args).await,
        "list_tracks" => programme::list_tracks(target, args).await,
        "list_proposal_categories" => programme::list_proposal_categories(target, args).await,
        "list_personal_data_fields" => programme::list_personal_data_fields(target, args).await,
        "list_sessions" => programme::list_sessions(target, args).await,
        "list_facilitators" => programme::list_facilitators(target, args).await,
        "create_space" => writes::create_space(target, args).await,
        "update_space" => writes::update_space(target, args).await,
        "create_session" => imports::create_session(target, args).await,
        "create_sessions" => imports::create_sessions(target, args).await,
        "assign_session" => imports::assign_session(target, args).await,
        "assign_sessions" => imports::assign_sessions(target, args).await,
        "update_session" => sessions::update_session(target, args).await,
        "set_personal_data_field_type" => sessions::set_personal_data_field_type(target, args).await,
        "create_time_slot" => writes::create_time_slot(target, args).await,
        "create_track" => writes::create_track(target, args).await,
        "create_proposal_category" => programme::create_proposal_category(target, args).await,
        "find_or_create_facilitator" => writes::find_or_create_facilitator(target, args).await,
        "update_event" => settings::update_event(target, args).await,
        "set_event_image" => settings::set_event_image(target, args).await,
        "get_konwencik_settings" => konwencik::get_konwencik_settings(target, args).await,
        "update_konwencik_styles" => konwencik::update_konwencik_styles(target, args).await,
        "list_maps" => programme::list_maps(target, args).await,
        "create_map" => programme::create_map(target, args).await,
        "update_map" => programme::update_map(target, args).await,
        "set_map_spaces" => programme::set_map_spaces(target, args).await,
        "delete_map" => programme::delete_map(target, args).await,
        _ => Ok(Err(ToolError::NotFound)),
    }
}

/// Stops a tool at its first refusal, the way a raised error ends a Django tool.
macro_rules! refuse {
    ($result:expr) => {
        match $result {
            Ok(value) => value,
            Err(error) => return Ok(Err(error)),
        }
    };
}
pub(crate) use refuse;

#[cfg(test)]
mod tests {
    use super::*;

    /// Django's `test_tools_list`: the maintainer tier lists its own tools first, then every
    /// organizer tool in the organizer tier's order, then the admin tools Django does not have.
    #[test]
    fn lists_tools_in_djangos_order() {
        let names = |scope| {
            describe(scope)
                .iter()
                .filter_map(|tool| tool.get("name").and_then(Value::as_str).map(str::to_owned))
                .collect::<Vec<_>>()
        };
        let organizer = names(Grant::Event {
            sphere_id: 1,
            event_id: 1,
        });
        let maintainer = names(Grant::Maintainer);
        let own = [
            "list_spheres",
            "create_announcement",
            "update_announcement",
            "delete_announcement",
        ];
        let admin: Vec<String> = ADMIN_CATALOG
            .lines()
            .filter_map(|line| line.split('"').nth(3).map(str::to_owned))
            .chain(records::schema::names().map(str::to_owned))
            .chain(deletes::NAMES.map(str::to_owned))
            .collect();
        let django_end = maintainer.len().saturating_sub(admin.len());
        assert_eq!(maintainer.get(..own.len()), Some(own.map(str::to_owned).as_slice()));
        assert_eq!(maintainer.get(own.len()..django_end), Some(organizer.as_slice()));
        assert_eq!(
            maintainer.get(django_end..),
            Some(admin.as_slice()),
            "the tools Django lacks come after its own"
        );
        assert_eq!(
            organizer.len().saturating_add(own.len()).saturating_add(admin.len()),
            TOOLS
                .len()
                .saturating_add(records::schema::names().count())
                .saturating_add(deletes::NAMES.len())
        );
        let django_order: Vec<&str> = ORGANIZER_CATALOG
            .lines()
            .filter_map(|line| line.split('"').nth(3))
            .filter(|name| kind(name).is_some())
            .collect();
        assert_eq!(organizer, django_order);
    }

    #[test]
    fn a_maintainer_names_the_sphere_and_the_event() {
        let tools = describe(Grant::Maintainer);
        let required = |name: &str| {
            tools
                .iter()
                .find(|tool| tool.get("name").and_then(Value::as_str) == Some(name))
                .and_then(|tool| tool.pointer("/inputSchema/required").cloned())
        };
        assert_eq!(required("get_sphere"), Some(serde_json::json!(["sphere_id"])));
        assert_eq!(
            required("get_current_event"),
            Some(serde_json::json!(["sphere_id", "event_id"]))
        );
    }
}
