//! Django's enrollment rules, IO-free: the window policy (`mills/enrollment_windows.py`),
//! the moves the enroll page offers each person and who a submit skips
//! (`mills/enrollment_member_options.py`), the seat routing of a desired-state submit
//! (`MemberEnrollmentService._route`), and the waiting-list walk (`specs/enrollment.py`).
//! The handler reads the rows, takes the write lock and calls these; the differential
//! tests below replay the cases exported from the Python functions.

use std::collections::HashMap;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Window {
    pub id: i64,
    pub percentage_slots: i64,
    pub max_waitlist_sessions: i64,
    pub restrict_to_configured_users: bool,
    pub allow_anonymous_enrollment: bool,
}

/// Django's `seat_cap`: a window's share of the limit, rounded up.
pub fn seat_cap(participants_limit: i64, percentage_slots: i64) -> i64 {
    (participants_limit * percentage_slots + 99) / 100
}

#[derive(Debug, Clone, Default)]
pub struct Policy {
    pub windows: Vec<Window>,
}

impl Policy {
    pub fn for_actor(windows: &[Window], is_configured_user: bool) -> Self {
        let windows =
            windows.iter().filter(|window| is_configured_user || !window.restrict_to_configured_users).cloned().collect();
        Self { windows }
    }

    pub fn for_guest(windows: &[Window]) -> Self {
        Self::for_actor(windows, false)
    }

    pub fn for_anonymous(windows: &[Window]) -> Self {
        let windows = Self::for_guest(windows).windows.into_iter().filter(|window| window.allow_anonymous_enrollment);
        Self { windows: windows.collect() }
    }

    pub fn can_enroll(&self) -> bool {
        !self.windows.is_empty()
    }

    /// The most liberal share, a window open to everyone winning a tie; the first such on equal rank.
    pub fn seating_window(&self) -> Option<&Window> {
        let rank = |window: &Window| (window.percentage_slots, !window.restrict_to_configured_users);
        self.windows.iter().fold(None, |best: Option<&Window>, window| match best {
            Some(best) if rank(best) >= rank(window) => Some(best),
            _ => Some(window),
        })
    }

    pub fn percentage_slots(&self) -> i64 {
        self.seating_window().map_or(0, |window| window.percentage_slots)
    }

    pub fn max_waitlist_sessions(&self) -> i64 {
        self.windows.iter().map(|window| window.max_waitlist_sessions).max().unwrap_or(0)
    }

    pub fn requires_slot_allowance(&self) -> bool {
        self.seating_window().is_some_and(|window| window.restrict_to_configured_users)
    }

    pub fn effective_participants_limit(&self, participants_limit: i64) -> i64 {
        if self.windows.is_empty() {
            return 0;
        }
        seat_cap(participants_limit, self.percentage_slots())
    }

    pub fn is_full(&self, participants_limit: i64, enrolled_count: i64) -> bool {
        !self.windows.is_empty() && enrolled_count >= self.effective_participants_limit(participants_limit)
    }

    pub fn available_slots(&self, participants_limit: i64, enrolled_count: i64) -> i64 {
        (self.effective_participants_limit(participants_limit) - enrolled_count).max(0)
    }
}

pub fn restricts_everyone(windows: &[Window]) -> bool {
    !windows.is_empty() && !Policy::for_guest(windows).can_enroll()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Choice {
    Enroll,
    Waitlist,
    Cancel,
}

impl Choice {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "enroll" => Some(Self::Enroll),
            "waitlist" => Some(Self::Waitlist),
            "cancel" => Some(Self::Cancel),
            _ => None,
        }
    }

    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Enroll => "enroll",
            Self::Waitlist => "waitlist",
            Self::Cancel => "cancel",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Help {
    None,
    TimeConflict,
    EmailRequired,
    AccessRequired,
    NoOptions,
    WithdrawReleases,
    OwnEnrollment,
    ReleasedIfUnclaimed,
    SessionHost,
}

/// What one person's row offers: the moves (Django's non-empty option values) and the hint.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Field {
    pub choices: Vec<Choice>,
    pub help: Help,
}

pub struct PersonFacts<'a> {
    pub status: Option<&'a str>,
    pub is_host: bool,
    pub is_member: bool,
    pub needs_accept: bool,
    pub member_can_enroll: bool,
    pub has_conflict: bool,
    pub has_email: bool,
    pub can_enroll: bool,
    pub can_join_wl: bool,
    pub restricted_out: bool,
}

/// Django's `person_field`, with the option labels left to the page.
pub fn person_field(facts: &PersonFacts<'_>) -> Field {
    use Choice::{Cancel, Enroll, Waitlist};
    let when = |choice: Choice, keep: bool| keep.then_some(choice);
    let fresh = |facts: &PersonFacts<'_>| -> (Vec<Choice>, Help) {
        let wait = when(Waitlist, facts.can_join_wl);
        if facts.has_conflict {
            return (wait.into_iter().collect(), Help::TimeConflict);
        }
        ([when(Enroll, facts.can_enroll), wait].into_iter().flatten().collect(), Help::None)
    };
    let (mut choices, mut help) = if facts.needs_accept {
        match facts.status {
            Some("offered") => (vec![Cancel], Help::WithdrawReleases),
            Some(_) => (vec![], Help::OwnEnrollment),
            None if facts.has_conflict => (vec![], Help::TimeConflict),
            None if !facts.can_enroll => (vec![], Help::None),
            None if !facts.member_can_enroll => (vec![], Help::AccessRequired),
            None => (vec![Enroll], Help::ReleasedIfUnclaimed),
        }
    } else if facts.is_member {
        match facts.status {
            Some(_) => (vec![], Help::OwnEnrollment),
            None if !facts.member_can_enroll => (vec![], Help::AccessRequired),
            None => fresh(facts),
        }
    } else {
        let own = match facts.status {
            Some("confirmed") => ([Some(Cancel), when(Waitlist, facts.can_join_wl)].into_iter().flatten().collect(), Help::None),
            Some("waiting") => ([Some(Cancel), when(Enroll, facts.can_enroll)].into_iter().flatten().collect(), Help::None),
            Some("offered") => (vec![Cancel], Help::None),
            _ => fresh(facts),
        };
        if own.0.is_empty() && !facts.has_conflict {
            if !facts.restricted_out {
                (vec![], Help::NoOptions)
            } else if !facts.has_email {
                (vec![], Help::EmailRequired)
            } else {
                (vec![], Help::AccessRequired)
            }
        } else {
            own
        }
    };
    if facts.is_host {
        choices.retain(|choice| *choice == Cancel);
        if facts.status.is_none() {
            help = Help::SessionHost;
        }
    }
    Field { choices, help }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Skip {
    SessionHost,
    NotAvailable,
    TimeConflict,
    ManagesOwn,
}

/// Django's `skip_reason`: why a submit leaves this person where they are.
pub fn skip_reason(is_host: bool, shadowbanned: bool, conflicted: bool, choice: Choice, holds_row: bool, needs_accept: bool) -> Option<Skip> {
    if is_host {
        return Some(Skip::SessionHost);
    }
    if shadowbanned {
        return Some(Skip::NotAvailable);
    }
    if choice == Choice::Enroll && conflicted {
        return Some(Skip::TimeConflict);
    }
    (needs_accept && holds_row).then_some(Skip::ManagesOwn)
}

/// Django's `_route`: seats first in household order, the rest to the waiting list.
pub fn route(available: i64, wants_in: &[(i64, &[Choice])]) -> Vec<(i64, Choice)> {
    let mut available = available;
    let mut routed = Vec::new();
    for (user_id, choices) in wants_in {
        let choice = if available > 0 && choices.contains(&Choice::Enroll) {
            Choice::Enroll
        } else if choices.contains(&Choice::Waitlist) {
            Choice::Waitlist
        } else {
            continue;
        };
        if choice == Choice::Enroll {
            available -= 1;
        }
        routed.push((*user_id, choice));
    }
    routed
}

#[derive(Debug, Clone)]
pub struct Waiter {
    pub participation_id: i64,
    pub user_id: i64,
    pub party_id: Option<i64>,
    pub sponsor_id: Option<i64>,
    pub recipient_user_id: i64,
    pub has_conflict: bool,
    pub holds_event_seat: bool,
    pub owner_slots_remaining: i64,
}

/// Django's `select_promotable_parties`: strict FIFO by party, whole parties only, a party
/// with nobody eligible or no passes left skipped, the first that does not fit stopping the walk.
pub fn select_promotable_parties<'a>(
    seats_left: i64,
    waiting: &'a [Waiter],
    host_ids: &[i64],
    shadowbanned: &[i64],
) -> Vec<Vec<&'a Waiter>> {
    let mut parties: Vec<Vec<&Waiter>> = Vec::new();
    let mut index: HashMap<(bool, i64), usize> = HashMap::new();
    let mut slots: HashMap<i64, i64> = HashMap::new();
    for waiter in waiting {
        let key = match waiter.party_id {
            Some(party) => (true, party),
            None => (false, waiter.sponsor_id.unwrap_or(waiter.user_id)),
        };
        let at = *index.entry(key).or_insert_with(|| {
            parties.push(Vec::new());
            parties.len() - 1
        });
        parties[at].push(waiter);
        slots.entry(waiter.recipient_user_id).or_insert(waiter.owner_slots_remaining);
    }
    let mut seats = seats_left;
    let mut selected = Vec::new();
    for party in parties {
        let eligible: Vec<&Waiter> = party
            .into_iter()
            .filter(|w| !host_ids.contains(&w.user_id) && !w.has_conflict && !shadowbanned.contains(&w.user_id))
            .collect();
        if eligible.is_empty() {
            continue;
        }
        let mut needed: Vec<(i64, i64)> = Vec::new();
        for waiter in &eligible {
            let cost = i64::from(!waiter.holds_event_seat);
            match needed.iter_mut().find(|(owner, _)| *owner == waiter.recipient_user_id) {
                Some((_, count)) => *count += cost,
                None => needed.push((waiter.recipient_user_id, cost)),
            }
        }
        let short: Vec<i64> = needed.iter().filter(|(owner, n)| *n > slots[owner]).map(|(owner, _)| *owner).collect();
        if !short.is_empty() {
            if short.iter().all(|owner| slots[owner] <= 0) {
                continue;
            }
            break;
        }
        if eligible.len() as i64 > seats {
            break;
        }
        seats -= eligible.len() as i64;
        for (owner, count) in needed {
            *slots.get_mut(&owner).expect("every owner has a slot entry") -= count;
        }
        selected.push(eligible);
    }
    selected
}

#[cfg(test)]
mod differential {
    //! Replays `experiment/packages/core/test/fixtures/differential/*.json`, the cases
    //! `experiment/evals/differential/export_cases.py` drew from the Python rules.

    use super::*;
    use serde_json::Value;

    fn cases(name: &str) -> Vec<Value> {
        let path = format!(
            "{}/../experiment/packages/core/test/fixtures/differential/{name}.json",
            env!("CARGO_MANIFEST_DIR")
        );
        let file: Value = serde_json::from_str(&std::fs::read_to_string(&path).expect("fixture exists")).expect("json");
        file["cases"].as_array().expect("cases").clone()
    }

    fn windows(input: &Value) -> Vec<Window> {
        input["windows"]
            .as_array()
            .expect("windows")
            .iter()
            .map(|w| Window {
                id: w["pk"].as_i64().unwrap(),
                percentage_slots: w["percentageSlots"].as_i64().unwrap(),
                max_waitlist_sessions: w["maxWaitlistSessions"].as_i64().unwrap(),
                restrict_to_configured_users: w["restrictToConfiguredUsers"].as_bool().unwrap(),
                allow_anonymous_enrollment: w["allowAnonymousEnrollment"].as_bool().unwrap(),
            })
            .collect()
    }

    fn report(name: &str, total: usize, mismatches: &[String]) {
        eprintln!("{name}: {total} cases, {} mismatches", mismatches.len());
        assert!(mismatches.is_empty(), "{name} mismatches:\n{}", mismatches.join("\n"));
    }

    #[test]
    fn enrollment_policy() {
        let all = cases("enrollment_policy");
        let mut bad = Vec::new();
        for case in &all {
            let input = &case["input"];
            let listed = windows(input);
            let limit = input["participantsLimit"].as_i64().unwrap();
            let enrolled = input["enrolledCount"].as_i64().unwrap();
            let configured = input["isConfiguredUser"].as_bool().unwrap();
            let shape = |policy: Policy| {
                serde_json::json!({
                    "availableSlots": policy.available_slots(limit, enrolled),
                    "canEnroll": policy.can_enroll(),
                    "effectiveParticipantsLimit": policy.effective_participants_limit(limit),
                    "isFull": policy.is_full(limit, enrolled),
                    "maxWaitlistSessions": policy.max_waitlist_sessions(),
                    "percentageSlots": policy.percentage_slots(),
                    "requiresSlotAllowance": policy.requires_slot_allowance(),
                    "seatingWindowId": policy.seating_window().map(|w| w.id),
                    "windowIds": policy.windows.iter().map(|w| w.id).collect::<Vec<_>>(),
                })
            };
            let got = serde_json::json!({
                "forActor": shape(Policy::for_actor(&listed, configured)),
                "forAnonymous": shape(Policy::for_anonymous(&listed)),
                "forGuest": shape(Policy::for_guest(&listed)),
                "restrictsEveryone": restricts_everyone(&listed),
            });
            if got != case["output"] {
                bad.push(format!("{input}\n  want {}\n  got  {got}", case["output"]));
            }
        }
        report("enrollment_policy", all.len(), &bad);
    }

    #[test]
    fn person_field_cases() {
        let all = cases("person_field");
        let mut bad = Vec::new();
        for case in &all {
            let i = &case["input"];
            let flag = |key: &str| i[key].as_bool().unwrap();
            let field = person_field(&PersonFacts {
                status: i["status"].as_str(),
                is_host: flag("isHost"),
                is_member: flag("isMember"),
                needs_accept: flag("needsAccept"),
                member_can_enroll: flag("memberCanEnroll"),
                has_conflict: flag("hasConflict"),
                has_email: flag("hasEmail"),
                can_enroll: flag("canEnroll"),
                can_join_wl: flag("canJoinWl"),
                restricted_out: flag("restrictedOut"),
            });
            let got = serde_json::json!({
                "choices": field.choices.iter().map(|c| c.as_str()).collect::<Vec<_>>(),
                "sessionHost": field.help == Help::SessionHost,
            });
            if got != case["output"] {
                bad.push(format!("{i}\n  want {}\n  got  {got}", case["output"]));
            }
        }
        report("person_field", all.len(), &bad);
    }

    #[test]
    fn select_promotable_parties_cases() {
        let all = cases("select_promotable_parties");
        let mut bad = Vec::new();
        for case in &all {
            let i = &case["input"];
            let ids = |key: &str| i[key].as_array().unwrap().iter().map(|v| v.as_i64().unwrap()).collect::<Vec<_>>();
            let waiting: Vec<Waiter> = i["waiting"]
                .as_array()
                .unwrap()
                .iter()
                .map(|w| Waiter {
                    participation_id: w["participationId"].as_i64().unwrap(),
                    user_id: w["userId"].as_i64().unwrap(),
                    party_id: w["partyId"].as_i64(),
                    sponsor_id: w["sponsorId"].as_i64(),
                    recipient_user_id: w["recipientUserId"].as_i64().unwrap(),
                    has_conflict: w["hasConflict"].as_bool().unwrap(),
                    holds_event_seat: w["holdsEventSeat"].as_bool().unwrap(),
                    owner_slots_remaining: w["ownerSlotsRemaining"].as_i64().unwrap(),
                })
                .collect();
            let parties =
                select_promotable_parties(i["availableSeats"].as_i64().unwrap(), &waiting, &ids("hostIds"), &ids("shadowbannedUserIds"));
            let got = serde_json::json!(parties
                .iter()
                .map(|party| party.iter().map(|w| w.participation_id).collect::<Vec<_>>())
                .collect::<Vec<_>>());
            if got != case["output"] {
                bad.push(format!("{i}\n  want {}\n  got  {got}", case["output"]));
            }
        }
        report("select_promotable_parties", all.len(), &bad);
    }
}
