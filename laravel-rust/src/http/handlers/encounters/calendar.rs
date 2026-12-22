//! The encounter as a calendar entry: an .ics file and links to web calendars.

use laravel::prelude::*;
use laravel::time::{SignedDuration, Timestamp};

use crate::encounter_mail;
use crate::http::context::{Context, parse_stored};
use crate::http::handlers::encounters::{EncounterRow, encounter};

/// Django's `ENCOUNTER_DEFAULT_DURATION`: an open-ended encounter lasts two hours in a calendar.
pub(super) const DEFAULT_DURATION_HOURS: i64 = 2;

pub(super) const PRODID: &str = "-//Zagrajmy//Ludamus//PL";

pub(super) const MAX_LINE_OCTETS: usize = 75;

pub(super) fn end_of(row: &EncounterRow) -> Option<Timestamp> {
    row.end_time.as_deref().and_then(parse_stored).or_else(|| {
        parse_stored(&row.start_time).and_then(|start| {
            start
                .checked_add(SignedDuration::from_hours(DEFAULT_DURATION_HOURS))
                .ok()
        })
    })
}

/// The encounter as its calendar mails describe it.
pub(crate) fn calendar_encounter(row: &EncounterRow, sphere_id: i64) -> encounter_mail::Encounter {
    let start = parse_stored(&row.start_time).unwrap_or(Timestamp::UNIX_EPOCH);
    encounter_mail::Encounter {
        id: row.id,
        share_code: row.share_code.clone(),
        title: row.title.clone(),
        description: row.description.clone(),
        place: row.place.clone(),
        start,
        end: end_of(row).unwrap_or(start),
        creator_id: row.creator_id,
        sphere_id,
    }
}

pub(super) fn ics_utc(at: Timestamp) -> String {
    at.strftime("%Y%m%dT%H%M%SZ").to_string()
}

pub(super) fn query_encode(value: &str) -> String {
    value
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => char::from(byte).to_string(),
            b' ' => "+".to_owned(),
            other => format!("%{other:02X}"),
        })
        .collect()
}

pub(super) fn details(row: &EncounterRow, page_url: &str) -> String {
    if row.description.is_empty() {
        page_url.to_owned()
    } else {
        format!("{}\n\n{page_url}", row.description)
    }
}

/// Django's `google_calendar_url` and `outlook_calendar_url`.
pub(super) fn calendar_links(row: &EncounterRow, page_url: &str) -> (String, String) {
    let start = parse_stored(&row.start_time).unwrap_or(Timestamp::UNIX_EPOCH);
    let end = end_of(row).unwrap_or(start);
    let location = if row.place.is_empty() {
        String::new()
    } else {
        format!("&location={}", query_encode(&row.place))
    };
    let body = query_encode(&details(row, page_url));
    let google = format!(
        "https://calendar.google.com/calendar/render?action=TEMPLATE&text={}&dates={}/{}&details={body}{location}",
        query_encode(&row.title),
        ics_utc(start),
        ics_utc(end),
    );
    let iso = |at: Timestamp| at.strftime("%Y-%m-%dT%H:%M:%S+00:00").to_string();
    let outlook = format!(
        "https://outlook.live.com/calendar/0/action/compose?rru=addevent&subject={}&startdt={}&enddt={}&body={body}{location}",
        query_encode(&row.title),
        query_encode(&iso(start)),
        query_encode(&iso(end)),
    );
    (google, outlook)
}

pub(super) fn ics_escape(text: &str) -> String {
    text.replace("\r\n", "\n")
        .replace('\r', "\n")
        .replace('\\', "\\\\")
        .replace(';', "\\;")
        .replace(',', "\\,")
        .replace('\n', "\\n")
}

/// RFC 5545 folds content lines at 75 octets; continuations start with a space.
pub(super) fn fold(line: &str) -> String {
    let mut chunks: Vec<String> = Vec::new();
    let mut current = String::new();
    let mut limit = MAX_LINE_OCTETS;
    for character in line.chars() {
        if current.len().saturating_add(character.len_utf8()) > limit {
            chunks.push(std::mem::take(&mut current));
            limit = MAX_LINE_OCTETS.saturating_sub(1);
        }
        current.push(character);
    }
    chunks.push(current);
    chunks.join("\r\n ")
}

/// Django's `CalendarEntry`: one happening as a calendar file describes it.
pub(crate) struct CalendarEntry<'a> {
    pub(crate) uid: String,
    pub(crate) title: &'a str,
    pub(crate) start: Timestamp,
    pub(crate) end: Option<Timestamp>,
    pub(crate) url: String,
    pub(crate) location: &'a str,
    pub(crate) description: &'a str,
}

/// Django's `ics_document` without an invite: one folded VEVENT in a VCALENDAR.
pub(crate) fn ics_document(entry: &CalendarEntry<'_>, stamped_at: Timestamp) -> String {
    let mut lines = vec![
        "BEGIN:VCALENDAR".to_owned(),
        "VERSION:2.0".to_owned(),
        format!("PRODID:{PRODID}"),
        "BEGIN:VEVENT".to_owned(),
        format!("UID:{}", entry.uid),
        format!("DTSTAMP:{}", ics_utc(stamped_at)),
        format!("DTSTART:{}", ics_utc(entry.start)),
    ];
    if let Some(end) = entry.end {
        lines.push(format!("DTEND:{}", ics_utc(end)));
    }
    lines.push(format!("SUMMARY:{}", ics_escape(entry.title)));
    if !entry.location.is_empty() {
        lines.push(format!("LOCATION:{}", ics_escape(entry.location)));
    }
    if !entry.description.is_empty() {
        lines.push(format!("DESCRIPTION:{}", ics_escape(entry.description)));
    }
    lines.push(format!("URL:{}", entry.url));
    lines.push("END:VEVENT".to_owned());
    lines.push("END:VCALENDAR".to_owned());
    lines.iter().map(|line| fold(line)).collect::<Vec<_>>().join("\r\n") + "\r\n"
}

/// Django's `EncounterIcsView`: the encounter as a calendar file.
pub(crate) async fn ics(Params(code): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let Some(row) = encounter(&context, &code).await? else {
        return Err(laravel::abort(404));
    };
    let entry = CalendarEntry {
        uid: format!("{}@ludamus", row.share_code),
        title: &row.title,
        start: parse_stored(&row.start_time).unwrap_or(Timestamp::UNIX_EPOCH),
        end: end_of(&row),
        url: format!("{}/e/{}/", context.sphere_origin(), row.share_code),
        location: &row.place,
        description: &row.description,
    };
    let body = ics_document(&entry, context.now);
    let disposition = format!("attachment; filename=\"{}.ics\"", row.share_code);
    Ok((
        [
            ("content-type", "text/calendar; charset=utf-8".to_owned()),
            ("content-disposition", disposition),
        ],
        body,
    )
        .into_response())
}
