//! Maintainer tools for what staff did in Django's admin, which is not ported: account flags,
//! sphere memberships and restoring a deleted event. Django has no such tools; their catalog
//! entries live in `resources/mcp/maintainer-admin.jsonl`, after Django's own.

use serde_json::json;

use crate::admin::{self, Flag, Membership, Role};
use crate::mcp::args::Args;
use crate::mcp::json::dumps;
use crate::mcp::tools::{Outcome, ToolError, refuse};

/// The admin form's `title` and `url` limits.
const TITLE_MAX_LENGTH: usize = 255;
const URL_MAX_LENGTH: usize = 512;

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

pub(super) async fn send_notification(mut args: Args) -> Outcome {
    let user_ids = args.ints("user_ids");
    let kind = args.string("kind");
    let title = args.text("title", TITLE_MAX_LENGTH);
    let body = args.string_or("body", "");
    let url = args.string_or("url", "");
    refuse!(args.finish());
    if !admin::NOTIFICATION_KINDS.contains(&kind.as_str()) {
        return Ok(Err(ToolError::Message(format!(
            "kind must be one of: {}",
            admin::NOTIFICATION_KINDS.join(", ")
        ))));
    }
    if url.chars().count() > URL_MAX_LENGTH {
        return Ok(Err(ToolError::Message(format!(
            "url must be at most {URL_MAX_LENGTH} characters"
        ))));
    }
    let sent = admin::ring_as_written(&user_ids, (&kind, &title, &body, &url)).await?;
    Ok(Ok(dumps(&json!({ "sent": sent }))))
}
