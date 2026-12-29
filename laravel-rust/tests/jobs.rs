//! The job runner (`app::jobs`) on the schema fixture: a job is written with the write that
//! causes it, runs once, retries and then goes dead with its error, is never run by two
//! workers, and waits for its time. The clock is passed in; nothing sleeps.

#[cfg(test)]
mod support;

#[cfg(test)]
mod runner {

    use app::jobs::{self, Job, MAX_ATTEMPTS, Mail, Sweep};
    use app::stamp::Stamp;
    use laravel::db;
    use laravel::testing::prelude::*;
    use laravel::time::{SignedDuration, Timestamp};

    fn jobs_app() -> Application {
        jobs_app_with(Vec::new())
    }

    /// A throwaway signing key per test run, as Django's parley helpers make one; none is
    /// committed.
    fn parley_key() -> &'static str {
        static KEY: std::sync::OnceLock<String> = std::sync::OnceLock::new();
        KEY.get_or_init(|| {
            let made = std::process::Command::new("openssl")
                .args(["genpkey", "-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048"])
                .output()
                .map_or_else(
                    |_| String::new(),
                    |output| String::from_utf8_lossy(&output.stdout).into_owned(),
                );
            assert!(made.contains("PRIVATE KEY"), "openssl made a key");
            made
        })
    }

    fn parley_app() -> Application {
        jobs_app_with(vec![
            ("PARLEY_AGENT_HOST", "parley.test".to_owned()),
            ("PARLEY_SIGNING_PRIVATE_KEY", parley_key().replace('\n', "\\n")),
        ])
    }

    fn jobs_app_with(extra: Vec<(&'static str, String)>) -> Application {
        let database = crate::support::database("jobs", "");
        let app = app::configure()
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs([
                ("APP_URL", "http://jobs.test".to_owned()),
                ("DB_CONNECTION", database.connection),
                ("DATABASE_URL", database.url),
                ("MAIL_FILE_DIR", database.mail_dir),
                ("DJANGO_SECRET_KEY", "jobs-test-secret".to_owned()),
                ("INERTIA_SSR", "false".to_owned()),
                ("LOG_LEVEL", "error".to_owned()),
                ("MAIL_MAILER", "file".to_owned()),
            ])
            .with_envs(extra)
            .create();
        crate::support::remember(app)
    }

    async fn seed() -> laravel::Result<()> {
        crate::support::build_schema().await
    }

    fn at(minutes: i64) -> Timestamp {
        let start = Timestamp::from_second(1_900_000_000).unwrap_or_default();
        start.checked_add(SignedDuration::from_mins(minutes)).unwrap_or(start)
    }

    fn mail_to(to: &str) -> Job {
        Job::Mail(Mail::new(to.to_owned(), "Subject".to_owned(), "Body".to_owned()))
    }

    async fn sent() -> laravel::Result<usize> {
        Ok(std::fs::read_dir(crate::support::mail_dir().await?).map_or(0, Iterator::count))
    }

    async fn rows(sql: &'static str) -> laravel::Result<i64> {
        Ok(db::default_connection()?
            .query(sql)
            .scalar::<i64>()
            .await?
            .unwrap_or_default())
    }

    /// A mail provider that takes its time: while it "sends", another task writes to the database
    /// and must not have to wait for the send to finish.
    struct WritesWhileSending;

    impl laravel::mail::Transport for WritesWhileSending {
        async fn send(&self, _email: &laravel::mail::Email) -> laravel::Result<laravel::mail::SentMessage> {
            let elsewhere = laravel::task::spawn(async {
                db::query!("UPDATE django_migrations SET id = id WHERE 0 = 1")
                    .update()
                    .await
            });
            match tokio::time::timeout(std::time::Duration::from_secs(1), elsewhere).await {
                Ok(Ok(Ok(_))) => Ok(laravel::mail::SentMessage::default()),
                Ok(Ok(Err(error))) => Err(error),
                Ok(Err(_)) => Err(laravel::Error::msg("the other writer's task ended early")),
                Err(_) => Err(laravel::Error::msg("another writer waited on the mail being sent")),
            }
        }
    }

    fn slow_mail_app() -> Application {
        let database = crate::support::database("jobs", "&journal_mode=wal");
        let app = app::configure()
            .with_config(|config, _| {
                config
                    .mail
                    .add_mailer("slow", laravel::config::mail::MailerConfig::custom("slow"));
            })
            .with_services(|app| {
                app.mail()
                    .extend("slow", async |_app, _definition| Ok(WritesWhileSending));
            })
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs([
                ("APP_URL", "http://jobs.test".to_owned()),
                ("DB_CONNECTION", database.connection),
                ("DATABASE_URL", database.url),
                ("MAIL_FILE_DIR", database.mail_dir),
                ("DJANGO_SECRET_KEY", "jobs-test-secret".to_owned()),
                ("INERTIA_SSR", "false".to_owned()),
                ("LOG_LEVEL", "error".to_owned()),
                ("MAIL_MAILER", "slow".to_owned()),
            ])
            .create();
        crate::support::remember(app)
    }

    #[laravel::test(app = slow_mail_app)]
    async fn a_mail_being_sent_does_not_hold_the_write_lock(_app: Application) -> laravel::Result<()> {
        seed().await?;
        db::transaction(async |_| jobs::enqueue(&mail_to("player@example.com"), at(0)).await).await?;

        let ran = jobs::run_due("worker", at(0)).await?;
        let error = db::query!("SELECT last_error FROM rust_job")
            .scalar::<String>()
            .await?
            .unwrap_or_default();
        assert_eq!(
            (ran, error.as_str()),
            (1, ""),
            "the mail goes while another request writes"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job").await?,
            0,
            "and the finished job is gone"
        );
        Ok(())
    }

    #[laravel::test(app = jobs_app)]
    async fn a_rolled_back_write_leaves_no_job(_app: Application) -> laravel::Result<()> {
        seed().await?;
        let outcome: laravel::Result<()> = db::transaction(async |_| {
            jobs::enqueue(&mail_to("player@example.com"), at(0)).await?;
            Err(laravel::Error::msg("the write fails after enqueueing"))
        })
        .await;
        assert!(outcome.is_err(), "the write failed");
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job").await?,
            0,
            "its job rolled back with it"
        );
        assert_eq!(jobs::run_due("worker", at(1)).await?, 0, "nothing runs");
        assert_eq!(sent().await?, 0, "nothing is mailed");
        Ok(())
    }

    #[laravel::test(app = jobs_app)]
    async fn a_committed_job_runs_once(_app: Application) -> laravel::Result<()> {
        seed().await?;
        db::transaction(async |_| jobs::enqueue(&mail_to("player@example.com"), at(0)).await).await?;

        assert_eq!(jobs::run_due("worker", at(0)).await?, 1, "the job runs");
        assert_eq!(jobs::run_due("worker", at(5)).await?, 0, "and does not run again");
        assert_eq!(sent().await?, 1, "one mail went out");
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job").await?,
            0,
            "the finished job is gone"
        );
        Ok(())
    }

    #[laravel::test(app = jobs_app)]
    async fn a_failing_job_retries_with_backoff_then_goes_dead_with_its_error(
        _app: Application,
    ) -> laravel::Result<()> {
        seed().await?;
        jobs::enqueue(&mail_to("not an address"), at(0)).await?;

        assert_eq!(jobs::run_due("worker", at(0)).await?, 0, "the first attempt fails");
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job WHERE state = 'pending' AND attempts = 1 AND last_error <> ''").await?,
            1,
            "it waits for a retry with its error kept"
        );
        assert_eq!(jobs::run_due("worker", at(0)).await?, 0, "not before its backoff");
        assert_eq!(
            rows("SELECT attempts FROM rust_job").await?,
            1,
            "no attempt is spent while it waits"
        );
        let mut minute: i64 = 0;
        for _ in 1..MAX_ATTEMPTS {
            minute = minute.saturating_add(61);
            jobs::run_due("worker", at(minute)).await?;
        }
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job WHERE state = 'dead' AND last_error <> ''").await?,
            1,
            "it is dead, with the error that killed it"
        );
        assert_eq!(
            rows("SELECT attempts FROM rust_job").await?,
            MAX_ATTEMPTS,
            "after every attempt"
        );
        assert_eq!(
            jobs::run_due("worker", at(minute.saturating_add(600))).await?,
            0,
            "a dead job is not run again"
        );
        assert_eq!(
            rows("SELECT attempts FROM rust_job").await?,
            MAX_ATTEMPTS,
            "or attempted"
        );
        Ok(())
    }

    #[laravel::test(app = jobs_app)]
    async fn two_workers_never_run_the_same_job(_app: Application) -> laravel::Result<()> {
        seed().await?;
        let jobs_written = 30;
        db::transaction(async |_| {
            for number in 0..jobs_written {
                jobs::enqueue(&mail_to(&format!("player{number}@example.com")), at(0)).await?;
            }
            Ok(())
        })
        .await?;

        let (first, second) = laravel::task::try_join!(jobs::run_due("first", at(0)), jobs::run_due("second", at(0)))?;

        assert_eq!(first.saturating_add(second), jobs_written, "every job ran");
        assert_eq!(sent().await?, jobs_written, "each exactly once");
        assert_eq!(rows("SELECT COUNT(*) FROM rust_job").await?, 0, "and none is left");
        Ok(())
    }

    #[laravel::test(app = jobs_app)]
    async fn a_delayed_job_does_not_run_early(_app: Application) -> laravel::Result<()> {
        seed().await?;
        jobs::enqueue_at(&mail_to("player@example.com"), at(10), at(0)).await?;

        assert_eq!(jobs::run_due("worker", at(9)).await?, 0, "a minute early it waits");
        assert_eq!(sent().await?, 0, "and nothing is mailed");
        assert_eq!(jobs::run_due("worker", at(10)).await?, 1, "on time it runs");
        assert_eq!(sent().await?, 1, "and mails");
        Ok(())
    }

    #[laravel::test(app = jobs_app)]
    async fn a_lapsed_claim_is_taken_again(_app: Application) -> laravel::Result<()> {
        seed().await?;
        jobs::enqueue(&mail_to("player@example.com"), at(0)).await?;
        // A worker that claimed the job and died: the row is running, its lease ends at minute 5.
        db::query!(
            "UPDATE rust_job SET state = 'running', attempts = 1, locked_by = 'dead-worker',
                    locked_until = '2030-03-17 17:51:40.000000'"
        )
        .update()
        .await?;

        assert_eq!(
            jobs::run_due("worker", at(4)).await?,
            0,
            "while the lease holds, nobody takes it"
        );
        assert_eq!(
            jobs::run_due("worker", at(6)).await?,
            1,
            "after it, another worker does"
        );
        assert_eq!(sent().await?, 1, "and the mail goes");
        Ok(())
    }

    /// A job that took its worker down on every attempt is not handed to one more worker.
    #[laravel::test(app = jobs_app)]
    async fn a_job_whose_lease_lapsed_on_the_last_attempt_is_dead(_app: Application) -> laravel::Result<()> {
        seed().await?;
        jobs::enqueue(&mail_to("player@example.com"), at(0)).await?;
        let spent = MAX_ATTEMPTS;
        db::query!(
            "UPDATE rust_job SET state = 'running', attempts = {spent}, locked_by = 'dead-worker',
                    locked_until = '2030-03-17 17:51:40.000000'"
        )
        .update()
        .await?;

        assert_eq!(jobs::run_due("worker", at(6)).await?, 0, "nobody runs it again");

        let dead = db::query!("SELECT COUNT(*) FROM rust_job WHERE state = 'dead'")
            .scalar::<i64>()
            .await?
            .unwrap_or(0);
        assert_eq!(dead, 1, "the row is kept as dead");
        assert_eq!(sent().await?, 0, "and no mail goes");
        Ok(())
    }

    /// A job longer than the lease keeps its lease while it runs, so no second worker takes it.
    #[laravel::test(app = jobs_app)]
    async fn a_renewed_lease_keeps_a_long_job_from_a_second_worker(_app: Application) -> laravel::Result<()> {
        seed().await?;
        jobs::enqueue(&mail_to("player@example.com"), at(0)).await?;
        db::query!(
            "UPDATE rust_job SET state = 'running', attempts = 1, locked_by = 'long-worker',
                    locked_until = '2030-03-17 17:51:40.000000'"
        )
        .update()
        .await?;
        let id = rows("SELECT id FROM rust_job").await?;

        assert!(
            !jobs::renew_lease(id, "other-worker", at(6)).await?,
            "only the owner renews"
        );
        assert!(jobs::renew_lease(id, "long-worker", at(6)).await?, "the owner renews");

        assert_eq!(
            jobs::run_due("other-worker", at(8)).await?,
            0,
            "the job is not taken while its owner still runs it"
        );
        assert_eq!(sent().await?, 0, "so the mail does not go twice");
        assert_eq!(
            jobs::run_due("other-worker", at(12)).await?,
            1,
            "it is taken once the renewed lease lapses"
        );
        Ok(())
    }

    #[laravel::test(app = jobs_app)]
    async fn a_sweep_reschedules_itself_and_keeps_one_row(_app: Application) -> laravel::Result<()> {
        seed().await?;
        jobs::schedule_sweeps(at(0)).await?;
        jobs::schedule_sweeps(at(1)).await?;
        let sweeps = i64::try_from(Sweep::ALL.len()).unwrap_or_default();
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job").await?,
            sweeps,
            "one row per sweep, however often placed"
        );

        let day = 24 * 60;
        assert!(
            jobs::run_due("worker", at(day)).await? >= 5,
            "every sweep ran within the day"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job WHERE state = 'pending' AND attempts = 0").await?,
            sweeps,
            "and waits for its next tick"
        );
        assert_eq!(
            jobs::run_due("worker", at(day)).await?,
            0,
            "not again at the same moment"
        );
        Ok(())
    }

    #[laravel::test(app = jobs_app)]
    async fn a_tick_missed_while_down_runs_once_at_restart(_app: Application) -> laravel::Result<()> {
        seed().await?;
        jobs::schedule_sweeps(at(0)).await?;
        let day = 24 * 60;
        // A restart two days on: every daily tick in between was missed. Django's scheduler
        // drops such ticks; here each sweep's work is done once, and its schedule goes on.
        jobs::schedule_sweeps(at(2 * day)).await?;
        assert_eq!(
            jobs::run_due("worker", at(2 * day)).await?,
            Sweep::ALL.len(),
            "each sweep catches up once, not once per missed tick"
        );
        assert_eq!(
            jobs::run_due("worker", at(2 * day)).await?,
            0,
            "and then waits for its next tick"
        );
        Ok(())
    }

    async fn insert_user(id: i64, language: &str) -> laravel::Result<()> {
        let (email, slug) = (format!("user{id}@example.com"), format!("user{id}"));
        db::query!(
            "INSERT INTO \"user\" (id, password, is_superuser, date_joined, email, is_active, is_staff, name, slug,
                   user_type, username, discord_username, avatar_url, claim_token, email_verified,
                   pending_email, age_band, privacy_revision, language, avatar_source, uploaded_avatar)
             VALUES ({id}, '', FALSE, '2030-01-01 00:00:00', {email}, TRUE, FALSE, {slug}, {slug}, 'active', {slug}, '', '',
                   '', TRUE, '', '', '00000000000000000000000000000000', {language}, 'gravatar', '')"
        )
        .insert()
        .await?;
        Ok(())
    }

    async fn insert_sphere() -> laravel::Result<()> {
        db::query!(
            "INSERT INTO django_site (id, name, domain) VALUES (1, 'Root', 'jobs.test');
             INSERT INTO sphere (id, name, site_id, allow_facilitator_session_edit, logo, logo_original_name,
                   encounters_policy, event_cover_buttons_at_bottom, visibility, parley_enabled,
                   parley_events_enabled, parley_organizers_enabled, require_session_space)
             VALUES (1, 'Root', 1, FALSE, '', '', 'disabled', FALSE, 'public', FALSE, FALSE, FALSE, FALSE);"
        )
        .unprepared()
        .await?;
        Ok(())
    }

    /// A sphere on its own site, as every sphere but the root is.
    async fn insert_guild() -> laravel::Result<()> {
        db::query!(
            "INSERT INTO django_site (id, name, domain) VALUES (2, 'Guild', 'guild.test');
             INSERT INTO sphere (id, name, site_id, allow_facilitator_session_edit, logo, logo_original_name,
                   encounters_policy, event_cover_buttons_at_bottom, visibility, parley_enabled,
                   parley_events_enabled, parley_organizers_enabled, require_session_space)
             VALUES (2, 'Guild', 2, FALSE, '', '', 'disabled', FALSE, 'public', FALSE, FALSE, FALSE, FALSE);"
        )
        .unprepared()
        .await?;
        Ok(())
    }

    #[laravel::test(app = jobs_app)]
    async fn pending_and_lapsed_jobs_share_one_order(_app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_sphere().await?;
        insert_user(1, "en").await?;
        db::query!(
            "INSERT INTO notification_subscription (muted, source, creation_time, sphere_id, user_id)
             VALUES (FALSE, 'visit', '2030-01-01 00:00:00', 1, 1)"
        )
        .insert()
        .await?;
        // The middle job's lease lapsed. It ties on run_at with the last job.
        for (announcement_id, title, minute) in [(1, "Middle", 1), (2, "Last", 1), (3, "First", 0)] {
            db::query!(
                "INSERT INTO announcement (id, title, content, is_published, creation_time, modification_time, sphere_id)
                 VALUES ({announcement_id}, {title}, '', TRUE, '2030-01-01 00:00:00', '2030-01-01 00:00:00', 1)"
            )
            .insert()
            .await?;
            jobs::enqueue(&Job::AnnouncementFanout { announcement_id }, at(minute)).await?;
        }
        db::query!(
            "UPDATE rust_job SET state = 'running', attempts = 1, locked_by = 'dead-worker',
                    locked_until = '2030-03-17 17:51:40.000000'
              WHERE id = (SELECT MIN(id) FROM rust_job)"
        )
        .update()
        .await?;

        assert_eq!(jobs::run_due("worker", at(6)).await?, 3, "every job ran");
        let titles = db::query!("SELECT title FROM notification ORDER BY id")
            .select_as::<(String,)>()
            .await?;
        assert_eq!(
            titles.iter().map(|(title,)| title.as_str()).collect::<Vec<_>>(),
            ["First", "Middle", "Last"],
            "the original schedule wins, then the lowest id, across both states"
        );
        Ok(())
    }

    #[laravel::test(app = jobs_app)]
    async fn a_fanout_rings_each_unmuted_subscriber_once(_app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_sphere().await?;
        for id in 1..=3 {
            insert_user(id, "en").await?;
        }
        db::query!(
            "INSERT INTO notification_subscription (muted, source, creation_time, sphere_id, user_id)
             VALUES (FALSE, 'visit', '2030-01-01 00:00:00', 1, 1), (TRUE, 'visit', '2030-01-01 00:00:00', 1, 2);
             INSERT INTO announcement (id, title, content, is_published, creation_time, modification_time, sphere_id)
             VALUES (7, 'Doors open at nine', 'Bring dice.', TRUE, '2030-01-01 00:00:00', '2030-01-01 00:00:00', 1);"
        )
        .unprepared()
        .await?;
        jobs::enqueue(&Job::AnnouncementFanout { announcement_id: 7 }, at(0)).await?;
        jobs::enqueue(&Job::AnnouncementFanout { announcement_id: 7 }, at(0)).await?;

        assert_eq!(jobs::run_due("worker", at(0)).await?, 2, "both jobs run");
        assert_eq!(
            rows("SELECT COUNT(*) FROM notification WHERE kind = 'announcement' AND recipient_id = 1 AND title = 'Doors open at nine'").await?,
            1,
            "the subscriber hears once"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM notification").await?,
            1,
            "the muted and the stranger do not"
        );
        Ok(())
    }

    /// Django's `printables_reminders_tick`: an event starting within two days that nobody has
    /// printed for yet, and nobody was reminded about, rings its sphere's managers once, in
    /// their language, with a mail; comms members and other events are left alone.
    #[laravel::test(app = jobs_app)]
    async fn a_printables_reminder_rings_the_managers_of_an_event_two_days_out(
        _app: Application,
    ) -> laravel::Result<()> {
        seed().await?;
        insert_sphere().await?;
        insert_user(1, "en").await?;
        insert_user(2, "pl").await?;
        let soon = at(24 * 60).strftime("%Y-%m-%d %H:%M:%S%.6f").to_string();
        let later = at(3 * 24 * 60).strftime("%Y-%m-%d %H:%M:%S%.6f").to_string();
        let end = at(4 * 24 * 60).strftime("%Y-%m-%d %H:%M:%S%.6f").to_string();
        db::query!("INSERT INTO sphere_managers (sphere_id, user_id, role) VALUES (1, 1, 'manager'), (1, 2, 'comms')")
            .insert()
            .await?;
        // NOTE: literals, which either database reads as a time; a text parameter is no time to Postgres.
        let sql = format!(
            "INSERT INTO event (id, name, slug, description, start_time, end_time, sphere_id, cover_image, logo,
                   auto_confirm_sessions, use_session_cover_placeholders, use_participants_label,
                   cover_image_original_name, logo_original_name, address, visibility, printables_last_printed_at)
             VALUES (1, 'Soon', 'soon', '', '{soon}', '{later}', 1, '', '', FALSE, FALSE, FALSE, '', '', '', 'public', NULL),
                    (2, 'Later', 'later', '', '{later}', '{end}', 1, '', '', FALSE, FALSE, FALSE, '', '', '', 'public', NULL),
                    (3, 'Printed', 'printed', '', '{soon}', '{later}', 1, '', '', FALSE, FALSE, FALSE, '', '', '', 'public',
                     '{soon}')"
        );
        db::default_connection()?
            .query(db::sqlx::AssertSqlSafe(sql))
            .insert()
            .await?;

        for _ in 0..2 {
            jobs::enqueue(
                &Job::Sweep {
                    sweep: Sweep::PrintablesReminders,
                },
                at(0),
            )
            .await?;
            jobs::run_due("worker", at(0)).await?;
        }
        jobs::run_due("worker", at(1)).await?;

        assert_eq!(
            rows(
                "SELECT COUNT(*) FROM notification WHERE kind = 'printables_ready' AND recipient_id = 1
                   AND title = 'Print your materials for Soon' AND url = 'https://jobs.test/event/soon/print/'"
            )
            .await?,
            1,
            "the manager hears once, in English"
        );
        assert_eq!(rows("SELECT COUNT(*) FROM notification").await?, 1, "nobody else does");
        assert_eq!(
            rows("SELECT COUNT(*) FROM event WHERE printables_reminder_sent_at IS NOT NULL").await?,
            1,
            "the event is marked"
        );
        assert_eq!(sent().await?, 1, "and mailed");
        Ok(())
    }

    async fn mails() -> laravel::Result<Vec<String>> {
        Ok(std::fs::read_dir(crate::support::mail_dir().await?).map_or_else(
            |_| Vec::new(),
            |entries| {
                entries
                    .filter_map(|entry| std::fs::read_to_string(entry.ok()?.path()).ok())
                    .collect()
            },
        ))
    }

    async fn run_sweep(sweep: Sweep, minutes: i64) -> laravel::Result<()> {
        jobs::enqueue(&Job::Sweep { sweep }, at(minutes)).await?;
        jobs::run_due("worker", at(minutes)).await?;
        Ok(())
    }

    fn stamp(minutes: i64) -> Stamp {
        Stamp::at(at(minutes))
    }

    /// Django's `verification_reminders_tick`: an unproven address last sent a link over a week
    /// ago, or never, gets a fresh one (a pending address before the old one); a proven
    /// address, or one sent a link two days ago, does not; a second run the same day sends
    /// nothing.
    #[laravel::test(app = jobs_app)]
    async fn a_week_old_unproven_address_gets_a_fresh_link_once(_app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_sphere().await?;
        for id in 1..=4 {
            insert_user(id, "en").await?;
        }
        let (week_ago, two_days_ago) = (stamp(-8 * 24 * 60), stamp(-2 * 24 * 60));
        db::query!("UPDATE \"user\" SET email_verified = FALSE WHERE id IN (1, 4)")
            .update()
            .await?;
        db::query!(
            "UPDATE \"user\" SET pending_email = 'new3@example.com', email_verification_sent_at = {week_ago} WHERE id = 3"
        )
        .update()
        .await?;
        db::query!("UPDATE \"user\" SET email_verification_sent_at = {two_days_ago} WHERE id = 4")
            .update()
            .await?;

        run_sweep(Sweep::VerificationReminders, 0).await?;
        run_sweep(Sweep::VerificationReminders, 1).await?;

        let mails = mails().await?;
        let to: Vec<&str> = mails
            .iter()
            .filter_map(|mail| mail.lines().find_map(|line| line.strip_prefix("To: ")))
            .collect();
        assert_eq!(to.len(), 2, "two reminders, once each: {to:?}");
        assert!(to.contains(&"user1@example.com"), "the never-sent address");
        assert!(
            to.contains(&"new3@example.com"),
            "the pending address, not the proven one"
        );
        assert!(
            mails
                .iter()
                .all(|mail| mail.contains("https://jobs.test/crowd/email/link/")),
            "each carries a confirm link on the root domain"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM notification WHERE kind = 'email_verification'").await?,
            2,
            "with a bell each"
        );
        let now = stamp(0);
        assert_eq!(
            rows_where_sent_at(&now).await?,
            2,
            "both sends claimed the throttle at the sweep's time"
        );
        Ok(())
    }

    fn copied_database_app() -> Application {
        jobs_app_with(vec![("ROOT_DOMAIN", "staging.test".to_owned())])
    }

    /// Django's `absolute_url(…, domain=settings.ROOT_DOMAIN)`: on staging's copy of production's
    /// database site 1 is production, and a mail that linked there would leave staging.
    #[laravel::test(app = copied_database_app)]
    async fn a_mailed_link_names_root_domain_not_the_first_site(_app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_sphere().await?;
        insert_user(1, "en").await?;
        db::query!("UPDATE \"user\" SET email_verified = FALSE WHERE id = 1")
            .update()
            .await?;

        run_sweep(Sweep::VerificationReminders, 0).await?;

        let mails = mails().await?;
        assert_eq!(mails.len(), 1);
        assert!(
            mails
                .iter()
                .all(|mail| mail.contains("https://staging.test/crowd/email/link/") && !mail.contains("jobs.test")),
            "{mails:?}"
        );
        Ok(())
    }

    /// Django's `EmailLinkPageView`: the mailed link shows what it would do and changes nothing
    /// on GET; the POST promotes the pending address and tells the replaced, proven one; a spent
    /// or forged link changes nothing.
    #[laravel::test(app = jobs_app)]
    async fn a_confirm_link_promotes_the_pending_address_and_tells_the_old_one(
        app: Application,
    ) -> laravel::Result<()> {
        seed().await?;
        insert_sphere().await?;
        insert_user(1, "en").await?;
        db::query!("UPDATE \"user\" SET pending_email = 'new1@example.com' WHERE id = 1")
            .update()
            .await?;
        run_sweep(Sweep::VerificationReminders, 0).await?;
        let link = mails()
            .await?
            .iter()
            .find_map(|mail| {
                mail.lines()
                    .find_map(|line| line.strip_prefix("https://jobs.test").map(str::to_owned))
            })
            .unwrap_or_default();
        assert!(link.starts_with("/crowd/email/link/"), "{link}");

        let page = app.get(&link).await;
        assert_eq!(
            page.assert_inertia().prop("page").and_then(serde_json::Value::as_str),
            Some("confirm")
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM \"user\" WHERE email = 'user1@example.com'").await?,
            1,
            "opening the link changes nothing"
        );
        app.post("/crowd/email/link/forged:token:sig/").await.assert_status(200);
        app.post(&link).await.assert_redirect_to("http://jobs.test/");
        assert_eq!(
            rows(
                "SELECT COUNT(*) FROM \"user\" WHERE email = 'new1@example.com' AND email_verified AND pending_email = ''"
            )
            .await?,
            1,
            "the pending address is the account's now"
        );
        assert_eq!(
            rows(
                "SELECT COUNT(*) FROM notification WHERE kind = 'email_change_completed'
                   AND title = 'Your email address was changed' AND url = 'https://jobs.test/crowd/profile/'"
            )
            .await?,
            1,
            "with a bell"
        );
        jobs::run_due("worker", at(2)).await?;
        assert!(
            mails().await?.iter().any(|mail| mail.contains("To: user1@example.com")),
            "and a mail to the address it replaced"
        );
        let spent = app.get(&link).await;
        assert_eq!(
            spent.assert_inertia().prop("page").and_then(serde_json::Value::as_str),
            Some("invalid"),
            "a spent link shows as spent before anyone presses anything"
        );
        app.post(&link).await.assert_status(200);
        assert_eq!(
            rows("SELECT COUNT(*) FROM notification WHERE kind = 'email_change_completed'").await?,
            1,
            "a spent link does nothing again"
        );
        Ok(())
    }

    async fn rows_where_sent_at(at: &Stamp) -> laravel::Result<i64> {
        Ok(
            db::query!("SELECT COUNT(*) FROM \"user\" WHERE email_verification_sent_at = {at} AND id IN (1, 3)")
                .scalar::<i64>()
                .await?
                .unwrap_or_default(),
        )
    }

    async fn insert_published_event(id: i64, visibility: &str, sphere_id: i64) -> laravel::Result<()> {
        let (published, start, end) = (stamp(-60), stamp(60), stamp(24 * 60));
        let slug = format!("event{id}");
        db::query!(
            "INSERT INTO event (id, name, slug, description, start_time, end_time, sphere_id, cover_image, logo,
                   auto_confirm_sessions, use_session_cover_placeholders, use_participants_label,
                   cover_image_original_name, logo_original_name, address, visibility, publication_time)
             VALUES ({id}, 'Summer Con', {slug}, '', {start}, {end}, {sphere_id}, '', '', FALSE, FALSE, FALSE, '', '', '', {visibility}, {published})"
        )
        .insert()
        .await?;
        Ok(())
    }

    /// Django's `sphere_announcements_tick`: a published public event rings each follower who
    /// confirmed they are 16 or older and mails those who agreed to email at a proven address, with the
    /// subscription footer and RFC 8058's one-click unsubscribe; an unlisted event is not
    /// announced, and a second run announces nothing again.
    #[laravel::test(app = jobs_app)]
    async fn a_published_event_is_announced_to_adult_subscribers_once(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_sphere().await?;
        insert_guild().await?;
        for id in 1..=3 {
            insert_user(id, "en").await?;
        }
        db::query!(
            "UPDATE \"user\" SET age_band = '16_plus' WHERE id IN (1, 2);
             UPDATE \"user\" SET email_verified = FALSE WHERE id = 2;
             INSERT INTO notification_subscription (muted, source, creation_time, sphere_id, user_id, email_consent_time)
             VALUES (FALSE, 'visit', '2030-01-01 00:00:00', 2, 1, '2030-01-01 00:00:00'), (FALSE, 'visit', '2030-01-01 00:00:00', 2, 2, '2030-01-01 00:00:00'), (FALSE, 'visit', '2030-01-01 00:00:00', 2, 3, '2030-01-01 00:00:00');"
        )
        .unprepared()
        .await?;
        insert_published_event(1, "public", 2).await?;
        insert_published_event(2, "unlisted", 2).await?;

        run_sweep(Sweep::SphereAnnouncements, 0).await?;
        run_sweep(Sweep::SphereAnnouncements, 1).await?;

        assert_eq!(
            rows(
                "SELECT COUNT(*) FROM notification WHERE kind = 'sphere_event_published'
                   AND title = 'Guild announced Summer Con' AND url = 'https://guild.test/event/event1/'"
            )
            .await?,
            2,
            "both adults hear once; the unconfirmed account does not"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM event WHERE subscribers_announced_at IS NOT NULL").await?,
            1,
            "only the public event is stamped"
        );
        let mails = mails().await?;
        assert_eq!(mails.len(), 1, "only the proven address is mailed");
        let mail = mails.first().map_or("", String::as_str);
        assert!(mail.contains("To: user1@example.com"), "{mail}");
        assert!(
            mail.contains("List-Unsubscribe-Post: List-Unsubscribe=One-Click"),
            "{mail}"
        );
        let confirm = mail
            .lines()
            .find_map(|line| line.strip_prefix("List-Unsubscribe: <https://jobs.test"))
            .and_then(|rest| rest.strip_suffix('>'))
            .unwrap_or_default()
            .to_owned();
        assert!(confirm.ends_with("/do/unsubscribe"), "{confirm}");
        let page = confirm.trim_end_matches("do/unsubscribe").to_owned();

        app.get(&page).await.assert_status(200);
        app.get(&confirm).await.assert_redirect_to(page.replace(':', "%3A"));
        app.get("/dashboard/unsubscribe/forged:token:sig/")
            .await
            .assert_status(404);
        app.post("/dashboard/unsubscribe/forged:token:sig/do/unsubscribe")
            .form([("List-Unsubscribe", "One-Click")])
            .await
            .assert_status(404);
        assert_eq!(
            rows("SELECT COUNT(*) FROM notification_subscription WHERE email_consent_time IS NOT NULL").await?,
            3,
            "a forged link stops nothing"
        );
        app.post(&confirm)
            .form([("List-Unsubscribe", "One-Click")])
            .await
            .assert_status(200);
        assert_eq!(
            rows("SELECT COUNT(*) FROM notification_subscription WHERE user_id = 1 AND NOT muted AND email_consent_time IS NULL")
                .await?,
            1,
            "the one-click POST stops this sphere's mail and leaves its bell on"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM notification_subscription WHERE email_consent_time IS NOT NULL").await?,
            2,
            "and nobody else's"
        );
        Ok(())
    }

    /// The bell and the email of one subscription are switched apart: a muted one that agreed
    /// to email is mailed and not rung, and one that never agreed is rung and not mailed.
    #[laravel::test(app = jobs_app)]
    async fn a_new_event_reaches_each_follower_by_the_mediums_they_keep_on(_app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_sphere().await?;
        insert_guild().await?;
        for id in 1..=2 {
            insert_user(id, "en").await?;
        }
        db::query!(
            "UPDATE \"user\" SET age_band = '16_plus' WHERE id IN (1, 2);
             INSERT INTO notification_subscription (muted, source, creation_time, sphere_id, user_id, email_consent_time)
             VALUES (TRUE, 'dashboard', '2030-01-01 00:00:00', 2, 1, '2030-01-01 00:00:00'),
                    (FALSE, 'visit', '2030-01-01 00:00:00', 2, 2, NULL);"
        )
        .unprepared()
        .await?;
        insert_published_event(1, "public", 2).await?;

        run_sweep(Sweep::SphereAnnouncements, 0).await?;

        assert_eq!(
            rows("SELECT COUNT(*) FROM notification WHERE kind = 'sphere_event_published' AND recipient_id = 2")
                .await?,
            1,
            "the follower with the bell on is rung"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM notification WHERE kind = 'sphere_event_published' AND recipient_id = 1")
                .await?,
            0,
            "the muted one is not"
        );
        let mails = mails().await?;
        assert_eq!(mails.len(), 1, "only the one who agreed to email is mailed");
        let mail = mails.first().map_or("", String::as_str);
        assert!(mail.contains("To: user1@example.com"), "{mail}");
        Ok(())
    }

    /// The root sphere is the page's own home, not a subscription: its events ring nobody who
    /// visited it, and are still stamped.
    #[laravel::test(app = jobs_app)]
    async fn the_root_sphere_s_events_ring_nobody(_app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_sphere().await?;
        insert_user(1, "en").await?;
        db::query!(
            "UPDATE \"user\" SET age_band = '16_plus' WHERE id = 1;
             INSERT INTO notification_subscription (muted, source, creation_time, sphere_id, user_id)
             VALUES (FALSE, 'visit', '2030-01-01 00:00:00', 1, 1);"
        )
        .unprepared()
        .await?;
        insert_published_event(1, "public", 1).await?;

        run_sweep(Sweep::SphereAnnouncements, 0).await?;

        assert_eq!(rows("SELECT COUNT(*) FROM notification").await?, 0, "nobody is rung");
        assert_eq!(
            rows("SELECT COUNT(*) FROM event WHERE subscribers_announced_at IS NOT NULL").await?,
            1,
            "the event is stamped"
        );
        Ok(())
    }

    /// Django's `_SphereSubscriptionMail._authorized` at send time: a mail queued under a
    /// consent that no longer stands is dropped, not sent and not retried.
    #[laravel::test(app = jobs_app)]
    async fn a_promotional_mail_for_a_withdrawn_subscription_is_not_sent(_app: Application) -> laravel::Result<()> {
        seed().await?;
        let job = Job::PromotionalMail {
            subscription_id: 404,
            user_id: 1,
            consented_at: Stamp::at(at(0)),
            mail: Mail::new("user1@example.com".to_owned(), "Hi".to_owned(), "Body".to_owned()),
        };
        jobs::enqueue(&job, at(0)).await?;
        assert_eq!(jobs::run_due("worker", at(0)).await?, 1, "the job finishes");
        assert_eq!(sent().await?, 0, "without a mail");
        Ok(())
    }

    fn posthog_app() -> Application {
        jobs_app_with(vec![
            ("POSTHOG_API_KEY", "phc_jobs".to_owned()),
            ("POSTHOG_HOST", "https://posthog.test".to_owned()),
        ])
    }

    /// Django's `report_exception`: the fault goes to `PostHog`'s capture endpoint as a
    /// `$exception` with no person profile, the path redacted; a refusal retries.
    #[laravel::test(app = posthog_app)]
    async fn a_fault_report_reaches_posthog_redacted_and_a_refusal_retries(_app: Application) -> laravel::Result<()> {
        seed().await?;
        let http = laravel::http::client::fake().with(
            "posthog.test/*",
            laravel::http::client::sequence()
                .push(laravel::http::client::response().status(503))
                .when_empty(laravel::http::client::response()),
        );
        let job = Job::FaultReport {
            distinct_id: "anonymous".to_owned(),
            path: "/offer/:token/claim/".to_owned(),
            status: 500,
            exceptions: Vec::new(),
        };
        jobs::enqueue(&job, at(0)).await?;

        let first = jobs::run_due("worker", at(0)).await?;
        assert_eq!(http.sent().len(), 1, "one attempt reached PostHog");
        assert_eq!(first, 0, "the refusal leaves it pending");
        assert_eq!(jobs::run_due("worker", at(1)).await?, 1, "the retry is delivered");
        let sent = http.sent();
        let last = sent.last().ok_or_else(|| laravel::Error::msg("nothing sent"))?;
        assert_eq!(last.url(), "https://posthog.test/i/v0/e/");
        let body: serde_json::Value = last.json().map_err(|error| laravel::Error::msg(error.to_string()))?;
        assert_eq!(body["event"], "$exception");
        assert_eq!(body["api_key"], "phc_jobs");
        assert_eq!(body["properties"]["$process_person_profile"], false);
        assert_eq!(body["properties"]["path"], "/offer/:token/claim/");
        Ok(())
    }

    /// Django's `capture_exception(exception)`: a request that fails reports the error itself,
    /// its type, message and where it was raised, as posthog-python's `$exception_list` does.
    #[laravel::test(app = posthog_app)]
    async fn a_failed_request_reports_its_error_to_posthog(app: Application) -> laravel::Result<()> {
        seed().await?;
        db::query!("ALTER TABLE django_site RENAME TO django_site_gone")
            .unprepared()
            .await?;
        let http = laravel::http::client::fake().with("posthog.test/*", laravel::http::client::response());

        app.get("/about/").await.assert_status(500);
        assert_eq!(
            jobs::run_due("worker", laravel::now().timestamp()).await?,
            1,
            "the report is sent"
        );

        let sent = http.sent();
        let report = sent.last().ok_or_else(|| laravel::Error::msg("nothing sent"))?;
        let body: serde_json::Value = report.json().map_err(|error| laravel::Error::msg(error.to_string()))?;
        let raised = &body["properties"]["$exception_list"][0];
        assert_eq!(body["properties"]["$exception_level"], "error");
        assert_eq!(raised["mechanism"]["handled"], true);
        assert!(
            raised["value"]
                .as_str()
                .is_some_and(|value| value.contains("django_site")),
            "the database's own message: {raised}"
        );
        assert_ne!(
            raised["type"], "ServerError",
            "the error's type, not the status: {raised}"
        );
        assert!(
            raised["stacktrace"]["frames"][0]["filename"]
                .as_str()
                .is_some_and(|file| file.starts_with("src/")),
            "where it was raised: {raised}"
        );
        Ok(())
    }

    #[laravel::test(app = jobs_app)]
    async fn a_stale_listing_closes_and_its_waiters_hear_so(_app: Application) -> laravel::Result<()> {
        #[derive(db::FromRow)]
        struct Notice {
            recipient_id: i64,
            creation_time: Stamp,
        }

        seed().await?;
        insert_sphere().await?;
        insert_user(1, "en").await?;
        insert_user(2, "en").await?;
        db::query!(
            "INSERT INTO listing (id, seeking, title, what, description, seats, medium, place, starts_at, when_text,
                   contact, status, opened_at, header_image, header_image_original_name, creation_time, author_id,
                   sphere_id, party_id)
             VALUES (3, 'players', 'Old campaign', '', '', NULL, '', '', NULL, 'Fridays', 'email', 'open',
                   '2030-01-01 00:00:00', '', '', '2030-01-01 00:00:00', 1, 1, NULL),
                    (4, 'players', 'New campaign', '', '', NULL, '', '', NULL, 'Fridays', 'email', 'open',
                   '2030-03-17 00:00:00', '', '', '2030-03-17 00:00:00', 1, 1, NULL);
             INSERT INTO listing_response (message, contact, status, decline_message, creation_time, listing_id,
                   user_id, party_id)
             VALUES ('Me!', 'email', 'waiting', '', '2030-01-02 00:00:00', 3, 2, NULL),
                    ('Me too!', 'email', 'waiting', '', '2030-03-17 00:00:00', 4, 2, NULL);"
        )
        .unprepared()
        .await?;
        // Many more responders, with response order different from account order.
        for id in 3..=132 {
            insert_user(id, "pl").await?;
        }
        db::query!(
            "INSERT INTO listing_response (message, contact, status, decline_message, creation_time, listing_id, user_id)
             SELECT 'Interested', 'email', 'waiting', '', '2030-01-02 00:00:00', 3, id
               FROM \"user\" WHERE id >= 3 ORDER BY id DESC"
        )
        .insert()
        .await?;
        jobs::enqueue(
            &Job::Sweep {
                sweep: Sweep::CloseStaleListings,
            },
            at(0),
        )
        .await?;

        assert_eq!(jobs::run_due("worker", at(0)).await?, 1, "the sweep runs");
        assert_eq!(
            rows("SELECT COUNT(*) FROM listing WHERE status = 'closed'").await?,
            1,
            "only the listing open past 30 days closes"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM listing_response WHERE status = 'not_chosen' AND listing_id = 3").await?,
            131,
            "all its waiting responses are marked not chosen"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM notification WHERE kind = 'listing_not_chosen' AND recipient_id = 2 AND title = 'Old campaign has closed'").await?,
            1,
            "and its responder hears it in the bell"
        );
        let notices: Vec<Notice> = db::query!(
            "SELECT recipient_id, creation_time FROM notification
              WHERE kind = 'listing_not_chosen' AND url = 'https://jobs.test/board/3/' AND read_at IS NULL
              ORDER BY id"
        )
        .select_as()
        .await?;
        assert!(
            notices
                .iter()
                .map(|n| n.recipient_id)
                .eq(std::iter::once(2).chain((3..=132).rev()))
        );
        assert!(
            notices
                .windows(2)
                .all(|pair| pair[0].creation_time == pair[1].creation_time)
        );
        assert_eq!(rows("SELECT COUNT(*) FROM notification").await?, 131);
        Ok(())
    }

    /// An event in the root sphere with one scheduled session (participant limit 1) whose
    /// category offers freed seats; returns the session's id.
    async fn insert_offering_session() -> laravel::Result<i64> {
        db::query!(
            "INSERT INTO event (id, name, slug, description, start_time, end_time, sphere_id, cover_image, logo,
                   auto_confirm_sessions, use_session_cover_placeholders, use_participants_label,
                   cover_image_original_name, logo_original_name, address, visibility)
             VALUES (1, 'Con', 'con', '', '2031-05-01 08:00:00', '2031-05-03 20:00:00', 1, '', '', FALSE, FALSE, FALSE, '', '',
                   '', 'public');
             INSERT INTO proposal_category (id, name, slug, max_participants_limit, min_participants_limit, event_id,
                   durations, description, offer_claim_window, promotion_mode, asks_availability)
             VALUES (1, 'RPG', 'rpg', 6, 1, 1, '[]', '', CAST('3600000000 microseconds' AS INTERVAL), 'offer_claim', FALSE);
             INSERT INTO session (id, title, slug, description, creation_time, modification_time, participants_limit,
                   min_age, status, contact_email, duration, cover_image, event_id, ident, cover_image_original_name,
                   facilitator_name, schedule_confirmed, contact_language, category_id)
             VALUES (5, 'Dragon hunt', 'dragon-hunt', '', '2030-01-01 00:00:00', '2030-01-01 00:00:00', 1, 0,
                   'accepted', '', '', '', 1, 'dragon-hunt', '', '', TRUE, 'en', 1);
             INSERT INTO agenda_item (session_id, start_time, end_time, space_id)
             VALUES (5, '2031-05-01 10:00:00', '2031-05-01 14:00:00', NULL);"
        )
        .unprepared()
        .await?;
        Ok(5)
    }

    #[laravel::test(app = jobs_app)]
    async fn an_offer_deadline_drops_the_unclaimed_seat_and_tells_its_owner(_app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_sphere().await?;
        insert_user(1, "en").await?;
        insert_user(2, "en").await?;
        let session_id = insert_offering_session().await?;
        db::query!(
            "INSERT INTO session_participant (id, creation_time, modification_time, status, session_id, user_id,
                   claim_token, offered_at, offer_expires_at)
             VALUES (8, '2030-01-01 00:00:00', '2030-01-01 00:00:00', 'offered', {session_id}, 1, 'lapsed-token',
                   '2030-03-17 16:00:00', '2030-03-17 17:00:00'),
                    (9, '2030-01-01 00:00:00', '2030-01-01 00:00:00', 'offered', {session_id}, 2, 'open-token',
                   '2030-03-17 17:00:00', '2030-03-17 18:00:00')"
        )
        .insert()
        .await?;
        jobs::enqueue(&Job::ExpireOffer { participation_id: 8 }, at(0)).await?;
        jobs::enqueue(&Job::ExpireOffer { participation_id: 9 }, at(0)).await?;

        assert_eq!(
            jobs::run_due("worker", at(0)).await?,
            3,
            "both deadline jobs run, and the mail one of them queued"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM session_participant WHERE id = 8").await?,
            0,
            "the lapsed offer is dropped"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM session_participant WHERE id = 9 AND status = 'offered'").await?,
            1,
            "an offer still inside its window is kept"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM notification WHERE kind = 'offer_expired' AND recipient_id = 1 AND title = 'Your offer for Dragon hunt expired'").await?,
            1,
            "its owner hears the seat went"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM notification WHERE kind = 'offer_expired' AND url = 'https://jobs.test/event/con/?session=5'").await?,
            1,
            "with a link over HTTPS, as Django's absolute_url builds one off a request"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM notification WHERE recipient_id = 2").await?,
            0,
            "the other does not"
        );
        assert_eq!(sent().await?, 1, "and gets the same by mail");
        Ok(())
    }

    #[laravel::test(app = jobs_app)]
    async fn a_declined_offer_offers_the_seat_to_the_next_waiter_with_a_deadline_job(
        app: Application,
    ) -> laravel::Result<()> {
        seed().await?;
        insert_sphere().await?;
        insert_user(1, "en").await?;
        insert_user(2, "en").await?;
        let session_id = insert_offering_session().await?;
        db::query!(
            "INSERT INTO session_participant (id, creation_time, modification_time, status, session_id, user_id,
                   claim_token, offered_at, offer_expires_at)
             VALUES (8, '2030-01-01 00:00:00', '2030-01-01 00:00:00', 'offered', {session_id}, 1, 'first-token',
                   '2030-01-01 00:00:00', '2031-01-01 00:00:00'),
                    (9, '2030-01-02 00:00:00', '2030-01-02 00:00:00', 'waiting', {session_id}, 2, '', NULL, NULL)"
        )
        .insert()
        .await?;

        app.post("/offer/someone-elses-token/decline/")
            .await
            .assert_redirect_to("/");
        assert_eq!(
            rows("SELECT COUNT(*) FROM session_participant").await?,
            2,
            "an unknown token drops nothing"
        );

        app.post("/offer/first-token/decline/")
            .await
            .assert_redirect_to("/event/con/");

        assert_eq!(
            rows("SELECT COUNT(*) FROM session_participant WHERE id = 8").await?,
            0,
            "the declined seat is released"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM session_participant WHERE id = 9 AND status = 'offered' AND length(claim_token) = 64").await?,
            1,
            "and offered to the next waiter under a fresh token"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM notification WHERE kind = 'waitlist_offer' AND recipient_id = 2").await?,
            1,
            "who is rung"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job WHERE kind = 'expire_offer' AND run_at > created_at").await?,
            1,
            "and whose deadline is a job due later"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job WHERE kind = 'mail'").await?,
            1,
            "beside the mail"
        );
        let now = laravel::now().timestamp();
        assert_eq!(jobs::run_due("worker", now).await?, 1, "now only the mail is due");
        let later = now.checked_add(SignedDuration::from_hours(2)).unwrap_or(now);
        jobs::run_due("worker", later).await?;
        assert_eq!(
            rows("SELECT COUNT(*) FROM session_participant WHERE id = 9").await?,
            0,
            "past the deadline the unclaimed offer is gone"
        );
        Ok(())
    }

    fn claims_of(token: &str) -> laravel::Result<serde_json::Value> {
        use base64::Engine;
        use base64::engine::general_purpose::URL_SAFE_NO_PAD;
        use ring::signature::{RSA_PKCS1_2048_8192_SHA256, RsaKeyPair, UnparsedPublicKey};

        let fail = |what: &str| laravel::Error::msg(what.to_owned());
        let (unsigned, signature) = token.rsplit_once('.').ok_or_else(|| fail("no signature"))?;
        let body: String = parley_key().lines().filter(|line| !line.starts_with("-----")).collect();
        let der = base64::engine::general_purpose::STANDARD
            .decode(body)
            .map_err(|_e| fail("key"))?;
        let key = RsaKeyPair::from_pkcs8(&der).map_err(|_e| fail("key"))?;
        let signature = URL_SAFE_NO_PAD.decode(signature).map_err(|_e| fail("signature"))?;
        UnparsedPublicKey::new(&RSA_PKCS1_2048_8192_SHA256, key.public().as_ref())
            .verify(unsigned.as_bytes(), &signature)
            .map_err(|_e| fail("the signature does not verify"))?;
        let payload = unsigned.split('.').nth(1).ok_or_else(|| fail("no payload"))?;
        let json = URL_SAFE_NO_PAD.decode(payload).map_err(|_e| fail("payload"))?;
        serde_json::from_slice(&json).map_err(|error| laravel::Error::msg(error.to_string()))
    }

    #[laravel::test(app = parley_app)]
    async fn a_revocation_reaches_the_worker_signed_and_a_refusal_retries(_app: Application) -> laravel::Result<()> {
        seed().await?;
        let http = laravel::http::client::fake().with(
            "parley.test/*",
            laravel::http::client::sequence()
                .push(laravel::http::client::response().status(503))
                .when_empty(laravel::http::client::response()),
        );
        let job = Job::ParleyRevocation {
            sphere_id: 7,
            subject: "*".to_owned(),
        };
        db::transaction(async |_| jobs::enqueue(&job, at(0)).await).await?;

        assert_eq!(
            jobs::run_due("worker", at(0)).await?,
            0,
            "the Worker's 503 leaves the job to retry"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job WHERE state = 'pending' AND last_error LIKE '%503%'").await?,
            1,
            "with the refusal kept"
        );
        assert_eq!(jobs::run_due("worker", at(1)).await?, 1, "the retry is delivered");

        let sent = http.sent();
        assert_eq!(sent.len(), 2, "two attempts reached the Worker");
        let last = sent.last().ok_or_else(|| laravel::Error::msg("nothing sent"))?;
        assert_eq!(last.url(), "https://parley.test/revoke");
        let body: serde_json::Value = last.json().map_err(|error| laravel::Error::msg(error.to_string()))?;
        let claims = claims_of(body["token"].as_str().unwrap_or_default())?;
        assert_eq!(claims["aud"], "parley-revocation");
        assert_eq!(claims["sphere"], "7");
        assert_eq!(claims["sub"], "*");
        assert_eq!(
            claims["revokedBefore"],
            at(1).as_second(),
            "by Django's alias, as the Worker reads it"
        );
        assert_eq!(claims["exp"], at(1).as_second().saturating_add(12 * 60 * 60));
        Ok(())
    }

    #[laravel::test(app = jobs_app)]
    async fn an_unconfigured_worker_skips_the_revocation_without_failing(_app: Application) -> laravel::Result<()> {
        seed().await?;
        let http = laravel::http::client::fake();
        let job = Job::ParleyRevocation {
            sphere_id: 7,
            subject: "42".to_owned(),
        };
        db::transaction(async |_| jobs::enqueue(&job, at(0)).await).await?;

        assert_eq!(jobs::run_due("worker", at(0)).await?, 1, "the job finishes");
        http.assert_nothing_sent();
        assert_eq!(rows("SELECT COUNT(*) FROM rust_job").await?, 0, "and is not retried");
        Ok(())
    }

    const WEBHOOK_SECRET: &str = "whsec_jobs_test";

    fn stripe_app() -> Application {
        jobs_app_with(vec![
            ("STRIPE_SECRET_KEY", "sk_test_jobs".to_owned()),
            ("STRIPE_CONNECT_WEBHOOK_SECRET", WEBHOOK_SECRET.to_owned()),
            ("ROOT_DOMAIN", "jobs.test".to_owned()),
        ])
    }

    /// Stripe's `Stripe-Signature` for `payload`, signed now with the webhook secret.
    fn stripe_signature(payload: &str) -> String {
        use hmac::{KeyInit, Mac};
        let at = laravel::now().timestamp().as_second();
        let mut mac =
            hmac::Hmac::<sha2::Sha256>::new_from_slice(WEBHOOK_SECRET.as_bytes()).expect("HMAC takes any key");
        mac.update(format!("{at}.{payload}").as_bytes());
        let signature: String = mac
            .finalize()
            .into_bytes()
            .iter()
            .flat_map(|byte| [byte >> 4, byte & 0x0f])
            .filter_map(|nibble| char::from_digit(u32::from(nibble), 16))
            .collect();
        format!("t={at},v1={signature}")
    }

    /// Django's `_refund_late`: a payment for an order already expired issues nothing, answers
    /// Stripe at once, and sends the money back from a job outside the write; Stripe's refusal
    /// retries the job under the same idempotency key.
    #[laravel::test(app = stripe_app)]
    async fn a_payment_for_an_expired_order_is_refunded_from_a_job(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_sphere().await?;
        insert_offering_session().await?;
        db::query!(
            "INSERT INTO ticket_type (id, name, description, price, currency, quantity, sales_start, sales_end,
                   is_archived, \"order\", creation_time, modification_time, event_id)
             VALUES (1, 'Weekend', '', 5000, 'pln', NULL, NULL, NULL, FALSE, 0, '2030-01-01 00:00:00',
                   '2030-01-01 00:00:00', 1);
             INSERT INTO ticket_order (id, reference, email, guest_client, status, currency, total, platform_fee,
                   stripe_account_id, stripe_checkout_session_id, stripe_payment_intent_id, hold_until, paid_at,
                   refunded_at, creation_time, modification_time, event_id, buyer_id, claim_mailed_at)
             VALUES (3, 'late', 'a@b.test', '', 'expired', 'pln', 5000, 175, 'acct_organiser', 'cs_late', '',
                   '2030-01-01 00:00:00', NULL, NULL, '2030-01-01 00:00:00', '2030-01-01 00:00:00', 1, NULL, NULL);
             INSERT INTO ticket_order_line (order_id, ticket_type_id, quantity, unit_price)
             VALUES (3, 1, 2, 5000);"
        )
        .unprepared()
        .await?;
        let http = laravel::http::client::fake().with(
            "api.stripe.com/*",
            laravel::http::client::sequence()
                .push(laravel::http::client::response().status(500))
                .when_empty(laravel::http::client::response().json(serde_json::json!({"id": "re_1"}))),
        );
        let payload = serde_json::json!({
            "type": "checkout.session.completed",
            "account": "acct_organiser",
            "data": {"object": {
                "id": "cs_late", "mode": "payment", "payment_status": "paid",
                "payment_intent": "pi_late", "customer_details": {"email": "a@b.test"},
            }},
        })
        .to_string();

        app.post("/hooks/stripe/connect")
            .header("host", "jobs.test")
            .header("stripe-signature", stripe_signature(&payload))
            .header("content-type", "application/json")
            .body(payload)
            .await
            .assert_status(200)
            .assert_json_path("outcome", "refunded");
        assert_eq!(rows("SELECT COUNT(*) FROM ticket").await?, 0, "no ticket is issued");
        assert_eq!(
            rows("SELECT COUNT(*) FROM ticket_order WHERE id = 3 AND status = 'expired'").await?,
            1,
            "the order stays given up on"
        );
        assert!(
            http.sent().is_empty(),
            "Stripe is not called inside the webhook's write"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job WHERE kind = 'stripe_refund'").await?,
            1,
            "the refund is a job"
        );

        let now = laravel::now().timestamp();
        assert_eq!(
            jobs::run_due("worker", now).await?,
            0,
            "Stripe's 500 leaves the job to retry"
        );
        let later = now.checked_add(SignedDuration::from_mins(5)).unwrap_or(now);
        assert_eq!(jobs::run_due("worker", later).await?, 1, "the retry goes through");
        let sent = http.sent();
        assert_eq!(sent.len(), 2, "two attempts reached Stripe");
        for request in &sent {
            assert_eq!(request.url(), "https://api.stripe.com/v1/refunds");
            assert_eq!(request.header("stripe-account"), Some("acct_organiser"));
            assert_eq!(request.header("idempotency-key"), Some("jobs.test-refund-pi_late"));
            let body = String::from_utf8_lossy(request.body()).into_owned();
            assert!(body.contains("payment_intent=pi_late"), "{body}");
            assert!(body.contains("refund_application_fee=true"), "{body}");
        }
        Ok(())
    }

    fn cron_app() -> Application {
        jobs_app_with(vec![("SCHEDULER_MODE", "cron".to_owned())])
    }

    /// Django's `SCHEDULER_MODE=cron`: a serving process leaves the sweeps to an external cron,
    /// and each sweep is a console command under Django's name that runs once, says Django's
    /// sentence and exits.
    #[laravel::test(app = cron_app)]
    async fn under_cron_the_sweeps_are_console_commands(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_user(1, "en").await?;
        db::query!(
            "INSERT INTO encounter_invite_mailing (count, creation_time, creator_id)
             VALUES (3, '2000-01-01 00:00:00', 1), (1, '2999-01-01 00:00:00', 1)"
        )
        .insert()
        .await?;
        jobs::schedule_sweeps(at(0)).await?;
        jobs::enqueue(&mail_to("someone@example.com"), at(0)).await?;

        jobs::place_sweeps(at(0)).await?;
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job WHERE dedupe_key LIKE 'sweep:%'").await?,
            0,
            "no serving process runs a sweep"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job").await?,
            1,
            "other work stays queued"
        );

        app.command("purge_encounter_invitees")
            .await
            .assert_successful()
            .assert_output_contains("Purged 1 stale encounter invitee(s).");
        assert_eq!(
            rows("SELECT COUNT(*) FROM encounter_invite_mailing").await?,
            1,
            "the mailing still inside its window stays"
        );
        app.command("purge_encounter_invitees")
            .await
            .assert_successful()
            .assert_output_contains("Purged 0 stale encounter invitee(s).");
        app.command("expire_offers")
            .await
            .assert_successful()
            .assert_output_contains("Processed 0 lapsed offer(s).");
        Ok(())
    }

    fn cron_parley_app() -> Application {
        jobs_app_with(vec![
            ("SCHEDULER_MODE", "cron".to_owned()),
            ("PARLEY_AGENT_HOST", "parley.test".to_owned()),
            ("PARLEY_SIGNING_PRIVATE_KEY", parley_key().replace('\n', "\\n")),
        ])
    }

    /// Django's cron-mode schedulers: an offer's deadline and an announcement's fan-out are
    /// not queued, the sweeps find them; a chat delivery is tried once, and a refusal is
    /// logged and dropped where the queue would retry it.
    #[laravel::test(app = cron_parley_app)]
    async fn under_cron_deadlines_wait_for_their_sweep_and_chat_is_tried_once(
        _app: Application,
    ) -> laravel::Result<()> {
        seed().await?;
        let http = laravel::http::client::fake().with(
            "parley.test/*",
            laravel::http::client::sequence()
                .push(laravel::http::client::response().status(503))
                .when_empty(laravel::http::client::response()),
        );
        db::transaction(async |_| {
            jobs::enqueue_at(&Job::ExpireOffer { participation_id: 8 }, at(30), at(0)).await?;
            jobs::enqueue(&Job::AnnouncementFanout { announcement_id: 7 }, at(0)).await?;
            jobs::enqueue(&mail_to("someone@example.com"), at(0)).await
        })
        .await?;
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job WHERE kind IN ('expire_offer', 'announcement_fanout')").await?,
            0,
            "the sweeps do this work under cron"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job").await?,
            1,
            "a mail is queued as ever"
        );

        let job = Job::ParleyRevocation {
            sphere_id: 7,
            subject: "*".to_owned(),
        };
        db::transaction(async |_| jobs::enqueue(&job, at(0)).await).await?;
        assert_eq!(
            jobs::run_due("worker", at(0)).await?,
            1,
            "the mail goes; the Worker's 503 does not count"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job").await?,
            0,
            "and the delivery is not kept to retry"
        );
        assert_eq!(jobs::run_due("worker", at(60)).await?, 0);
        assert_eq!(http.sent().len(), 1, "one attempt reached the Worker");
        Ok(())
    }

    /// Django's `import_tags`: parents before children, a bad row reported by its line while the
    /// rest imports, and a second run of the same file changing nothing.
    #[laravel::test(app = jobs_app)]
    async fn tags_import_from_a_csv_once(app: Application) -> laravel::Result<()> {
        seed().await?;
        let file = std::env::temp_dir().join(format!("zagrajmy-tags-{}.csv", std::process::id()));
        std::fs::write(
            &file,
            "category,name,slug,parent\nGatunek,Horror kosmiczny,,horror\nGatunek,Horror,,\ngatunek,Sierota,,brak\n",
        )?;
        let command = format!("import_tags {}", file.display());

        let first = app.command(&command).await;
        let second = app.command(&command).await;
        std::fs::remove_file(&file)?;

        first
            .assert_successful()
            .assert_output_contains("Tags: 2 created, 0 skipped, 0 updated, 1 rejected.")
            .assert_error_output_contains("line 4: unknown parent 'brak'");
        second
            .assert_successful()
            .assert_output_contains("Tags: 0 created, 2 skipped, 0 updated, 1 rejected.");
        assert_eq!(
            rows(
                "SELECT COUNT(*) FROM tag t JOIN tag p ON p.id = t.parent_id JOIN tag_category c ON c.id = t.category_id
                  WHERE t.slug = 'horror-kosmiczny' AND p.slug = 'horror' AND c.slug = 'gatunek'"
            )
            .await?,
            1,
            "the child hangs under the parent listed after it"
        );
        app.command("import_tags /nonexistent/tags.csv")
            .await
            .assert_failed()
            .assert_error_output_contains("CommandError: Cannot read /nonexistent/tags.csv: [Errno 2]");
        Ok(())
    }

    /// Django's `monthly_active_recipients`: six full months, each counting an account that
    /// signed in during it once, and their average.
    #[laravel::test(app = jobs_app)]
    async fn monthly_active_recipients_counts_six_full_months(app: Application) -> laravel::Result<()> {
        seed().await?;
        for id in 1..=2 {
            insert_user(id, "en").await?;
        }
        let last_month = Stamp::at(Timestamp::now().checked_sub(SignedDuration::from_hours(40 * 24))?);
        db::query!("UPDATE \"user\" SET last_login = {last_month}")
            .update()
            .await?;

        let output = app.command("monthly_active_recipients").await;

        output.assert_successful().assert_output_contains("average\t");
        let lines: Vec<&str> = output.output().lines().collect();
        assert_eq!(lines.len(), 7, "six months and the average: {lines:?}");
        assert!(
            lines
                .iter()
                .any(|line| line.ends_with("\t2") && !line.starts_with("average")),
            "both sign-ins land in one month: {lines:?}"
        );
        Ok(())
    }

    /// An account Django recorded signing in on the first instant of a month belongs to that
    /// month on either database: Django's SQLite text for a whole second carries no fraction.
    #[laravel::test(app = jobs_app)]
    async fn a_sign_in_on_the_first_instant_of_a_month_counts_in_that_month(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_user(1, "en").await?;
        let today = Timestamp::now()
            .to_zoned_datetime(laravel::time::tz::TimeZone::UTC)
            .date();
        let last_month = today.first_of_month().yesterday()?.first_of_month();
        let sql: &'static str = format!("UPDATE \"user\" SET last_login = '{last_month} 00:00:00' WHERE id = 1").leak();
        db::default_connection()?.query(sql).update().await?;

        let output = app.command("monthly_active_recipients").await;

        output.assert_successful();
        let counts: Vec<&str> = output.output().lines().collect();
        assert_eq!(
            counts.get(4..6),
            Some(
                [
                    format!("{}\t0", last_month.yesterday()?.strftime("%Y-%m")).as_str(),
                    format!("{}\t1", last_month.strftime("%Y-%m")).as_str()
                ]
                .as_slice()
            ),
            "{counts:?}"
        );
        Ok(())
    }
}
