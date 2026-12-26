//! A time as Django keeps it, on either database.
//!
//! On SQLite Django stores a datetime as UTC text and this app compares it in SQL as text, so
//! it writes Django's own text (`stored`): microseconds, and none at all for a whole second.
//! Text order is then time order across what either app wrote, where a whole second written
//! with a fraction would sort after Django's and sit on the wrong side of a bound. On Postgres the
//! column is `timestamptz`: a text parameter does not compare with it or go into it, and its
//! value does not read as text. A [`Stamp`] holds the text form either way; bound to a query it
//! is text on SQLite and a `timestamptz` on Postgres, and it reads from either column.

use std::borrow::Cow;
use std::fmt;
use std::ops::Deref;

use laravel::db::{self, AnyRow, Decode, Value};

use crate::dialect::on_postgres;
use laravel::time::Timestamp;
use serde::{Deserialize, Serialize};

/// Django's datetime text: UTC, a space between date and time, microseconds.
const FORMAT: &str = "%Y-%m-%d %H:%M:%S%.6f";
/// The same for a whole second, as Python's `str(datetime)` writes one.
const WHOLE_SECOND: &str = "%Y-%m-%d %H:%M:%S";

#[derive(Clone, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Stamp(String);

impl Stamp {
    #[must_use]
    pub fn at(timestamp: Timestamp) -> Self {
        let format = if timestamp.subsec_microsecond() == 0 {
            WHOLE_SECOND
        } else {
            FORMAT
        };
        Self(timestamp.strftime(format).to_string())
    }

    #[must_use]
    pub(crate) fn as_str(&self) -> &str {
        &self.0
    }

    #[must_use]
    pub(crate) fn into_string(self) -> String {
        self.0
    }

    /// The instant the text names, read as UTC when it carries no offset.
    #[must_use]
    pub(crate) fn timestamp(&self) -> Option<Timestamp> {
        self.0
            .parse::<Timestamp>()
            .or_else(|_| format!("{}Z", self.0).parse::<Timestamp>())
            .ok()
    }
}

impl Deref for Stamp {
    type Target = str;

    fn deref(&self) -> &str {
        &self.0
    }
}

impl fmt::Display for Stamp {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl<'a> From<&'a Stamp> for Value<'a> {
    fn from(stamp: &'a Stamp) -> Self {
        if on_postgres()
            && let Some(timestamp) = stamp.timestamp()
        {
            return Value::Timestamp(Some(timestamp));
        }
        Value::Text(Some(Cow::Borrowed(stamp.as_str())))
    }
}

impl<'a> From<&&'a Stamp> for Value<'a> {
    fn from(stamp: &&'a Stamp) -> Self {
        <Value<'a> as From<&'a Stamp>>::from(stamp)
    }
}

impl db::Nullable for Stamp {
    fn null() -> Value<'static> {
        if on_postgres() {
            Value::Timestamp(None)
        } else {
            Value::Text(None)
        }
    }
}

impl From<Stamp> for String {
    fn from(stamp: Stamp) -> Self {
        stamp.0
    }
}

impl PartialEq<String> for Stamp {
    fn eq(&self, other: &String) -> bool {
        &self.0 == other
    }
}

impl PartialEq<&str> for Stamp {
    fn eq(&self, other: &&str) -> bool {
        self.0 == *other
    }
}

impl PartialEq<Stamp> for String {
    fn eq(&self, other: &Stamp) -> bool {
        self == &other.0
    }
}

impl PartialEq<str> for Stamp {
    fn eq(&self, other: &str) -> bool {
        self.0 == other
    }
}

impl PartialEq<Stamp> for str {
    fn eq(&self, other: &Stamp) -> bool {
        self == other.0
    }
}

impl PartialOrd<str> for Stamp {
    fn partial_cmp(&self, other: &str) -> Option<std::cmp::Ordering> {
        self.0.as_str().partial_cmp(other)
    }
}

impl PartialOrd<Stamp> for str {
    fn partial_cmp(&self, other: &Stamp) -> Option<std::cmp::Ordering> {
        self.partial_cmp(other.0.as_str())
    }
}

impl PartialOrd<String> for Stamp {
    fn partial_cmp(&self, other: &String) -> Option<std::cmp::Ordering> {
        self.0.partial_cmp(other)
    }
}

impl PartialOrd<Stamp> for String {
    fn partial_cmp(&self, other: &Stamp) -> Option<std::cmp::Ordering> {
        self.partial_cmp(&other.0)
    }
}

impl Decode for Stamp {
    fn decode(row: &AnyRow, index: usize) -> laravel::Result<Self> {
        // NOTE: SQLite's text comes back as it is stored; Postgres refuses `timestamptz` as text.
        String::decode(row, index)
            .map(Self)
            .or_else(|_| Timestamp::decode(row, index).map(Self::at))
    }
}

#[cfg(test)]
mod checks {
    use super::*;

    #[test]
    fn writes_djangos_text_with_microseconds_and_none_for_a_whole_second() {
        let whole: Timestamp = "2030-05-01T10:00:00Z".parse().expect("a valid instant");
        let part: Timestamp = "2030-05-01T10:00:00.25Z".parse().expect("a valid instant");
        assert_eq!(Stamp::at(whole).as_str(), "2030-05-01 10:00:00");
        assert_eq!(Stamp::at(part).as_str(), "2030-05-01 10:00:00.250000");
        assert!(Stamp::at(whole) < Stamp::at(part), "text order is time order");
    }

    #[test]
    fn reads_djangos_text_with_or_without_microseconds_as_utc() {
        let at: Timestamp = "2030-05-01T10:00:00.5Z".parse().expect("a valid instant");
        assert_eq!(Stamp("2030-05-01 10:00:00.500000".to_owned()).timestamp(), Some(at));
        assert_eq!(
            Stamp("2030-05-01 10:00:00".to_owned()).timestamp(),
            at.checked_sub(laravel::time::SignedDuration::from_millis(500)).ok()
        );
    }

    #[test]
    fn text_that_names_no_time_has_no_instant() {
        assert_eq!(Stamp(String::new()).timestamp(), None);
    }
}
