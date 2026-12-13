//! Two requests that each read and then write, at the same time, on a file database in WAL
//! mode as the seeded one is: the second waits for the first instead of failing with
//! `database is locked`.

#[cfg(test)]
mod write {
    use std::path::PathBuf;
    use std::time::Duration;

    use laravel::db;
    use laravel::testing::prelude::*;
    use tokio::sync::Notify;

    const SCHEMA: &str = include_str!("fixtures/schema.sql");

    fn transactions_app() -> Application {
        let database: PathBuf =
            std::env::temp_dir().join(format!("zagrajmy-transactions-{}.sqlite3", std::process::id()));
        for suffix in ["", "-wal", "-shm"] {
            drop(std::fs::remove_file(format!("{}{suffix}", database.display())));
        }
        app::configure()
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs([
                ("APP_URL", "http://transactions.test".to_owned()),
                ("DB_CONNECTION", "sqlite".to_owned()),
                (
                    "DATABASE_URL",
                    format!("sqlite://{}?mode=rwc&journal_mode=wal", database.display()),
                ),
                ("DJANGO_SECRET_KEY", "transactions-test-secret".to_owned()),
                ("INERTIA_SSR", "false".to_owned()),
                ("LOG_LEVEL", "error".to_owned()),
            ])
            .create()
    }

    async fn count() -> laravel::Result<i64> {
        Ok(db::query!("SELECT COUNT(*) FROM django_migrations")
            .scalar::<i64>()
            .await?
            .unwrap_or_default())
    }

    async fn insert_after_reading(tx: &mut db::AnyTransaction<'_>, name: &str) -> laravel::Result<()> {
        let seen = db::query!(tx, "SELECT COUNT(*) FROM django_migrations")
            .scalar::<i64>()
            .await?
            .unwrap_or_default();
        tokio::time::sleep(Duration::from_millis(300)).await;
        let label = format!("{name}-after-{seen}");
        db::query!(
            tx,
            "INSERT INTO django_migrations (app, name, applied) VALUES ('test', {label}, '2026-01-01')"
        )
        .insert()
        .await?;
        tokio::time::sleep(Duration::from_millis(300)).await;
        Ok(())
    }

    #[laravel::test(app = transactions_app)]
    async fn a_second_read_then_write_waits_for_the_first(_app: Application) -> laravel::Result<()> {
        db::default_connection()?.query(SCHEMA).unprepared().await?;
        let first_read = Notify::new();
        let first = app::write::transaction(async |tx| {
            let read = insert_after_reading(tx, "first");
            first_read.notify_one();
            read.await
        });
        let second = async {
            first_read.notified().await;
            tokio::time::sleep(Duration::from_millis(100)).await;
            app::write::transaction(async |tx| insert_after_reading(tx, "second").await).await
        };
        let (first, second) = tokio::join!(first, second);

        first?;
        second?;
        assert_eq!(count().await?, 2, "both writes committed");
        Ok(())
    }
}
