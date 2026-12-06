//! Django's `date` filter for the formats the ported pages use, in Warsaw time,
//! plus the calendar leaf the feed and event cards draw.

use laravel::time::ZonedDateTime;
use laravel::time::civil::Weekday;
use serde::Serialize;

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
    months_abbreviated: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
    months_associated_press: [
        "Jan.", "Feb.", "March", "April", "May", "June", "July", "Aug.", "Sept.", "Oct.", "Nov.", "Dec.",
    ],
    months_genitive: ENGLISH_MONTHS,
    weekdays: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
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
    months_abbreviated: ["Sty", "Lut", "Mar", "Kwi", "Maj", "Cze", "Lip", "Sie", "Wrz", "Paź", "Lis", "Gru"],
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
    weekdays: ["Niedziela", "Poniedziałek", "Wtorek", "Środa", "Czwartek", "Piątek", "Sobota"],
    weekdays_abbreviated: ["Nd", "Pon", "Wt", "Śr", "Czw", "Pt", "So"],
    before_noon: "rano",
    after_noon: "po południu",
    midnight: "północ",
    noon: "południe",
};

fn names(locale: Locale) -> &'static Names {
    match locale {
        Locale::En => &ENGLISH,
        Locale::Pl => &POLISH,
    }
}

/// Django's DATE_FORMAT / MONTH_DAY_FORMAT with the month abbreviated, as the cards show it.
fn abbreviated_month_format(locale: Locale, with_year: bool) -> &'static str {
    match (locale, with_year) {
        (Locale::En, true) => "M j, Y",
        (Locale::En, false) => "M j",
        (Locale::Pl, true) => "j b Y",
        (Locale::Pl, false) => "j b",
    }
}

fn time_format(locale: Locale) -> &'static str {
    match locale {
        Locale::En => "P",
        Locale::Pl => "H:i",
    }
}

fn twelve_hour(hour: i8) -> i8 {
    match hour % 12 {
        0 => 12,
        other => other,
    }
}

fn weekday_index(weekday: Weekday) -> usize {
    weekday.to_sunday_zero_offset() as usize
}

pub fn render(locale: Locale, at: &ZonedDateTime, format: &str) -> String {
    let names = names(locale);
    let month = at.month() as usize - 1;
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
        match character {
            '\\' => escaped = true,
            'b' => text.push_str(&names.months_abbreviated[month].to_lowercase()),
            'D' => text.push_str(names.weekdays_abbreviated[weekday_index(at.weekday())]),
            'E' => text.push_str(names.months_genitive[month]),
            'F' => text.push_str(names.months[month]),
            'G' => text.push_str(&hour.to_string()),
            'H' => text.push_str(&format!("{hour:02}")),
            'i' => text.push_str(&format!("{minute:02}")),
            'j' => text.push_str(&at.day().to_string()),
            'l' => text.push_str(names.weekdays[weekday_index(at.weekday())]),
            'M' => text.push_str(names.months_abbreviated[month]),
            'N' => text.push_str(names.months_associated_press[month]),
            'P' if minute == 0 && hour == 0 => text.push_str(names.midnight),
            'P' if minute == 0 && hour == 12 => text.push_str(names.noon),
            'P' => text.push_str(&format!("{hour_and_minute} {meridiem}")),
            'Y' => text.push_str(&format!("{:04}", at.year())),
            other => text.push(other),
        }
    }
    text
}

fn same_day(left: &ZonedDateTime, right: &ZonedDateTime) -> bool {
    left.date() == right.date()
}

pub fn range_label(locale: Locale, start: &ZonedDateTime, end: &ZonedDateTime, now: &ZonedDateTime) -> String {
    let date = abbreviated_month_format(locale, start.year() != end.year() || start.year() != now.year());
    let time = time_format(locale);
    let opening = format!("{}, {}", render(locale, start, date), render(locale, start, time));
    if same_day(start, end) {
        format!("{opening} – {}", render(locale, end, time))
    } else {
        format!("{opening} – {}, {}", render(locale, end, date), render(locale, end, time))
    }
}

/// The tear-off calendar leaf on feed and event cards.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DateLeaf {
    pub band: String,
    pub band_is_long: bool,
    pub datetime: String,
    pub day: String,
    pub hour: String,
    pub is_ongoing: bool,
    pub is_range: bool,
    pub is_sunday: bool,
    pub is_today: bool,
    pub label: String,
    pub weekday: String,
}

/// An event that ends before 6:00 still belongs to the previous day.
const DAY_ROLLOVER_HOURS: i64 = 6;

pub fn leaf(locale: Locale, start: &ZonedDateTime, end: Option<&ZonedDateTime>, now: &ZonedDateTime) -> DateLeaf {
    let finish = end.unwrap_or(start);
    let rolled_back = finish
        .checked_sub(laravel::time::SignedDuration::from_hours(DAY_ROLLOVER_HOURS))
        .unwrap_or_else(|_| finish.clone());
    let last = if rolled_back.timestamp() > start.timestamp() { &rolled_back } else { start };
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
    let label = match end {
        Some(end) => range_label(locale, start, end, now),
        None => format!(
            "{}, {}",
            render(locale, start, abbreviated_month_format(locale, true)),
            render(locale, start, time_format(locale))
        ),
    };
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
        day: if is_range { format!("{}–{}", start.day(), last.day()) } else { start.day().to_string() },
        hour: if is_ongoing { locale.t("ongoing") } else { render(locale, start, "H:i") },
        is_ongoing,
        is_range,
        is_sunday: !is_range && start.weekday() == Weekday::Sunday,
        is_today,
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
        let leaf = leaf(Locale::En, &warsaw(2026, 12, 10, 10, 0), Some(&warsaw(2026, 12, 10, 14, 0)), &now);
        assert_eq!(leaf.label, "Dec 10, 10 a.m. – 2 p.m.");
        assert_eq!((leaf.band.as_str(), leaf.day.as_str(), leaf.weekday.as_str()), ("dec", "10", "Thu"));
        assert_eq!(leaf.datetime, "2026-12-10T10:00:00+01:00");
    }

    #[test]
    fn a_night_past_midnight_stays_one_day() {
        let now = warsaw(2026, 12, 5, 12, 0);
        let leaf = leaf(Locale::Pl, &warsaw(2027, 1, 9, 18, 0), Some(&warsaw(2027, 1, 10, 2, 0)), &now);
        assert!(!leaf.is_range);
        assert_eq!(leaf.band, "sty 2027");
        assert_eq!(leaf.label, "9 sty 2027, 18:00 – 10 sty 2027, 02:00");
    }
}
