//! The tools' JSON schemas.

use serde_json::{Map, Value, json};

use crate::mcp::tools::records::models::{Action, Kind, Model, find, models};

/// Every tool name the models answer, in the order the catalog lists them.
pub(crate) fn names() -> impl Iterator<Item = &'static str> {
    models().flat_map(|model| {
        [model.tools.list, model.tools.create, model.tools.update]
            .into_iter()
            .flatten()
    })
}

pub(super) fn schema_of(kind: Kind) -> Value {
    match kind {
        Kind::Text(max_length) => json!({ "maxLength": max_length, "type": "string" }),
        Kind::LongText => json!({ "type": "string" }),
        Kind::Bool => json!({ "type": "boolean" }),
        Kind::Int(minimum, maximum) | Kind::Minutes(minimum, maximum) => bounded(minimum, maximum),
        Kind::OptionalInt(minimum, maximum) => json!({ "anyOf": [bounded(minimum, maximum), { "type": "null" }] }),
        Kind::Choice(choices) => json!({ "enum": choices, "type": "string" }),
        Kind::Time => json!({ "format": "date-time", "type": "string" }),
        Kind::OptionalTime => json!({ "anyOf": [{ "format": "date-time", "type": "string" }, { "type": "null" }] }),
        Kind::Durations => json!({ "items": { "type": "string" }, "type": "array" }),
        Kind::Many { .. } => json!({ "items": { "type": "integer" }, "type": "array" }),
        Kind::Ref { .. } | Kind::Move => json!({ "type": "integer" }),
        Kind::OptionalRef { .. } => json!({ "anyOf": [{ "type": "integer" }, { "type": "null" }] }),
    }
}

pub(super) fn bounded(minimum: i64, maximum: i64) -> Value {
    if maximum == i64::MAX {
        json!({ "minimum": minimum, "type": "integer" })
    } else {
        json!({ "maximum": maximum, "minimum": minimum, "type": "integer" })
    }
}

pub(super) fn title(name: &str) -> String {
    name.split('_')
        .map(|word| {
            let mut letters = word.chars();
            letters.next().map_or_else(String::new, |first| {
                format!("{}{}", first.to_uppercase(), letters.as_str())
            })
        })
        .collect::<Vec<_>>()
        .join(" ")
}

pub(super) fn property(name: &str, mut schema: Value, about: &str) -> Value {
    if let Value::Object(map) = &mut schema {
        map.insert("description".to_owned(), json!(about));
        map.insert("title".to_owned(), json!(title(name)));
    }
    schema
}

/// The catalog entry of one tool, as Django's pydantic models write theirs.
pub(super) fn describe_tool(model: &Model, action: Action, name: &str) -> Value {
    let mut properties = Map::new();
    let mut required: Vec<&str> = Vec::new();
    if model.sphere.is_some() {
        properties.insert(
            "sphere_id".to_owned(),
            property(
                "sphere_id",
                json!({ "type": "integer" }),
                "The sphere the row belongs to (see list_spheres)",
            ),
        );
        required.push("sphere_id");
    }
    let noun = model.noun;
    let description = match action {
        Action::List => {
            properties.insert(
                "search".to_owned(),
                property(
                    "search",
                    json!({ "default": "", "type": "string" }),
                    "Only rows containing this text, in any case",
                ),
            );
            format!("List every {noun}, newest first; at most 200.")
        }
        Action::Create => {
            for field in model.fields.iter().filter(|field| field.kind.on_create()) {
                properties.insert(
                    field.name.to_owned(),
                    property(field.name, schema_of(field.kind), field.about),
                );
                if field.required {
                    required.push(field.name);
                }
            }
            format!("Add a {noun}, as Django's admin adds one.")
        }
        Action::Update => {
            properties.insert(
                "pk".to_owned(),
                property("pk", json!({ "type": "integer" }), "The row's id"),
            );
            required.push("pk");
            for field in model.fields {
                properties.insert(
                    field.name.to_owned(),
                    property(field.name, schema_of(field.kind), field.about),
                );
            }
            format!("Change a {noun}: only the fields sent change.")
        }
    };
    json!({
        "name": name,
        "description": description,
        "inputSchema": {
            "properties": properties,
            "required": required,
            "title": format!("_{}Input", title(name).replace(' ', "")),
            "type": "object",
        },
    })
}

/// The catalog entries of every tool the models answer.
pub(crate) fn describe() -> Vec<Value> {
    names()
        .filter_map(|name| find(name).map(|(model, action)| describe_tool(model, action, name)))
        .collect()
}
