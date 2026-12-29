//! The public event page, Django's `EventPageView`, for a reader who is not signed in: the hero,
//! every published session with what its card or ledger row prints, and the details dialog's
//! roster on demand. Signed in, the page renders as for a visitor; seats held, bookmarks and
//! enrollment actions are outside this slice.

mod cards;
mod days;
mod faces;
mod hero;
mod roster;
mod rows;

use std::collections::{HashMap, HashSet};

use laravel::head::{self, Head};
use laravel::inertia::props;
use laravel::prelude::*;
use laravel::time::tz::TimeZone;
use laravel::time::{Timestamp, ZonedDateTime};

use crate::http::context::{Context, Locale, parse_stored};
use crate::http::handlers::event::cards::{Location, cards_and_days, location_map, tag_fields};
use crate::http::handlers::event::hero::{Access, Hero, HeroTickets, access, hero};
use crate::http::handlers::event::roster::roster;
use crate::http::handlers::event::rows::{
    EventRow, FieldValueRow, Held, SessionRow, Which, Window, event_row, field_values, held, linked_session, locations,
    session_rows, windows,
};
use crate::http::handlers::review_queue::{QueueEvent, ReviewQueue, own_proposals, review_queue};
use crate::http::shell::{Preview, page_title, set_preview, shell, show_title, summary};
use crate::{dates, markdown};

pub(crate) use cards::{Card, Pill, card_pills, closed_cards, duration_label};
pub(crate) use faces::{
    Face, Flags, Mask, RosterSeat, SIMULACRA_FILL, SeatRow, card_faces, flags, roster_seat, seats, shadowban_warnings,
    viewer_seat,
};
pub(crate) use rows::{CardGuild, guild_marks};

/// Django's `COMPACT_SCHEDULE_MIN_SESSIONS`: from this many sessions the schedule is a ledger.
const COMPACT_MIN_SESSIONS: usize = 20;

fn timestamp(stored: &str) -> Timestamp {
    parse_stored(stored).unwrap_or(Timestamp::UNIX_EPOCH)
}

fn iso(at: &ZonedDateTime) -> String {
    at.strftime("%Y-%m-%dT%H:%M:%S%:z").to_string()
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
    Ok(context
        .may_open(event.publication_time.as_deref(), &event.visibility)
        .then_some(event))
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

/// The programme's sessions, with the hidden one the visitor's link opens, if any, at the end.
async fn programme(context: &Context, event_id: i64, hidden: Option<SessionRow>) -> laravel::Result<Programme> {
    let windows = windows(event_id).await?;
    let mut rows = session_rows(event_id, &context.now_stored(), Which::Listed).await?;
    let compact = rows.len() >= COMPACT_MIN_SESSIONS;
    rows.extend(hidden);
    let passes = windows_holding_passes(context, event_id, &windows);
    if rows.is_empty() {
        let mask = Mask::for_viewer(context, event_id).await?;
        return Ok(Programme {
            rows,
            masked: HashSet::new(),
            access: access(&windows, context.now, &passes.await?),
            held: Held::default(),
            compact: false,
            locations: HashMap::new(),
            values: Vec::new(),
            seats: HashMap::new(),
            flags: mask.flags,
            guilds: HashMap::new(),
        });
    }
    let mut held = match &context.viewer {
        Some(viewer) => held(event_id, viewer.id).await?,
        None => Held::default(),
    };
    let mask = Mask::for_viewer(context, event_id).await?;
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
        access: access(&windows, context.now, &passes.await?),
        held,
        compact,
        locations: location_map(locations(event_id).await?),
        values: field_values(event_id, None).await?,
        seats: seats_by_session,
        flags: mask.flags,
        guilds: guild_marks(context.sphere.id, event_id).await?,
    })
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

/// The review queue and the visitor's own proposals. As in Django's
/// `_get_pending_sessions_context`, an organizer sees the review queue only while the call for
/// proposals runs, and never their own section.
async fn queues(context: &Context, event: &EventRow) -> laravel::Result<(Option<ReviewQueue>, Option<ReviewQueue>)> {
    let queue_event = QueueEvent {
        id: event.id,
        slug: &event.slug,
        placeholder_covers: event.use_session_cover_placeholders,
    };
    if !context.has_panel_access() {
        return Ok((None, own_proposals(context, &queue_event).await?));
    }
    if !proposal_window_open(context, event) {
        return Ok((None, None));
    }
    Ok((review_queue(context, &queue_event).await?, None))
}

pub(crate) async fn show(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let Some(event) = open_event(&context, &slug).await? else {
        laravel::inertia::flash("info", context.locale.t("That event isn't available."))?;
        return Ok(Redirect::to("/".to_owned()).into_response());
    };
    let wants_roster_only = request.header("x-inertia-partial-data") == Some("roster");
    let anonymous_code = crate::http::handlers::anonymous::code(&context, &request).await?;
    let linked = linked_session(&context, event.id, anonymous_code.as_deref()).await?;
    let hidden = linked.clone().filter(|row| !row.listed);
    let roster = match linked {
        Some(row) => Some(roster(&context, &event, row, anonymous_code.as_deref()).await?),
        None => None,
    };
    if wants_roster_only {
        return Ok(laravel::inertia::render("Event", props! { roster }).into_response());
    }

    let moment = event_moment(&context, &event);
    let mut programme = programme(&context, event.id, hidden).await?;
    let mut rows = std::mem::take(&mut programme.rows);
    let hidden_session = rows.pop_if(|row| !row.listed).and_then(|row| {
        cards_and_days(&context, vec![row], &programme, event.use_session_cover_placeholders)
            .0
            .pop()
    });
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
    let (review_queue, own_proposals) = queues(&context, &event).await?;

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
            hiddenSession => hidden_session,
            reviewQueue => review_queue,
            ownProposals => own_proposals,
            roster,
            // Django's `{% block parley_room %}`: the chat opens on the page's own room.
            parleyRoom => format!("event:{}:{}", context.sphere.id, event.id),
        },
    )
    .into_response())
}
