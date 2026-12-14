//! The two JSON spellings an MCP answer is made of. Django's `JsonResponse` writes the
//! JSON-RPC envelope with `json.dumps` defaults (`", "` and `": "` between items, every
//! non-ASCII character escaped), and the tools write their text with pydantic's
//! `model_dump_json(indent=2)` (two-space indent, UTF-8 kept), which is serde's pretty form.

use serde::Serialize;
use serde_json::Value;
use std::fmt::Write as _;

/// Python's `json.dumps` string: quotes, backslashes and control characters escaped, and
/// every character outside ASCII as `\uXXXX` (a surrogate pair above the BMP).
fn write_string(out: &mut String, text: &str) {
    out.push('"');
    for character in text.chars() {
        match character {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            '\u{8}' => out.push_str("\\b"),
            '\u{c}' => out.push_str("\\f"),
            ' '..='~' => out.push(character),
            _ => {
                let mut units = [0; 2];
                for unit in character.encode_utf16(&mut units) {
                    write!(out, "\\u{unit:04x}").unwrap_or_default();
                }
            }
        }
    }
    out.push('"');
}

fn write_value(out: &mut String, value: &Value, separators: (&str, &str)) {
    match value {
        Value::Null => out.push_str("null"),
        Value::Bool(flag) => out.push_str(if *flag { "true" } else { "false" }),
        Value::Number(number) => out.push_str(&number.to_string()),
        Value::String(text) => write_string(out, text),
        Value::Array(items) => {
            out.push('[');
            for (index, item) in items.iter().enumerate() {
                if index > 0 {
                    out.push_str(separators.0);
                }
                write_value(out, item, separators);
            }
            out.push(']');
        }
        Value::Object(map) => {
            out.push('{');
            for (index, (key, item)) in map.iter().enumerate() {
                if index > 0 {
                    out.push_str(separators.0);
                }
                write_string(out, key);
                out.push_str(separators.1);
                write_value(out, item, separators);
            }
            out.push('}');
        }
    }
}

/// `json.dumps(value)`: what Django's `JsonResponse` sends.
#[must_use]
pub(crate) fn dumps(value: &impl Serialize) -> String {
    let value = serde_json::to_value(value).unwrap_or_else(|error| {
        tracing::error!(%error, "MCP answer could not be written");
        Value::Null
    });
    let mut out = String::new();
    write_value(&mut out, &value, (", ", ": "));
    out
}

/// `json.dumps(value, separators=(",", ":"))`, keys in the order the value holds them.
#[must_use]
pub(crate) fn compact(value: &Value) -> String {
    let mut out = String::new();
    write_value(&mut out, value, (",", ":"));
    out
}

/// pydantic's `model_dump_json(indent=2)`.
#[must_use]
pub(crate) fn pretty(value: &impl Serialize) -> String {
    serde_json::to_string_pretty(value).unwrap_or_else(|error| {
        tracing::error!(%error, "MCP tool result could not be written");
        String::new()
    })
}

/// A datetime Django stores as UTC text, as pydantic writes an aware UTC datetime:
/// `2027-01-01T19:00:00Z`, with microseconds only when there are some.
#[must_use]
pub(crate) fn iso(stored: &str) -> String {
    let stored = stored.trim_end_matches("+00:00");
    let (seconds, fraction) = stored.split_once('.').unwrap_or((stored, ""));
    let seconds = seconds.replacen(' ', "T", 1);
    if fraction.trim_end_matches('0').is_empty() {
        format!("{seconds}Z")
    } else {
        format!("{seconds}.{fraction:0<6}Z")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_the_envelope_as_python_does() {
        let value = serde_json::json!({"jsonrpc": "2.0", "id": 1, "result": {"a": [1, 2], "b": "Zażółć 🎲"}});
        assert_eq!(
            dumps(&value),
            r#"{"jsonrpc": "2.0", "id": 1, "result": {"a": [1, 2], "b": "Za\u017c\u00f3\u0142\u0107 \ud83c\udfb2"}}"#
        );
    }

    #[test]
    fn writes_datetimes_as_pydantic_does() {
        assert_eq!(iso("2027-01-01 19:00:00"), "2027-01-01T19:00:00Z");
        assert_eq!(iso("2027-01-01 19:00:00.000000"), "2027-01-01T19:00:00Z");
        assert_eq!(iso("2026-12-19 16:01:33.339961"), "2026-12-19T16:01:33.339961Z");
    }

    #[test]
    fn escapes_what_python_escapes() {
        assert_eq!(dumps(&"a\"b\\c\nd\u{1}"), r#""a\"b\\c\nd\u0001""#);
    }
}
