//! Django's `date` filter for the formats the ported pages use, in Warsaw time,
//! plus the calendar leaf the feed and event cards draw.

use laravel::time::civil::{Weekday, date};
use laravel::time::tz::TimeZone;
use laravel::time::{Timestamp, ZonedDateTime};
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Locale;

struct Names {
    months: [&'static str; 12],
    months_abbreviated: [&'static str; 12],
    months_associated_press: [&'static str; 12],
    months_genitive: [&'static str; 12],
    weekdays: [&'static str; 7],
    weekdays_abbreviated: [&'static str; 7],
    before_noon: &'static str,
    after_noon: &'static str,
    midnight: &'static str,
    noon: &'static str,
}

const ENGLISH_MONTHS: [&str; 12] = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
];

const ENGLISH: Names = Names {
    months: ENGLISH_MONTHS,
    months_abbreviated: [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ],
    months_associated_press: [
        "Jan.", "Feb.", "March", "April", "May", "June", "July", "Aug.", "Sept.", "Oct.", "Nov.", "Dec.",
    ],
    months_genitive: ENGLISH_MONTHS,
    weekdays: [
        "Sunday",
        "Monday",
        "Tuesday",
        "Wednesday",
        "Thursday",
        "Friday",
        "Saturday",
    ],
    weekdays_abbreviated: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
    before_noon: "a.m.",
    after_noon: "p.m.",
    midnight: "midnight",
    noon: "noon",
};

const POLISH: Names = Names {
    months: [
        "Styczeń",
        "Luty",
        "Marzec",
        "Kwiecień",
        "Maj",
        "Czerwiec",
        "Lipiec",
        "Sierpień",
        "Wrzesień",
        "Październik",
        "Listopad",
        "Grudzień",
    ],
    months_abbreviated: [
        "Sty", "Lut", "Mar", "Kwi", "Maj", "Cze", "Lip", "Sie", "Wrz", "Paź", "Lis", "Gru",
    ],
    months_associated_press: [
        "Sty.", "Lut.", "Mar.", "Kwi.", "Maj", "Cze.", "Lip.", "Sie.", "Wrz.", "Paź.", "Lis.", "Gru",
    ],
    months_genitive: [
        "stycznia",
        "lutego",
        "marca",
        "kwietnia",
        "maja",
        "czerwca",
        "lipca",
        "sierpnia",
        "września",
        "października",
        "listopada",
        "grudnia",
    ],
    weekdays: [
        "Niedziela",
        "Poniedziałek",
        "Wtorek",
        "Środa",
        "Czwartek",
        "Piątek",
        "Sobota",
    ],
    weekdays_abbreviated: ["Nd", "Pon", "Wt", "Śr", "Czw", "Pt", "So"],
    before_noon: "rano",
    after_noon: "po południu",
    midnight: "północ",
    noon: "południe",
};

const fn names(locale: Locale) -> &'static Names {
    match locale {
        Locale::En => &ENGLISH,
        Locale::Pl => &POLISH,
    }
}

/// Django's `DATE_FORMAT` / `MONTH_DAY_FORMAT` with the month abbreviated, as the cards show it.
const fn abbreviated_month_format(locale: Locale, with_year: bool) -> &'static str {
    match (locale, with_year) {
        (Locale::En, true) => "M j, Y",
        (Locale::En, false) => "M j",
        (Locale::Pl, true) => "j b Y",
        (Locale::Pl, false) => "j b",
    }
}

/// Django's `DATE_FORMAT`.
pub(crate) const fn date_format(locale: Locale) -> &'static str {
    match locale {
        Locale::En => "N j, Y",
        Locale::Pl => "j E Y",
    }
}

/// Django's `DATETIME_FORMAT`.
pub(crate) const fn datetime_format(locale: Locale) -> &'static str {
    match locale {
        Locale::En => "N j, Y, P",
        Locale::Pl => "j E Y H:i",
    }
}

/// Django's `TIME_FORMAT`.
pub(crate) const fn time_format(locale: Locale) -> &'static str {
    match locale {
        Locale::En => "P",
        Locale::Pl => "H:i",
    }
}

const fn twelve_hour(hour: i8) -> i8 {
    match hour % 12 {
        0 => 12,
        other => other,
    }
}

fn weekday_name(names: &[&'static str; 7], weekday: Weekday) -> &'static str {
    usize::try_from(weekday.to_sunday_zero_offset())
        .ok()
        .and_then(|at| names.get(at))
        .copied()
        .unwrap_or_default()
}

fn month_name(names: &[&'static str; 12], month: i8) -> &'static str {
    usize::try_from(month.saturating_sub(1))
        .ok()
        .and_then(|at| names.get(at))
        .copied()
        .unwrap_or_default()
}

/// Django's `date` filter for the format letters the pages use; any other letter prints as is.
#[must_use]
pub(crate) fn render(locale: Locale, at: &ZonedDateTime, format: &str) -> String {
    let names = names(locale);
    let month = at.month();
    let (hour, minute) = (at.hour(), at.minute());
    let meridiem = if hour > 11 { names.after_noon } else { names.before_noon };
    let hour_and_minute = if minute == 0 {
        twelve_hour(hour).to_string()
    } else {
        format!("{}:{minute:02}", twelve_hour(hour))
    };
    let mut text = String::new();
    let mut escaped = false;
    for character in format.chars() {
        if escaped {
            text.push(character);
            escaped = false;
            continue;
        }
        let piece = match character {
            '\\' => {
                escaped = true;
                String::new()
            }
            'b' => month_name(&names.months_abbreviated, month).to_lowercase(),
            'd' => format!("{:02}", at.day()),
            'D' => weekday_name(&names.weekdays_abbreviated, at.weekday()).to_owned(),
            'E' => month_name(&names.months_genitive, month).to_owned(),
            'F' => month_name(&names.months, month).to_owned(),
            'G' => hour.to_string(),
            'H' => format!("{hour:02}"),
            'i' => format!("{minute:02}"),
            'j' => at.day().to_string(),
            'l' => weekday_name(&names.weekdays, at.weekday()).to_owned(),
            'm' => format!("{month:02}"),
            'M' => month_name(&names.months_abbreviated, month).to_owned(),
            'N' => month_name(&names.months_associated_press, month).to_owned(),
            'P' if minute == 0 && hour == 0 => names.midnight.to_owned(),
            'P' if minute == 0 && hour == 12 => names.noon.to_owned(),
            'P' => format!("{hour_and_minute} {meridiem}"),
            's' => format!("{:02}", at.second()),
            'Y' => format!("{:04}", at.year()),
            other => other.to_string(),
        };
        text.push_str(&piece);
    }
    text
}

fn same_day(left: &ZonedDateTime, right: &ZonedDateTime) -> bool {
    left.date() == right.date()
}

#[must_use]
pub(crate) fn range_label(locale: Locale, start: &ZonedDateTime, end: &ZonedDateTime, now: &ZonedDateTime) -> String {
    let date = abbreviated_month_format(locale, start.year() != end.year() || start.year() != now.year());
    let time = time_format(locale);
    let opening = format!("{}, {}", render(locale, start, date), render(locale, start, time));
    if same_day(start, end) {
        format!("{opening} – {}", render(locale, end, time))
    } else {
        format!(
            "{opening} – {}, {}",
            render(locale, end, date),
            render(locale, end, time)
        )
    }
}

/// The tear-off calendar leaf on feed and event cards.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct DateLeaf {
    pub(crate) band: String,
    pub(crate) band_is_long: bool,
    pub(crate) datetime: String,
    pub(crate) day: String,
    pub(crate) hour: String,
    pub(crate) span: Span,
    pub(crate) label: String,
    pub(crate) weekday: String,
}

/// How much of the calendar a leaf covers: one day, or several (an event past the day rollover).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub(crate) enum Span {
    Day { today: bool, sunday: bool },
    Range { ongoing: bool },
}

/// An event that ends before 6:00 still belongs to the previous day.
const DAY_ROLLOVER_HOURS: i64 = 6;

#[must_use]
pub(crate) fn leaf(
    locale: Locale,
    start: &ZonedDateTime,
    end: Option<&ZonedDateTime>,
    now: &ZonedDateTime,
) -> DateLeaf {
    let finish = end.unwrap_or(start);
    let rolled_back = finish
        .checked_sub(laravel::time::SignedDuration::from_hours(DAY_ROLLOVER_HOURS))
        .unwrap_or_else(|_| finish.clone());
    let last = if rolled_back.timestamp() > start.timestamp() {
        &rolled_back
    } else {
        start
    };
    let is_range = !same_day(start, last);
    let same_month = start.year() == last.year() && start.month() == last.month();
    let month_band = render(locale, start, "b");
    let band = if !same_month {
        format!("{month_band}–{}", render(locale, last, "b"))
    } else if start.year() == now.year() {
        month_band
    } else {
        format!("{month_band} {}", start.year())
    };
    let is_ongoing = is_range && start.timestamp() <= now.timestamp() && now.timestamp() <= finish.timestamp();
    let is_today = !is_range && same_day(start, now);
    let label = end.map_or_else(
        || {
            format!(
                "{}, {}",
                render(locale, start, abbreviated_month_format(locale, true)),
                render(locale, start, time_format(locale))
            )
        },
        |end| range_label(locale, start, end, now),
    );
    let weekday = if is_today {
        locale.t("today")
    } else if is_range {
        format!("{}–{}", render(locale, start, "D"), render(locale, last, "D"))
    } else {
        render(locale, start, "D")
    };
    DateLeaf {
        band_is_long: band.chars().count() > "paź".chars().count(),
        band,
        datetime: start.strftime("%Y-%m-%dT%H:%M:%S%:z").to_string(),
        day: if is_range {
            format!("{}–{}", start.day(), last.day())
        } else {
            start.day().to_string()
        },
        hour: if is_ongoing {
            locale.t("ongoing")
        } else {
            render(locale, start, "H:i")
        },
        span: if is_range {
            Span::Range { ongoing: is_ongoing }
        } else {
            Span::Day {
                today: is_today,
                sunday: start.weekday() == Weekday::Sunday,
            }
        },
        label,
        weekday,
    }
}

/// Django's `TIME_STRINGS`, years to minutes, in English.
const SINCE_ENGLISH: [(&str, &str); 6] = [
    ("%(num)d year", "%(num)d years"),
    ("%(num)d month", "%(num)d months"),
    ("%(num)d week", "%(num)d weeks"),
    ("%(num)d day", "%(num)d days"),
    ("%(num)d hour", "%(num)d hours"),
    ("%(num)d minute", "%(num)d minutes"),
];

/// Django's own Polish catalog for `TIME_STRINGS`, in its four plural forms.
const SINCE_POLISH: [[&str; 4]; 6] = [
    ["%(num)d rok", "%(num)d lata", "%(num)d lat", "%(num)d roku"],
    [
        "%(num)d miesiąc",
        "%(num)d miesiące",
        "%(num)d miesięcy",
        "%(num)d miesiąca",
    ],
    [
        "%(num)d tydzień",
        "%(num)d tygodnie",
        "%(num)d tygodni",
        "%(num)d tygodnia",
    ],
    ["%(num)d dzień", "%(num)d dni", "%(num)d dni", "%(num)d dnia"],
    [
        "%(num)d godzina",
        "%(num)d godziny",
        "%(num)d godzin",
        "%(num)d godziny",
    ],
    ["%(num)d minuta", "%(num)d minuty", "%(num)d minut", "%(num)d minut"],
];

/// Django's `TIME_CHUNKS` in milliseconds: week, day, hour, minute.
const SINCE_CHUNKS: [i64; 4] = [604_800_000, 86_400_000, 3_600_000, 60_000];

/// Django's `MONTHS_DAYS`: February has 28 days whatever the year.
const MONTHS_DAYS: [i8; 12] = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

pub(crate) const DAY_UNIT: usize = 3;
pub(crate) const HOUR_UNIT: usize = 4;
pub(crate) const MINUTE_UNIT: usize = 5;

/// One of Django's `TIME_STRINGS` with its number, kept on one line (`avoid_wrapping`).
pub(crate) fn since_unit(locale: Locale, unit: usize, count: i64) -> String {
    let template = match locale {
        Locale::En => SINCE_ENGLISH
            .get(unit)
            .map(|(one, many)| if count == 1 { *one } else { *many }),
        Locale::Pl => SINCE_POLISH.get(unit).and_then(|forms| {
            forms
                .get(crate::i18n::polish_form(u64::try_from(count).unwrap_or_default()))
                .copied()
        }),
    };
    template
        .unwrap_or_default()
        .replace("%(num)d", &count.to_string())
        .replace(' ', "\u{a0}")
}

/// Django's pivot: `from` moved on by whole years and months, its day held to the month.
fn since_pivot(from: &ZonedDateTime, total_months: i64) -> Option<Timestamp> {
    let month_index = i64::from(from.month()).saturating_sub(1).saturating_add(total_months);
    let year = i64::from(from.year()).saturating_add(month_index.div_euclid(12));
    let month = month_index.rem_euclid(12);
    let longest = MONTHS_DAYS.get(usize::try_from(month).ok()?).copied()?;
    date(
        i16::try_from(year).ok()?,
        i8::try_from(month.saturating_add(1)).ok()?,
        from.day().min(longest),
    )
    .at(from.hour(), from.minute(), from.second(), 0)
    .to_zoned_datetime(TimeZone::UTC)
    .ok()
    .map(|pivot| pivot.timestamp())
}

/// Django's `timesince` filter: the time from `from` to `now` in up to two adjacent units,
/// years and months counted on the calendar, as "1 year, 11 months" or "3 days".
#[must_use]
pub(crate) fn timesince(locale: Locale, from: Timestamp, now: Timestamp) -> String {
    if now.as_second() <= from.as_second() {
        return since_unit(locale, MINUTE_UNIT, 0);
    }
    let (start, end) = (
        from.to_zoned_datetime(TimeZone::UTC),
        now.to_zoned_datetime(TimeZone::UTC),
    );
    let months_apart = i64::from(end.year())
        .saturating_sub(i64::from(start.year()))
        .saturating_mul(12)
        .saturating_add(i64::from(end.month()).saturating_sub(i64::from(start.month())));
    let start_time = (start.hour(), start.minute(), start.second(), start.subsec_nanosecond());
    let end_time = (end.hour(), end.minute(), end.second(), end.subsec_nanosecond());
    let total_months = if start.day() > end.day() || (start.day() == end.day() && start_time > end_time) {
        months_apart.saturating_sub(1)
    } else {
        months_apart
    };
    let pivot = if total_months > 0 {
        since_pivot(&start, total_months).unwrap_or(from)
    } else {
        from
    };
    let mut remaining = now.as_millisecond().saturating_sub(pivot.as_millisecond());
    let mut partials = vec![total_months.div_euclid(12), total_months.rem_euclid(12)];
    for chunk in SINCE_CHUNKS {
        let count = remaining.div_euclid(chunk);
        partials.push(count);
        remaining = remaining.rem_euclid(chunk);
    }
    let Some(first) = partials.iter().position(|value| *value != 0) else {
        return since_unit(locale, MINUTE_UNIT, 0);
    };
    partials
        .iter()
        .enumerate()
        .skip(first)
        .take(2)
        .take_while(|(_, value)| **value != 0)
        .map(|(unit, value)| since_unit(locale, unit, *value))
        .collect::<Vec<_>>()
        .join(", ")
}

#[cfg(test)]
mod tests {
    use laravel::time::civil::date;
    use laravel::time::tz::TimeZone;

    use super::*;

    fn warsaw(year: i16, month: i8, day: i8, hour: i8, minute: i8) -> ZonedDateTime {
        date(year, month, day)
            .at(hour, minute, 0, 0)
            .to_zoned_datetime(TimeZone::get("Europe/Warsaw").unwrap())
            .unwrap()
    }

    fn utc(year: i16, month: i8, day: i8, hour: i8) -> Timestamp {
        date(year, month, day)
            .at(hour, 0, 0, 0)
            .to_zoned_datetime(TimeZone::UTC)
            .unwrap()
            .timestamp()
    }

    #[test]
    fn timesince_counts_months_on_the_calendar_as_django_does() {
        // Django's own examples: both spans are "1 year, 1 month" despite 393 and 397 days.
        assert_eq!(
            timesince(Locale::En, utc(2013, 2, 10, 0), utc(2014, 3, 10, 0)),
            "1\u{a0}year, 1\u{a0}month"
        );
        assert_eq!(
            timesince(Locale::En, utc(2007, 8, 10, 0), utc(2008, 9, 10, 0)),
            "1\u{a0}year, 1\u{a0}month"
        );
        // Adjacent units only: a week and some hours is just the week.
        assert_eq!(
            timesince(Locale::En, utc(2026, 3, 1, 0), utc(2026, 3, 8, 5)),
            "1\u{a0}week"
        );
        assert_eq!(
            timesince(Locale::Pl, utc(2026, 3, 1, 0), utc(2026, 3, 3, 2)),
            "2\u{a0}dni, 2\u{a0}godziny"
        );
        assert_eq!(
            timesince(Locale::En, utc(2026, 3, 2, 0), utc(2026, 3, 1, 0)),
            "0\u{a0}minutes"
        );
    }

    #[test]
    fn same_day_range_reads_like_django() {
        let now = warsaw(2026, 12, 5, 12, 0);
        let leaf = leaf(
            Locale::En,
            &warsaw(2026, 12, 10, 10, 0),
            Some(&warsaw(2026, 12, 10, 14, 0)),
            &now,
        );
        assert_eq!(leaf.label, "Dec 10, 10 a.m. – 2 p.m.");
        assert_eq!(
            (leaf.band.as_str(), leaf.day.as_str(), leaf.weekday.as_str()),
            ("dec", "10", "Thu")
        );
        assert_eq!(leaf.datetime, "2026-12-10T10:00:00+01:00");
    }

    #[test]
    fn a_night_past_midnight_stays_one_day() {
        let now = warsaw(2026, 12, 5, 12, 0);
        let leaf = leaf(
            Locale::Pl,
            &warsaw(2027, 1, 9, 18, 0),
            Some(&warsaw(2027, 1, 10, 2, 0)),
            &now,
        );
        assert!(matches!(leaf.span, Span::Day { .. }));
        assert_eq!(leaf.band, "sty 2027");
        assert_eq!(leaf.label, "9 sty 2027, 18:00 – 10 sty 2027, 02:00");
    }
}
