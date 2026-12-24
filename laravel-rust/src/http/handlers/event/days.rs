//! How the programme splits into days and hours.

use std::collections::{BTreeMap, HashMap};

use laravel::time::civil::Date;
use laravel::time::{SignedDuration, Timestamp, ZonedDateTime};
use serde::Serialize;
use ts_rs::TS;

use crate::dates;
use crate::http::context::Context;
use crate::http::handlers::event::cards::Card;

/// Django's `PROGRAMME_DAY_STARTS_AT_HOUR`: a night session belongs to the evening before.
pub(super) const DAY_TURNOVER_HOURS: i8 = 6;

/// One session as it sits on one programme day, clipped to it.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(super) struct Tile {
    pub(super) day: usize,
    pub(super) start: i64,
    pub(super) end: i64,
    pub(super) start_label: String,
    pub(super) end_label: String,
    pub(super) hour: i64,
    hour_label: String,
    /// Django's `slot.hour|date:"l, j F"`, which a one-day schedule prints before the hour.
    hour_date: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(super) struct Day {
    pub(super) key: String,
    pub(super) start: i64,
    pub(super) name: String,
    pub(super) date: String,
    abbreviation: String,
    pub(super) label: String,
    folded: bool,
}

pub(super) fn turnover_date(context: &Context, at: Timestamp) -> Date {
    at.to_zoned_datetime(context.zone.clone())
        .checked_sub(SignedDuration::from_hours(i64::from(DAY_TURNOVER_HOURS)))
        .map_or_else(
            |_| at.to_zoned_datetime(context.zone.clone()).date(),
            |shifted| shifted.date(),
        )
}

pub(super) fn day_opening(context: &Context, day: Date) -> ZonedDateTime {
    day.at(DAY_TURNOVER_HOURS, 0, 0, 0)
        .to_zoned_datetime(context.zone.clone())
        .unwrap_or_else(|_| Timestamp::UNIX_EPOCH.to_zoned_datetime(context.zone.clone()))
}

/// Django's `DayTurnover.windows`: one piece of the session per programme day it touches.
pub(super) fn day_pieces(context: &Context, start: Timestamp, end: Timestamp) -> Vec<(Date, Timestamp, Timestamp)> {
    let first = turnover_date(context, start);
    let last = turnover_date(context, end);
    if first == last {
        return vec![(first, start, end)];
    }
    let mut pieces = Vec::new();
    let mut day = first;
    while day <= last {
        let opens = day_opening(context, day).timestamp();
        let next = day.tomorrow().unwrap_or(day);
        let closes = day_opening(context, next).timestamp();
        let piece_start = if start > opens { start } else { opens };
        let piece_end = if end < closes { end } else { closes };
        if piece_start < piece_end {
            pieces.push((day, piece_start, piece_end));
        }
        if next == day {
            break;
        }
        day = next;
    }
    pieces
}

pub(super) fn floor_to_hour(context: &Context, at: Timestamp) -> ZonedDateTime {
    let local = at.to_zoned_datetime(context.zone.clone());
    local
        .with()
        .minute(0)
        .second(0)
        .subsec_nanosecond(0)
        .build()
        .unwrap_or(local)
}

/// The programme days the cards touch, each card's tiles placed on them; past days folded.
pub(super) fn lay_out_days(
    context: &Context,
    cards: &mut [Card],
    pieces_by_card: Vec<Vec<(Date, Timestamp, Timestamp)>>,
) -> Vec<Day> {
    let locale = context.locale;
    let mut day_starts: BTreeMap<Date, ZonedDateTime> = BTreeMap::new();
    for (day, _, _) in pieces_by_card.iter().flatten() {
        day_starts.entry(*day).or_insert_with(|| day_opening(context, *day));
    }
    let day_index: HashMap<Date, usize> = day_starts
        .keys()
        .enumerate()
        .map(|(index, day)| (*day, index))
        .collect();
    for (card, pieces) in cards.iter_mut().zip(pieces_by_card) {
        card.tiles = pieces
            .into_iter()
            .map(|(day, piece_start, piece_end)| {
                let hour = floor_to_hour(context, piece_start);
                Tile {
                    day: day_index.get(&day).copied().unwrap_or(0),
                    start: piece_start.as_second(),
                    end: piece_end.as_second(),
                    start_label: dates::render(locale, &piece_start.to_zoned_datetime(context.zone.clone()), "H:i"),
                    end_label: dates::render(locale, &piece_end.to_zoned_datetime(context.zone.clone()), "H:i"),
                    hour: hour.timestamp().as_second(),
                    hour_label: dates::render(locale, &hour, "H:i"),
                    hour_date: dates::render(locale, &hour, "l, j F"),
                }
            })
            .collect();
    }
    // Django's schedule-fold.ts: days before the event's programme today arrive folded,
    // unless there is one day only or every day is over. Decided here, so the first
    // paint already has them folded.
    let today = turnover_date(context, context.now);
    let fold_past = day_starts.len() > 1 && day_starts.keys().any(|day| *day >= today);
    day_starts
        .iter()
        .map(|(day, opening)| Day {
            folded: fold_past && *day < today,
            key: day.to_string(),
            start: opening.timestamp().as_second(),
            name: dates::render(locale, opening, "l"),
            date: dates::render(locale, opening, "j F"),
            abbreviation: dates::render(locale, opening, "D"),
            label: dates::render(locale, opening, "l, j F"),
        })
        .collect()
}
