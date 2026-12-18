//! What SQLite and Postgres spell differently, in one place (README, Postgres).
//!
//! The rest of the app writes SQL both databases run; `scripts/sqlite-only.sh` keeps it so and
//! skips this module, where the two spellings sit side by side.

use std::borrow::Cow;

use laravel::db::{self, Driver, Value};

/// Whether the default connection is Postgres.
#[must_use]
pub(crate) fn on_postgres() -> bool {
    db::default_connection().is_ok_and(|connection| connection.driver() == Driver::Postgres)
}

/// Ids for `IN ({...ids})`, which the query macro refuses empty: an empty list becomes `[0]`,
/// an id no row has, since Django's ids count from 1.
#[must_use]
pub(crate) fn id_list<'a>(ids: impl IntoIterator<Item = &'a i64>) -> Vec<i64> {
    let ids: Vec<i64> = ids.into_iter().copied().collect();
    if ids.is_empty() { vec![0] } else { ids }
}

/// A new value for a Django `UUIDField`, such as the user's `privacy_revision`: Django keeps one as
/// 32 hex digits on SQLite and as a `uuid` on Postgres, which takes no text parameter.
#[derive(Clone, Debug)]
pub(crate) struct DjangoUuid(laravel::str::Uuid);

impl DjangoUuid {
    #[must_use]
    pub(crate) fn random() -> Self {
        Self(laravel::str::uuid())
    }
}

impl<'a> From<&'a DjangoUuid> for Value<'a> {
    fn from(uuid: &'a DjangoUuid) -> Self {
        if on_postgres() {
            Value::Uuid(Some(uuid.0))
        } else {
            Value::Text(Some(Cow::Owned(uuid.0.simple().to_string())))
        }
    }
}

impl<'a> From<&&'a DjangoUuid> for Value<'a> {
    fn from(uuid: &&'a DjangoUuid) -> Self {
        <Value<'a> as From<&'a DjangoUuid>>::from(uuid)
    }
}

/// A value for a Django `DurationField`, such as a category's `offer_claim_window`: Django keeps
/// one as microseconds (`bigint`) on SQLite and as an `interval` on Postgres. Bind it as
/// `CAST({window} AS INTERVAL)`, which leaves SQLite's integer as it is, and read the column as
/// `CAST(... AS TEXT)` through [`micros_from_text`].
#[derive(Clone, Copy, Debug)]
pub(crate) struct DjangoDuration(pub(crate) i64);

impl From<&DjangoDuration> for Value<'_> {
    fn from(duration: &DjangoDuration) -> Self {
        if on_postgres() {
            Value::Text(Some(Cow::Owned(format!("{} microseconds", duration.0))))
        } else {
            Value::BigInteger(Some(duration.0))
        }
    }
}

impl<'a> From<&&'a DjangoDuration> for Value<'a> {
    fn from(duration: &&'a DjangoDuration) -> Self {
        <Value<'a> as From<&'a DjangoDuration>>::from(duration)
    }
}

impl db::Nullable for DjangoDuration {
    fn null() -> Value<'static> {
        if on_postgres() {
            Value::Text(None)
        } else {
            Value::BigInteger(None)
        }
    }
}

/// Microseconds from a `DurationField` read as text: SQLite's integer, or Postgres's interval
/// output (`7 days 01:00:00`, `00:05:00.5`, `1 day`).
#[must_use]
pub(crate) fn micros_from_text(text: &str) -> Option<i64> {
    const MICROS_PER_SECOND: i64 = 1_000_000;
    let text = text.trim();
    if let Ok(micros) = text.parse::<i64>() {
        return Some(micros);
    }
    let mut micros = 0_i64;
    let mut words = text.split_whitespace();
    while let Some(word) = words.next() {
        if word.contains(':') {
            let negative = word.starts_with('-');
            let mut parts = word.trim_start_matches('-').split(':');
            let hours: i64 = parts.next()?.parse().ok()?;
            let minutes: i64 = parts.next()?.parse().ok()?;
            let raw = parts.next().unwrap_or("0");
            let (whole, fraction) = raw.split_once('.').unwrap_or((raw, ""));
            let seconds: i64 = whole.parse().ok()?;
            let fraction: i64 = format!("{fraction:0<6}").get(..6)?.parse().ok()?;
            let clock = hours
                .checked_mul(60)?
                .checked_add(minutes)?
                .checked_mul(60)?
                .checked_add(seconds)?
                .checked_mul(MICROS_PER_SECOND)?
                .checked_add(fraction)?;
            micros = if negative {
                micros.checked_sub(clock)?
            } else {
                micros.checked_add(clock)?
            };
        } else {
            let count: i64 = word.parse().ok()?;
            let per: i64 = match words.next()?.trim_end_matches('s') {
                "day" => 86_400,
                "mon" => 2_592_000,
                "year" => 31_536_000,
                _ => return None,
            };
            micros = micros.checked_add(count.checked_mul(per)?.checked_mul(MICROS_PER_SECOND)?)?;
        }
    }
    Some(micros)
}

/// JSON text for a Django `JSONField`, which SQLite keeps as that text and Postgres as `jsonb`,
/// which takes no text parameter. Read such a column as `CAST(... AS TEXT)`.
#[derive(Debug)]
pub(crate) struct JsonText<T: AsRef<str>>(pub(crate) T);

impl<T: AsRef<str>> From<&JsonText<T>> for Value<'_> {
    fn from(json: &JsonText<T>) -> Self {
        let text = json.0.as_ref();
        if on_postgres() {
            Value::json(serde_json::from_str::<serde_json::Value>(text).unwrap_or(serde_json::Value::Null))
        } else {
            Value::Text(Some(Cow::Owned(text.to_owned())))
        }
    }
}

impl<T: AsRef<str>> db::Nullable for JsonText<T> {
    fn null() -> Value<'static> {
        if on_postgres() {
            Value::Json(None)
        } else {
            Value::Text(None)
        }
    }
}

impl<T: AsRef<str>> From<&&JsonText<T>> for Value<'_> {
    fn from(json: &&JsonText<T>) -> Self {
        <Value<'_> as From<&JsonText<T>>>::from(json)
    }
}

#[cfg(test)]
mod checks {
    use super::*;

    #[test]
    fn reads_a_duration_from_either_database() {
        assert_eq!(
            micros_from_text("300000000"),
            Some(300_000_000),
            "SQLite's microseconds"
        );
        assert_eq!(micros_from_text("00:05:00"), Some(300_000_000), "Postgres's minutes");
        assert_eq!(micros_from_text("1 day"), Some(86_400_000_000), "a day");
        assert_eq!(
            micros_from_text("7 days 01:00:00.5"),
            Some(608_400_500_000),
            "days, hours and a fraction"
        );
        assert_eq!(micros_from_text("soon"), None, "no duration");
    }
}
