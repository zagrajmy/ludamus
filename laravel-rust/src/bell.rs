//! The one place a bell row is written (Django's `links/db/django/delivery.py`, `ring`).

use laravel::db;

use crate::dialect::JsonText;
use crate::http::context::Locale;
use crate::jobs;
use crate::stamp::Stamp;

/// The width of `notification.title`.
const TITLE_MAX_LENGTH: usize = 255;

/// What one bell row says, and where it leads (an empty `url` opens the bell's overlay).
#[derive(Clone, Copy)]
pub(crate) struct Bell<'a> {
    pub(crate) kind: &'a str,
    pub(crate) title: &'a str,
    pub(crate) body: &'a str,
    pub(crate) url: &'a str,
    /// A JSON object.
    pub(crate) payload: &'a str,
}

/// Django's `Truncator(title).chars(NOTIFICATION_TITLE_MAX_LENGTH)`.
pub(crate) fn title(text: &str) -> String {
    if text.chars().count() <= TITLE_MAX_LENGTH {
        return text.to_owned();
    }
    let mut kept: String = text.chars().take(TITLE_MAX_LENGTH - 1).collect();
    kept.push('…');
    kept
}

/// The language to speak to one account in (Django's `speaking_to`): a companion's
/// messages are read by the account that manages them.
pub(crate) async fn language(user_id: i64) -> laravel::Result<Locale> {
    let language = db::query!(
        "SELECT COALESCE(manager.language, reader.language) FROM \"user\" reader
           LEFT JOIN \"user\" manager ON manager.id = reader.manager_id
          WHERE reader.id = {user_id}"
    )
    .scalar::<String>()
    .await?;
    Ok(Locale::of(&language.unwrap_or_default()))
}

/// Rings one account's bell, in the caller's transaction.
pub(crate) async fn ring(recipient_id: i64, bell: Bell<'_>, now: &Stamp) -> laravel::Result<()> {
    let Bell { kind, body, url, .. } = bell;
    let (title, payload) = (title(bell.title), JsonText(bell.payload));
    db::query!(
        "INSERT INTO notification (kind, title, body, url, payload, creation_time, read_at, recipient_id)
         VALUES ({kind}, {title}, {body}, {url}, {payload}, {now}, NULL, {recipient_id})"
    )
    .insert()
    .await?;
    Ok(())
}

/// The bell and, to a proven address, the same words by mail (Django's `_deliver`), in the
/// caller's transaction.
pub(crate) async fn deliver(recipient_id: i64, bell: Bell<'_>, now: &Stamp) -> laravel::Result<()> {
    ring(recipient_id, bell, now).await?;
    jobs::mail_account(recipient_id, &title(bell.title), bell.body, bell.url).await
}
