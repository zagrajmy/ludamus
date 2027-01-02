//! Two requests about the same thing at the same time, away from the enroll page
//! (`tests/seats.rs`): encounters, parties and their chats, the board, and an event's rooms,
//! tracks, timetable and proposals.
//!
//! On SQLite the write lock lets one write run at a time. With `TEST_POSTGRES_URL` set the same
//! tests run on Postgres, where only row locks keep the laws: every write waits a moment before it
//! lands, so the other request reads while it is still open.

#[cfg(test)]
mod support;

#[cfg(test)]
#[path = "support/session.rs"]
mod session;

#[cfg(test)]
mod races {
    use laravel::db;
    use laravel::testing::TestResponse;
    use laravel::testing::prelude::*;

    use crate::session::{PASSWORD, salted_hmac, session_data};

    const SECRET: &str = "races-test-secret";
    const HOST: &str = "races.test";
    const HOOK_SECRET: &str = "hook-secret";
    const ORGANIZER: i64 = 1;
    const PEOPLE: i64 = 4;

    fn races_app() -> Application {
        let database = crate::support::database("races", "&journal_mode=wal");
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
                ("ENCOUNTER_REPLY_EMAIL", "rsvp@reply.test".to_owned()),
                ("ENCOUNTER_REPLY_WEBHOOK_SECRET", HOOK_SECRET.to_owned()),
            ])
            .create();
        crate::support::remember(app)
    }

    /// Slows every write to `tables` on Postgres.
    async fn slow(tables: &[&str]) -> laravel::Result<()> {
        let connection = db::default_connection()?;
        if connection.driver() != db::Driver::Postgres {
            return Ok(());
        }
        connection
            .query(
                "CREATE FUNCTION slow_write() RETURNS trigger LANGUAGE plpgsql AS
                   $$ BEGIN PERFORM pg_sleep(0.2); RETURN COALESCE(NEW, OLD); END $$",
            )
            .unprepared()
            .await?;
        for table in tables {
            connection
                .query(db::sqlx::AssertSqlSafe(format!(
                    "CREATE TRIGGER slow_write BEFORE DELETE OR UPDATE OR INSERT ON {table}
                       FOR EACH ROW EXECUTE FUNCTION slow_write()"
                )))
                .unprepared()
                .await?;
        }
        Ok(())
    }

    /// Sends `second` once `first` has read what it needs and is still writing. A late or early
    /// start only makes the race milder, so the tests hold on a slow machine too.
    async fn overlapping<F, S>(first: F, second: S) -> (F::Output, S::Output)
    where
        F: Future,
        S: Future,
    {
        tokio::join!(first, async {
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            second.await
        })
    }

    #[laravel::test(app = races_app)]
    async fn overlapping_sweeps_each_count_only_their_own_claims(_app: Application) -> laravel::Result<()> {
        use app::jobs::{Sweep, run_sweep_now};

        seed().await?;
        db::query!(
            "INSERT INTO django_site (id, name, domain) VALUES (2, 'Guild', 'guild.test');
             UPDATE sphere SET site_id = 2 WHERE id = 1;
             INSERT INTO notification_subscription (muted, source, creation_time, sphere_id, user_id)
             VALUES (FALSE, 'visit', '2998-01-01 00:00:00', 1, 2);
             UPDATE event SET publication_time = '2998-04-01 00:00:00' WHERE id = 1;
             INSERT INTO sphere_managers (sphere_id, user_id, role) VALUES (1, 1, 'manager')"
        )
        .unprepared()
        .await?;
        slow(&["event"]).await?;
        let now = "2998-04-30T00:00:00Z".parse::<laravel::time::Timestamp>()?;
        for sweep in [Sweep::SphereAnnouncements, Sweep::PrintablesReminders] {
            let (left, right) = overlapping(run_sweep_now(sweep, now), run_sweep_now(sweep, now)).await;
            let mut reports = [left?, right?];
            reports.sort();
            assert_eq!(reports, [sweep.summary(0), sweep.summary(1)]);
        }
        assert_eq!(
            count("SELECT COUNT(*) FROM notification WHERE kind = 'sphere_event_published' AND recipient_id = 2")
                .await?,
            1
        );
        assert_eq!(
            count("SELECT COUNT(*) FROM notification WHERE kind = 'printables_ready'").await?,
            1
        );
        Ok(())
    }

    fn session_key(user_id: i64) -> String {
        format!("racer-{user_id}-session-key")
    }

    /// A sphere with chat and encounters on, its event with two rooms, two accepted sessions and a
    /// facilitator, and people: the first is a superuser.
    async fn seed() -> laravel::Result<()> {
        crate::support::build_schema().await?;
        db::query!(
            "INSERT INTO django_site (id, name, domain) VALUES (1, 'Races', 'races.test');
             INSERT INTO sphere (id, name, site_id, allow_facilitator_session_edit, logo, logo_original_name,
                   encounters_policy, event_cover_buttons_at_bottom, visibility, parley_enabled,
                   parley_events_enabled, parley_organizers_enabled, require_session_space)
             VALUES (1, 'Races', 1, FALSE, '', '', 'everyone', FALSE, 'public', TRUE, FALSE, FALSE, FALSE);
             INSERT INTO event (id, name, slug, description, start_time, end_time, sphere_id, cover_image, logo,
                   auto_confirm_sessions, use_session_cover_placeholders, use_participants_label,
                   cover_image_original_name, logo_original_name, address, visibility)
             VALUES (1, 'Con', 'con', '', '2998-05-01 08:00:00', '2998-05-03 20:00:00', 1, '', '',
                   FALSE, FALSE, FALSE, '', '', '', 'public');
             INSERT INTO facilitator (id, display_name, slug, event_id, accreditation_type, internal_comment, ident,
                   is_collective)
             VALUES (1, 'Wren', 'wren', 1, 'none', '', '', FALSE)"
        )
        .unprepared()
        .await?;
        for id in 1..=PEOPLE {
            let (email, name, superuser) = (format!("racer{id}@races.test"), format!("racer{id}"), id == ORGANIZER);
            let (key, data) = (session_key(id), session_data(SECRET, id));
            db::query!(
                "INSERT INTO \"user\" (id, password, is_superuser, date_joined, email, is_active, is_staff, name, slug,
                       user_type, username, discord_username, avatar_url, claim_token, email_verified,
                       pending_email, age_band, privacy_revision, language, avatar_source, uploaded_avatar)
                 VALUES ({id}, {PASSWORD}, {superuser}, '2000-01-01 00:00:00', {email}, TRUE, FALSE, {name},
                       {name}, 'active', {name}, '', '', '', TRUE, '', '16_plus',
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
        // NOTE: ids left to the database, as the tests' own requests add more of these rows.
        for id in 1..=2_i64 {
            let (room, session) = (format!("room-{id}"), format!("session-{id}"));
            db::query!(
                "INSERT INTO space (name, slug, creation_time, modification_time, \"order\", event_id, description,
                       location, programme_order)
                 VALUES ({room}, {room}, '2000-01-01 00:00:00', '2000-01-01 00:00:00', {id}, 1, '', '', {id})"
            )
            .insert()
            .await?;
            db::query!(
                "INSERT INTO session (title, slug, description, creation_time, modification_time,
                       participants_limit, min_age, status, contact_email, duration, cover_image, event_id, ident,
                       cover_image_original_name, facilitator_name, schedule_confirmed, contact_language)
                 VALUES ({session}, {session}, '', '2000-01-01 00:00:00', '2000-01-01 00:00:00', 5, 0,
                       'accepted', '', '', '', 1, {session}, '', '', FALSE, 'en')"
            )
            .insert()
            .await?;
        }
        Ok(())
    }

    async fn post(app: &Application, user_id: i64, path: &str, form: &[(&str, &str)]) -> TestResponse {
        app.post(path)
            .cookie("sessionid", session_key(user_id))
            .form(form.to_vec())
            .await
    }

    async fn count(sql: &'static str) -> laravel::Result<i64> {
        Ok(db::default_connection()?
            .query(sql)
            .scalar::<i64>()
            .await?
            .unwrap_or_default())
    }

    async fn place(app: &Application, session_id: &str, space_id: &str) -> TestResponse {
        post(
            app,
            ORGANIZER,
            "/panel/event/con/timetable/do/assign/",
            &[
                ("session_pk", session_id),
                ("space_pk", space_id),
                ("start_time", "2998-05-01T10:00:00Z"),
                ("end_time", "2998-05-01T11:00:00Z"),
            ],
        )
        .await
    }

    /// Django's `SignedReplyAddress.address_for`.
    fn reply_address(code: &str, email: &str) -> String {
        const ALPHABET: &[u8; 32] = b"abcdefghijklmnopqrstuvwxyz234567";
        let digest = salted_hmac(
            SECRET,
            "ludamus.encounter-reply",
            format!("{code}@ludamus\n{email}").as_bytes(),
        );
        let bits = digest
            .iter()
            .take(10)
            .flat_map(|byte| (0..8).rev().map(move |bit| (byte >> bit) & 1));
        let token: String = bits
            .collect::<Vec<u8>>()
            .chunks(5)
            .filter_map(|five| ALPHABET.get(usize::from(five.iter().fold(0, |sum, bit| sum << 1 | bit))))
            .map(|letter| char::from(*letter))
            .collect();
        format!("rsvp+{token}@reply.test")
    }

    async fn accept_by_mail(app: &Application, email: &str) -> TestResponse {
        app.post("/hooks/calendar-replies")
            .header("authorization", format!("Bearer {HOOK_SECRET}"))
            .header("x-envelope-to", reply_address("abcdef", email))
            .body(format!(
                "From: {email}\r\nContent-Type: text/calendar; method=REPLY; charset=utf-8\r\n\r\n\
                 BEGIN:VCALENDAR\r\nMETHOD:REPLY\r\nBEGIN:VEVENT\r\nUID:abcdef@ludamus\r\n\
                 ATTENDEE;PARTSTAT=ACCEPTED:mailto:{email}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
            ))
            .await
    }

    /// An encounter of one place with two invitees, one of whom has an account.
    async fn one_place_night() -> laravel::Result<()> {
        seed().await?;
        db::query!(
            "INSERT INTO encounter (id, title, description, game, start_time, place, max_participants, share_code,
                   header_image, creation_time, creator_id, sphere_id, header_image_original_name, is_public)
             VALUES (1, 'Night', '', '', '2998-05-01 18:00:00', '', 1, 'abcdef', '', '2000-01-01 00:00:00', 1, 1, '',
                   TRUE);
             INSERT INTO encounter_invitee (id, email, status, creation_time, creator_id, encounter_id)
             VALUES (1, 'racer2@races.test', 'invited', '2000-01-01 00:00:00', 1, 1),
                    (2, 'guest@races.test', 'invited', '2000-01-01 00:00:00', 1, 1)"
        )
        .unprepared()
        .await?;
        slow(&["encounter_rsvp", "encounter_invitee"]).await
    }

    #[laravel::test(app = races_app)]
    async fn two_calendar_answers_do_not_share_the_last_place(app: Application) -> laravel::Result<()> {
        one_place_night().await?;

        let (first, second) = tokio::join!(
            accept_by_mail(&app, "racer2@races.test"),
            accept_by_mail(&app, "guest@races.test"),
        );

        first.assert_ok();
        second.assert_ok();
        let accepted = count("SELECT COUNT(*) FROM encounter_invitee WHERE status = 'accepted'").await?;
        assert_eq!(accepted, 1, "one place, one person coming");
        Ok(())
    }

    /// A calendar may deliver its answer twice.
    #[laravel::test(app = races_app)]
    async fn one_calendar_answer_sent_twice_signs_up_once(app: Application) -> laravel::Result<()> {
        one_place_night().await?;

        let (first, second) = tokio::join!(
            accept_by_mail(&app, "racer2@races.test"),
            accept_by_mail(&app, "racer2@races.test"),
        );

        first.assert_ok();
        second.assert_ok();
        assert_eq!(count("SELECT COUNT(*) FROM encounter_rsvp").await?, 1);
        Ok(())
    }

    async fn party() -> laravel::Result<()> {
        seed().await?;
        db::query!(
            "INSERT INTO party (id, name, created_at, leader_id, invite_token)
             VALUES (1, 'Crew', '2000-01-01 00:00:00', 1, 'tok');
             INSERT INTO party_membership (consent_mode, status, member_id, party_id)
             VALUES ('accept_by_default', 'active', 1, 1), ('accept_invites', 'active', 2, 1)"
        )
        .unprepared()
        .await?;
        Ok(())
    }

    /// Two people opening the link at once each make the party's chat, or write the members they
    /// read before the other joined.
    #[laravel::test(app = races_app)]
    async fn the_party_chat_holds_everyone_who_joined_at_once(app: Application) -> laravel::Result<()> {
        party().await?;
        slow(&["party_membership", "parley_conversation", "parley_conversation_member"]).await?;

        let (first, second) = tokio::join!(
            post(&app, 3, "/crowd/parties/join/tok/", &[]),
            post(&app, 4, "/crowd/parties/join/tok/", &[]),
        );

        first.assert_redirect_to("/crowd/profile/parties/1/");
        second.assert_redirect_to("/crowd/profile/parties/1/");
        let present = count("SELECT COUNT(*) FROM parley_conversation_member WHERE state = 'active'").await?;
        assert_eq!(present, 4, "the party's four members are in its one chat");
        Ok(())
    }

    #[laravel::test(app = races_app)]
    async fn someone_joining_a_party_as_it_is_deleted_gets_an_answer(app: Application) -> laravel::Result<()> {
        party().await?;
        slow(&["party_membership", "party"]).await?;

        let (joined, deleted) = tokio::join!(
            post(&app, 3, "/crowd/parties/join/tok/", &[]),
            post(&app, ORGANIZER, "/crowd/profile/parties/1/do/delete", &[]),
        );

        joined.assert_redirect();
        deleted.assert_redirect();
        assert_eq!(count("SELECT COUNT(*) FROM party_membership").await?, 0);
        Ok(())
    }

    /// Closing a listing tells everyone still waiting; nobody is left waiting on a closed one.
    #[laravel::test(app = races_app)]
    async fn a_closed_listing_leaves_nobody_waiting(app: Application) -> laravel::Result<()> {
        seed().await?;
        db::query!(
            "INSERT INTO listing (id, seeking, title, what, description, medium, place, when_text, contact, status,
                   opened_at, header_image, header_image_original_name, creation_time, author_id, sphere_id)
             VALUES (1, 'players', 'Table', '', '', '', '', 'soon', 'email', 'open', '2998-01-01 00:00:00', '', '',
                   '2000-01-01 00:00:00', 1, 1)"
        )
        .insert()
        .await?;
        slow(&["listing_response"]).await?;

        let (responded, closed) = overlapping(
            post(&app, 2, "/board/1/do/respond", &[("message", ""), ("contact", "email")]),
            post(&app, ORGANIZER, "/board/1/do/close", &[]),
        )
        .await;

        responded.assert_redirect_to("/board/1/");
        closed.assert_redirect_to("/board/1/");
        assert_eq!(count("SELECT COUNT(*) FROM listing WHERE status = 'closed'").await?, 1);
        let waiting = count("SELECT COUNT(*) FROM listing_response WHERE status = 'waiting'").await?;
        assert_eq!(waiting, 0);
        Ok(())
    }

    #[laravel::test(app = races_app)]
    async fn a_room_deleted_as_a_session_is_placed_in_it_keeps_one_of_the_two(app: Application) -> laravel::Result<()> {
        seed().await?;
        slow(&["agenda_item", "space"]).await?;

        let (placed, deleted) = tokio::join!(
            place(&app, "1", "1"),
            post(&app, ORGANIZER, "/panel/event/con/venues/1/do/delete", &[]),
        );

        assert!(
            [204, 422].contains(&placed.status().as_u16()),
            "the placement is made or refused: {}",
            placed.status()
        );
        deleted.assert_redirect_to("/panel/event/con/venues/");
        let rooms = count("SELECT COUNT(*) FROM space WHERE id = 1").await?;
        let held = count("SELECT COUNT(*) FROM agenda_item WHERE space_id = 1").await?;
        let agenda = count("SELECT COUNT(*) FROM agenda_item").await?;
        assert_eq!((rooms, held), (agenda, agenda), "a placed session has its room");
        Ok(())
    }

    #[laravel::test(app = races_app)]
    async fn a_session_deleted_as_it_is_placed_is_not_on_the_timetable(app: Application) -> laravel::Result<()> {
        seed().await?;
        slow(&["agenda_item", "session"]).await?;

        let (placed, deleted) = overlapping(
            place(&app, "1", "1"),
            post(&app, ORGANIZER, "/panel/event/con/proposals/1/do/delete", &[]),
        )
        .await;

        assert!(!placed.status().is_server_error(), "{}", placed.status());
        deleted.assert_redirect_to("/panel/event/con/proposals/");
        assert_eq!(count("SELECT COUNT(*) FROM agenda_item").await?, 0);
        Ok(())
    }

    #[laravel::test(app = races_app)]
    async fn a_session_taken_off_as_it_is_confirmed_is_not_confirmed(app: Application) -> laravel::Result<()> {
        seed().await?;
        place(&app, "1", "1").await.assert_status(204);
        slow(&["agenda_item", "schedule_change_log"]).await?;

        let session = [("session_pk", "1"), ("confirmed", "true")];
        let (removed, confirmed) = overlapping(
            post(&app, ORGANIZER, "/panel/event/con/timetable/do/unassign/", &session),
            post(&app, ORGANIZER, "/panel/event/con/timetable/do/confirm/", &session),
        )
        .await;

        removed.assert_status(204);
        assert!(!confirmed.status().is_server_error(), "{}", confirmed.status());
        let stale = count("SELECT COUNT(*) FROM session WHERE schedule_confirmed").await?;
        assert_eq!(stale, 0, "no time is left to confirm");
        Ok(())
    }

    #[laravel::test(app = races_app)]
    async fn two_tracks_of_one_name_at_once_make_one_track(app: Application) -> laravel::Result<()> {
        seed().await?;
        slow(&["track"]).await?;

        let create = || post(&app, ORGANIZER, "/panel/event/con/tracks/create/", &[("name", "Games")]);
        let (first, second) = tokio::join!(create(), create());

        first.assert_redirect();
        second.assert_redirect();
        assert_eq!(count("SELECT COUNT(*) FROM track").await?, 1);
        Ok(())
    }

    #[laravel::test(app = races_app)]
    async fn two_rooms_of_one_name_at_once_both_get_a_place(app: Application) -> laravel::Result<()> {
        seed().await?;
        slow(&["space"]).await?;

        let form = [
            ("name", "Hall"),
            ("capacity", ""),
            ("location", ""),
            ("description", ""),
        ];
        let create = || post(&app, ORGANIZER, "/panel/event/con/venues/create/", &form);
        let (first, second) = tokio::join!(create(), create());

        first.assert_redirect_to("/panel/event/con/venues/");
        second.assert_redirect_to("/panel/event/con/venues/");
        let places = count("SELECT COUNT(DISTINCT programme_order) FROM space").await?;
        assert_eq!(places, 4, "four rooms, each at its own place in the programme");
        Ok(())
    }

    /// Two people proposing sessions of one title at once.
    #[laravel::test(app = races_app)]
    async fn two_proposals_of_one_title_at_once_are_both_kept(app: Application) -> laravel::Result<()> {
        seed().await?;
        db::query!(
            "INSERT INTO proposal_category (id, name, slug, max_participants_limit, min_participants_limit, event_id,
                   durations, description, offer_claim_window, promotion_mode, asks_availability)
             VALUES (1, 'RPG', 'rpg', 10, 0, 1, '[]', '', '1 day', 'auto', FALSE)"
        )
        .insert()
        .await?;
        db::query!("UPDATE session SET slug = 'dungeon', deleted_at = '2000-01-02 00:00:00' WHERE id = 1")
            .update()
            .await?;
        slow(&["session"]).await?;

        let form = [
            ("title", "Dungeon"),
            ("facilitator_name", "Wren"),
            ("category_id", "1"),
            ("facilitator_ids[]", "1"),
            ("contact_email", "wren@races.test"),
            ("participants_limit", "5"),
            ("min_age", "0"),
        ];
        let create = || post(&app, ORGANIZER, "/panel/event/con/proposals/create/", &form);
        let (first, second) = tokio::join!(create(), create());

        first.assert_redirect().assert_valid(&[]);
        second.assert_redirect().assert_valid(&[]);
        let kept = count("SELECT COUNT(DISTINCT slug) FROM session WHERE title = 'Dungeon'").await?;
        assert_eq!(kept, 2);
        Ok(())
    }

    #[laravel::test(app = races_app)]
    async fn a_facilitator_deleted_as_a_session_names_them_is_on_no_session(app: Application) -> laravel::Result<()> {
        seed().await?;
        slow(&["facilitator", "session_facilitators"]).await?;

        let (named, deleted) = tokio::join!(
            post(
                &app,
                ORGANIZER,
                "/panel/event/con/proposals/1/do/set-facilitators",
                &[("facilitator_ids", "1")],
            ),
            post(&app, ORGANIZER, "/panel/event/con/facilitators/wren/do/delete", &[]),
        );

        named.assert_redirect();
        deleted.assert_redirect();
        let ghosts = count(
            "SELECT COUNT(*) FROM session_facilitators sf JOIN facilitator f ON f.id = sf.facilitator_id
              WHERE f.deleted_at IS NOT NULL",
        )
        .await?;
        assert_eq!(ghosts, 0);
        Ok(())
    }
}
