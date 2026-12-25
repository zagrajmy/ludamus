//! Django's timetable rules, IO-free: the hours a grid covers (`mills/opening_hours.py`),
//! the room tree the grid and its filter read (`_walk_tree`, `_leaves`), how blocks share a
//! column (`_position_sessions`), the clashes `ConflictDetectionService` reports, and
//! whether a placement honours the times its facilitator offered (`_honours_offer`). The
//! handlers read the rows and call these.

use std::collections::{HashMap, HashSet};

use laravel::time::Timestamp;
use laravel::time::civil::Date;

/// Django's `TIMETABLE_SLOT_MINUTES`: one grid row, and what the hours snap to.
pub(crate) const SLOT_MINUTES: i64 = 60;
/// Django's `TIMETABLE_SNAP_MINUTES`: how finely a drop lands.
pub(crate) const SNAP_MINUTES: i64 = 5;
/// Django's `TIMETABLE_ROOM_PAGE_SIZE`.
pub(crate) const ROOM_PAGE_SIZE: usize = 5;
const DAY_MINUTES: i64 = 24 * 60;
const DEFAULT_SPAN_MINUTES: i64 = 8 * 60;

/// One placed session, as conflict detection and the grid read it.
#[derive(Debug, Clone)]
pub(crate) struct Item {
    pub(crate) session_id: i64,
    pub(crate) title: String,
    pub(crate) presenter: String,
    pub(crate) minutes: i64,
    pub(crate) participants_limit: i64,
    pub(crate) confirmed: bool,
    pub(crate) space_id: Option<i64>,
    pub(crate) start: Timestamp,
    pub(crate) end: Timestamp,
}

impl Item {
    fn overlaps(&self, other: &Self) -> bool {
        other.start < self.end && other.end > self.start
    }
}

/// A node of the event's room tree.
#[derive(Debug, Clone)]
pub(crate) struct Space {
    pub(crate) id: i64,
    pub(crate) name: String,
    pub(crate) capacity: Option<i64>,
    pub(crate) parent_id: Option<i64>,
    pub(crate) programme_order: i64,
}

/// Django's `_walk_tree`: pre-order (node, depth); a node whose parent names nothing is
/// never reached.
#[must_use]
pub(crate) fn walk(nodes: &[Space]) -> Vec<(&Space, usize)> {
    let mut children: HashMap<Option<i64>, Vec<&Space>> = HashMap::new();
    for node in nodes {
        children.entry(node.parent_id).or_default().push(node);
    }
    let mut walked = Vec::new();
    let mut stack: Vec<(&Space, usize)> = children
        .get(&None)
        .map_or_default(|roots| roots.iter().rev().map(|root| (*root, 0)).collect());
    while let Some((node, depth)) = stack.pop() {
        walked.push((node, depth));
        if let Some(kids) = children.get(&Some(node.id)) {
            stack.extend(kids.iter().rev().map(|kid| (*kid, depth.saturating_add(1))));
        }
    }
    walked
}

/// Django's `_leaves` in programme order: the bookable rooms, as the grid lists them.
#[must_use]
pub(crate) fn leaves<'a>(walked: &[(&'a Space, usize)]) -> Vec<&'a Space> {
    let parents: HashSet<Option<i64>> = walked.iter().map(|(node, _)| node.parent_id).collect();
    let mut found: Vec<&Space> = walked
        .iter()
        .map(|(node, _)| *node)
        .filter(|node| !parents.contains(&Some(node.id)))
        .collect();
    found.sort_by(|a, b| (a.programme_order, &a.name, a.id).cmp(&(b.programme_order, &b.name, b.id)));
    found
}

/// Django's `_within_selected_spaces`: a branch stands for every room beneath it.
#[must_use]
pub(crate) fn within_selected(walked: &[(&Space, usize)], selected: &HashSet<i64>) -> HashSet<i64> {
    let parent: HashMap<i64, Option<i64>> = walked.iter().map(|(node, _)| (node.id, node.parent_id)).collect();
    walked
        .iter()
        .filter(|(node, _)| {
            let mut at = Some(node.id);
            let mut steps = walked.len();
            while let Some(id) = at {
                if selected.contains(&id) {
                    return true;
                }
                // NOTE: a cycle in stale rows would otherwise never end.
                steps = steps.saturating_sub(1);
                if steps == 0 {
                    return false;
                }
                at = parent.get(&id).copied().flatten();
            }
            false
        })
        .map(|(node, _)| node.id)
        .collect()
}

/// Django's `OpeningHours`: the days a grid draws and the clock window, in minutes from
/// local midnight, that every day shares.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Hours {
    pub(crate) dates: Vec<Date>,
    pub(crate) span: (i64, i64),
}

/// What `opening_hours` reads, each instant already in the event's zone.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Moment {
    pub(crate) date: Date,
    // Minutes since that date's local midnight.
    pub(crate) minutes: i64,
}

/// Django's `event_opening_hours`: the event's own start and end give the opening guess,
/// what is scheduled widens it, and the extend hours reach rows nothing occupies yet.
#[must_use]
pub(crate) fn opening_hours(event: (Moment, Moment), occupied: &[(Moment, i64)], extend: (i64, i64)) -> Hours {
    let (start, end) = event;
    let mut dates = dates_between(start.date, end.date);
    // NOTE: midnight closes the day it ends rather than opening the next one.
    let closing = if end.minutes == 0 { DAY_MINUTES } else { end.minutes };
    let mut minutes = vec![start.minutes, closing];
    for (opens, length) in occupied {
        if !dates.contains(&opens.date) {
            dates.push(opens.date);
        }
        minutes.push(opens.minutes);
        minutes.push(opens.minutes.saturating_add(*length));
    }
    let lowest = minutes.iter().copied().min().unwrap_or_default();
    let highest = minutes.iter().copied().max().unwrap_or_default();
    let lo = lowest
        .div_euclid(SLOT_MINUTES)
        .saturating_mul(SLOT_MINUTES)
        .saturating_sub(extend.0.saturating_mul(60));
    let hi = highest
        .saturating_add(SLOT_MINUTES.saturating_sub(1))
        .div_euclid(SLOT_MINUTES)
        .saturating_mul(SLOT_MINUTES)
        .saturating_add(extend.1.saturating_mul(60));
    dates.sort_unstable();
    Hours {
        dates,
        span: guard_span(lo, hi),
    }
}

fn guard_span(lo: i64, hi: i64) -> (i64, i64) {
    let hi = if hi.saturating_sub(lo) < SLOT_MINUTES {
        lo.saturating_add(DEFAULT_SPAN_MINUTES)
    } else {
        hi
    };
    let (lo, hi) = (lo.max(0), hi.min(DAY_MINUTES));
    if hi.saturating_sub(lo) < SLOT_MINUTES {
        (hi.saturating_sub(DEFAULT_SPAN_MINUTES).max(0), hi)
    } else {
        (lo, hi)
    }
}

fn dates_between(first: Date, last: Date) -> Vec<Date> {
    let (first, last) = if last < first { (last, first) } else { (first, last) };
    let mut dates = vec![first];
    let mut day = first;
    while day < last {
        let Ok(next) = day.tomorrow() else { break };
        dates.push(next);
        day = next;
    }
    dates
}

/// Django's `SessionPositionDTO`: where a block sits in its column.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Position {
    pub(crate) index: usize,
    pub(crate) start_minutes: i64,
    pub(crate) duration_minutes: i64,
    pub(crate) lane_start: f64,
    pub(crate) lane_width: f64,
}

/// Django's `_position_sessions`: overlapping blocks split their column into equal lanes,
/// and each is clipped to the day's window. `items` are (start, end) in minutes along the
/// day, sorted by start.
#[must_use]
pub(crate) fn positions(items: &[(i64, i64)], day_minutes: i64) -> Vec<Position> {
    let mut groups: Vec<Vec<usize>> = Vec::new();
    let mut group_end: Option<i64> = None;
    for (index, (start, end)) in items.iter().enumerate() {
        match (group_end, groups.last_mut()) {
            (Some(open), Some(group)) if *start < open => {
                group.push(index);
                group_end = Some(open.max(*end));
            }
            _ => {
                groups.push(vec![index]);
                group_end = Some(*end);
            }
        }
    }
    let mut placed = Vec::new();
    for group in groups {
        let lanes = u32::try_from(group.len()).map_or(1.0, f64::from);
        let width = 100.0 / lanes;
        for (lane, index) in (0_u32..).zip(group) {
            let Some((start, end)) = items.get(index) else { continue };
            let visible_start = (*start).max(0);
            let visible_end = (*end).min(day_minutes);
            placed.push(Position {
                index,
                start_minutes: visible_start,
                duration_minutes: visible_end.saturating_sub(visible_start),
                lane_start: f64::from(lane) * width,
                lane_width: width,
            });
        }
    }
    placed
}

/// Django's `ConflictType`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ClashKind {
    SpaceOverlap,
    CapacityExceeded,
    FacilitatorOverlap,
}

/// Django's `ConflictDTO` before track attribution.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Clash {
    pub(crate) kind: ClashKind,
    pub(crate) subject_id: i64,
    pub(crate) subject_title: String,
    pub(crate) other_id: i64,
    pub(crate) other_title: String,
    pub(crate) capacity: i64,
    pub(crate) limit: i64,
    pub(crate) facilitator: String,
}

/// One facilitator of a session, as conflict detection reads them.
#[derive(Debug, Clone)]
pub(crate) struct Facilitator {
    pub(crate) id: i64,
    pub(crate) name: String,
    pub(crate) collective: bool,
}

/// Everything conflict detection reads about an event.
#[derive(Debug)]
pub(crate) struct Scene<'a> {
    pub(crate) items: &'a [Item],
    pub(crate) spaces: &'a [Space],
    pub(crate) facilitators: &'a HashMap<i64, Vec<Facilitator>>,
}

/// Keep the scene order within each room and facilitator, including items outside
/// the selected track. Two sessions with no shared resource need no overlap check.
#[derive(Default)]
struct Candidates<'a> {
    by_space: HashMap<i64, Vec<&'a Item>>,
    by_facilitator: HashMap<i64, Vec<&'a Item>>,
    capacities: HashMap<i64, i64>,
}

impl<'a> Candidates<'a> {
    fn new(scene: &Scene<'a>) -> Self {
        let mut index = Self::default();
        for space in scene.spaces {
            if let Some(capacity) = space.capacity {
                index.capacities.insert(space.id, capacity);
            }
        }
        for item in scene.items {
            if let Some(space_id) = item.space_id {
                index.by_space.entry(space_id).or_default().push(item);
            }
            if let Some(facilitators) = scene.facilitators.get(&item.session_id) {
                for facilitator in facilitators {
                    index.by_facilitator.entry(facilitator.id).or_default().push(item);
                }
            }
        }
        index
    }
}

/// Django's `ConflictDetectionService._conflicts`: check subjects against the whole event.
/// A clash between two subjects is reported once, from the lower session id.
#[must_use]
pub(crate) fn clashes(subjects: &[Item], scene: &Scene<'_>) -> Vec<Clash> {
    if subjects.is_empty() {
        return Vec::new();
    }
    let candidates = Candidates::new(scene);
    let subject_ids: HashSet<i64> = subjects.iter().map(|item| item.session_id).collect();
    subjects
        .iter()
        .flat_map(|item| detect(item, scene, &candidates))
        .filter(|clash| clash.other_id >= clash.subject_id || !subject_ids.contains(&clash.other_id))
        .collect()
}

fn clash(kind: ClashKind, item: &Item, other: &Item) -> Clash {
    Clash {
        kind,
        subject_id: item.session_id,
        subject_title: item.title.clone(),
        other_id: other.session_id,
        other_title: other.title.clone(),
        capacity: 0,
        limit: 0,
        facilitator: String::new(),
    }
}

fn detect(item: &Item, scene: &Scene<'_>, candidates: &Candidates<'_>) -> Vec<Clash> {
    let mut found: Vec<Clash> = Vec::new();
    // NOTE: sessions without a space share no room, so they cannot clash over one.
    if let Some(space_id) = item.space_id {
        found.extend(
            candidates
                .by_space
                .get(&space_id)
                .into_iter()
                .flatten()
                .copied()
                .filter(|other| other.session_id != item.session_id && item.overlaps(other))
                .map(|other| clash(ClashKind::SpaceOverlap, item, other)),
        );
        let capacity = candidates.capacities.get(&space_id).copied();
        if let Some(capacity) = capacity.filter(|capacity| *capacity < item.participants_limit) {
            found.push(Clash {
                capacity,
                limit: item.participants_limit,
                ..clash(ClashKind::CapacityExceeded, item, item)
            });
        }
    }
    let empty = Vec::new();
    let mine = scene.facilitators.get(&item.session_id).unwrap_or(&empty);
    // NOTE: a collective facilitator (a guild, the organizer crew) is not one person.
    for facilitator in mine.iter().filter(|facilitator| !facilitator.collective) {
        found.extend(
            candidates
                .by_facilitator
                .get(&facilitator.id)
                .into_iter()
                .flatten()
                .copied()
                .filter(|other| other.session_id != item.session_id && item.overlaps(other))
                .map(|other| Clash {
                    facilitator: facilitator.name.clone(),
                    ..clash(ClashKind::FacilitatorOverlap, item, other)
                }),
        );
    }
    found
}

/// Django's `conflicting_session_pks`: both ends of a clash are marked.
#[must_use]
pub(crate) fn clashing_ids(clashes: &[Clash]) -> HashSet<i64> {
    clashes
        .iter()
        .flat_map(|clash| [clash.subject_id, clash.other_id])
        .collect()
}

/// One time a facilitator offered: a part of a programme day, or an organizer's slot.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Offer {
    Part { day: Date, part: &'static str },
    Slot { start: Timestamp, end: Timestamp },
}

/// Django's `_honours_offer`: a part of a day is judged by when the session starts, a slot
/// by whether the whole session fits in the slots offered, back-to-back ones as one.
/// `placed` is the programme day and part the session starts in.
#[must_use]
pub(crate) fn honours_offer(item: &Item, placed: (Date, &str), offered: &[Offer]) -> bool {
    let in_part = offered
        .iter()
        .any(|offer| matches!(offer, Offer::Part { day, part } if *day == placed.0 && *part == placed.1));
    if in_part {
        return true;
    }
    let mut windows: Vec<(Timestamp, Timestamp)> = offered
        .iter()
        .filter_map(|offer| match offer {
            Offer::Slot { start, end } => Some((*start, *end)),
            Offer::Part { .. } => None,
        })
        .collect();
    windows.sort_unstable();
    let mut merged: Vec<(Timestamp, Timestamp)> = Vec::new();
    for (start, end) in windows {
        match merged.last_mut() {
            Some(last) if start <= last.1 => last.1 = last.1.max(end),
            _ => merged.push((start, end)),
        }
    }
    merged
        .iter()
        .any(|(start, end)| *start <= item.start && item.end <= *end)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn day(text: &str) -> Date {
        text.parse().expect("a test date")
    }

    fn at(text: &str) -> Timestamp {
        text.parse().expect("a test instant")
    }

    fn item(session_id: i64, space_id: Option<i64>, hours: (&str, &str)) -> Item {
        Item {
            session_id,
            title: format!("S{session_id}"),
            presenter: String::new(),
            minutes: 60,
            participants_limit: 5,
            confirmed: false,
            space_id,
            start: at(hours.0),
            end: at(hours.1),
        }
    }

    fn moment(date: &str, minutes: i64) -> Moment {
        Moment {
            date: day(date),
            minutes,
        }
    }

    #[test]
    fn hours_open_at_the_event_and_widen_for_what_is_placed() {
        let event = (moment("2030-05-01", 16 * 60), moment("2030-05-02", 22 * 60));
        let hours = opening_hours(event, &[(moment("2030-05-03", 8 * 60 + 30), 90)], (0, 0));
        assert_eq!(
            hours.dates,
            vec![day("2030-05-01"), day("2030-05-02"), day("2030-05-03")],
            "a placement on a later day adds the day"
        );
        assert_eq!(hours.span, (8 * 60, 22 * 60), "the span snaps outward to whole hours");
    }

    #[test]
    fn midnight_closes_the_day_and_extend_stays_inside_it() {
        let event = (moment("2030-05-01", 20 * 60), moment("2030-05-02", 0));
        let hours = opening_hours(event, &[], (1, 3));
        assert_eq!(hours.span, (19 * 60, DAY_MINUTES), "midnight reads as 24:00, clamped");
        let flat = opening_hours((moment("2030-05-01", 600), moment("2030-05-01", 600)), &[], (0, 0));
        assert_eq!(
            flat.span,
            (600, 600 + DEFAULT_SPAN_MINUTES),
            "an empty span gets a default"
        );
    }

    #[test]
    fn overlapping_blocks_share_lanes_and_clip_to_the_day() {
        let placed = positions(&[(-30, 60), (30, 90), (120, 180)], 150);
        let lanes: Vec<(i64, i64, f64)> = placed
            .iter()
            .map(|position| (position.start_minutes, position.duration_minutes, position.lane_width))
            .collect();
        assert_eq!(
            lanes,
            vec![(0, 60, 50.0), (30, 60, 50.0), (120, 30, 100.0)],
            "two overlapping blocks halve the column; the last is clipped at the day's end"
        );
    }

    #[test]
    fn a_clash_between_two_subjects_is_reported_once_and_capacity_from_the_room() {
        let items = vec![
            item(1, Some(10), ("2030-05-01T10:00:00Z", "2030-05-01T11:00:00Z")),
            item(2, Some(10), ("2030-05-01T10:30:00Z", "2030-05-01T11:30:00Z")),
            item(3, None, ("2030-05-01T10:00:00Z", "2030-05-01T11:00:00Z")),
            item(4, None, ("2030-05-01T10:00:00Z", "2030-05-01T11:00:00Z")),
        ];
        let spaces = vec![Space {
            id: 10,
            name: "Room".to_owned(),
            capacity: Some(4),
            parent_id: None,
            programme_order: 0,
        }];
        let facilitators = HashMap::new();
        let scene = Scene {
            items: &items,
            spaces: &spaces,
            facilitators: &facilitators,
        };
        let found: Vec<(ClashKind, i64, i64)> = clashes(&items, &scene)
            .iter()
            .map(|clash| (clash.kind, clash.subject_id, clash.other_id))
            .collect();
        assert_eq!(
            found,
            vec![
                (ClashKind::SpaceOverlap, 1, 2),
                (ClashKind::CapacityExceeded, 1, 1),
                (ClashKind::CapacityExceeded, 2, 2),
            ],
            "no-space sessions share no room"
        );
        let only_second = clashes(items.get(1..2).unwrap_or_default(), &scene);
        assert!(
            only_second
                .iter()
                .any(|clash| clash.kind == ClashKind::SpaceOverlap && clash.other_id == 1),
            "a clash with a session outside the subjects is kept from the subject's side"
        );
    }

    #[test]
    fn a_track_subject_keeps_clashes_in_scene_order_for_each_shared_resource() {
        let slot = ("2030-05-01T10:00:00Z", "2030-05-01T11:00:00Z");
        let subject = item(9, Some(10), slot);
        let items = vec![
            item(7, Some(10), slot),
            item(3, None, slot),
            subject.clone(),
            item(2, Some(10), slot),
            item(1, Some(10), ("2030-05-01T11:00:00Z", "2030-05-01T12:00:00Z")),
        ];
        let person = |id| Facilitator {
            id,
            name: format!("F{id}"),
            collective: false,
        };
        let facilitators = HashMap::from([
            (9, vec![person(8), person(6)]),
            (7, vec![person(6)]),
            (3, vec![person(6), person(8)]),
            (2, vec![person(8)]),
            (1, vec![person(8)]),
        ]);
        let scene = Scene {
            items: &items,
            spaces: &[],
            facilitators: &facilitators,
        };
        let found: Vec<_> = clashes(&[subject], &scene)
            .into_iter()
            .map(|clash| (clash.kind, clash.other_id, clash.facilitator))
            .collect();
        assert_eq!(
            found,
            vec![
                (ClashKind::SpaceOverlap, 7, String::new()),
                (ClashKind::SpaceOverlap, 2, String::new()),
                (ClashKind::FacilitatorOverlap, 3, "F8".to_owned()),
                (ClashKind::FacilitatorOverlap, 2, "F8".to_owned()),
                (ClashKind::FacilitatorOverlap, 7, "F6".to_owned()),
                (ClashKind::FacilitatorOverlap, 3, "F6".to_owned()),
            ]
        );
    }

    #[test]
    fn a_collective_facilitator_never_clashes() {
        let items = vec![
            item(1, Some(10), ("2030-05-01T10:00:00Z", "2030-05-01T11:00:00Z")),
            item(2, Some(11), ("2030-05-01T10:30:00Z", "2030-05-01T11:30:00Z")),
        ];
        let person = |collective| Facilitator {
            id: 7,
            name: "Rowan".to_owned(),
            collective,
        };
        for (collective, expected) in [(false, 1), (true, 0)] {
            let facilitators = HashMap::from([(1, vec![person(collective)]), (2, vec![person(collective)])]);
            let scene = Scene {
                items: &items,
                spaces: &[],
                facilitators: &facilitators,
            };
            assert_eq!(clashes(&items, &scene).len(), expected, "collective: {collective}");
        }
    }

    #[test]
    fn an_offer_is_honoured_by_its_part_or_by_slots_back_to_back() {
        let placed = item(1, None, ("2030-05-01T10:00:00Z", "2030-05-01T12:00:00Z"));
        let morning = Offer::Part {
            day: day("2030-05-01"),
            part: "morning",
        };
        assert!(
            honours_offer(&placed, (day("2030-05-01"), "morning"), std::slice::from_ref(&morning)),
            "same part"
        );
        assert!(
            !honours_offer(&placed, (day("2030-05-01"), "afternoon"), &[morning]),
            "other part"
        );
        let slots = [
            Offer::Slot {
                start: at("2030-05-01T09:00:00Z"),
                end: at("2030-05-01T11:00:00Z"),
            },
            Offer::Slot {
                start: at("2030-05-01T11:00:00Z"),
                end: at("2030-05-01T12:00:00Z"),
            },
        ];
        assert!(
            honours_offer(&placed, (day("2030-05-01"), "morning"), &slots),
            "merged slots"
        );
        assert!(
            !honours_offer(
                &placed,
                (day("2030-05-01"), "morning"),
                slots.get(..1).unwrap_or_default()
            ),
            "one slot is too short"
        );
    }

    #[test]
    fn a_branch_keeps_every_room_beneath_it() {
        let node = |id, parent_id, programme_order| Space {
            id,
            name: format!("N{id}"),
            capacity: None,
            parent_id,
            programme_order,
        };
        let nodes = vec![
            node(1, None, 0),
            node(2, Some(1), 5),
            node(3, Some(1), 1),
            node(4, None, 0),
        ];
        let walked = walk(&nodes);
        let rooms: Vec<i64> = leaves(&walked).iter().map(|space| space.id).collect();
        assert_eq!(rooms, vec![4, 3, 2], "leaves in programme order, then name");
        let kept = within_selected(&walked, &HashSet::from([1]));
        assert_eq!(kept, HashSet::from([1, 2, 3]), "the branch and its rooms");
    }
}
