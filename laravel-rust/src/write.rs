//! Write transactions that take SQLite's write lock as they begin, as Django's
//! `"transaction_mode": "IMMEDIATE"` does.
//!
//! The framework begins every SQLite transaction DEFERRED and has no `BEGIN IMMEDIATE` option.
//! A deferred transaction that reads and then writes cannot wait for another writer: SQLite
//! answers its first write `SQLITE_BUSY` at once (in WAL mode, or `SQLITE_BUSY_SNAPSHOT` when the
//! other writer committed after its read), because waiting could deadlock, so `busy_timeout`
//! never runs. A transaction whose first statement writes holds no read lock yet, so it waits on
//! `busy_timeout` like `BEGIN IMMEDIATE` does. Every transaction here opens with a write that
//! changes nothing. On Postgres the statement is a no-op too, and row locks (`FOR UPDATE`) do
//! what the lock does here.

use laravel::db::{self, sqlx::AssertSqlSafe};

/// Takes the write lock: an UPDATE takes it when it compiles, even one that matches no row.
async fn reserve(tx: &mut db::AnyTransaction<'_>) -> laravel::Result<()> {
    db::query!(tx, "UPDATE django_migrations SET id = id WHERE 0 = 1")
        .update()
        .await?;
    Ok(())
}

/// `db::transaction` that holds the write lock from its first statement.
///
/// # Errors
///
/// Returns the callback's error, or the database's, such as `database is locked` once another
/// writer held the lock for longer than the busy timeout.
pub async fn transaction<T, F>(callback: F) -> laravel::Result<T>
where
    F: AsyncFnOnce(&mut db::AnyTransaction<'_>) -> laravel::Result<T>,
{
    db::transaction(async |tx| {
        reserve(tx).await?;
        callback(tx).await
    })
    .await
}

/// `db::transaction_with_attempts` that holds the write lock from its first statement.
///
/// # Errors
///
/// As [`transaction`], once the last attempt fails.
pub async fn transaction_with_attempts<T, F>(attempts: u32, callback: F) -> laravel::Result<T>
where
    F: AsyncFnOnce(&mut db::AnyTransaction<'_>) -> laravel::Result<T> + Clone,
{
    db::transaction_with_attempts(attempts, async |tx| {
        reserve(tx).await?;
        callback(tx).await
    })
    .await
}

/// Django's `select_for_update` on one row, first in a transaction that reads and then decides:
/// on Postgres the row's lock, so a second request about the same row waits and then reads what
/// the first one wrote. On SQLite the transaction holds the write lock already.
///
/// # Errors
///
/// Returns the database's error.
pub(crate) async fn lock_row(table: &'static str, id: i64) -> laravel::Result<()> {
    let connection = db::default_connection()?;
    if connection.driver() != db::Driver::Postgres {
        return Ok(());
    }
    connection
        .query(AssertSqlSafe(format!(
            "SELECT id FROM \"{table}\" WHERE id = $1 FOR UPDATE"
        )))
        .bind(id)
        .select_as::<(i64,)>()
        .await?;
    Ok(())
}
