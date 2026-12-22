//! Arguments read into column values, and the SQL they become.

use laravel::db::sqlx::AssertSqlSafe;
use laravel::db::{self, Value as Bound};
use serde_json::Value;

use crate::dialect::{DjangoDuration, JsonText, on_postgres};
use crate::http::handlers::panel_category_config::normalize;
use crate::mcp::args::Args;
use crate::mcp::tools::records::models::{Field, Kind, Model};
use crate::stamp::Stamp;

pub(super) const MICROSECONDS_PER_MINUTE: i64 = 60_000_000;

/// A value read from a call, ready to bind.
#[derive(Clone)]
pub(super) enum Typed {
    Text(String),
    Bool(bool),
    Int(Option<i64>),
    Time(Option<Stamp>),
    /// JSON text for a `JSONField`.
    Json(String),
    /// Microseconds for a `DurationField`.
    Duration(i64),
}

impl Typed {
    fn bound(&self) -> Bound<'_> {
        match self {
            Self::Text(text) => Bound::Text(Some(std::borrow::Cow::Borrowed(text.as_str()))),
            Self::Bool(flag) => Bound::Boolean(Some(*flag)),
            Self::Int(number) => Bound::BigInteger(*number),
            Self::Time(Some(stamp)) => <Bound<'_> as From<&Stamp>>::from(stamp),
            Self::Time(None) => <Stamp as db::Nullable>::null(),
            Self::Json(text) => <Bound<'_> as From<&JsonText<&str>>>::from(&JsonText(text.as_str())),
            Self::Duration(micros) => <Bound<'_> as From<&DjangoDuration>>::from(&DjangoDuration(*micros)),
        }
    }
}

/// Reads the field from the call when it was sent; notes what is wrong with it.
pub(super) fn read(args: &mut Args, field: &Field) -> Option<Typed> {
    let name = field.name;
    if !args.sent(name) {
        return None;
    }
    let nullable = matches!(
        field.kind,
        Kind::OptionalInt(..) | Kind::OptionalTime | Kind::OptionalRef { .. }
    );
    if nullable && args.is_null(name) {
        return Some(if matches!(field.kind, Kind::OptionalTime) {
            Typed::Time(None)
        } else {
            Typed::Int(None)
        });
    }
    match field.kind {
        Kind::Text(max_length) => {
            let text = args.string(name);
            if text.chars().count() > max_length {
                args.invalid_length(name, max_length);
            }
            Some(Typed::Text(text))
        }
        Kind::LongText => Some(Typed::Text(args.string(name))),
        Kind::Bool => Some(Typed::Bool(args.flag(name, false))),
        Kind::Int(minimum, maximum) | Kind::OptionalInt(minimum, maximum) => {
            let number = args.int(name);
            args.at_least(name, Some(number), minimum);
            if number > maximum {
                args.problem(name, &format!("Input should be less than or equal to {maximum}"));
            }
            Some(Typed::Int(Some(number)))
        }
        Kind::Ref { .. } | Kind::OptionalRef { .. } | Kind::Move => Some(Typed::Int(Some(args.int(name)))),
        Kind::Minutes(minimum, maximum) => {
            let minutes = args.int(name);
            args.at_least(name, Some(minutes), minimum);
            if minutes > maximum {
                args.problem(name, &format!("Input should be less than or equal to {maximum}"));
            }
            Some(Typed::Duration(minutes.saturating_mul(MICROSECONDS_PER_MINUTE)))
        }
        Kind::Durations => Some(Typed::Json(durations(args, name))),
        Kind::Many { .. } => None,
        Kind::Choice(choices) => Some(Typed::Text(args.choice(name, choices))),
        Kind::Time | Kind::OptionalTime => Some(Typed::Time(Some(args.datetime(name).stored))),
    }
}

/// The lengths sent, each rebuilt as the category page writes it (`normalize_duration`).
pub(super) fn durations(args: &mut Args, name: &str) -> String {
    let sent: Vec<String> = args
        .raw(name)
        .and_then(|raw| serde_json::from_value(raw).ok())
        .unwrap_or_else(|| {
            args.problem(name, "Input should be a valid list");
            Vec::new()
        });
    let mut lengths: Vec<String> = Vec::new();
    for length in &sent {
        match normalize(length) {
            Some(length) if !lengths.contains(&length) => lengths.push(length),
            Some(_) => {}
            None => args.invalid(
                name,
                &format!("{length} is not a length such as PT2H30M, a day at most"),
            ),
        }
    }
    Value::from(lengths).to_string()
}

/// What a new row holds in a field the call left out: Django's model default.
pub(super) fn default_of(field: &Field) -> Typed {
    match field.kind {
        Kind::Text(_) | Kind::LongText => Typed::Text(String::new()),
        Kind::Bool => Typed::Bool(false),
        Kind::Int(..) | Kind::OptionalInt(..) | Kind::Ref { .. } | Kind::OptionalRef { .. } | Kind::Move => {
            Typed::Int(None)
        }
        Kind::Durations | Kind::Many { .. } => Typed::Json("[]".to_owned()),
        Kind::Minutes(..) => Typed::Duration(0),
        Kind::Choice(choices) => Typed::Text(choices.first().copied().unwrap_or_default().to_owned()),
        Kind::Time | Kind::OptionalTime => Typed::Time(None),
    }
}

/// Builds SQL with the database's own placeholders.
pub(super) struct Sql {
    pub(super) text: String,
    pub(super) values: Vec<Typed>,
}

impl Sql {
    pub(super) fn new(text: &str) -> Self {
        Self {
            text: text.to_owned(),
            values: Vec::new(),
        }
    }

    pub(super) fn push(&mut self, text: &str) -> &mut Self {
        self.text.push_str(text);
        self
    }

    pub(super) fn bind(&mut self, value: Typed) -> &mut Self {
        // NOTE: Postgres takes an `interval` only through the cast; SQLite's integer passes it.
        let interval = matches!(value, Typed::Duration(_));
        self.values.push(value);
        if interval {
            self.text.push_str("CAST(");
        }
        if on_postgres() {
            self.text.push('$');
            self.text.push_str(&self.values.len().to_string());
        } else {
            self.text.push('?');
        }
        if interval {
            self.text.push_str(" AS INTERVAL)");
        }
        self
    }

    pub(super) fn query(&self) -> laravel::Result<db::AnyQuery<'_>> {
        let mut query = db::default_connection()?.query(AssertSqlSafe(self.text.clone()));
        for value in &self.values {
            query = query.bind(value.bound());
        }
        Ok(query)
    }
}

pub(super) fn quoted(name: &str) -> String {
    format!("\"{name}\"")
}

/// Whether a row of `table` with this id exists in `sphere_id` (when `sphere` says where it
/// sits).
pub(super) async fn exists_in(
    table: &str,
    sphere: Option<&str>,
    id: i64,
    sphere_id: Option<i64>,
) -> laravel::Result<bool> {
    let mut sql = Sql::new(&format!("SELECT x.id FROM {} x WHERE x.id = ", quoted(table)));
    sql.bind(Typed::Int(Some(id)));
    if let (Some(expression), Some(sphere_id)) = (sphere, sphere_id) {
        sql.push(&format!(" AND {expression} = "));
        sql.bind(Typed::Int(Some(sphere_id)));
    }
    Ok(sql.query()?.scalar::<i64>().await?.is_some())
}

/// The row `pk` of the model, when it sits in the call's sphere.
pub(crate) async fn owned(model: &Model, pk: i64, sphere_id: Option<i64>) -> laravel::Result<bool> {
    let mut sql = Sql::new(&format!("SELECT t.id FROM {} t WHERE t.id = ", quoted(model.table)));
    sql.bind(Typed::Int(Some(pk)));
    if let (Some(expression), Some(sphere_id)) = (model.sphere, sphere_id) {
        sql.push(&format!(" AND {expression} = "));
        sql.bind(Typed::Int(Some(sphere_id)));
    }
    Ok(sql.query()?.scalar::<i64>().await?.is_some())
}
