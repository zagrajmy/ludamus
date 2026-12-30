//! The event settings' availability tab (Django's `time_slots` views): the windows proposers
//! pick from, by day, with their create dialog, edit page and delete.

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use laravel::time::civil::{Date, DateTime, Time};
use laravel::validation::InvalidInput;
use serde::Serialize;
use ts_rs::TS;

use crate::dates;
use crate::http::context::{Context, Locale, parse_stored, stored};
use crate::http::panel::{Panel, panel};
use crate::stamp::Stamp;

/// Django's `TimeSlotsPageView.DAYS_PER_PAGE`.
const DAYS_PER_PAGE: usize = 3;
/// Where the slot-level errors go: Django's non-field errors.
const FORM_ERRORS: &str = "__all__";

#[derive(Clone, db::FromRow)]
struct SlotRow {
    id: i64,
    start_time: Stamp,
    end_time: Stamp,
    used: bool,
}

async fn event_slots(event_id: i64) -> laravel::Result<Vec<SlotRow>> {
    db::query!(
        "SELECT t.id AS id, t.start_time AS start_time, t.end_time AS end_time,
                EXISTS (SELECT 1 FROM session_time_slots st WHERE st.timeslot_id = t.id) AS used
         FROM time_slot t WHERE t.event_id = {event_id} ORDER BY t.start_time, t.id"
    )
    .select_as()
    .await
}

#[derive(db::FromRow)]
struct EventTimes {
    start: Stamp,
    end: Stamp,
    published: Option<Stamp>,
}

async fn event_times(event_id: i64) -> laravel::Result<EventTimes> {
    let times: Option<EventTimes> =
        db::query!("SELECT start_time AS start, end_time AS \"end\", publication_time AS published FROM event WHERE id = {event_id}")
            .select_one_as()
            .await?;
    times.ok_or_else(|| laravel::abort(404))
}

/// One window as a day card lists it.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimeSlotEntry")]
struct Entry {
    id: i64,
    start: String,
    end: String,
    // The day it started on, when this card shows only its end.
    continues_from: Option<String>,
    undeletable: Option<String>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimeSlotDay")]
struct Day {
    iso: String,
    label: String,
    starts_at: Option<String>,
    ends_at: Option<String>,
    slots: Vec<Entry>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimeSlotPages")]
struct Pages {
    page: usize,
    total: usize,
}

#[laravel::query]
pub(crate) struct ListQuery {
    page: Option<String>,
    create: Option<String>,
    date: Option<String>,
}

fn day_label(context: &Context, date: Date) -> String {
    date.at(12, 0, 0, 0)
        .to_zoned_datetime(context.zone.clone())
        .map_or_default(|noon| dates::render(context.locale, &noon, "D, M d"))
}

/// Django's `_event_days`: every date from the first to the last, both included.
fn days_between(first: Date, last: Date) -> laravel::Result<Vec<Date>> {
    let mut days = vec![first];
    while let Some(day) = days.last().copied()
        && day < last
    {
        days.push(day.tomorrow().map_err(|error| {
            tracing::error!(%error, "event days past the calendar's end");
            laravel::abort(500)
        })?);
    }
    Ok(days)
}

/// Django's `_time_slots_context`: the visible page of event days, each with the windows
/// that start or end on it, and the windows outside the event's dates.
async fn render_list(panel: &Panel, query: &ListQuery) -> laravel::Result<Response> {
    let event_id = panel.event.id;
    let times = event_times(event_id).await?;
    let context = &panel.context;
    let local = |stored: &str| context.local(stored).ok_or_else(|| laravel::abort(500));
    let (event_start, event_end) = (local(&times.start)?, local(&times.end)?);
    let all_days = days_between(event_start.date(), event_end.date())?;
    let total = all_days.len().div_ceil(DAYS_PER_PAGE).max(1);
    let page = query
        .page
        .as_deref()
        .and_then(|raw| raw.parse::<usize>().ok())
        .unwrap_or_default()
        .min(total.saturating_sub(1));
    let visible: Vec<Date> = all_days
        .iter()
        .copied()
        .skip(page.saturating_mul(DAYS_PER_PAGE))
        .take(DAYS_PER_PAGE)
        .collect();
    let used = panel.t("Used by proposals");
    let slots = event_slots(event_id).await?;
    let mut days: Vec<Day> = visible
        .iter()
        .map(|&date| Day {
            iso: date.to_string(),
            label: day_label(&panel.context, date),
            starts_at: (date == event_start.date()).then(|| event_start.strftime("%H:%M").to_string()),
            ends_at: (date == event_end.date()).then(|| event_end.strftime("%H:%M").to_string()),
            slots: Vec::new(),
        })
        .collect();
    let mut orphaned = Vec::new();
    for slot in &slots {
        let (start, end) = (local(&slot.start_time)?, local(&slot.end_time)?);
        let entry = |continues_from: Option<String>| Entry {
            id: slot.id,
            start: start.strftime("%H:%M").to_string(),
            end: end.strftime("%H:%M").to_string(),
            continues_from,
            undeletable: slot.used.then(|| used.clone()),
        };
        if let Some(day) = days.iter_mut().find(|day| day.iso == start.date().to_string()) {
            day.slots.push(entry(None));
        } else if start.date() < event_start.date() || start.date() > event_end.date() {
            orphaned.push(Day {
                iso: start.date().to_string(),
                label: day_label(&panel.context, start.date()),
                starts_at: None,
                ends_at: None,
                slots: vec![entry(None)],
            });
        }
        if end.date() != start.date()
            && let Some(day) = days.iter_mut().find(|day| day.iso == end.date().to_string())
        {
            day.slots.push(entry(Some(day_label(&panel.context, start.date()))));
        }
    }
    let date = query
        .date
        .clone()
        .filter(|raw| raw.parse::<Date>().is_ok())
        .unwrap_or_default();
    let create = query.create.is_some();
    let pages = Pages { page, total };
    panel.set_title("Availability windows");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render(
        "Panel/TimeSlots",
        props! { shell, chrome, days, orphaned, pages, create, date },
    )
    .into_response())
}

pub(crate) async fn index(
    Params(slug): Params<String>,
    Query(query): Query<ListQuery>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    render_list(&panel, &query).await
}

/// Django's `TimeSlotCreatePageView.get`: the list with its dialog open, on the day asked for
/// when that is a date.
pub(crate) async fn create(
    Params(slug): Params<String>,
    Query(query): Query<ListQuery>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let list = format!("/panel/event/{}/settings/availability/", panel.event.slug);
    let day = query.date.filter(|raw| raw.parse::<Date>().is_ok());
    let to = day.map_or_else(
        || format!("{list}?create=1"),
        |day| format!("{list}?create=1&date={day}"),
    );
    Ok(Redirect::to(to).into_response())
}

#[laravel::input]
pub(crate) struct SlotInput {
    date: Option<String>,
    end_date: Option<String>,
    start_time: Option<String>,
    end_time: Option<String>,
}

fn part<T: std::str::FromStr>(
    panel: &Panel,
    errors: &mut InvalidInput,
    (field, missing, invalid): (&str, &str, &str),
    value: Option<&str>,
) -> Option<T> {
    let raw = value.unwrap_or_default().trim();
    if raw.is_empty() {
        errors.add(field, panel.t(missing));
        return None;
    }
    let parsed = raw.parse::<T>().ok();
    if parsed.is_none() {
        errors.add(field, panel.t(invalid));
    }
    parsed
}

/// Django's `TimeSlotForm` and `_slot_times`: the window as stored UTC text; an end time
/// before the start on the same date ends the next day.
fn clean(panel: &Panel, input: &SlotInput) -> Result<(Stamp, Stamp), InvalidInput> {
    let mut errors = InvalidInput::new();
    let date: Option<Date> = part(
        panel,
        &mut errors,
        ("date", "Date is required.", "Enter a valid date."),
        input.date.as_deref(),
    );
    let end_date: Option<Date> = part(
        panel,
        &mut errors,
        ("end_date", "End date is required.", "Enter a valid date."),
        input.end_date.as_deref(),
    );
    let start_time: Option<Time> = part(
        panel,
        &mut errors,
        ("start_time", "Start time is required.", "Enter a valid time."),
        input.start_time.as_deref(),
    );
    let end_time: Option<Time> = part(
        panel,
        &mut errors,
        ("end_time", "End time is required.", "Enter a valid time."),
        input.end_time.as_deref(),
    );
    let (Some(date), Some(end_date), Some(start_time), Some(end_time)) = (date, end_date, start_time, end_time) else {
        return Err(errors);
    };
    let start = DateTime::from_parts(date, start_time);
    let mut end = DateTime::from_parts(end_date, end_time);
    if end < start && end_date == date {
        end = end_date
            .tomorrow()
            .map_or(end, |next| DateTime::from_parts(next, end_time));
    }
    let zone = panel.context.zone.clone();
    let zoned = |at: DateTime| at.to_zoned_datetime(zone.clone()).ok().map(|at| stored(at.timestamp()));
    let (Some(start), Some(end)) = (zoned(start), zoned(end)) else {
        errors.add(FORM_ERRORS, panel.t("Enter a valid time."));
        return Err(errors);
    };
    Ok((start, end))
}

/// Django's `TimeSlotValidationError`: why a window is refused.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum SlotRefusal {
    StartNotBeforeEnd,
    OverlapsExistingSlot,
    StartsBeforePublication,
}

impl SlotRefusal {
    /// Django's enum value, which the MCP tool reports.
    pub(crate) const fn code(self) -> &'static str {
        match self {
            Self::StartNotBeforeEnd => "start_not_before_end",
            Self::OverlapsExistingSlot => "overlaps_existing_slot",
            Self::StartsBeforePublication => "starts_before_publication",
        }
    }

    fn message(self, locale: Locale) -> String {
        match self {
            Self::StartNotBeforeEnd => locale.t("Start must be before end."),
            Self::OverlapsExistingSlot => locale.t("Availability window overlaps with an existing one."),
            Self::StartsBeforePublication => locale.t(
                "The availability window starts before the event is published. Move the publication time in the event settings first.",
            ),
        }
    }
}

/// Django's `PanelTimeSlotsService` checks, then its `widen_event_dates`: the order and no
/// overlap with the event's other windows first, then that a widened start does not come
/// before the publication. Whether the event's dates were widened, or the refusals.
pub(crate) async fn check_and_widen_slot(
    event_id: i64,
    except: Option<i64>,
    (start, end): (&Stamp, &Stamp),
) -> laravel::Result<Result<bool, Vec<SlotRefusal>>> {
    let mut refusals = Vec::new();
    let (start_at, end_at) = (parse_stored(start), parse_stored(end));
    if start_at >= end_at {
        refusals.push(SlotRefusal::StartNotBeforeEnd);
    }
    let overlaps = event_slots(event_id).await?.iter().any(|slot| {
        Some(slot.id) != except && parse_stored(&slot.start_time) < end_at && parse_stored(&slot.end_time) > start_at
    });
    if overlaps {
        refusals.push(SlotRefusal::OverlapsExistingSlot);
    }
    if !refusals.is_empty() {
        return Ok(Err(refusals));
    }
    let times = event_times(event_id).await?;
    let widens_start = start_at < parse_stored(&times.start);
    let widens_end = end_at > parse_stored(&times.end);
    if widens_start
        && times
            .published
            .as_deref()
            .is_some_and(|published| parse_stored(published) > start_at)
    {
        return Ok(Err(vec![SlotRefusal::StartsBeforePublication]));
    }
    if widens_start || widens_end {
        db::query!(
            "UPDATE event SET
                 start_time = CASE WHEN {widens_start} THEN {start} ELSE start_time END,
                 end_time = CASE WHEN {widens_end} THEN {end} ELSE end_time END
             WHERE id = {event_id}"
        )
        .update()
        .await?;
    }
    Ok(Ok(widens_start || widens_end))
}

/// Django's `PanelTimeSlotsService.create`: the checks, then the window. Its id and whether
/// the event's dates were widened.
pub(crate) async fn create_slot(
    event_id: i64,
    start: &Stamp,
    end: &Stamp,
) -> laravel::Result<Result<(i64, bool), Vec<SlotRefusal>>> {
    crate::write::transaction(async |_tx| {
        crate::write::lock_row("event", event_id).await?;
        let widened = match check_and_widen_slot(event_id, None, (start, end)).await? {
            Ok(widened) => widened,
            Err(refusals) => return Ok(Err(refusals)),
        };
        let slot_id = db::query!(
            "INSERT INTO time_slot (start_time, end_time, event_id) VALUES ({start}, {end}, {event_id}) RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();
        Ok(Ok((slot_id, widened)))
    })
    .await
}

async fn check_and_widen(panel: &Panel, except: Option<i64>, window: (&Stamp, &Stamp)) -> laravel::Result<bool> {
    match check_and_widen_slot(panel.event.id, except, window).await? {
        Ok(widened) => Ok(widened),
        Err(refusals) => {
            let mut errors = InvalidInput::new();
            for refusal in refusals {
                errors.add(FORM_ERRORS, refusal.message(panel.context.locale));
            }
            Err(errors.into())
        }
    }
}

pub(crate) async fn store(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let input: SlotInput = request.parse()?;
    let (start, end) = clean(&panel, &input)?;
    let event_id = panel.event.id;
    let (slot_id, widened) = match create_slot(event_id, &start, &end).await? {
        Ok(created) => created,
        Err(refusals) => {
            let mut errors = InvalidInput::new();
            for refusal in refusals {
                errors.add(FORM_ERRORS, refusal.message(panel.context.locale));
            }
            return Err(errors.into());
        }
    };
    crate::note!(
        event_id,
        slot_id,
        widened,
        user_id = panel.user_id,
        "availability window created"
    );
    let message = if widened {
        "Availability window created. The event dates now cover it."
    } else {
        "Availability window created successfully."
    };
    inertia::flash("success", panel.t(message))?;
    Ok(Redirect::to(panel.url("settings/availability/")).into_response())
}

async fn slot_in_event(panel: &Panel, slot_id: i64) -> laravel::Result<Option<SlotRow>> {
    Ok(event_slots(panel.event.id)
        .await?
        .into_iter()
        .find(|slot| slot.id == slot_id))
}

fn not_found(panel: &Panel) -> laravel::Result<Response> {
    inertia::flash("error", panel.t("Availability window not found."))?;
    Ok(Redirect::to(panel.url("settings/availability/")).into_response())
}

/// What the edit page's inputs start from, in the event's zone.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "TimeSlotForm")]
struct SlotForm {
    id: i64,
    date: String,
    end_date: String,
    start_time: String,
    end_time: String,
}

pub(crate) async fn edit(
    Params((slug, slot_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let Some(slot) = slot_in_event(&panel, slot_id).await? else {
        return not_found(&panel);
    };
    let context = &panel.context;
    let local = |stored: &str| context.local(stored).ok_or_else(|| laravel::abort(500));
    let (start, end) = (local(&slot.start_time)?, local(&slot.end_time)?);
    let form = SlotForm {
        id: slot.id,
        date: start.date().to_string(),
        end_date: end.date().to_string(),
        start_time: start.strftime("%H:%M").to_string(),
        end_time: end.strftime("%H:%M").to_string(),
    };
    let zone = context.zone.iana_name().unwrap_or("UTC").to_owned();
    panel.set_title("Edit availability window");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    Ok(inertia::render("Panel/TimeSlotEdit", props! { shell, chrome, form, zone }).into_response())
}

pub(crate) async fn update(
    Params((slug, slot_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let Some(slot) = slot_in_event(&panel, slot_id).await? else {
        return not_found(&panel);
    };
    let input: SlotInput = request.parse()?;
    let (start, end) = clean(&panel, &input)?;
    let event_id = panel.event.id;
    let widened = crate::write::transaction(async |_tx| {
        crate::write::lock_row("event", event_id).await?;
        let widened = check_and_widen(&panel, Some(slot.id), (&start, &end)).await?;
        db::query!(
            "UPDATE time_slot SET start_time = {start}, end_time = {end} WHERE id = {slot_id} AND event_id = {event_id}"
        )
        .update()
        .await?;
        Ok(widened)
    })
    .await?;
    crate::note!(
        event_id,
        slot_id,
        widened,
        user_id = panel.user_id,
        "availability window updated"
    );
    let message = if widened {
        "Availability window updated. The event dates now cover it."
    } else {
        "Availability window updated successfully."
    };
    inertia::flash("success", panel.t(message))?;
    Ok(Redirect::to(panel.url("settings/availability/")).into_response())
}

pub(crate) async fn destroy(
    Params((slug, slot_id)): Params<(String, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, true);
    let Some(slot) = slot_in_event(&panel, slot_id).await? else {
        return not_found(&panel);
    };
    if slot.used {
        inertia::flash(
            "error",
            panel.t("Cannot delete an availability window used in proposals."),
        )?;
        return Ok(Redirect::to(panel.url("settings/availability/")).into_response());
    }
    let event_id = panel.event.id;
    db::query!("DELETE FROM time_slot WHERE id = {slot_id} AND event_id = {event_id}")
        .delete()
        .await?;
    crate::note!(
        event_id,
        slot_id,
        user_id = panel.user_id,
        "availability window deleted"
    );
    inertia::flash("success", panel.t("Availability window deleted successfully."))?;
    Ok(Redirect::to(panel.url("settings/availability/")).into_response())
}
