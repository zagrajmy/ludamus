//! Django's `gates/mcp/protocol.py`: the stateless request/response subset of MCP's
//! Streamable HTTP transport. Each posted JSON-RPC message gets exactly one answer, or none
//! for a notification.

use serde_json::{Map, Value, json};

use crate::mcp::tools::{self, Actor, ToolError};

const PROTOCOL_VERSION: &str = "2025-06-18";
const KNOWN_PROTOCOL_VERSIONS: [&str; 3] = ["2025-03-26", PROTOCOL_VERSION, "2025-11-25"];
const SERVER_VERSION: &str = "0.1.0";

pub(crate) const PARSE_ERROR: i64 = -32700;
const INVALID_REQUEST: i64 = -32600;
const METHOD_NOT_FOUND: i64 = -32601;
const INVALID_PARAMS: i64 = -32602;

pub(crate) fn error_response(id: &Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

fn result(id: &Value, result: &Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "result": result })
}

fn initialize(params: &Map<String, Value>) -> Value {
    let requested = params.get("protocolVersion").and_then(Value::as_str);
    let version = requested
        .filter(|version| KNOWN_PROTOCOL_VERSIONS.contains(version))
        .unwrap_or(PROTOCOL_VERSION);
    json!({
        "protocolVersion": version,
        "capabilities": { "tools": { "listChanged": false } },
        "serverInfo": { "name": "ludamus", "title": "Zagrajmy", "version": SERVER_VERSION },
    })
}

fn text_result(id: &Value, text: &str, is_error: bool) -> Value {
    result(
        id,
        &json!({ "content": [{ "type": "text", "text": text }], "isError": is_error }),
    )
}

async fn call_tool(actor: &Actor, id: &Value, params: &Map<String, Value>) -> laravel::Result<Value> {
    let name = params.get("name");
    let empty = Map::new();
    let arguments = match params.get("arguments") {
        None | Some(Value::Null) => Some(&empty),
        Some(arguments) => arguments.as_object(),
    };
    let (Some(Value::String(name)), Some(arguments)) = (name, arguments) else {
        audit(actor, name, "invalid-params", &empty);
        return Ok(error_response(id, INVALID_PARAMS, "Invalid tool call params"));
    };
    let Some(outcome) = tools::call(actor, name, arguments).await else {
        audit(actor, params.get("name"), "unknown-tool", &empty);
        return Ok(error_response(id, INVALID_PARAMS, &format!("Unknown tool: {name}")));
    };
    let (label, text, is_error) = match outcome? {
        Ok(text) => ("ok", text, false),
        Err(ToolError::NotFound) => ("error", "Resource not found".to_owned(), true),
        Err(ToolError::Message(message)) => ("error", message, true),
    };
    audit(actor, params.get("name"), label, arguments);
    Ok(text_result(id, &text, is_error))
}

/// What a call was aimed at: the ids it named and how many rows each list held. A maintainer's
/// token carries no sphere or event, so without these the line never says where a write went.
/// Everything else a call carries can be personal and stays out.
fn target(arguments: &Map<String, Value>) -> Map<String, Value> {
    arguments
        .iter()
        .filter_map(|(key, value)| {
            let aimed = match value {
                Value::Number(_) if key == "id" || key.ends_with("_id") => value.clone(),
                Value::Array(ids) if key.ends_with("_ids") && ids.iter().all(Value::is_number) => value.clone(),
                Value::Array(rows) => json!({ "count": rows.len() }),
                Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Object(_) => return None,
            };
            Some((key.clone(), aimed))
        })
        .collect()
}

/// Django's audit line (#480), one per `tools/call`.
fn audit(actor: &Actor, name: Option<&Value>, outcome: &str, arguments: &Map<String, Value>) {
    let aimed_at = Value::Object(target(arguments));
    let (scope, sphere_id, event_id) = actor.grant.audit_fields();
    crate::note!(
        user_id = actor.user_id,
        scope,
        sphere_id,
        event_id,
        tool = ?name,
        outcome,
        aimed_at = %aimed_at,
        "mcp.tools_call"
    );
}

/// Django's `handle_message`: `None` for a notification, which gets no answer.
pub(crate) async fn handle(actor: &Actor, message: &Map<String, Value>) -> laravel::Result<Option<Value>> {
    let id = message.get("id").cloned().unwrap_or(Value::Null);
    let Some(method) = message.get("method").and_then(Value::as_str) else {
        return Ok(Some(error_response(&id, INVALID_REQUEST, "Invalid request")));
    };
    if id.is_null() {
        return Ok(None);
    }
    let empty = Map::new();
    let params = message.get("params").and_then(Value::as_object).unwrap_or(&empty);
    let answer = match method {
        "initialize" => result(&id, &initialize(params)),
        "ping" => result(&id, &json!({})),
        "tools/list" => result(&id, &json!({ "tools": tools::describe(actor.grant) })),
        "tools/call" => call_tool(actor, &id, params).await?,
        _ => error_response(&id, METHOD_NOT_FOUND, &format!("Method not found: {method}")),
    };
    Ok(Some(answer))
}
