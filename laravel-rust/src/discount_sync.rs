//! Django's `DiscountsService.apply_from_agenda`: facilitators with program placed in the agenda
//! become program creators and get the percent of the first discount rule they reach; creators
//! left without program go back to "none" and lose what the rules gave them. Hand-assigned
//! discounts, and accreditations someone chose (guest, honorary, standard), stay as they are.

use std::collections::BTreeMap;

use laravel::db;
use laravel::time::Timestamp;

use crate::http::context::parse_stored;
use crate::stamp::Stamp;
use crate::write;

const NONE: &str = "none";
const CREATOR: &str = "creator";

/// One discount rule, in Django's `("order", "pk")` order.
#[derive(Debug, Clone, PartialEq, db::FromRow)]
pub(crate) struct Rule {
    pub(crate) id: i64,
    pub(crate) method: String,
    pub(crate) quantity: i64,
    pub(crate) percent: f64,
    pub(crate) order: i64,
}

/// A facilitator's placed program: Django's `FacilitatorScheduleRow`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct Load {
    pub(crate) session_count: i64,
    pub(crate) minutes: i64,
}

/// The discount a facilitator holds now, if any.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Held {
    pub(crate) id: i64,
    pub(crate) from_rules: bool,
}

/// What the sync decided for one facilitator, before anything is written.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Change {
    pub(crate) facilitator_id: i64,
    pub(crate) accreditation_from: String,
    pub(crate) accreditation_to: String,
    /// The rule's percent, onto the held rule discount (`Some(id)`) or a new one (`None`).
    pub(crate) write: Option<(Option<i64>, f64)>,
    pub(crate) withdraw: Option<i64>,
}

impl Change {
    fn moved(&self) -> bool {
        self.accreditation_to != self.accreditation_from
    }
}

/// The counts the panel reports after a sync.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct Synced {
    pub(crate) marked: usize,
    pub(crate) unmarked: usize,
    pub(crate) set: usize,
    pub(crate) cleared: usize,
}

/// Started hours (1 h 50 min is two), or program points.
fn measure(rule: &Rule, load: Load) -> i64 {
    if rule.method == "session_count" {
        load.session_count
    } else {
        load.minutes.saturating_add(59).div_euclid(60)
    }
}

/// Django's `_plan` for one facilitator.
pub(crate) fn plan(
    (facilitator_id, current): (i64, &str),
    load: Option<Load>,
    held: Option<Held>,
    rules: &[Rule],
) -> Change {
    let target = match (load.is_some(), current) {
        (true, NONE) => CREATOR,
        (false, CREATOR) => NONE,
        _ => current,
    };
    let rule = load
        .filter(|_| target == CREATOR)
        .and_then(|load| rules.iter().find(|rule| measure(rule, load) >= rule.quantity))
        // NOTE: a 0% rule still shadows the rules below it; it just gives nothing.
        .filter(|rule| rule.percent != 0.0);
    let mut change = Change {
        facilitator_id,
        accreditation_from: current.to_owned(),
        accreditation_to: target.to_owned(),
        write: None,
        withdraw: None,
    };
    match (rule, held) {
        (Some(rule), None) => change.write = Some((None, rule.percent)),
        (Some(rule), Some(held)) if held.from_rules => change.write = Some((Some(held.id), rule.percent)),
        (None, Some(held)) if held.from_rules => change.withdraw = Some(held.id),
        _ => {}
    }
    change
}

fn tally(changes: &[Change]) -> Synced {
    let moved_to = |target: &str| {
        changes
            .iter()
            .filter(|change| change.moved() && change.accreditation_to == target)
            .count()
    };
    Synced {
        marked: moved_to(CREATOR),
        unmarked: moved_to(NONE),
        set: changes.iter().filter(|change| change.write.is_some()).count(),
        cleared: changes.iter().filter(|change| change.withdraw.is_some()).count(),
    }
}

#[derive(db::FromRow)]
struct Placed {
    session_id: i64,
    facilitator_id: i64,
    start_time: Stamp,
    end_time: Stamp,
}

/// Django's `list_facilitator_schedule`: a co-run session's length splits between everyone on
/// it; minutes are rounded half to even, as Python's `round`.
fn loads(placed: &[Placed]) -> BTreeMap<i64, Load> {
    let mut shares: BTreeMap<i64, i128> = BTreeMap::new();
    for row in placed {
        let share = shares.entry(row.session_id).or_default();
        *share = share.saturating_add(1);
    }
    let mut totals: BTreeMap<i64, (i64, Minutes)> = BTreeMap::new();
    for row in placed {
        let seconds = match (parse_stored(&row.start_time), parse_stored(&row.end_time)) {
            (Some(start), Some(end)) => end.as_second().saturating_sub(start.as_second()),
            _ => 0,
        };
        let share = shares.get(&row.session_id).copied().unwrap_or(1);
        let total = totals.entry(row.facilitator_id).or_insert((0, Minutes::ZERO));
        total.0 = total.0.saturating_add(1);
        total.1 = total.1.plus(i128::from(seconds), share.saturating_mul(60));
    }
    totals
        .into_iter()
        .map(|(facilitator_id, (session_count, minutes))| {
            (
                facilitator_id,
                Load {
                    session_count,
                    minutes: minutes.rounded(),
                },
            )
        })
        .collect()
}

/// Minutes as an exact fraction, so the sum rounds as Django's float sum does whenever the float
/// is exact, and correctly where it is not.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Minutes {
    numerator: i128,
    denominator: i128,
}

impl Minutes {
    const ZERO: Self = Self {
        numerator: 0,
        denominator: 1,
    };

    fn plus(self, numerator: i128, denominator: i128) -> Self {
        let sum = (|| {
            let numerator = self
                .numerator
                .checked_mul(denominator)?
                .checked_add(numerator.checked_mul(self.denominator)?)?;
            let denominator = self.denominator.checked_mul(denominator)?;
            let common = gcd(numerator, denominator);
            Some(Self {
                numerator: numerator.checked_div(common)?,
                denominator: denominator.checked_div(common)?,
            })
        })();
        sum.unwrap_or(self)
    }

    /// Python's `round`: half to even.
    fn rounded(self) -> i64 {
        let rounded = (|| {
            let whole = self.numerator.checked_div_euclid(self.denominator)?;
            let twice = self.numerator.checked_rem_euclid(self.denominator)?.checked_mul(2)?;
            let up = twice > self.denominator || (twice == self.denominator && whole.checked_rem(2)? != 0);
            i64::try_from(if up { whole.checked_add(1)? } else { whole }).ok()
        })();
        rounded.unwrap_or(i64::MAX)
    }
}

fn gcd(left: i128, right: i128) -> i128 {
    let (mut left, mut right) = (left.saturating_abs(), right.saturating_abs());
    while let Some(rest) = left.checked_rem(right) {
        left = right;
        right = rest;
    }
    left.max(1)
}

/// The event's rules, first match first.
///
/// # Errors
///
/// Returns the database's error.
pub(crate) async fn rules(event_id: i64) -> laravel::Result<Vec<Rule>> {
    db::query!(
        "SELECT id, method, quantity, CAST(percent AS DOUBLE PRECISION) AS percent, \"order\" AS \"order\"
           FROM discount_rule WHERE event_id = {event_id} ORDER BY \"order\", id"
    )
    .select_as()
    .await
}

#[derive(db::FromRow)]
struct Roster {
    id: i64,
    accreditation_type: String,
    discount_id: Option<i64>,
    from_rules: Option<bool>,
}

/// Applies the agenda to the event's facilitators and discounts in one transaction.
///
/// # Errors
///
/// Returns the database's error; nothing is written then.
pub(crate) async fn apply_from_agenda(event_id: i64, user_id: i64, now: Timestamp) -> laravel::Result<Synced> {
    let at = crate::http::context::stored(now);
    write::transaction(async |tx| {
        let rules: Vec<Rule> = db::query!(
            tx,
            "SELECT id, method, quantity, CAST(percent AS DOUBLE PRECISION) AS percent, \"order\" AS \"order\"
               FROM discount_rule WHERE event_id = {event_id} ORDER BY \"order\", id"
        )
        .select_as()
        .await?;
        let placed: Vec<Placed> = db::query!(
            tx,
            "SELECT a.session_id AS session_id, sf.facilitator_id AS facilitator_id,
                    a.start_time AS start_time, a.end_time AS end_time
               FROM agenda_item a
               JOIN session s ON s.id = a.session_id
               JOIN session_facilitators sf ON sf.session_id = s.id
              WHERE s.event_id = {event_id} AND s.deleted_at IS NULL"
        )
        .select_as()
        .await?;
        let loads = loads(&placed);
        let roster: Vec<Roster> = db::query!(
            tx,
            "SELECT f.id AS id, f.accreditation_type AS accreditation_type, d.id AS discount_id,
                    d.from_rules AS from_rules
               FROM facilitator f
               LEFT JOIN discount d ON d.facilitator_id = f.id AND d.event_id = {event_id} AND d.deleted_at IS NULL
              WHERE f.event_id = {event_id} AND f.deleted_at IS NULL
              ORDER BY f.id"
        )
        .select_as()
        .await?;
        let changes: Vec<Change> = roster
            .iter()
            .map(|row| {
                let held = row.discount_id.map(|id| Held {
                    id,
                    from_rules: row.from_rules.unwrap_or(false),
                });
                plan(
                    (row.id, &row.accreditation_type),
                    loads.get(&row.id).copied(),
                    held,
                    &rules,
                )
            })
            .collect();
        for change in &changes {
            record(tx, change, event_id, user_id, &at).await?;
        }
        let synced = tally(&changes);
        tracing::info!(
            event_id,
            user_id,
            marked = synced.marked,
            unmarked = synced.unmarked,
            set = synced.set,
            cleared = synced.cleared,
            "discounts synced with the agenda"
        );
        Ok(synced)
    })
    .await
}

/// Writes one facilitator's change: the accreditation move with its change log, then the discount.
async fn record(
    tx: &mut db::AnyTransaction<'_>,
    change: &Change,
    event_id: i64,
    user_id: i64,
    at: &Stamp,
) -> laravel::Result<()> {
    if change.moved() {
        let (facilitator_id, to) = (change.facilitator_id, change.accreditation_to.as_str());
        db::query!(
            tx,
            "UPDATE facilitator SET accreditation_type = {to} WHERE id = {facilitator_id} AND event_id = {event_id}"
        )
        .update()
        .await?;
        let log = serde_json::json!([{
            "field": "accreditation_type",
            "field_id": null,
            "old": change.accreditation_from,
            "new": to,
        }])
        .to_string();
        let log = crate::dialect::JsonText(&log);
        db::query!(
            tx,
            "INSERT INTO facilitator_change_log (changes, creation_time, event_id, facilitator_id, user_id)
             VALUES ({log}, {at}, {event_id}, {facilitator_id}, {user_id})"
        )
        .insert()
        .await?;
    }
    let facilitator_id = change.facilitator_id;
    match (change.write, change.withdraw) {
        (Some((None, percent)), _) => {
            db::query!(
                tx,
                "INSERT INTO discount (deleted_at, kind, value, note, creation_time, modification_time,
                     event_id, facilitator_id, from_rules)
                 VALUES (NULL, 'percent', CAST({percent} AS NUMERIC), '', {at}, {at}, {event_id}, {facilitator_id}, TRUE)"
            )
            .insert()
            .await?;
        }
        (Some((Some(discount_id), percent)), _) => {
            db::query!(
                tx,
                "UPDATE discount SET kind = 'percent', value = CAST({percent} AS NUMERIC), note = '', from_rules = TRUE,
                        modification_time = {at}
                  WHERE id = {discount_id} AND event_id = {event_id} AND deleted_at IS NULL"
            )
            .update()
            .await?;
        }
        (None, Some(discount_id)) => {
            db::query!(
                tx,
                "UPDATE discount SET deleted_at = {at}
                  WHERE id = {discount_id} AND event_id = {event_id} AND deleted_at IS NULL"
            )
            .update()
            .await?;
        }
        (None, None) => {}
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rule(method: &str, quantity: i64, percent: f64) -> Rule {
        Rule {
            id: quantity,
            method: method.to_owned(),
            quantity,
            percent,
            order: 0,
        }
    }

    #[test]
    fn started_hours_round_up_and_the_first_rule_reached_wins() {
        let rules = [rule("started_hours", 4, 50.0), rule("started_hours", 2, 20.0)];
        let load = Load {
            session_count: 1,
            minutes: 110,
        };
        let change = plan((1, "none"), Some(load), None, &rules);
        assert_eq!(
            (change.accreditation_to.as_str(), change.write),
            ("creator", Some((None, 20.0)))
        );
    }

    #[test]
    fn a_zero_rule_shadows_the_rules_below_it() {
        let rules = [rule("session_count", 1, 0.0), rule("session_count", 1, 30.0)];
        let load = Load {
            session_count: 3,
            minutes: 0,
        };
        let change = plan((1, "creator"), Some(load), None, &rules);
        assert_eq!(change.write, None);
    }

    #[test]
    fn hand_set_discounts_and_chosen_accreditations_stay() {
        let rules = [rule("session_count", 1, 30.0)];
        let load = Some(Load {
            session_count: 1,
            minutes: 60,
        });
        let hand = Some(Held {
            id: 9,
            from_rules: false,
        });
        let kept = plan((1, "guest"), load, hand, &rules);
        assert_eq!(
            (kept.accreditation_to.as_str(), kept.write, kept.withdraw),
            ("guest", None, None)
        );
        let gone = plan(
            (2, "creator"),
            None,
            Some(Held {
                id: 7,
                from_rules: true,
            }),
            &rules,
        );
        assert_eq!((gone.accreditation_to.as_str(), gone.withdraw), ("none", Some(7)));
    }

    #[test]
    fn shared_minutes_add_exactly_and_round_half_to_even() {
        let thirds = Minutes::ZERO.plus(30, 180).plus(30, 180).plus(30, 180);
        assert_eq!(thirds.rounded(), 0);
        let half = Minutes::ZERO.plus(90, 120);
        assert_eq!(half.rounded(), 1);
        let one_and_half = Minutes::ZERO.plus(90, 60);
        assert_eq!(one_and_half.rounded(), 2);
        let two_and_half = Minutes::ZERO.plus(150, 60);
        assert_eq!(two_and_half.rounded(), 2);
        let co_run = Minutes::ZERO.plus(3600, 120).plus(5400, 180);
        assert_eq!(co_run.rounded(), 60);
    }
}
