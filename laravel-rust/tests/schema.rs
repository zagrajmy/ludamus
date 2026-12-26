//! The server owns its schema (RELEASE.md, Data and schema ownership): its migrations build an
//! empty database into Django's schema as Django's own migrations make it on that database
//! (`tests/fixtures/schema.sql` and `schema.pg.sql`, generated from Django), plus the server's
//! own tables and indexes. Runs on Postgres as well with `TEST_POSTGRES_URL` (`tests/support`).

#[cfg(test)]
mod support;

#[cfg(test)]
#[path = "support/fixture.rs"]
mod fixture;

#[cfg(test)]
mod schema {
    use std::cell::RefCell;

    use laravel::db;
    use laravel::testing::prelude::*;

    use crate::fixture::{fixture_database, load_django_schema, schema_of};
    use crate::support::Database;

    thread_local! {
        /// The running test's database, which its application uses.
        static DATABASE: RefCell<Option<Database>> = const { RefCell::new(None) };
    }

    fn own_database() -> laravel::Result<Database> {
        DATABASE
            .with_borrow(Clone::clone)
            .ok_or_else(|| laravel::Error::msg("the test's database is made with its application"))
    }

    fn schema_app() -> Application {
        let database = crate::support::database("schema", "");
        DATABASE.with_borrow_mut(|own| *own = Some(database.clone()));
        let app = app::configure()
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs([
                ("APP_URL", "http://schema.test".to_owned()),
                ("DB_CONNECTION", database.connection),
                ("DATABASE_URL", database.url),
                ("MAIL_FILE_DIR", database.mail_dir),
                ("DJANGO_SECRET_KEY", "schema-test-secret".to_owned()),
                ("INERTIA_SSR", "false".to_owned()),
                ("LOG_LEVEL", "error".to_owned()),
            ])
            .create();
        crate::support::remember(app)
    }

    /// The server's tables, which Django's schema has not.
    const OWN_TABLES: [&str; 2] = ["migrations", "rust_job"];

    /// The one addition on a shared table. Check the key order before comparing the rest
    /// with the unmodified baseline, on both fresh installs and upgrades.
    async fn baseline_schema(database: &Database) -> laravel::Result<Vec<String>> {
        let mut lines = schema_of(database, &OWN_TABLES).await?;
        let index = lines.iter().position(|line| {
            line.starts_with("notification index ")
                && line.contains("CREATE INDEX rust_notification_recent")
                && line.ends_with("(recipient_id, creation_time DESC, id DESC)")
        });
        lines.remove(index.ok_or_else(|| laravel::Error::msg("missing recent notification index"))?);
        Ok(lines)
    }

    #[laravel::test(app = schema_app)]
    async fn an_empty_database_migrates_to_djangos_schema(_app: Application) -> laravel::Result<()> {
        crate::support::build_schema().await?;
        let django = fixture_database("schema_django").await?;

        let migrated = baseline_schema(&own_database()?).await?;
        let django = schema_of(&django, &[]).await?;

        let missing: Vec<&String> = django.iter().filter(|line| !migrated.contains(line)).collect();
        let extra: Vec<&String> = migrated.iter().filter(|line| !django.contains(line)).collect();
        assert!(
            missing.is_empty() && extra.is_empty(),
            "the baseline differs from Django's schema; missing {missing:#?}, extra {extra:#?}"
        );
        assert!(django.len() > 100, "Django's schema was read: {} lines", django.len());
        Ok(())
    }

    async fn before_sphere_provisioning() -> laravel::Result<()> {
        db::query!(
            r#"CREATE TABLE django_migrations (app varchar(255), name varchar(255));
               CREATE TABLE notification (id bigint PRIMARY KEY, recipient_id bigint, creation_time timestamp);
               CREATE TABLE "user" (id bigint PRIMARY KEY);
               CREATE TABLE sphere (id bigint PRIMARY KEY);
               INSERT INTO "user" (id) VALUES (7);
               INSERT INTO sphere (id) VALUES (1), (2)"#
        )
        .unprepared()
        .await?;
        Ok(())
    }

    #[laravel::test(app = schema_app)]
    async fn an_older_rust_database_keeps_spheres_and_limits_provisioning(_app: Application) -> laravel::Result<()> {
        before_sphere_provisioning().await?;
        crate::support::build_schema().await?;

        assert_eq!(
            db::query!("SELECT COUNT(*) FROM sphere WHERE provisioned_by_id IS NULL")
                .scalar::<i64>()
                .await?,
            Some(2),
            "existing spheres have no provisioner"
        );
        db::query!("UPDATE sphere SET provisioned_by_id = 7 WHERE id = 1")
            .update()
            .await?;
        assert!(
            db::query!("UPDATE sphere SET provisioned_by_id = 7 WHERE id = 2")
                .update()
                .await
                .is_err(),
            "one account cannot provision two spheres"
        );
        assert!(
            db::query!("UPDATE sphere SET provisioned_by_id = 8 WHERE id = 2")
                .update()
                .await
                .is_err(),
            "the provisioner must be an existing account"
        );
        Ok(())
    }

    const OLD_SUBSCRIPTIONS_SQLITE: &str = "
        CREATE TABLE notification_subscription (id integer PRIMARY KEY AUTOINCREMENT, muted bool NOT NULL,
            source varchar(16) NOT NULL, creation_time datetime NOT NULL, sphere_id bigint NOT NULL,
            user_id bigint NOT NULL, UNIQUE (user_id, sphere_id));
        CREATE TABLE sphere_subscription (id integer PRIMARY KEY AUTOINCREMENT, creation_time datetime NOT NULL,
            sphere_id bigint NOT NULL, user_id bigint NOT NULL)";
    const OLD_SUBSCRIPTIONS_POSTGRES: &str = "
        CREATE TABLE notification_subscription (id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
            muted boolean NOT NULL, source varchar(16) NOT NULL, creation_time timestamp with time zone NOT NULL,
            sphere_id bigint NOT NULL, user_id bigint NOT NULL, UNIQUE (user_id, sphere_id));
        CREATE TABLE sphere_subscription (id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
            creation_time timestamp with time zone NOT NULL, sphere_id bigint NOT NULL, user_id bigint NOT NULL)";

    /// Each sphere subscription becomes email consent on the one row a person has for that
    /// sphere, a muted row stays muted, and the old table goes.
    #[laravel::test(app = schema_app)]
    async fn an_older_rust_database_merges_sphere_subscriptions(_app: Application) -> laravel::Result<()> {
        before_sphere_provisioning().await?;
        let connection = db::default_connection()?;
        let tables = if connection.driver() == db::Driver::Postgres {
            OLD_SUBSCRIPTIONS_POSTGRES
        } else {
            OLD_SUBSCRIPTIONS_SQLITE
        };
        connection.query(tables).unprepared().await?;
        db::query!(
            "INSERT INTO notification_subscription (muted, source, creation_time, sphere_id, user_id)
             VALUES (TRUE, 'visit', '2030-01-01 00:00:00', 1, 7);
             INSERT INTO sphere_subscription (creation_time, sphere_id, user_id)
             VALUES ('2030-02-02 00:00:00', 1, 7), ('2030-03-03 00:00:00', 2, 7)"
        )
        .unprepared()
        .await?;

        crate::support::build_schema().await?;

        assert_eq!(
            db::query!(
                "SELECT COUNT(*) FROM notification_subscription
                  WHERE user_id = 7 AND sphere_id = 1 AND muted AND source = 'visit'
                    AND email_consent_time IS NOT NULL"
            )
            .scalar::<i64>()
            .await?,
            Some(1),
            "the followed sphere keeps its muted bell and gains email"
        );
        assert_eq!(
            db::query!(
                "SELECT COUNT(*) FROM notification_subscription
                  WHERE user_id = 7 AND sphere_id = 2 AND NOT muted AND source = 'dashboard'
                    AND email_consent_time IS NOT NULL"
            )
            .scalar::<i64>()
            .await?,
            Some(1),
            "a subscription with no follow becomes one, with email"
        );
        assert!(
            !db::default_connection()?
                .schema()
                .has_table("sphere_subscription")
                .await?,
            "the old table is gone"
        );
        Ok(())
    }

    #[laravel::test(app = schema_app)]
    async fn a_shared_database_must_apply_django_0212_first(_app: Application) -> laravel::Result<()> {
        before_sphere_provisioning().await?;
        db::query!("INSERT INTO django_migrations (app, name) VALUES ('db_main', '0211_session_space_optional')")
            .insert()
            .await?;
        assert!(
            crate::support::build_schema().await.is_err(),
            "Rust cannot run on a stale Django schema"
        );
        assert!(
            !db::default_connection()?
                .schema()
                .has_column("sphere", "provisioned_by_id")
                .await?,
            "Django can still apply 0212"
        );
        Ok(())
    }

    #[laravel::test(app = schema_app)]
    async fn a_built_index_can_be_recorded_after_an_interrupted_migration(_app: Application) -> laravel::Result<()> {
        crate::support::build_schema().await?;
        let own = own_database()?;
        let built = schema_of(&own, &[]).await?;

        // The build committed, but the process died before the bookkeeping transaction.
        db::query!("DELETE FROM migrations WHERE migration = '2026_12_24_000002_index_recent_notifications'")
            .delete()
            .await?;
        crate::support::build_schema().await?;

        assert_eq!(
            schema_of(&own, &[]).await?,
            built,
            "retry preserves the completed index"
        );
        assert_eq!(
            db::query!(
                "SELECT COUNT(*) FROM migrations WHERE migration = '2026_12_24_000002_index_recent_notifications'"
            )
            .scalar::<i64>()
            .await?,
            Some(1),
            "the retry records the migration exactly once"
        );
        Ok(())
    }

    /// Migrating again runs nothing; a database Django's migrations built gets the server's own
    /// tables and keeps Django's as they are.
    #[laravel::test(app = schema_app)]
    async fn a_django_database_keeps_its_schema_and_gains_the_servers_tables(_app: Application) -> laravel::Result<()> {
        load_django_schema().await?;
        let own = own_database()?;
        let django = schema_of(&own, &[]).await?;

        crate::support::build_schema().await?;
        let recorded = db::query!("SELECT COUNT(*) FROM migrations").scalar::<i64>().await?;
        assert!(
            recorded >= Some(3),
            "the baseline and the server's own migrations are recorded"
        );
        crate::support::build_schema().await?;

        assert_eq!(baseline_schema(&own).await?, django, "Django's tables are as they were");
        assert_eq!(
            db::query!("SELECT COUNT(*) FROM migrations").scalar::<i64>().await?,
            recorded,
            "migrating again records nothing"
        );
        let run_at = app::stamp::Stamp::at(laravel::now().timestamp());
        db::query!(
            "INSERT INTO rust_job (kind, payload, state, attempts, run_at, created_at)
             VALUES ('mail', '{{}}', 'pending', 0, {run_at}, {run_at})"
        )
        .insert()
        .await?;
        Ok(())
    }

    #[laravel::test(app = schema_app)]
    async fn a_job_index_retry_rejects_an_unfinished_build(_app: Application) -> laravel::Result<()> {
        if db::default_connection()?.driver() != db::Driver::Postgres {
            return Ok(());
        }
        crate::support::build_schema().await?;

        // A failed unique build leaves the same invalid pg_index entry as an interrupted build.
        db::query!(
            "DELETE FROM migrations WHERE migration = '2026_12_24_000003_index_job_claim_order';
             DROP INDEX rust_job_claim_order;
             INSERT INTO rust_job (kind, payload, run_at, created_at)
             VALUES ('mail', '{{}}', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
                    ('mail', '{{}}', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"
        )
        .unprepared()
        .await?;
        let failed = db::query!("CREATE UNIQUE INDEX CONCURRENTLY rust_job_claim_order ON rust_job (kind)")
            .unprepared()
            .await;
        assert!(failed.is_err(), "duplicate kinds prevent the concurrent build");
        assert!(
            crate::support::build_schema().await.is_err(),
            "a retry refuses to record a broken index"
        );

        db::query!("DROP INDEX CONCURRENTLY rust_job_claim_order")
            .unprepared()
            .await?;
        crate::support::build_schema().await?;
        let index = "SELECT indexrelid::bigint FROM pg_index WHERE indexrelid = 'rust_job_claim_order'::regclass
                      AND indrelid = 'rust_job'::regclass AND indisvalid AND indisready";
        let built = db::default_connection()?.query(index).scalar::<i64>().await?;
        assert!(built.is_some(), "retry built a usable index");

        // A crash between a successful build and recording the migration needs no repair.
        db::query!("DELETE FROM migrations WHERE migration = '2026_12_24_000003_index_job_claim_order'")
            .delete()
            .await?;
        crate::support::build_schema().await?;
        assert_eq!(
            db::default_connection()?.query(index).scalar::<i64>().await?,
            built,
            "the valid index is reused"
        );
        Ok(())
    }
}
