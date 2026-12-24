//! What Django's form fields do with a posted value, and the words their validators refuse it
//! with.

use laravel::validation::InvalidInput;

use crate::http::context::Locale;

/// The width of a `CharField(max_length=255)`.
pub(crate) const TEXT_MAX_LENGTH: usize = 255;
/// The largest value a Postgres `integer` column holds.
pub(crate) const MAX_STORED_INTEGER: i64 = 2_147_483_647;
/// Django's `MAX_ID_DIGITS` for an id read from the request.
const MAX_ID_DIGITS: usize = 18;

/// A checkbox: ticked, however the browser or a script says so.
pub(crate) fn checked(value: Option<&str>) -> bool {
    matches!(value, Some("on" | "1" | "true"))
}

/// Django's `parse_id`: ASCII digits and nothing else.
pub(crate) fn parse_id(raw: Option<&str>) -> Option<i64> {
    let text = raw?.trim();
    if text.is_empty() || text.len() > MAX_ID_DIGITS || !text.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    text.parse().ok()
}

/// Django's `IntegerField(min_value=1)` for a primary key.
pub(crate) fn positive_id(raw: Option<&str>) -> Option<i64> {
    raw.and_then(|raw| raw.trim().parse::<i64>().ok()).filter(|id| *id > 0)
}

/// A number field's initial value, empty where zero means unset.
pub(crate) fn blank_zero(value: i64) -> String {
    if value == 0 { String::new() } else { value.to_string() }
}

/// Django's `MaxLengthValidator`.
pub(crate) fn too_long(locale: Locale, limit: usize, length: usize) -> String {
    locale
        .t("Ensure this value has at most %(limit_value)d characters (it has %(show_value)d).")
        .replace("%(limit_value)d", &limit.to_string())
        .replace("%(show_value)d", &length.to_string())
}

/// Django's `MinValueValidator`.
pub(crate) fn below_minimum(locale: Locale, limit: impl std::fmt::Display) -> String {
    locale
        .t("Ensure this value is greater than or equal to %(limit_value)s.")
        .replace("%(limit_value)s", &limit.to_string())
}

/// Django's `MaxValueValidator`.
pub(crate) fn above_maximum(locale: Locale, limit: impl std::fmt::Display) -> String {
    locale
        .t("Ensure this value is less than or equal to %(limit_value)s.")
        .replace("%(limit_value)s", &limit.to_string())
}

/// A trimmed, required text of at most `max` characters, with each refusal's own words.
pub(crate) fn text_within(
    errors: &mut InvalidInput,
    field: &str,
    value: Option<&str>,
    (missing, too_long): (String, String),
    max: usize,
) -> String {
    let text = value.unwrap_or_default().trim().to_owned();
    if text.is_empty() {
        errors.add(field, missing);
    } else if text.chars().count() > max {
        errors.add(field, too_long);
    }
    text
}

/// Django's `CharField(max_length=255)`, refused with `missing` when blank.
pub(crate) fn required_text(
    locale: Locale,
    errors: &mut InvalidInput,
    field: &str,
    value: Option<&str>,
    missing: &str,
) -> String {
    let length = value.unwrap_or_default().trim().chars().count();
    let refusals = (locale.t(missing), too_long(locale, TEXT_MAX_LENGTH, length));
    text_within(errors, field, value, refusals, TEXT_MAX_LENGTH)
}

/// A field's answer options, one to a line, refused when one is longer than its column.
pub(crate) fn option_lines(locale: Locale, errors: &mut InvalidInput, value: Option<&str>) -> Vec<String> {
    let options: Vec<String> = value
        .unwrap_or_default()
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(str::to_owned)
        .collect();
    let longest = options.iter().map(|option| option.chars().count()).max().unwrap_or(0);
    if longest > TEXT_MAX_LENGTH {
        errors.add("options", too_long(locale, TEXT_MAX_LENGTH, longest));
    }
    options
}

/// Why a whole number over `maximum` is refused. The column's own width is no
/// limit the organiser chose, so its message does not name the number.
pub(crate) fn too_large(locale: Locale, maximum: i64) -> String {
    if maximum == MAX_STORED_INTEGER {
        return locale.t("Enter a smaller number.");
    }
    above_maximum(locale, maximum)
}

/// Django's `IntegerField(min_value=0, max_value=maximum)`: blank is zero.
pub(crate) fn whole_number(
    locale: Locale,
    errors: &mut InvalidInput,
    field: &str,
    value: Option<&str>,
    maximum: i64,
) -> i64 {
    let typed = value.unwrap_or_default().trim();
    if typed.is_empty() {
        return 0;
    }
    let refusal = match typed.parse::<i64>() {
        Err(_) => locale.t("Enter a whole number."),
        Ok(number) if number < 0 => below_minimum(locale, 0),
        Ok(number) if number <= maximum => return number,
        Ok(_) => too_large(locale, maximum),
    };
    errors.add(field, refusal);
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_ascii_digits() {
        assert_eq!(parse_id(Some(" 12 ")), Some(12));
        assert_eq!(parse_id(Some("-1")), None);
        assert_eq!(parse_id(Some("1_0")), None);
        assert_eq!(parse_id(Some("")), None);
    }
}
