//! Django's confirmations tab (`ConfirmationsPageView`, `ConfirmationsConfirmActionView`,
//! `EventConfirmationsService`): with no track chosen, the event's progress by organizer and
//! by track; with one chosen, that block's facilitators with their program to confirm. Also
//! the claim and step-down of a facilitator (`FacilitatorAssignOrganizerActionView`,
//! `FacilitatorUnassignOrganizerActionView`), which the cards offer.

use std::collections::{BTreeMap, HashMap};

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::dates;
use crate::http::forms::positive_id;
use crate::http::handlers::panel_proposals::{TrackOption, selected_track, track_options};
use crate::http::handlers::panel_timetable_writes::unprocessable;
use crate::http::panel::{Panel, panel, query_pairs, safe_next};
use crate::stamp::Stamp;
use crate::write;

/// Django's `SessionStatus`.
#[derive(Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, rename = "ConfirmationStatus")]
enum Status {
    Pending,
    Accepted,
    OnHold,
    Rejected,
}

impl Status {
    fn parse(raw: &str) -> Self {
        match raw {
            "accepted" => Self::Accepted,
            "on_hold" => Self::OnHold,
            "rejected" => Self::Rejected,
            _ => Self::Pending,
        }
    }
}

/// Django's `STATUS_ORDER`: what can be confirmed first, then what is settled.
const STATUS_ORDER: [(Status, bool); 3] = [
    (Status::Accepted, true),
    (Status::OnHold, false),
    (Status::Rejected, false),
];

/// Django's `_progress_pct`: Python's `round`, halves to even.
fn progress_pct(confirmed: i64, scheduled: i64) -> i64 {
    if scheduled <= 0 {
        return 0;
    }
    let scaled = confirmed.saturating_mul(100);
    let quotient = scaled.checked_div(scheduled).unwrap_or_default();
    let twice_rest = scaled.checked_rem(scheduled).unwrap_or_default().saturating_mul(2);
    let rounds_up = twice_rest > scheduled || (twice_rest == scheduled && quotient % 2 == 1);
    quotient.saturating_add(i64::from(rounds_up))
}

#[derive(db::FromRow)]
struct CountsRow {
    key: Option<i64>,
    name: String,
    facilitator_count: i64,
    scheduled_count: i64,
    confirmed_count: i64,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ConfirmationOrganizerRow")]
struct OrganizerRow {
    organizer_id: Option<i64>,
    organizer_name: String,
    facilitator_count: i64,
    scheduled_count: i64,
    confirmed_count: i64,
    progress_pct: i64,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ConfirmationTrackRow")]
struct TrackRow {
    track_id: i64,
    track_name: String,
    manager_names: Vec<String>,
    facilitator_count: i64,
    scheduled_count: i64,
    confirmed_count: i64,
    progress_pct: i64,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ConfirmationDashboard")]
struct Dashboard {
    organizers: Vec<OrganizerRow>,
    tracks: Vec<TrackRow>,
    scheduled_count: i64,
    confirmed_count: i64,
    progress_pct: i64,
    claimed_facilitator_count: i64,
    unclaimed_facilitator_count: i64,
    // Scheduled sessions nobody facilitates, which no facilitator-keyed list can show.
    without_facilitator_count: i64,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ConfirmationSession")]
struct SessionLine {
    id: i64,
    title: String,
    category_name: String,
    room_name: String,
    // Django's `D H:i–H:i` in the event's zone; empty for an unplaced session.
    when: String,
    is_scheduled: bool,
    is_confirmed: bool,
    co_facilitator_names: Vec<String>,
    other_track_names: Vec<String>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ConfirmationStatusGroup")]
struct StatusGroup {
    status: Status,
    is_scheduled: bool,
    sessions: Vec<SessionLine>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ConfirmationEmailGroup")]
struct EmailGroup {
    contact_email: String,
    status_groups: Vec<StatusGroup>,
    confirmable_count: usize,
    // Django's `confirmation_copy_text`: the address, then one line per placed session.
    copy_text: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ConfirmationFacilitator")]
struct Card {
    id: i64,
    display_name: String,
    slug: String,
    organizer_id: Option<i64>,
    organizer_name: String,
    email_groups: Vec<EmailGroup>,
    scheduled_count: usize,
    confirmed_count: usize,
    unplaced_count: usize,
    pending_count: usize,
    is_fully_confirmed: bool,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ConfirmationTrackView")]
struct TrackView {
    facilitators: Vec<Card>,
    facilitator_count: usize,
    unclaimed_facilitator_count: usize,
    // Counted over this track only; a card's own counter spans the whole event.
    scheduled_count: i64,
    confirmed_count: i64,
    progress_pct: i64,
    without_facilitator_count: i64,
}

#[derive(db::FromRow)]
struct FacilitatorRow {
    id: i64,
    display_name: String,
    slug: String,
    organizer_id: Option<i64>,
    organizer_name: String,
}

#[derive(db::FromRow)]
struct SessionRow {
    facilitator_id: i64,
    session_id: i64,
    title: String,
    status: String,
    contact_email: String,
    category_name: String,
    schedule_confirmed: bool,
    agenda_id: Option<i64>,
    start_time: Option<Stamp>,
    end_time: Option<Stamp>,
    room_name: String,
}

impl SessionRow {
    const fn is_scheduled(&self) -> bool {
        self.agenda_id.is_some()
    }

    // An unplaced session's stale flag would disagree with the totals, counted over items.
    const fn is_confirmed(&self) -> bool {
        self.is_scheduled() && self.schedule_confirmed
    }
}

#[derive(db::FromRow)]
struct NameRow {
    session_id: i64,
    id: i64,
    name: String,
}

#[derive(db::FromRow)]
struct Count {
    count: i64,
}

#[derive(db::FromRow)]
struct Totals {
    scheduled: i64,
    confirmed: i64,
}

#[derive(db::FromRow)]
struct ManagerRow {
    track_id: i64,
    name: String,
}

async fn without_facilitator(event_id: i64, track: Option<i64>) -> laravel::Result<i64> {
    let any_track = track.is_none();
    let track = track.unwrap_or_default();
    let row: Count = db::query!(
        "SELECT COUNT(*) AS count FROM agenda_item a JOIN session s ON s.id = a.session_id
         WHERE s.event_id = {event_id}
           AND NOT EXISTS (SELECT 1 FROM session_facilitators sf WHERE sf.session_id = s.id)
           AND ({any_track} OR EXISTS (
             SELECT 1 FROM session_tracks st WHERE st.session_id = s.id AND st.track_id = {track}))"
    )
    .select_one_as()
    .await?
    .unwrap_or(Count { count: 0 });
    Ok(row.count)
}

fn organizer_row(row: CountsRow) -> OrganizerRow {
    OrganizerRow {
        organizer_id: row.key,
        organizer_name: row.name,
        facilitator_count: row.facilitator_count,
        scheduled_count: row.scheduled_count,
        confirmed_count: row.confirmed_count,
        progress_pct: progress_pct(row.confirmed_count, row.scheduled_count),
    }
}

async fn track_rows(event_id: i64) -> laravel::Result<Vec<TrackRow>> {
    let tracks: Vec<CountsRow> = db::query!(
        "SELECT t.id AS key, t.name AS name,
                COUNT(DISTINCT CASE WHEN a.id IS NOT NULL THEN sf.facilitator_id END) AS facilitator_count,
                COUNT(DISTINCT a.id) AS scheduled_count,
                COUNT(DISTINCT CASE WHEN s.schedule_confirmed THEN a.id END) AS confirmed_count
           FROM track t
           LEFT JOIN session_tracks st ON st.track_id = t.id
           LEFT JOIN session s ON s.id = st.session_id
           LEFT JOIN agenda_item a ON a.session_id = s.id
           LEFT JOIN session_facilitators sf ON sf.session_id = s.id
          WHERE t.event_id = {event_id}
          GROUP BY t.id, t.name
          ORDER BY t.name"
    )
    .select_as()
    .await?;
    let managers: Vec<ManagerRow> = db::query!(
        "SELECT tm.track_id AS track_id, u.name AS name
           FROM track_managers tm JOIN track t ON t.id = tm.track_id JOIN \"user\" u ON u.id = tm.user_id
          WHERE t.event_id = {event_id}
          ORDER BY u.name"
    )
    .select_as()
    .await?;
    Ok(tracks
        .into_iter()
        .map(|row| {
            let track_id = row.key.unwrap_or_default();
            TrackRow {
                track_id,
                manager_names: managers
                    .iter()
                    .filter(|manager| manager.track_id == track_id)
                    .map(|manager| manager.name.clone())
                    .collect(),
                track_name: row.name,
                facilitator_count: row.facilitator_count,
                scheduled_count: row.scheduled_count,
                confirmed_count: row.confirmed_count,
                progress_pct: progress_pct(row.confirmed_count, row.scheduled_count),
            }
        })
        .collect())
}

async fn dashboard(event_id: i64) -> laravel::Result<Dashboard> {
    // Grouping by organizer folds every unclaimed facilitator into one row.
    let organizers: Vec<CountsRow> = db::query!(
        "SELECT f.organizer_id AS key, COALESCE(u.name, '') AS name,
                COUNT(DISTINCT f.id) AS facilitator_count,
                COUNT(DISTINCT a.id) AS scheduled_count,
                COUNT(DISTINCT CASE WHEN s.schedule_confirmed THEN a.id END) AS confirmed_count
           FROM facilitator f
           LEFT JOIN \"user\" u ON u.id = f.organizer_id
           LEFT JOIN session_facilitators sf ON sf.facilitator_id = f.id
           LEFT JOIN session s ON s.id = sf.session_id
           LEFT JOIN agenda_item a ON a.session_id = s.id
          WHERE f.event_id = {event_id} AND f.deleted_at IS NULL
          GROUP BY f.organizer_id, u.name
          ORDER BY u.name"
    )
    .select_as()
    .await?;
    // Straight off the items: a session run by two facilitators is in two organizer rows.
    let totals: Totals = db::query!(
        "SELECT COUNT(a.id) AS scheduled, COUNT(CASE WHEN s.schedule_confirmed THEN 1 END) AS confirmed
           FROM agenda_item a JOIN session s ON s.id = a.session_id
          WHERE s.event_id = {event_id}"
    )
    .select_one_as()
    .await?
    .unwrap_or(Totals {
        scheduled: 0,
        confirmed: 0,
    });
    let claimed = organizers
        .iter()
        .filter(|row| row.key.is_some())
        .map(|row| row.facilitator_count)
        .sum();
    let unclaimed = organizers
        .iter()
        .filter(|row| row.key.is_none())
        .map(|row| row.facilitator_count)
        .sum();
    Ok(Dashboard {
        organizers: organizers.into_iter().map(organizer_row).collect(),
        tracks: track_rows(event_id).await?,
        scheduled_count: totals.scheduled,
        confirmed_count: totals.confirmed,
        progress_pct: progress_pct(totals.confirmed, totals.scheduled),
        claimed_facilitator_count: claimed,
        unclaimed_facilitator_count: unclaimed,
        without_facilitator_count: without_facilitator(event_id, None).await?,
    })
}

/// One facilitator's sessions in the event, one row per (facilitator, session); placed ones
/// first, by time, the rest by title.
async fn session_rows(event_id: i64, facilitator_ids: &[i64]) -> laravel::Result<Vec<SessionRow>> {
    let ids = crate::dialect::id_list(facilitator_ids);
    // NOTE: DISTINCT keeps SQLite from flattening the join and probing the composite
    // session_facilitators index for every session and selected facilitator pair.
    db::query!(
        "SELECT sf.facilitator_id AS facilitator_id, s.id AS session_id, s.title AS title,
                s.status AS status, s.contact_email AS contact_email,
                COALESCE(c.name, '') AS category_name, s.schedule_confirmed AS schedule_confirmed,
                a.id AS agenda_id, a.start_time AS start_time, a.end_time AS end_time,
                COALESCE(sp.name, '') AS room_name
           FROM session s
           JOIN (SELECT DISTINCT session_id, facilitator_id FROM session_facilitators
                  WHERE facilitator_id IN ({...ids})) sf ON sf.session_id = s.id
           LEFT JOIN proposal_category c ON c.id = s.category_id
           LEFT JOIN agenda_item a ON a.session_id = s.id
           LEFT JOIN space sp ON sp.id = a.space_id
          WHERE s.event_id = {event_id} AND s.deleted_at IS NULL
          ORDER BY a.start_time IS NULL, a.start_time, s.title, s.id"
    )
    .select_as()
    .await
}

/// Each session's tracks and facilitators, for the "other block" chips and "with …".
struct Names {
    tracks: HashMap<i64, BTreeMap<i64, String>>,
    facilitators: HashMap<i64, Vec<(i64, String)>>,
    track: i64,
}

impl Names {
    async fn load(rows: &[SessionRow], track: i64) -> laravel::Result<Self> {
        let ids = crate::dialect::id_list(rows.iter().map(|row| &row.session_id));
        let track_rows: Vec<NameRow> = db::query!(
            "SELECT st.session_id AS session_id, t.id AS id, t.name AS name
               FROM session_tracks st JOIN track t ON t.id = st.track_id
              WHERE st.session_id IN ({...ids})"
        )
        .select_as()
        .await?;
        let facilitator_rows: Vec<NameRow> = db::query!(
            "SELECT sf.session_id AS session_id, f.id AS id, f.display_name AS name
               FROM (SELECT DISTINCT session_id, facilitator_id FROM session_facilitators
                      WHERE session_id IN ({...ids})) sf
               JOIN facilitator f ON f.id = sf.facilitator_id
              WHERE f.deleted_at IS NULL
              ORDER BY f.display_name"
        )
        .select_as()
        .await?;
        let mut tracks: HashMap<i64, BTreeMap<i64, String>> = HashMap::new();
        for row in track_rows {
            tracks.entry(row.session_id).or_default().insert(row.id, row.name);
        }
        let mut facilitators: HashMap<i64, Vec<(i64, String)>> = HashMap::new();
        for row in facilitator_rows {
            facilitators.entry(row.session_id).or_default().push((row.id, row.name));
        }
        Ok(Self {
            tracks,
            facilitators,
            track,
        })
    }

    fn in_track(&self, session_id: i64) -> bool {
        self.tracks
            .get(&session_id)
            .is_some_and(|tracks| tracks.contains_key(&self.track))
    }

    fn other_tracks(&self, session_id: i64) -> Vec<String> {
        self.tracks.get(&session_id).map_or_default(|tracks| {
            tracks
                .iter()
                .filter(|(id, _)| **id != self.track)
                .map(|(_, name)| name.clone())
                .collect()
        })
    }

    fn co_facilitators(&self, row: &SessionRow) -> Vec<String> {
        self.facilitators.get(&row.session_id).map_or_default(|names| {
            names
                .iter()
                .filter(|(id, _)| *id != row.facilitator_id)
                .map(|(_, name)| name.clone())
                .collect()
        })
    }
}

fn when(panel: &Panel, row: &SessionRow) -> String {
    let locale = panel.context.locale;
    let local = |stored: Option<&Stamp>| stored.and_then(|stored| panel.context.local(stored));
    match (local(row.start_time.as_ref()), local(row.end_time.as_ref())) {
        (Some(start), Some(end)) => format!(
            "{}–{}",
            dates::render(locale, &start, "D H:i"),
            dates::render(locale, &end, "H:i")
        ),
        _ => String::new(),
    }
}

fn line(panel: &Panel, row: &SessionRow, names: &Names) -> SessionLine {
    SessionLine {
        id: row.session_id,
        title: row.title.clone(),
        category_name: row.category_name.clone(),
        room_name: row.room_name.clone(),
        when: when(panel, row),
        is_scheduled: row.is_scheduled(),
        is_confirmed: row.is_confirmed(),
        co_facilitator_names: names.co_facilitators(row),
        other_track_names: names.other_tracks(row.session_id),
    }
}

/// Django's `_session_line`: title, category, room and time, then the other blocks.
fn copy_line(panel: &Panel, session: &SessionLine) -> String {
    let when = session.when.replace('–', "-");
    let text = [&session.title, &session.category_name, &session.room_name, &when]
        .into_iter()
        .filter(|part| !part.is_empty())
        .map(String::as_str)
        .collect::<Vec<_>>()
        .join(" — ");
    if session.other_track_names.is_empty() {
        return text;
    }
    format!(
        "{text} ({}: {})",
        panel.t("track"),
        session.other_track_names.join(", ")
    )
}

fn email_group(panel: &Panel, email: String, rows: &[&SessionRow], names: &Names) -> EmailGroup {
    // Grouped on status and placement alone: ticking a row never moves it.
    let status_groups: Vec<StatusGroup> = STATUS_ORDER
        .into_iter()
        .filter_map(|(status, is_scheduled)| {
            let sessions: Vec<SessionLine> = rows
                .iter()
                .filter(|row| Status::parse(&row.status) == status && row.is_scheduled() == is_scheduled)
                .map(|row| line(panel, row, names))
                .collect();
            (!sessions.is_empty()).then_some(StatusGroup {
                status,
                is_scheduled,
                sessions,
            })
        })
        .collect();
    let lines: Vec<String> = status_groups
        .iter()
        .filter(|group| group.is_scheduled)
        .flat_map(|group| group.sessions.iter().map(|session| copy_line(panel, session)))
        .collect();
    let copy_text = if lines.is_empty() {
        email.clone()
    } else {
        format!("{email}\n\n{}", lines.join("\n"))
    };
    EmailGroup {
        confirmable_count: rows
            .iter()
            .filter(|row| row.is_scheduled() && Status::parse(&row.status) == Status::Accepted)
            .count(),
        contact_email: email,
        status_groups,
        copy_text,
    }
}

/// Django's `_facilitator`: placed sessions are rows to tick; unplaced accepted and pending
/// ones are only counted.
fn card(panel: &Panel, facilitator: FacilitatorRow, rows: &[&SessionRow], names: &Names) -> Card {
    let counted = |row: &&&SessionRow| {
        !row.is_scheduled() && matches!(Status::parse(&row.status), Status::Pending | Status::Accepted)
    };
    let mut listed: BTreeMap<(bool, String), Vec<&SessionRow>> = BTreeMap::new();
    for row in rows.iter().filter(|row| !counted(row)) {
        // An address-less group sorts last: it is the one needing a fix.
        listed
            .entry((row.contact_email.is_empty(), row.contact_email.clone()))
            .or_default()
            .push(*row);
    }
    let unplaced = |status: Status| {
        rows.iter()
            .filter(counted)
            .filter(|row| Status::parse(&row.status) == status)
            .count()
    };
    let scheduled_count = rows.iter().filter(|row| row.is_scheduled()).count();
    let confirmed_count = rows.iter().filter(|row| row.is_confirmed()).count();
    Card {
        id: facilitator.id,
        display_name: facilitator.display_name,
        slug: facilitator.slug,
        organizer_id: facilitator.organizer_id,
        organizer_name: facilitator.organizer_name,
        email_groups: listed
            .into_iter()
            .map(|((_, email), group)| email_group(panel, email, &group, names))
            .collect(),
        scheduled_count,
        confirmed_count,
        unplaced_count: unplaced(Status::Accepted),
        pending_count: unplaced(Status::Pending),
        is_fully_confirmed: scheduled_count > 0 && confirmed_count == scheduled_count,
    }
}

async fn track_view(panel: &Panel, track: i64) -> laravel::Result<TrackView> {
    let event_id = panel.event.id;
    // Who the block makes this organizer responsible for: a session in it, placed.
    let facilitators: Vec<FacilitatorRow> = db::query!(
        "SELECT DISTINCT f.id AS id, f.display_name AS display_name, f.slug AS slug,
                f.organizer_id AS organizer_id, COALESCE(u.name, '') AS organizer_name
           FROM facilitator f
           JOIN session_facilitators sf ON sf.facilitator_id = f.id
           JOIN session_tracks st ON st.session_id = sf.session_id
           JOIN agenda_item a ON a.session_id = sf.session_id
           LEFT JOIN \"user\" u ON u.id = f.organizer_id
          WHERE f.event_id = {event_id} AND f.deleted_at IS NULL AND st.track_id = {track}
          ORDER BY f.display_name, f.id"
    )
    .select_as()
    .await?;
    let ids: Vec<i64> = facilitators.iter().map(|row| row.id).collect();
    let rows = session_rows(event_id, &ids).await?;
    let names = Names::load(&rows, track).await?;
    let in_track: Vec<&SessionRow> = rows
        .iter()
        .filter(|row| row.is_scheduled() && names.in_track(row.session_id))
        .collect();
    let mut scheduled: Vec<i64> = in_track.iter().map(|row| row.session_id).collect();
    scheduled.sort_unstable();
    scheduled.dedup();
    let mut confirmed: Vec<i64> = in_track
        .iter()
        .filter(|row| row.is_confirmed())
        .map(|row| row.session_id)
        .collect();
    confirmed.sort_unstable();
    confirmed.dedup();
    let mut by_facilitator: HashMap<i64, Vec<&SessionRow>> = HashMap::new();
    for row in &rows {
        by_facilitator.entry(row.facilitator_id).or_default().push(row);
    }
    let mut cards: Vec<Card> = facilitators
        .into_iter()
        .map(|facilitator| {
            let own = by_facilitator.remove(&facilitator.id).unwrap_or_default();
            card(panel, facilitator, &own, &names)
        })
        .collect();
    // What still needs a call goes on top; the rest keeps its name order.
    cards.sort_by(|a, b| {
        (a.is_fully_confirmed, &a.display_name, a.id).cmp(&(b.is_fully_confirmed, &b.display_name, b.id))
    });
    let scheduled_count = i64::try_from(scheduled.len()).unwrap_or_default();
    let confirmed_count = i64::try_from(confirmed.len()).unwrap_or_default();
    Ok(TrackView {
        facilitator_count: cards.len(),
        unclaimed_facilitator_count: cards.iter().filter(|card| card.organizer_id.is_none()).count(),
        facilitators: cards,
        scheduled_count,
        confirmed_count,
        progress_pct: progress_pct(confirmed_count, scheduled_count),
        without_facilitator_count: without_facilitator(event_id, Some(track)).await?,
    })
}

/// The tab: the event-wide dashboard, or one block's facilitators once a track is chosen.
pub(crate) async fn show(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let pairs = query_pairs(panel.context.query.as_deref());
    let requested = pairs
        .iter()
        .rev()
        .find(|(name, _)| name == "track")
        .map(|(_, value)| value.as_str());
    let tracks: Vec<TrackOption> = track_options(panel.event.id, panel.user_id).await?;
    let track = selected_track(requested, &tracks)?;
    let (dashboard, view) = match track {
        Some(track) => (None, Some(track_view(&panel, track).await?)),
        None => (Some(dashboard(panel.event.id).await?), None),
    };
    // Where the claim and step-down round trip comes back to.
    let next = request.uri().to_string();
    panel.set_title("Confirmations");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render(
        "Panel/TimetableConfirmations",
        props! { shell, chrome, tracks, track, dashboard, view, next },
    )
    .into_response())
}

#[laravel::input]
pub(crate) struct ConfirmInput {
    scope: Option<String>,
    facilitator_pk: Option<String>,
    track_pk: Option<String>,
    session_pk: Option<String>,
    contact_email: Option<String>,
    confirmed: Option<String>,
}

/// What one confirm request names, every id still to be scoped to the event.
struct Confirm {
    facilitator: i64,
    track: i64,
    session: Option<i64>,
    // The empty address is a real group, so "every address" is `None`, not "".
    email: Option<String>,
    confirmed: bool,
}

impl Confirm {
    fn read(input: ConfirmInput) -> Option<Self> {
        let scope = input.scope.unwrap_or_default();
        let session = positive_id(input.session_pk.as_deref()).filter(|_| scope == "session");
        if !matches!(scope.as_str(), "session" | "email" | "facilitator") || (scope == "session" && session.is_none()) {
            return None;
        }
        Some(Self {
            facilitator: positive_id(input.facilitator_pk.as_deref())?,
            track: positive_id(input.track_pk.as_deref())?,
            session,
            email: (scope == "email").then(|| input.contact_email.unwrap_or_default()),
            // An unchecked checkbox sends nothing: the "no longer confirmed" case.
            confirmed: input.confirmed.as_deref() == Some("true"),
        })
    }
}

/// Django's `set_confirmed`: one session, one contact address or all of a facilitator's
/// placed sessions. The facilitator and the track must be this event's.
pub(crate) async fn confirm(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let Some(confirm) = Confirm::read(request.parse()?) else {
        return Ok(unprocessable());
    };
    let event_id = panel.event.id;
    let (facilitator, track) = (confirm.facilitator, confirm.track);
    let owned: Option<Count> = db::query!(
        "SELECT 1 AS count FROM facilitator f, track t
          WHERE f.id = {facilitator} AND f.event_id = {event_id} AND f.deleted_at IS NULL
            AND t.id = {track} AND t.event_id = {event_id}"
    )
    .select_one_as()
    .await?;
    if owned.is_none() {
        return Ok(unprocessable());
    }
    let (confirmed, any_email, any_session) = (confirm.confirmed, confirm.email.is_none(), confirm.session.is_none());
    let email = confirm.email.unwrap_or_default();
    let session = confirm.session.unwrap_or_default();
    let matched = write::transaction(async |tx| {
        let named: Vec<(i64,)> = db::query!(
            tx,
            "SELECT session_id FROM session_facilitators WHERE facilitator_id = {facilitator}"
        )
        .select_as()
        .await?;
        let named: Vec<i64> = named.into_iter().map(|(id,)| id).collect();
        // SAFETY: without the locks the placement filter can miss a removal not yet committed.
        write::lock_rows("session", &named).await?;
        db::query!(
            tx,
            "UPDATE session SET schedule_confirmed = {confirmed}
              WHERE event_id = {event_id} AND deleted_at IS NULL
                AND id IN (SELECT session_id FROM session_facilitators WHERE facilitator_id = {facilitator})
                AND EXISTS (SELECT 1 FROM agenda_item a WHERE a.session_id = session.id)
                AND ({any_email} OR contact_email = {email})
                AND ({any_session} OR id = {session})"
        )
        .update()
        .await
    })
    .await?;
    // Naming one session and hitting nothing means it is not this facilitator's, or unplaced.
    if !any_session && matched == 0 {
        return Ok(unprocessable());
    }
    crate::note!(
        event_id,
        facilitator_id = facilitator,
        matched,
        confirmed,
        user_id = panel.user_id,
        "schedule confirmation set"
    );
    let back = safe_next(&request, panel.url(&format!("timetable/confirmations/?track={track}")));
    Ok(Redirect::to(back).into_response())
}

#[derive(db::FromRow)]
struct Holder {
    id: i64,
    organizer_id: Option<i64>,
}

async fn holder(panel: &Panel, facilitator_slug: &str) -> laravel::Result<Option<Holder>> {
    let event_id = panel.event.id;
    db::query!(
        "SELECT id, organizer_id FROM facilitator
          WHERE event_id = {event_id} AND slug = {facilitator_slug} AND deleted_at IS NULL"
    )
    .select_one_as()
    .await
}

fn finish(panel: &Panel, request: &Request, level: &str, message: &str) -> laravel::Result<Response> {
    inertia::flash(level, panel.t(message))?;
    Ok(Redirect::to(safe_next(request, panel.url("facilitators/"))).into_response())
}

fn missing(panel: &Panel) -> laravel::Result<Response> {
    inertia::flash("error", panel.t("Facilitator not found."))?;
    Ok(Redirect::to(panel.url("facilitators/")).into_response())
}

/// Django's `assign_organizer`: a conditional update, so of two organizers clicking at once
/// only one wins; the row read says why the other lost.
pub(crate) async fn claim(
    Params((slug, facilitator_slug)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let Some(row) = holder(&panel, &facilitator_slug).await? else {
        return missing(&panel);
    };
    let (id, user_id) = (row.id, panel.user_id);
    let won = db::query!("UPDATE facilitator SET organizer_id = {user_id} WHERE id = {id} AND organizer_id IS NULL")
        .update()
        .await?;
    if won == 0 {
        let message = if row.organizer_id == Some(user_id) {
            "You already handle this facilitator."
        } else {
            "Someone else already handles this facilitator."
        };
        return finish(&panel, &request, "error", message);
    }
    crate::note!(
        event_id = panel.event.id,
        facilitator_id = id,
        user_id,
        "facilitator claimed"
    );
    finish(&panel, &request, "success", "You now handle this facilitator.")
}

/// Django's `unassign_organizer`: only the holder lets go; a superuser may release anyone's.
pub(crate) async fn release(
    Params((slug, facilitator_slug)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let Some(row) = holder(&panel, &facilitator_slug).await? else {
        return missing(&panel);
    };
    if row.organizer_id.is_none() {
        return finish(&panel, &request, "error", "Nobody handles this facilitator.");
    }
    let id = row.id;
    let user_id = panel.user_id;
    let force = panel.context.viewer.as_ref().is_some_and(|viewer| viewer.is_superuser);
    let released = db::query!(
        "UPDATE facilitator SET organizer_id = NULL
          WHERE id = {id} AND organizer_id IS NOT NULL AND ({force} OR organizer_id = {user_id})"
    )
    .update()
    .await?;
    if released == 0 {
        return finish(
            &panel,
            &request,
            "error",
            "Only the person handling this facilitator can step down.",
        );
    }
    crate::note!(
        event_id = panel.event.id,
        facilitator_id = id,
        user_id,
        "facilitator released"
    );
    finish(&panel, &request, "success", "Stepped down.")
}
