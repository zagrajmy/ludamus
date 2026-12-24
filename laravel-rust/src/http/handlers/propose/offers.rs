//! The parts of a programme day a proposer can offer, from the event's settings or its slots.

use laravel::db;
use laravel::time::civil::Date;
use laravel::time::tz::TimeZone;
use laravel::time::{SignedDuration, Timestamp};

use crate::dates;
use crate::http::context::{Context, parse_stored};
use crate::stamp::Stamp;

pub(super) const PROGRAMME_DAY_STARTS_AT_HOUR: i64 = 6;

pub(crate) const DAY_PARTS: [(&str, &str, i8, i8); 4] = [
    ("morning", "Morning", 6, 12),
    ("afternoon", "Afternoon", 12, 18),
    ("evening", "Evening", 18, 24),
    ("night", "Night", 24, 30),
];

/// One time a proposer can offer: a part of a programme day, or one of the event's slots.
pub(crate) struct Offer {
    pub(crate) day: Date,
    pub(crate) value: String,
    pub(crate) label: String,
    pub(crate) slot: Option<i64>,
    pub(crate) part: Option<&'static str>,
}

pub(crate) fn programme_day(at: Timestamp, zone: &TimeZone) -> Date {
    at.saturating_sub(SignedDuration::from_hours(PROGRAMME_DAY_STARTS_AT_HOUR))
        .unwrap_or(at)
        .to_zoned_datetime(zone.clone())
        .date()
}

pub(crate) fn part_window(day: Date, opens: i8, closes: i8, zone: &TimeZone) -> Option<(Timestamp, Timestamp)> {
    let at = |hour: i8| -> Option<Timestamp> {
        let (day, hour) = if hour >= 24 {
            (day.tomorrow().ok()?, hour.saturating_sub(24))
        } else {
            (day, hour)
        };
        day.at(hour, 0, 0, 0)
            .to_zoned_datetime(zone.clone())
            .ok()
            .map(|zoned| zoned.timestamp())
    };
    Some((at(opens)?, at(closes)?))
}

/// Django's `offered_times`: the event's slots where it lists any, else the parts of each
/// programme day its hours reach.
pub(crate) async fn offers(
    event_id: i64,
    (starts, ends): (&Stamp, &Stamp),
    context: &Context,
) -> laravel::Result<Vec<Offer>> {
    #[derive(db::FromRow)]
    struct Slot {
        id: i64,
        start_time: Stamp,
        end_time: Stamp,
    }
    let slots: Vec<Slot> = db::query!(
        "SELECT id, start_time, end_time FROM time_slot WHERE event_id = {event_id} ORDER BY start_time, end_time"
    )
    .select_as()
    .await?;
    let zone = &context.zone;
    if !slots.is_empty() {
        return Ok(slots
            .into_iter()
            .filter_map(|slot| {
                let (start, end) = (parse_stored(&slot.start_time)?, parse_stored(&slot.end_time)?);
                let (start_local, end_local) = (
                    start.to_zoned_datetime(zone.clone()),
                    end.to_zoned_datetime(zone.clone()),
                );
                Some(Offer {
                    day: programme_day(start, zone),
                    value: format!("slot:{}", slot.id),
                    label: format!(
                        "{}–{}",
                        dates::render(context.locale, &start_local, "H:i"),
                        dates::render(context.locale, &end_local, "H:i")
                    ),
                    slot: Some(slot.id),
                    part: None,
                })
            })
            .collect());
    }
    let (Some(start), Some(end)) = (parse_stored(starts), parse_stored(ends)) else {
        return Ok(Vec::new());
    };
    if end <= start {
        return Ok(Vec::new());
    }
    let (first, last) = (programme_day(start, zone), programme_day(end, zone));
    let mut offered = Vec::new();
    let mut day = first;
    while day <= last {
        for (part, label, opens, closes) in DAY_PARTS {
            if let Some((opens, closes)) = part_window(day, opens, closes, zone)
                && start < closes
                && opens < end
            {
                offered.push(Offer {
                    day,
                    value: format!("{day}:{part}"),
                    label: context.locale.t(label),
                    slot: None,
                    part: Some(part),
                });
            }
        }
        let Ok(next) = day.tomorrow() else { break };
        day = next;
    }
    Ok(offered)
}
