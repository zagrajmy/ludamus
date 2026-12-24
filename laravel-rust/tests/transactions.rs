//! Two requests that each read and then write, at the same time, on a file database in WAL
//! mode as the seeded one is: the second waits for the first instead of failing with
//! `database is locked`.

#[cfg(test)]
mod support;

#[cfg(test)]
mod write {
    use std::time::Duration;

    use laravel::db;
    use laravel::testing::prelude::*;
    use tokio::sync::Notify;

    fn transactions_app() -> Application {
        let database = crate::support::database("transactions", "&journal_mode=wal");
        let app = app::configure()
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs([
                ("APP_URL", "http://transactions.test".to_owned()),
                ("DB_CONNECTION", database.connection),
                ("DATABASE_URL", database.url),
                ("MAIL_FILE_DIR", database.mail_dir),
                ("DJANGO_SECRET_KEY", "transactions-test-secret".to_owned()),
                ("INERTIA_SSR", "false".to_owned()),
                ("LOG_LEVEL", "error".to_owned()),
            ])
            .create();
        crate::support::remember(app)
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
        crate::support::build_schema().await?;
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
