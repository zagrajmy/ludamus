//! Django's chat endpoints the client calls on every page (`gates/web/django/parley/`): the pass
//! `/parley/bootstrap/` hands out, the people search and the conversation list.

mod conversations;
mod copy;
mod directory;
mod groups;
mod membership;
mod pass;
mod report;
mod rooms;

use laravel::http::Json;
use laravel::prelude::*;
use serde_json::{Map, Value, json};

use crate::http::context::Context;
use crate::http::middleware::MalformedBody;

pub(crate) use conversations::{conversation_list, title_for};
pub(crate) use directory::{block, full_name, people, unblock};
pub(crate) use groups::{add_members, create_group, remove_member, start_direct};
pub(crate) use membership::{accept, decline, leave, rename};
pub(crate) use pass::bootstrap;
pub(crate) use report::report;

fn refused(status: StatusCode, error: &str) -> Response {
    (status, Json(json!({ "error": error }))).into_response()
}

fn signed_in(context: &Context) -> Result<i64, Response> {
    context
        .viewer
        .as_ref()
        .map(|viewer| viewer.id)
        .ok_or_else(|| refused(StatusCode::UNAUTHORIZED, "authentication_required"))
}

/// Django's `ParleyConversationError` as its answer: `not_found` and `forbidden` keep their
/// status, every other code is a 422.
fn conversation_error(code: &str) -> Response {
    let status = match code {
        "not_found" => StatusCode::NOT_FOUND,
        "forbidden" => StatusCode::FORBIDDEN,
        _ => StatusCode::UNPROCESSABLE_ENTITY,
    };
    refused(status, code)
}

/// The JSON body as Django's `_body` reads it: no body is an empty object, and a body that
/// does not parse is nothing at all (a 422 `invalid`).
fn body_object(request: &Request) -> Option<Map<String, Value>> {
    if request.extension::<MalformedBody>().is_some() {
        return None;
    }
    match request.parse::<Value>() {
        Ok(Value::Object(object)) => Some(object),
        Ok(_) | Err(_) => Some(Map::new()),
    }
}

/// A text field that may be left out; the framework hands an empty one over as null.
fn text_field(body: &Map<String, Value>, key: &str) -> Option<String> {
    match body.get(key) {
        None | Some(Value::Null) => Some(String::new()),
        Some(Value::String(text)) => Some(text.clone()),
        Some(_) => None,
    }
}
