//! How the panel's lists order their rows by a column the organizer picked. Django leaves
//! this to `order_by`; here the rows are few and sorted in memory, so SQLite and Postgres
//! agree on where a missing value goes.

use std::cmp::Ordering;

/// What a row sorts by; a number sorts before any text.
#[derive(PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum SortValue {
    Number(i64),
    Text(String),
}

impl SortValue {
    /// Text compared without its case, as the production collation does.
    pub(crate) fn text(value: &str) -> Self {
        Self::Text(value.to_lowercase())
    }
}

/// Django's `order_by` on Postgres: a missing value comes last going up and first going down.
pub(crate) fn by_value(left: Option<&SortValue>, right: Option<&SortValue>, descending: bool) -> Ordering {
    let ascending = match (left, right) {
        (None, None) => Ordering::Equal,
        (None, Some(_)) => Ordering::Greater,
        (Some(_), None) => Ordering::Less,
        (Some(left), Some(right)) => left.cmp(right),
    };
    if descending { ascending.reverse() } else { ascending }
}

/// The key and direction of a `sort` parameter: `-title` is the title going down.
pub(crate) fn direction(sort: &str) -> (&str, bool) {
    (sort.trim_start_matches('-'), sort.starts_with('-'))
}

/// The field a `field_<pk>` sort key names.
pub(crate) fn field_id(key: &str) -> Option<i64> {
    key.strip_prefix("field_")
        .filter(|id| !id.is_empty() && id.bytes().all(|byte| byte.is_ascii_digit()))
        .and_then(|id| id.parse().ok())
}

#[cfg(test)]
mod tests {
    use super::{SortValue, by_value, direction, field_id};
    use std::cmp::Ordering;

    #[test]
    fn a_missing_value_is_last_going_up_and_first_going_down() {
        let some = SortValue::text("Ada");
        assert_eq!(by_value(None, Some(&some), false), Ordering::Greater);
        assert_eq!(by_value(None, Some(&some), true), Ordering::Less);
        assert_eq!(
            by_value(Some(&SortValue::text("ada")), Some(&some), false),
            Ordering::Equal
        );
    }

    #[test]
    fn a_sort_parameter_names_a_key_a_direction_and_maybe_a_field() {
        assert_eq!(direction("-title"), ("title", true));
        assert_eq!(direction("field_12"), ("field_12", false));
        assert_eq!(field_id("field_12"), Some(12));
        assert_eq!(field_id("field_x"), None);
        assert_eq!(field_id("title"), None);
    }
}
