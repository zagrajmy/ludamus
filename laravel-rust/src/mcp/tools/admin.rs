//! Maintainer tools for what staff did in Django's admin, which is not ported: account flags,
//! sphere memberships and restoring a deleted event. Django has no such tools; their catalog
//! entries live in `resources/mcp/maintainer-admin.jsonl`, after Django's own.

use serde_json::json;

use crate::admin::{self, Flag, Membership, Role};
use crate::mcp::args::Args;
use crate::mcp::json::dumps;
use crate::mcp::tools::{Outcome, ToolError, refuse};

async fn set_flag(mut args: Args, flag: Flag, field: &str) -> Outcome {
    let identifier = args.string("user");
    let value = args.flag(field, true);
    refuse!(args.finish());
    let Some(user_id) = admin::set_flag(&identifier, flag, value).await? else {
        return Ok(Err(ToolError::NotFound));
    };
    Ok(Ok(dumps(&json!({ "user_id": user_id, field: value }))))
}

pub(super) async fn set_user_staff(args: Args) -> Outcome {
    set_flag(args, Flag::Staff, "is_staff").await
}

pub(super) async fn set_user_superuser(args: Args) -> Outcome {
    set_flag(args, Flag::Superuser, "is_superuser").await
}

pub(super) async fn set_user_active(args: Args) -> Outcome {
    set_flag(args, Flag::Active, "is_active").await
}

pub(super) async fn set_sphere_role(mut args: Args) -> Outcome {
    let sphere_id = args.int("sphere_id");
    let identifier = args.string("user");
    let role = args.string("role");
    refuse!(args.finish());
    let parsed = match role.as_str() {
        "none" => None,
        other => match Role::parse(other) {
            Some(parsed) => Some(parsed),
            None => {
                return Ok(Err(ToolError::Message(
                    "role must be one of: manager, comms, none".to_owned(),
                )));
            }
        },
    };
    match admin::set_sphere_role(sphere_id, &identifier, parsed).await? {
        Membership::NoSphere | Membership::NoUser => Ok(Err(ToolError::NotFound)),
        Membership::Set { user_id } => Ok(Ok(dumps(
            &json!({ "sphere_id": sphere_id, "user_id": user_id, "role": role }),
        ))),
    }
}

pub(super) async fn restore_event(mut args: Args) -> Outcome {
    let event_id = args.int("event_id");
    refuse!(args.finish());
    if !admin::restore_event(event_id).await? {
        return Ok(Err(ToolError::NotFound));
    }
    Ok(Ok(dumps(&json!({ "restored": event_id }))))
}
