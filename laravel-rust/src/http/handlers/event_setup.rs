//! Django's `EventSetupRepository.copy`: what a new event takes from the event it is based
//! on. The settings, venues, tracks with their spaces and managers, availability windows,
//! session and personal-data fields with their options, categories with their field
//! requirements, proposal and panel settings, enrollment windows with their domain rules,
//! and discount rules. Every date moves by the distance between the two start times.
//! Sessions are not copied. The caller runs it inside the transaction that creates the event.

use std::collections::{HashMap, VecDeque};

use laravel::db;
use laravel::time::Timestamp;

use crate::http::context::stored;
use crate::stamp::Stamp;

/// Old row id to the id of its copy.
type Copied = HashMap<i64, i64>;

/// Django's `_Mover`: every copied moment keeps its distance from the event's start.
struct Mover {
    shift: i64,
}

impl Mover {
    fn at(&self, moment: &Stamp) -> Stamp {
        moment
            .timestamp()
            .and_then(|at| Timestamp::from_microsecond(at.as_microsecond().saturating_add(self.shift)).ok())
            .map_or_else(|| moment.clone(), stored)
    }

    fn optional(&self, moment: Option<&Stamp>) -> Option<Stamp> {
        moment.map(|at| self.at(at))
    }
}

#[derive(db::FromRow)]
struct Moments {
    id: i64,
    start_time: Option<Stamp>,
    end_time: Option<Stamp>,
}

#[derive(db::FromRow)]
struct Parented {
    id: i64,
    parent_id: Option<i64>,
}

#[derive(db::FromRow)]
struct TrackSpace {
    space_id: i64,
}

#[derive(db::FromRow)]
struct Columns {
    facilitator_columns: String,
    proposal_columns: String,
}

/// Copies the setup of `source` onto the freshly created `target`, which starts at `start`.
pub(crate) async fn copy(source: i64, target: i64, start: &Stamp) -> laravel::Result<()> {
    let source_start = db::query!("SELECT start_time FROM event WHERE id = {source}")
        .scalar::<Stamp>()
        .await?
        .unwrap_or_default();
    let shift = match (start.timestamp(), source_start.timestamp()) {
        (Some(to), Some(from)) => to.as_microsecond().saturating_sub(from.as_microsecond()),
        _ => 0,
    };
    let mover = Mover { shift };
    copy_event_fields(source, target, &mover).await?;
    let spaces = copy_spaces(source, target).await?;
    copy_tracks(source, target, &spaces).await?;
    copy_time_slots(source, target, &mover).await?;
    let session_fields = copy_session_fields(source, target).await?;
    let personal_fields = copy_personal_fields(source, target).await?;
    let categories = copy_categories(source, target, &mover).await?;
    copy_requirements(source, &categories, &session_fields).await?;
    copy_settings(source, target, &session_fields, &personal_fields).await?;
    copy_enrollment(source, target, &mover).await?;
    db::query!(
        r#"INSERT INTO discount_rule (method, quantity, percent, "order", event_id)
           SELECT method, quantity, percent, "order", {target} FROM discount_rule
           WHERE event_id = {source} ORDER BY id"#
    )
    .insert()
    .await?;
    Ok(())
}

/// Django's `COPIED_FIELDS`, the proposal window moved with the dates.
async fn copy_event_fields(source: i64, target: i64, mover: &Mover) -> laravel::Result<()> {
    let window: Option<Moments> = db::query!(
        "SELECT id, proposal_start_time AS start_time, proposal_end_time AS end_time FROM event WHERE id = {source}"
    )
    .select_one_as()
    .await?;
    let (opens, closes) = window.map_or((None, None), |window| {
        (
            mover.optional(window.start_time.as_ref()),
            mover.optional(window.end_time.as_ref()),
        )
    });
    db::query!(
        "UPDATE event SET (address, allow_facilitator_session_edit, auto_confirm_sessions, description,
               parley_enabled, require_session_space, use_participants_label, use_session_cover_placeholders)
             = (SELECT address, allow_facilitator_session_edit, auto_confirm_sessions, description,
                    parley_enabled, require_session_space, use_participants_label, use_session_cover_placeholders
                FROM event WHERE id = {source}),
             proposal_start_time = {opens}, proposal_end_time = {closes}
         WHERE id = {target}"
    )
    .update()
    .await?;
    Ok(())
}

/// Django's `_copy_spaces`: every tree, top level first, keeping names, slugs and orders.
async fn copy_spaces(source: i64, target: i64) -> laravel::Result<Copied> {
    let spaces: Vec<Parented> = db::query!("SELECT id, parent_id FROM space WHERE event_id = {source} ORDER BY id")
        .select_as()
        .await?;
    let now = stored(laravel::now().timestamp());
    let mut copied = Copied::new();
    let mut queue: VecDeque<(i64, Option<i64>)> = spaces
        .iter()
        .filter(|space| space.parent_id.is_none())
        .map(|space| (space.id, None))
        .collect();
    while let Some((old, parent)) = queue.pop_front() {
        let new = db::query!(
            r#"INSERT INTO space (name, slug, creation_time, modification_time, capacity, "order", event_id,
                   description, location, programme_order, parent_id)
               SELECT name, slug, {now}, {now}, capacity, "order", {target}, description, location,
                   programme_order, {parent}
               FROM space WHERE id = {old}
               RETURNING id"#
        )
        .insert_returning_id()
        .await?
        .ok_or_else(|| laravel::abort(500))?;
        copied.insert(old, new);
        queue.extend(
            spaces
                .iter()
                .filter(|space| space.parent_id == Some(old))
                .map(|space| (space.id, Some(new))),
        );
    }
    Ok(copied)
}

/// Django's `_copy_tracks`: each track with the copies of its spaces and the same managers.
async fn copy_tracks(source: i64, target: i64, spaces: &Copied) -> laravel::Result<()> {
    let tracks = only_ids(
        db::query!("SELECT id FROM track WHERE event_id = {source} ORDER BY id")
            .select_as()
            .await?,
    );
    let now = stored(laravel::now().timestamp());
    for old in tracks {
        let new = db::query!(
            "INSERT INTO track (name, slug, is_public, creation_time, modification_time, event_id)
             SELECT name, slug, is_public, {now}, {now}, {target} FROM track WHERE id = {old}
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .ok_or_else(|| laravel::abort(500))?;
        let placed: Vec<TrackSpace> =
            db::query!("SELECT space_id FROM track_spaces WHERE track_id = {old} ORDER BY id")
                .select_as()
                .await?;
        for space in placed.iter().filter_map(|row| spaces.get(&row.space_id)) {
            db::query!("INSERT INTO track_spaces (track_id, space_id) VALUES ({new}, {space})")
                .insert()
                .await?;
        }
        db::query!(
            "INSERT INTO track_managers (track_id, user_id)
             SELECT {new}, user_id FROM track_managers WHERE track_id = {old} ORDER BY id"
        )
        .insert()
        .await?;
    }
    Ok(())
}

async fn copy_time_slots(source: i64, target: i64, mover: &Mover) -> laravel::Result<()> {
    let slots: Vec<Moments> =
        db::query!("SELECT id, start_time, end_time FROM time_slot WHERE event_id = {source} ORDER BY id")
            .select_as()
            .await?;
    for slot in slots {
        let start = mover.optional(slot.start_time.as_ref());
        let end = mover.optional(slot.end_time.as_ref());
        db::query!("INSERT INTO time_slot (start_time, end_time, event_id) VALUES ({start}, {end}, {target})")
            .insert()
            .await?;
    }
    Ok(())
}

#[derive(db::FromRow)]
struct Id {
    id: i64,
}

fn only_ids(rows: Vec<Id>) -> Vec<i64> {
    rows.into_iter().map(|row| row.id).collect()
}

/// Django's `_copy_fields` for session fields: each field, then its options.
async fn copy_session_fields(source: i64, target: i64) -> laravel::Result<Copied> {
    let mut copied = Copied::new();
    let fields = only_ids(
        db::query!("SELECT id FROM session_field WHERE event_id = {source} ORDER BY id")
            .select_as()
            .await?,
    );
    for old in fields {
        let new = db::query!(
            r#"INSERT INTO session_field (name, slug, field_type, "order", event_id, is_multiple, allow_custom,
                   help_text, question, max_length, icon, is_public, show_on_cards)
               SELECT name, slug, field_type, "order", {target}, is_multiple, allow_custom, help_text, question,
                   max_length, icon, is_public, show_on_cards
               FROM session_field WHERE id = {old}
               RETURNING id"#
        )
        .insert_returning_id()
        .await?
        .ok_or_else(|| laravel::abort(500))?;
        db::query!(
            r#"INSERT INTO session_field_option (label, value, "order", field_id)
               SELECT label, value, "order", {new} FROM session_field_option WHERE field_id = {old} ORDER BY id"#
        )
        .insert()
        .await?;
        copied.insert(old, new);
    }
    Ok(copied)
}

/// Django's `_copy_fields` for personal-data fields: each field, then its options.
async fn copy_personal_fields(source: i64, target: i64) -> laravel::Result<Copied> {
    let mut copied = Copied::new();
    let fields = only_ids(
        db::query!("SELECT id FROM personal_data_field WHERE event_id = {source} ORDER BY id")
            .select_as()
            .await?,
    );
    for old in fields {
        let new = db::query!(
            r#"INSERT INTO personal_data_field (name, slug, "order", event_id, field_type, is_multiple,
                   allow_custom, help_text, question, max_length, is_public, is_required)
               SELECT name, slug, "order", {target}, field_type, is_multiple, allow_custom, help_text, question,
                   max_length, is_public, is_required
               FROM personal_data_field WHERE id = {old}
               RETURNING id"#
        )
        .insert_returning_id()
        .await?
        .ok_or_else(|| laravel::abort(500))?;
        db::query!(
            r#"INSERT INTO personal_data_field_option (label, value, "order", field_id)
               SELECT label, value, "order", {new} FROM personal_data_field_option WHERE field_id = {old}
               ORDER BY id"#
        )
        .insert()
        .await?;
        copied.insert(old, new);
    }
    Ok(copied)
}

async fn copy_categories(source: i64, target: i64, mover: &Mover) -> laravel::Result<Copied> {
    let categories: Vec<Moments> =
        db::query!("SELECT id, start_time, end_time FROM proposal_category WHERE event_id = {source} ORDER BY id")
            .select_as()
            .await?;
    let mut copied = Copied::new();
    for category in categories {
        let old = category.id;
        let start = mover.optional(category.start_time.as_ref());
        let end = mover.optional(category.end_time.as_ref());
        let new = db::query!(
            "INSERT INTO proposal_category (name, slug, start_time, end_time, max_participants_limit,
                 min_participants_limit, event_id, durations, description, offer_claim_window, promotion_mode,
                 asks_availability)
             SELECT name, slug, {start}, {end}, max_participants_limit, min_participants_limit, {target},
                 durations, description, offer_claim_window, promotion_mode, asks_availability
             FROM proposal_category WHERE id = {old}
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .ok_or_else(|| laravel::abort(500))?;
        copied.insert(old, new);
    }
    Ok(copied)
}

#[derive(db::FromRow)]
struct Requirement {
    id: i64,
    category_id: i64,
    field_id: i64,
}

/// A requirement is copied only when both its category and its field were.
async fn copy_requirements(source: i64, categories: &Copied, fields: &Copied) -> laravel::Result<()> {
    let rows: Vec<Requirement> = db::query!(
        "SELECT r.id AS id, r.category_id AS category_id, r.field_id AS field_id
         FROM session_field_requirement r JOIN proposal_category c ON c.id = r.category_id
         WHERE c.event_id = {source} ORDER BY r.id"
    )
    .select_as()
    .await?;
    for row in rows {
        let (Some(category), Some(field)) = (categories.get(&row.category_id), fields.get(&row.field_id)) else {
            continue;
        };
        let old = row.id;
        db::query!(
            r#"INSERT INTO session_field_requirement (is_required, category_id, field_id, "order")
               SELECT is_required, {category}, {field}, "order" FROM session_field_requirement WHERE id = {old}"#
        )
        .insert()
        .await?;
    }
    Ok(())
}

/// Django's `_remap_columns`: a field column follows its field's copy, or is dropped.
fn remap_columns(stored_columns: &str, fields: &Copied) -> String {
    let columns: Vec<String> = serde_json::from_str(stored_columns).unwrap_or_default();
    let remapped: Vec<String> = columns
        .into_iter()
        .filter_map(|column| {
            let renamed = column.strip_prefix("field_").map(|old| {
                old.parse::<i64>()
                    .ok()
                    .and_then(|old| fields.get(&old))
                    .map(|new| format!("field_{new}"))
            });
            renamed.unwrap_or(Some(column))
        })
        .collect();
    serde_json::to_string(&remapped).unwrap_or_else(|_| "[]".to_owned())
}

/// Django's `_copy_settings`: the proposal settings, and the panel's column choices.
async fn copy_settings(
    source: i64,
    target: i64,
    session_fields: &Copied,
    personal_fields: &Copied,
) -> laravel::Result<()> {
    db::query!(
        "INSERT INTO event_proposal_settings (description, event_id, allow_anonymous_proposals)
         SELECT description, {target}, allow_anonymous_proposals FROM event_proposal_settings
         WHERE event_id = {source}"
    )
    .insert()
    .await?;
    let panel: Option<Columns> =
        db::query!("SELECT CAST(facilitator_columns AS TEXT) AS facilitator_columns, CAST(proposal_columns AS TEXT) AS proposal_columns FROM event_panel_settings WHERE event_id = {source}")
            .select_one_as()
            .await?;
    if let Some(panel) = panel {
        let facilitators = remap_columns(&panel.facilitator_columns, personal_fields);
        let proposals = remap_columns(&panel.proposal_columns, session_fields);
        let facilitators = crate::dialect::JsonText(&facilitators);
        let proposals = crate::dialect::JsonText(&proposals);
        db::query!(
            "INSERT INTO event_panel_settings (event_id, facilitator_columns, proposal_columns)
             VALUES ({target}, {facilitators}, {proposals})"
        )
        .insert()
        .await?;
    }
    Ok(())
}

/// The enrollment windows, moved with the dates, each with its domain rules.
async fn copy_enrollment(source: i64, target: i64, mover: &Mover) -> laravel::Result<()> {
    let windows: Vec<Moments> =
        db::query!("SELECT id, start_time, end_time FROM enrollment_config WHERE event_id = {source} ORDER BY id")
            .select_as()
            .await?;
    for window in windows {
        let old = window.id;
        let start = mover.optional(window.start_time.as_ref());
        let end = mover.optional(window.end_time.as_ref());
        let new = db::query!(
            "INSERT INTO enrollment_config (start_time, end_time, percentage_slots, event_id, limit_to_end_time,
                 banner_text, max_waitlist_sessions, restrict_to_configured_users, allow_anonymous_enrollment)
             SELECT {start}, {end}, percentage_slots, {target}, limit_to_end_time, banner_text,
                 max_waitlist_sessions, restrict_to_configured_users, allow_anonymous_enrollment
             FROM enrollment_config WHERE id = {old}
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .ok_or_else(|| laravel::abort(500))?;
        db::query!(
            "INSERT INTO domain_enrollment_config (domain, allowed_slots_per_user, enrollment_config_id)
             SELECT domain, allowed_slots_per_user, {new} FROM domain_enrollment_config
             WHERE enrollment_config_id = {old} ORDER BY id"
        )
        .insert()
        .await?;
    }
    Ok(())
}
