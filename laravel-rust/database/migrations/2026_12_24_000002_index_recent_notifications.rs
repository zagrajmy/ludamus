//! The bell on every signed-in page, and the notification history, read the newest
//! entries for one recipient. The id breaks ties when one transaction sends several.

use laravel::db::{AnyConnection, Driver};

/// PostgreSQL needs the concurrent build outside a transaction. Either database can
/// therefore see the completed index again if recording the migration was interrupted.
pub(crate) async fn migrate(connection: &AnyConnection) -> laravel::Result<()> {
    let postgres = connection.driver() == Driver::Postgres;
    let build = if postgres {
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS rust_notification_recent
         ON notification (recipient_id, creation_time DESC, id DESC)"
    } else {
        "CREATE INDEX IF NOT EXISTS rust_notification_recent
         ON notification (recipient_id, creation_time DESC, id DESC)"
    };
    connection.query(build).unprepared().await?;

    // A failed concurrent build can leave an unusable index that IF NOT EXISTS skips.
    if postgres
        && connection
            .query(
                "SELECT indisvalid AND indisready FROM pg_index
                 WHERE indexrelid = 'rust_notification_recent'::regclass
                   AND indrelid = 'notification'::regclass",
            )
            .use_write_connection()
            .scalar::<bool>()
            .await?
            != Some(true)
    {
        return Err(laravel::Error::msg(
            "rust_notification_recent is unusable. Inspect the index before retrying (RELEASE.md).",
        ));
    }
    Ok(())
}
