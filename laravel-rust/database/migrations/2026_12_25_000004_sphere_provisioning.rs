//! Rust databases built from the pre-0212 baseline have no Django migration history.
//! On shared databases Django must add the column itself so its next migrate still works.

use laravel::db::{AnyTransaction, Driver};

pub(crate) async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    if tx.schema().has_column("sphere", "provisioned_by_id").await? {
        return Ok(());
    }
    if tx
        .query("SELECT 1 FROM django_migrations WHERE app = 'db_main' LIMIT 1")
        .scalar::<i32>()
        .await?
        .is_some()
    {
        return Err(laravel::Error::msg(
            "Run Django's migrate through db_main.0212_sphere_provisioning before migrating the Rust server.",
        ));
    }

    let sql = if tx.driver() == Driver::Postgres {
        r#"ALTER TABLE sphere ADD COLUMN provisioned_by_id bigint
               CONSTRAINT sphere_provisioned_by_id_8b12e11b_fk_user_id REFERENCES "user"(id) DEFERRABLE INITIALLY DEFERRED,
               ADD CONSTRAINT sphere_one_self_serve_per_account UNIQUE (provisioned_by_id)"#
    } else {
        // NOTE: SQLite cannot add a UNIQUE constraint without rebuilding the referenced table.
        r#"ALTER TABLE sphere ADD COLUMN provisioned_by_id bigint REFERENCES "user"(id) DEFERRABLE INITIALLY DEFERRED;
           CREATE UNIQUE INDEX sphere_one_self_serve_per_account ON sphere (provisioned_by_id)"#
    };
    tx.query(sql).unprepared().await?;
    Ok(())
}
