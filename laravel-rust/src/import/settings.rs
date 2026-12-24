//! Django's import recipe (`pacts/propose.py`: `ImportSettings`, `QuestionTarget`,
//! `FieldDefinition` and the option values) and the form's questions (`SourceQuestion`), read
//! as pydantic reads them and written as `model_dump_json` writes them, so a recipe either app
//! saved reads the same in the other.

use indexmap::IndexMap;
use serde::{Deserialize, Serialize};

pub(crate) const AVAILABILITY_TARGET: &str = "session.availability";

/// Django's `DayPart`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum DayPart {
    Morning,
    Afternoon,
    Evening,
    Night,
}

impl DayPart {
    pub(crate) fn parse(raw: &str) -> Option<Self> {
        match raw {
            "morning" => Some(Self::Morning),
            "afternoon" => Some(Self::Afternoon),
            "evening" => Some(Self::Evening),
            "night" => Some(Self::Night),
            _ => None,
        }
    }

    pub(crate) const fn value(self) -> &'static str {
        match self {
            Self::Morning => "morning",
            Self::Afternoon => "afternoon",
            Self::Evening => "evening",
            Self::Night => "night",
        }
    }
}

/// Django's `AvailabilitySpec`: a programme day and the part of it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct AvailabilitySpec {
    #[serde(default = "availability_tag")]
    pub(crate) to: String,
    pub(crate) day: String,
    pub(crate) part: DayPart,
}

fn availability_tag() -> String {
    "availability".to_owned()
}

fn duration_tag() -> String {
    "duration".to_owned()
}

/// Django's `EntityRef`: a track or category, by name and slug.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct EntityRef {
    pub(crate) name: String,
    pub(crate) slug: String,
}

/// Django's `DurationSpec`: an ISO 8601 length.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct DurationSpec {
    #[serde(default = "duration_tag")]
    pub(crate) to: String,
    pub(crate) iso: String,
}

/// Django's `QuestionValue`, in the order pydantic's smart union settles a dict.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub(crate) enum QuestionValue {
    Availability(AvailabilitySpec),
    Availabilities(Vec<AvailabilitySpec>),
    Entity(EntityRef),
    Duration(DurationSpec),
}

impl QuestionValue {
    pub(crate) fn availabilities(&self) -> Vec<&AvailabilitySpec> {
        match self {
            Self::Availability(spec) => vec![spec],
            Self::Availabilities(specs) => specs.iter().collect(),
            Self::Entity(_) | Self::Duration(_) => Vec::new(),
        }
    }
}

/// Django's `QuestionTarget`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct QuestionTarget {
    #[serde(default)]
    pub(crate) to: Option<String>,
    #[serde(default)]
    pub(crate) ignore: bool,
    #[serde(default)]
    pub(crate) values: IndexMap<String, QuestionValue>,
    #[serde(default)]
    pub(crate) overrides: IndexMap<String, String>,
    #[serde(default)]
    pub(crate) catchall: Option<EntityRef>,
    #[serde(default)]
    pub(crate) confirmed: bool,
}

impl QuestionTarget {
    /// The target's `to`, or the empty string for none.
    pub(crate) fn to(&self) -> &str {
        self.to.as_deref().unwrap_or_default()
    }
}

/// Django's `FieldDefinition`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct FieldDefinition {
    #[serde(default)]
    pub(crate) name: String,
    #[serde(default = "text_type", rename = "type")]
    pub(crate) kind: String,
    #[serde(default)]
    pub(crate) multiple: bool,
    #[serde(default)]
    pub(crate) allow_custom: bool,
    #[serde(default)]
    pub(crate) options: Vec<String>,
}

fn text_type() -> String {
    "text".to_owned()
}

/// Django's `FieldDefinitions`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct FieldDefinitions {
    #[serde(default)]
    pub(crate) personal_fields: IndexMap<String, FieldDefinition>,
    #[serde(default)]
    pub(crate) session_fields: IndexMap<String, FieldDefinition>,
}

/// Django's `ImportSettings`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct ImportSettings {
    #[serde(default)]
    pub(crate) questions: IndexMap<String, QuestionTarget>,
    #[serde(default)]
    pub(crate) definitions: FieldDefinitions,
    #[serde(default = "first_row")]
    pub(crate) header_row: i64,
    #[serde(default)]
    pub(crate) unique_key_columns: Vec<String>,
    #[serde(default)]
    pub(crate) facilitator_key_columns: Vec<String>,
    #[serde(default)]
    pub(crate) sheet_headers: Vec<String>,
}

const fn first_row() -> i64 {
    1
}

impl Default for ImportSettings {
    fn default() -> Self {
        Self {
            questions: IndexMap::new(),
            definitions: FieldDefinitions::default(),
            header_row: 1,
            unique_key_columns: Vec::new(),
            facilitator_key_columns: Vec::new(),
            sheet_headers: Vec::new(),
        }
    }
}

impl ImportSettings {
    /// `ImportSettings.model_validate_json(raw or "{}")`.
    ///
    /// # Errors
    ///
    /// Returns serde's error for a blob pydantic would refuse too.
    pub(crate) fn parse(raw: &str) -> Result<Self, serde_json::Error> {
        let raw = if raw.is_empty() { "{}" } else { raw };
        serde_json::from_str(raw)
    }

    /// `ImportSettings.model_validate_json`, an unreadable blob as empty settings.
    pub(crate) fn read(raw: &str) -> Self {
        Self::parse(raw).unwrap_or_else(|error| {
            tracing::warn!(%error, "unreadable import settings read as empty");
            Self::default()
        })
    }

    /// `model_dump_json()`: compact, every field, in declaration order.
    pub(crate) fn dump(&self) -> String {
        serde_json::to_string(self).unwrap_or_else(|_| "{}".to_owned())
    }
}

/// Django's `SourceQuestion`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct SourceQuestion {
    pub(crate) title: String,
    #[serde(default = "text_type")]
    pub(crate) field_type: String,
    #[serde(default)]
    pub(crate) is_multiple: bool,
    #[serde(default)]
    pub(crate) allow_custom: bool,
    #[serde(default)]
    pub(crate) options: Vec<String>,
}

impl SourceQuestion {
    pub(crate) fn text(title: &str) -> Self {
        Self {
            title: title.to_owned(),
            field_type: text_type(),
            is_multiple: false,
            allow_custom: false,
            options: Vec::new(),
        }
    }
}

/// `TypeAdapter(list[SourceQuestion]).validate_json`, an unreadable snapshot as empty.
pub(crate) fn read_questions(raw: &str) -> Vec<SourceQuestion> {
    serde_json::from_str(raw).unwrap_or_else(|error| {
        tracing::warn!(%error, "unreadable questions snapshot read as empty");
        Vec::new()
    })
}

/// `TypeAdapter(list[SourceQuestion]).dump_json`.
pub(crate) fn dump_questions(questions: &[SourceQuestion]) -> String {
    serde_json::to_string(questions).unwrap_or_else(|_| "[]".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_recipe_reads_and_writes_as_pydantic_does() {
        let raw = r#"{"questions":{"Days":{"to":"session.availability","values":{"Sat":{"day":"2025-05-03","part":"morning"},"Both":[{"day":"2025-05-03","part":"evening"}]}},"Block":{"to":"track","values":{"RPG":{"name":"RPG","slug":"rpg"}},"catchall":{"name":"Other","slug":"other"}},"Length":{"to":"session.duration","values":{"2h":{"iso":"PT2H"}}}}}"#;
        let settings = ImportSettings::parse(raw).unwrap_or_default();
        assert_eq!(
            settings.dump(),
            r#"{"questions":{"Days":{"to":"session.availability","ignore":false,"values":{"Sat":{"to":"availability","day":"2025-05-03","part":"morning"},"Both":[{"to":"availability","day":"2025-05-03","part":"evening"}]},"overrides":{},"catchall":null,"confirmed":false},"Block":{"to":"track","ignore":false,"values":{"RPG":{"name":"RPG","slug":"rpg"}},"overrides":{},"catchall":{"name":"Other","slug":"other"},"confirmed":false},"Length":{"to":"session.duration","ignore":false,"values":{"2h":{"to":"duration","iso":"PT2H"}},"overrides":{},"catchall":null,"confirmed":false}},"definitions":{"personal_fields":{},"session_fields":{}},"header_row":1,"unique_key_columns":[],"facilitator_key_columns":[],"sheet_headers":[]}"#,
            "every default written, in the order pydantic writes it"
        );
        assert!(
            ImportSettings::parse("{not valid json").is_err(),
            "a broken blob is refused"
        );
        assert_eq!(
            ImportSettings::parse("").ok(),
            Some(ImportSettings::default()),
            "empty is {{}}"
        );
    }
}
