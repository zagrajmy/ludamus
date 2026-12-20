//! The two cards the panel's proposal form adds to the session's own fields: the times the
//! facilitator could host, and each assigned facilitator's personal data.

use laravel::db;
use laravel::time::civil::Date;
use laravel::validation::InvalidInput;
use serde::Serialize;
use serde_json::{Map, Value};
use ts_rs::TS;

use crate::http::handlers::panel_facilitator_fields::{
    self as personal, Field, PersonalField, Shown, check_for, descriptors_for,
};
use crate::http::handlers::panel_facilitators::log_changes_in;
use crate::http::handlers::panel_timetable::day_label;
use crate::http::handlers::propose::{self, Offer};
use crate::http::panel::{Named, Panel};
use crate::propose_form::{self as form, Errors, Input};
use crate::stamp::Stamp;

#[derive(Serialize, TS)]
#[ts(export, rename = "ProposalAvailabilityPart")]
struct Part {
    value: String,
    label: String,
    selected: bool,
}

/// One programme day of the picker and the times it offers.
#[derive(Serialize, TS)]
#[ts(export, rename = "ProposalAvailabilityDay")]
pub(crate) struct Day {
    label: String,
    parts: Vec<Part>,
}

#[derive(db::FromRow)]
struct Hours {
    start_time: Stamp,
    end_time: Stamp,
}

/// Django's `_offered_times`: what the event lets a proposal offer.
pub(crate) async fn offers(panel: &Panel) -> laravel::Result<Vec<Offer>> {
    let event_id = panel.event.id;
    let hours: Option<Hours> = db::query!("SELECT start_time, end_time FROM event WHERE id = {event_id}")
        .select_one_as()
        .await?;
    match hours {
        Some(hours) => propose::offers(event_id, (&hours.start_time, &hours.end_time), &panel.context).await,
        None => Ok(Vec::new()),
    }
}

#[derive(db::FromRow)]
struct StoredPart {
    day: Date,
    part: String,
}

/// The times the session offers, as the picker's values.
async fn chosen(session_id: i64) -> laravel::Result<Vec<String>> {
    let parts: Vec<StoredPart> =
        db::query!("SELECT day, part FROM session_availability WHERE session_id = {session_id}")
            .select_as()
            .await?;
    let slots: Vec<(i64,)> = db::query!("SELECT timeslot_id FROM session_time_slots WHERE session_id = {session_id}")
        .select_as()
        .await?;
    Ok(parts
        .into_iter()
        .map(|row| format!("{}:{}", row.day, row.part))
        .chain(slots.into_iter().map(|(id,)| format!("slot:{id}")))
        .collect())
}

/// Django's `availability_descriptors`: the offered times under their days, the session's
/// own ones ticked.
pub(crate) async fn days(panel: &Panel, session_id: Option<i64>) -> laravel::Result<Vec<Day>> {
    let selected = match session_id {
        Some(session_id) => chosen(session_id).await?,
        None => Vec::new(),
    };
    let mut days: Vec<(Date, Day)> = Vec::new();
    for offer in offers(panel).await? {
        let part = Part {
            selected: selected.contains(&offer.value),
            value: offer.value,
            label: offer.label,
        };
        match days.last_mut() {
            Some((day, shown)) if *day == offer.day => shown.parts.push(part),
            _ => days.push((
                offer.day,
                Day {
                    label: day_label(&panel.context, offer.day, "l, M j"),
                    parts: vec![part],
                },
            )),
        }
    }
    Ok(days.into_iter().map(|(_, day)| day).collect())
}

/// Django's `_collect_availability`: `None` when the picker was not on the page, else the
/// offered times the form ticked. A time the event does not offer is dropped.
pub(crate) fn picked(typed: &Input, offered: Vec<Offer>) -> Option<Vec<Offer>> {
    if form::values(typed, "availability_submitted")
        .first()
        .map(String::as_str)
        != Some("1")
    {
        return None;
    }
    let ticked = form::values(typed, "availability");
    Some(
        offered
            .into_iter()
            .filter(|offer| ticked.contains(&offer.value))
            .collect(),
    )
}

/// Django's `set_availability`: the session offers exactly these times afterwards.
pub(crate) async fn save_times(
    tx: &mut db::AnyTransaction<'_>,
    session_id: i64,
    picked: &[Offer],
) -> laravel::Result<()> {
    db::query!(tx, "DELETE FROM session_time_slots WHERE session_id = {session_id}")
        .delete()
        .await?;
    db::query!(tx, "DELETE FROM session_availability WHERE session_id = {session_id}")
        .delete()
        .await?;
    for offer in picked {
        match (offer.slot, offer.part) {
            (Some(slot), _) => {
                db::query!(
                    tx,
                    "INSERT INTO session_time_slots (session_id, timeslot_id) VALUES ({session_id}, {slot})"
                )
                .insert()
                .await?;
            }
            (None, Some(part)) => {
                let day = offer.day;
                db::query!(
                    tx,
                    "INSERT INTO session_availability (day, part, session_id) VALUES ({day}, {part}, {session_id})"
                )
                .insert()
                .await?;
            }
            (None, None) => {}
        }
    }
    Ok(())
}

/// One assigned facilitator's card: the event's personal-data questions under their name.
#[derive(Serialize, TS)]
#[ts(export, rename = "ProposalFacilitatorPersonal")]
pub(crate) struct Card {
    id: i64,
    name: String,
    fields: Vec<PersonalField>,
}

/// Django's `_facilitator_prefix`.
fn prefix(facilitator_id: i64) -> String {
    format!("facilitator_{facilitator_id}_personal")
}

async fn assigned(event_id: i64, session_id: i64) -> laravel::Result<Vec<Named>> {
    db::query!(
        "SELECT f.id AS id, f.display_name AS name
           FROM session_facilitators sf JOIN facilitator f ON f.id = sf.facilitator_id
          WHERE sf.session_id = {session_id} AND f.event_id = {event_id} AND f.deleted_at IS NULL
          ORDER BY f.display_name, f.id"
    )
    .select_as()
    .await
}

/// Django's `_personal_data` for a page that nobody posted: every assigned facilitator's
/// stored answers. An event with no personal-data fields has no cards.
pub(crate) async fn cards(panel: &Panel, session_id: Option<i64>) -> laravel::Result<Vec<Card>> {
    let event_id = panel.event.id;
    let Some(session_id) = session_id else {
        return Ok(Vec::new());
    };
    let fields = personal::fields(event_id).await?;
    if fields.is_empty() {
        return Ok(Vec::new());
    }
    let mut cards = Vec::new();
    for facilitator in assigned(event_id, session_id).await? {
        let answers: Map<String, Value> = personal::stored(event_id, facilitator.id).await?;
        cards.push(Card {
            fields: descriptors_for(
                &prefix(facilitator.id),
                panel.context.locale,
                &fields,
                &Shown::Stored(&answers),
            ),
            id: facilitator.id,
            name: facilitator.name,
        });
    }
    Ok(cards)
}

/// The answers each posted card gave, by facilitator: only for facilitators the session had
/// before this save, so an id from another proposal or event writes nothing.
struct Posted {
    answers: Vec<CardAnswers>,
    refusals: Vec<(String, String)>,
}

struct CardAnswers {
    facilitator_id: i64,
    answers: Vec<(i64, Value)>,
}

/// What the form sent for the two cards: `offered` is `None` when the picker was not on
/// the page, which leaves the session's times alone.
pub(crate) struct Sent {
    offered: Option<Vec<Offer>>,
    posted: Posted,
}

pub(crate) async fn sent(panel: &Panel, session_id: i64, typed: &Input) -> laravel::Result<Sent> {
    Ok(Sent {
        offered: picked(typed, offers(panel).await?),
        posted: posted(panel, session_id, typed).await?,
    })
}

impl Sent {
    /// The cleaned form, unless a card was refused: then the form's own errors with the
    /// cards' refusals and Django's `PERSONAL_DATA_ERROR` above the form.
    pub(crate) fn accept<T>(&self, panel: &Panel, cleaned: Result<T, InvalidInput>) -> Result<T, InvalidInput> {
        let mut errors = match cleaned {
            Ok(cleaned) if self.posted.refusals.is_empty() => return Ok(cleaned),
            Ok(_) => InvalidInput::new(),
            Err(errors) => errors,
        };
        for (key, message) in &self.posted.refusals {
            errors.add(key, message.clone());
        }
        if !self.posted.refusals.is_empty() {
            errors.add(
                "form",
                panel.t("Fix the facilitator personal data below before saving."),
            );
        }
        Err(errors)
    }

    /// Django's `set_availability`, then `update_personal_data` for each posted card with
    /// its change-log entry.
    pub(crate) async fn save(
        &self,
        tx: &mut db::AnyTransaction<'_>,
        panel: &Panel,
        (session_id, now): (i64, &Stamp),
    ) -> laravel::Result<()> {
        if let Some(offered) = &self.offered {
            save_times(tx, session_id, offered).await?;
        }
        for card in &self.posted.answers {
            let keys = (panel.event.id, card.facilitator_id);
            let changes = personal::save(tx, keys, &card.answers, now).await?;
            log_changes_in(tx, (panel, card.facilitator_id), &changes, now).await?;
        }
        Ok(())
    }
}

/// Django's bound `personal_fields_form` per posted card.
async fn posted(panel: &Panel, session_id: i64, typed: &Input) -> laravel::Result<Posted> {
    let event_id = panel.event.id;
    let (mut answers, mut refusals) = (Vec::new(), Vec::new());
    if form::values(typed, "personal_data_submitted")
        .first()
        .map(String::as_str)
        != Some("1")
    {
        return Ok(Posted { answers, refusals });
    }
    let fields: Vec<Field> = personal::fields(event_id).await?;
    let ids: Vec<i64> = form::values(typed, "personal_data_facilitator_ids")
        .iter()
        .filter_map(|id| id.trim().parse().ok())
        .collect();
    for facilitator in assigned(event_id, session_id).await? {
        if fields.is_empty() || !ids.contains(&facilitator.id) {
            continue;
        }
        let prefix = prefix(facilitator.id);
        let mut refused = Errors::new();
        let given = check_for(&prefix, &fields, typed, &mut refused);
        for field in descriptors_for(&prefix, panel.context.locale, &fields, &Shown::Typed(typed, &refused)) {
            if let Some(message) = field.first_error() {
                refusals.push((field.key().to_owned(), message.to_owned()));
            }
        }
        answers.push(CardAnswers {
            facilitator_id: facilitator.id,
            answers: given,
        });
    }
    Ok(Posted { answers, refusals })
}
