//! Addresses made from names (Django's `slugify` and `unique_slug`).

use laravel::db;
use laravel::prelude::*;

/// The width of every slug column.
pub(crate) const MAX_LENGTH: usize = 50;
const ATTEMPTS: usize = 8;
const SUFFIX_LENGTH: usize = 5;

/// Django's `slugify` after `unidecode`: ASCII, lower case, word characters, single dashes.
pub(crate) fn slugify(value: &str) -> String {
    let ascii = value.ascii().to_lowercase();
    let kept: String = ascii
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-' || c.is_whitespace())
        .collect();
    let mut slug = String::new();
    for c in kept.chars() {
        if c == '-' || c.is_whitespace() {
            if !slug.ends_with('-') {
                slug.push('-');
            }
        } else {
            slug.push(c);
        }
    }
    let trimmed = slug.trim_matches('-');
    trimmed
        .chars()
        .take(MAX_LENGTH)
        .collect::<String>()
        .trim_matches('-')
        .to_owned()
}

/// The name's slug, or `fallback` for a name that leaves nothing.
pub(crate) fn base(name: &str, fallback: &str) -> String {
    Some(slugify(name))
        .filter(|slug| !slug.is_empty())
        .unwrap_or_else(|| fallback.to_owned())
}

/// `base` cut to leave room for `suffix`.
fn cut(base: &str, suffix: &str) -> String {
    base.chars().take(MAX_LENGTH.saturating_sub(suffix.len())).collect()
}

/// Django's `unique_slug`: the base, else the base with a random five-character suffix; `None`
/// once eight tries were all `taken`.
pub(crate) async fn unique<F: Future<Output = laravel::Result<bool>>>(
    base: String,
    taken: impl Fn(String) -> F,
) -> laravel::Result<Option<String>> {
    let mut slug = base.clone();
    for _ in 0..ATTEMPTS {
        if !taken(slug.clone()).await? {
            return Ok(Some(slug));
        }
        let suffix = format!("-{}", laravel::str::random(SUFFIX_LENGTH).to_lowercase());
        slug = format!("{}{suffix}", cut(&base, &suffix).trim_end_matches('-'));
    }
    tracing::error!(base, "no unique slug within the retry budget");
    Ok(None)
}

/// Django's `generate_unique_slug`: the base, then `-2`, `-3` and so on.
pub(crate) async fn numbered<F: Future<Output = laravel::Result<bool>>>(
    base: String,
    taken: impl Fn(String) -> F,
) -> laravel::Result<String> {
    let mut slug = base.clone();
    for attempt in 2_u32.. {
        if !taken(slug.clone()).await? {
            break;
        }
        let suffix = format!("-{attempt}");
        slug = format!("{}{suffix}", cut(&base, &suffix));
    }
    Ok(slug)
}

/// A table whose slugs are unique within an event.
#[derive(Clone, Copy)]
pub(crate) enum InEvent {
    Session,
    Facilitator,
    SessionField,
    PersonalDataField,
    ProposalCategory,
}

async fn taken_in_event(table: InEvent, event_id: i64, slug: String) -> laravel::Result<bool> {
    let found = match table {
        InEvent::Session => db::query!("SELECT COUNT(*) FROM session WHERE event_id = {event_id} AND slug = {slug}"),
        InEvent::Facilitator => {
            db::query!("SELECT COUNT(*) FROM facilitator WHERE event_id = {event_id} AND slug = {slug}")
        }
        InEvent::SessionField => {
            db::query!("SELECT COUNT(*) FROM session_field WHERE event_id = {event_id} AND slug = {slug}")
        }
        InEvent::PersonalDataField => {
            db::query!("SELECT COUNT(*) FROM personal_data_field WHERE event_id = {event_id} AND slug = {slug}")
        }
        InEvent::ProposalCategory => {
            db::query!("SELECT COUNT(*) FROM proposal_category WHERE event_id = {event_id} AND slug = {slug}")
        }
    }
    .scalar::<i64>()
    .await?;
    Ok(found.unwrap_or(0) > 0)
}

/// [`unique`] among one event's rows, read in the caller's transaction, so a slug that
/// transaction just took is taken. The event is locked until that transaction ends: of two
/// proposals with one title sent at once, the second must see the first one's slug.
pub(crate) async fn unique_in_event(table: InEvent, event_id: i64, base: String) -> laravel::Result<String> {
    crate::write::lock_row("event", event_id).await?;
    unique(base, |slug| taken_in_event(table, event_id, slug))
        .await?
        .ok_or_else(|| laravel::abort(500))
}
