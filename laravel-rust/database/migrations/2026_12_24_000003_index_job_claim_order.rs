//! Postgres takes the oldest unlocked job across pending work and lapsed leases.
//! The existing `(state, run_at)` index cannot supply that order across states.

use laravel::db::{AnyTransaction, Driver};

pub(crate) async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    if tx.driver() == Driver::Postgres {
        tx.query(
            "CREATE INDEX IF NOT EXISTS rust_job_claim_order ON rust_job (run_at, id)
             WHERE state IN ('pending', 'running')",
        )
        .unprepared()
        .await?;
    }
    Ok(())
}
