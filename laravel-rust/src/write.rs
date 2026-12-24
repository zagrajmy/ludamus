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
/// the first one wrote. On SQLite the transaction holds the write lock already. `false` when the
/// row is gone.
///
/// SAFETY: a transaction that locks several rows takes them in this order, or two of them can
/// wait for each other: `event`, `session`, `listing`, `facilitator`, then `party` and
/// `encounter`; rows of one table by id.
///
/// # Errors
///
/// Returns the database's error.
pub(crate) async fn lock_row(table: &'static str, id: i64) -> laravel::Result<bool> {
    let connection = db::default_connection()?;
    // NOTE: `NO KEY`, as a plain FOR UPDATE also stops every insert that only refers to the row:
    // a session's sign-up would wait for the timetable to be done with its event.
    let lock = if connection.driver() == db::Driver::Postgres {
        " FOR NO KEY UPDATE"
    } else {
        ""
    };
    let found = connection
        .query(AssertSqlSafe(format!("SELECT id FROM \"{table}\" WHERE id = $1{lock}")))
        .bind(id)
        .select_as::<(i64,)>()
        .await?;
    Ok(!found.is_empty())
}

/// [`lock_row`] on several rows of one table, in the order every caller takes them.
///
/// # Errors
///
/// Returns the database's error.
pub(crate) async fn lock_rows(table: &'static str, ids: &[i64]) -> laravel::Result<()> {
    let mut ordered = ids.to_vec();
    ordered.sort_unstable();
    ordered.dedup();
    for id in ordered {
        lock_row(table, id).await?;
    }
    Ok(())
}
