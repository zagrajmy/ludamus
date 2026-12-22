//! The last step: the proposal as rows.

use laravel::http::Redirect;
use laravel::prelude::*;
use laravel::rate_limit::Limit;
use laravel::{db, inertia};
use serde_json::{Map, Value};

use crate::http::context::{Locale, stored};
use crate::http::handlers::panel_facilitators::slugify;
use crate::http::handlers::propose::cover::pop_cover;
use crate::http::handlers::propose::offers::Offer;
use crate::http::handlers::propose::wizard::{State, Track, Wizard, propose_url, read_state, refuse, session_key};
use crate::http::shell::display_name;
use crate::propose_form::{OrgField, answered};
use crate::stamp::Stamp;
use crate::write;

pub(super) const SLUG_MAX_LENGTH: usize = 50;

// ---- the submit ----------------------------------------------------------------------------

pub(super) async fn slug_taken(event_id: i64, slug: &str, table: &str) -> laravel::Result<bool> {
    let found = match table {
        "session" => {
            db::query!("SELECT COUNT(*) FROM session WHERE event_id = {event_id} AND slug = {slug}")
                .scalar::<i64>()
                .await?
        }
        "personal_data_field" => {
            db::query!("SELECT COUNT(*) FROM personal_data_field WHERE event_id = {event_id} AND slug = {slug}")
                .scalar::<i64>()
                .await?
        }
        "session_field" => {
            db::query!("SELECT COUNT(*) FROM session_field WHERE event_id = {event_id} AND slug = {slug}")
                .scalar::<i64>()
                .await?
        }
        "proposal_category" => {
            db::query!("SELECT COUNT(*) FROM proposal_category WHERE event_id = {event_id} AND slug = {slug}")
                .scalar::<i64>()
                .await?
        }
        _ => {
            db::query!("SELECT COUNT(*) FROM facilitator WHERE event_id = {event_id} AND slug = {slug}")
                .scalar::<i64>()
                .await?
        }
    };
    Ok(found.unwrap_or(0) > 0)
}

/// Django's `unique_slug`: the text's slug, else a random five-character suffix, eight tries.
pub(crate) async fn unique_slug(event_id: i64, text: &str, table: &str, fallback: &str) -> laravel::Result<String> {
    let base = Some(slugify(text))
        .filter(|slug| !slug.is_empty())
        .unwrap_or_else(|| fallback.to_owned());
    let mut slug = base.clone();
    for _ in 0..8 {
        if !slug_taken(event_id, &slug, table).await? {
            return Ok(slug);
        }
        let suffix = laravel::str::random(5).to_lowercase();
        slug = format!(
            "{}-{suffix}",
            base.chars()
                .take(SLUG_MAX_LENGTH.saturating_sub(6))
                .collect::<String>()
                .trim_end_matches('-')
        );
    }
    Err(laravel::abort(500))
}

/// A proposal as it will be written: every value read off the wizard's state beforehand.
pub(super) struct Proposal<'a> {
    pub(super) event_id: i64,
    pub(super) user_id: Option<i64>,
    pub(super) host: String,
    host_slug: String,
    pub(super) title: String,
    session_slug: String,
    pub(super) description: String,
    pub(super) duration: String,
    pub(super) limit: i64,
    pub(super) min_age: i64,
    pub(super) category_id: Option<i64>,
    contact: String,
    language: &'static str,
    pub(super) now: Stamp,
    // The stashed cover, moved where Django's `upload_to` puts a session's: (path, name).
    pub(super) cover: (String, String),
    pub(super) offered: Vec<&'a Offer>,
    session_answers: Vec<(String, String)>,
    personal_answers: Vec<(String, String)>,
    pub(super) track_ids: Vec<i64>,
    discord: Option<String>,
}

/// The answered fields among these, as `(slug, stored JSON)`, read under `prefix_<slug>`.
pub(super) fn stored_answers(fields: &[OrgField], prefix: &str, answers: &Map<String, Value>) -> Vec<(String, String)> {
    fields
        .iter()
        .filter_map(|field| {
            let value = answers
                .get(&format!("{prefix}_{}", field.slug))
                .filter(|value| answered(value))?;
            Some((field.slug.clone(), value.to_string()))
        })
        .collect()
}

/// The Discord handle typed into the event's Discord field, if it is one Discord would take.
pub(super) fn typed_discord(wizard: &Wizard, state: &State) -> Option<String> {
    let field = wizard.personal.iter().find(|field| field.field_type == "discord")?;
    state
        .personal_data
        .get(&format!("personal_{}", field.slug))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|handle| !handle.is_empty() && handle.len() <= 32)
        .map(str::to_owned)
}

/// The host label: the name typed, else the proposer's; never a raw email.
pub(super) fn host_label(wizard: &Wizard, data: &Map<String, Value>) -> String {
    let viewer = wizard.context.viewer.as_ref();
    let default_name = viewer.map_or_default(|viewer| display_name(&viewer.name, &viewer.email));
    let typed_name = data
        .get("facilitator_name")
        .and_then(Value::as_str)
        .map_or(default_name, str::to_owned);
    Some(display_name(&typed_name, &typed_name))
        .filter(|name| !name.is_empty())
        .unwrap_or(typed_name)
}

pub(super) async fn proposal<'a>(
    wizard: &'a Wizard,
    state: &State,
    fields: &[OrgField],
    tracks: &[Track],
) -> laravel::Result<Proposal<'a>> {
    let data = &state.session_data;
    let text = |key: &str| match data.get(key) {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Number(number)) => number.to_string(),
        _ => String::new(),
    };
    let number = |key: &str| text(key).parse::<i64>().unwrap_or(0);
    let host = host_label(wizard, data);
    let title = text("title");
    let event_id = wizard.event.id;
    Ok(Proposal {
        event_id,
        user_id: wizard.context.viewer.as_ref().map(|viewer| viewer.id),
        host_slug: unique_slug(event_id, &host, "facilitator", "facilitator").await?,
        host,
        session_slug: unique_slug(event_id, &title, "session", "session").await?,
        title,
        description: text("description"),
        duration: text("duration"),
        limit: number("participants_limit"),
        min_age: number("min_age"),
        category_id: wizard.category.as_ref().map(|category| category.id),
        contact: state.contact_email.clone().unwrap_or_default(),
        language: match wizard.context.locale {
            Locale::En => "en",
            Locale::Pl => "pl",
        },
        now: stored(laravel::now().timestamp()),
        cover: pop_cover(state).await?,
        offered: wizard
            .offers
            .iter()
            .filter(|offer| state.availability.contains(&offer.value))
            .collect(),
        session_answers: stored_answers(fields, "session", data),
        personal_answers: stored_answers(&wizard.personal, "personal", &state.personal_data),
        track_ids: state
            .track_pks
            .iter()
            .copied()
            .filter(|id| tracks.iter().any(|track| track.id == *id))
            .collect(),
        discord: typed_discord(wizard, state),
    })
}

/// The proposer's host row in the event: their own if they have one, else a new one.
pub(super) async fn host_row(tx: &mut db::AnyTransaction<'_>, proposal: &Proposal<'_>) -> laravel::Result<i64> {
    let Proposal {
        event_id,
        user_id,
        host,
        host_slug,
        ..
    } = proposal;
    if let Some(user_id) = user_id {
        let existing = db::query!(tx, "SELECT id FROM facilitator WHERE user_id = {user_id} AND event_id = {event_id} AND deleted_at IS NULL ORDER BY id LIMIT 1")
            .scalar::<i64>()
            .await?;
        if let Some(id) = existing {
            return Ok(id);
        }
    }
    db::query!(
        tx,
        "INSERT INTO facilitator (display_name, slug, event_id, user_id, accreditation_type, internal_comment,
             organizer_id, ident, guild_id, is_collective, deleted_at)
         VALUES ({host}, {host_slug}, {event_id}, {user_id}, 'none', '', NULL, '', NULL, FALSE, NULL) RETURNING id"
    )
    .insert_returning_id()
    .await?
    .ok_or_else(|| laravel::abort(500))
}

pub(super) async fn session_row(tx: &mut db::AnyTransaction<'_>, proposal: &Proposal<'_>) -> laravel::Result<i64> {
    let Proposal {
        event_id,
        user_id,
        host,
        title,
        session_slug,
        description,
        duration,
        limit,
        min_age,
        category_id,
        contact,
        now,
        cover: (cover, cover_name),
        ..
    } = proposal;
    let language = proposal.language;
    db::query!(
        tx,
        "INSERT INTO session (title, slug, description, creation_time, modification_time, participants_limit, min_age,
             category_id, presenter_id, status, contact_email, duration, cover_image, deleted_at, event_id, ident,
             cover_image_original_name, facilitator_name, schedule_confirmed, acceptance_mailed_at, contact_language)
         VALUES ({title}, {session_slug}, {description}, {now}, {now}, {limit}, {min_age}, {category_id}, {user_id},
             'pending', {contact}, {duration}, {cover}, NULL, {event_id}, '', {cover_name}, {host}, FALSE, NULL, {language})
         RETURNING id"
    )
    .insert_returning_id()
    .await?
    .ok_or_else(|| laravel::abort(500))
}

/// What hangs off the new session: its times, its answers and its tracks.
pub(super) async fn session_links(
    tx: &mut db::AnyTransaction<'_>,
    proposal: &Proposal<'_>,
    session_id: i64,
) -> laravel::Result<()> {
    let Proposal { event_id, now, .. } = proposal;
    for offer in &proposal.offered {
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
    for (field_slug, value) in &proposal.session_answers {
        let value = crate::dialect::JsonText(&value);
        db::query!(
            tx,
            "INSERT INTO session_field_value (creation_time, modification_time, field_id, session_id, value)
             SELECT {now}, {now}, id, {session_id}, {value} FROM session_field WHERE event_id = {event_id} AND slug = {field_slug}"
        )
        .insert()
        .await?;
    }
    for track_id in &proposal.track_ids {
        db::query!(
            tx,
            "INSERT INTO session_tracks (session_id, track_id) VALUES ({session_id}, {track_id})"
        )
        .insert()
        .await?;
    }
    Ok(())
}

/// The host's personal-data answers, replacing what they gave before; and a Discord handle
/// typed here saves the proposer typing it next time.
pub(super) async fn host_answers(
    tx: &mut db::AnyTransaction<'_>,
    proposal: &Proposal<'_>,
    facilitator_id: i64,
) -> laravel::Result<()> {
    let Proposal { event_id, now, .. } = proposal;
    for (field_slug, value) in &proposal.personal_answers {
        db::query!(
            tx,
            "DELETE FROM personal_data_field_value WHERE facilitator_id = {facilitator_id} AND event_id = {event_id}
               AND field_id = (SELECT id FROM personal_data_field WHERE event_id = {event_id} AND slug = {field_slug})"
        )
        .delete()
        .await?;
        let value = crate::dialect::JsonText(&value);
        db::query!(
            tx,
            "INSERT INTO personal_data_field_value (value, creation_time, modification_time, event_id, field_id, facilitator_id)
             SELECT {value}, {now}, {now}, {event_id}, id, {facilitator_id} FROM personal_data_field
             WHERE event_id = {event_id} AND slug = {field_slug}"
        )
        .insert()
        .await?;
    }
    if let (Some(user_id), Some(handle)) = (proposal.user_id, &proposal.discord) {
        let filled = db::query!(
            tx,
            "UPDATE \"user\" SET discord_username = {handle} WHERE id = {user_id} AND discord_username = ''"
        )
        .update()
        .await?;
        if filled > 0 {
            crate::note!(event_id, user_id, "proposal filled the user's Discord handle");
        }
    }
    Ok(())
}

/// Django's `ProposeSessionService.submit`: the session, its host, its answers, its times and
/// its tracks are written together or not at all.
pub(super) async fn write_proposal(
    wizard: &Wizard,
    state: &State,
    fields: &[OrgField],
    tracks: &[Track],
) -> laravel::Result<String> {
    let proposal = proposal(wizard, state, fields, tracks).await?;
    write::transaction(async |tx| {
        let facilitator_id = host_row(tx, &proposal).await?;
        let session_id = session_row(tx, &proposal).await?;
        db::query!(
            tx,
            "INSERT INTO session_facilitators (session_id, facilitator_id) VALUES ({session_id}, {facilitator_id})"
        )
        .insert()
        .await?;
        session_links(tx, &proposal, session_id).await?;
        host_answers(tx, &proposal, facilitator_id).await?;
        crate::note!(
            event_id = proposal.event_id,
            session_id,
            anonymous = proposal.user_id.is_none(),
            "session proposed"
        );
        Ok(())
    })
    .await?;
    Ok(proposal.title)
}

pub(crate) async fn submit(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let mut wizard = match Wizard::load(&request, &slug).await? {
        Ok(wizard) => wizard,
        Err(response) => return Ok(response),
    };
    let mut state = read_state(&request, &slug)?;
    if let Err(message) = wizard.pick(&state) {
        return refuse(&wizard.context, message, propose_url(&slug));
    }
    if !state.session_data.get("title").is_some_and(answered) {
        return refuse(
            &wizard.context,
            "Missing session details. Please start over.",
            propose_url(&slug),
        );
    }
    if wizard.context.viewer.is_none() {
        // Django's `check_rate_limit`: one anonymous proposal per client and event in the window.
        let key = format!(
            "proposal_rate:{}:{}",
            wizard.event.id,
            crate::http::context::client_ip(&request)
        );
        if laravel::rate_limit::attempt(&key, Limit::per(1, PROPOSAL_RATE_LIMIT_SECONDS.seconds()))
            .await?
            .is_err()
        {
            crate::note!(event = wizard.event.id, "anonymous proposal refused by the rate limit");
            return refuse(
                &wizard.context,
                "Please wait before submitting another proposal.",
                propose_url(&slug),
            );
        }
    }
    wizard.imply(&mut state);
    let fields = wizard.session_fields().await?;
    let tracks = wizard.tracks().await?;
    let title = write_proposal(&wizard, &state, &fields, &tracks).await?;
    request.session()?.forget(&session_key(&slug));
    let message = wizard
        .t("Session proposal '{}' submitted successfully!")
        .replace("{}", &title);
    inertia::flash("success", message)?;
    Ok(Redirect::to(format!("/event/{slug}/")).into_response())
}

/// Django's `PROPOSAL_RATE_LIMIT_SECONDS`.
pub(super) const PROPOSAL_RATE_LIMIT_SECONDS: i64 = 300;
