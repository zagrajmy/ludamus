//! The public event page, Django's `EventPageView`, for a reader who is not signed in: the hero,
//! every published session with what its card or ledger row prints, and the details dialog's
//! roster on demand. Signed in, the page renders as for a visitor; seats held, bookmarks and
//! enrollment actions are outside this slice.

use std::collections::{BTreeMap, HashMap, HashSet};

use laravel::db;
use laravel::head::{self, Head};
use laravel::inertia::props;
use laravel::prelude::*;
use laravel::time::civil::Date;
use laravel::time::{SignedDuration, Timestamp, ZonedDateTime, tz::TimeZone};
use serde::Serialize;
use ts_rs::TS;

use crate::dates;
use crate::http::context::{Context, Locale, parse_stored};
use crate::http::handlers::feed::{event_cover_url, placeholder_cover_url};
use crate::http::handlers::review_queue::{QueueEvent, own_proposals, review_queue};
use crate::http::shell::{Preview, display_name, gravatar, page_title, set_preview, shell, show_title, summary};
use crate::markdown;
use crate::stamp::Stamp;

/// Django's `COMPACT_SCHEDULE_MIN_SESSIONS`: from this many sessions the schedule is a ledger.
const COMPACT_MIN_SESSIONS: usize = 20;
/// Django's `PROGRAMME_DAY_STARTS_AT_HOUR`: a night session belongs to the evening before.
const DAY_TURNOVER_HOURS: i8 = 6;
/// Below one seat left in this many (a fifth), the spots label turns coral.
const SCARCE_ONE_IN: i64 = 5;
/// Field values a card shows before the rest fold into "+N".
const VISIBLE_PILLS: usize = 4;
/// Confirmed participants a card stacks beside the host.
const CARD_FACES: usize = 3;

#[derive(db::FromRow)]
struct EventRow {
    id: i64,
    name: String,
    slug: String,
    description: String,
    start_time: Stamp,
    end_time: Stamp,
    publication_time: Option<Stamp>,
    proposal_start_time: Option<Stamp>,
    proposal_end_time: Option<Stamp>,
    visibility: String,
    cover_image: String,
    address: String,
    use_session_cover_placeholders: bool,
    has_maps: bool,
    cover_buttons_at_bottom: bool,
}

#[derive(db::FromRow)]
struct Window {
    id: i64,
    start_time: Stamp,
    end_time: Stamp,
    limit_to_end_time: bool,
    banner_text: String,
    restrict_to_configured_users: bool,
}

#[derive(db::FromRow)]
struct SessionRow {
    id: i64,
    title: String,
    description: String,
    participants_limit: i64,
    presenter_id: Option<i64>,
    min_age: i64,
    duration: String,
    cover_image: String,
    host: String,
    host_email: String,
    category_name: Option<String>,
    space_id: Option<i64>,
    start_time: Stamp,
    end_time: Stamp,
    enrolled: i64,
    waiting: i64,
    max_percentage: Option<i64>,
    eligible_windows: String,
    bookmarks: i64,
    tracks: Option<String>,
}

#[derive(db::FromRow)]
struct LocationRow {
    space_id: i64,
    parent_id: i64,
    space_name: String,
    parent_name: String,
    programme_order: i64,
    sort_path: Option<String>,
}

#[derive(db::FromRow)]
struct FieldValueRow {
    session_id: i64,
    field_slug: String,
    field_type: String,
    field_icon: String,
    show_on_cards: bool,
    value: String,
}

#[derive(db::FromRow)]
struct FieldOptionRow {
    field_slug: String,
    field_name: String,
    value: String,
}

#[derive(db::FromRow)]
struct ViewerSeatRow {
    session_id: i64,
    status: String,
}

#[derive(db::FromRow)]
struct BookmarkRow {
    session_id: i64,
}

/// What one viewer holds on this event's sessions, theirs and their companions' together.
#[derive(Default)]
struct Held {
    enrolled: HashSet<i64>,
    waiting: HashSet<i64>,
    bookmarked: HashSet<i64>,
}

/// Django's `_set_user_participations` and the bookmark marks, for a signed-in viewer.
async fn held(event_id: i64, user_id: i64) -> laravel::Result<Held> {
    let seats: Vec<ViewerSeatRow> = db::query!(
        "SELECT p.session_id AS session_id, p.status AS status
           FROM session_participant p
           JOIN session s ON s.id = p.session_id
           JOIN \"user\" u ON u.id = p.user_id
          WHERE s.event_id = {event_id}
            AND (u.id = {user_id} OR (u.user_type = 'connected' AND u.manager_id = {user_id}))"
    )
    .select_as()
    .await?;
    let bookmarks: Vec<BookmarkRow> = db::query!(
        "SELECT b.session_id AS session_id
           FROM session_bookmark b
           JOIN session s ON s.id = b.session_id
          WHERE s.event_id = {event_id} AND b.user_id = {user_id}"
    )
    .select_as()
    .await?;
    let mut held = Held::default();
    for seat in seats {
        match seat.status.as_str() {
            "confirmed" => held.enrolled.insert(seat.session_id),
            "waiting" => held.waiting.insert(seat.session_id),
            _ => false,
        };
    }
    held.bookmarked = bookmarks.into_iter().map(|row| row.session_id).collect();
    Ok(held)
}

#[derive(db::FromRow)]
pub(crate) struct SeatRow {
    session_id: i64,
    user_id: i64,
    pub(crate) status: String,
    name: String,
    email: String,
    avatar_url: String,
    use_gravatar: bool,
    discord: String,
    joined: Stamp,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct Crumb {
    name: String,
    filter: Option<String>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct Pill {
    value: String,
    icon: String,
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
struct Tag {
    slug: String,
    value: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct Face {
    name: String,
    url: Option<String>,
    // Django's `danger_ring`: the viewer shadowbanned this person.
    flagged: bool,
}

/// Django's `GuildMarkDTO` on a card, kept only when the guild has a mark to draw.
#[derive(Serialize, TS, Clone, db::FromRow)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct CardGuild {
    #[serde(skip)]
    session_id: i64,
    name: String,
    logo_url: String,
}

/// Django's `marks_for_sessions`: the guild of the presenter's account in this sphere; for a
/// session without one, the guild of its first co-facilitator that has any, by name.
async fn guild_marks(sphere_id: i64, event_id: i64) -> laravel::Result<HashMap<i64, CardGuild>> {
    let presenters: Vec<CardGuild> = db::query!(
        "SELECT s.id AS session_id, g.name AS name, g.logo AS logo_url
           FROM session s
           JOIN guild_membership gm ON gm.member_id = s.presenter_id AND gm.sphere_id = {sphere_id}
           JOIN guild g ON g.id = gm.guild_id AND g.sphere_id = {sphere_id}
          WHERE s.event_id = {event_id} AND s.presenter_id IS NOT NULL"
    )
    .select_as()
    .await?;
    // NOTE: as Django's `_facilitators_in_sphere`, a row naming another sphere's guild is
    // left out whole, account or not.
    let crews: Vec<CardGuild> = db::query!(
        "SELECT sf.session_id AS session_id, g.name AS name, g.logo AS logo_url
           FROM session_facilitators sf
           JOIN session s ON s.id = sf.session_id
           JOIN facilitator f ON f.id = sf.facilitator_id AND f.deleted_at IS NULL
           JOIN event fe ON fe.id = f.event_id AND fe.sphere_id = {sphere_id}
           LEFT JOIN guild own ON own.id = f.guild_id
           LEFT JOIN guild_membership gm
                  ON f.user_id IS NOT NULL AND gm.member_id = f.user_id AND gm.sphere_id = {sphere_id}
           JOIN guild g ON g.sphere_id = {sphere_id}
                AND g.id = CASE WHEN f.user_id IS NULL THEN f.guild_id ELSE gm.guild_id END
          WHERE s.event_id = {event_id} AND s.presenter_id IS NULL
            AND (f.guild_id IS NULL OR own.sphere_id = {sphere_id})
          ORDER BY f.display_name, f.id"
    )
    .select_as()
    .await?;
    let mut marks = HashMap::new();
    for mark in presenters.into_iter().chain(crews) {
        marks.entry(mark.session_id).or_insert(mark);
    }
    marks.retain(|_, mark| !mark.logo_url.is_empty());
    for mark in marks.values_mut() {
        mark.logo_url = crate::uploads::url(&mark.logo_url);
    }
    Ok(marks)
}

/// One row of the dialog's roster: Django's `_roster_confirmed_row.html` and
/// `_roster_waiting_row.html`.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct RosterSeat {
    #[serde(flatten)]
    face: Face,
    // The viewer's own row, which says "You".
    me: bool,
    discord: Option<String>,
    // When the person took the place, as the waiting list shows it.
    joined: String,
}

/// One session as it sits on one programme day, clipped to it.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct Tile {
    day: usize,
    start: i64,
    end: i64,
    start_label: String,
    end_label: String,
    hour: i64,
    hour_label: String,
    /// Django's `slot.hour|date:"l, j F"`, which a one-day schedule prints before the hour.
    hour_date: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "Session")]
pub(crate) struct Card {
    data: BTreeMap<&'static str, String>,
    id: i64,
    title: String,
    host: String,
    host_avatar: Option<String>,
    // Django's `presenter_is_shadowbanned`: the viewer shadowbanned the presenter.
    host_flagged: bool,
    guild: Option<CardGuild>,
    description: String,
    cover_url: Option<String>,
    min_age: i64,
    duration: String,
    #[serde(flatten)]
    place: Place,
    space_id: i64,
    tracks: Vec<String>,
    category: String,
    tags: Vec<Tag>,
    pills: Vec<Pill>,
    overflow: Vec<Pill>,
    start: i64,
    end: i64,
    start_label: String,
    end_label: String,
    when_label: String,
    #[ts(type = "\"available\" | \"ended\" | \"full\" | \"in-progress\" | \"no-enrollment\" | \"unavailable\"")]
    status: &'static str,
    #[ts(type = "\"available\" | \"ended\" | \"full\" | \"in-progress\" | \"no-enrollment\" | \"unavailable\"")]
    availability: &'static str,
    #[serde(flatten)]
    seating: Seating,
    ended: bool,
    bookmarks: i64,
    faces: Vec<Face>,
    tiles: Vec<Tile>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct Day {
    key: String,
    start: i64,
    name: String,
    date: String,
    abbreviation: String,
    label: String,
    folded: bool,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct StatusPill {
    label: String,
    #[ts(type = "\"ended\" | \"enrollment\" | \"live\" | \"proposals\" | \"upcoming\"")]
    tone: &'static str,
    icon: Option<&'static str>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct TagField {
    slug: String,
    name: String,
    options: Vec<String>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
enum CoverTools {
    Top,
    Bottom,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct Hero {
    name: String,
    slug: String,
    description_html: String,
    cover: HeroCover,
    #[serde(flatten)]
    when: HeroWhen,
    address_lines: Vec<String>,
    address_query: String,
    google_calendar_url: String,
    maps_url: Option<String>,
    print_url: String,
    is_ended: bool,
    is_proposal_active: bool,
    is_unlisted: bool,
    pills: Vec<StatusPill>,
    tickets: HeroTickets,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
struct HeroCover {
    url: String,
    /// Stock art, which says nothing about the event.
    is_placeholder: bool,
    tools: CoverTools,
}

/// What the hero offers of the ticket shop: Django's `ticket_shop` on the event page.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
struct HeroTickets {
    on_sale: bool,
    has_tickets: bool,
    viewer_tickets: i64,
}

/// When the event runs, in the forms the hero shows it.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
struct HeroWhen {
    start_iso: String,
    end_iso: String,
    same_day: bool,
    day_label: String,
    start_short: String,
    end_short: String,
    start_time: String,
    end_time: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
struct RosterSeats {
    enrolled: i64,
    waiting: i64,
    limit: i64,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct Roster {
    session_id: i64,
    description_html: String,
    fields: Vec<crate::http::handlers::field_answers::FieldAnswer>,
    confirmed: Vec<RosterSeat>,
    waiting: Vec<RosterSeat>,
    // Django's dialog host row: the presenter's Discord handle, when they have an account.
    host_discord: Option<String>,
    // The seats as this read found them: the page's own counts may be older than the roster.
    seats: RosterSeats,
    report_url: String,
    login_url: String,
    footer: Option<crate::http::handlers::enroll::Footer>,
    // Whether the visitor's anonymous code holds a seat or a place in the queue here.
    anonymous_seat: bool,
    // Django's `enroll_opens_at`: "Your enrollment opens …", when that is all the footer has.
    opens_label: Option<String>,
    // Django's `map_pk`: the plan the room is drawn on.
    map_id: Option<i64>,
    // Django's `can_edit`: the presenter's edit form, when facilitators may edit.
    edit_url: Option<String>,
}

struct Access {
    open_window_ids: Vec<i64>,
    opens_at: Option<Timestamp>,
    limits_to_end_time: bool,
    banners: Vec<String>,
}

fn timestamp(stored: &str) -> Timestamp {
    parse_stored(stored).unwrap_or(Timestamp::UNIX_EPOCH)
}

fn iso(at: &ZonedDateTime) -> String {
    at.strftime("%Y-%m-%dT%H:%M:%S%:z").to_string()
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

/// Django's `event_when_and_where`: the link preview of an event without a description.
fn event_when_and_where(locale: Locale, start: &ZonedDateTime, end: &ZonedDateTime, address: &str) -> String {
    let day = dates::render(locale, start, "l, j E");
    let when = if start.date() == end.date() {
        format!(
            "{day} · {}–{}",
            dates::render(locale, start, "G:i"),
            dates::render(locale, end, "G:i")
        )
    } else {
        format!("{day} – {}", dates::render(locale, end, "l, j E"))
    };
    if address.is_empty() {
        when
    } else {
        format!("{when} — {address}")
    }
}

/// Django's `session_link_preview` description: when, where, who, then the opening words.
fn session_preview(locale: Locale, zone: &TimeZone, card: &Card) -> String {
    let mut parts = Vec::new();
    if let (Ok(start), Ok(end)) = (Timestamp::from_second(card.start), Timestamp::from_second(card.end)) {
        let (start, end) = (
            start.to_zoned_datetime(zone.clone()),
            end.to_zoned_datetime(zone.clone()),
        );
        parts.push(format!(
            "{} · {}–{}",
            dates::render(locale, &start, "l, j E"),
            dates::render(locale, &start, "G:i"),
            dates::render(locale, &end, "G:i")
        ));
    }
    if !card.place.path.is_empty() {
        parts.push(format!("— {}", card.place.path));
    }
    if !card.host.is_empty() {
        parts.push(format!("· {}", card.host));
    }
    let words = summary(&markdown::to_plain_text(&card.description));
    if !words.is_empty() {
        parts.push(format!("| {words}"));
    }
    parts.join(" ")
}

/// Django's `short_date`: "Sat Dec 26" in English, "So 26 gru" in Polish.
fn short_date(locale: Locale, at: &ZonedDateTime) -> String {
    let format = match locale {
        Locale::En => "D M j",
        Locale::Pl => "D j b",
    };
    dates::render(locale, at, format)
}

fn turnover_date(context: &Context, at: Timestamp) -> Date {
    at.to_zoned_datetime(context.zone.clone())
        .checked_sub(SignedDuration::from_hours(i64::from(DAY_TURNOVER_HOURS)))
        .map_or_else(
            |_| at.to_zoned_datetime(context.zone.clone()).date(),
            |shifted| shifted.date(),
        )
}

fn day_opening(context: &Context, day: Date) -> ZonedDateTime {
    day.at(DAY_TURNOVER_HOURS, 0, 0, 0)
        .to_zoned_datetime(context.zone.clone())
        .unwrap_or_else(|_| Timestamp::UNIX_EPOCH.to_zoned_datetime(context.zone.clone()))
}

/// Django's `DayTurnover.windows`: one piece of the session per programme day it touches.
fn day_pieces(context: &Context, start: Timestamp, end: Timestamp) -> Vec<(Date, Timestamp, Timestamp)> {
    let first = turnover_date(context, start);
    let last = turnover_date(context, end);
    if first == last {
        return vec![(first, start, end)];
    }
    let mut pieces = Vec::new();
    let mut day = first;
    while day <= last {
        let opens = day_opening(context, day).timestamp();
        let next = day.tomorrow().unwrap_or(day);
        let closes = day_opening(context, next).timestamp();
        let piece_start = if start > opens { start } else { opens };
        let piece_end = if end < closes { end } else { closes };
        if piece_start < piece_end {
            pieces.push((day, piece_start, piece_end));
        }
        if next == day {
            break;
        }
        day = next;
    }
    pieces
}

fn floor_to_hour(context: &Context, at: Timestamp) -> ZonedDateTime {
    let local = at.to_zoned_datetime(context.zone.clone());
    local
        .with()
        .minute(0)
        .second(0)
        .subsec_nanosecond(0)
        .build()
        .unwrap_or(local)
}

async fn event_row(sphere_id: i64, slug: &str) -> laravel::Result<Option<EventRow>> {
    db::query!(
        "SELECT event.id AS id, event.name AS name, event.slug AS slug,
                event.description AS description, event.start_time AS start_time,
                event.end_time AS end_time, event.publication_time AS publication_time,
                event.proposal_start_time AS proposal_start_time,
                event.proposal_end_time AS proposal_end_time, event.visibility AS visibility,
                event.cover_image AS cover_image, event.address AS address,
                event.use_session_cover_placeholders AS use_session_cover_placeholders,
                EXISTS (SELECT 1 FROM event_map WHERE event_map.event_id = event.id) AS has_maps,
                sphere.event_cover_buttons_at_bottom AS cover_buttons_at_bottom
           FROM event JOIN sphere ON sphere.id = event.sphere_id
          WHERE event.sphere_id = {sphere_id} AND event.slug = {slug} AND event.deleted_at IS NULL
          LIMIT 1"
    )
    .select_one_as()
    .await
}

async fn windows(event_id: i64) -> laravel::Result<Vec<Window>> {
    db::query!(
        "SELECT id, start_time, end_time, limit_to_end_time, banner_text, restrict_to_configured_users
           FROM enrollment_config WHERE event_id = {event_id} ORDER BY id LIMIT 200"
    )
    .select_as()
    .await
}

/// The sessions the schedule lists, as the Node port's `listScheduledCards` reads them: one
/// statement for the rows and their seat counts, the rest keyed by event. Seats, bookmarks and
/// tracks are counted once for the event and joined, not once per session.
async fn session_rows(event_id: i64, now: &Stamp, only: Option<i64>) -> laravel::Result<Vec<SessionRow>> {
    let every_session = only.is_none();
    let only = only.unwrap_or(0);
    db::query!(
        "SELECT s.id AS id, s.title AS title, s.description AS description,
                s.participants_limit AS participants_limit, s.presenter_id AS presenter_id,
                s.min_age AS min_age, s.duration AS duration, s.cover_image AS cover_image,
                COALESCE(NULLIF(u.name, ''), s.facilitator_name, '') AS host,
                COALESCE(u.email, '') AS host_email,
                c.name AS category_name, a.space_id AS space_id,
                a.start_time AS start_time, a.end_time AS end_time,
                COALESCE(seats.enrolled, 0) AS enrolled,
                COALESCE(seats.waiting, 0) AS waiting,
                (SELECT MAX(ec.percentage_slots) FROM enrollment_config ec
                  WHERE ec.event_id = s.event_id AND ec.start_time < {now} AND {now} < ec.end_time
                    AND s.participants_limit <> 0
                    AND (ec.limit_to_end_time = FALSE OR a.start_time < ec.end_time)) AS max_percentage,
                (SELECT COALESCE(string_agg(CAST(ec.id AS TEXT), ','), '') FROM enrollment_config ec
                  WHERE ec.event_id = s.event_id AND ec.start_time < {now} AND {now} < ec.end_time
                    AND s.participants_limit <> 0
                    AND (ec.limit_to_end_time = FALSE OR a.start_time < ec.end_time)) AS eligible_windows,
                COALESCE(saved.bookmarks, 0) AS bookmarks,
                listed.tracks AS tracks
           FROM session s
           JOIN agenda_item a ON a.session_id = s.id
           LEFT JOIN proposal_category c ON c.id = s.category_id
           LEFT JOIN \"user\" u ON u.id = s.presenter_id
           LEFT JOIN (
             SELECT p.session_id AS session_id,
                    SUM(CASE WHEN p.status IN ('confirmed', 'offered') THEN 1 ELSE 0 END) AS enrolled,
                    SUM(CASE WHEN p.status = 'waiting' THEN 1 ELSE 0 END) AS waiting
               FROM session_participant p JOIN session ps ON ps.id = p.session_id
              WHERE ps.event_id = {event_id}
              GROUP BY p.session_id) seats ON seats.session_id = s.id
           LEFT JOIN (
             SELECT b.session_id AS session_id, COUNT(*) AS bookmarks
               FROM session_bookmark b JOIN session bs ON bs.id = b.session_id
              WHERE bs.event_id = {event_id}
              GROUP BY b.session_id) saved ON saved.session_id = s.id
           LEFT JOIN (
             SELECT st.session_id AS session_id, string_agg(t.name, {UNIT} ORDER BY t.name, t.id) AS tracks
                FROM session_tracks st JOIN track t ON t.id = st.track_id
               JOIN session ts ON ts.id = st.session_id
              WHERE ts.event_id = {event_id}
              GROUP BY st.session_id) listed ON listed.session_id = s.id
          WHERE s.event_id = {event_id} AND s.deleted_at IS NULL
            AND ({every_session} OR s.id = {only})
            AND NOT EXISTS (
              SELECT 1 FROM session_tracks pst JOIN track pt ON pt.id = pst.track_id
               WHERE pst.session_id = s.id AND pt.is_public = FALSE)
          ORDER BY a.start_time, s.id
          LIMIT 2000"
    )
    .select_as()
    .await
}

async fn locations(event_id: i64) -> laravel::Result<Vec<LocationRow>> {
    db::query!(
        "WITH RECURSIVE chain(leaf_id, id, parent_id, name, ord, depth) AS (
           SELECT id, id, parent_id, name, \"order\", 0 FROM space WHERE event_id = {event_id}
           UNION ALL
           SELECT chain.leaf_id, p.id, p.parent_id, p.name, p.\"order\", chain.depth + 1
             FROM chain JOIN space p ON p.id = chain.parent_id
            WHERE p.event_id = {event_id} AND chain.depth < 7
         )
         SELECT leaf.id AS space_id, COALESCE(leaf.parent_id, 0) AS parent_id,
                leaf.name AS space_name, COALESCE(parent.name, '') AS parent_name,
                leaf.programme_order AS programme_order,
                (SELECT string_agg(CAST(chain.ord AS TEXT) || {UNIT} || chain.name || {UNIT} || CAST(chain.id AS TEXT),
                          {RECORD} ORDER BY chain.depth DESC)
                   FROM chain WHERE chain.leaf_id = leaf.id) AS sort_path
           FROM space leaf
           LEFT JOIN space parent ON parent.id = leaf.parent_id AND parent.event_id = leaf.event_id
          WHERE leaf.event_id = {event_id}
          LIMIT 2000"
    )
    .select_as()
    .await
}

async fn field_values(event_id: i64, only: Option<i64>) -> laravel::Result<Vec<FieldValueRow>> {
    let every_session = only.is_none();
    let only = only.unwrap_or(0);
    db::query!(
        "SELECT v.session_id AS session_id, f.slug AS field_slug,
                f.field_type AS field_type, f.icon AS field_icon, f.show_on_cards AS show_on_cards,
                CAST(v.value AS TEXT) AS value
           FROM session_field_value v
           JOIN session_field f ON f.id = v.field_id
           JOIN session s ON s.id = v.session_id
          WHERE s.event_id = {event_id} AND f.is_public = TRUE AND ({every_session} OR s.id = {only})
          ORDER BY f.\"order\", f.name, v.id
          LIMIT 20000"
    )
    .select_as()
    .await
}

async fn field_options(event_id: i64) -> laravel::Result<Vec<FieldOptionRow>> {
    db::query!(
        "SELECT f.slug AS field_slug, f.name AS field_name, o.value AS value
           FROM session_field f JOIN session_field_option o ON o.field_id = f.id
          WHERE f.event_id = {event_id} AND f.field_type = 'select' AND f.is_public = TRUE
          ORDER BY f.\"order\", f.name, o.\"order\", o.label
          LIMIT 5000"
    )
    .select_as()
    .await
}

/// Seats with the people in them, for one session (the dialog) or all (the card faces).
pub(crate) async fn seats(event_id: i64, session_id: Option<i64>) -> laravel::Result<Vec<SeatRow>> {
    let any_session = session_id.is_none();
    let session_id = session_id.unwrap_or(0);
    db::query!(
        "SELECT p.session_id AS session_id, p.user_id AS user_id, p.status AS status,
                u.discord_username AS discord, p.creation_time AS joined,
                COALESCE(NULLIF(u.name, ''), u.username, '') AS name, u.email AS email,
                CASE
                  WHEN u.avatar_source = 'uploaded' AND u.uploaded_avatar <> '' THEN '/media/' || u.uploaded_avatar
                  WHEN u.avatar_source = 'provider' AND u.avatar_url <> '' THEN u.avatar_url
                  WHEN u.avatar_source = 'gravatar' AND u.email <> '' THEN ''
                  WHEN u.avatar_url <> '' THEN u.avatar_url
                  ELSE ''
                END AS avatar_url,
                (u.avatar_url = '' OR u.avatar_source = 'gravatar') AND u.email <> ''
                  AND NOT (u.avatar_source = 'uploaded' AND u.uploaded_avatar <> '') AS use_gravatar
           FROM session_participant p
           JOIN \"user\" u ON u.id = p.user_id
           JOIN session s ON s.id = p.session_id
          WHERE s.event_id = {event_id} AND ({any_session} OR p.session_id = {session_id})
          ORDER BY p.id
          LIMIT 5000"
    )
    .select_as()
    .await
}

/// The signed-in viewer as the roster draws them, for the modal's optimistic seat.
pub(crate) fn viewer_face(viewer: &crate::http::context::Viewer) -> Face {
    Face {
        name: display_name(&viewer.name, &viewer.email),
        url: if viewer.use_gravatar || viewer.avatar_url.is_empty() {
            gravatar(&viewer.email)
        } else {
            Some(viewer.avatar_url.clone())
        },
        flagged: false,
    }
}

pub(crate) fn face(seat: &SeatRow, flagged: bool) -> Face {
    let name = display_name(&seat.name, &seat.email);
    Face {
        url: if seat.use_gravatar || seat.avatar_url.is_empty() {
            gravatar(&seat.email)
        } else {
            Some(seat.avatar_url.clone())
        },
        name,
        flagged,
    }
}

/// Django's `|date:"M j, G:i"` on a participation's creation time.
fn joined_label(context: &Context, at: Timestamp) -> String {
    dates::render(context.locale, &at.to_zoned_datetime(context.zone.clone()), "M j, G:i")
}

pub(crate) fn roster_seat(context: &Context, seat: &SeatRow, flags: &Flags) -> RosterSeat {
    RosterSeat {
        face: face(seat, flags.contains_key(&seat.user_id)),
        me: context.viewer.as_ref().is_some_and(|viewer| viewer.id == seat.user_id),
        discord: (!seat.discord.is_empty()).then(|| seat.discord.clone()),
        joined: joined_label(context, timestamp(&seat.joined)),
    }
}

/// Django's `data-roster-self-template`: the row the viewer's own click adds before the server
/// answers, joined "now".
pub(crate) fn viewer_seat(context: &Context, viewer: &crate::http::context::Viewer, discord: String) -> RosterSeat {
    RosterSeat {
        face: viewer_face(viewer),
        me: true,
        discord: (!discord.is_empty()).then_some(discord),
        joined: joined_label(context, context.now),
    }
}

/// Django's `viewer_access`: the windows this viewer may use (open to everyone, or restricted
/// to pass holders and `configured` holds a pass there), and the next of them to open.
fn access(windows: &[Window], now: Timestamp, configured: &HashSet<i64>) -> Access {
    let usable: Vec<&Window> = windows
        .iter()
        .filter(|window| !window.restrict_to_configured_users || configured.contains(&window.id))
        .collect();
    let open = |window: &Window| timestamp(&window.start_time) <= now && now < timestamp(&window.end_time);
    let opened: Vec<&Window> = windows.iter().filter(|window| open(window)).collect();
    Access {
        open_window_ids: usable
            .iter()
            .filter(|window| open(window))
            .map(|window| window.id)
            .collect(),
        opens_at: usable
            .iter()
            .map(|window| timestamp(&window.start_time))
            .filter(|start| *start > now)
            .min(),
        limits_to_end_time: opened.iter().any(|window| window.limit_to_end_time),
        banners: opened
            .iter()
            .filter(|window| !window.banner_text.is_empty())
            .map(|window| window.banner_text.clone())
            .collect(),
    }
}

fn opens_label(context: &Context, opens_at: Timestamp) -> String {
    let local = opens_at.to_zoned_datetime(context.zone.clone());
    context
        .locale
        .t("Your enrollment opens %(day)s at %(time)s")
        .replace("%(day)s", &short_date(context.locale, &local))
        .replace("%(time)s", &format!("{}:{:02}", local.hour(), local.minute()))
}

fn status_pills(context: &Context, is_live: bool, is_ended: bool, proposals: bool, access: &Access) -> Vec<StatusPill> {
    let locale = context.locale;
    let mut pills = Vec::new();
    if is_live {
        pills.push(StatusPill {
            label: locale.t("Happening now!"),
            tone: "live",
            icon: None,
        });
    } else if is_ended {
        pills.push(StatusPill {
            label: locale.t("Completed"),
            tone: "ended",
            icon: Some("check-circle"),
        });
    }
    if !access.open_window_ids.is_empty() {
        pills.push(StatusPill {
            label: locale.t("Enrollment Open"),
            tone: "enrollment",
            icon: Some("user-plus"),
        });
    } else if let Some(opens_at) = access.opens_at {
        pills.push(StatusPill {
            label: opens_label(context, opens_at),
            tone: "upcoming",
            icon: Some("clock"),
        });
    }
    if proposals {
        pills.push(StatusPill {
            label: locale.t("Proposals Open"),
            tone: "proposals",
            icon: Some("light-bulb"),
        });
    }
    if !is_live && !is_ended && access.opens_at.is_none() {
        pills.push(StatusPill {
            label: locale.t("Upcoming"),
            tone: "upcoming",
            icon: Some("clock"),
        });
    }
    pills.truncate(2);
    pills
}

fn google_calendar_url(context: &Context, event: &EventRow, start: Timestamp, end: Timestamp) -> String {
    let utc = |at: Timestamp| at.strftime("%Y%m%dT%H%M%SZ").to_string();
    let details = format!("{}/event/{}/", context.sphere_origin(), event.slug);
    let mut query = vec![
        ("action", "TEMPLATE".to_owned()),
        ("text", event.name.clone()),
        ("dates", format!("{}/{}", utc(start), utc(end))),
        ("details", details),
    ];
    let address = event
        .address
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>();
    if !address.is_empty() {
        query.push(("location", address.join(", ")));
    }
    let encoded = query
        .into_iter()
        .map(|(key, value)| format!("{key}={}", form_encode(&value)))
        .collect::<Vec<_>>()
        .join("&");
    format!("https://calendar.google.com/calendar/render?{encoded}")
}

/// `urllib.parse.urlencode`'s quoting: spaces as `+`, the unreserved set kept.
fn form_encode(value: &str) -> String {
    value
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => char::from(byte).to_string(),
            b' ' => "+".to_owned(),
            other => format!("%{other:02X}"),
        })
        .collect()
}

/// Django's `urlencode` filter, which keeps `/` and turns a space into `%20`.
fn path_encode(value: &str) -> String {
    value
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' | b'/' => char::from(byte).to_string(),
            other => format!("%{other:02X}"),
        })
        .collect()
}

fn query_param<'a>(context: &'a Context, name: &str) -> Option<&'a str> {
    context.query.as_deref()?.split('&').find_map(|pair| {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        (key == name).then_some(value)
    })
}

/// Django's `EventICSView`: the event as a one-entry calendar file, private to its reader
/// since an unpublished event answers only to panel access.
pub(crate) async fn ics(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    use crate::http::handlers::encounters::{CalendarEntry, ics_document};
    let context = Context::load(&request).await?;
    let Some(event) = open_event(&context, &slug).await? else {
        return Err(laravel::abort(404));
    };
    let host = request
        .headers()
        .get("host")
        .and_then(|host| host.to_str().ok())
        .map_or_else(|| context.sphere.domain.clone(), str::to_owned);
    let location = event
        .address
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join(", ");
    let entry = CalendarEntry {
        uid: format!("event-{}@{host}", event.id),
        title: &event.name,
        start: event.start_time.timestamp().unwrap_or(Timestamp::UNIX_EPOCH),
        end: event.end_time.timestamp(),
        url: format!("{}/event/{}/", context.sphere_origin(), event.slug),
        location: &location,
        description: "",
    };
    crate::note!(event_id = event.id, "event calendar file served");
    Ok((
        [
            ("content-type", "text/calendar; charset=utf-8".to_owned()),
            (
                "content-disposition",
                format!("attachment; filename=\"{}.ics\"", event.slug),
            ),
            ("cache-control", "private, max-age=180".to_owned()),
            ("vary", "Cookie".to_owned()),
        ],
        ics_document(&entry, context.now),
    )
        .into_response())
}

/// The event a visitor may see; `None` for a missing or unpublished one, which Django's
/// `custom_404` answers alike so a miss never tells whether an unannounced event exists.
/// Django's `read_public_event` for the event's side pages: the open event's id and name.
pub(crate) async fn public_event(context: &Context, slug: &str) -> laravel::Result<Option<(i64, String)>> {
    Ok(open_event(context, slug).await?.map(|event| (event.id, event.name)))
}

async fn open_event(context: &Context, slug: &str) -> laravel::Result<Option<EventRow>> {
    let Some(event) = event_row(context.sphere.id, slug).await? else {
        return Ok(None);
    };
    let now = context.now_stored();
    let published = event.publication_time.as_deref().is_some_and(|at| at <= now.as_str());
    let is_open = published || event.visibility == "unlisted";
    Ok((is_open || context.has_panel_access()).then_some(event))
}

struct Location {
    parent_id: i64,
    space_name: String,
    parent_name: String,
    programme_order: i64,
    path: Vec<(i64, String, i64)>,
}

/// The part of Django's `session_data_attrs` only the server knows: the times with their offset,
/// the programme day, the venue and room ids, and the viewer's marks. The page's
/// `sessionAttributes` adds the attributes that restate the card's own fields.
struct SessionData<'a> {
    location: Option<&'a Location>,
    space_id: i64,
    start: &'a ZonedDateTime,
    end: &'a ZonedDateTime,
    ended: bool,
    marks: ViewerMarks,
}

/// What the viewer and their companions hold on one session.
struct ViewerMarks {
    enrolled: bool,
    waiting: bool,
    bookmarked: bool,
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

/// Separates the fields of an aggregated row (ASCII unit separator).
const UNIT: &str = "\u{1f}";
/// Separates the rows of an aggregate (ASCII record separator).
const RECORD: &str = "\u{1e}";

/// A space's chain from its root, each step `order UNIT name UNIT id`, steps apart by `RECORD`.
fn sort_path(aggregated: &str) -> Vec<(i64, String, i64)> {
    aggregated
        .split(RECORD)
        .filter_map(|step| {
            let mut fields = step.splitn(3, UNIT);
            let order = fields.next()?.parse().ok()?;
            let name = fields.next()?.to_owned();
            let id = fields.next()?.parse().ok()?;
            Some((order, name, id))
        })
        .collect()
}

fn location_map(rows: Vec<LocationRow>) -> HashMap<i64, Location> {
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

fn crumbs(location: &Location, space_id: i64) -> Vec<Crumb> {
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

struct Answers {
    tags: Vec<Tag>,
    pills: Vec<Pill>,
    overflow: Vec<Pill>,
}

fn answers(rows: &[&FieldValueRow]) -> Answers {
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

/// Where the event stands now: what the hero's dates and pills are read from.
struct EventMoment {
    start: Timestamp,
    end: Timestamp,
    is_live: bool,
    is_ended: bool,
    is_proposal_active: bool,
}

/// Django's `is_proposal_window_open`: its dates alone, whether or not the event is published.
fn proposal_window_open(context: &Context, event: &EventRow) -> bool {
    let now_stored = context.now_stored();
    match (&event.proposal_start_time, &event.proposal_end_time) {
        (Some(opens), Some(closes)) => opens.as_str() <= now_stored.as_str() && now_stored.as_str() <= closes.as_str(),
        _ => false,
    }
}

fn event_moment(context: &Context, event: &EventRow) -> EventMoment {
    let now = context.now;
    let now_stored = context.now_stored();
    let start = timestamp(&event.start_time);
    let end = timestamp(&event.end_time);
    let published = event
        .publication_time
        .as_deref()
        .is_some_and(|at| at <= now_stored.as_str());
    let proposal_window = proposal_window_open(context, event);
    EventMoment {
        start,
        end,
        is_live: start < now && now < end,
        is_ended: end < now,
        is_proposal_active: (published || event.visibility == "unlisted") && proposal_window,
    }
}

/// Everything the session cards are built from, read in one pass per page.
/// Django's `_SIMULACRA_FILL`: the seats a masked session with no limit pretends to have.
pub(crate) const SIMULACRA_FILL: i64 = 8;
/// Django's `_SIMULACRA_NAMES`: who a masked session pretends is seated.
const SIMULACRA_NAMES: [&str; 3] = ["Aleksandra Nowak", "Piotr Kowalski", "Maria Wiśniewska"];

/// Django's `mask_session_card`: a viewer banned from the event sees every session full, and a
/// viewer a presenter shadowbanned sees that presenter's sessions full, with made-up people in
/// the seats, so neither can tell from the page that they were banned.
pub(crate) struct Mask {
    event_banned: bool,
    banned_by: HashSet<i64>,
    pub(crate) flags: Flags,
}

/// The people the viewer shadowbanned, and when. Only the viewer's own pages flag them.
pub(crate) type Flags = HashMap<i64, Stamp>;

pub(crate) async fn flags(viewer_id: i64) -> laravel::Result<Flags> {
    Ok(
        db::query!("SELECT target_id, created_at FROM shadowban WHERE owner_id = {viewer_id}")
            .select_as::<(i64, Stamp)>()
            .await?
            .into_iter()
            .collect(),
    )
}

/// Django's `SessionShadowbanWarningDTO`: someone on the session the viewer shadowbanned.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct ShadowbanWarning {
    #[serde(flatten)]
    face: Face,
    // Django's `date:"SHORT_DATE_FORMAT"` on the day of the shadowban.
    since: String,
}

/// Django's `list_session_warnings`: the people signed up here, seated or waiting, whom the
/// viewer shadowbanned, by name.
pub(crate) async fn shadowban_warnings(
    context: &Context,
    event_id: i64,
    session_id: i64,
) -> laravel::Result<Vec<ShadowbanWarning>> {
    let Some(viewer_id) = context.viewer.as_ref().map(|viewer| viewer.id) else {
        return Ok(Vec::new());
    };
    let flags = flags(viewer_id).await?;
    if flags.is_empty() {
        return Ok(Vec::new());
    }
    let format = match context.locale {
        Locale::Pl => "d.m.Y",
        Locale::En => "m/d/Y",
    };
    let mut seen = HashSet::new();
    let mut warnings: Vec<ShadowbanWarning> = seats(event_id, Some(session_id))
        .await?
        .iter()
        .filter(|seat| seen.insert(seat.user_id))
        .filter_map(|seat| {
            let since = timestamp(flags.get(&seat.user_id)?).to_zoned_datetime(context.zone.clone());
            Some(ShadowbanWarning {
                face: face(seat, true),
                since: dates::render(context.locale, &since, format),
            })
        })
        .collect();
    warnings.sort_by(|left, right| left.face.name.cmp(&right.face.name));
    Ok(warnings)
}

impl Mask {
    pub(crate) async fn for_viewer(context: &Context, event_id: i64) -> laravel::Result<Self> {
        let Some(viewer_id) = context.viewer.as_ref().map(|viewer| viewer.id) else {
            return Ok(Self {
                event_banned: false,
                banned_by: HashSet::new(),
                flags: Flags::new(),
            });
        };
        let event_banned =
            db::query!("SELECT COUNT(*) FROM event_ban WHERE event_id = {event_id} AND user_id = {viewer_id}")
                .scalar::<i64>()
                .await?
                .unwrap_or(0)
                > 0;
        let banned_by = db::query!("SELECT owner_id FROM shadowban WHERE target_id = {viewer_id}")
            .select_as::<(i64,)>()
            .await?
            .into_iter()
            .map(|(owner_id,)| owner_id)
            .collect();
        Ok(Self {
            event_banned,
            banned_by,
            flags: flags(viewer_id).await?,
        })
    }

    pub(crate) fn hides(&self, presenter_id: Option<i64>) -> bool {
        self.event_banned || presenter_id.is_some_and(|presenter| self.banned_by.contains(&presenter))
    }

    /// Django's `fake_full_card` on the row: every seat taken, nobody waiting, and a session
    /// without a limit filled to `SIMULACRA_FILL`. Returns the people who pretend to sit there.
    fn fill(row: &mut SessionRow) -> Vec<SeatRow> {
        let fill = match effective_limit(row) {
            0 => SIMULACRA_FILL,
            limit => limit,
        };
        row.participants_limit = fill;
        row.max_percentage = None;
        row.enrolled = fill;
        row.waiting = 0;
        SIMULACRA_NAMES
            .iter()
            .take(usize::try_from(fill).unwrap_or(usize::MAX))
            .map(|name| SeatRow {
                session_id: row.id,
                user_id: 0,
                status: "confirmed".to_owned(),
                name: (*name).to_owned(),
                email: String::new(),
                avatar_url: String::new(),
                use_gravatar: false,
                discord: String::new(),
                joined: Stamp::at(Timestamp::UNIX_EPOCH),
            })
            .collect()
    }
}

struct Programme {
    rows: Vec<SessionRow>,
    /// The sessions the viewer sees through the mask.
    masked: HashSet<i64>,
    access: Access,
    held: Held,
    compact: bool,
    locations: HashMap<i64, Location>,
    values: Vec<FieldValueRow>,
    seats: HashMap<i64, Vec<SeatRow>>,
    flags: Flags,
    guilds: HashMap<i64, CardGuild>,
}

/// Django's `_windows_holding_passes`: the restricted windows, open or not, where the viewer
/// holds a pass; only a restricted window makes the answer matter, and reading it may ask the shop.
async fn windows_holding_passes(context: &Context, event_id: i64, windows: &[Window]) -> laravel::Result<HashSet<i64>> {
    let mut holding = HashSet::new();
    let Some(email) = context
        .viewer
        .as_ref()
        .map(|viewer| viewer.email.clone())
        .filter(|email| !email.is_empty())
    else {
        return Ok(holding);
    };
    let now = context.now_stored();
    let mut tickets = crate::passes::Tickets::for_event(event_id);
    for window in windows.iter().filter(|window| window.restrict_to_configured_users) {
        let slots = tickets
            .user_slots(window.id, &email, &now)
            .await?
            .saturating_add(crate::passes::domain_slots(window.id, &email).await?);
        if slots > 0 {
            holding.insert(window.id);
        }
    }
    Ok(holding)
}

async fn programme(context: &Context, event_id: i64) -> laravel::Result<Programme> {
    let windows = windows(event_id).await?;
    let mut rows = session_rows(event_id, &context.now_stored(), None).await?;
    let mut held = match &context.viewer {
        Some(viewer) => held(event_id, viewer.id).await?,
        None => Held::default(),
    };
    let mask = Mask::for_viewer(context, event_id).await?;
    let compact = rows.len() >= COMPACT_MIN_SESSIONS;
    let mut seats_by_session: HashMap<i64, Vec<SeatRow>> = HashMap::new();
    if !compact {
        for seat in seats(event_id, None).await? {
            seats_by_session.entry(seat.session_id).or_default().push(seat);
        }
    }
    let mut masked = HashSet::new();
    for row in rows.iter_mut().filter(|row| mask.hides(row.presenter_id)) {
        let simulacra = Mask::fill(row);
        if !compact {
            seats_by_session.insert(row.id, simulacra);
        }
        held.enrolled.remove(&row.id);
        held.waiting.remove(&row.id);
        masked.insert(row.id);
    }
    Ok(Programme {
        rows,
        masked,
        access: access(
            &windows,
            context.now,
            &windows_holding_passes(context, event_id, &windows).await?,
        ),
        held,
        compact,
        locations: location_map(locations(event_id).await?),
        values: field_values(event_id, None).await?,
        seats: seats_by_session,
        flags: mask.flags,
        guilds: guild_marks(context.sphere.id, event_id).await?,
    })
}

/// Django's `max_participants`: the session's limit, cut to the share the event keeps open.
const fn effective_limit(row: &SessionRow) -> i64 {
    match (row.participants_limit, row.max_percentage) {
        (0, _) => 0,
        (limit, None) => limit,
        (limit, Some(percentage)) => limit.saturating_mul(percentage).saturating_add(99) / 100,
    }
}

/// The session's tracks, stored joined by the unit separator.
fn track_names(row: &SessionRow) -> Vec<String> {
    row.tracks
        .as_deref()
        .map_or_default(|tracks| tracks.split(UNIT).map(str::to_owned).collect())
}

/// The seats of a session and whether the viewer may take one now.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
struct Seating {
    takes_enrollment: bool,
    /// Django's `is_enrollment_available`: a window that can seat the session is open to the
    /// viewer now.
    enrollment_open: bool,
    enrolled: i64,
    waiting: i64,
    limit: i64,
    spots_left: i64,
    scarce: bool,
}

/// Where a session sits, as the card shows it and the rooms grid orders it.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
struct Place {
    room: String,
    path: String,
    crumbs: Vec<Crumb>,
    venue_id: i64,
    venue_name: String,
    room_order: (bool, i64, String),
}

fn place(location: Option<&Location>, space_id: i64) -> Place {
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
struct CardShaper<'a> {
    context: &'a Context,
    programme: &'a Programme,
    values_by_session: HashMap<i64, Vec<&'a FieldValueRow>>,
    placeholder_covers: bool,
}

impl<'a> CardShaper<'a> {
    fn new(context: &'a Context, programme: &'a Programme, placeholder_covers: bool) -> Self {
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
        self.programme.seats.get(&session_id).map_or_default(|seats| {
            let mut sorted: Vec<&SeatRow> = seats.iter().collect();
            sorted.sort_by(|left, right| left.status.cmp(&right.status));
            sorted
                .into_iter()
                .take(CARD_FACES)
                .filter(|seat| seat.status == "confirmed")
                .map(|seat| face(seat, self.programme.flags.contains_key(&seat.user_id)))
                .collect()
        })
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
        let status = if is_ongoing && !ended {
            "in-progress"
        } else {
            availability
        };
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
            host_avatar: (!row.host_email.is_empty())
                .then(|| gravatar(&row.host_email))
                .flatten(),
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
            status,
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

/// The programme days the cards touch, each card's tiles placed on them; past days folded.
fn lay_out_days(
    context: &Context,
    cards: &mut [Card],
    pieces_by_card: Vec<Vec<(Date, Timestamp, Timestamp)>>,
) -> Vec<Day> {
    let locale = context.locale;
    let mut day_starts: BTreeMap<Date, ZonedDateTime> = BTreeMap::new();
    for (day, _, _) in pieces_by_card.iter().flatten() {
        day_starts.entry(*day).or_insert_with(|| day_opening(context, *day));
    }
    let day_index: HashMap<Date, usize> = day_starts
        .keys()
        .enumerate()
        .map(|(index, day)| (*day, index))
        .collect();
    for (card, pieces) in cards.iter_mut().zip(pieces_by_card) {
        card.tiles = pieces
            .into_iter()
            .map(|(day, piece_start, piece_end)| {
                let hour = floor_to_hour(context, piece_start);
                Tile {
                    day: day_index.get(&day).copied().unwrap_or(0),
                    start: piece_start.as_second(),
                    end: piece_end.as_second(),
                    start_label: dates::render(locale, &piece_start.to_zoned_datetime(context.zone.clone()), "H:i"),
                    end_label: dates::render(locale, &piece_end.to_zoned_datetime(context.zone.clone()), "H:i"),
                    hour: hour.timestamp().as_second(),
                    hour_label: dates::render(locale, &hour, "H:i"),
                    hour_date: dates::render(locale, &hour, "l, j F"),
                }
            })
            .collect();
    }
    // Django's schedule-fold.ts: days before the event's programme today arrive folded,
    // unless there is one day only or every day is over. Decided here, so the first
    // paint already has them folded.
    let today = turnover_date(context, context.now);
    let fold_past = day_starts.len() > 1 && day_starts.keys().any(|day| *day >= today);
    day_starts
        .iter()
        .map(|(day, opening)| Day {
            folded: fold_past && *day < today,
            key: day.to_string(),
            start: opening.timestamp().as_second(),
            name: dates::render(locale, opening, "l"),
            date: dates::render(locale, opening, "j F"),
            abbreviation: dates::render(locale, opening, "D"),
            label: dates::render(locale, opening, "l, j F"),
        })
        .collect()
}

/// The cards and the days they sit on.
fn cards_and_days(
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
) -> laravel::Result<Vec<Card>> {
    let placeholder_covers = db::query!("SELECT use_session_cover_placeholders FROM event WHERE id = {event_id}")
        .scalar::<bool>()
        .await?
        .unwrap_or(false);
    let mut programme = programme(context, event_id).await?;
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
async fn tag_fields(event_id: i64, cards: &[Card]) -> laravel::Result<Vec<TagField>> {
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

fn hero_when(locale: Locale, local_start: &ZonedDateTime, local_end: &ZonedDateTime) -> HeroWhen {
    HeroWhen {
        start_iso: iso(local_start),
        end_iso: iso(local_end),
        same_day: local_start.date() == local_end.date(),
        day_label: dates::render(locale, local_start, "l, j E"),
        start_short: short_date(locale, local_start),
        end_short: short_date(locale, local_end),
        start_time: format!("{}:{:02}", local_start.hour(), local_start.minute()),
        end_time: format!("{}:{:02}", local_end.hour(), local_end.minute()),
    }
}

fn hero_cover(event: &EventRow) -> HeroCover {
    HeroCover {
        url: event_cover_url(&event.cover_image, event.id),
        is_placeholder: event.cover_image.is_empty(),
        tools: if event.cover_buttons_at_bottom {
            CoverTools::Bottom
        } else {
            CoverTools::Top
        },
    }
}

fn hero(context: &Context, event: &EventRow, moment: &EventMoment, access: &Access, tickets: HeroTickets) -> Hero {
    let local_start = moment.start.to_zoned_datetime(context.zone.clone());
    let local_end = moment.end.to_zoned_datetime(context.zone.clone());
    let address_lines: Vec<String> = event.address.lines().map(str::to_owned).collect();
    Hero {
        description_html: if event.description.is_empty() {
            String::new()
        } else {
            markdown::to_html(&event.description)
        },
        cover: hero_cover(event),
        when: hero_when(context.locale, &local_start, &local_end),
        address_query: path_encode(&address_lines.join(", ")),
        address_lines,
        google_calendar_url: google_calendar_url(context, event, moment.start, moment.end),
        maps_url: event.has_maps.then(|| format!("/event/{}/maps/", event.slug)),
        print_url: format!("/event/{}/print/", event.slug),
        is_ended: moment.is_ended,
        is_proposal_active: moment.is_proposal_active,
        is_unlisted: event.visibility == "unlisted",
        pills: status_pills(
            context,
            moment.is_live,
            moment.is_ended,
            moment.is_proposal_active,
            access,
        ),
        name: event.name.clone(),
        slug: event.slug.clone(),
        tickets,
    }
}

/// The link preview: the shared session's when one is named, else the event's.
fn preview_page(context: &Context, event: &EventRow, title: &str, shared: Option<&Card>, hero: &Hero) {
    let locale = context.locale;
    if event.visibility == "unlisted" {
        // Django's `event.html`: a link-only event stays out of search results.
        head::merge(Head::new().meta("robots", "noindex"));
    }
    if let Some(card) = shared {
        let description = session_preview(locale, &context.zone, card);
        set_preview(
            context,
            &Preview {
                title: &format!("{} • {}", card.title, event.name),
                description: &description,
                image: card.cover_url.as_deref(),
            },
        );
        return;
    }
    let description = if event.description.is_empty() {
        let local_start = timestamp(&event.start_time).to_zoned_datetime(context.zone.clone());
        let local_end = timestamp(&event.end_time).to_zoned_datetime(context.zone.clone());
        event_when_and_where(
            locale,
            &local_start,
            &local_end,
            &event.address.lines().collect::<Vec<_>>().join(", "),
        )
    } else {
        summary(&markdown::to_plain_text(&event.description))
    };
    set_preview(
        context,
        &Preview {
            title,
            description: &description,
            image: (!hero.cover.is_placeholder).then_some(hero.cover.url.as_str()),
        },
    );
}

pub(crate) async fn show(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let Some(event) = open_event(&context, &slug).await? else {
        laravel::inertia::flash("info", context.locale.t("That event isn't available."))?;
        return Ok(Redirect::to("/".to_owned()).into_response());
    };
    let wants_roster_only = request.header("x-inertia-partial-data") == Some("roster");
    let anonymous_code = crate::http::handlers::anonymous::code(&context, &request).await?;
    let roster = roster(&context, &event, anonymous_code.as_deref()).await?;
    if wants_roster_only {
        return Ok(laravel::inertia::render("Event", props! { roster }).into_response());
    }

    let moment = event_moment(&context, &event);
    let mut programme = programme(&context, event.id).await?;
    let rows = std::mem::take(&mut programme.rows);
    let (cards, days) = cards_and_days(&context, rows, &programme, event.use_session_cover_placeholders);
    let compact = programme.compact;
    let tag_fields = tag_fields(event.id, &cards).await?;
    let viewer_id = context.viewer.as_ref().map(|viewer| viewer.id);
    let shop = crate::tickets::shop(event.id, context.sphere.id, &event.end_time, context.now, viewer_id).await?;
    let tickets = HeroTickets {
        on_sale: shop.on_sale(),
        has_tickets: shop.has_tickets(),
        viewer_tickets: shop.viewer_tickets,
    };
    let hero = hero(&context, &event, &moment, &programme.access, tickets);
    let title = page_title(&context, &event.name, true);
    show_title(title.clone());
    let shared = roster
        .as_ref()
        .and_then(|roster| cards.iter().find(|card| card.id == roster.session_id));
    preview_page(&context, &event, &title, shared, &hero);
    let shell = shell(&context).await?;
    let has_enrollable_sessions = cards.iter().any(|card| card.seating.takes_enrollment);
    let signed_in = context.viewer.is_some();
    let notices = programme.access.banners;
    let queue_event = QueueEvent {
        id: event.id,
        slug: &event.slug,
        placeholder_covers: event.use_session_cover_placeholders,
    };
    // NOTE: as Django's `_get_pending_sessions_context`, an organizer sees the review queue
    // only while the call for proposals runs, and never their own section.
    let (review_queue, own_proposals) = if context.has_panel_access() {
        let queue = if proposal_window_open(&context, &event) {
            review_queue(&context, &queue_event).await?
        } else {
            None
        };
        (queue, None)
    } else {
        (None, own_proposals(&context, &queue_event).await?)
    };

    Ok(laravel::inertia::render(
        "Event",
        props! {
            shell,
            hero,
            notices,
            days,
            compact,
            tagFields => tag_fields,
            hasEnrollableSessions => has_enrollable_sessions,
            signedIn => signed_in,
            anonymousCode => anonymous_code,
            sessions => cards,
            reviewQueue => review_queue,
            ownProposals => own_proposals,
            roster,
            // Django's `{% block parley_room %}`: the chat opens on the page's own room.
            parleyRoom => format!("event:{}:{}", context.sphere.id, event.id),
        },
    )
    .into_response())
}

/// The dialog's roster and rendered description for `?session=<id>`, scoped to this event's
/// listed sessions so a foreign or unlisted id reads as nothing.
/// Django's `map_pk_for_space`: the plan the room is attached to, else the plan of the nearest
/// space above it that has one; the oldest plan when several show the same space.
async fn map_for_space(event_id: i64, space_id: i64) -> laravel::Result<Option<i64>> {
    db::query!(
        "WITH RECURSIVE up(id, parent_id, depth) AS (
           SELECT id, parent_id, 0 FROM space WHERE id = {space_id} AND event_id = {event_id}
           UNION ALL
           SELECT p.id, p.parent_id, up.depth + 1
             FROM up JOIN space p ON p.id = up.parent_id
            WHERE up.depth < 32
         )
         SELECT ms.eventmap_id
           FROM up
           JOIN event_map_spaces ms ON ms.space_id = up.id
           JOIN event_map m ON m.id = ms.eventmap_id AND m.event_id = {event_id}
          ORDER BY up.depth, ms.eventmap_id
          LIMIT 1"
    )
    .scalar::<i64>()
    .await
}

async fn host_discord(presenter_id: Option<i64>) -> laravel::Result<Option<String>> {
    let Some(presenter_id) = presenter_id else {
        return Ok(None);
    };
    let handle = db::query!("SELECT discord_username FROM \"user\" WHERE id = {presenter_id}")
        .scalar::<String>()
        .await?;
    Ok(handle.filter(|handle| !handle.is_empty()))
}

/// Django's `build_enroll_footer`: when the viewer's next window opens, for a session that
/// takes enrollment, has not ended, and whose footer has nothing else to offer.
async fn opening(
    context: &Context,
    event_id: i64,
    row: &SessionRow,
    footer: Option<&crate::http::handlers::enroll::Footer>,
) -> laravel::Result<Option<String>> {
    let ended = timestamp(&row.end_time) <= context.now;
    if row.participants_limit <= 0 || ended {
        return Ok(None);
    }
    let windows = windows(event_id).await?;
    let access = access(
        &windows,
        context.now,
        &windows_holding_passes(context, event_id, &windows).await?,
    );
    let open = row
        .eligible_windows
        .split(',')
        .filter_map(|id| id.parse::<i64>().ok())
        .any(|id| access.open_window_ids.contains(&id));
    let idle = footer.map_or(!open, crate::http::handlers::enroll::Footer::offers_nothing);
    Ok(access.opens_at.filter(|_| idle).map(|at| opens_label(context, at)))
}

async fn roster(context: &Context, event: &EventRow, code: Option<&str>) -> laravel::Result<Option<Roster>> {
    let Some(session_id) = query_param(context, "session").and_then(|raw| raw.parse::<i64>().ok()) else {
        return Ok(None);
    };
    let listed = session_rows(event.id, &context.now_stored(), Some(session_id)).await?;
    let Some(mut row) = listed.into_iter().next() else {
        return Ok(None);
    };
    let mask = Mask::for_viewer(context, event.id).await?;
    let masked = mask.hides(row.presenter_id);
    let seats = if masked {
        Mask::fill(&mut row)
    } else {
        seats(event.id, Some(session_id)).await?
    };
    let session_url = format!("{}/event/{}/?session={session_id}", context.sphere_origin(), event.slug);
    let anonymous_seat = match code {
        Some(code) => {
            let user_slug = format!("code_{code}");
            db::query!(
                "SELECT COUNT(*) FROM session_participant p JOIN \"user\" u ON u.id = p.user_id
                  WHERE p.session_id = {session_id} AND u.slug = {user_slug} AND u.user_type = 'anonymous'"
            )
            .scalar::<i64>()
            .await?
            .unwrap_or(0)
                > 0
        }
        None => false,
    };
    // Django's modal: a viewer banned from the event gets no action at all.
    let footer = if mask.event_banned {
        None
    } else {
        crate::http::handlers::enroll::footer(context, &event.slug, session_id)
            .await?
            .map(|footer| if masked { footer.pretending_full() } else { footer })
    };
    let opens_label = if mask.event_banned || masked {
        None
    } else {
        opening(context, event.id, &row, footer.as_ref()).await?
    };
    Ok(Some(Roster {
        session_id,
        description_html: markdown::to_html(&row.description),
        fields: crate::http::handlers::field_answers::read(context.locale, session_id, true).await?,
        confirmed: seats
            .iter()
            .filter(|seat| seat.status == "confirmed" || seat.status == "offered")
            .map(|seat| roster_seat(context, seat, &mask.flags))
            .collect(),
        waiting: seats
            .iter()
            .filter(|seat| seat.status == "waiting")
            .map(|seat| roster_seat(context, seat, &mask.flags))
            .collect(),
        host_discord: host_discord(row.presenter_id).await?,
        seats: RosterSeats {
            enrolled: row.enrolled,
            waiting: row.waiting,
            limit: effective_limit(&row),
        },
        report_url: format!("/report/?url={}", form_encode(&session_url)),
        login_url: format!(
            "/crowd/auth0/do/login?next=/event/{}/%3Fsession%3D{session_id}",
            event.slug
        ),
        footer,
        anonymous_seat,
        opens_label,
        map_id: match row.space_id {
            Some(space_id) => map_for_space(event.id, space_id).await?,
            None => None,
        },
        edit_url: crate::http::handlers::session_edit::edit_url(context, &event.slug, session_id).await?,
    }))
}
