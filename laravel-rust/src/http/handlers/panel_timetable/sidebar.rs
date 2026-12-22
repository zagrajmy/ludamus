//! The unscheduled list, the facilitator picker and one session's detail.

use laravel::db;
use laravel::http::Json;
use laravel::prelude::*;
use laravel::time::Timestamp;
use laravel::time::civil::Date;
use serde::Serialize;
use ts_rs::TS;

use crate::dates;
use crate::http::context::Context;
use crate::http::handlers::accept::duration_minutes;
use crate::http::handlers::panel_timetable::load::load_offers;
use crate::http::handlers::panel_timetable::{ISO_WITH_OFFSET, Query, ids, tracks};
use crate::http::panel::{Named, panel, query_pairs, query_value};
use crate::stamp::Stamp;

/// Django's `UNSCHEDULED_LIST_LIMIT`.
pub(super) const UNSCHEDULED_LIMIT: usize = 20;

pub(super) const FACILITATOR_OPTION_LIMIT: usize = 25;

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "MultiselectOption")]
pub(crate) struct MultiselectOption {
    pub(super) value: i64,
    pub(super) label: String,
    pub(super) depth: usize,
    pub(super) meta: String,
}

#[derive(db::FromRow)]
pub(super) struct FacilitatorOptionRow {
    pub(super) id: i64,
    display_name: String,
}

/// Django's `FacilitatorPanelService.filter_options`: the already-picked people always,
/// and the event's others whose name matches the search, up to the limit.
pub(super) async fn facilitator_options(
    event_id: i64,
    search: &str,
    pinned: &[i64],
) -> laravel::Result<(Vec<MultiselectOption>, bool)> {
    let pinned_json = crate::dialect::id_list(pinned);
    let pattern = format!("%{search}%");
    let searched = !search.is_empty();
    let rows: Vec<FacilitatorOptionRow> = db::query!(
        "SELECT id, display_name FROM facilitator
          WHERE event_id = {event_id} AND deleted_at IS NULL
            AND (id IN ({...pinned_json})
                 OR ({searched} AND LOWER(display_name) LIKE LOWER({pattern})))
          ORDER BY display_name, id"
    )
    .select_as()
    .await?;
    let limit = FACILITATOR_OPTION_LIMIT.max(pinned.len());
    let has_more = rows.len() > limit;
    Ok((
        rows.into_iter()
            .take(limit)
            .map(|row| MultiselectOption {
                value: row.id,
                label: row.display_name,
                depth: 0,
                meta: String::new(),
            })
            .collect(),
        has_more,
    ))
}

#[derive(db::FromRow)]
pub(super) struct UnscheduledRow {
    pub(super) id: i64,
    pub(super) title: String,
    facilitator_name: String,
    pub(super) category: String,
    pub(super) duration: String,
    pub(super) participants_limit: i64,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableUnscheduled")]
pub(super) struct Unscheduled {
    pub(super) id: i64,
    pub(super) title: String,
    pub(super) facilitator: String,
    pub(super) category: String,
    pub(super) minutes: i64,
    pub(super) participants_limit: i64,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableSessionList")]
pub(super) struct SessionList {
    sessions: Vec<Unscheduled>,
    has_more: bool,
    pub(super) limit: usize,
}

/// Django's `SessionRepository.list_unscheduled_by_event`: accepted, not placed, narrowed by
/// the track, the day offered, the category, the facilitators and the search.
pub(super) async fn unscheduled(event_id: i64, query: &Query, track: Option<i64>) -> laravel::Result<SessionList> {
    let category = query.category;
    let day = query.date.parse::<Date>().ok();
    let by_facilitator = !query.facilitators.is_empty();
    let facilitators = crate::dialect::id_list(&query.facilitators);
    let searched = !query.search.is_empty();
    let pattern = format!("%{}%", query.search);
    let rows: Vec<UnscheduledRow> = db::query!(
        "SELECT s.id AS id, s.title AS title, s.facilitator_name AS facilitator_name,
                COALESCE(c.name, '') AS category, s.duration AS duration,
                s.participants_limit AS participants_limit
           FROM session s LEFT JOIN proposal_category c ON c.id = s.category_id
          WHERE s.event_id = {event_id} AND s.status = 'accepted' AND s.deleted_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM agenda_item a WHERE a.session_id = s.id)
            AND ({track} IS NULL OR EXISTS (SELECT 1 FROM session_tracks st
                  WHERE st.session_id = s.id AND st.track_id = {track}))
            AND ({day} IS NULL OR NOT EXISTS (SELECT 1 FROM session_availability v WHERE v.session_id = s.id)
                 OR EXISTS (SELECT 1 FROM session_availability v WHERE v.session_id = s.id AND v.day = {day}))
            AND ({category} IS NULL OR s.category_id = {category})
            AND (NOT {by_facilitator} OR EXISTS (SELECT 1 FROM session_facilitators sf
                  WHERE sf.session_id = s.id
                    AND sf.facilitator_id IN ({...facilitators})))
            AND (NOT {searched} OR LOWER(s.title) LIKE LOWER({pattern}) OR LOWER(s.facilitator_name) LIKE LOWER({pattern}))
          ORDER BY s.title, s.id"
    )
    .select_as()
    .await?;
    let mut fitting = rows
        .into_iter()
        .map(|row| Unscheduled {
            minutes: duration_minutes(&row.duration),
            id: row.id,
            title: row.title,
            facilitator: row.facilitator_name,
            category: row.category,
            participants_limit: row.participants_limit,
        })
        .filter(|session| query.max_duration.is_none_or(|most| session.minutes <= most));
    let sessions: Vec<Unscheduled> = fitting.by_ref().take(UNSCHEDULED_LIMIT).collect();
    Ok(SessionList {
        sessions,
        has_more: fitting.next().is_some(),
        limit: UNSCHEDULED_LIMIT,
    })
}

/// The sessions left to assign.
pub(crate) async fn sessions(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let query = Query::read(&panel.context);
    let (_, track) = tracks(&panel, &query).await?;
    Ok(Json(unscheduled(panel.event.id, &query, track).await?).into_response())
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableFacilitatorOptions")]
pub(super) struct FacilitatorOptions {
    options: Vec<MultiselectOption>,
    has_more: bool,
    searched: bool,
}

/// The facilitator filter's rows for a search, the picked ones kept.
pub(crate) async fn facilitators(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let pairs = query_pairs(panel.context.query.as_deref());
    let search = query_value(&pairs, "q");
    let (options, has_more) = facilitator_options(panel.event.id, &search, &ids(&pairs, "facilitator")).await?;
    Ok(Json(FacilitatorOptions {
        options,
        has_more,
        searched: !search.is_empty(),
    })
    .into_response())
}

#[derive(db::FromRow)]
pub(super) struct DetailRow {
    pub(super) title: String,
    description: String,
    pub(super) duration: String,
    pub(super) participants_limit: i64,
    min_age: i64,
    pub(super) confirmed: bool,
    pub(super) start_time: Option<Stamp>,
    pub(super) end_time: Option<Stamp>,
    space_name: Option<String>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetablePlacement")]
pub(super) struct Placement {
    time: String,
    pub(super) room: Option<String>,
    pub(super) confirmed: bool,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableWindow")]
pub(super) struct Window {
    pub(super) start: String,
    pub(super) end: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableSessionDetail")]
pub(super) struct Detail {
    pub(super) id: i64,
    pub(super) title: String,
    description: String,
    pub(super) facilitators: Vec<String>,
    pub(super) minutes: i64,
    pub(super) participants_limit: i64,
    min_age: i64,
    placement: Option<Placement>,
    availability: Vec<Window>,
    pub(super) offered: Vec<String>,
}

pub(super) fn placement(context: &Context, row: &DetailRow) -> Option<Placement> {
    let (start, end) = (
        context.local(row.start_time.as_deref()?)?,
        context.local(row.end_time.as_deref()?)?,
    );
    Some(Placement {
        time: format!(
            "{} – {}",
            dates::render(context.locale, &start, "H:i"),
            dates::render(context.locale, &end, "H:i")
        ),
        room: row.space_name.clone(),
        confirmed: row.confirmed,
    })
}

/// One session's details, for the left pane.
pub(crate) async fn session(
    Params((slug, session_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let event_id = panel.event.id;
    let row: DetailRow = db::query!(
        "SELECT s.title AS title, s.description AS description, s.duration AS duration,
                s.participants_limit AS participants_limit, s.min_age AS min_age,
                s.schedule_confirmed AS confirmed, a.start_time AS start_time, a.end_time AS end_time,
                sp.name AS space_name
           FROM session s
           LEFT JOIN agenda_item a ON a.session_id = s.id
           LEFT JOIN space sp ON sp.id = a.space_id
          WHERE s.id = {session_id} AND s.event_id = {event_id} AND s.deleted_at IS NULL"
    )
    .select_one_as()
    .await?
    .or_abort(404)?;
    let facilitators: Vec<Named> = db::query!(
        "SELECT f.id AS id, f.display_name AS name FROM session_facilitators sf
           JOIN facilitator f ON f.id = sf.facilitator_id
          WHERE sf.session_id = {session_id} ORDER BY sf.id"
    )
    .select_as()
    .await?;
    let offers = load_offers(&panel.context, event_id, Some(session_id))
        .await?
        .remove(&session_id)
        .unwrap_or_default();
    let iso = |at: Timestamp| {
        at.to_zoned_datetime(panel.context.zone.clone())
            .strftime(ISO_WITH_OFFSET)
            .to_string()
    };
    Ok(Json(Detail {
        id: session_id,
        placement: placement(&panel.context, &row),
        minutes: duration_minutes(&row.duration),
        title: row.title,
        description: row.description,
        facilitators: facilitators.into_iter().map(|facilitator| facilitator.name).collect(),
        participants_limit: row.participants_limit,
        min_age: row.min_age,
        availability: offers
            .iter()
            .map(|offered| Window {
                start: iso(offered.opens),
                end: iso(offered.closes),
            })
            .collect(),
        offered: offers.into_iter().map(|offered| offered.label).collect(),
    })
    .into_response())
}
