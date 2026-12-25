//! The bell on every signed-in page, and the notification history, read the newest
//! entries for one recipient. The id breaks ties when one transaction sends several.

use laravel::db::AnyTransaction;

pub(crate) async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.query("CREATE INDEX rust_notification_recent ON notification (recipient_id, creation_time DESC, id DESC)")
        .unprepared()
        .await?;
    Ok(())
}
