//! Session cards: place, tags, pills, seats and the state each card shows.

use std::collections::{BTreeMap, HashMap, HashSet};

use laravel::time::ZonedDateTime;
use serde::Serialize;
use ts_rs::TS;

use crate::avatar::Avatar;
use crate::dates;
use crate::http::context::{Context, Locale};

use crate::http::handlers::event::days::{Day, Tile, day_pieces, lay_out_days};
use crate::http::handlers::event::faces::{Face, card_faces, seats};
use crate::http::handlers::event::rows::{
    CardGuild, FieldValueRow, LocationRow, SessionRow, effective_limit, field_options, field_values, sort_path,
    track_names,
};
use crate::http::handlers::event::{Programme, iso, programme, timestamp};
use crate::http::handlers::feed::placeholder_cover_url;
use crate::http::shell::display_name;

/// Below one seat left in this many (a fifth), the spots label turns coral.
pub(super) const SCARCE_ONE_IN: i64 = 5;

/// Field values a card shows before the rest fold into "+N".
pub(super) const VISIBLE_PILLS: usize = 4;

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(super) struct Crumb {
    pub(super) name: String,
    pub(super) filter: Option<String>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct Pill {
    pub(super) value: String,
    pub(super) icon: String,
}

/// Django's `displayed_field_rows` and `cloud_overflow` for every session of the event: the
/// pills a card shows, and the ones behind its "+N".
pub(crate) async fn card_pills(event_id: i64) -> laravel::Result<HashMap<i64, (Vec<Pill>, Vec<Pill>)>> {
    let values = field_values(event_id, None).await?;
    let mut by_session: HashMap<i64, Vec<&FieldValueRow>> = HashMap::new();
    for value in &values {
        by_session.entry(value.session_id).or_default().push(value);
    }
    Ok(by_session
        .into_iter()
        .map(|(session_id, rows)| {
            let answers = answers(&rows);
            (session_id, (answers.pills, answers.overflow))
        })
        .collect())
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(super) struct Tag {
    pub(super) slug: String,
    pub(super) value: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "Session")]
pub(crate) struct Card {
    data: BTreeMap<&'static str, String>,
    pub(super) id: i64,
    pub(super) title: String,
    pub(super) host: String,
    host_avatar: Option<String>,
    // Django's `presenter_is_shadowbanned`: the viewer shadowbanned the presenter.
    host_flagged: bool,
    guild: Option<CardGuild>,
    pub(super) description: String,
    pub(super) cover_url: Option<String>,
    pub(super) min_age: i64,
    pub(super) duration: String,
    #[serde(flatten)]
    pub(super) place: Place,
    pub(super) space_id: i64,
    pub(super) tracks: Vec<String>,
    category: String,
    tags: Vec<Tag>,
    pub(super) pills: Vec<Pill>,
    overflow: Vec<Pill>,
    pub(super) start: i64,
    pub(super) end: i64,
    pub(super) start_label: String,
    pub(super) end_label: String,
    // The day as the filters name it; `date_label` and `hours_label` are Django's
    // `_session_when.html`, which writes the month in its genitive and no leading zero.
    when_label: String,
    date_label: String,
    hours_label: String,
    #[ts(type = "\"available\" | \"ended\" | \"full\" | \"in-progress\" | \"no-enrollment\" | \"unavailable\"")]
    pub(super) status: &'static str,
    #[ts(type = "\"available\" | \"ended\" | \"full\" | \"in-progress\" | \"no-enrollment\" | \"unavailable\"")]
    availability: &'static str,
    #[serde(flatten)]
    pub(super) seating: Seating,
    pub(super) ended: bool,
    pub(super) bookmarks: i64,
    faces: Vec<Face>,
    pub(super) tiles: Vec<Tile>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(super) struct TagField {
    pub(super) slug: String,
    pub(super) name: String,
    options: Vec<String>,
}

/// Django's `format_duration`: `PT1H30M` reads "1h 30min".
pub(crate) fn duration_label(iso_duration: &str) -> String {
    let Some(rest) = iso_duration.strip_prefix("PT") else {
        return String::new();
    };
    let (hours, rest) = match rest.split_once('H') {
        Some((hours, rest)) => (hours.parse::<i64>().unwrap_or(0), rest),
        None => (0, rest),
    };
    let minutes = rest
        .strip_suffix('M')
        .and_then(|minutes| minutes.parse::<i64>().ok())
        .unwrap_or(0);
    match (hours, minutes) {
        (0, 0) => String::new(),
        (hours, 0) => format!("{hours}h"),
        (0, minutes) => format!("{minutes}min"),
        (hours, minutes) => format!("{hours}h {minutes}min"),
    }
}

pub(super) struct Location {
    pub(super) parent_id: i64,
    pub(super) space_name: String,
    pub(super) parent_name: String,
    pub(super) programme_order: i64,
    pub(super) path: Vec<(i64, String, i64)>,
}

/// The part of Django's `session_data_attrs` only the server knows: the times with their offset,
/// the programme day, the venue and room ids, and the viewer's marks. The page's
/// `sessionAttributes` adds the attributes that restate the card's own fields.
pub(super) struct SessionData<'a> {
    pub(super) location: Option<&'a Location>,
    pub(super) space_id: i64,
    pub(super) start: &'a ZonedDateTime,
    pub(super) end: &'a ZonedDateTime,
    pub(super) ended: bool,
    pub(super) marks: ViewerMarks,
}

/// What the viewer and their companions hold on one session.
pub(super) struct ViewerMarks {
    pub(super) enrolled: bool,
    pub(super) waiting: bool,
    pub(super) bookmarked: bool,
}

impl SessionData<'_> {
    fn attributes(&self) -> BTreeMap<&'static str, String> {
        let flag = |on: bool| if on { "true" } else { "false" }.to_owned();
        let mut data = BTreeMap::from([
            ("data-user-enrolled", flag(self.marks.enrolled)),
            ("data-user-waiting", flag(self.marks.waiting)),
            ("data-bookmarked", flag(self.marks.bookmarked)),
            (
                "data-venue",
                self.location.map_or_default(|location| location.parent_id.to_string()),
            ),
            (
                "data-space",
                if self.space_id == 0 {
                    String::new()
                } else {
                    self.space_id.to_string()
                },
            ),
            ("data-start", iso(self.start)),
            ("data-end", iso(self.end)),
            ("data-day", self.start.strftime("%Y-%m-%d").to_string()),
        ]);
        if self.ended {
            data.insert("data-ended", String::new());
        }
        data
    }
}

pub(super) fn location_map(rows: Vec<LocationRow>) -> HashMap<i64, Location> {
    rows.into_iter()
        .map(|row| {
            let path = sort_path(row.sort_path.as_deref().unwrap_or_default());
            (
                row.space_id,
                Location {
                    parent_id: row.parent_id,
                    space_name: row.space_name,
                    parent_name: row.parent_name,
                    programme_order: row.programme_order,
                    path,
                },
            )
        })
        .collect()
}

pub(super) fn crumbs(location: &Location, space_id: i64) -> Vec<Crumb> {
    location
        .path
        .iter()
        .map(|(_, name, id)| Crumb {
            name: name.clone(),
            filter: if *id == space_id {
                Some(id.to_string())
            } else if *id == location.parent_id {
                Some(format!("venue:{id}"))
            } else {
                None
            },
        })
        .collect()
}

pub(super) struct Answers {
    tags: Vec<Tag>,
    pub(super) pills: Vec<Pill>,
    overflow: Vec<Pill>,
}

pub(super) fn answers(rows: &[&FieldValueRow]) -> Answers {
    let mut answers = Answers {
        tags: Vec::new(),
        pills: Vec::new(),
        overflow: Vec::new(),
    };
    for row in rows {
        let parsed: serde_json::Value = serde_json::from_str(&row.value).unwrap_or(serde_json::Value::Null);
        let values: Vec<String> = match &parsed {
            serde_json::Value::Array(items) => items
                .iter()
                .filter_map(|item| item.as_str().map(str::to_owned))
                .collect(),
            serde_json::Value::String(text) => vec![text.clone()],
            serde_json::Value::Null
            | serde_json::Value::Bool(_)
            | serde_json::Value::Number(_)
            | serde_json::Value::Object(_) => Vec::new(),
        };
        if row.field_type == "select" && parsed.is_array() {
            answers.tags.extend(values.iter().map(|value| Tag {
                slug: row.field_slug.clone(),
                value: value.clone(),
            }));
        }
        if row.show_on_cards {
            for (index, value) in values.iter().enumerate() {
                let pill = Pill {
                    value: value.clone(),
                    icon: row.field_icon.clone(),
                };
                if index < VISIBLE_PILLS {
                    answers.pills.push(pill);
                } else {
                    answers.overflow.push(pill);
                }
            }
        }
    }
    answers
}

/// The seats of a session and whether the viewer may take one now.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub(super) struct Seating {
    pub(super) takes_enrollment: bool,
    /// Django's `is_enrollment_available`: a window that can seat the session is open to the
    /// viewer now.
    enrollment_open: bool,
    pub(super) enrolled: i64,
    pub(super) waiting: i64,
    pub(super) limit: i64,
    spots_left: i64,
    scarce: bool,
}

/// Where a session sits, as the card shows it and the rooms grid orders it.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub(super) struct Place {
    room: String,
    pub(super) path: String,
    crumbs: Vec<Crumb>,
    venue_id: i64,
    venue_name: String,
    room_order: (bool, i64, String),
}

pub(super) fn place(location: Option<&Location>, space_id: i64) -> Place {
    Place {
        room: location.map_or_default(|location| location.space_name.clone()),
        path: location.map_or_default(|location| {
            location
                .path
                .iter()
                .map(|(_, name, _)| name.as_str())
                .collect::<Vec<_>>()
                .join(" > ")
        }),
        crumbs: location.map_or_default(|location| crumbs(location, space_id)),
        venue_id: location.map_or(0, |location| location.parent_id),
        venue_name: location.map_or_default(|location| location.parent_name.clone()),
        room_order: (
            space_id == 0,
            location.map_or(0, |location| location.programme_order),
            location.map_or_default(|location| serde_json::to_string(&location.path).unwrap_or_default()),
        ),
    }
}

/// Turns the programme's rows into cards; one per page, holding what every card reads.
pub(super) struct CardShaper<'a> {
    pub(super) context: &'a Context,
    pub(super) programme: &'a Programme,
    values_by_session: HashMap<i64, Vec<&'a FieldValueRow>>,
    pub(super) placeholder_covers: bool,
}

impl<'a> CardShaper<'a> {
    pub(super) fn new(context: &'a Context, programme: &'a Programme, placeholder_covers: bool) -> Self {
        let mut values_by_session: HashMap<i64, Vec<&FieldValueRow>> = HashMap::new();
        for value in &programme.values {
            values_by_session.entry(value.session_id).or_default().push(value);
        }
        Self {
            context,
            programme,
            values_by_session,
            placeholder_covers,
        }
    }

    /// Django's `access.seats(...)`: one of the windows that can seat the session is open to
    /// the viewer now.
    fn enrollment_open(&self, row: &SessionRow) -> bool {
        row.eligible_windows
            .split(',')
            .filter_map(|id| id.parse::<i64>().ok())
            .any(|id| self.programme.access.open_window_ids.contains(&id))
    }

    /// Django's `session_availability`: what the card's enrollment control says.
    fn availability(&self, row: &SessionRow, limit: i64, ended: bool, is_ongoing: bool) -> &'static str {
        let access = &self.programme.access;
        let takes_enrollment = row.participants_limit > 0;
        let open = self.enrollment_open(row);
        if ended {
            "ended"
        } else if access.limits_to_end_time && is_ongoing {
            "in-progress"
        } else if self.programme.masked.contains(&row.id) {
            // Django's mask sets `is_enrollment_available` with `is_full`: the card says Full,
            // whatever the windows say.
            "full"
        } else if !takes_enrollment {
            "no-enrollment"
        } else if !open {
            "unavailable"
        } else if row.participants_limit != 0 && row.enrolled >= limit {
            "full"
        } else {
            "available"
        }
    }

    fn faces(&self, session_id: i64) -> Vec<Face> {
        self.programme
            .seats
            .get(&session_id)
            .map_or_default(|seats| card_faces(seats, &self.programme.flags))
    }

    fn cover(&self, row: &SessionRow) -> Option<String> {
        if !row.cover_image.is_empty() {
            Some(crate::uploads::url(&row.cover_image))
        } else if self.placeholder_covers {
            Some(placeholder_cover_url(row.id))
        } else {
            None
        }
    }

    fn marks(&self, session_id: i64) -> ViewerMarks {
        let held = &self.programme.held;
        ViewerMarks {
            enrolled: held.enrolled.contains(&session_id),
            waiting: held.waiting.contains(&session_id),
            bookmarked: held.bookmarked.contains(&session_id),
        }
    }

    /// One card, its tiles left for the days to place.
    fn card(&self, row: SessionRow) -> Card {
        let locale = self.context.locale;
        let now = self.context.now;
        let (start, end) = (timestamp(&row.start_time), timestamp(&row.end_time));
        let local_start = start.to_zoned_datetime(self.context.zone.clone());
        let local_end = end.to_zoned_datetime(self.context.zone.clone());
        let space_id = row.space_id.unwrap_or(0);
        let location = self.programme.locations.get(&space_id);
        let (is_ongoing, ended) = (start <= now, end <= now);
        let limit = effective_limit(&row);
        let takes_enrollment = row.participants_limit > 0;
        let availability = self.availability(&row, limit, ended, is_ongoing);
        let spots_left = limit.saturating_sub(row.enrolled).max(0);
        let answers = answers(self.values_by_session.get(&row.id).map_or_default(Vec::as_slice));
        let tracks = track_names(&row);
        let category = row.category_name.clone().unwrap_or_default();
        let host = display_name(&row.host, &row.host);
        let data = SessionData {
            location,
            space_id,
            start: &local_start,
            end: &local_end,
            ended,
            marks: self.marks(row.id),
        }
        .attributes();
        Card {
            data,
            id: row.id,
            guild: self.programme.guilds.get(&row.id).cloned(),
            host_flagged: row
                .presenter_id
                .is_some_and(|presenter| self.programme.flags.contains_key(&presenter)),
            host_avatar: Avatar {
                source: &row.host_avatar_source,
                uploaded: &row.host_uploaded_avatar,
                provider: &row.host_provider_avatar,
                email: &row.host_email,
            }
            .url(),
            host,
            cover_url: self.cover(&row),
            min_age: row.min_age,
            duration: duration_label(&row.duration),
            place: place(location, space_id),
            space_id,
            tracks,
            category,
            tags: answers.tags,
            pills: answers.pills,
            overflow: answers.overflow,
            start: start.as_second(),
            end: end.as_second(),
            start_label: dates::render(locale, &local_start, "H:i"),
            end_label: dates::render(locale, &local_end, "H:i"),
            when_label: dates::render(locale, &local_start, "l, j F"),
            date_label: dates::render(locale, &local_start, "l, j E"),
            hours_label: hours_label(locale, &local_start, &local_end),
            status: if is_ongoing && !ended {
                "in-progress"
            } else {
                availability
            },
            availability,
            seating: Seating {
                takes_enrollment,
                enrollment_open: self.enrollment_open(&row),
                enrolled: row.enrolled,
                waiting: row.waiting,
                limit,
                spots_left,
                scarce: limit != 0 && spots_left.saturating_mul(SCARCE_ONE_IN) < limit,
            },
            ended,
            bookmarks: if self.programme.compact { row.bookmarks } else { 0 },
            faces: self.faces(row.id),
            tiles: Vec::new(),
            title: row.title,
            description: row.description,
        }
    }
}

fn hours_label(locale: Locale, start: &ZonedDateTime, end: &ZonedDateTime) -> String {
    let hour = |at| dates::render(locale, at, "G:i");
    format!("{}–{}", hour(start), hour(end))
}

/// The cards and the days they sit on.
pub(super) fn cards_and_days(
    context: &Context,
    rows: Vec<SessionRow>,
    programme: &Programme,
    placeholder_covers: bool,
) -> (Vec<Card>, Vec<Day>) {
    let pieces_by_card: Vec<_> = rows
        .iter()
        .map(|row| day_pieces(context, timestamp(&row.start_time), timestamp(&row.end_time)))
        .collect();
    let shaper = CardShaper::new(context, programme, placeholder_covers);
    let mut cards: Vec<Card> = rows.into_iter().map(|row| shaper.card(row)).collect();
    let days = lay_out_days(context, &mut cards, pieces_by_card);
    (cards, days)
}

/// Django's `present_party_history` cards: these sessions of one event, with enrollment shown
/// closed whatever the event's windows say.
pub(crate) async fn closed_cards(
    context: &Context,
    event_id: i64,
    session_ids: &HashSet<i64>,
    placeholder_covers: bool,
) -> laravel::Result<Vec<Card>> {
    let mut programme = programme(context, event_id, None).await?;
    programme.access.open_window_ids.clear();
    if programme.compact {
        // A long programme is a ledger on the event page and loads no seats; these cards show faces.
        for session_id in session_ids.iter().filter(|id| !programme.masked.contains(id)) {
            let seated = seats(event_id, Some(*session_id)).await?;
            programme.seats.insert(*session_id, seated);
        }
    }
    let rows = std::mem::take(&mut programme.rows)
        .into_iter()
        .filter(|row| session_ids.contains(&row.id))
        .collect();
    Ok(cards_and_days(context, rows, &programme, placeholder_covers).0)
}

/// The tag filters worth offering: fields whose options at least two sessions tell apart.
pub(super) async fn tag_fields(event_id: i64, cards: &[Card]) -> laravel::Result<Vec<TagField>> {
    if cards.iter().all(|card| card.tags.is_empty()) {
        return Ok(Vec::new());
    }
    let mut tag_fields: Vec<TagField> = Vec::new();
    for option in field_options(event_id).await? {
        match tag_fields.last_mut() {
            Some(field) if field.slug == option.field_slug => field.options.push(option.value),
            _ => tag_fields.push(TagField {
                slug: option.field_slug,
                name: option.field_name,
                options: vec![option.value],
            }),
        }
    }
    tag_fields.retain(|field| {
        let mut answered: Vec<&str> = cards
            .iter()
            .flat_map(|card| card.tags.iter())
            .filter(|tag| tag.slug == field.slug && field.options.contains(&tag.value))
            .map(|tag| tag.value.as_str())
            .collect();
        answered.sort_unstable();
        answered.dedup();
        answered.len() > 1
    });
    Ok(tag_fields)
}
