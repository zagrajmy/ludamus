//! The event page's reads: the event, its windows, sessions, spaces and field answers.

use std::collections::{HashMap, HashSet};

use laravel::db;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Context;
use crate::http::handlers::event::query_param;
use crate::seats::{code_holds_place, household_holds_place};
use crate::stamp::Stamp;

#[derive(db::FromRow)]
pub(super) struct EventRow {
    pub(super) id: i64,
    pub(super) name: String,
    pub(super) slug: String,
    pub(super) description: String,
    pub(super) start_time: Stamp,
    pub(super) end_time: Stamp,
    pub(super) publication_time: Option<Stamp>,
    pub(super) proposal_start_time: Option<Stamp>,
    pub(super) proposal_end_time: Option<Stamp>,
    pub(super) visibility: String,
    pub(super) cover_image: String,
    pub(super) address: String,
    pub(super) use_session_cover_placeholders: bool,
    pub(super) has_maps: bool,
    pub(super) cover_buttons_at_bottom: bool,
    pub(super) roster_wording: String,
}

#[derive(db::FromRow)]
pub(super) struct Window {
    pub(super) id: i64,
    pub(super) start_time: Stamp,
    pub(super) end_time: Stamp,
    pub(super) limit_to_end_time: bool,
    pub(super) banner_text: String,
    pub(super) restrict_to_configured_users: bool,
}

#[derive(Clone, db::FromRow)]
pub(super) struct SessionRow {
    pub(super) id: i64,
    pub(super) title: String,
    pub(super) description: String,
    pub(super) participants_limit: i64,
    pub(super) presenter_id: Option<i64>,
    pub(super) min_age: i64,
    pub(super) duration: String,
    pub(super) cover_image: String,
    pub(super) host: String,
    pub(super) host_email: String,
    pub(super) host_avatar_source: String,
    pub(super) host_uploaded_avatar: String,
    pub(super) host_provider_avatar: String,
    pub(super) category_name: Option<String>,
    pub(super) space_id: Option<i64>,
    pub(super) start_time: Stamp,
    pub(super) end_time: Stamp,
    pub(super) enrolled: i64,
    pub(super) waiting: i64,
    pub(super) max_percentage: Option<i64>,
    pub(super) eligible_windows: String,
    /// Whether the public programme lists it; a hidden one is read for its holders alone.
    pub(super) listed: bool,
    pub(super) bookmarks: i64,
    pub(super) tracks: Option<String>,
}

#[derive(db::FromRow)]
pub(super) struct LocationRow {
    pub(super) space_id: i64,
    pub(super) parent_id: i64,
    pub(super) space_name: String,
    pub(super) parent_name: String,
    pub(super) programme_order: i64,
    pub(super) sort_path: Option<String>,
}

#[derive(db::FromRow)]
pub(super) struct FieldValueRow {
    pub(super) session_id: i64,
    pub(super) field_slug: String,
    pub(super) field_type: String,
    pub(super) field_icon: String,
    pub(super) show_on_cards: bool,
    pub(super) value: String,
}

#[derive(db::FromRow)]
pub(super) struct FieldOptionRow {
    pub(super) field_slug: String,
    pub(super) field_name: String,
    pub(super) value: String,
}

#[derive(db::FromRow)]
struct HeldRow {
    session_id: i64,
    // NOTE: participant status is NOT NULL, so only a bookmark has no status.
    status: Option<String>,
}

/// What one viewer holds on this event's sessions, theirs and their companions' together.
#[derive(Default)]
pub(super) struct Held {
    pub(super) enrolled: HashSet<i64>,
    pub(super) waiting: HashSet<i64>,
    pub(super) bookmarked: HashSet<i64>,
}

/// Django's `_set_user_participations` and the bookmark marks, for a signed-in viewer.
pub(super) async fn held(event_id: i64, user_id: i64) -> laravel::Result<Held> {
    let rows: Vec<HeldRow> = db::query!(
        "SELECT p.session_id AS session_id, p.status AS status
           FROM session_participant p
           JOIN session s ON s.id = p.session_id
           JOIN \"user\" u ON u.id = p.user_id
          WHERE s.event_id = {event_id}
            AND (u.id = {user_id} OR (u.user_type = 'connected' AND u.manager_id = {user_id}))
          UNION ALL
         SELECT b.session_id AS session_id, NULL AS status
           FROM session_bookmark b
           JOIN session s ON s.id = b.session_id
          WHERE s.event_id = {event_id} AND b.user_id = {user_id}"
    )
    .select_as()
    .await?;
    let mut held = Held::default();
    for row in rows {
        match row.status.as_deref() {
            Some("confirmed") => held.enrolled.insert(row.session_id),
            Some("waiting") => held.waiting.insert(row.session_id),
            None => held.bookmarked.insert(row.session_id),
            Some(_) => false,
        };
    }
    Ok(held)
}

/// Django's `GuildMarkDTO` on a card, kept only when the guild has a mark to draw.
#[derive(Serialize, TS, Clone, db::FromRow)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct CardGuild {
    #[serde(skip)]
    pub(super) session_id: i64,
    pub(super) name: String,
    logo_url: String,
}

/// Django's `marks_for_sessions`: the guild of the presenter's account in this sphere; for a
/// session without one, the guild of its first co-facilitator that has any, by name.
pub(crate) async fn guild_marks(sphere_id: i64, event_id: i64) -> laravel::Result<HashMap<i64, CardGuild>> {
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

pub(super) async fn event_row(sphere_id: i64, slug: &str) -> laravel::Result<Option<EventRow>> {
    db::query!(
        "SELECT event.id AS id, event.name AS name, event.slug AS slug,
                event.description AS description, event.start_time AS start_time,
                event.end_time AS end_time, event.publication_time AS publication_time,
                event.proposal_start_time AS proposal_start_time,
                event.proposal_end_time AS proposal_end_time, event.visibility AS visibility,
                event.cover_image AS cover_image, event.address AS address,
                event.use_session_cover_placeholders AS use_session_cover_placeholders,
                EXISTS (SELECT 1 FROM event_map WHERE event_map.event_id = event.id) AS has_maps,
                sphere.event_cover_buttons_at_bottom AS cover_buttons_at_bottom,
                CASE WHEN event.use_participants_label THEN 'taking-part' ELSE 'playing' END AS roster_wording
           FROM event JOIN sphere ON sphere.id = event.sphere_id
          WHERE event.sphere_id = {sphere_id} AND event.slug = {slug} AND event.deleted_at IS NULL
          LIMIT 1"
    )
    .select_one_as()
    .await
}

pub(super) async fn windows(event_id: i64) -> laravel::Result<Vec<Window>> {
    db::query!(
        "SELECT id, start_time, end_time, limit_to_end_time, banner_text, restrict_to_configured_users
           FROM enrollment_config WHERE event_id = {event_id} ORDER BY id LIMIT 200"
    )
    .select_as()
    .await
}

/// Which sessions of an event to read.
#[derive(Clone, Copy)]
pub(super) enum Which {
    /// Everything the public programme lists.
    Listed,
    /// One session, when the public programme lists it.
    ListedOne(i64),
    /// One session on the agenda, even on a private track.
    EvenHidden(i64),
}

/// The session a `?session=<id>` link names: from the public programme, or a hidden one whose
/// place the visitor or a companion holds. A place taken before a track went private must stay
/// reachable, or its holder could never give it back.
pub(super) async fn linked_session(
    context: &Context,
    event_id: i64,
    code: Option<&str>,
) -> laravel::Result<Option<SessionRow>> {
    let Some(session_id) = query_param(context, "session").and_then(|raw| raw.parse::<i64>().ok()) else {
        return Ok(None);
    };
    let now = context.now_stored();
    let listed = session_rows(event_id, &now, Which::ListedOne(session_id)).await?;
    if let Some(row) = listed.into_iter().next() {
        return Ok(Some(row));
    }
    let holds = match (&context.viewer, code) {
        (Some(viewer), _) => household_holds_place(session_id, viewer.id).await?,
        (None, Some(code)) => code_holds_place(session_id, code).await?,
        (None, None) => false,
    };
    if !holds {
        return Ok(None);
    }
    let hidden = session_rows(event_id, &now, Which::EvenHidden(session_id)).await?;
    Ok(hidden.into_iter().next().map(|row| SessionRow {
        // Django's `closed_if_hidden`: nobody new gets in, so no window counts.
        eligible_windows: String::new(),
        listed: false,
        ..row
    }))
}

/// The sessions the schedule lists, as the Node port's `listScheduledCards` reads them: one
/// statement for the rows and their seat counts, the rest keyed by event. The roster needs
/// the requested session's seat counts only. Bookmarks and track names are for programme cards.
pub(super) async fn session_rows(event_id: i64, now: &Stamp, which: Which) -> laravel::Result<Vec<SessionRow>> {
    let (every_session, only, hidden_too) = match which {
        Which::Listed => (true, 0, false),
        Which::ListedOne(id) => (false, id, false),
        Which::EvenHidden(id) => (false, id, true),
    };
    db::query!(
        "SELECT s.id AS id, s.title AS title, s.description AS description,
                s.participants_limit AS participants_limit, s.presenter_id AS presenter_id,
                s.min_age AS min_age, s.duration AS duration, s.cover_image AS cover_image,
                COALESCE(NULLIF(u.name, ''), s.facilitator_name, '') AS host,
                COALESCE(u.email, '') AS host_email, COALESCE(u.avatar_source, '') AS host_avatar_source,
                COALESCE(u.uploaded_avatar, '') AS host_uploaded_avatar,
                COALESCE(u.avatar_url, '') AS host_provider_avatar,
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
                COALESCE(saved.bookmarks, 0) AS bookmarks, TRUE AS listed,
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
              WHERE ps.event_id = {event_id} AND ({every_session} OR ps.id = {only})
              GROUP BY p.session_id) seats ON seats.session_id = s.id
           LEFT JOIN (
             SELECT b.session_id AS session_id, COUNT(*) AS bookmarks
               FROM session_bookmark b JOIN session bs ON bs.id = b.session_id
              WHERE {every_session} AND bs.event_id = {event_id}
              GROUP BY b.session_id) saved ON saved.session_id = s.id
           LEFT JOIN (
             SELECT st.session_id AS session_id, string_agg(t.name, {UNIT} ORDER BY t.name, t.id) AS tracks
                FROM session_tracks st JOIN track t ON t.id = st.track_id
               JOIN session ts ON ts.id = st.session_id
              WHERE {every_session} AND ts.event_id = {event_id}
              GROUP BY st.session_id) listed ON listed.session_id = s.id
          WHERE s.event_id = {event_id} AND s.deleted_at IS NULL
            AND ({every_session} OR s.id = {only})
            AND ({hidden_too} OR NOT EXISTS (
              SELECT 1 FROM session_tracks pst JOIN track pt ON pt.id = pst.track_id
               WHERE pst.session_id = s.id AND pt.is_public = FALSE))
          ORDER BY a.start_time, s.id
          LIMIT 2000"
    )
    .select_as()
    .await
}

/// Keep the original room selection and cap before building paths. A grouped join can
/// otherwise change which rooms survive the limit. Ancestors may lie outside that set.
pub(super) async fn locations(event_id: i64) -> laravel::Result<Vec<LocationRow>> {
    db::query!(
        "WITH RECURSIVE leaves AS (
           SELECT leaf.id AS space_id, leaf.parent_id AS parent_id,
                  leaf.name AS space_name, COALESCE(parent.name, '') AS parent_name,
                  leaf.programme_order AS programme_order, leaf.\"order\" AS ord
             FROM space leaf
             LEFT JOIN space parent ON parent.id = leaf.parent_id AND parent.event_id = leaf.event_id
            WHERE leaf.event_id = {event_id}
            LIMIT 2000
         ), chain(leaf_id, id, parent_id, name, ord, depth) AS (
           SELECT space_id, space_id, parent_id, space_name, ord, 0 FROM leaves
           UNION ALL
           SELECT chain.leaf_id, p.id, p.parent_id, p.name, p.\"order\", chain.depth + 1
             FROM chain JOIN space p ON p.id = chain.parent_id
            WHERE p.event_id = {event_id} AND chain.depth < 7
         ), paths AS (
           SELECT leaf_id,
                  string_agg(CAST(ord AS TEXT) || {UNIT} || name || {UNIT} || CAST(id AS TEXT),
                             {RECORD} ORDER BY depth DESC) AS sort_path
             FROM chain GROUP BY leaf_id
         )
         SELECT leaves.space_id AS space_id, COALESCE(leaves.parent_id, 0) AS parent_id,
                leaves.space_name AS space_name, leaves.parent_name AS parent_name,
                leaves.programme_order AS programme_order, paths.sort_path AS sort_path
           FROM leaves
           LEFT JOIN paths ON paths.leaf_id = leaves.space_id"
    )
    .select_as()
    .await
}

pub(super) async fn field_values(event_id: i64, only: Option<i64>) -> laravel::Result<Vec<FieldValueRow>> {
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

pub(super) async fn field_options(event_id: i64) -> laravel::Result<Vec<FieldOptionRow>> {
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

/// Separates the fields of an aggregated row (ASCII unit separator).
pub(super) const UNIT: &str = "\u{1f}";

/// Separates the rows of an aggregate (ASCII record separator).
pub(super) const RECORD: &str = "\u{1e}";

/// A space's chain from its root, each step `order UNIT name UNIT id`, steps apart by `RECORD`.
pub(super) fn sort_path(aggregated: &str) -> Vec<(i64, String, i64)> {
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

/// Django's `max_participants`: the session's limit, cut to the share the event keeps open.
pub(super) const fn effective_limit(row: &SessionRow) -> i64 {
    match (row.participants_limit, row.max_percentage) {
        (0, _) => 0,
        (limit, None) => limit,
        (limit, Some(percentage)) => limit.saturating_mul(percentage).saturating_add(99) / 100,
    }
}

/// The session's tracks, stored joined by the unit separator.
pub(super) fn track_names(row: &SessionRow) -> Vec<String> {
    row.tracks
        .as_deref()
        .map_or_default(|tracks| tracks.split(UNIT).map(str::to_owned).collect())
}
