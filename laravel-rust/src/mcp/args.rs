//! A tool's arguments, read the way pydantic validates Django's input models in lax mode:
//! every field is checked, each failure is noted as `field: message` in pydantic's words,
//! and the call is refused with all of them at once.

use serde_json::{Map, Value};

use crate::mcp::tools::ToolError;

enum Read<T> {
    Valid(T),
    Missing,
    Invalid,
}

pub(crate) struct Args {
    map: Map<String, Value>,
    errors: Vec<String>,
}

const REQUIRED: &str = "Field required";
const NOT_INT: &str = "Input should be a valid integer";
const NOT_BOOL: &str = "Input should be a valid boolean";
const NOT_STRING: &str = "Input should be a valid string";

fn int(value: &Value) -> Result<i64, &'static str> {
    match value {
        Value::Bool(flag) => Ok(i64::from(*flag)),
        Value::Number(number) => number.as_i64().map_or_else(
            || match number.as_f64() {
                Some(float) if float.fract() == 0.0 => format!("{float:.0}").parse().map_err(|_unparsed| NOT_INT),
                _ => Err("Input should be a valid integer, got a number with a fractional part"),
            },
            Ok,
        ),
        Value::String(text) => text
            .trim()
            .parse()
            .map_err(|_unparsed| "Input should be a valid integer, unable to parse string as an integer"),
        Value::Null | Value::Array(_) | Value::Object(_) => Err(NOT_INT),
    }
}

fn boolean(value: &Value) -> Result<bool, &'static str> {
    const UNREADABLE: &str = "Input should be a valid boolean, unable to interpret input";
    match value {
        Value::Bool(flag) => Ok(*flag),
        Value::Number(number) => match number.as_i64() {
            Some(0) => Ok(false),
            Some(1) => Ok(true),
            _ => Err(UNREADABLE),
        },
        Value::String(text) => match text.trim().to_lowercase().as_str() {
            "0" | "off" | "f" | "false" | "n" | "no" => Ok(false),
            "1" | "on" | "t" | "true" | "y" | "yes" => Ok(true),
            _ => Err(UNREADABLE),
        },
        Value::Null | Value::Array(_) | Value::Object(_) => Err(NOT_BOOL),
    }
}

/// A timezone-aware datetime as a tool read it: Django's stored UTC form, and the value as
/// pydantic writes the input back (in its own offset, `Z` for UTC).
#[derive(Clone, Debug, Default)]
pub(crate) struct Aware {
    pub(crate) stored: crate::stamp::Stamp,
    pub(crate) echoed: String,
}

/// The offset an ISO-8601 string ends with, in seconds east of UTC.
fn offset_seconds(text: &str) -> Option<i64> {
    if text.ends_with(['Z', 'z']) {
        return Some(0);
    }
    let sign_at = text.rfind(['+', '-']).filter(|at| *at > 10)?;
    let (_, tail) = text.split_at_checked(sign_at)?;
    let digits: String = tail.chars().filter(char::is_ascii_digit).collect();
    let hours: i64 = digits.get(..2)?.parse().ok()?;
    let minutes: i64 = digits.get(2..4).map_or(Some(0), |minutes| minutes.parse().ok())?;
    let seconds = hours.checked_mul(3600)?.checked_add(minutes.checked_mul(60)?)?;
    if tail.starts_with('-') {
        seconds.checked_neg()
    } else {
        Some(seconds)
    }
}

fn echo(instant: laravel::time::Timestamp, offset: i64) -> String {
    let shifted = instant
        .checked_add(laravel::time::SignedDuration::from_secs(offset))
        .unwrap_or(instant);
    let utc = crate::mcp::json::iso(&crate::http::context::stored(shifted));
    if offset == 0 {
        return utc;
    }
    let sign = if offset < 0 { '-' } else { '+' };
    let magnitude = offset.unsigned_abs();
    let hours = magnitude.checked_div(3600).unwrap_or_default();
    let minutes = magnitude
        .checked_rem(3600)
        .and_then(|rest| rest.checked_div(60))
        .unwrap_or_default();
    format!("{}{sign}{hours:02}:{minutes:02}", utc.trim_end_matches('Z'))
}

/// The first problem pydantic's date parser (speedate) reports for a string that is no
/// datetime, as far as the date part goes.
fn unparsed_datetime(text: &str) -> &'static str {
    let bytes = text.as_bytes();
    let digits =
        |range: std::ops::Range<usize>| bytes.get(range).is_some_and(|part| part.iter().all(u8::is_ascii_digit));
    if bytes.len() < 10 {
        "Input should be a valid datetime or date, input is too short"
    } else if !digits(0..4) {
        "Input should be a valid datetime or date, invalid character in year"
    } else if bytes.get(4) != Some(&b'-') || bytes.get(7) != Some(&b'-') && digits(5..7) {
        "Input should be a valid datetime or date, invalid date separator, expected `-`"
    } else if !digits(5..7) {
        "Input should be a valid datetime or date, invalid character in month"
    } else if !digits(8..10) {
        "Input should be a valid datetime or date, invalid character in day"
    } else {
        "Input should be a valid datetime"
    }
}

/// Unix time as pydantic reads a number: seconds, or milliseconds past `2e10`.
fn unix(number: Option<i64>) -> Option<laravel::time::Timestamp> {
    const MILLISECONDS_FROM: i64 = 20_000_000_000;
    let number = number?;
    if number.abs() > MILLISECONDS_FROM {
        laravel::time::Timestamp::from_millisecond(number).ok()
    } else {
        laravel::time::Timestamp::from_second(number).ok()
    }
}

/// Pydantic's `datetime` with Django's `require_aware_datetime`: an ISO-8601 instant with an
/// offset, or Unix seconds.
fn aware_datetime(value: &Value) -> Result<Aware, &'static str> {
    const INVALID: &str = "Input should be a valid datetime";
    let (instant, offset) = match value {
        Value::Number(number) => (unix(number.as_i64()).ok_or(INVALID)?, 0),
        // NOTE: pydantic reads a string of digits as Unix time too.
        Value::String(text) if !text.trim().is_empty() && text.trim().chars().all(|digit| digit.is_ascii_digit()) => {
            (unix(text.trim().parse().ok()).ok_or(INVALID)?, 0)
        }
        Value::String(text) => match text.trim().parse::<laravel::time::Timestamp>() {
            Ok(instant) => (instant, offset_seconds(text.trim()).unwrap_or(0)),
            Err(_unparsed) if text.trim().parse::<laravel::time::civil::DateTime>().is_ok() => {
                return Err("Value error, must be timezone-aware");
            }
            Err(_unparsed) => return Err(unparsed_datetime(text.trim())),
        },
        Value::Null | Value::Bool(_) | Value::Array(_) | Value::Object(_) => return Err(INVALID),
    };
    Ok(Aware {
        stored: crate::http::context::stored(instant),
        echoed: echo(instant, offset),
    })
}

impl Args {
    pub(crate) const fn new(map: Map<String, Value>) -> Self {
        Self {
            map,
            errors: Vec::new(),
        }
    }

    /// Drops arguments a wrapper has already read, so the tool never sees them.
    pub(crate) fn strip(&mut self, fields: &[&str]) {
        for field in fields {
            self.map.remove(*field);
        }
    }

    fn note(&mut self, field: &str, message: &str) {
        self.errors.push(format!("{field}: {message}"));
    }

    /// The field's value parsed, `Missing` when the call left it out, or `Invalid` (noted).
    fn read<T>(&mut self, field: &str, parse: fn(&Value) -> Result<T, &'static str>) -> Read<T> {
        let Some(value) = self.map.get(field) else {
            return Read::Missing;
        };
        match parse(value) {
            Ok(parsed) => Read::Valid(parsed),
            Err(message) => {
                self.note(field, message);
                Read::Invalid
            }
        }
    }

    fn required<T: Default>(&mut self, field: &str, parse: fn(&Value) -> Result<T, &'static str>) -> T {
        match self.read(field, parse) {
            Read::Valid(value) => value,
            Read::Missing => {
                self.note(field, REQUIRED);
                T::default()
            }
            Read::Invalid => T::default(),
        }
    }

    pub(crate) fn int(&mut self, field: &str) -> i64 {
        self.required(field, int)
    }

    /// Pydantic's `int` with `strict=True, gt=0`: in particular, true is not id 1.
    pub(crate) fn strict_positive_int(&mut self, field: &str) -> i64 {
        self.required(field, |value| match value.as_i64() {
            Some(id) if id > 0 => Ok(id),
            Some(_) => Err("Input should be greater than 0"),
            None => Err(NOT_INT),
        })
    }

    pub(crate) fn flag(&mut self, field: &str, default: bool) -> bool {
        match self.read(field, boolean) {
            Read::Valid(value) => value,
            Read::Missing | Read::Invalid => default,
        }
    }

    pub(crate) fn string(&mut self, field: &str) -> String {
        self.required(field, |value| value.as_str().map(str::to_owned).ok_or(NOT_STRING))
    }

    /// A required `list[int]`: each item that fails is noted under `field.index`.
    pub(crate) fn ints(&mut self, field: &str) -> Vec<i64> {
        let Some(value) = self.map.get(field).cloned() else {
            self.note(field, REQUIRED);
            return Vec::new();
        };
        let Value::Array(items) = value else {
            self.note(field, "Input should be a valid list");
            return Vec::new();
        };
        let mut read = Vec::with_capacity(items.len());
        for (index, item) in items.iter().enumerate() {
            match int(item) {
                Ok(number) => read.push(number),
                Err(message) => self.note(&format!("{field}.{index}"), message),
            }
        }
        read
    }

    /// A required string enum: pydantic's "Input should be 'a' or 'b'" for anything else.
    pub(crate) fn choice(&mut self, field: &str, choices: &[&str]) -> String {
        let Some(value) = self.map.get(field).cloned() else {
            self.note(field, REQUIRED);
            return String::new();
        };
        if let Some(text) = value.as_str().filter(|text| choices.contains(text)) {
            return text.to_owned();
        }
        let quoted: Vec<String> = choices.iter().map(|choice| format!("'{choice}'")).collect();
        let listed = match quoted.split_last() {
            Some((last, rest)) if !rest.is_empty() => format!("{} or {last}", rest.join(", ")),
            _ => quoted.concat(),
        };
        self.note(field, &format!("Input should be {listed}"));
        String::new()
    }

    /// Whether the field holds a string at all.
    pub(crate) fn is_string(&self, field: &str) -> bool {
        self.map.get(field).is_some_and(Value::is_string)
    }

    /// Whether the field holds exactly this string (a `Literal` member of a union).
    pub(crate) fn is(&self, field: &str, literal: &str) -> bool {
        self.map.get(field).and_then(Value::as_str) == Some(literal)
    }

    /// A required timezone-aware datetime, in Django's stored form.
    pub(crate) fn datetime(&mut self, field: &str) -> Aware {
        self.required(field, aware_datetime)
    }

    /// An optional field: absent or null is `None`.
    fn optional<T>(&mut self, field: &str, parse: fn(&Value) -> Result<T, &'static str>) -> Option<T> {
        if self.map.get(field).is_none_or(Value::is_null) {
            return None;
        }
        match self.read(field, parse) {
            Read::Valid(value) => Some(value),
            Read::Missing | Read::Invalid => None,
        }
    }

    pub(crate) fn optional_int(&mut self, field: &str) -> Option<i64> {
        self.optional(field, int)
    }

    pub(crate) fn optional_string(&mut self, field: &str) -> Option<String> {
        self.optional(field, |value| value.as_str().map(str::to_owned).ok_or(NOT_STRING))
    }

    /// A `str` field with a default.
    pub(crate) fn string_or(&mut self, field: &str, default: &str) -> String {
        match self.read(field, |value| value.as_str().map(str::to_owned).ok_or(NOT_STRING)) {
            Read::Valid(value) => value,
            Read::Missing | Read::Invalid => default.to_owned(),
        }
    }

    /// Pydantic's `ge` on a number already read.
    pub(crate) fn at_least(&mut self, field: &str, value: Option<i64>, minimum: i64) {
        if value.is_some_and(|value| value < minimum) {
            self.note(field, &format!("Input should be greater than or equal to {minimum}"));
        }
    }

    /// Django's `NonBlankName`: stripped, 1 to 255 characters. `None` when an optional one
    /// is left out.
    pub(crate) fn name(&mut self, field: &str, required: bool) -> Option<String> {
        let value = if required {
            Some(self.string(field))
        } else {
            self.optional_string(field)
        }?;
        let value = value.trim().to_owned();
        let length = value.chars().count();
        if length == 0 && self.map.get(field).is_some_and(Value::is_string) {
            self.note(field, "String should have at least 1 character");
        } else if length > 255 {
            self.note(field, "String should have at most 255 characters");
        }
        Some(value)
    }

    /// An optional `list[int]` that defaults to empty.
    pub(crate) fn optional_ints(&mut self, field: &str) -> Vec<i64> {
        if self.map.get(field).is_none() {
            return Vec::new();
        }
        self.ints(field)
    }

    /// A string pydantic caps with `max_length`.
    pub(crate) fn text(&mut self, field: &str, max_length: usize) -> String {
        let value = self.string(field);
        if value.chars().count() > max_length {
            let message = format!("String should have at most {max_length} characters");
            self.note(field, &message);
        }
        value
    }

    /// The field's value as sent.
    pub(crate) fn raw(&self, field: &str) -> Option<Value> {
        self.map.get(field).cloned()
    }

    /// A problem a tool's own reader found, worded already.
    pub(crate) fn problem(&mut self, field: &str, message: &str) {
        self.note(field, message);
    }

    /// Whether the call sent the field as null.
    pub(crate) fn is_null(&self, field: &str) -> bool {
        self.map.get(field).is_some_and(Value::is_null)
    }

    /// Whether the call sent the field at all, null included (pydantic's `model_fields_set`).
    pub(crate) fn sent(&self, field: &str) -> bool {
        self.map.contains_key(field)
    }

    /// An optional `bool`: absent or null is `None`.
    pub(crate) fn optional_flag(&mut self, field: &str) -> Option<bool> {
        self.optional(field, boolean)
    }

    /// An optional timezone-aware datetime: absent or null is `None`.
    pub(crate) fn optional_datetime(&mut self, field: &str) -> Option<Aware> {
        self.optional(field, aware_datetime)
    }

    /// An optional string enum: absent or null is `None`, anything else as `choice` reads it.
    pub(crate) fn optional_choice(&mut self, field: &str, choices: &[&str]) -> Option<String> {
        if self.map.get(field).is_none_or(Value::is_null) {
            return None;
        }
        Some(self.choice(field, choices))
    }

    /// Remove a forbidden wrapper argument so a strict tool won't report it twice.
    pub(crate) fn forbid(&mut self, field: &str) {
        if self.map.remove(field).is_some() {
            self.note(field, "Extra inputs are not permitted");
        }
    }

    /// Pydantic's `extra="forbid"`: every argument the model does not name is refused.
    pub(crate) fn forbid_extra(&mut self, known: &[&str]) {
        let extra: Vec<String> = self
            .map
            .keys()
            .filter(|key| !known.contains(&key.as_str()))
            .cloned()
            .collect();
        for key in extra {
            self.note(&key, "Extra inputs are not permitted");
        }
    }

    /// An `int` field with a default.
    pub(crate) fn int_or(&mut self, field: &str, default: i64) -> i64 {
        match self.read(field, int) {
            Read::Valid(value) => value,
            Read::Missing | Read::Invalid => default,
        }
    }

    /// Pydantic's `max_length` on a string read without one.
    pub(crate) fn invalid_length(&mut self, field: &str, max_length: usize) {
        self.note(field, &format!("String should have at most {max_length} characters"));
    }

    /// A field validator's refusal, as pydantic words a `ValueError`.
    pub(crate) fn invalid(&mut self, field: &str, message: &str) {
        self.note(field, &format!("Value error, {message}"));
    }

    /// A required `list` of one input model with pydantic's `min_length` and `max_length`:
    /// each item is read by `item` from its own arguments, its problems noted under
    /// `field.index`. `None` when anything in the list was refused.
    pub(crate) fn models<T>(
        &mut self,
        field: &str,
        model: &str,
        (min_length, max_length): (usize, usize),
        item: impl Fn(&mut Self) -> T,
    ) -> Option<Vec<T>> {
        let Some(value) = self.map.get(field).cloned() else {
            self.note(field, REQUIRED);
            return None;
        };
        let Value::Array(items) = value else {
            self.note(field, "Input should be a valid list");
            return None;
        };
        let before = self.errors.len();
        let mut read = Vec::with_capacity(items.len());
        for (index, raw) in items.into_iter().enumerate() {
            let Value::Object(map) = raw else {
                let message = format!("Input should be a valid dictionary or instance of {model}");
                self.note(&format!("{field}.{index}"), &message);
                continue;
            };
            let mut nested = Self::new(map);
            read.push(item(&mut nested));
            self.errors.extend(
                nested
                    .errors
                    .into_iter()
                    .map(|error| format!("{field}.{index}.{error}")),
            );
        }
        if self.errors.len() > before {
            return None;
        }
        if read.len() < min_length {
            let message = format!(
                "List should have at least {min_length} item after validation, not {}",
                read.len()
            );
            self.note(field, &message);
            return None;
        }
        if read.len() > max_length {
            let message = format!(
                "List should have at most {max_length} items after validation, not {}",
                read.len()
            );
            self.note(field, &message);
            return None;
        }
        Some(read)
    }

    /// Refuses the call with every problem noted, as Django's `validate_arguments` words it.
    pub(crate) fn finish(self) -> Result<(), ToolError> {
        if self.errors.is_empty() {
            return Ok(());
        }
        Err(ToolError::Message(format!(
            "Invalid arguments: {}",
            self.errors.join("; ")
        )))
    }
}
