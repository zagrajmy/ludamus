//! Postgres takes the oldest unlocked job across pending work and lapsed leases.
//! The existing `(state, run_at)` index cannot supply that order across states.

use laravel::db::{AnyConnection, Driver};

/// Build outside a transaction so workers can still enqueue and claim jobs.
pub(crate) async fn migrate(connection: &AnyConnection) -> laravel::Result<()> {
    if connection.driver() != Driver::Postgres {
        return Ok(());
    }
    connection
        .query(
            "CREATE INDEX CONCURRENTLY IF NOT EXISTS rust_job_claim_order ON rust_job (run_at, id)
             WHERE state IN ('pending', 'running')",
        )
        .unprepared()
        .await?;

    // IF NOT EXISTS skips even an invalid index left by an interrupted concurrent build.
    let usable = connection
        .query(
            "SELECT indisvalid AND indisready FROM pg_index
             WHERE indexrelid = 'rust_job_claim_order'::regclass AND indrelid = 'rust_job'::regclass",
        )
        .use_write_connection()
        .scalar::<bool>()
        .await?;
    if usable != Some(true) {
        return Err(laravel::Error::msg(
            "Inspect rust_job_claim_order before retrying. See README.md for recovery after a failed index build.",
        ));
    }
    Ok(())
}
