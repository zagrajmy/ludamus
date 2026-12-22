//! The people on a session: faces, roster seats, and the mask a shadowbanned presenter gets.

use std::collections::{HashMap, HashSet};

use laravel::db;
use laravel::time::Timestamp;
use serde::Serialize;
use ts_rs::TS;

use crate::dates;
use crate::http::context::{Context, Locale};
use crate::http::handlers::event::rows::{SessionRow, effective_limit};
use crate::http::handlers::event::timestamp;
use crate::http::shell::{display_name, gravatar};
use crate::stamp::Stamp;

#[derive(db::FromRow)]
pub(crate) struct SeatRow {
    pub(super) session_id: i64,
    pub(super) user_id: i64,
    pub(crate) status: String,
    pub(super) name: String,
    pub(super) email: String,
    avatar_url: String,
    use_gravatar: bool,
    discord: String,
    joined: Stamp,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct Face {
    pub(super) name: String,
    pub(super) url: Option<String>,
    // Django's `danger_ring`: the viewer shadowbanned this person.
    flagged: bool,
}

/// One row of the dialog's roster: Django's `_roster_confirmed_row.html` and
/// `_roster_waiting_row.html`.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct RosterSeat {
    #[serde(flatten)]
    pub(super) face: Face,
    // The viewer's own row, which says "You".
    me: bool,
    discord: Option<String>,
    // When the person took the place, as the waiting list shows it.
    joined: String,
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
pub(super) fn joined_label(context: &Context, at: Timestamp) -> String {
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

/// Everything the session cards are built from, read in one pass per page.
/// Django's `_SIMULACRA_FILL`: the seats a masked session with no limit pretends to have.
pub(crate) const SIMULACRA_FILL: i64 = 8;

/// Django's `_SIMULACRA_NAMES`: who a masked session pretends is seated.
pub(super) const SIMULACRA_NAMES: [&str; 3] = ["Aleksandra Nowak", "Piotr Kowalski", "Maria Wiśniewska"];

/// Django's `mask_session_card`: a viewer banned from the event sees every session full, and a
/// viewer a presenter shadowbanned sees that presenter's sessions full, with made-up people in
/// the seats, so neither can tell from the page that they were banned.
pub(crate) struct Mask {
    pub(super) event_banned: bool,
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
    pub(super) face: Face,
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
    pub(super) fn fill(row: &mut SessionRow) -> Vec<SeatRow> {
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
