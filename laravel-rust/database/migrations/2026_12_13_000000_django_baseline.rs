//! Django's schema as its last migration left it, the baseline this server's migrations build
//! on (RELEASE.md, Data and schema ownership). A database Django's migrations already built has
//! it, and this migration only records itself there.

use laravel::db::{AnyTransaction, Driver};

const SQLITE: &str = include_str!("../schema/django-baseline.sqlite.sql");
const POSTGRES: &str = include_str!("../schema/django-baseline.pgsql.sql");

pub(crate) async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    if tx.schema().has_table("django_migrations").await? {
        return Ok(());
    }
    let baseline = if tx.driver() == Driver::Postgres { POSTGRES } else { SQLITE };
    tx.query(baseline).unprepared().await?;
    Ok(())
}
