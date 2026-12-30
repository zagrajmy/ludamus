//! Django's `ImportEngine` (`mills/propose/engine.py`): response rows made into proposals,
//! with the fields, hosts, tracks and categories they name provisioned on the way, one log
//! entry per row. Every write goes through the caller's transaction; each row runs inside a
//! savepoint, so a row the database refuses rolls back alone.

use indexmap::IndexMap;
use laravel::db;

use crate::import::mapping::{
    self, Answer, Builtins, ImportRow, Skip, cell, chosen_entities, dedup_ident, extract_identity, field_values,
    resolve_builtins,
};
use crate::import::session::{NewSession, insert_session};
use crate::import::settings::{AVAILABILITY_TARGET, DayPart, FieldDefinition, ImportSettings};
use crate::slugs::{self, InEvent};
use crate::stamp::Stamp;

type Tx<'a, 'b> = &'a mut db::AnyTransaction<'b>;

const FIELD_MAX_LENGTH: i64 = 255;
const DEFAULT_CLAIM_WINDOW: crate::dialect::DjangoDuration = crate::dialect::DjangoDuration(86_400_000_000);

/// Django's `ImportLogStatus`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Status {
    Success,
    Skipped,
}

impl Status {
    pub(crate) const fn value(self) -> &'static str {
        match self {
            Self::Success => "success",
            Self::Skipped => "skipped",
        }
    }
}

/// Django's `ImportLogEntryCreateData`.
pub(crate) struct LogEntry<'a> {
    pub(crate) integration_id: i64,
    pub(crate) row_index: i64,
    pub(crate) status: Status,
    pub(crate) reason: &'a str,
    pub(crate) response_json: &'a str,
    pub(crate) title: &'a str,
    pub(crate) display_name: &'a str,
    pub(crate) session_id: Option<i64>,
}

/// Django's `ImportLogEntryRepository.upsert`: one entry per integration and row, the latest
/// attempt's.
///
/// # Errors
///
/// Returns the database's error.
pub(crate) async fn upsert_log(tx: Tx<'_, '_>, entry: &LogEntry<'_>, now: &Stamp) -> laravel::Result<()> {
    let LogEntry {
        integration_id,
        row_index,
        status,
        reason,
        response_json,
        title,
        display_name,
        session_id,
    } = *entry;
    let status = status.value();
    db::query!(
        tx,
        "INSERT INTO import_log_entry (row_index, status, reason, response_json, title, display_name, attempted_at,
             integration_id, session_id)
         VALUES ({row_index}, {status}, {reason}, {response_json}, {title}, {display_name}, {now}, {integration_id},
             {session_id})
         ON CONFLICT (integration_id, row_index) DO UPDATE SET status = excluded.status, reason = excluded.reason,
             response_json = excluded.response_json, title = excluded.title, display_name = excluded.display_name,
             attempted_at = excluded.attempted_at, session_id = excluded.session_id"
    )
    .insert()
    .await?;
    Ok(())
}

/// Django's `ProposalImportResult`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct ImportResult {
    pub(crate) created: i64,
    pub(crate) fields_created: i64,
    pub(crate) skipped: i64,
    pub(crate) duplicates: i64,
}

/// Django's `MissingKeyColumnsError`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct MissingKeyColumns(pub(crate) Vec<String>);

/// Django's `FieldIdsByHeader`.
#[derive(Debug, Clone, Default)]
pub(crate) struct FieldIds {
    pub(crate) session: IndexMap<String, i64>,
    pub(crate) personal: IndexMap<String, i64>,
}

/// Why a row was not made: Django's `RowSkippedError`, `DuplicateRowError` and
/// `DatabaseConstraintError`.
pub(crate) enum RowRefusal {
    Skip(Skip),
    Duplicate {
        session_id: i64,
        adopt_ident: String,
    },
    Database(String),
    /// Not the row's doing (a lost connection, a broken statement): the import stops.
    Fault(laravel::Error),
}

/// SQLSTATE class 22, "data exception": a text too long for its column, a number out of range.
const DATA_EXCEPTION: &str = "22";
/// SQLite numbers its errors instead, in fewer digits.
const SQLSTATE_LENGTH: usize = 5;

/// Django's `IntegrityError` and `DataError`: the database refused the row's own values.
fn refused_the_values(error: &laravel::Error) -> bool {
    db::is_unique_violation(error)
        || db::is_foreign_key_violation(error)
        || db::is_check_violation(error)
        || holds_bad_data(error)
}

fn holds_bad_data(error: &laravel::Error) -> bool {
    error
        .downcast_ref::<db::sqlx::Error>()
        .and_then(db::sqlx::Error::as_database_error)
        .and_then(db::sqlx::error::DatabaseError::code)
        .is_some_and(|code| code.len() == SQLSTATE_LENGTH && code.starts_with(DATA_EXCEPTION))
}

impl From<Skip> for RowRefusal {
    fn from(skip: Skip) -> Self {
        Self::Skip(skip)
    }
}

impl From<laravel::Error> for RowRefusal {
    fn from(error: laravel::Error) -> Self {
        if refused_the_values(&error) {
            Self::Database(error.to_string())
        } else {
            Self::Fault(error)
        }
    }
}

/// Django's `transaction.savepoint()`: what `work` wrote is kept when it succeeds, and taken
/// back alone when it does not.
///
/// NOTE: a savepoint begun with SQL would not do. The transaction refuses every statement after a
/// failed one until a savepoint of its own is rolled back.
async fn savepoint<T>(
    tx: Tx<'_, '_>,
    work: impl AsyncFnOnce(Tx<'_, '_>) -> Result<T, RowRefusal>,
) -> Result<T, RowRefusal> {
    let mut point = tx.begin().await?;
    let made = point.scope(async |inner| Ok(work(inner).await)).await?;
    if made.is_ok() {
        point.commit().await?;
    } else {
        point.rollback().await?;
    }
    made
}

/// Django's `_guard_key_columns`: the configured key columns, each in the sheet.
///
/// # Errors
///
/// The columns the first row lacks.
pub(crate) fn guard_key_columns(
    settings: &ImportSettings,
    rows: &[(usize, ImportRow)],
) -> Result<(), MissingKeyColumns> {
    let Some((_, sample)) = rows.first() else {
        return Ok(());
    };
    let missing: Vec<String> = settings
        .unique_key_columns
        .iter()
        .chain(&settings.facilitator_key_columns)
        .filter(|column| !sample.has_column(column))
        .cloned()
        .collect();
    if missing.is_empty() {
        Ok(())
    } else {
        Err(MissingKeyColumns(missing))
    }
}

/// Django's `import_rows`, inside the caller's transaction.
///
/// # Errors
///
/// Returns the database's error for anything but a row's own failure.
pub(crate) async fn import_rows(
    tx: Tx<'_, '_>,
    (event_id, integration_id): (i64, i64),
    settings: &ImportSettings,
    rows: &[(usize, ImportRow)],
    now: &Stamp,
) -> laravel::Result<Result<ImportResult, MissingKeyColumns>> {
    if let Err(missing) = guard_key_columns(settings, rows) {
        return Ok(Err(missing));
    }
    let mut result = ImportResult::default();
    let (field_ids, fields_created) = provision_fields(tx, event_id, settings).await?;
    result.fields_created = fields_created;
    for (row_index, row) in rows {
        let (title, display_name) = extract_identity(settings, row);
        let response_json = row.encode();
        let row_index = i64::try_from(*row_index).unwrap_or_default();
        let mut entry = LogEntry {
            integration_id,
            row_index,
            status: Status::Success,
            reason: "",
            response_json: &response_json,
            title: &title,
            display_name: &display_name,
            session_id: None,
        };
        let made = savepoint(tx, async |row_tx| {
            create_proposal(row_tx, event_id, (settings, row), &field_ids, now).await
        })
        .await;
        let reason;
        match made {
            Ok(session_id) => {
                entry.session_id = Some(session_id);
                result.created = result.created.saturating_add(1);
            }
            Err(RowRefusal::Duplicate {
                session_id,
                adopt_ident,
            }) => {
                if !adopt_ident.is_empty() {
                    adopt(tx, session_id, &adopt_ident).await?;
                }
                entry.session_id = Some(session_id);
                result.duplicates = result.duplicates.saturating_add(1);
            }
            Err(RowRefusal::Fault(error)) => return Err(error),
            Err(RowRefusal::Skip(Skip(why)) | RowRefusal::Database(why)) => {
                reason = why;
                entry.status = Status::Skipped;
                entry.reason = &reason;
                result.skipped = result.skipped.saturating_add(1);
            }
        }
        upsert_log(tx, &entry, now).await?;
    }
    crate::note!(
        event_id,
        integration_id,
        created = result.created,
        skipped = result.skipped,
        duplicates = result.duplicates,
        fields_created = result.fields_created,
        "proposal import rows written"
    );
    Ok(Ok(result))
}

/// A pre-ident session matched by title and email takes the row's ident, unless a concurrent
/// import claimed it first.
async fn adopt(tx: Tx<'_, '_>, session_id: i64, ident: &str) -> laravel::Result<()> {
    let adopted = savepoint(tx, async |row_tx| {
        db::query!(row_tx, "UPDATE session SET ident = {ident} WHERE id = {session_id}")
            .update()
            .await?;
        Ok(())
    })
    .await;
    match adopted {
        Err(RowRefusal::Database(why)) => {
            crate::note!(session_id, why, "import ident not adopted");
            Ok(())
        }
        Err(RowRefusal::Fault(error)) => Err(error),
        Ok(()) | Err(RowRefusal::Skip(_) | RowRefusal::Duplicate { .. }) => Ok(()),
    }
}

/// Django's `field_setup`: a definition's type, options, multiple and custom flags.
fn field_setup(definition: Option<&FieldDefinition>) -> (String, Vec<String>, bool, bool) {
    definition.map_or_else(
        || ("text".to_owned(), Vec::new(), false, false),
        |definition| {
            (
                definition.kind.clone(),
                definition.options.clone(),
                definition.multiple,
                definition.allow_custom,
            )
        },
    )
}

fn field_name(definition: Option<&FieldDefinition>, slug: &str) -> String {
    definition
        .map(|definition| definition.name.clone())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| slug.to_owned())
}

/// Django's `provision_fields`: each new-field target's field, found by slug or made from its
/// definition, by header.
///
/// # Errors
///
/// Returns the database's error.
pub(crate) async fn provision_fields(
    tx: Tx<'_, '_>,
    event_id: i64,
    settings: &ImportSettings,
) -> laravel::Result<(FieldIds, i64)> {
    let mut ids = FieldIds::default();
    let mut created: i64 = 0;
    for (header, target) in &settings.questions {
        let to = target.to();
        if let Some(slug) = to.strip_prefix("field.") {
            let definition = settings.definitions.session_fields.get(slug);
            let (id, new) = provision(tx, (InEvent::SessionField, event_id), slug, header, definition).await?;
            ids.session.insert(header.clone(), id);
            created = created.saturating_add(i64::from(new));
        } else if let Some(slug) = to.strip_prefix("personal.") {
            let definition = settings.definitions.personal_fields.get(slug);
            let (id, new) = provision(tx, (InEvent::PersonalDataField, event_id), slug, header, definition).await?;
            ids.personal.insert(header.clone(), id);
            created = created.saturating_add(i64::from(new));
        }
    }
    Ok((ids, created))
}

async fn provision(
    tx: Tx<'_, '_>,
    (table, event_id): (InEvent, i64),
    slug: &str,
    question: &str,
    definition: Option<&FieldDefinition>,
) -> laravel::Result<(i64, bool)> {
    let personal = matches!(table, InEvent::PersonalDataField);
    let found = if personal {
        db::query!(
            tx,
            "SELECT id FROM personal_data_field WHERE event_id = {event_id} AND slug = {slug}"
        )
    } else {
        db::query!(
            tx,
            "SELECT id FROM session_field WHERE event_id = {event_id} AND slug = {slug}"
        )
    }
    .scalar::<i64>()
    .await?;
    if let Some(id) = found {
        return Ok((id, false));
    }
    let (kind, options, multiple, allow_custom) = field_setup(definition);
    let select = kind == "select";
    let (multiple, allow_custom) = (multiple && select, allow_custom && select);
    let name = field_name(definition, slug);
    let field_slug = slugs::unique_in_event(table, event_id, slugs::base(slug, "field")).await?;
    let id = if personal {
        db::query!(
            tx,
            "INSERT INTO personal_data_field (name, slug, \"order\", event_id, field_type, is_multiple, allow_custom,
                 help_text, question, max_length, is_public, is_required)
             VALUES ({name}, {field_slug}, 0, {event_id}, {kind}, {multiple}, {allow_custom}, '', {question},
                 {FIELD_MAX_LENGTH}, FALSE, FALSE)
             RETURNING id"
        )
    } else {
        db::query!(
            tx,
            "INSERT INTO session_field (name, slug, field_type, \"order\", event_id, is_multiple, allow_custom,
                 help_text, question, max_length, icon, is_public, show_on_cards)
             VALUES ({name}, {field_slug}, {kind}, 0, {event_id}, {multiple}, {allow_custom}, '', {question},
                 {FIELD_MAX_LENGTH}, '', FALSE, TRUE)
             RETURNING id"
        )
    }
    .insert_returning_id()
    .await?
    .ok_or_else(|| laravel::Error::msg("field not inserted"))?;
    if select {
        for (order, raw) in (0_i64..).zip(&options) {
            let label = raw.trim();
            if label.is_empty() {
                continue;
            }
            if personal {
                db::query!(
                    tx,
                    "INSERT INTO personal_data_field_option (label, value, \"order\", field_id)
                     VALUES ({label}, {label}, {order}, {id})"
                )
            } else {
                db::query!(
                    tx,
                    "INSERT INTO session_field_option (label, value, \"order\", field_id)
                     VALUES ({label}, {label}, {order}, {id})"
                )
            }
            .insert()
            .await?;
        }
    }
    crate::note!(event_id, field_id = id, field = %field_slug, personal, "import provisioned a field");
    Ok((id, true))
}

/// Django's `_resolve_ident`.
async fn resolve_ident(
    tx: Tx<'_, '_>,
    event_id: i64,
    settings: &ImportSettings,
    row: &ImportRow,
    builtins: &Builtins,
) -> Result<String, RowRefusal> {
    if settings.unique_key_columns.is_empty() {
        return Ok(String::new());
    }
    let identity = key_identity(settings, row, &settings.unique_key_columns)?;
    if identity.trim_matches(|c| c == '-' || c == ' ').is_empty() {
        let quoted: Vec<String> = settings.unique_key_columns.iter().map(|c| mapping::repr(c)).collect();
        return Err(Skip(format!("unique-key columns are all blank: {}", quoted.join(", "))).into());
    }
    let ident = dedup_ident(event_id, &identity);
    let existing: Option<(i64, bool)> = db::query!(
        tx,
        "SELECT id, deleted_at IS NOT NULL FROM session WHERE event_id = {event_id} AND ident = {ident}
          ORDER BY id LIMIT 1"
    )
    .select_as()
    .await?
    .into_iter()
    .next();
    if let Some((session_id, deleted)) = existing {
        if deleted {
            // NOTE: Django logs the database's words about the unique ident here.
            return Err(Skip("the proposal made from this row was deleted".to_owned()).into());
        }
        return Err(RowRefusal::Duplicate {
            session_id,
            adopt_ident: String::new(),
        });
    }
    if !builtins.title.is_empty() && !builtins.contact_email.is_empty() {
        let (title, email) = (&builtins.title, &builtins.contact_email);
        let legacy: Vec<(i64,)> = db::query!(
            tx,
            "SELECT id FROM session WHERE event_id = {event_id} AND title = {title} AND contact_email = {email}
               AND ident = '' AND deleted_at IS NULL"
        )
        .select_as()
        .await?;
        if let [(session_id,)] = legacy.as_slice() {
            return Err(RowRefusal::Duplicate {
                session_id: *session_id,
                adopt_ident: ident,
            });
        }
    }
    Ok(ident)
}

fn key_identity(settings: &ImportSettings, row: &ImportRow, columns: &[String]) -> Result<String, Skip> {
    let parts = columns
        .iter()
        .map(|column| cell(settings.questions.get(column), row, column))
        .collect::<Result<Vec<String>, Skip>>()?;
    Ok(parts.join("-"))
}

/// Django's `_facilitator_ident`.
fn facilitator_ident(event_id: i64, settings: &ImportSettings, row: &ImportRow) -> Result<String, Skip> {
    if settings.facilitator_key_columns.is_empty() {
        return Ok(String::new());
    }
    let identity = key_identity(settings, row, &settings.facilitator_key_columns)?;
    if identity.trim_matches(|c| c == '-' || c == ' ').is_empty() {
        let quoted: Vec<String> = settings
            .facilitator_key_columns
            .iter()
            .map(|c| mapping::repr(c))
            .collect();
        return Err(Skip(format!(
            "facilitator-key columns are all blank: {}",
            quoted.join(", ")
        )));
    }
    Ok(dedup_ident(event_id, &identity))
}

#[derive(db::FromRow)]
struct Facilitator {
    id: i64,
    ident: String,
    deleted: bool,
}

/// Django's `facilitator_id`: the row's host, matched or made; none for a blank name.
pub(crate) async fn facilitator_id(
    tx: Tx<'_, '_>,
    event_id: i64,
    (settings, row): (&ImportSettings, &ImportRow),
    display_name: &str,
    now: &Stamp,
) -> Result<Option<i64>, RowRefusal> {
    let clean = display_name.trim();
    if clean.is_empty() {
        return Ok(None);
    }
    let ident = facilitator_ident(event_id, settings, row)?;
    if let Some(matched) = match_facilitator(tx, event_id, &ident, clean).await? {
        if matched.deleted {
            let id = matched.id;
            db::query!(tx, "UPDATE facilitator SET deleted_at = NULL WHERE id = {id}")
                .update()
                .await?;
            let changes = r#"[{"field": "deleted", "field_id": null, "old": "yes", "new": ""}]"#;
            let changes = crate::dialect::JsonText(changes);
            db::query!(
                tx,
                "INSERT INTO facilitator_change_log (changes, creation_time, event_id, facilitator_id, user_id)
                 VALUES ({changes}, {now}, {event_id}, {id}, NULL)"
            )
            .insert()
            .await?;
            crate::note!(event_id, facilitator_id = id, "import restored a deleted facilitator");
        }
        return Ok(Some(matched.id));
    }
    let slug = slugs::unique_in_event(InEvent::Facilitator, event_id, slugs::base(clean, "facilitator")).await?;
    let id = db::query!(
        tx,
        "INSERT INTO facilitator (display_name, slug, event_id, user_id, accreditation_type, internal_comment,
             organizer_id, ident, guild_id, is_collective, deleted_at)
         VALUES ({clean}, {slug}, {event_id}, NULL, 'none', '', NULL, {ident}, NULL, FALSE, NULL) RETURNING id"
    )
    .insert_returning_id()
    .await?
    .ok_or_else(|| laravel::Error::msg("facilitator not inserted"))?;
    Ok(Some(id))
}

async fn match_facilitator(
    tx: Tx<'_, '_>,
    event_id: i64,
    ident: &str,
    display_name: &str,
) -> laravel::Result<Option<Facilitator>> {
    if !ident.is_empty() {
        let found: Option<Facilitator> = db::query!(
            tx,
            "SELECT id, ident, deleted_at IS NOT NULL AS deleted FROM facilitator
              WHERE event_id = {event_id} AND ident = {ident} ORDER BY id LIMIT 1"
        )
        .select_one_as()
        .await?;
        if found.is_some() {
            return Ok(found);
        }
    }
    let slug = slugs::base(display_name, "facilitator");
    let existing: Option<Facilitator> = db::query!(
        tx,
        "SELECT id, ident, deleted_at IS NOT NULL AS deleted FROM facilitator WHERE event_id = {event_id} AND slug = {slug}"
    )
    .select_one_as()
    .await?;
    let Some(existing) = existing else {
        return Ok(None);
    };
    if existing.ident.is_empty() {
        if !ident.is_empty() {
            let id = existing.id;
            db::query!(tx, "UPDATE facilitator SET ident = {ident} WHERE id = {id}")
                .update()
                .await?;
        }
        return Ok(Some(existing));
    }
    Ok(ident.is_empty().then_some(existing))
}

/// Django's `availability`: the parts of days the row's chosen options name, in order.
pub(crate) fn availability(settings: &ImportSettings, row: &ImportRow) -> Result<Vec<(String, DayPart)>, Skip> {
    let mut offered: Vec<(String, DayPart)> = Vec::new();
    for (header, target) in &settings.questions {
        if target.to() != AVAILABILITY_TARGET {
            continue;
        }
        let answer = cell(Some(target), row, header)?;
        let chosen: Vec<&str> = answer.split(',').map(str::trim).collect();
        for (option, spec) in &target.values {
            if !chosen.contains(&option.as_str()) {
                continue;
            }
            for entry in spec.availabilities() {
                let key = (entry.day.clone(), entry.part);
                if !offered.contains(&key) {
                    offered.push(key);
                }
            }
        }
    }
    offered.sort();
    Ok(offered)
}

/// Django's `track_ids`: each chosen track, provisioned by slug.
pub(crate) async fn track_ids(
    tx: Tx<'_, '_>,
    event_id: i64,
    (settings, row): (&ImportSettings, &ImportRow),
    now: &Stamp,
) -> Result<Vec<i64>, RowRefusal> {
    let mut ids: Vec<i64> = Vec::new();
    for (header, target) in &settings.questions {
        if target.to() != "track" {
            continue;
        }
        for entity in chosen_entities(target, &cell(Some(target), row, header)?) {
            let (name, slug) = (&entity.name, &entity.slug);
            let found = db::query!(tx, "SELECT id FROM track WHERE event_id = {event_id} AND slug = {slug}")
                .scalar::<i64>()
                .await?;
            let found = match found {
                Some(id) => Some(id),
                None => db::query!(
                    tx,
                    "SELECT id FROM track WHERE event_id = {event_id} AND LOWER(name) = LOWER({name}) ORDER BY id LIMIT 1"
                )
                .scalar::<i64>()
                .await?,
            };
            let id = match found {
                Some(id) => id,
                None => db::query!(
                    tx,
                    "INSERT INTO track (name, slug, is_public, creation_time, modification_time, event_id)
                     VALUES ({name}, {slug}, TRUE, {now}, {now}, {event_id}) RETURNING id"
                )
                .insert_returning_id()
                .await?
                .ok_or_else(|| laravel::Error::msg("track not inserted"))?,
            };
            if !ids.contains(&id) {
                ids.push(id);
            }
        }
    }
    Ok(ids)
}

/// Django's `category_id`: the first chosen category, provisioned by slug.
pub(crate) async fn category_id(
    tx: Tx<'_, '_>,
    event_id: i64,
    (settings, row): (&ImportSettings, &ImportRow),
) -> Result<Option<i64>, RowRefusal> {
    for (header, target) in &settings.questions {
        if target.to() != "category" {
            continue;
        }
        if let Some(entity) = chosen_entities(target, &cell(Some(target), row, header)?)
            .into_iter()
            .next()
        {
            let (name, slug) = (&entity.name, &entity.slug);
            let found = db::query!(
                tx,
                "SELECT id FROM proposal_category WHERE event_id = {event_id} AND slug = {slug}"
            )
            .scalar::<i64>()
            .await?;
            if let Some(id) = found {
                return Ok(Some(id));
            }
            let id = db::query!(
                tx,
                "INSERT INTO proposal_category (name, slug, start_time, end_time, max_participants_limit,
                     min_participants_limit, event_id, durations, description, offer_claim_window,
                     promotion_mode, asks_availability)
                 VALUES ({name}, {slug}, NULL, NULL, 0, 0, {event_id}, '[]', '', CAST({DEFAULT_CLAIM_WINDOW} AS INTERVAL),
                     'auto', FALSE)
                 RETURNING id"
            )
            .insert_returning_id()
            .await?
            .ok_or_else(|| laravel::Error::msg("category not inserted"))?;
            return Ok(Some(id));
        }
    }
    Ok(None)
}

async fn save_session_values(
    tx: Tx<'_, '_>,
    session_id: i64,
    values: &[(i64, Answer)],
    now: &Stamp,
) -> laravel::Result<()> {
    for (field_id, answer) in values {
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
    Ok(())
}

/// Django's `_save_personal_data`: the host's unanswered personal fields from the row.
async fn save_personal_data(
    tx: Tx<'_, '_>,
    (event_id, facilitator_id): (i64, Option<i64>),
    (settings, row): (&ImportSettings, &ImportRow),
    personal_ids: &IndexMap<String, i64>,
    now: &Stamp,
) -> Result<i64, RowRefusal> {
    let Some(facilitator_id) = facilitator_id else {
        return Ok(0);
    };
    let answered: Vec<(i64,)> = db::query!(
        tx,
        "SELECT field_id FROM personal_data_field_value WHERE facilitator_id = {facilitator_id} AND event_id = {event_id}"
    )
    .select_as()
    .await?;
    let wanted: IndexMap<String, i64> = personal_ids
        .iter()
        .filter(|(_, id)| !answered.contains(&(**id,)))
        .map(|(header, id)| (header.clone(), *id))
        .collect();
    let entries = field_values(&wanted, settings, row, &settings.definitions.personal_fields)?;
    for (field_id, answer) in &entries {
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
    Ok(i64::try_from(entries.len()).unwrap_or_default())
}

/// Django's `_create_proposal`: a pending proposal made from the row.
async fn create_proposal(
    tx: Tx<'_, '_>,
    event_id: i64,
    (settings, row): (&ImportSettings, &ImportRow),
    field_ids: &FieldIds,
    now: &Stamp,
) -> Result<i64, RowRefusal> {
    let builtins = resolve_builtins(settings, row)?;
    let ident = resolve_ident(tx, event_id, settings, row, &builtins).await?;
    let category_id = category_id(tx, event_id, (settings, row)).await?;
    let facilitator_id = facilitator_id(tx, event_id, (settings, row), &builtins.display_name, now).await?;
    let offered = availability(settings, row)?;
    let tracks = track_ids(tx, event_id, (settings, row), now).await?;
    let Builtins {
        title,
        description,
        duration,
        participants_limit,
        display_name,
        contact_email,
    } = &builtins;
    let facilitator_ids: Vec<i64> = facilitator_id.into_iter().collect();
    let session_id = insert_session(
        tx,
        event_id,
        now,
        &NewSession {
            title,
            category_id,
            facilitator_name: display_name,
            contact_email,
            description,
            min_age: 0,
            participants_limit: *participants_limit,
            duration,
            cover_image: "",
            cover_name: "",
            facilitator_ids: &facilitator_ids,
            track_ids: &tracks,
            status: "pending",
            ident: &ident,
            slug_fallback: "proposal",
        },
    )
    .await?;
    set_availability(tx, session_id, &offered).await?;
    let values = field_values(&field_ids.session, settings, row, &settings.definitions.session_fields)?;
    save_session_values(tx, session_id, &values, now).await?;
    save_personal_data(
        tx,
        (event_id, facilitator_id),
        (settings, row),
        &field_ids.personal,
        now,
    )
    .await?;
    Ok(session_id)
}

/// The session's parts of days, as given (Django's `SessionAvailability` rows; imports name no
/// time slots).
async fn set_availability(tx: Tx<'_, '_>, session_id: i64, offered: &[(String, DayPart)]) -> laravel::Result<()> {
    for (day, part) in offered {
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
    Ok(())
}

#[derive(db::FromRow)]
struct Stored {
    title: String,
    description: String,
    facilitator_name: String,
    duration: String,
    contact_email: String,
    participants_limit: i64,
    category_id: Option<i64>,
}

async fn count(tx: Tx<'_, '_>, sql: &str, session_id: i64) -> laravel::Result<i64> {
    let found = match sql {
        "availability" => db::query!(
            tx,
            "SELECT COUNT(*) FROM session_availability WHERE session_id = {session_id}"
        ),
        "slots" => db::query!(
            tx,
            "SELECT COUNT(*) FROM session_time_slots WHERE session_id = {session_id}"
        ),
        "tracks" => db::query!(
            tx,
            "SELECT COUNT(*) FROM session_tracks WHERE session_id = {session_id}"
        ),
        _ => db::query!(
            tx,
            "SELECT COUNT(*) FROM session_facilitators WHERE session_id = {session_id}"
        ),
    }
    .scalar::<i64>()
    .await?;
    Ok(found.unwrap_or(0))
}

async fn session_facilitators(tx: Tx<'_, '_>, session_id: i64) -> laravel::Result<Vec<i64>> {
    let rows: Vec<(i64,)> = db::query!(
        tx,
        "SELECT facilitator_id FROM session_facilitators WHERE session_id = {session_id} ORDER BY facilitator_id"
    )
    .select_as()
    .await?;
    Ok(rows.into_iter().map(|(id,)| id).collect())
}

async fn answered_fields(tx: Tx<'_, '_>, session_id: i64) -> laravel::Result<Vec<i64>> {
    let rows: Vec<(i64,)> = db::query!(
        tx,
        "SELECT field_id FROM session_field_value WHERE session_id = {session_id}"
    )
    .select_as()
    .await?;
    Ok(rows.into_iter().map(|(id,)| id).collect())
}

/// Django's `update_proposal`: fills what the session still lacks from the row, never
/// overwriting an answer.
///
/// # Errors
///
/// Returns the database's error for anything but the row's own failure; inside, why the row
/// cannot be applied.
pub(crate) async fn update_proposal(
    tx: Tx<'_, '_>,
    (event_id, session_id): (i64, i64),
    (settings, row): (&ImportSettings, &ImportRow),
    field_ids: &FieldIds,
    now: &Stamp,
) -> laravel::Result<Result<(), String>> {
    let updated = savepoint(tx, async |row_tx| {
        update_inner(row_tx, (event_id, session_id), (settings, row), field_ids, now).await
    })
    .await;
    match updated {
        Ok(()) => Ok(Ok(())),
        Err(RowRefusal::Fault(error)) => Err(error),
        Err(RowRefusal::Skip(Skip(why)) | RowRefusal::Database(why)) => Ok(Err(why)),
        Err(RowRefusal::Duplicate { .. }) => Ok(Err(String::new())),
    }
}

async fn update_inner(
    tx: Tx<'_, '_>,
    (event_id, session_id): (i64, i64),
    (settings, row): (&ImportSettings, &ImportRow),
    field_ids: &FieldIds,
    now: &Stamp,
) -> Result<(), RowRefusal> {
    let builtins = resolve_builtins(settings, row)?;
    fill_empty_builtins(tx, (event_id, session_id), &builtins, (settings, row)).await?;
    if count(tx, "availability", session_id).await? == 0 && count(tx, "slots", session_id).await? == 0 {
        set_availability(tx, session_id, &availability(settings, row)?).await?;
    }
    if count(tx, "tracks", session_id).await? == 0 {
        for track_id in track_ids(tx, event_id, (settings, row), now).await? {
            db::query!(
                tx,
                "INSERT INTO session_tracks (session_id, track_id) VALUES ({session_id}, {track_id})"
            )
            .insert()
            .await?;
        }
    }
    let existing = session_facilitators(tx, session_id).await?;
    let facilitator = match existing.as_slice() {
        [only] => Some(*only),
        [_, _, ..] => None,
        [] => {
            let id = facilitator_id(tx, event_id, (settings, row), &builtins.display_name, now).await?;
            if let Some(id) = id {
                db::query!(
                    tx,
                    "INSERT INTO session_facilitators (session_id, facilitator_id) VALUES ({session_id}, {id})"
                )
                .insert()
                .await?;
            }
            id
        }
    };
    let answered = answered_fields(tx, session_id).await?;
    let wanted: IndexMap<String, i64> = field_ids
        .session
        .iter()
        .filter(|(_, id)| !answered.contains(id))
        .map(|(header, id)| (header.clone(), *id))
        .collect();
    let values = field_values(&wanted, settings, row, &settings.definitions.session_fields)?;
    save_session_values(tx, session_id, &values, now).await?;
    save_personal_data(tx, (event_id, facilitator), (settings, row), &field_ids.personal, now).await?;
    Ok(())
}

async fn read_session(tx: Tx<'_, '_>, session_id: i64) -> laravel::Result<Stored> {
    db::query!(
        tx,
        "SELECT title, description, facilitator_name, duration, contact_email, participants_limit, category_id
           FROM session WHERE id = {session_id}"
    )
    .select_one_as()
    .await?
    .ok_or_else(|| laravel::Error::msg("session not found"))
}

/// Django's `_fill_empty_builtins`.
async fn fill_empty_builtins(
    tx: Tx<'_, '_>,
    (event_id, session_id): (i64, i64),
    builtins: &Builtins,
    (settings, row): (&ImportSettings, &ImportRow),
) -> Result<(), RowRefusal> {
    let session = read_session(tx, session_id).await?;
    let pick = |new: &str, old: &str| (!new.is_empty() && old.is_empty()).then(|| new.to_owned());
    let title = pick(&builtins.title, &session.title);
    let description = pick(&builtins.description, &session.description);
    let host = pick(&builtins.display_name, &session.facilitator_name);
    let duration = pick(&builtins.duration, &session.duration);
    let email = pick(&builtins.contact_email, &session.contact_email);
    let limit =
        (builtins.participants_limit != 0 && session.participants_limit == 0).then_some(builtins.participants_limit);
    let category = if session.category_id.is_none() {
        category_id(tx, event_id, (settings, row)).await?
    } else {
        None
    };
    if title.is_none()
        && description.is_none()
        && host.is_none()
        && duration.is_none()
        && email.is_none()
        && limit.is_none()
        && category.is_none()
    {
        return Ok(());
    }
    db::query!(
        tx,
        "UPDATE session SET title = COALESCE({title}, title), description = COALESCE({description}, description),
             facilitator_name = COALESCE({host}, facilitator_name), duration = COALESCE({duration}, duration),
             contact_email = COALESCE({email}, contact_email),
             participants_limit = COALESCE({limit}, participants_limit),
             category_id = COALESCE({category}, category_id)
         WHERE id = {session_id}"
    )
    .update()
    .await?;
    Ok(())
}
