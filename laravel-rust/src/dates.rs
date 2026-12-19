//! Django's `date` filter for the formats the ported pages use, in Warsaw time,
//! plus the calendar leaf the feed and event cards draw.

use laravel::time::ZonedDateTime;
use laravel::time::civil::Weekday;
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
