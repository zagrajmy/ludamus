//! `PostHog`'s `rust-backend` feature flag, evaluated here from its polled definition.
//!
//! No request waits on `PostHog`. The evaluated entity is a sphere, with `sphere_host` and
//! `sphere_id` as its properties, so turning a sphere on is adding its host to the flag's release
//! condition.
//!
//! Only what a per-sphere rollout needs is read: release conditions that match those two
//! properties (`exact`, `is_not`, `icontains`, `not_icontains`) and a condition for everyone at
//! 100%. A definition that asks for anything else (a partial percentage, a cohort, a variant, a
//! group, another flag) is refused whole, and the rollout falls back to `ROLLOUT_DEFAULT`, rather
//! than half-read. `scripts/rollout_oracle.py` checks the answers against posthog-python's local
//! evaluation of the same definitions (`tests/fixtures/rollout-flags.json`).

use serde::Deserialize;
use serde_json::Value;

/// The flag's key in `PostHog`.
pub const KEY: &str = "rust-backend";

/// The sphere a request is for, as the flag sees it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Entity<'a> {
    pub id: i64,
    pub host: &'a str,
}

#[derive(Debug, Clone, Deserialize)]
struct Definition {
    key: String,
    #[serde(default)]
    active: bool,
    #[serde(default)]
    ensure_experience_continuity: Option<bool>,
    #[serde(default)]
    filters: Option<Filters>,
}

#[derive(Debug, Clone, Default, Deserialize)]
struct Filters {
    #[serde(default)]
    groups: Option<Vec<Group>>,
    #[serde(default)]
    aggregation_group_type_index: Option<Value>,
    #[serde(default)]
    multivariate: Option<Value>,
    #[serde(default)]
    feature_enrollment: Option<bool>,
    #[serde(default)]
    holdout: Option<Value>,
    #[serde(default)]
    super_groups: Option<Vec<Value>>,
}

#[derive(Debug, Clone, Deserialize)]
struct Group {
    #[serde(default)]
    properties: Option<Vec<Property>>,
    #[serde(default)]
    rollout_percentage: Option<f64>,
    #[serde(default)]
    variant: Option<String>,
    #[serde(default)]
    aggregation_group_type_index: Option<Value>,
}

#[derive(Debug, Clone, Deserialize)]
struct Property {
    key: String,
    #[serde(default)]
    value: Value,
    #[serde(default)]
    operator: Option<String>,
    #[serde(default, rename = "type")]
    kind: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Operator {
    Exact,
    IsNot,
    Contains,
    NotContains,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Subject {
    Host,
    Id,
}

/// One property filter: the sphere's host or id against lower-cased candidates.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Filter {
    subject: Subject,
    operator: Operator,
    candidates: Vec<String>,
}

/// The flag as this server can evaluate it: a sphere is on when every filter of any one
/// condition matches it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Flag {
    active: bool,
    conditions: Vec<Vec<Filter>>,
}

impl Flag {
    /// Whether `sphere` is served by the Rust backend.
    #[must_use]
    pub fn enabled(&self, sphere: Entity<'_>) -> bool {
        self.active
            && self
                .conditions
                .iter()
                .any(|filters| filters.iter().all(|filter| filter.matches(sphere)))
    }
}

impl Filter {
    fn matches(&self, sphere: Entity<'_>) -> bool {
        let actual = match self.subject {
            Subject::Host => sphere.host.to_lowercase(),
            Subject::Id => sphere.id.to_string(),
        };
        match self.operator {
            Operator::Exact => self.candidates.contains(&actual),
            Operator::IsNot => !self.candidates.contains(&actual),
            Operator::Contains => self.candidates.iter().any(|candidate| actual.contains(candidate)),
            Operator::NotContains => !self.candidates.iter().any(|candidate| actual.contains(candidate)),
        }
    }
}

/// A filter value as `PostHog` compares it: text as it is, a whole number as its digits.
fn candidate(value: &Value) -> Result<String, String> {
    match value {
        Value::String(text) if !matches!(text.to_lowercase().as_str(), "true" | "false") => Ok(text.to_lowercase()),
        Value::Number(number) if number.is_i64() || number.is_u64() => Ok(number.to_string()),
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_) | Value::Object(_) => {
            Err(format!("a filter value this server does not compare: {value}"))
        }
    }
}

fn filter(property: &Property) -> Result<Filter, String> {
    if property.kind.as_deref().is_some_and(|kind| kind != "person") {
        return Err(format!(
            "a `{}` filter: only person properties are read",
            property.kind.as_deref().unwrap_or_default()
        ));
    }
    let subject = match property.key.as_str() {
        "sphere_host" => Subject::Host,
        "sphere_id" => Subject::Id,
        other => {
            return Err(format!(
                "a filter on `{other}`: only sphere_host and sphere_id are known"
            ));
        }
    };
    let operator = match property.operator.as_deref().unwrap_or("exact") {
        "exact" => Operator::Exact,
        "is_not" => Operator::IsNot,
        "icontains" => Operator::Contains,
        "not_icontains" => Operator::NotContains,
        other => return Err(format!("the `{other}` operator")),
    };
    let listed = matches!(operator, Operator::Exact | Operator::IsNot);
    let candidates = match &property.value {
        Value::Array(values) if listed && !values.is_empty() => {
            values.iter().map(candidate).collect::<Result<Vec<_>, _>>()?
        }
        single @ (Value::Null
        | Value::Bool(_)
        | Value::Number(_)
        | Value::String(_)
        | Value::Array(_)
        | Value::Object(_)) => vec![candidate(single)?],
    };
    Ok(Filter {
        subject,
        operator,
        candidates,
    })
}

fn condition(group: &Group) -> Result<Vec<Filter>, String> {
    if group.variant.is_some() {
        return Err("a variant override".to_owned());
    }
    if group
        .aggregation_group_type_index
        .as_ref()
        .is_some_and(|index| !index.is_null())
    {
        return Err("a condition on a group".to_owned());
    }
    if group.rollout_percentage.is_some_and(|percentage| percentage < 100.0) {
        return Err("a rollout percentage under 100: spheres are turned on by name".to_owned());
    }
    group.properties.iter().flatten().map(filter).collect()
}

fn flag(definition: &Definition) -> Result<Flag, String> {
    let filters = definition.filters.clone().unwrap_or_default();
    if definition.ensure_experience_continuity == Some(true) {
        return Err("experience continuity".to_owned());
    }
    if filters
        .aggregation_group_type_index
        .as_ref()
        .is_some_and(|index| !index.is_null())
    {
        return Err("a group-based flag".to_owned());
    }
    if filters
        .multivariate
        .as_ref()
        .is_some_and(|variants| !variants.is_null())
    {
        return Err("variants".to_owned());
    }
    if filters.feature_enrollment == Some(true) {
        return Err("feature enrollment".to_owned());
    }
    if filters.holdout.as_ref().is_some_and(|holdout| !holdout.is_null()) {
        return Err("a holdout".to_owned());
    }
    if filters.super_groups.as_ref().is_some_and(|groups| !groups.is_empty()) {
        return Err("super conditions".to_owned());
    }
    let conditions = filters
        .groups
        .iter()
        .flatten()
        .map(condition)
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Flag {
        active: definition.active,
        conditions,
    })
}

/// The `rust-backend` flag out of `PostHog`'s `local_evaluation` answer: `None` when the
/// project has no such flag.
///
/// # Errors
///
/// Says what the answer or the flag's definition holds that this server does not evaluate.
pub fn parse(answer: &Value) -> Result<Option<Flag>, String> {
    let Some(flags) = answer.get("flags").and_then(Value::as_array) else {
        return Err("the answer lists no flags".to_owned());
    };
    let Some(found) = flags
        .iter()
        .find(|flag| flag.get("key").and_then(Value::as_str) == Some(KEY))
    else {
        return Ok(None);
    };
    let definition: Definition =
        serde_json::from_value(found.clone()).map_err(|error| format!("the flag does not parse: {error}"))?;
    flag(&definition)
        .map(Some)
        .map_err(|reason| format!("the `{}` flag uses {reason}", definition.key))
}
