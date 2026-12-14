//! The session a source row, a panel form or an MCP call becomes: one writer for the import
//! engine, the programme import tools and the proposal form (Django's
//! `SessionRepository.create` with `unique_slug`).

use laravel::db;

use crate::http::handlers::panel_facilitators::slugify;
use crate::stamp::Stamp;

type Tx<'a, 'b> = &'a mut db::AnyTransaction<'b>;

const SLUG_MAX_LENGTH: usize = 50;
const SLUG_ATTEMPTS: usize = 8;
const SLUG_SUFFIX_LENGTH: usize = 5;

/// Django's `unique_slug` read through the transaction, so a slug this import just took is
/// taken.
pub(crate) async fn unique_slug(
    tx: Tx<'_, '_>,
    (table, event_id): (&str, i64),
    text: &str,
    fallback: &str,
) -> laravel::Result<String> {
    let base = Some(slugify(text))
        .filter(|slug| !slug.is_empty())
        .unwrap_or_else(|| slugify(fallback));
    let mut slug = base.clone();
    for _ in 0..SLUG_ATTEMPTS {
        let taken = match table {
            "session" => db::query!(
                tx,
                "SELECT COUNT(*) FROM session WHERE event_id = {event_id} AND slug = {slug}"
            ),
            "facilitator" => {
                db::query!(
                    tx,
                    "SELECT COUNT(*) FROM facilitator WHERE event_id = {event_id} AND slug = {slug}"
                )
            }
            "session_field" => {
                db::query!(
                    tx,
                    "SELECT COUNT(*) FROM session_field WHERE event_id = {event_id} AND slug = {slug}"
                )
            }
            _ => db::query!(
                tx,
                "SELECT COUNT(*) FROM personal_data_field WHERE event_id = {event_id} AND slug = {slug}"
            ),
        }
        .scalar::<i64>()
        .await?
        .unwrap_or(0);
        if taken == 0 {
            return Ok(slug);
        }
        let suffix = laravel::str::random(SLUG_SUFFIX_LENGTH).to_lowercase();
        let room = SLUG_MAX_LENGTH.saturating_sub(SLUG_SUFFIX_LENGTH).saturating_sub(1);
        slug = format!(
            "{}-{suffix}",
            base.chars().take(room).collect::<String>().trim_end_matches('-')
        );
    }
    Err(laravel::Error::msg(format!("no free slug for {base}")))
}

/// A session row to write, with its hosts and tracks (Django's `SessionRepository.create`).
pub(crate) struct NewSession<'a> {
    pub(crate) title: &'a str,
    pub(crate) category_id: Option<i64>,
    pub(crate) facilitator_name: &'a str,
    pub(crate) contact_email: &'a str,
    pub(crate) description: &'a str,
    pub(crate) min_age: i64,
    pub(crate) participants_limit: i64,
    pub(crate) duration: &'a str,
    pub(crate) cover_image: &'a str,
    pub(crate) cover_name: &'a str,
    pub(crate) facilitator_ids: &'a [i64],
    pub(crate) track_ids: &'a [i64],
    pub(crate) status: &'a str,
    // NOTE: Django's idempotency key for imports; empty for a hand-made session.
    pub(crate) ident: &'a str,
    // What the slug is made of when the title leaves nothing.
    pub(crate) slug_fallback: &'a str,
}

/// Inserts the session under a fresh slug in the event, inside `tx`; its id.
pub(crate) async fn insert_session(
    tx: Tx<'_, '_>,
    event_id: i64,
    now: &Stamp,
    row: &NewSession<'_>,
) -> laravel::Result<i64> {
    let session_slug = unique_slug(tx, ("session", event_id), row.title, row.slug_fallback).await?;
    let NewSession {
        title,
        category_id,
        facilitator_name,
        contact_email,
        description,
        min_age,
        participants_limit,
        duration,
        cover_image,
        cover_name,
        status,
        ident,
        ..
    } = *row;
    let id = db::query!(
        tx,
        "INSERT INTO session (title, slug, description, creation_time, modification_time, participants_limit,
             min_age, category_id, presenter_id, status, contact_email, duration, cover_image, deleted_at,
             event_id, ident, cover_image_original_name, facilitator_name, schedule_confirmed,
             acceptance_mailed_at, contact_language)
         VALUES ({title}, {session_slug}, {description}, {now}, {now}, {participants_limit}, {min_age},
             {category_id}, NULL, {status}, {contact_email}, {duration}, {cover_image}, NULL, {event_id}, {ident},
             {cover_name}, {facilitator_name}, FALSE, NULL, '') RETURNING id"
    )
    .insert_returning_id()
    .await?
    .ok_or_else(|| laravel::abort(500))?;
    for facilitator_id in row.facilitator_ids {
        db::query!(
            tx,
            "INSERT INTO session_facilitators (session_id, facilitator_id) VALUES ({id}, {facilitator_id})"
        )
        .insert()
        .await?;
    }
    for track_id in row.track_ids {
        db::query!(
            tx,
            "INSERT INTO session_tracks (session_id, track_id) VALUES ({id}, {track_id})"
        )
        .insert()
        .await?;
    }
    Ok(id)
}
