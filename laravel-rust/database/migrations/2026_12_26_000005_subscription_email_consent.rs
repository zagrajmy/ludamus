//! Rust databases built from the pre-0213 baseline keep `sphere_subscription` and have no
//! `notification_subscription.email_consent_time`. On shared databases Django must merge the
//! two tables itself so its next migrate still works.

use laravel::db::{AnyTransaction, Driver};

pub(crate) async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    if !tx.schema().has_table("sphere_subscription").await?
        || tx
            .schema()
            .has_column("notification_subscription", "email_consent_time")
            .await?
    {
        return Ok(());
    }
    if tx
        .query("SELECT 1 FROM django_migrations WHERE app = 'db_main' LIMIT 1")
        .scalar::<i32>()
        .await?
        .is_some()
    {
        return Err(laravel::Error::msg(
            "Run Django's migrate through db_main.0214_delete_spheresubscription before migrating the Rust server.",
        ));
    }

    let column = if tx.driver() == Driver::Postgres {
        "ALTER TABLE notification_subscription ADD COLUMN email_consent_time timestamp with time zone"
    } else {
        "ALTER TABLE notification_subscription ADD COLUMN email_consent_time datetime NULL"
    };
    tx.query(column).unprepared().await?;
    // A sphere subscription was consent to that sphere's email, given when the row was made.
    tx.query(
        "INSERT INTO notification_subscription (muted, source, creation_time, sphere_id, user_id)
         SELECT FALSE, 'dashboard', old.creation_time, old.sphere_id, old.user_id
           FROM sphere_subscription old
          WHERE NOT EXISTS (SELECT 1 FROM notification_subscription kept
                             WHERE kept.user_id = old.user_id AND kept.sphere_id = old.sphere_id);
         UPDATE notification_subscription
            SET email_consent_time = (SELECT old.creation_time FROM sphere_subscription old
                                       WHERE old.user_id = notification_subscription.user_id
                                         AND old.sphere_id = notification_subscription.sphere_id)
          WHERE EXISTS (SELECT 1 FROM sphere_subscription old
                         WHERE old.user_id = notification_subscription.user_id
                           AND old.sphere_id = notification_subscription.sphere_id);
         DROP TABLE sphere_subscription",
    )
    .unprepared()
    .await?;
    Ok(())
}
