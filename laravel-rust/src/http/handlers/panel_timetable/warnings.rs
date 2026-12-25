//! Conflicts and broken preferences, with the track and managers each belongs to.

use std::collections::{HashMap, HashSet};

use laravel::db;
use laravel::time::ZonedDateTime;
use serde::Serialize;
use ts_rs::TS;

use crate::dates;
use crate::http::context::Context;
use crate::http::handlers::panel_timetable::load::{ItemScope, load_facilitators, load_items, load_offers};
use crate::http::handlers::propose::{DAY_PARTS, programme_day};
use crate::timetable::{self, Clash, ClashKind, Item, Offer, Scene, Space};

pub(super) const PROGRAMME_DAY_STARTS_AT_HOUR: i8 = 6;

/// Django's `part_of`: the named part of its programme day an instant falls in.
pub(super) fn part_of(at: &ZonedDateTime) -> &'static str {
    let hour = at.hour();
    let hour = if hour < PROGRAMME_DAY_STARTS_AT_HOUR {
        hour.saturating_add(24)
    } else {
        hour
    };
    DAY_PARTS
        .iter()
        .find(|(_, _, opens, closes)| *opens <= hour && hour < *closes)
        .map_or("night", |(part, ..)| part)
}

/// Django's `ConflictSeverity` and `ConflictType` together, as the panel draws them.
#[derive(Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, rename = "TimetableConflictKind")]
pub(crate) enum ConflictKind {
    SpaceOverlap,
    CapacityExceeded,
    FacilitatorOverlap,
}

/// Django's `ConflictDTO`, with the other track named for a facilitator clash.
#[derive(Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableConflict")]
pub(crate) struct Conflict {
    kind: ConflictKind,
    subject_id: i64,
    subject_title: String,
    other_title: String,
    pub(super) capacity: i64,
    pub(super) limit: i64,
    pub(super) facilitator: String,
    pub(super) track: Option<String>,
    managers: Vec<String>,
}

/// Django's `OfferedTimeViolationDTO`, worded for the problems page.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimetableViolation")]
pub(crate) struct Violation {
    pub(super) session_id: i64,
    pub(super) title: String,
    scheduled: String,
    pub(super) offered: Vec<String>,
    pub(super) track: Option<String>,
    managers: Vec<String>,
}

#[derive(db::FromRow)]
pub(super) struct TrackNameRow {
    pub(super) session_id: i64,
    track_id: i64,
    pub(super) name: String,
}

#[derive(db::FromRow)]
pub(super) struct ManagerRow {
    track_id: i64,
    pub(super) name: String,
}

/// Django's `_foreign_track_attribution`: the first other track by name of each session,
/// with its managers, so organizers know whom to talk to.
pub(super) struct Attribution(HashMap<i64, (String, Vec<String>)>);

impl Attribution {
    async fn load(event_id: i64, current: Option<i64>) -> laravel::Result<Self> {
        let tracks: Vec<TrackNameRow> = db::query!(
            "SELECT st.session_id AS session_id, t.id AS track_id, t.name AS name
               FROM session_tracks st JOIN track t ON t.id = st.track_id
              WHERE t.event_id = {event_id} AND ({current} IS NULL OR t.id <> {current})
              ORDER BY t.name, t.id"
        )
        .select_as()
        .await?;
        let managers: Vec<ManagerRow> = db::query!(
            "SELECT tm.track_id AS track_id, u.name AS name
               FROM track_managers tm JOIN track t ON t.id = tm.track_id JOIN \"user\" u ON u.id = tm.user_id
              WHERE t.event_id = {event_id} ORDER BY u.name, u.id"
        )
        .select_as()
        .await?;
        let mut named: HashMap<i64, (String, Vec<String>)> = HashMap::new();
        for row in tracks {
            named.entry(row.session_id).or_insert_with(|| {
                let manager_names = managers
                    .iter()
                    .filter(|manager| manager.track_id == row.track_id)
                    .map(|manager| manager.name.clone())
                    .collect();
                (row.name.clone(), manager_names)
            });
        }
        Ok(Self(named))
    }

    fn of(&self, session_id: i64) -> (Option<String>, Vec<String>) {
        self.0.get(&session_id).map_or((None, Vec::new()), |(name, managers)| {
            (Some(name.clone()), managers.clone())
        })
    }
}

impl Conflict {
    pub(crate) const fn kind(&self) -> ConflictKind {
        self.kind
    }
}

pub(super) fn conflict(clash: Clash, attribution: &Attribution) -> Conflict {
    let kind = match clash.kind {
        ClashKind::SpaceOverlap => ConflictKind::SpaceOverlap,
        ClashKind::CapacityExceeded => ConflictKind::CapacityExceeded,
        ClashKind::FacilitatorOverlap => ConflictKind::FacilitatorOverlap,
    };
    let (track, managers) = if kind == ConflictKind::FacilitatorOverlap {
        attribution.of(clash.other_id)
    } else {
        (None, Vec::new())
    };
    Conflict {
        kind,
        subject_id: clash.subject_id,
        subject_title: clash.subject_title,
        other_title: clash.other_title,
        capacity: clash.capacity,
        limit: clash.limit,
        facilitator: clash.facilitator,
        track,
        managers,
    }
}

/// What the grid and the problems page warn about: clashes, and sessions placed outside
/// the times they offered, both judged over the whole event.
#[derive(Default)]
pub(crate) struct Warnings {
    pub(crate) conflicts: Vec<Conflict>,
    pub(crate) violations: Vec<Violation>,
    pub(super) clashing: HashSet<i64>,
}

impl Warnings {
    /// Both ends of every clash.
    pub(crate) const fn clashing(&self) -> &HashSet<i64> {
        &self.clashing
    }
}

/// Django's `ConflictDetectionService.list_grid_warnings`: `track` narrows the subjects,
/// never what they are checked against.
pub(crate) async fn warnings(
    context: &Context,
    event_id: i64,
    track: Option<i64>,
    items: &[Item],
    spaces: &[Space],
) -> laravel::Result<Warnings> {
    let subjects = match track {
        Some(_) => {
            load_items(
                event_id,
                &ItemScope {
                    track,
                    facilitators: &[],
                },
            )
            .await?
        }
        None => items.to_vec(),
    };
    if subjects.is_empty() {
        return Ok(Warnings::default());
    }
    let facilitators = load_facilitators(event_id).await?;
    let scene = Scene {
        items,
        spaces,
        facilitators: &facilitators,
    };
    let clashes = timetable::clashes(&subjects, &scene);
    let clashing = timetable::clashing_ids(&clashes);
    let attribution = Attribution::load(event_id, track).await?;
    let conflicts = clashes.into_iter().map(|clash| conflict(clash, &attribution)).collect();
    let violations = violations(context, event_id, &subjects, &attribution).await?;
    Ok(Warnings {
        conflicts,
        violations,
        clashing,
    })
}

pub(super) async fn violations(
    context: &Context,
    event_id: i64,
    subjects: &[Item],
    attribution: &Attribution,
) -> laravel::Result<Vec<Violation>> {
    let offers = load_offers(context, event_id, None).await?;
    let mut found = Vec::new();
    for item in subjects {
        let Some(offered) = offers.get(&item.session_id).filter(|offered| !offered.is_empty()) else {
            continue;
        };
        let local = item.start.to_zoned_datetime(context.zone.clone());
        let placed = (programme_day(item.start, &context.zone), part_of(&local));
        let kinds: Vec<Offer> = offered.iter().map(|offered| offered.offer.clone()).collect();
        if timetable::honours_offer(item, placed, &kinds) {
            continue;
        }
        let (track, managers) = attribution.of(item.session_id);
        let end = item.end.to_zoned_datetime(context.zone.clone());
        found.push(Violation {
            session_id: item.session_id,
            title: item.title.clone(),
            scheduled: context
                .locale
                .t("Scheduled: %(start)s – %(end)s")
                .replace("%(start)s", &dates::render(context.locale, &local, "D, M j H:i"))
                .replace("%(end)s", &dates::render(context.locale, &end, "H:i")),
            offered: offered.iter().map(|offered| offered.label.clone()).collect(),
            track,
            managers,
        });
    }
    Ok(found)
}
