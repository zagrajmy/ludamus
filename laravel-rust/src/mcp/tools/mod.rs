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

use std::sync::LazyLock;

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

/// The signed grant, distinct from the two endpoint and OAuth scopes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Grant {
    Maintainer,
    Organizer,
    SphereOrganizer,
}

impl Grant {
    pub(crate) const fn as_str(self) -> &'static str {
        match self {
            Self::Maintainer => Scope::Maintainer.as_str(),
            Self::Organizer => Scope::Organizer.as_str(),
            Self::SphereOrganizer => "sphere_organizer",
        }
    }
}

/// Django's `ActorContext`: who calls, and which sphere and event the call may act on.
#[derive(Clone, Debug)]
pub(crate) struct Actor {
    pub(crate) user_id: i64,
    pub(crate) scope: Grant,
    pub(crate) sphere_id: Option<i64>,
    pub(crate) event_id: Option<i64>,
}

impl Actor {
    /// Django's `actor_sphere`.
    pub(crate) fn sphere(&self) -> Result<i64, ToolError> {
        self.sphere_id
            .ok_or_else(|| ToolError::Message("Organizer token has no sphere".to_owned()))
    }
}

/// What a client reads as an `isError` result.
#[derive(Debug)]
pub(crate) enum ToolError {
    /// Django's `NotFoundError`, worded "Resource not found".
    NotFound,
    Message(String),
}

pub(crate) type Outcome = laravel::Result<Result<String, ToolError>>;

/// Where a tool sits: maintainer-only, or an organizer tool the maintainer tier also serves
/// (with an `event_id` argument when the tool acts on the token's event).
#[derive(Clone, Copy)]
enum Kind {
    Maintainer,
    Organizer { needs_event: bool },
}

const fn organizer(needs_event: bool) -> Kind {
    Kind::Organizer { needs_event }
}

/// The ported tools, in Django's `_all_tools()` order.
const TOOLS: &[(&str, Kind)] = &[
    ("list_spheres", Kind::Maintainer),
    ("create_announcement", Kind::Maintainer),
    ("update_announcement", Kind::Maintainer),
    ("delete_announcement", Kind::Maintainer),
    ("get_sphere", organizer(false)),
    ("list_events", organizer(false)),
    ("get_event", organizer(false)),
    ("get_current_event", organizer(true)),
    ("list_spaces", organizer(false)),
    ("list_time_slots", organizer(false)),
    ("list_tracks", organizer(false)),
    ("list_proposal_categories", organizer(false)),
    ("list_personal_data_fields", organizer(false)),
    ("list_sessions", organizer(false)),
    ("list_facilitators", organizer(false)),
    ("create_space", organizer(true)),
    ("create_time_slot", organizer(true)),
    ("create_track", organizer(true)),
    ("create_proposal_category", organizer(true)),
    ("find_or_create_facilitator", organizer(true)),
    ("create_session", organizer(true)),
    ("create_sessions", organizer(true)),
    ("assign_session", organizer(true)),
    ("assign_sessions", organizer(true)),
    ("update_session", organizer(true)),
    ("update_space", organizer(true)),
    ("set_personal_data_field_type", organizer(true)),
    ("update_event", organizer(true)),
    ("set_event_image", organizer(true)),
    ("update_sphere_settings", organizer(false)),
    ("set_sphere_logo", organizer(false)),
    ("list_maps", organizer(false)),
    ("create_map", organizer(true)),
    ("update_map", organizer(true)),
    ("set_map_spaces", organizer(true)),
    ("delete_map", organizer(true)),
    ("create_event", organizer(false)),
    ("get_konwencik_settings", organizer(true)),
    ("update_konwencik_styles", organizer(true)),
    ("list_announcements", organizer(false)),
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
        (Grant::Maintainer, _) | (Grant::Organizer, Kind::Organizer { .. }) => Some(kind),
        (Grant::SphereOrganizer, Kind::Organizer { .. }) if name != "get_current_event" => Some(kind),
        _ => None,
    }
}

static ORGANIZER_TOOLS: LazyLock<Vec<Value>> = LazyLock::new(|| catalog_tools(Grant::Organizer, ORGANIZER_CATALOG));

fn catalog_tools(scope: Grant, catalog: &str) -> Vec<Value> {
    catalog
        .lines()
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
        .filter(|tool| {
            tool.get("name")
                .and_then(Value::as_str)
                .is_some_and(|name| served_kind(scope, name).is_some())
        })
        .collect()
}

/// Django's `ToolRegistry.describe()` for the tier: the ported tools, as Django lists them.
pub(crate) fn describe(scope: Grant) -> Vec<Value> {
    match scope {
        Grant::Maintainer => {
            let mut tools = catalog_tools(scope, MAINTAINER_CATALOG);
            tools.extend(catalog_tools(scope, ADMIN_CATALOG));
            tools.extend(records::describe());
            tools.extend(deletes::describe());
            tools
        }
        Grant::Organizer => ORGANIZER_TOOLS.clone(),
        Grant::SphereOrganizer => catalog_tools(scope, SPHERE_ORGANIZER_CATALOG),
    }
}

/// `None` when the tier has no such tool (Django's `UnknownToolError`).
pub(crate) async fn call(actor: &Actor, name: &str, arguments: &Map<String, Value>) -> Option<Outcome> {
    let kind = served_kind(actor.scope, name)?;
    let args = Args::new(arguments.clone());
    Some(match kind {
        Kind::Maintainer => run(actor, name, args).await,
        Kind::Organizer { needs_event } => run_organizer(actor.clone(), name, args, needs_event).await,
    })
}

pub(crate) async fn live_event_in_sphere(sphere_id: i64, event_id: i64) -> laravel::Result<bool> {
    Ok(laravel::db::query!(
        "SELECT id FROM event WHERE id = {event_id} AND sphere_id = {sphere_id} AND deleted_at IS NULL"
    )
    .scalar::<i64>()
    .await?
    .is_some())
}

/// Django's `TargetedOrganizerTool`: bind only the targets this grant lets the caller select.
async fn run_organizer(mut actor: Actor, name: &str, mut args: Args, needs_event: bool) -> Outcome {
    if actor.scope == Grant::Maintainer {
        actor.sphere_id = Some(args.int("sphere_id"));
        args.strip(&["sphere_id"]);
    }
    if needs_event && actor.scope != Grant::Organizer {
        actor.event_id = Some(if actor.scope == Grant::SphereOrganizer {
            args.strict_positive_int("event_id")
        } else {
            args.int("event_id")
        });
        args.strip(&["event_id"]);
    }

    // SAFETY: once wrapper targets are stripped, only the base tool's arguments are legal.
    let properties = ORGANIZER_TOOLS
        .iter()
        .find(|tool| tool.get("name").and_then(Value::as_str) == Some(name))
        .and_then(|tool| tool.pointer("/inputSchema/properties"))
        .and_then(Value::as_object);
    let Some(properties) = properties else {
        return Ok(Err(ToolError::NotFound));
    };
    args.forbid_extra(&properties.keys().map(String::as_str).collect::<Vec<_>>());
    refuse!(args.finish());
    if actor.scope == Grant::SphereOrganizer
        && let Some(event_id) = actor.event_id
        && !live_event_in_sphere(refuse!(actor.sphere()), event_id).await?
    {
        return Ok(Err(ToolError::NotFound));
    }
    run(&actor, name, args).await
}

async fn run(actor: &Actor, name: &str, args: Args) -> Outcome {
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
        "get_sphere" => sphere::get_sphere(actor, args).await,
        "list_announcements" => sphere::list_announcements(actor, args).await,
        "list_events" => events::list_events(actor, args).await,
        "get_event" => events::get_event(actor, args).await,
        "get_current_event" => events::get_current_event(actor, args).await,
        "list_spaces" => programme::list_spaces(actor, args).await,
        "list_time_slots" => programme::list_time_slots(actor, args).await,
        "list_tracks" => programme::list_tracks(actor, args).await,
        "list_proposal_categories" => programme::list_proposal_categories(actor, args).await,
        "list_personal_data_fields" => programme::list_personal_data_fields(actor, args).await,
        "list_sessions" => programme::list_sessions(actor, args).await,
        "list_facilitators" => programme::list_facilitators(actor, args).await,
        "create_space" => writes::create_space(actor, args).await,
        "update_space" => writes::update_space(actor, args).await,
        "create_session" => imports::create_session(actor, args).await,
        "create_sessions" => imports::create_sessions(actor, args).await,
        "assign_session" => imports::assign_session(actor, args).await,
        "assign_sessions" => imports::assign_sessions(actor, args).await,
        "update_session" => sessions::update_session(actor, args).await,
        "set_personal_data_field_type" => sessions::set_personal_data_field_type(actor, args).await,
        "create_time_slot" => writes::create_time_slot(actor, args).await,
        "create_track" => writes::create_track(actor, args).await,
        "create_proposal_category" => programme::create_proposal_category(actor, args).await,
        "find_or_create_facilitator" => writes::find_or_create_facilitator(actor, args).await,
        "update_event" => settings::update_event(actor, args).await,
        "set_event_image" => settings::set_event_image(actor, args).await,
        "update_sphere_settings" => settings::update_sphere_settings(actor, args).await,
        "set_sphere_logo" => settings::set_sphere_logo(actor, args).await,
        "create_event" => settings::create_event(actor, args).await,
        "get_konwencik_settings" => konwencik::get_konwencik_settings(actor, args).await,
        "update_konwencik_styles" => konwencik::update_konwencik_styles(actor, args).await,
        "list_maps" => programme::list_maps(actor, args).await,
        "create_map" => programme::create_map(actor, args).await,
        "update_map" => programme::update_map(actor, args).await,
        "set_map_spaces" => programme::set_map_spaces(actor, args).await,
        "delete_map" => programme::delete_map(actor, args).await,
        _ => match records::find(name) {
            Some((model, action)) => records::call(model, action, args).await,
            None => deletes::call(actor, name, args)
                .await
                .unwrap_or(Ok(Err(ToolError::NotFound))),
        },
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
        let organizer = names(Grant::Organizer);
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
