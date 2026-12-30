//! Signups that race for seats. Django proves these laws for its own lock order
//! (`.claude/skills/verify-enrollment-seats`): no session seats more people than its limit, and
//! nobody holds seats in two sessions whose agenda items overlap. Here the requests go to the
//! enroll page's one-click footer at the same time.
//!
//! On SQLite the write lock lets one seat decision run at a time. With `TEST_POSTGRES_URL` set
//! (`postgres://user:password@host/database`) the same tests run on Postgres, each in a schema of
//! its own built from `tests/fixtures/schema.pg.sql`, where only row locks keep the laws.

#[cfg(test)]
mod support;

#[cfg(test)]
#[path = "support/session.rs"]
mod session;

#[cfg(test)]
mod seats {
    use laravel::db;
    use laravel::testing::TestResponse;
    use laravel::testing::prelude::*;

    use crate::session::{PASSWORD, session_data};

    const SECRET: &str = "seats-test-secret";
    const HOST: &str = "seats.test";
    /// People who race; each signs in with a session of their own. Six, as the last-seat race
    /// joins six requests.
    const RACERS: i64 = 6;

    fn seats_app() -> Application {
        let database = crate::support::database("seats", "&journal_mode=wal");
        let app = app::configure()
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs([
                ("APP_URL", format!("http://{HOST}")),
                ("DB_CONNECTION", database.connection),
                ("DATABASE_URL", database.url),
                ("MAIL_FILE_DIR", database.mail_dir),
                ("DJANGO_SECRET_KEY", SECRET.to_owned()),
                ("INERTIA_SSR", "false".to_owned()),
                ("LOG_LEVEL", "error".to_owned()),
            ])
            .create();
        crate::support::remember(app)
    }

    async fn build_schema() -> laravel::Result<()> {
        crate::support::build_schema().await?;
        let connection = db::default_connection()?;
        if connection.driver() == db::Driver::Postgres {
            // NOTE: a seat's write waits before it lands, so every racer reads the seats while
            // the first holder's write is still open: only a lock decides who gets in then.
            connection
                .query(
                    "CREATE FUNCTION slow_seat() RETURNS trigger LANGUAGE plpgsql AS
                       $$ BEGIN PERFORM pg_sleep(0.3); RETURN NEW; END $$;
                     CREATE TRIGGER slow_seat BEFORE INSERT ON session_participant
                       FOR EACH ROW EXECUTE FUNCTION slow_seat();",
                )
                .unprepared()
                .await?;
        }
        Ok(())
    }

    fn session_key(user_id: i64) -> String {
        format!("racer-{user_id}-session-key")
    }

    /// A sphere with one event whose enrollment is open, and the people who race.
    async fn seed() -> laravel::Result<()> {
        build_schema().await?;
        db::query!(
            "INSERT INTO django_site (id, name, domain) VALUES (1, 'Seats', 'seats.test');
             INSERT INTO sphere (id, name, site_id, allow_facilitator_session_edit, logo, logo_original_name,
                   encounters_policy, event_cover_buttons_at_bottom, visibility, parley_enabled,
                   parley_events_enabled, parley_organizers_enabled, require_session_space)
             VALUES (1, 'Seats', 1, FALSE, '', '', 'disabled', FALSE, 'public', FALSE, FALSE, FALSE, FALSE);
             INSERT INTO event (id, name, slug, description, start_time, end_time, sphere_id, cover_image, logo,
                   auto_confirm_sessions, use_session_cover_placeholders, use_participants_label,
                   cover_image_original_name, logo_original_name, address, visibility)
             VALUES (1, 'Con', 'con', '', '2998-05-01 08:00:00', '2998-05-03 20:00:00', 1, '', '',
                   FALSE, FALSE, FALSE, '', '', '', 'public');
             INSERT INTO enrollment_config (id, start_time, end_time, percentage_slots, event_id, limit_to_end_time,
                   banner_text, max_waitlist_sessions, restrict_to_configured_users, allow_anonymous_enrollment)
             VALUES (1, '2000-01-01 00:00:00', '2998-04-30 00:00:00', 100, 1, FALSE, '', 0, FALSE, FALSE);"
        )
        .unprepared()
        .await?;
        for id in 1..=RACERS {
            let (email, username, key, data) = (
                format!("racer{id}@seats.test"),
                format!("racer{id}"),
                session_key(id),
                session_data(SECRET, id),
            );
            db::query!(
                "INSERT INTO \"user\" (id, password, is_superuser, date_joined, email, is_active, is_staff, name, slug,
                       user_type, username, discord_username, avatar_url, claim_token, email_verified,
                       pending_email, age_band, privacy_revision, language, avatar_source, uploaded_avatar)
                 VALUES ({id}, {PASSWORD}, FALSE, '2000-01-01 00:00:00', {email}, TRUE, FALSE, {username},
                       {username}, 'active', {username}, '', '', '', TRUE, '', '',
                       '00000000-0000-0000-0000-000000000000', 'en', 'gravatar', '')"
            )
            .insert()
            .await?;
            db::query!(
                "INSERT INTO django_session (session_key, session_data, expire_date)
                 VALUES ({key}, {data}, '2999-01-01 00:00:00')"
            )
            .insert()
            .await?;
        }
        Ok(())
    }

    /// An accepted session of the event with `limit` seats, on the agenda from `start` to `end`.
    async fn insert_session(id: i64, limit: i64, start: &str, end: &str) -> laravel::Result<()> {
        let slug = format!("session-{id}");
        db::query!(
            "INSERT INTO session (id, title, slug, description, creation_time, modification_time, participants_limit,
                 min_age, status, contact_email, duration, cover_image, event_id, ident, cover_image_original_name,
                 facilitator_name, schedule_confirmed, contact_language)
             VALUES ({id}, {slug}, {slug}, '', '2000-01-01 00:00:00', '2000-01-01 00:00:00', {limit}, 0,
                 'accepted', '', '', '', 1, {slug}, '', '', TRUE, 'en')"
        )
        .insert()
        .await?;
        // NOTE: literals, which either database reads as a time; a text parameter is no time to Postgres.
        let sql = format!(
            "INSERT INTO agenda_item (id, session_id, start_time, end_time) VALUES ({id}, {id}, '{start}', '{end}')"
        );
        db::default_connection()?
            .query(db::sqlx::AssertSqlSafe(sql))
            .insert()
            .await?;
        Ok(())
    }

    /// The enroll page's one-click footer: `user_id` asks for a seat in `session_id`.
    async fn enroll(app: &Application, session_id: i64, user_id: i64) -> TestResponse {
        app.post(format!("/event/con/session/{session_id}/enrollment/"))
            .cookie("sessionid", session_key(user_id))
            .header("x-enroll-footer", "1")
            .form([(format!("user_{user_id}"), "enroll")])
            .await
    }

    async fn confirmed(sql: &'static str, id: i64) -> laravel::Result<i64> {
        let found = db::default_connection()?.query(sql).bind(id).scalar::<i64>().await?;
        Ok(found.unwrap_or_default())
    }

    #[laravel::test(app = seats_app)]
    async fn the_last_seat_goes_to_one_of_many_at_once(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_session(1, 1, "2998-05-01 10:00:00", "2998-05-01 11:00:00").await?;

        let responses = tokio::join!(
            enroll(&app, 1, 1),
            enroll(&app, 1, 2),
            enroll(&app, 1, 3),
            enroll(&app, 1, 4),
            enroll(&app, 1, 5),
            enroll(&app, 1, 6),
        );
        for response in [
            responses.0,
            responses.1,
            responses.2,
            responses.3,
            responses.4,
            responses.5,
        ] {
            response.assert_status(200);
        }

        let seated = confirmed(
            "SELECT COUNT(*) FROM session_participant WHERE session_id = $1 AND status = 'confirmed'",
            1,
        )
        .await?;
        assert_eq!(seated, 1, "one seat, one person in it");
        Ok(())
    }

    #[laravel::test(app = seats_app)]
    async fn one_person_racing_into_two_overlapping_sessions_gets_one_seat(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_session(1, 5, "2998-05-01 10:00:00", "2998-05-01 12:00:00").await?;
        insert_session(2, 5, "2998-05-01 11:00:00", "2998-05-01 13:00:00").await?;

        for user_id in 1..=RACERS {
            let (first, second) = tokio::join!(enroll(&app, 1, user_id), enroll(&app, 2, user_id));
            first.assert_status(200);
            second.assert_status(200);
        }

        for user_id in 1..=RACERS {
            let seats = confirmed(
                "SELECT COUNT(*) FROM session_participant WHERE user_id = $1 AND status = 'confirmed'",
                user_id,
            )
            .await?;
            assert_eq!(seats, 1, "racer {user_id} holds one of the two overlapping seats");
        }
        Ok(())
    }

    /// The same race for an anonymous code: each submit locks the person before it reads their
    /// other seats, so two overlapping sessions cannot both find them free.
    #[laravel::test(app = seats_app)]
    async fn one_code_racing_into_two_overlapping_sessions_gets_one_seat(app: Application) -> laravel::Result<()> {
        seed().await?;
        db::query!("UPDATE enrollment_config SET allow_anonymous_enrollment = TRUE")
            .update()
            .await?;
        insert_session(1, 50, "2998-05-01 10:00:00", "2998-05-01 12:00:00").await?;
        insert_session(2, 50, "2998-05-01 11:00:00", "2998-05-01 13:00:00").await?;
        let codes = 100..100 + RACERS;
        for id in codes.clone() {
            let slug = format!("code_race{id}");
            db::query!(
                "INSERT INTO \"user\" (id, password, is_superuser, date_joined, email, is_active, is_staff, name, slug,
                       user_type, username, discord_username, avatar_url, claim_token, email_verified,
                       pending_email, age_band, privacy_revision, language, avatar_source, uploaded_avatar)
                 VALUES ({id}, '', FALSE, '2000-01-01 00:00:00', '', TRUE, FALSE, '', {slug}, 'anonymous',
                       {slug}, '', '', '', FALSE, '', '', '00000000-0000-0000-0000-000000000000', 'en',
                       'gravatar', '')"
            )
            .insert()
            .await?;
        }

        for id in codes.clone() {
            let state = serde_json::json!({
                "anonymous_enrollment_active": true,
                "anonymous_site_id": 1,
                "anonymous_event_id": 1,
                "anonymous_user_code": format!("race{id}"),
            });
            let submit = |session_id: i64| {
                app.post(format!("/event/con/session/{session_id}/enrollment/anonymous"))
                    .with_session(state.clone())
                    .form(serde_json::json!({ "action": "enroll", "name": "Wren" }))
            };
            let (first, second) = tokio::join!(submit(1), submit(2));
            first.assert_redirect();
            second.assert_redirect();
        }

        for id in codes {
            let seats = confirmed(
                "SELECT COUNT(*) FROM session_participant WHERE user_id = $1 AND status = 'confirmed'",
                id,
            )
            .await?;
            assert_eq!(seats, 1, "code {id} holds one of the two overlapping seats");
        }
        Ok(())
    }

    async fn shadowban(owner: i64, target: i64) -> laravel::Result<()> {
        db::query!(
            "INSERT INTO shadowban (created_at, owner_id, target_id) VALUES ('2000-01-01 00:00:00', {owner}, {target})"
        )
        .insert()
        .await?;
        Ok(())
    }

    #[laravel::test(app = seats_app)]
    async fn the_roster_footer_uses_the_viewers_own_seat_and_discord_handle(app: Application) -> laravel::Result<()> {
        seed().await?;
        db::query!(
            "UPDATE event SET publication_time = '2000-01-01 00:00:00' WHERE id = 1;
             UPDATE \"user\" SET discord_username = 'host-handle' WHERE id = 1;"
        )
        .unprepared()
        .await?;
        for (id, status, hosting) in [
            (1, None, true),
            (2, Some("confirmed"), false),
            (3, Some("waiting"), false),
            (4, Some("offered"), true),
        ] {
            insert_session(id, 5, "2998-05-01 10:00:00", "2998-05-01 11:00:00").await?;
            db::query!("UPDATE session SET presenter_id = 1 WHERE id = {id}")
                .update()
                .await?;
            insert_participant(id, 2, "confirmed").await?;
            if let Some(status) = status {
                insert_participant(id, 1, status).await?;
            }
            let response = app
                .get(format!("/event/con/?session={id}"))
                .cookie("sessionid", session_key(1))
                .await;
            let page = response.assert_inertia();
            assert_eq!(
                page.prop("roster.footer.viewer.discord"),
                Some(&serde_json::json!("host-handle"))
            );
            assert_eq!(page.prop("roster.footer.status"), Some(&serde_json::json!(status)));
            assert_eq!(
                page.prop("roster.footer.hosting")
                    .is_some_and(serde_json::Value::is_object),
                hosting
            );
        }
        Ok(())
    }

    /// What the event page with session 1's dialog open tells `viewer`: the card's seats taken
    /// and its limit, the names in the dialog's seats, and what its footer offers (`None` when
    /// the dialog has no footer).
    async fn seen_by(app: &Application, viewer: i64) -> (Option<i64>, Option<i64>, Vec<String>, Option<String>) {
        let response = app
            .get("/event/con/?session=1")
            .cookie("sessionid", session_key(viewer))
            .await;
        let page = response.assert_inertia();
        let names = page
            .prop("roster.confirmed")
            .and_then(serde_json::Value::as_array)
            .map_or_default(|faces| {
                faces
                    .iter()
                    .filter_map(|face| face["name"].as_str().map(str::to_owned))
                    .collect()
            });
        (
            page.prop("sessions.0.enrolled").and_then(serde_json::Value::as_i64),
            page.prop("sessions.0.limit").and_then(serde_json::Value::as_i64),
            names,
            page.prop("roster.footer.action")
                .and_then(serde_json::Value::as_str)
                .map(str::to_owned),
        )
    }

    #[laravel::test(app = seats_app)]
    async fn an_empty_programme_still_shows_the_enrollment_notice(app: Application) -> laravel::Result<()> {
        seed().await?;
        db::query!(
            "UPDATE event SET publication_time = '2000-01-01 00:00:00' WHERE id = 1;
             UPDATE enrollment_config SET banner_text = 'Registration open' WHERE id = 1;"
        )
        .unprepared()
        .await?;

        for response in [
            app.get("/event/con/").await,
            app.get("/event/con/").cookie("sessionid", session_key(1)).await,
        ] {
            let page = response.assert_inertia();
            for prop in ["sessions", "days", "tagFields"] {
                assert_eq!(page.prop(prop), Some(&serde_json::json!([])), "{prop}");
            }
            assert_eq!(page.prop("notices"), Some(&serde_json::json!(["Registration open"])));
        }
        Ok(())
    }

    /// Django's `mask_session_card`: someone the presenter shadowbanned, and someone banned
    /// from the event, see the session full of made-up people, so the page does not tell them;
    /// the first gets a shut "Session full", the second no action. Anyone else sees the truth.
    #[laravel::test(app = seats_app)]
    async fn a_banned_viewer_sees_a_full_session_of_made_up_people(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_session(1, 5, "2998-05-01 10:00:00", "2998-05-01 11:00:00").await?;
        db::query!(
            "UPDATE session SET presenter_id = 2 WHERE id = 1;
             UPDATE event SET publication_time = '2000-01-01 00:00:00' WHERE id = 1;"
        )
        .unprepared()
        .await?;
        insert_participant(1, 5, "confirmed").await?;
        shadowban(2, 1).await?;
        db::query!(
            "INSERT INTO event_ban (reason, created_at, event_id, user_id) VALUES ('', '2000-01-01 00:00:00', 1, 3)"
        )
        .insert()
        .await?;
        let made_up = ["Aleksandra Nowak", "Piotr Kowalski", "Maria Wiśniewska"].map(str::to_owned);

        assert_eq!(
            seen_by(&app, 4).await,
            (Some(1), Some(5), vec!["racer5".to_owned()], Some("enroll".to_owned())),
            "someone nobody banned sees the one real seat"
        );
        assert_eq!(
            seen_by(&app, 1).await,
            (Some(5), Some(5), made_up.to_vec(), Some("session-full".to_owned())),
            "the shadowbanned viewer sees it full and shut"
        );
        assert_eq!(
            seen_by(&app, 3).await,
            (Some(5), Some(5), made_up.to_vec(), None),
            "the banned viewer sees it full, with no action"
        );
        Ok(())
    }

    /// `owner`'s two login-less companions, 11 and 12, and one pass for the whole household.
    async fn insert_companions_with_one_pass(owner: i64) -> laravel::Result<()> {
        for id in [11, 12] {
            let username = format!("companion{id}");
            db::query!(
                "INSERT INTO \"user\" (id, password, is_superuser, date_joined, email, is_active, is_staff, name, slug,
                       user_type, username, discord_username, avatar_url, claim_token, email_verified,
                       pending_email, age_band, privacy_revision, language, avatar_source, uploaded_avatar, manager_id)
                 VALUES ({id}, {PASSWORD}, FALSE, '2000-01-01 00:00:00', '', TRUE, FALSE, {username},
                       {username}, 'connected', {username}, '', '', '', FALSE, '', '',
                       '00000000-0000-0000-0000-000000000000', 'en', 'gravatar', '', {owner})"
            )
            .insert()
            .await?;
        }
        let email = format!("racer{owner}@seats.test");
        db::query!(
            "INSERT INTO user_enrollment_config (id, user_email, allowed_slots, fetched_from_api, enrollment_config_id)
             VALUES (1, {email}, 1, FALSE, 1)"
        )
        .insert()
        .await?;
        Ok(())
    }

    async fn told(recipient: i64) -> laravel::Result<Vec<String>> {
        let rows: Vec<(String,)> = db::default_connection()?
            .query(
                "SELECT title FROM notification WHERE kind = 'shadowbanned_signup' AND recipient_id = $1 ORDER BY id",
            )
            .bind(recipient)
            .select_as()
            .await?;
        Ok(rows.into_iter().map(|(title,)| title).collect())
    }

    /// Django's `notify_signups`: a fresh signup warns whoever shadowbanned the person and presents
    /// a scheduled session in the event or plays in the session; nobody else, and not again on a
    /// second submit. (A ban by the session's own host refuses the signup instead.)
    #[laravel::test(app = seats_app)]
    async fn a_signup_warns_who_shadowbanned_them_once(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_session(1, 5, "2998-05-01 10:00:00", "2998-05-01 11:00:00").await?;
        insert_session(2, 5, "2998-05-02 10:00:00", "2998-05-02 11:00:00").await?;
        db::query!("UPDATE session SET presenter_id = 1 WHERE id = 2")
            .update()
            .await?;
        for owner in [1, 3, 4] {
            shadowban(owner, 2).await?;
        }
        enroll(&app, 1, 3).await.assert_status(200);

        enroll(&app, 1, 2).await.assert_status(200);
        enroll(&app, 1, 2).await.assert_status(200);

        assert_eq!(told(1).await?, ["A shadowbanned player joined Con"], "the presenter");
        assert_eq!(
            told(3).await?,
            ["A shadowbanned player joined session-1 with you"],
            "a player in the session"
        );
        assert!(told(4).await?.is_empty(), "nobody outside the event");
        assert!(told(2).await?.is_empty(), "nor the player who signed up");
        let mails = confirmed("SELECT COUNT(*) FROM rust_job WHERE kind = 'mail' AND $1 = 1", 1).await?;
        assert_eq!(mails, 2, "a mail each to a proven address");
        Ok(())
    }

    #[laravel::test(app = seats_app)]
    async fn enrollment_counts_offers_as_taken_and_waiters_separately_for_each_session(
        app: Application,
    ) -> laravel::Result<()> {
        seed().await?;
        insert_session(1, 2, "2998-05-01 10:00:00", "2998-05-01 11:00:00").await?;
        insert_session(2, 2, "2998-05-02 10:00:00", "2998-05-02 11:00:00").await?;
        insert_participant(1, 2, "confirmed").await?;
        insert_participant(1, 3, "offered").await?;
        insert_participant(1, 4, "waiting").await?;

        for (session, enrolled, waiting) in [(1, 2, 1), (2, 0, 0)] {
            let response = app
                .get(format!("/event/con/session/{session}/enrollment/"))
                .cookie("sessionid", session_key(1))
                .await;
            let page = response.assert_inertia();
            assert_eq!(page.prop("seats.enrolled"), Some(&serde_json::json!(enrolled)));
            assert_eq!(page.prop("seats.waiting"), Some(&serde_json::json!(waiting)));
        }
        Ok(())
    }

    /// A `status` row for `user_id` in `session_id`.
    async fn insert_participant(session_id: i64, user_id: i64, status: &str) -> laravel::Result<()> {
        db::query!(
            "INSERT INTO session_participant (creation_time, modification_time, status, session_id, user_id, claim_token)
             VALUES ('2000-01-01 00:00:00', '2000-01-01 00:00:00', {status}, {session_id}, {user_id}, '')"
        )
        .insert()
        .await?;
        Ok(())
    }

    #[laravel::test(app = seats_app)]
    async fn programme_marks_companion_seats_but_only_the_viewers_bookmarks(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_companions_with_one_pass(1).await?;
        insert_session(1, 5, "2998-05-01 10:00:00", "2998-05-01 11:00:00").await?;
        insert_session(2, 5, "2998-05-01 11:00:00", "2998-05-01 12:00:00").await?;
        insert_participant(1, 11, "confirmed").await?;
        insert_participant(1, 1, "waiting").await?;
        insert_participant(2, 2, "confirmed").await?;
        db::query!(
            "UPDATE event SET publication_time = '2000-01-01 00:00:00' WHERE id = 1;
             INSERT INTO session_bookmark (creation_time, user_id, session_id)
             VALUES ('2000-01-01 00:00:00', 1, 1), ('2000-01-01 00:00:00', 11, 2);"
        )
        .unprepared()
        .await?;

        let response = app.get("/event/con/").cookie("sessionid", session_key(1)).await;
        let page = response.assert_inertia();
        for mark in ["data-user-enrolled", "data-user-waiting", "data-bookmarked"] {
            assert_eq!(
                page.prop(&format!("sessions.0.data.{mark}")),
                Some(&serde_json::json!("true"))
            );
            assert_eq!(
                page.prop(&format!("sessions.1.data.{mark}")),
                Some(&serde_json::json!("false"))
            );
        }
        Ok(())
    }

    /// On Postgres a promotion waits before it lands, so the other refill reads the household's
    /// seats while this one's write is still open: only a lock on the pass owner orders them.
    async fn slow_promotions() -> laravel::Result<()> {
        let connection = db::default_connection()?;
        if connection.driver() == db::Driver::Postgres {
            connection
                .query(
                    "CREATE FUNCTION slow_promotion() RETURNS trigger LANGUAGE plpgsql AS
                       $$ BEGIN PERFORM pg_sleep(0.3); RETURN NEW; END $$;
                     CREATE TRIGGER slow_promotion BEFORE UPDATE ON session_participant
                       FOR EACH ROW WHEN (OLD.status = 'waiting' AND NEW.status = 'confirmed')
                       EXECUTE FUNCTION slow_promotion();",
                )
                .unprepared()
                .await?;
        }
        Ok(())
    }

    /// The one-click footer: `user_id` gives up their seat in `session_id`.
    async fn cancel(app: &Application, session_id: i64, user_id: i64) -> TestResponse {
        app.post(format!("/event/con/session/{session_id}/enrollment/"))
            .cookie("sessionid", session_key(user_id))
            .header("x-enroll-footer", "1")
            .form([(format!("user_{user_id}"), "cancel")])
            .await
    }

    /// Two seats freed at once in two sessions each go to a waiting companion of one owner who
    /// holds one pass: the refills spend that pass once, since each locks the pass owner as well
    /// as the waiter.
    #[laravel::test(app = seats_app)]
    async fn two_freed_seats_do_not_spend_one_pass_twice(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_companions_with_one_pass(1).await?;
        insert_session(1, 1, "2998-05-01 10:00:00", "2998-05-01 11:00:00").await?;
        insert_session(2, 1, "2998-05-02 10:00:00", "2998-05-02 11:00:00").await?;
        insert_participant(1, 2, "confirmed").await?;
        insert_participant(2, 3, "confirmed").await?;
        insert_participant(1, 11, "waiting").await?;
        insert_participant(2, 12, "waiting").await?;
        slow_promotions().await?;

        let (first, second) = tokio::join!(cancel(&app, 1, 2), cancel(&app, 2, 3));

        first.assert_status(200);
        second.assert_status(200);
        let promoted = confirmed(
            "SELECT COUNT(*) FROM session_participant WHERE user_id IN (11, 12) AND status = 'confirmed' AND $1 = 1",
            1,
        )
        .await?;
        assert_eq!(promoted, 1, "the owner's one pass seats one companion");
        Ok(())
    }

    /// Racer 1's two companions (no passes stored yet): 11 holds a seat in session 2 and 12
    /// waits in session 1, whose one seat racer 2 holds.
    async fn one_companion_seated_and_one_waiting() -> laravel::Result<()> {
        insert_companions_with_one_pass(1).await?;
        db::query!("DELETE FROM user_enrollment_config").update().await?;
        insert_session(1, 1, "2998-05-01 10:00:00", "2998-05-01 11:00:00").await?;
        insert_session(2, 1, "2998-05-02 10:00:00", "2998-05-02 11:00:00").await?;
        insert_participant(1, 2, "confirmed").await?;
        insert_participant(2, 11, "confirmed").await?;
        insert_participant(1, 12, "waiting").await
    }

    async fn status_of_the_waiter() -> laravel::Result<i64> {
        confirmed(
            "SELECT COUNT(*) FROM session_participant WHERE user_id = 12 AND status = 'confirmed' AND $1 = 1",
            1,
        )
        .await
    }

    /// Django's `_allowance`: the leader's passes cover the leader and their companions. A real
    /// member's seat does not spend them, so a leader whose one pass is in use still seats a member.
    #[laravel::test(app = seats_app)]
    async fn a_leader_out_of_passes_still_seats_a_real_member(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_session(1, 5, "2998-05-01 10:00:00", "2998-05-01 11:00:00").await?;
        insert_session(2, 5, "2998-05-02 10:00:00", "2998-05-02 11:00:00").await?;
        db::query!(
            "INSERT INTO user_enrollment_config (id, user_email, allowed_slots, fetched_from_api, enrollment_config_id)
             VALUES (1, 'racer1@seats.test', 1, FALSE, 1), (2, 'racer2@seats.test', 1, FALSE, 1);
             UPDATE enrollment_config SET restrict_to_configured_users = TRUE WHERE id = 1;"
        )
        .unprepared()
        .await?;
        insert_participant(2, 1, "confirmed").await?;
        insert_party(1, &[(2, "accept_by_default")]).await?;

        enroll_members(&app, 1, 1, &[2]).await.assert_redirect_to("/event/con/");

        let rows = statuses_of(1).await?;
        assert_eq!(rows.len(), 1, "{rows:?}");
        assert_eq!((rows[0].0, rows[0].1.as_str()), (2, "confirmed"));
        Ok(())
    }

    /// Django's `_allowed_slots`: passes granted to an email domain count as the owner's, so a
    /// freed seat does not go to a companion of an owner whose one pass is in use.
    #[laravel::test(app = seats_app)]
    async fn a_freed_seat_respects_passes_granted_to_a_domain(app: Application) -> laravel::Result<()> {
        seed().await?;
        one_companion_seated_and_one_waiting().await?;
        db::query!(
            "INSERT INTO domain_enrollment_config (id, domain, allowed_slots_per_user, enrollment_config_id)
             VALUES (1, 'seats.test', 1, 1)"
        )
        .insert()
        .await?;

        cancel(&app, 1, 2).await.assert_status(200);

        assert_eq!(status_of_the_waiter().await?, 0, "the owner's one pass is in use");
        Ok(())
    }

    /// Django's `allowance_windows`: once every window has closed, the last to end still sets
    /// the passes a promotion spends.
    #[laravel::test(app = seats_app)]
    async fn a_freed_seat_respects_the_last_window_after_it_closed(app: Application) -> laravel::Result<()> {
        seed().await?;
        one_companion_seated_and_one_waiting().await?;
        db::query!(
            "INSERT INTO user_enrollment_config (id, user_email, allowed_slots, fetched_from_api, enrollment_config_id)
             VALUES (1, 'racer1@seats.test', 1, FALSE, 1);
             UPDATE enrollment_config SET end_time = '2001-01-01 00:00:00' WHERE id = 1;"
        )
        .unprepared()
        .await?;

        cancel(&app, 1, 2).await.assert_status(200);

        assert_eq!(status_of_the_waiter().await?, 0, "the owner's one pass is in use");
        Ok(())
    }

    /// Racer `leader`'s party 1, with `members` joined as `(user id, consent mode)`.
    async fn insert_party(leader: i64, members: &[(i64, &str)]) -> laravel::Result<()> {
        db::query!(
            "INSERT INTO party (id, name, created_at, leader_id, invite_token)
             VALUES (1, 'Crew', '2000-01-01 00:00:00', {leader}, 'crew-token')"
        )
        .insert()
        .await?;
        for &(member, consent) in members {
            db::query!(
                "INSERT INTO party_membership (consent_mode, status, member_id, party_id)
                 VALUES ({consent}, 'active', {member}, 1)"
            )
            .insert()
            .await?;
        }
        Ok(())
    }

    /// The enroll page's desired-state form, as `leader` sends it with only `members` ticked.
    async fn enroll_members(app: &Application, session_id: i64, leader: i64, members: &[i64]) -> TestResponse {
        let mut form = vec![("enroll_mode".to_owned(), "desired".to_owned())];
        form.extend(
            members
                .iter()
                .map(|member| (format!("user_{member}"), "include".to_owned())),
        );
        app.post(format!("/event/con/session/{session_id}/enrollment/"))
            .cookie("sessionid", session_key(leader))
            .form(form)
            .await
    }

    async fn statuses_of(session_id: i64) -> laravel::Result<Vec<(i64, String, Option<i64>, String)>> {
        db::default_connection()?
            .query(
                "SELECT user_id, status, party_id, claim_token FROM session_participant
                  WHERE session_id = $1 ORDER BY user_id",
            )
            .bind(session_id)
            .select_as()
            .await
    }

    async fn bells(recipient: i64) -> laravel::Result<Vec<(String, String, String)>> {
        db::default_connection()?
            .query("SELECT kind, title, url FROM notification WHERE recipient_id = $1 ORDER BY id")
            .bind(recipient)
            .select_as()
            .await
    }

    /// The held seat's claim window in whole minutes, from its offer to its deadline.
    async fn held_minutes(session_id: i64, user_id: i64) -> laravel::Result<i64> {
        let row: Option<(app::stamp::Stamp, app::stamp::Stamp)> = db::default_connection()?
            .query(
                "SELECT offered_at, offer_expires_at FROM session_participant
                  WHERE session_id = $1 AND user_id = $2 AND status = 'offered'",
            )
            .bind(session_id)
            .bind(user_id)
            .select_one_as()
            .await?;
        let (offered, expires) = row.ok_or_else(|| laravel::Error::msg("no held seat"))?;
        let instant = |stamp: &app::stamp::Stamp| format!("{stamp}Z").parse::<laravel::time::Timestamp>();
        let (from, to) = (instant(&offered), instant(&expires));
        let span = from.and_then(|from| to.map(|to| to.duration_since(from).as_secs() / 60));
        span.map_err(|error| laravel::Error::msg(error.to_string()))
    }

    /// Django's `read_offer_claim_window`: a held seat lasts its category's
    /// `offer_claim_window`, and a session without a category the 24 hours default.
    #[laravel::test(app = seats_app)]
    async fn a_held_seat_lasts_its_categorys_claim_window(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_session(1, 5, "2998-05-01 10:00:00", "2998-05-01 11:00:00").await?;
        insert_session(2, 5, "2998-05-02 10:00:00", "2998-05-02 11:00:00").await?;
        db::query!(
            "INSERT INTO proposal_category (id, name, slug, max_participants_limit, min_participants_limit, event_id,
                   durations, description, offer_claim_window, promotion_mode, asks_availability)
             VALUES (1, 'RPG', 'rpg', 6, 1, 1, '[]', '', CAST('7200000000 microseconds' AS INTERVAL), 'auto', FALSE);
             UPDATE session SET category_id = 1 WHERE id = 2;"
        )
        .unprepared()
        .await?;
        insert_party(1, &[(3, "accept_invites")]).await?;

        for session_id in [1, 2] {
            enroll_members(&app, session_id, 1, &[3])
                .await
                .assert_redirect_to("/event/con/");
        }

        assert_eq!(held_minutes(1, 3).await?, 24 * 60, "no category: Django's default day");
        assert_eq!(held_minutes(2, 3).await?, 120, "the category's two hours");
        Ok(())
    }

    /// Django's fixed `notify_party_enrolled`: a member the leader puts on the waiting list is
    /// told so, in their own language, and never that they have a confirmed spot.
    #[laravel::test(app = seats_app)]
    async fn a_waitlisted_member_is_told_they_wait(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_session(1, 5, "2998-05-01 10:00:00", "2998-05-01 11:00:00").await?;
        insert_party(1, &[(2, "accept_by_default"), (3, "accept_by_default")]).await?;
        db::query!("UPDATE \"user\" SET language = 'pl' WHERE id = 3")
            .update()
            .await?;
        // Django offers the waiting list only under the window's cap, and the seed's cap is none.
        db::query!("UPDATE enrollment_config SET max_waitlist_sessions = 5")
            .update()
            .await?;

        app.post("/event/con/session/1/enrollment/")
            .cookie("sessionid", session_key(1))
            .form([("user_2", "enroll"), ("user_3", "waitlist")])
            .await
            .assert_redirect_to("/event/con/");

        let rows = statuses_of(1).await?;
        assert_eq!((rows[1].0, rows[1].1.as_str()), (3, "waiting"), "{rows:?}");
        assert_eq!(
            bells(2).await?.first().map(|bell| bell.1.clone()),
            Some("racer1 enrolled you in session-1".to_owned()),
            "the seated member hears of their seat"
        );
        assert_eq!(
            bells(3).await?.first().map(|bell| bell.1.clone()),
            Some("racer1 zapisuje Cię na listę oczekujących na session-1".to_owned()),
            "the waiting member hears they wait"
        );
        let body = db::default_connection()?
            .query("SELECT body FROM notification WHERE recipient_id = $1")
            .bind(3)
            .scalar::<String>()
            .await?
            .unwrap_or_default();
        assert!(body.starts_with("Damy Ci znać"), "{body}");
        Ok(())
    }

    /// Django's `MemberEnrollmentService` for a led party: a member who lets the leader sign
    /// them up is seated and told; one who asks first gets a seat held under a claim token, is
    /// told how to claim it, and the claim seats them.
    #[laravel::test(app = seats_app)]
    async fn a_leader_seats_one_member_and_holds_a_seat_for_the_other(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_session(1, 5, "2998-05-01 10:00:00", "2998-05-01 11:00:00").await?;
        insert_party(1, &[(2, "accept_by_default"), (3, "accept_invites")]).await?;

        enroll_members(&app, 1, 1, &[2, 3])
            .await
            .assert_redirect_to("/event/con/");

        let rows = statuses_of(1).await?;
        assert_eq!(rows.len(), 2, "the two members, not the leader: {rows:?}");
        assert_eq!((rows[0].0, rows[0].1.as_str(), rows[0].2), (2, "confirmed", Some(1)));
        assert_eq!((rows[1].0, rows[1].1.as_str(), rows[1].2), (3, "offered", Some(1)));
        let token = rows[1].3.clone();
        assert_eq!(token.len(), 64, "a claim token of Django's length");
        assert_eq!(
            bells(2).await?,
            [(
                "party_enrolled".to_owned(),
                "racer1 enrolled you in session-1".to_owned(),
                "http://seats.test/event/con/?session=1".to_owned()
            )]
        );
        assert_eq!(
            bells(3).await?,
            [(
                "party_seat_held".to_owned(),
                "racer1 saved you a seat in session-1".to_owned(),
                format!("http://seats.test/offer/{token}/claim/")
            )]
        );
        let deadline = confirmed(
            "SELECT COUNT(*) FROM rust_job WHERE kind = 'expire_offer' AND $1 = 1",
            1,
        )
        .await?;
        assert_eq!(deadline, 1, "the hold's deadline is queued");

        app.post(format!("/offer/{token}/claim/"))
            .cookie("sessionid", session_key(3))
            .await
            .assert_redirect();
        assert_eq!(statuses_of(1).await?[1].1, "confirmed", "the claim seats the member");
        Ok(())
    }

    /// Django's `PersonChoiceField`: a posted move the person's row does not offer is refused
    /// whole. A member who asks first is offered a held seat only while one is free, so a
    /// leader posting `waitlist` for them into a full session holds nothing.
    #[laravel::test(app = seats_app)]
    async fn a_move_the_row_does_not_offer_is_refused(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_session(1, 1, "2998-05-01 10:00:00", "2998-05-01 11:00:00").await?;
        insert_party(1, &[(3, "accept_invites")]).await?;
        insert_participant(1, 5, "confirmed").await?;

        app.post("/event/con/session/1/enrollment/")
            .cookie("sessionid", session_key(1))
            .form([("user_3", "waitlist")])
            .await
            .assert_redirect_to("/event/con/session/1/enrollment/");

        let rows = statuses_of(1).await?;
        assert_eq!(rows.len(), 1, "the full session stays at its one seat: {rows:?}");
        assert_eq!(rows[0].0, 5);
        Ok(())
    }

    /// A confirmed seat is kept or cancelled. A `waitlist` posted from a page that is out of date
    /// must not cost the person their seat.
    #[laravel::test(app = seats_app)]
    async fn a_confirmed_seat_cannot_move_to_the_waiting_list(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_session(1, 1, "2998-05-01 10:00:00", "2998-05-01 11:00:00").await?;
        insert_participant(1, 1, "confirmed").await?;
        // The seed's window has no waiting list, so without this no row would offer the move.
        db::query!("UPDATE enrollment_config SET max_waitlist_sessions = 5")
            .update()
            .await?;

        app.post("/event/con/session/1/enrollment/")
            .cookie("sessionid", session_key(1))
            .form([("user_1", "waitlist")])
            .await
            .assert_redirect_to("/event/con/session/1/enrollment/");

        let rows = statuses_of(1).await?;
        assert_eq!(rows.len(), 1, "one row stays: {rows:?}");
        assert_eq!((rows[0].0, rows[0].1.as_str()), (1, "confirmed"));
        Ok(())
    }

    /// A member who holds their own row manages it: their leader cannot post it away.
    #[laravel::test(app = seats_app)]
    async fn a_leader_cannot_cancel_a_member_who_enrolled_themselves(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_session(1, 5, "2998-05-01 10:00:00", "2998-05-01 11:00:00").await?;
        insert_party(1, &[(2, "accept_by_default")]).await?;
        insert_participant(1, 2, "confirmed").await?;

        app.post("/event/con/session/1/enrollment/")
            .cookie("sessionid", session_key(1))
            .form([("user_2", "cancel")])
            .await
            .assert_redirect_to("/event/con/session/1/enrollment/");

        let rows = statuses_of(1).await?;
        assert_eq!(rows.len(), 1, "the member keeps their seat: {rows:?}");
        assert_eq!((rows[0].0, rows[0].1.as_str()), (2, "confirmed"));
        Ok(())
    }

    /// Django's `is_publicly_scheduled`: a session on a track the public programme leaves out is
    /// not found by someone who posts its id.
    #[laravel::test(app = seats_app)]
    async fn a_session_on_a_private_track_takes_no_signup(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_session(1, 5, "2998-05-01 10:00:00", "2998-05-01 11:00:00").await?;
        db::query!(
            "INSERT INTO track (id, name, slug, is_public, creation_time, modification_time, event_id)
             VALUES (1, 'Crew only', 'crew-only', FALSE, '2000-01-01 00:00:00', '2000-01-01 00:00:00', 1);
             INSERT INTO session_tracks (session_id, track_id) VALUES (1, 1);"
        )
        .unprepared()
        .await?;

        app.post("/event/con/session/1/enrollment/")
            .cookie("sessionid", session_key(1))
            .form([("user_1", "enroll")])
            .await
            .assert_redirect_to("/");

        assert!(statuses_of(1).await?.is_empty(), "nobody seated in a hidden session");
        Ok(())
    }

    /// Django's `scheduled_sessions_open_to`: a place taken before the track went private can be
    /// opened and given back by its holder or their manager, and nobody new gets in.
    #[laravel::test(app = seats_app)]
    async fn a_place_on_a_private_track_can_be_given_back(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_session(1, 5, "2998-05-01 10:00:00", "2998-05-01 11:00:00").await?;
        db::query!(
            "INSERT INTO track (id, name, slug, is_public, creation_time, modification_time, event_id)
             VALUES (1, 'Crew only', 'crew-only', FALSE, '2000-01-01 00:00:00', '2000-01-01 00:00:00', 1);
             INSERT INTO session_tracks (session_id, track_id) VALUES (1, 1);
             UPDATE event SET publication_time = '2000-01-01 00:00:00';
             UPDATE \"user\" SET user_type = 'connected', manager_id = 3 WHERE id = 4;"
        )
        .unprepared()
        .await?;
        insert_participant(1, 1, "confirmed").await?;
        insert_participant(1, 4, "waiting").await?;

        for (viewer, opens) in [(1, true), (2, false), (3, true)] {
            let response = app
                .get("/event/con/?session=1")
                .cookie("sessionid", session_key(viewer))
                .await;
            let page = response.assert_inertia();
            let shown = |path: &str| page.prop(path).and_then(serde_json::Value::as_i64) == Some(1);
            assert_eq!(shown("hiddenSession.id"), opens, "viewer {viewer} and the card");
            assert_eq!(shown("roster.sessionId"), opens, "viewer {viewer} and the roster");
            assert_eq!(
                page.prop("sessions")
                    .and_then(serde_json::Value::as_array)
                    .map(Vec::len),
                Some(0),
                "the programme does not list it"
            );
        }

        app.post("/event/con/session/1/enrollment/")
            .cookie("sessionid", session_key(3))
            .form([("user_3", "enroll")])
            .await;
        assert_eq!(
            statuses_of(1).await?.len(),
            2,
            "the manager of a waiting companion gets no seat"
        );

        cancel(&app, 1, 1).await.assert_ok();
        app.post("/event/con/session/1/enrollment/")
            .cookie("sessionid", session_key(3))
            .form([("user_4", "cancel")])
            .await
            .assert_redirect_to("/event/con/");
        assert!(statuses_of(1).await?.is_empty(), "both places are given back");
        Ok(())
    }

    /// Django's `NO_ENROLLMENT_CONFIG`: a session that is not on the agenda takes no signup, and
    /// its visitor goes home.
    #[laravel::test(app = seats_app)]
    async fn a_session_off_the_agenda_takes_no_signup(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_session(1, 5, "2998-05-01 10:00:00", "2998-05-01 11:00:00").await?;
        db::query!("DELETE FROM agenda_item WHERE session_id = 1")
            .delete()
            .await?;

        app.post("/event/con/session/1/enrollment/")
            .cookie("sessionid", session_key(1))
            .form([("user_1", "enroll")])
            .await
            .assert_redirect_to("/");

        assert!(
            statuses_of(1).await?.is_empty(),
            "nobody seated in an unscheduled session"
        );
        Ok(())
    }

    #[laravel::test(app = seats_app)]
    async fn party_history_lists_each_confirmed_session_once_for_its_party(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_party(1, &[(2, "accept_by_default"), (3, "accept_by_default")]).await?;
        for id in 1..=3 {
            insert_session(id, 5, "2998-05-01 10:00:00", "2998-05-01 11:00:00").await?;
        }
        db::query!(
            "INSERT INTO party (id, name, created_at, leader_id, invite_token)
             VALUES (2, 'Rivals', '2000-01-01', 4, 'rival-token');
             INSERT INTO session_participant (creation_time, modification_time, status, session_id, user_id, party_id, claim_token)
             VALUES ('2000-01-01', '2000-01-01', 'confirmed', 1, 2, 1, ''),
                    ('2000-01-01', '2000-01-01', 'confirmed', 1, 3, 1, ''),
                    ('2000-01-01', '2000-01-01', 'waiting', 2, 2, 1, ''),
                    ('2000-01-01', '2000-01-01', 'confirmed', 3, 4, 2, '');"
        )
        .unprepared()
        .await?;

        let page = app
            .get("/crowd/profile/parties/1/")
            .cookie("sessionid", session_key(1))
            .await;
        page.assert_status(200);
        let props = page.assert_inertia().page().props.clone();
        let history = &props["history"];
        assert_eq!(history.as_array().map(Vec::len), Some(1));
        assert_eq!(history[0]["cards"].as_array().map(Vec::len), Some(1));
        assert_eq!(history[0]["cards"][0]["id"], 1);
        app.get("/crowd/profile/parties/2/")
            .cookie("sessionid", session_key(1))
            .await
            .assert_status(404);
        Ok(())
    }

    /// Django's `SET_NULL` on `SessionParticipation.party`: a party that seated its members can
    /// still be deleted, and they keep their seats.
    #[laravel::test(app = seats_app)]
    async fn a_party_that_enrolled_can_be_deleted_and_its_seats_stay(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_session(1, 5, "2998-05-01 10:00:00", "2998-05-01 11:00:00").await?;
        insert_party(1, &[(2, "accept_by_default")]).await?;
        enroll_members(&app, 1, 1, &[2]).await.assert_redirect_to("/event/con/");

        app.post("/crowd/profile/parties/1/do/delete")
            .cookie("sessionid", session_key(1))
            .await
            .assert_redirect();

        let parties = confirmed("SELECT COUNT(*) FROM party WHERE id = $1", 1).await?;
        assert_eq!(parties, 0, "the party is gone");
        let rows = statuses_of(1).await?;
        assert_eq!(rows.len(), 1, "the member keeps the seat: {rows:?}");
        assert_eq!((rows[0].0, rows[0].1.as_str(), rows[0].2), (2, "confirmed", None));
        Ok(())
    }

    /// A party the viewer neither leads nor belongs to is refused, and nothing is written.
    #[laravel::test(app = seats_app)]
    async fn a_party_not_the_viewers_is_refused(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_session(1, 5, "2998-05-01 10:00:00", "2998-05-01 11:00:00").await?;
        insert_party(1, &[(2, "accept_by_default")]).await?;

        let response = app
            .post("/event/con/session/1/enrollment/")
            .cookie("sessionid", session_key(4))
            .form([("enroll_mode", "desired"), ("party", "1"), ("user_2", "include")])
            .await;

        response.assert_redirect_to("/event/con/session/1/enrollment/");
        assert!(
            statuses_of(1).await?.is_empty(),
            "nobody seated through someone else's party"
        );
        Ok(())
    }

    /// A held seat takes a seat under the same lock as a signup: with one seat left, a leader
    /// holding it for a member and someone else taking it at once leave one person in it.
    #[laravel::test(app = seats_app)]
    async fn a_held_seat_and_a_signup_race_for_the_last_seat(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_session(1, 1, "2998-05-01 10:00:00", "2998-05-01 11:00:00").await?;
        insert_party(1, &[(3, "accept_invites")]).await?;

        let (held, taken) = tokio::join!(enroll_members(&app, 1, 1, &[3]), enroll(&app, 1, 4));

        held.assert_redirect();
        taken.assert_status(200);
        let occupied = confirmed(
            "SELECT COUNT(*) FROM session_participant WHERE session_id = $1 AND status IN ('confirmed', 'offered')",
            1,
        )
        .await?;
        assert_eq!(occupied, 1, "one seat, one person in it or held for them");
        Ok(())
    }

    /// The footer's Cancel answers at once on the page, so the browser may leave before the
    /// server does: a closed tab or a navigation drops the connection while the write is open.
    /// Django finishes a request whatever its client does; so does this server. On Postgres the
    /// seat's delete waits before it lands, so the client is gone mid-transaction.
    #[laravel::test(app = seats_app)]
    async fn a_cancel_whose_client_leaves_mid_write_still_lands(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_session(1, 5, "2998-05-01 10:00:00", "2998-05-01 11:00:00").await?;
        insert_participant(1, 1, "confirmed").await?;
        let connection = db::default_connection()?;
        if connection.driver() == db::Driver::Postgres {
            connection
                .query(
                    "CREATE FUNCTION slow_release() RETURNS trigger LANGUAGE plpgsql AS
                       $$ BEGIN PERFORM pg_sleep(0.3); RETURN OLD; END $$;
                     CREATE TRIGGER slow_release BEFORE DELETE ON session_participant
                       FOR EACH ROW EXECUTE FUNCTION slow_release();",
                )
                .unprepared()
                .await?;
        }

        let left = tokio::time::timeout(std::time::Duration::from_millis(100), cancel(&app, 1, 1)).await;
        tokio::time::sleep(std::time::Duration::from_secs(1)).await;

        let held = confirmed(
            "SELECT COUNT(*) FROM session_participant WHERE session_id = $1 AND user_id = 1",
            1,
        )
        .await?;
        assert_eq!(held, 0, "the seat is given back (client left first: {})", left.is_err());
        Ok(())
    }

    /// The enroll page's own post: nobody ticked, and `guests` in the stepper.
    async fn bring(app: &Application, user_id: i64, guests: &str) -> TestResponse {
        app.post("/event/con/session/1/enrollment/")
            .cookie("sessionid", session_key(user_id))
            .form([("enroll_mode", "desired"), ("guests", guests)])
            .await
    }

    /// The names of the guests `host` brings to session 1, oldest first.
    async fn guests_of(host: i64) -> laravel::Result<Vec<String>> {
        #[derive(db::FromRow)]
        struct Guest {
            name: String,
        }
        Ok(db::query!(
            "SELECT u.name AS name FROM session_participant p JOIN \"user\" u ON u.id = p.user_id
              WHERE p.session_id = 1 AND p.enrolled_by_id = {host} AND p.status = 'confirmed'
                AND u.user_type = 'anonymous' AND u.is_active = FALSE AND u.slug LIKE 'guest-%'
              ORDER BY p.id"
        )
        .select_as::<Guest>()
        .await?
        .into_iter()
        .map(|guest| guest.name)
        .collect())
    }

    async fn anonymous_users() -> laravel::Result<i64> {
        Ok(
            db::query!("SELECT COUNT(*) FROM \"user\" WHERE user_type = 'anonymous'")
                .scalar::<i64>()
                .await?
                .unwrap_or_default(),
        )
    }

    /// Opens the event to people without an account.
    ///
    /// NOTE: the seed names its accounts' ids, which leaves Postgres's sequence behind them; a
    /// guest's account would take an id the seed already used.
    async fn allow_guests() -> laravel::Result<()> {
        db::query!("UPDATE enrollment_config SET allow_anonymous_enrollment = TRUE")
            .update()
            .await?;
        let connection = db::default_connection()?;
        if connection.driver() == db::Driver::Postgres {
            connection
                .query(r#"SELECT setval(pg_get_serial_sequence('"user"', 'id'), (SELECT MAX(id) FROM "user"))"#)
                .scalar::<i64>()
                .await?;
        }
        Ok(())
    }

    /// Django's +N guests: the count is the total the member brings, so a replayed post adds
    /// nobody, and a lower count removes the newest guests with their throwaway users.
    #[laravel::test(app = seats_app)]
    async fn guests_sit_under_the_member_and_the_count_is_a_total(app: Application) -> laravel::Result<()> {
        seed().await?;
        allow_guests().await?;
        insert_session(1, 3, "2998-05-01 10:00:00", "2998-05-01 11:00:00").await?;

        bring(&app, 1, "2")
            .await
            .assert_redirect_to(format!("http://{HOST}/event/con/"));
        assert_eq!(guests_of(1).await?, ["racer1 +1", "racer1 +1"]);

        bring(&app, 1, "2").await.assert_status(302);
        assert_eq!(guests_of(1).await?.len(), 2, "the same total again changes nothing");

        bring(&app, 1, "").await.assert_status(302);
        assert_eq!(
            guests_of(1).await?.len(),
            2,
            "an empty box leaves the guests as they are"
        );

        bring(&app, 1, "1")
            .await
            .assert_redirect_to(format!("http://{HOST}/event/con/"));
        assert_eq!(guests_of(1).await?.len(), 1);
        assert_eq!(
            anonymous_users().await?,
            1,
            "the removed guest's user went with the seat"
        );

        bring(&app, 1, "0").await.assert_status(302);
        assert_eq!(guests_of(1).await?.len(), 0);
        assert_eq!(anonymous_users().await?, 0);
        Ok(())
    }

    /// Guests never wait: a count the seats do not cover is refused whole, the member with it.
    #[laravel::test(app = seats_app)]
    async fn guests_beyond_the_seats_are_refused(app: Application) -> laravel::Result<()> {
        seed().await?;
        allow_guests().await?;
        insert_session(1, 2, "2998-05-01 10:00:00", "2998-05-01 11:00:00").await?;
        insert_participant(1, 2, "confirmed").await?;

        bring(&app, 1, "2")
            .await
            .assert_redirect_to(format!("http://{HOST}/event/con/session/1/enrollment/"));
        assert_eq!(guests_of(1).await?.len(), 0);

        app.post("/event/con/session/1/enrollment/")
            .cookie("sessionid", session_key(1))
            .form([("enroll_mode", "desired"), ("user_1", "include"), ("guests", "1")])
            .await
            .assert_redirect_to(format!("http://{HOST}/event/con/session/1/enrollment/"));
        assert_eq!(guests_of(1).await?.len(), 0);
        let seated = confirmed("SELECT COUNT(*) FROM session_participant WHERE session_id = $1", 1).await?;
        assert_eq!(seated, 1, "the member is not seated either");

        bring(&app, 1, "1")
            .await
            .assert_redirect_to(format!("http://{HOST}/event/con/"));
        assert_eq!(guests_of(1).await?.len(), 1, "one guest fits the last seat");
        Ok(())
    }

    /// The stepper exists only while a window takes people without an account, and holds ten.
    #[laravel::test(app = seats_app)]
    async fn guests_need_a_window_for_people_without_an_account(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_session(1, 20, "2998-05-01 10:00:00", "2998-05-01 11:00:00").await?;

        bring(&app, 1, "2").await.assert_status(302);
        assert_eq!(anonymous_users().await?, 0, "no such window: the count is ignored");

        allow_guests().await?;
        for refused in ["11", "-1", "two"] {
            bring(&app, 1, refused)
                .await
                .assert_redirect_to(format!("http://{HOST}/event/con/session/1/enrollment/"));
        }
        assert_eq!(anonymous_users().await?, 0);

        let page = app
            .get("/event/con/session/1/enrollment/")
            .cookie("sessionid", session_key(1))
            .await;
        assert_eq!(
            page.assert_inertia().prop("guests").and_then(serde_json::Value::as_i64),
            Some(0)
        );
        Ok(())
    }
}
