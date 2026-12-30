//! A sphere's front page: its events and encounters, upcoming then past, as Django's `index` view lists them.

use laravel::db;
use laravel::inertia::{Page, props};
use laravel::time::ZonedDateTime;
use serde::Serialize;
use ts_rs::TS;

use crate::dates::{self, DateLeaf};
use crate::http::context::Context;
use crate::http::shell::{Preview, default_description, page_title, set_preview, shell, show_title};
use crate::markdown;
use crate::stamp::Stamp;

const PAST_LIMIT: usize = 24;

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
    session_count: i64,
}

#[derive(db::FromRow)]
pub(crate) struct EncounterRow {
    id: i64,
    title: String,
    game: String,
    place: String,
    start_time: Stamp,
    end_time: Option<Stamp>,
    max_participants: i64,
    share_code: String,
    header_image: String,
    is_public: bool,
    creator_id: i64,
    creator_name: String,
    rsvp_count: i64,
    // Invitees without an account who accepted: they hold a spot though they never signed up.
    accepted_guests: i64,
}

#[derive(Serialize, TS, db::FromRow)]
#[ts(export)]
pub(crate) struct Announcement {
    id: i64,
    title: String,
    content: String,
}

#[derive(Serialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub(crate) enum Attendance {
    Attending { count: i64 },
    Full,
    SignedUp { count: i64, max: i64 },
    SpotsLeft { left: i64 },
}

/// What the feed's create control offers, event first (Django's `create_options`).
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) enum CreateOption {
    Event,
    Encounter,
}

#[derive(Serialize, TS)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
#[ts(export)]
pub(crate) enum FeedItem {
    Event {
        slug: String,
        name: String,
        description_text: String,
        cover_url: String,
        leaf: DateLeaf,
        session_count: i64,
        is_link_only: bool,
        is_unpublished: bool,
        is_proposal_active: bool,
    },
    Encounter {
        share_code: String,
        title: String,
        cover_url: String,
        leaf: DateLeaf,
        game: Option<String>,
        place: Option<String>,
        organizer_name: Option<String>,
        is_mine: bool,
        is_public: bool,
        attendance: Attendance,
    },
}

#[must_use]
pub(crate) fn media_url(stored: &str) -> String {
    crate::uploads::url(stored)
}

#[must_use]
pub(crate) fn placeholder_cover_url(key: i64) -> String {
    format!(
        "/static/placeholder-images/{:02}.webp",
        key.rem_euclid(10).saturating_add(1)
    )
}

/// An event's own cover, or stock art its id picks, so every page shows it the same picture.
#[must_use]
pub(crate) fn event_cover_url(stored: &str, event_id: i64) -> String {
    if stored.is_empty() {
        placeholder_cover_url(event_id)
    } else {
        media_url(stored)
    }
}

fn present(value: String) -> Option<String> {
    (!value.is_empty()).then_some(value)
}

pub(crate) struct Dated {
    pub(crate) start: i64,
    pub(crate) item: FeedItem,
}

fn is_before(context: &Context, stored: &str) -> bool {
    stored < context.now_stored().as_str()
}

fn event_items(
    context: &Context,
    now: &ZonedDateTime,
    events: impl Iterator<Item = EventRow>,
) -> impl Iterator<Item = Dated> {
    events.filter_map(move |event| {
        let start = context.local(&event.start_time)?;
        let end = context.local(&event.end_time);
        let now_stored = context.now_stored();
        let is_unpublished = event
            .publication_time
            .as_deref()
            .is_none_or(|published| published > now_stored.as_str());
        let is_proposal_active = matches!(
            (event.proposal_start_time.as_deref(), event.proposal_end_time.as_deref()),
            (Some(opens), Some(closes)) if opens < now_stored.as_str() && now_stored.as_str() < closes
        );
        Some(Dated {
            start: start.timestamp().as_millisecond(),
            item: FeedItem::Event {
                cover_url: event_cover_url(&event.cover_image, event.id),
                description_text: markdown::to_plain_text(&event.description),
                is_link_only: event.visibility == "unlisted",
                is_unpublished,
                is_proposal_active,
                leaf: dates::leaf(context.locale, &start, end.as_ref(), now),
                name: event.name,
                session_count: event.session_count,
                slug: event.slug,
            },
        })
    })
}

fn attendance(encounter: &EncounterRow, is_mine: bool, has_started: bool) -> Attendance {
    if encounter.max_participants == 0 || has_started {
        return Attendance::Attending {
            count: encounter.rsvp_count,
        };
    }
    if is_mine {
        return Attendance::SignedUp {
            count: encounter.rsvp_count,
            max: encounter.max_participants,
        };
    }
    let taken = encounter.rsvp_count.saturating_add(encounter.accepted_guests);
    match encounter.max_participants.saturating_sub(taken).max(0) {
        0 => Attendance::Full,
        left => Attendance::SpotsLeft { left },
    }
}

#[must_use]
pub(crate) fn encounter_items(context: &Context, now: &ZonedDateTime, encounters: Vec<EncounterRow>) -> Vec<Dated> {
    let viewer_id = context.viewer.as_ref().map(|viewer| viewer.id);
    encounters
        .into_iter()
        .filter_map(|encounter| {
            let start = context.local(&encounter.start_time)?;
            let end = encounter.end_time.as_deref().and_then(|end| context.local(end));
            let is_mine = Some(encounter.creator_id) == viewer_id;
            let has_started = start.timestamp() <= now.timestamp();
            Some(Dated {
                start: start.timestamp().as_millisecond(),
                item: FeedItem::Encounter {
                    attendance: attendance(&encounter, is_mine, has_started),
                    cover_url: if encounter.header_image.is_empty() {
                        placeholder_cover_url(encounter.id)
                    } else {
                        media_url(&encounter.header_image)
                    },
                    leaf: dates::leaf(context.locale, &start, end.as_ref(), now),
                    organizer_name: if is_mine { None } else { present(encounter.creator_name) },
                    place: present(encounter.place),
                    game: present(encounter.game),
                    is_mine,
                    is_public: encounter.is_public,
                    share_code: encounter.share_code,
                    title: encounter.title,
                },
            })
        })
        .collect()
}

async fn events(sphere_id: i64) -> laravel::Result<Vec<EventRow>> {
    db::query!(
        "SELECT event.id AS id, event.name AS name, event.slug AS slug, event.description AS description,
                event.start_time AS start_time, event.end_time AS end_time,
                event.publication_time AS publication_time,
                event.proposal_start_time AS proposal_start_time,
                event.proposal_end_time AS proposal_end_time,
                event.visibility AS visibility, event.cover_image AS cover_image,
                (SELECT COUNT(*) FROM session
                   JOIN agenda_item ON agenda_item.session_id = session.id
                  WHERE session.event_id = event.id AND session.deleted_at IS NULL
                    AND NOT EXISTS (
                      SELECT 1 FROM session_tracks JOIN track ON track.id = session_tracks.track_id
                       WHERE session_tracks.session_id = session.id AND track.is_public = FALSE)
                ) AS session_count
           FROM event WHERE event.sphere_id = {sphere_id} AND event.deleted_at IS NULL
          ORDER BY event.start_time ASC LIMIT 500"
    )
    .select_as()
    .await
}

#[derive(Clone, Copy)]
pub(crate) enum EncounterList {
    Landing,
    Upcoming,
    Past,
}

pub(crate) async fn encounters(context: &Context, list: EncounterList) -> laravel::Result<Vec<EncounterRow>> {
    let sphere_id = context.sphere.id;
    let viewer_id = context.viewer.as_ref().map_or(-1, |viewer| viewer.id);
    let now = context.now_stored();
    let (past, limit) = match list {
        EncounterList::Landing => (false, 4_i64),
        EncounterList::Upcoming => (false, 500),
        EncounterList::Past => (true, 24),
    };
    db::query!(
        "SELECT encounter.id AS id, encounter.title AS title, encounter.game AS game,
                encounter.place AS place, encounter.start_time AS start_time,
                encounter.end_time AS end_time, encounter.max_participants AS max_participants,
                encounter.share_code AS share_code, encounter.header_image AS header_image,
                encounter.is_public AS is_public, encounter.creator_id AS creator_id,
                COALESCE(NULLIF(creator.name, ''), creator.username, '') AS creator_name,
                (SELECT COUNT(*) FROM encounter_rsvp rsvp WHERE rsvp.encounter_id = encounter.id) AS rsvp_count,
                (SELECT COUNT(*) FROM encounter_invitee i
                  WHERE i.encounter_id = encounter.id AND i.status = 'accepted'
                    AND NOT EXISTS (SELECT 1 FROM encounter_rsvp r JOIN \"user\" u ON u.id = r.user_id
                                     WHERE r.encounter_id = encounter.id AND lower(u.email) = lower(i.email))
                ) AS accepted_guests
           FROM encounter JOIN \"user\" creator ON creator.id = encounter.creator_id
          WHERE encounter.sphere_id = {sphere_id}
            AND (encounter.is_public = TRUE OR encounter.creator_id = {viewer_id}
                 OR EXISTS (SELECT 1 FROM encounter_rsvp mine
                             WHERE mine.encounter_id = encounter.id AND mine.user_id = {viewer_id}))
            AND (encounter.end_time < {now} OR (encounter.end_time IS NULL AND encounter.start_time < {now})) = {past}
          ORDER BY CASE WHEN {past} THEN NULL ELSE encounter.start_time END ASC,
                   CASE WHEN {past} THEN encounter.start_time END DESC
          LIMIT {limit}"
    )
    .select_as()
    .await
}

async fn announcements(sphere_id: i64) -> laravel::Result<Vec<Announcement>> {
    db::query!(
        "SELECT id, title, content FROM announcement
          WHERE sphere_id = {sphere_id} AND is_published = TRUE
          ORDER BY creation_time DESC LIMIT 50"
    )
    .select_as()
    .await
}

fn merged(mut items: Vec<Dated>, newest_first: bool) -> Vec<FeedItem> {
    items.sort_by_key(|dated| {
        if newest_first {
            dated.start.saturating_neg()
        } else {
            dated.start
        }
    });
    items.into_iter().map(|dated| dated.item).collect()
}

/// Django's `create_options`: an event takes the panel's write capability and a sphere other
/// than the root one, an encounter follows the sphere's encounters policy.
pub(crate) fn create_options(context: &Context) -> Vec<CreateOption> {
    let role = context
        .viewer
        .as_ref()
        .map(|viewer| (viewer.is_superuser, viewer.sphere_role.as_deref()));
    let manages = matches!(role, Some((_, Some("manager"))));
    let mut options = Vec::new();
    if (manages || matches!(role, Some((true, _)))) && !context.is_root_sphere() {
        options.push(CreateOption::Event);
    }
    let policy = context.sphere.encounters_policy.as_str();
    if role.is_some() && (policy == "everyone" || (policy == "managers" && manages)) {
        options.push(CreateOption::Encounter);
    }
    options
}

pub(crate) async fn show(context: Context) -> laravel::Result<Page> {
    let now = context.now.to_zoned_datetime(context.zone.clone());
    let now_stored = context.now_stored();
    let panel = context.has_panel_access();
    let listed = |event: &EventRow| {
        event.visibility == "public"
            && event
                .publication_time
                .as_deref()
                .is_some_and(|at| at <= now_stored.as_str())
    };
    let (past_events, upcoming_events): (Vec<EventRow>, Vec<EventRow>) = events(context.sphere.id)
        .await?
        .into_iter()
        .filter(|event| panel || listed(event))
        .partition(|event| is_before(&context, &event.end_time));

    let encounters_on = context.sphere.encounters_policy != "none";
    let (upcoming_encounters, past_encounters) = if encounters_on {
        (
            encounters(&context, EncounterList::Upcoming).await?,
            encounters(&context, EncounterList::Past).await?,
        )
    } else {
        (Vec::new(), Vec::new())
    };
    let create_options = create_options(&context);

    // The query orders events by start time. After 24 valid cards, older events cannot
    // survive the merge, so skip their Markdown and date formatting.
    let mut past: Vec<_> = event_items(&context, &now, past_events.into_iter().rev())
        .take(PAST_LIMIT)
        .collect();
    past.extend(encounter_items(&context, &now, past_encounters));
    let mut past = merged(past, true);
    past.truncate(PAST_LIMIT);
    let mut upcoming: Vec<_> = event_items(&context, &now, upcoming_events.into_iter()).collect();
    upcoming.extend(encounter_items(&context, &now, upcoming_encounters));
    let upcoming = merged(upcoming, false);

    let announcements = announcements(context.sphere.id).await?;
    let shell = shell(&context).await?;
    let title = page_title(&context, &context.locale.t("Events"), true);
    show_title(title.clone());
    set_preview(
        &context,
        &Preview {
            title: &title,
            description: &default_description(&context),
            image: None,
        },
    );

    Ok(laravel::inertia::render(
        "Feed",
        props! { shell, announcements, upcoming, past, createOptions => create_options, showHidden => panel },
    ))
}
