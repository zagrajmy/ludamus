//! Django's `ImportFieldLayoutService.apply_field_layout` (`mills/propose/field_layout.py`):
//! every imported proposal brought to the recipe's current fields from the row its log entry
//! keeps, gaps filled and unmapped answers dropped, then orphan field definitions pruned.

use indexmap::IndexMap;
use laravel::db;

use crate::import::engine::{self, FieldIds};
use crate::import::mapping::{ImportRow, field_values, resolve_builtins};
use crate::import::settings::ImportSettings;
use crate::stamp::Stamp;

type Tx<'a, 'b> = &'a mut db::AnyTransaction<'b>;

/// Django's `ApplyFieldLayoutResult`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct LayoutResult {
    pub(crate) sessions_processed: i64,
    pub(crate) session_values_added: i64,
    pub(crate) session_values_removed: i64,
    pub(crate) personal_added: i64,
    pub(crate) personal_removed: i64,
    pub(crate) session_fields_pruned: i64,
    pub(crate) personal_fields_pruned: i64,
    pub(crate) builtins_filled: i64,
    pub(crate) links_filled: i64,
}

const fn add(total: &mut i64, more: i64) {
    *total = total.saturating_add(more);
}

fn len<T>(items: &[T]) -> i64 {
    i64::try_from(items.len()).unwrap_or_default()
}

async fn ids(tx: Tx<'_, '_>, which: &str, session_id: i64) -> laravel::Result<Vec<i64>> {
    let rows: Vec<(i64,)> = match which {
        "facilitators" => db::query!(
            tx,
            "SELECT facilitator_id FROM session_facilitators WHERE session_id = {session_id} ORDER BY facilitator_id"
        ),
        "tracks" => db::query!(
            tx,
            "SELECT track_id FROM session_tracks WHERE session_id = {session_id}"
        ),
        "availability" => db::query!(
            tx,
            "SELECT id FROM session_availability WHERE session_id = {session_id}"
        ),
        "slots" => db::query!(
            tx,
            "SELECT timeslot_id FROM session_time_slots WHERE session_id = {session_id}"
        ),
        _ => db::query!(
            tx,
            "SELECT field_id FROM session_field_value WHERE session_id = {session_id}"
        ),
    }
    .select_as()
    .await?;
    Ok(rows.into_iter().map(|(found,)| found).collect())
}

/// Django's `apply_field_layout`, in one transaction.
///
/// # Errors
///
/// Returns the database's error.
pub(crate) async fn apply(
    tx: Tx<'_, '_>,
    event_id: i64,
    integration_id: i64,
    now: &Stamp,
) -> laravel::Result<LayoutResult> {
    let settings_json = db::query!(
        tx,
        "SELECT settings_json FROM event_integration WHERE id = {integration_id} AND event_id = {event_id}"
    )
    .scalar::<String>()
    .await?
    .unwrap_or_default();
    let settings = ImportSettings::read(&settings_json);
    let entries: Vec<(Option<i64>, String)> = db::query!(
        tx,
        "SELECT session_id, response_json FROM import_log_entry
          WHERE integration_id = {integration_id} AND status = 'success' ORDER BY attempted_at DESC, id DESC"
    )
    .select_as()
    .await?;
    let mut result = LayoutResult::default();
    let (field_ids, _) = engine::provision_fields(tx, event_id, &settings).await?;
    for (session_id, response_json) in entries {
        let Some(session_id) = session_id else {
            continue;
        };
        let row = ImportRow::decode(&response_json);
        relayout(
            tx,
            (event_id, session_id),
            (&settings, &row),
            (&field_ids, now),
            &mut result,
        )
        .await?;
    }
    prune(tx, event_id, &mut result).await?;
    crate::note!(
        event_id,
        integration_id,
        sessions = result.sessions_processed,
        "import field layout applied"
    );
    Ok(result)
}

/// One imported proposal brought to the recipe's layout.
async fn relayout(
    tx: Tx<'_, '_>,
    (event_id, session_id): (i64, i64),
    (settings, row): (&ImportSettings, &ImportRow),
    (field_ids, now): (&FieldIds, &Stamp),
    result: &mut LayoutResult,
) -> laravel::Result<()> {
    let filled = fill_session(tx, (event_id, session_id), (settings, row), now).await?;
    add(&mut result.builtins_filled, filled.0);
    add(&mut result.links_filled, filled.1);
    let answered = ids(tx, "values", session_id).await?;
    let wanted: IndexMap<String, i64> = field_ids
        .session
        .iter()
        .filter(|(_, id)| !answered.contains(id))
        .map(|(header, id)| (header.clone(), *id))
        .collect();
    let values = field_values(&wanted, settings, row, &settings.definitions.session_fields).unwrap_or_default();
    for (field_id, answer) in &values {
        let json = answer.json();
        let value = crate::dialect::JsonText(&json);
        db::query!(
            tx,
            "INSERT INTO session_field_value (creation_time, modification_time, field_id, session_id, value)
             VALUES ({now}, {now}, {field_id}, {session_id}, {value})
             ON CONFLICT (session_id, field_id) DO UPDATE SET value = excluded.value"
        )
        .insert()
        .await?;
    }
    add(&mut result.session_values_added, len(&values));
    let desired: Vec<i64> = field_ids.session.values().copied().collect();
    for field_id in answered.iter().filter(|id| !desired.contains(id)) {
        let removed = db::query!(
            tx,
            "DELETE FROM session_field_value WHERE session_id = {session_id} AND field_id = {field_id}"
        )
        .delete()
        .await?;
        add(
            &mut result.session_values_removed,
            i64::try_from(removed).unwrap_or_default(),
        );
    }
    let (added, removed) = reconcile_personal(tx, (event_id, session_id), (settings, row), field_ids, now).await?;
    add(&mut result.personal_added, added);
    add(&mut result.personal_removed, removed);
    add(&mut result.sessions_processed, 1);
    Ok(())
}

/// Django's orphan pruning: the event's fields no proposal answers any more.
async fn prune(tx: Tx<'_, '_>, event_id: i64, result: &mut LayoutResult) -> laravel::Result<()> {
    let session_fields = db::query!(
        tx,
        "DELETE FROM session_field WHERE event_id = {event_id}
            AND NOT EXISTS (SELECT 1 FROM session_field_value v WHERE v.field_id = session_field.id)"
    )
    .delete()
    .await?;
    result.session_fields_pruned = i64::try_from(session_fields).unwrap_or_default();
    let personal_fields = db::query!(
        tx,
        "DELETE FROM personal_data_field WHERE event_id = {event_id}
            AND NOT EXISTS (SELECT 1 FROM personal_data_field_value v WHERE v.field_id = personal_data_field.id)"
    )
    .delete()
    .await?;
    result.personal_fields_pruned = i64::try_from(personal_fields).unwrap_or_default();
    Ok(())
}

/// Django's `_fill_missing_builtins`, `_fill_missing_category`, `_fill_missing_facilitators`,
/// `_fill_missing_availability` and `_fill_missing_tracks`: built-ins and links filled.
async fn fill_session(
    tx: Tx<'_, '_>,
    (event_id, session_id): (i64, i64),
    (settings, row): (&ImportSettings, &ImportRow),
    now: &Stamp,
) -> laravel::Result<(i64, i64)> {
    let (mut builtins_filled, mut links_filled) = (0_i64, 0_i64);
    let builtins = resolve_builtins(settings, row).ok();
    if let Some(email) = builtins
        .as_ref()
        .map(|builtins| builtins.contact_email.clone())
        .filter(|email| !email.is_empty())
    {
        let changed = db::query!(
            tx,
            "UPDATE session SET contact_email = {email}, modification_time = {now} WHERE id = {session_id} AND contact_email = ''"
        )
        .update()
        .await?;
        add(&mut builtins_filled, i64::try_from(changed).unwrap_or_default());
    }
    let category = db::query!(tx, "SELECT category_id FROM session WHERE id = {session_id}")
        .scalar::<Option<i64>>()
        .await?
        .flatten();
    if category.is_none()
        && let Ok(Some(category_id)) = engine::category_id(tx, event_id, (settings, row)).await
    {
        db::query!(
            tx,
            "UPDATE session SET category_id = {category_id}, modification_time = {now} WHERE id = {session_id}"
        )
        .update()
        .await?;
        add(&mut builtins_filled, 1);
    }
    if ids(tx, "facilitators", session_id).await?.is_empty()
        && let Some(builtins) = &builtins
        && let Ok(Some(facilitator_id)) =
            engine::facilitator_id(tx, event_id, (settings, row), &builtins.display_name, now).await
    {
        db::query!(
            tx,
            "INSERT INTO session_facilitators (session_id, facilitator_id) VALUES ({session_id}, {facilitator_id})"
        )
        .insert()
        .await?;
        add(&mut links_filled, 1);
    }
    if ids(tx, "availability", session_id).await?.is_empty()
        && ids(tx, "slots", session_id).await?.is_empty()
        && let Ok(offered) = engine::availability(settings, row)
        && !offered.is_empty()
    {
        for (day, part) in &offered {
            let part = part.value();
            let Ok(day) = day.parse::<laravel::time::civil::Date>() else {
                continue;
            };
            db::query!(
                tx,
                "INSERT INTO session_availability (day, part, session_id) VALUES ({day}, {part}, {session_id})"
            )
            .insert()
            .await?;
        }
        add(&mut links_filled, len(&offered));
    }
    if ids(tx, "tracks", session_id).await?.is_empty()
        && let Ok(tracks) = engine::track_ids(tx, event_id, (settings, row), now).await
        && !tracks.is_empty()
    {
        for track_id in &tracks {
            db::query!(
                tx,
                "INSERT INTO session_tracks (session_id, track_id) VALUES ({session_id}, {track_id})"
            )
            .insert()
            .await?;
        }
        add(&mut links_filled, len(&tracks));
    }
    Ok((builtins_filled, links_filled))
}

/// Django's `_reconcile_personal_for_session`: each host's gaps filled, unmapped answers dropped.
async fn reconcile_personal(
    tx: Tx<'_, '_>,
    (event_id, session_id): (i64, i64),
    (settings, row): (&ImportSettings, &ImportRow),
    field_ids: &FieldIds,
    now: &Stamp,
) -> laravel::Result<(i64, i64)> {
    let desired: Vec<i64> = field_ids.personal.values().copied().collect();
    let (mut added, mut removed) = (0_i64, 0_i64);
    for facilitator_id in ids(tx, "facilitators", session_id).await? {
        let existing: Vec<(i64,)> = db::query!(
            tx,
            "SELECT field_id FROM personal_data_field_value WHERE facilitator_id = {facilitator_id} AND event_id = {event_id}"
        )
        .select_as()
        .await?;
        let existing: Vec<i64> = existing.into_iter().map(|(id,)| id).collect();
        let wanted: IndexMap<String, i64> = field_ids
            .personal
            .iter()
            .filter(|(_, id)| !existing.contains(id))
            .map(|(header, id)| (header.clone(), *id))
            .collect();
        let missing = field_values(&wanted, settings, row, &settings.definitions.personal_fields).unwrap_or_default();
        for (field_id, answer) in &missing {
            let json = answer.json();
            let value = crate::dialect::JsonText(&json);
            db::query!(
                tx,
                "INSERT INTO personal_data_field_value (value, creation_time, modification_time, event_id, field_id, facilitator_id)
                 VALUES ({value}, {now}, {now}, {event_id}, {field_id}, {facilitator_id})"
            )
            .insert()
            .await?;
        }
        add(&mut added, len(&missing));
        for field_id in existing.iter().filter(|id| !desired.contains(id)) {
            let gone = db::query!(
                tx,
                "DELETE FROM personal_data_field_value WHERE facilitator_id = {facilitator_id} AND field_id = {field_id}"
            )
            .delete()
            .await?;
            add(&mut removed, i64::try_from(gone).unwrap_or_default());
        }
    }
    Ok((added, removed))
}
