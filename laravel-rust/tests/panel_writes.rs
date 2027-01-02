//! What the panel's handlers write. Panel requests name objects by id or slug, and each
//! handler scopes them to the event in the URL and the sphere the host serves: most tests
//! name another event's object (one of the same sphere's events, or another sphere's) and
//! check that nothing is written. The last two check what a new event copies from the
//! event it is based on.
//!
//! The database is built from `tests/fixtures/schema.sql` (Django's tables, no rows), which
//! `scripts/schema-fixture.mjs` regenerates from a seeded Django database.

#[cfg(test)]
mod support;

#[cfg(test)]
mod panel {

    use base64::Engine;
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use hmac::{Hmac, KeyInit, Mac};
    use laravel::db;
    use laravel::testing::prelude::*;
    use sha2::{Digest, Sha256};

    const SECRET: &str = "foreign-ids-test-secret";
    const HOST: &str = "panel.test";
    const SESSION_KEY: &str = "manager-session-key";
    const PASSWORD: &str = "pbkdf2_sha256$1$salt$hash";

    fn panel_app() -> Application {
        let database = crate::support::database("panel", "");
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
                ("MAIL_MAILER", "file".to_owned()),
            ])
            .create();
        crate::support::remember(app)
    }

    /// The panel with calendar replies switched on (`ENCOUNTER_REPLY_EMAIL` and its webhook secret).
    fn reply_app() -> Application {
        let database = crate::support::database("panel", "");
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
                ("MAIL_MAILER", "file".to_owned()),
                ("ENCOUNTER_REPLY_EMAIL", "rsvp@reply.test".to_owned()),
                ("ENCOUNTER_REPLY_WEBHOOK_SECRET", REPLY_HOOK_SECRET.to_owned()),
            ])
            .create();
        crate::support::remember(app)
    }

    /// The panel on a file database in WAL mode, as the seeded one is, for requests that race.
    fn panel_wal_app() -> Application {
        let database = crate::support::database("panel", "&journal_mode=wal");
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

    /// The mail the test's app wrote, beside its database.
    async fn mailed() -> laravel::Result<Vec<String>> {
        Ok(std::fs::read_dir(crate::support::mail_dir().await?).map_or_else(
            |_| Vec::new(),
            |entries| {
                entries
                    .filter_map(|entry| std::fs::read_to_string(entry.ok()?.path()).ok())
                    .collect()
            },
        ))
    }

    fn salted_hmac(salt: &str, value: &[u8]) -> Vec<u8> {
        let key = Sha256::digest(format!("{salt}{SECRET}").as_bytes());
        let mut mac = Hmac::<Sha256>::new_from_slice(&key).expect("HMAC takes a key of any length");
        mac.update(value);
        mac.finalize().into_bytes().to_vec()
    }

    fn hex(bytes: &[u8]) -> String {
        bytes
            .iter()
            .flat_map(|byte| [byte >> 4, byte & 0x0f])
            .filter_map(|nibble| char::from_digit(u32::from(nibble), 16))
            .collect()
    }

    /// What `django.contrib.sessions` stores for a signed-in user, signed as Django signs it.
    fn session_data(user_id: i64) -> String {
        let auth_hash = hex(&salted_hmac(
            "django.contrib.auth.models.AbstractBaseUser.get_session_auth_hash",
            PASSWORD.as_bytes(),
        ));
        let payload = format!(r#"{{"_auth_user_id":"{user_id}","_auth_user_hash":"{auth_hash}"}}"#);
        let value = format!("{}:1tUZ7a", URL_SAFE_NO_PAD.encode(payload));
        let signature = URL_SAFE_NO_PAD.encode(salted_hmac(
            "django.contrib.sessions.SessionStoresigner",
            value.as_bytes(),
        ));
        format!("{value}:{signature}")
    }

    mod cfp;

    struct Events {
        ours: i64,
        sibling: i64,
        foreign: i64,
    }

    async fn insert_event(sphere_id: i64, slug: &str) -> laravel::Result<i64> {
        let id = db::query!(
            "INSERT INTO event (name, slug, description, start_time, end_time, sphere_id, cover_image, logo,
                   auto_confirm_sessions, use_session_cover_placeholders, use_participants_label,
                   cover_image_original_name, logo_original_name, address, visibility)
             VALUES ({slug}, {slug}, '', '2030-05-01 08:00:00.000000', '2030-05-03 20:00:00.000000', {sphere_id},
                   '', '', FALSE, FALSE, FALSE, '', '', '', 'public')
             RETURNING id"
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    /// Two spheres, a manager of the first signed in, and three events: two in the manager's
    /// sphere and one in the other.
    async fn seed() -> laravel::Result<Events> {
        crate::support::build_schema().await?;
        db::query!(
            "INSERT INTO django_site (id, name, domain) VALUES (1, 'Panel', 'panel.test'), (2, 'Other', 'other.test');
             INSERT INTO sphere (id, name, site_id, allow_facilitator_session_edit, logo, logo_original_name,
                   encounters_policy, event_cover_buttons_at_bottom, visibility, parley_enabled,
                   parley_events_enabled, parley_organizers_enabled, require_session_space)
             VALUES (1, 'Panel', 1, FALSE, '', '', 'disabled', FALSE, 'public', FALSE, FALSE, FALSE, FALSE),
                    (2, 'Other', 2, FALSE, '', '', 'disabled', FALSE, 'public', FALSE, FALSE, FALSE, FALSE);"
        )
        .unprepared()
        .await?;
        db::query!(
            "INSERT INTO \"user\" (id, password, is_superuser, date_joined, email, is_active, is_staff, name, slug,
                   user_type, username, discord_username, avatar_url, claim_token, email_verified,
                   pending_email, age_band, privacy_revision, language, avatar_source, uploaded_avatar)
             VALUES (1, {PASSWORD}, FALSE, '2030-01-01 00:00:00.000000', 'manager@panel.test', TRUE, FALSE, 'Manager',
                   'manager', 'active', 'manager', '', '', '', TRUE, '', '', '00000000000000000000000000000000', 'en', 'gravatar', '')"
        )
        .insert()
        .await?;
        db::query!("INSERT INTO sphere_managers (sphere_id, user_id, role) VALUES (1, 1, 'manager')")
            .insert()
            .await?;
        let data = session_data(1);
        db::query!(
            "INSERT INTO django_session (session_key, session_data, expire_date)
             VALUES ({SESSION_KEY}, {data}, '2999-01-01 00:00:00.000000')"
        )
        .insert()
        .await?;
        Ok(Events {
            ours: insert_event(1, "ours").await?,
            sibling: insert_event(1, "sibling").await?,
            foreign: insert_event(2, "theirs").await?,
        })
    }

    async fn count(sql: &'static str, id: i64) -> laravel::Result<i64> {
        let found = db::default_connection()?.query(sql).bind(id).scalar::<i64>().await?;
        Ok(found.unwrap_or_default())
    }

    #[laravel::test(app = panel_app)]
    async fn panel_root_redirects_to_the_newest_live_event_in_this_sphere(app: Application) -> laravel::Result<()> {
        seed().await?;
        // The two local events start together. The first created wins the tie.
        app.get("/panel/")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/");
        db::query!("UPDATE event SET start_time = '2030-05-02 08:00:00' WHERE slug = 'sibling'")
            .update()
            .await?;
        app.get("/panel/")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/sibling/");
        db::query!("UPDATE event SET deleted_at = '2030-05-03 08:00:00' WHERE sphere_id = 1")
            .update()
            .await?;
        app.get("/panel/")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/events/new/");
        Ok(())
    }

    async fn insert_space(event_id: i64, name: &str) -> laravel::Result<i64> {
        let id = db::query!(
            r#"INSERT INTO space (name, slug, creation_time, modification_time, capacity, "order", event_id,
                   description, location, programme_order, parent_id)
               VALUES ({name}, {name}, '2030-01-01 00:00:00', '2030-01-01 00:00:00', NULL, 0, {event_id},
                   '', '', 0, NULL)
               RETURNING id"#
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    async fn insert_category(event_id: i64, slug: &str) -> laravel::Result<i64> {
        let id = db::query!(
            "INSERT INTO proposal_category (name, slug, max_participants_limit, min_participants_limit, event_id,
                   durations, description, offer_claim_window, promotion_mode, asks_availability)
             VALUES ({slug}, {slug}, 6, 1, {event_id}, '[]', '', CAST('86400000000 microseconds' AS INTERVAL), 'off', FALSE)
             RETURNING id"
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    #[laravel::test(app = panel_app)]
    async fn the_space_copy_form_excludes_the_source_only_from_its_targets(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let hall = insert_space(events.ours, "hall").await?;
        let url = format!("/panel/event/ours/venues/{hall}/do/copy");
        let page = app.get(url.as_str()).cookie("sessionid", SESSION_KEY).await;
        let props = page.assert_inertia();
        assert_eq!(
            props.prop("targets"),
            Some(&serde_json::json!([{"value": events.sibling.to_string(), "label": "sibling"}]))
        );
        assert_eq!(
            props.prop("chrome.events"),
            Some(&serde_json::json!([
                {"id": events.ours, "slug": "ours", "name": "ours"},
                {"id": events.sibling, "slug": "sibling", "name": "sibling"}
            ]))
        );

        let sibling = events.sibling;
        db::query!("UPDATE event SET sphere_id = 2 WHERE id = {sibling}")
            .update()
            .await?;
        app.get(url)
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/venues/");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn a_space_of_another_event_is_not_deleted_or_a_copy_target(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let ours = insert_space(events.ours, "hall").await?;
        let sibling = insert_space(events.sibling, "annex").await?;

        app.post(format!("/panel/event/ours/venues/{sibling}/do/delete"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/venues/");
        let foreign = events.foreign.to_string();
        app.post(format!("/panel/event/ours/venues/{ours}/do/copy"))
            .cookie("sessionid", SESSION_KEY)
            .from(&format!("/panel/event/ours/venues/{ours}/do/copy"))
            .form([("target_event", foreign.as_str())])
            .await
            .assert_redirect_back_with_errors(&["target_event"]);

        let target = events.sibling.to_string();
        app.post(format!("/panel/event/ours/venues/{ours}/do/copy"))
            .cookie("sessionid", SESSION_KEY)
            .form([("target_event", target.as_str())])
            .await
            .assert_redirect_to("/panel/event/ours/venues/");

        let kept = count("SELECT COUNT(*) FROM space WHERE id = $1", sibling).await?;
        assert_eq!(kept, 1, "the other event's space is still there");
        let copied = count("SELECT COUNT(*) FROM space WHERE event_id = $1", events.foreign).await?;
        assert_eq!(copied, 0, "nothing was copied into another sphere's event");
        let allowed = count("SELECT COUNT(*) FROM space WHERE event_id = $1", events.sibling).await?;
        assert_eq!(allowed, 2, "the same sphere's event takes the copy");
        Ok(())
    }

    /// Django's cascade: a category takes its field requirements with it when it goes.
    #[laravel::test(app = panel_app)]
    async fn a_category_with_field_requirements_is_deleted_with_them(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let ours = events.ours;
        let category = insert_category(ours, "rpg").await?;
        let field = db::query!(
            r#"INSERT INTO session_field (name, slug, field_type, "order", event_id, is_multiple, allow_custom,
                   help_text, question, max_length, icon, is_public, show_on_cards)
               VALUES ('Genre', 'genre', 'select', 0, {ours}, FALSE, FALSE, '', 'Genre?', 0, '', TRUE, TRUE)
               RETURNING id"#
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();
        db::query!(
            r#"INSERT INTO session_field_requirement (is_required, category_id, field_id, "order")
               VALUES (TRUE, {category}, {field}, 0)"#
        )
        .insert()
        .await?;

        app.post("/panel/event/ours/cfp/rpg/do/delete")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/cfp/");

        let kept = count("SELECT COUNT(*) FROM proposal_category WHERE id = $1", category).await?;
        assert_eq!(kept, 0, "the category is gone");
        let requirements = count(
            "SELECT COUNT(*) FROM session_field_requirement WHERE category_id = $1",
            category,
        )
        .await?;
        assert_eq!(requirements, 0, "and its requirements with it");
        let fields = count("SELECT COUNT(*) FROM session_field WHERE id = $1", field).await?;
        assert_eq!(fields, 1, "the field itself stays");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn a_category_of_another_event_is_not_deleted(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let sibling = insert_category(events.sibling, "rpg").await?;

        app.post("/panel/event/ours/cfp/rpg/do/delete")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/cfp/");

        let kept = count("SELECT COUNT(*) FROM proposal_category WHERE id = $1", sibling).await?;
        assert_eq!(kept, 1, "the other event's category is still there");
        Ok(())
    }

    async fn insert_track(event_id: i64, slug: &str) -> laravel::Result<i64> {
        let id = db::query!(
            "INSERT INTO track (name, slug, is_public, creation_time, modification_time, event_id)
             VALUES ({slug}, {slug}, TRUE, '2030-01-01 00:00:00', '2030-01-01 00:00:00', {event_id})
             RETURNING id"
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    #[laravel::test(app = panel_app)]
    async fn proposals_put_the_viewers_managed_track_first_and_select_it(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        insert_person(2, "other", "active", None).await?;
        let alpha = insert_track(events.ours, "alpha").await?;
        let zulu = insert_track(events.ours, "zulu").await?;
        let sibling = insert_track(events.sibling, "sibling").await?;
        db::query!("INSERT INTO track_managers (track_id, user_id) VALUES ({alpha}, 2), ({zulu}, 1), ({sibling}, 1)")
            .insert()
            .await?;

        let response = app
            .get("/panel/event/ours/proposals/")
            .cookie("sessionid", SESSION_KEY)
            .await;
        let page = response.assert_inertia();
        assert_eq!(
            page.prop("tracks"),
            Some(&serde_json::json!([
                {"id": zulu, "name": "zulu", "managed": true},
                {"id": alpha, "name": "alpha", "managed": false}
            ]))
        );
        assert_eq!(page.prop("filters.track"), Some(&serde_json::json!(zulu.to_string())));
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn a_track_of_another_event_is_not_changed_or_given_its_spaces(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let sibling = insert_track(events.sibling, "lantern").await?;
        let foreign_space = insert_space(events.sibling, "annex").await?.to_string();

        app.post("/panel/event/ours/tracks/lantern/do/delete")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/tracks/");
        app.post("/panel/event/ours/tracks/lantern/edit/")
            .cookie("sessionid", SESSION_KEY)
            .json(serde_json::json!({ "name": "Renamed", "is_public": "on" }))
            .await
            .assert_redirect_to("/panel/event/ours/tracks/");
        app.post("/panel/event/ours/tracks/create/")
            .cookie("sessionid", SESSION_KEY)
            .json(serde_json::json!({ "name": "Oak", "space_pks": [foreign_space] }))
            .await
            .assert_status(422)
            .assert_json_missing_path("errors.name");

        let kept = count("SELECT COUNT(*) FROM track WHERE id = $1 AND name = 'lantern'", sibling).await?;
        assert_eq!(kept, 1, "the other event's track is still there, unchanged");
        let created = count("SELECT COUNT(*) FROM track WHERE event_id = $1", events.ours).await?;
        assert_eq!(created, 0, "no track was made with another event's space");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn an_announcement_of_another_sphere_is_not_changed_or_deleted(app: Application) -> laravel::Result<()> {
        seed().await?;
        let foreign = db::query!(
            "INSERT INTO announcement (title, content, is_published, creation_time, modification_time, sphere_id)
             VALUES ('Theirs', 'Body', TRUE, '2030-01-01 00:00:00', '2030-01-01 00:00:00', 2)
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();

        app.post(format!("/multiverse/panel/announcements/{foreign}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .json(serde_json::json!({ "title": "Ours now", "content": "Changed", "is_published": "on" }))
            .await
            .assert_redirect_to("/multiverse/panel/announcements/");
        app.post(format!("/multiverse/panel/announcements/{foreign}/do/delete/"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/multiverse/panel/announcements/");

        let kept = count(
            "SELECT COUNT(*) FROM announcement WHERE id = $1 AND title = 'Theirs'",
            foreign,
        )
        .await?;
        assert_eq!(kept, 1, "the other sphere's announcement is still there, unchanged");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn a_bulk_status_change_skips_a_proposal_of_another_event(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let sibling = events.sibling;
        let foreign = db::query!(
            "INSERT INTO session (title, slug, description, creation_time, modification_time, participants_limit,
                 min_age, status, contact_email, duration, cover_image, event_id, ident, cover_image_original_name,
                 facilitator_name, schedule_confirmed, contact_language)
             VALUES ('Theirs', 'theirs', '', '2030-01-01 00:00:00', '2030-01-01 00:00:00', 0, 0, 'pending', '',
                 '', '', {sibling}, 'theirs', '', '', FALSE, 'en')
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();

        app.post("/panel/event/ours/proposals/do/bulk-status")
            .cookie("sessionid", SESSION_KEY)
            .json(serde_json::json!({ "action": "reject", "proposal_ids": [foreign] }))
            .await
            .assert_redirect_to("/panel/event/ours/proposals/");

        let pending = count(
            "SELECT COUNT(*) FROM session WHERE id = $1 AND status = 'pending'",
            foreign,
        )
        .await?;
        assert_eq!(pending, 1, "the other event's proposal keeps its status");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn a_published_announcement_rings_the_spheres_subscribers_once_committed(
        app: Application,
    ) -> laravel::Result<()> {
        seed().await?;
        db::query!(
            "INSERT INTO notification_subscription (muted, source, creation_time, sphere_id, user_id)
             VALUES (FALSE, 'visit', '2030-01-01 00:00:00', 1, 1)"
        )
        .insert()
        .await?;

        app.post("/multiverse/panel/announcements/create/")
            .cookie("sessionid", SESSION_KEY)
            .json(serde_json::json!({ "title": "Doors open at nine", "content": "Bring dice.", "is_published": "on" }))
            .await
            .assert_redirect_to("/multiverse/panel/announcements/");
        let queued = count(
            "SELECT COUNT(*) FROM rust_job WHERE kind = 'announcement_fanout' AND $1 = 1",
            1,
        )
        .await?;
        assert_eq!(queued, 1, "the write queued its fanout");
        assert_eq!(
            count("SELECT COUNT(*) FROM notification WHERE recipient_id = $1", 1).await?,
            0,
            "nobody is rung yet"
        );

        app::jobs::run_due("test", laravel::now().timestamp()).await?;

        let rung = count(
            "SELECT COUNT(*) FROM notification WHERE recipient_id = $1 AND kind = 'announcement' AND title = 'Doors open at nine'",
            1,
        )
        .await?;
        assert_eq!(rung, 1, "the job rang the subscriber");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn switching_a_spheres_chat_off_queues_its_revocation_and_keeping_it_off_does_not(
        app: Application,
    ) -> laravel::Result<()> {
        seed().await?;
        db::query!("UPDATE sphere SET parley_enabled = TRUE, parley_events_enabled = TRUE WHERE id = 1")
            .update()
            .await?;
        let keeps_events_only = serde_json::json!({ "encounters_policy": "managers", "parley_enabled": "on" });

        app.post("/multiverse/panel/")
            .cookie("sessionid", SESSION_KEY)
            .json(keeps_events_only.clone())
            .await
            .assert_redirect_to("/multiverse/panel/");
        let payload = db::query!("SELECT payload FROM rust_job WHERE kind = 'parley_revocation'")
            .scalar::<String>()
            .await?
            .unwrap_or_default();
        let job: app::jobs::Job =
            serde_json::from_str(&payload).map_err(|error| laravel::Error::msg(error.to_string()))?;
        assert_eq!(
            job,
            app::jobs::Job::ParleyRevocation {
                sphere_id: 1,
                subject: "*".to_owned()
            },
            "closing the events' chats takes back every pass on the sphere"
        );

        app::jobs::run_due("test", laravel::now().timestamp()).await?;
        app.post("/multiverse/panel/")
            .cookie("sessionid", SESSION_KEY)
            .json(keeps_events_only)
            .await
            .assert_redirect_to("/multiverse/panel/");
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM rust_job WHERE kind = 'parley_revocation' AND $1 = 1",
                1
            )
            .await?,
            0,
            "the unconfigured Worker's revocation was skipped, and a save that closes nothing queues none"
        );
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn an_accepted_proposal_mails_its_presenter_from_a_job(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let ours = events.ours;
        let proposal = db::query!(
            "INSERT INTO session (title, slug, description, creation_time, modification_time, participants_limit,
                 min_age, status, contact_email, duration, cover_image, event_id, ident, cover_image_original_name,
                 facilitator_name, schedule_confirmed, contact_language, presenter_id)
             VALUES ('Dragon hunt', 'dragon-hunt', '', '2030-01-01 00:00:00', '2030-01-01 00:00:00', 0, 0, 'pending',
                 '', '', '', {ours}, 'dragon-hunt', '', '', FALSE, 'en', 1)
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();

        app.post("/panel/event/ours/proposals/do/bulk-status")
            .cookie("sessionid", SESSION_KEY)
            .json(serde_json::json!({ "action": "accept", "proposal_ids": [proposal] }))
            .await
            .assert_redirect_to("/panel/event/ours/proposals/");
        assert_eq!(
            count("SELECT COUNT(*) FROM rust_job WHERE kind = 'mail' AND $1 = 1", 1).await?,
            1,
            "the acceptance queued one mail"
        );
        assert!(mailed().await?.is_empty(), "and sent nothing yet");

        app::jobs::run_due("test", laravel::now().timestamp()).await?;

        let mails = mailed().await?;
        assert_eq!(mails.len(), 1, "the job sent it");
        assert!(
            mails
                .iter()
                .all(|mail| mail.contains("To: manager@panel.test") && mail.contains("Accepted: Dragon hunt")),
            "to the presenter, about their session"
        );
        Ok(())
    }

    async fn insert_facilitator(event_id: i64, slug: &str) -> laravel::Result<i64> {
        let id = db::query!(
            "INSERT INTO facilitator (display_name, slug, event_id, accreditation_type, internal_comment, ident,
                 is_collective)
             VALUES ({slug}, {slug}, {event_id}, 'none', '', {slug}, FALSE)
             RETURNING id"
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    #[laravel::test(app = panel_app)]
    async fn the_merge_page_searches_facilitators_by_name(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        insert_facilitator(events.ours, "ada").await?;

        app.get("/panel/event/ours/facilitators/merge/?q=ad")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_successful();
        Ok(())
    }

    /// Django's merge: the one guild the absorbed rows agree on moves to the target, and the
    /// change log names who was absorbed.
    #[laravel::test(app = panel_app)]
    async fn a_merge_keeps_the_guild_and_leaves_a_trail(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let ada = insert_facilitator(events.ours, "ada").await?;
        let bea = insert_facilitator(events.ours, "bea").await?;
        let guild = db::query!(
            "INSERT INTO guild (name, slug, logo, creation_time, modification_time, sphere_id, logo_original_name)
             VALUES ('Home', 'home', '', '2030-01-01 00:00:00', '2030-01-01 00:00:00', 1, '')
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();
        db::query!("UPDATE facilitator SET guild_id = {guild} WHERE id = {bea}")
            .update()
            .await?;

        app.post("/panel/event/ours/facilitators/merge/")
            .cookie("sessionid", SESSION_KEY)
            .json(serde_json::json!({
                "facilitator_slugs": ["ada", "bea"],
                "target_slug": "ada",
                "display_name": "Ada Lovelace",
                "accreditation_type": "none",
                "keep": {},
            }))
            .await
            .assert_redirect();

        assert_eq!(
            count("SELECT COUNT(*) FROM facilitator WHERE id = $1", bea).await?,
            0,
            "the source is gone"
        );
        assert_eq!(
            count("SELECT guild_id FROM facilitator WHERE id = $1", ada).await?,
            guild,
            "the target took the guild the source held"
        );
        let trail = db::default_connection()?
            .query("SELECT CAST(changes AS TEXT) FROM facilitator_change_log WHERE facilitator_id = $1")
            .bind(ada)
            .scalar::<String>()
            .await?
            .unwrap_or_default();
        let trail: serde_json::Value = serde_json::from_str(&trail).unwrap_or_default();
        assert_eq!(
            trail,
            serde_json::json!([
                {"field": "merged_from", "field_id": null, "old": "bea", "new": ""},
                {"field": "display_name", "field_id": null, "old": "ada", "new": "Ada Lovelace"},
            ]),
            "the change log says who was absorbed and what changed"
        );
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn a_facilitator_of_another_event_is_not_merged(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        insert_facilitator(events.ours, "ada").await?;
        insert_facilitator(events.sibling, "bea").await?;

        app.post("/panel/event/ours/facilitators/merge/")
            .cookie("sessionid", SESSION_KEY)
            .json(serde_json::json!({
                "facilitator_slugs": ["ada", "bea"],
                "target_slug": "ada",
                "display_name": "Ada",
                "accreditation_type": "none",
                "keep": {},
            }))
            .await
            .assert_status(404);

        let left = count(
            "SELECT COUNT(*) FROM facilitator WHERE id > $1 AND slug IN ('ada', 'bea')",
            0,
        )
        .await?;
        assert_eq!(left, 2, "neither facilitator was merged away");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn a_personal_data_field_of_another_event_is_not_deleted(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let sibling = events.sibling;
        let field = db::query!(
            r#"INSERT INTO personal_data_field (name, slug, "order", event_id, field_type, is_multiple, allow_custom,
                   help_text, question, max_length, is_public, is_required)
               VALUES ('Pronouns', 'pronouns', 0, {sibling}, 'text', FALSE, FALSE, '', 'Pronouns?', 0, FALSE, FALSE)
               RETURNING id"#
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();

        app.post("/panel/event/ours/cfp/personal-data/pronouns/do/delete")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/cfp/personal-data/");

        let kept = count("SELECT COUNT(*) FROM personal_data_field WHERE id = $1", field).await?;
        assert_eq!(kept, 1, "the other event's field is still there");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn a_session_field_never_requires_another_events_category(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let sibling = insert_category(events.sibling, "rpg").await?;
        let named = format!("category_{sibling}");

        app.post("/panel/event/ours/cfp/session-fields/create/")
            .cookie("sessionid", SESSION_KEY)
            .form([
                ("name", "Genre"),
                ("question", "Which genre?"),
                ("field_type", "text"),
                (named.as_str(), "required"),
            ])
            .await
            .assert_redirect_to("/panel/event/ours/cfp/session-fields/");

        let created = count("SELECT COUNT(*) FROM session_field WHERE event_id = $1", events.ours).await?;
        assert_eq!(created, 1, "the field was created in the event the URL names");
        let required = count(
            "SELECT COUNT(*) FROM session_field_requirement WHERE category_id = $1",
            sibling,
        )
        .await?;
        assert_eq!(required, 0, "the other event's category asks for nothing new");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn an_availability_window_of_another_event_is_not_changed(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let sibling = events.sibling;
        let slot = db::query!(
            "INSERT INTO time_slot (start_time, end_time, event_id)
             VALUES ('2030-05-01 08:00:00.000000', '2030-05-01 12:00:00.000000', {sibling})
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();

        app.post(format!("/panel/event/ours/settings/availability/{slot}/do/delete"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/settings/availability/");
        app.post(format!("/panel/event/ours/settings/availability/{slot}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .form([("date", "2030-05-02"), ("start_time", "10:00"), ("end_time", "11:00")])
            .await
            .assert_redirect_to("/panel/event/ours/settings/availability/");

        let kept = count(
            "SELECT COUNT(*) FROM time_slot WHERE id = $1 AND start_time = '2030-05-01 08:00:00.000000'",
            slot,
        )
        .await?;
        assert_eq!(kept, 1, "the other event's window is unchanged");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn proposal_settings_of_another_spheres_event_are_not_saved(app: Application) -> laravel::Result<()> {
        let events = seed().await?;

        app.post("/panel/event/theirs/settings/proposals/")
            .cookie("sessionid", SESSION_KEY)
            .form([
                ("proposal_description", "Ours now"),
                ("allow_anonymous_proposals", "on"),
            ])
            .await
            .assert_redirect_to("/panel/");

        let saved = count(
            "SELECT COUNT(*) FROM event_proposal_settings WHERE event_id = $1",
            events.foreign,
        )
        .await?;
        assert_eq!(saved, 0, "another sphere's event has no proposal settings");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn a_new_event_is_not_based_on_another_spheres_event(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        insert_space(events.foreign, "secret").await?;
        let foreign = events.foreign.to_string();

        app.post("/panel/events/new/")
            .cookie("sessionid", SESSION_KEY)
            .from("/panel/events/new/")
            .form([
                ("name", "Copycat"),
                ("start_time", "2030-06-01T10:00"),
                ("end_time", "2030-06-02T18:00"),
                ("based_on", foreign.as_str()),
            ])
            .await
            .assert_redirect_back_with_errors(&["based_on"]);

        let created = count("SELECT COUNT(*) FROM event WHERE sphere_id = $1", 1).await?;
        assert_eq!(created, 2, "no event was created");
        let copied = count(
            "SELECT COUNT(*) FROM space WHERE name = 'secret' AND event_id <> $1",
            events.foreign,
        )
        .await?;
        assert_eq!(copied, 0, "no venue left the other sphere");
        Ok(())
    }

    /// A required select field with one option, asked by `category` of `event`.
    async fn insert_required_select(event: i64, category: i64) -> laravel::Result<i64> {
        let field = db::query!(
            r#"INSERT INTO session_field (name, slug, field_type, "order", event_id, is_multiple, allow_custom,
                   help_text, question, max_length, icon, is_public, show_on_cards)
               VALUES ('Genre', 'genre', 'select', 0, {event}, FALSE, FALSE, '', 'Genre?', 0, '', TRUE, TRUE)
               RETURNING id"#
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();
        db::query!(
            r#"INSERT INTO session_field_option (label, value, "order", field_id) VALUES ('Horror', 'Horror', 0, {field})"#
        )
        .statement()
        .await?;
        db::query!(
            r#"INSERT INTO session_field_requirement (is_required, category_id, field_id, "order")
               VALUES (TRUE, {category}, {field}, 0)"#
        )
        .statement()
        .await?;
        Ok(field)
    }

    #[laravel::test(app = panel_app)]
    async fn proposal_filters_match_decoded_answers_and_keep_list_order(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let category = insert_category(events.ours, "rpg").await?;
        let field = insert_required_select(events.ours, category).await?;
        let first = insert_accepted_session(events.ours, "first").await?;
        let other = insert_accepted_session(events.ours, "other").await?;
        let last = insert_accepted_session(events.ours, "last").await?;
        insert_accepted_session(events.ours, "missing").await?;
        db::query!(
            r#"INSERT INTO session_field_value (creation_time, modification_time, field_id, session_id, value)
               VALUES ('2030-01-01', '2030-01-01', {field}, {last}, '"Horror"'),
                      ('2030-01-01', '2030-01-01', {field}, {first}, '"\u0048orror"'),
                      ('2030-01-01', '2030-01-01', {field}, {other}, '"horror"')"#
        )
        .statement()
        .await?;

        let page = app
            .get(format!("/panel/event/ours/proposals/?status=all&field_{field}=Horror"))
            .cookie("sessionid", SESSION_KEY)
            .await;
        let proposals = page.assert_inertia().prop("proposals").cloned().unwrap_or_default();
        let ids: Vec<_> = proposals
            .as_array()
            .into_iter()
            .flatten()
            .map(|row| row["id"].as_i64())
            .collect();
        assert_eq!(ids, [Some(last), Some(first)]);

        let empty = app
            .get(format!(
                "/panel/event/ours/proposals/?status=pending&field_{field}=Horror"
            ))
            .cookie("sessionid", SESSION_KEY)
            .await;
        let inertia = empty.assert_inertia();
        assert_eq!(inertia.prop("proposals"), Some(&serde_json::json!([])));
        let fields = inertia.prop("sessionFields").cloned().unwrap_or_default();
        assert_eq!(fields[0]["value"], "Horror", "an empty list keeps the chosen filter");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn proposal_filters_keep_empty_fields_and_ordered_options(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let genre = insert_public_field(events.ours, "genre", false).await?;
        let mood = insert_public_field(events.ours, "mood", false).await?;
        insert_public_field(events.ours, "notes", false).await?;
        let other = insert_public_field(events.sibling, "genre", false).await?;
        db::query!("UPDATE session_field SET field_type = 'select' WHERE id IN ({genre}, {mood}, {other})")
            .update()
            .await?;
        db::query!(
            r#"INSERT INTO session_field_option (label, value, "order", field_id)
               VALUES ('Adventure', 'a', 1, {genre}), ('Blank', '', 0, {genre}), ('Other', 'x', 0, {other})"#
        )
        .insert()
        .await?;

        let page = app
            .get(format!("/panel/event/ours/proposals/?field_{genre}=a"))
            .cookie("sessionid", SESSION_KEY)
            .await;
        assert_eq!(
            page.assert_inertia().prop("sessionFields"),
            Some(&serde_json::json!([
                {"id": genre, "name": "genre", "value": "a", "options": [
                    {"label": "Blank", "value": ""}, {"label": "Adventure", "value": "a"}
                ]},
                {"id": mood, "name": "mood", "value": "", "options": []}
            ]))
        );
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn proposal_filters_require_every_selected_answer_in_this_event(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let genre = insert_public_field(events.ours, "genre", false).await?;
        let mood = insert_public_field(events.ours, "mood", false).await?;
        let other = insert_public_field(events.sibling, "genre", false).await?;
        db::query!("UPDATE session_field SET field_type = 'select' WHERE id IN ({genre}, {mood}, {other})")
            .update()
            .await?;
        let both = insert_accepted_session(events.ours, "both").await?;
        let wrong = insert_accepted_session(events.ours, "wrong").await?;
        let missing = insert_accepted_session(events.ours, "missing").await?;
        db::query!(
            r#"INSERT INTO session_field_value (session_id, field_id, value, creation_time, modification_time)
               VALUES ({both}, {genre}, '"ba\u015b\u0144"', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
                      ({both}, {mood}, '"fun"', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
                      ({wrong}, {genre}, '"baśń"', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
                      ({wrong}, {mood}, '"dark"', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
                      ({missing}, {mood}, '"fun"', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"#
        )
        .insert()
        .await?;
        let page = app
            .get(format!("/panel/event/ours/proposals/?status=accepted&field_{genre}=ba%C5%9B%C5%84&field_{mood}=fun&field_{other}=x"))
            .cookie("sessionid", SESSION_KEY)
            .await;
        let props = page.assert_inertia();
        let proposals = props.prop("proposals").and_then(serde_json::Value::as_array).unwrap();
        assert_eq!(proposals.len(), 1);
        assert_eq!(proposals[0]["id"], both);
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn a_new_event_copies_the_setup_of_the_event_it_is_based_on(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let source = events.sibling;
        let hall = insert_space(source, "hall").await?;
        db::query!(
            r#"INSERT INTO space (name, slug, creation_time, modification_time, capacity, "order", event_id,
                   description, location, programme_order, parent_id)
               VALUES ('stage', 'stage', '2030-01-01 00:00:00', '2030-01-01 00:00:00', 40, 0, {source},
                   '', '', 1, {hall})"#
        )
        .insert()
        .await?;
        let category = insert_category(source, "rpg").await?;
        insert_required_select(source, category).await?;
        db::query!(
            "INSERT INTO time_slot (start_time, end_time, event_id)
             VALUES ('2030-05-01 10:00:00.000000', '2030-05-01 12:00:00.000000', {source})"
        )
        .insert()
        .await?;
        let source_id = source.to_string();

        app.post("/panel/events/new/")
            .cookie("sessionid", SESSION_KEY)
            .form([
                ("name", "Sequel"),
                ("start_time", "2030-06-01T10:00"),
                ("end_time", "2030-06-03T22:00"),
                ("based_on", source_id.as_str()),
            ])
            .await
            .assert_redirect_to("/panel/event/sequel/");

        let sequel = db::query!("SELECT id FROM event WHERE slug = 'sequel'")
            .scalar::<i64>()
            .await?
            .unwrap_or_default();
        let nested = count(
            "SELECT COUNT(*) FROM space c JOIN space p ON p.id = c.parent_id WHERE c.event_id = $1",
            sequel,
        )
        .await?;
        assert_eq!(nested, 1, "the venue tree keeps its shape");
        let required = count(
            "SELECT COUNT(*) FROM session_field_requirement r JOIN proposal_category c ON c.id = r.category_id
             JOIN session_field f ON f.id = r.field_id AND f.event_id = c.event_id WHERE c.event_id = $1",
            sequel,
        )
        .await?;
        assert_eq!(required, 1, "the category asks for the copied field");
        let options = count(
            "SELECT COUNT(*) FROM session_field_option o JOIN session_field f ON f.id = o.field_id WHERE f.event_id = $1",
            sequel,
        )
        .await?;
        assert_eq!(options, 1, "the field keeps its option");
        // NOTE: the source starts on 1 May 08:00 UTC and the sequel at 10:00 in Warsaw on
        // 1 June, 08:00 UTC, so every date moves by 31 days.
        let moved = count(
            "SELECT COUNT(*) FROM time_slot WHERE event_id = $1
               AND start_time = '2030-06-01 10:00:00' AND end_time = '2030-06-01 12:00:00'",
            sequel,
        )
        .await?;
        assert_eq!(moved, 1, "the availability window moves with the start");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn a_new_event_from_scratch_gets_its_main_room(app: Application) -> laravel::Result<()> {
        seed().await?;

        app.post("/panel/events/new/")
            .cookie("sessionid", SESSION_KEY)
            .form([
                ("name", "Fresh"),
                ("start_time", "2030-06-01T10:00"),
                ("end_time", "2030-06-03T22:00"),
                ("based_on", ""),
            ])
            .await
            .assert_redirect_to("/panel/event/fresh/");

        let rooms = db::query!("SELECT COUNT(*) FROM space s JOIN event e ON e.id = s.event_id WHERE e.slug = 'fresh'")
            .scalar::<i64>()
            .await?
            .unwrap_or_default();
        assert_eq!(rooms, 1, "an event without a source still has a room");
        Ok(())
    }

    async fn insert_accepted_session(event_id: i64, slug: &str) -> laravel::Result<i64> {
        let id = db::query!(
            "INSERT INTO session (title, slug, description, creation_time, modification_time, participants_limit,
                 min_age, status, contact_email, duration, cover_image, event_id, ident, cover_image_original_name,
                 facilitator_name, schedule_confirmed, contact_language)
             VALUES ({slug}, {slug}, '', '2030-01-01 00:00:00', '2030-01-01 00:00:00', 0, 0, 'accepted', '',
                 '', '', {event_id}, {slug}, '', '', FALSE, 'en')
             RETURNING id"
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    async fn place(session_id: i64, space_id: i64) -> laravel::Result<()> {
        db::query!(
            "INSERT INTO agenda_item (session_id, space_id, start_time, end_time)
             VALUES ({session_id}, {space_id}, '2030-05-01 10:00:00.000000', '2030-05-01 11:00:00.000000')"
        )
        .insert()
        .await?;
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn venue_siblings_keep_their_order_and_only_occupied_branches_block_deletion(
        app: Application,
    ) -> laravel::Result<()> {
        let events = seed().await?;
        let hall = insert_space(events.ours, "hall").await?;
        let wing = insert_space(events.ours, "wing").await?;
        let room = insert_space(events.ours, "room").await?;
        let annex = insert_space(events.ours, "annex").await?;
        insert_space(events.ours, "lobby").await?;
        insert_space(events.sibling, "other").await?;
        for (child, parent) in [(wing, hall), (room, wing), (annex, hall)] {
            db::query!("UPDATE space SET parent_id = {parent} WHERE id = {child}")
                .update()
                .await?;
        }
        place(insert_accepted_session(events.ours, "nested").await?, room).await?;

        let page = app
            .get("/panel/event/ours/venues/")
            .cookie("sessionid", SESSION_KEY)
            .await;
        let tree = page.assert_inertia().prop("tree").cloned().unwrap_or_default();
        assert_eq!(tree.as_array().map(Vec::len), Some(2));
        let hall_node = &tree[0];
        assert_eq!(hall_node["name"], "hall");
        assert_eq!(hall_node["undeletable"], true);
        assert_eq!(hall_node["acceptsChildren"], true);
        assert_eq!(tree[1]["name"], "lobby");
        assert_eq!(tree[1]["undeletable"], false);
        let annex_node = &hall_node["children"][0];
        assert_eq!(annex_node["name"], "annex");
        assert_eq!(annex_node["undeletable"], false);
        let wing_node = &hall_node["children"][1];
        assert_eq!(wing_node["name"], "wing");
        assert_eq!(wing_node["undeletable"], true);
        assert_eq!(wing_node["acceptsChildren"], true);
        let room_node = &wing_node["children"][0];
        assert_eq!(room_node["name"], "room");
        assert_eq!(room_node["undeletable"], true);
        assert_eq!(room_node["acceptsChildren"], false);
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn the_public_schedule_keeps_each_room_path_inside_its_event(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        db::query!("UPDATE event SET publication_time = '2020-01-01 00:00:00' WHERE slug = 'ours'")
            .update()
            .await?;
        let hall = insert_space(events.ours, "hall").await?;
        let wing = insert_space(events.ours, "wing").await?;
        let room = insert_space(events.ours, "room").await?;
        let other = insert_space(events.ours, "other").await?;
        let foreign = insert_space(events.sibling, "secret").await?;
        for (child, parent) in [(wing, hall), (room, wing), (other, foreign)] {
            db::query!("UPDATE space SET parent_id = {parent} WHERE id = {child}")
                .update()
                .await?;
        }
        place(insert_accepted_session(events.ours, "nested").await?, room).await?;
        place(insert_accepted_session(events.ours, "isolated").await?, other).await?;

        let page = app.get("/event/ours/").await;
        let sessions = page.assert_inertia().prop("sessions").cloned().unwrap_or_default();
        let mut paths: Vec<_> = sessions
            .as_array()
            .into_iter()
            .flatten()
            .map(|session| (session["path"].as_str(), session["venueName"].as_str()))
            .collect();
        paths.sort_unstable();
        assert_eq!(
            paths,
            [(Some("hall > wing > room"), Some("wing")), (Some("other"), Some(""))],
            "the nested room keeps its ancestors and a foreign parent supplies no name"
        );
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn the_occupancy_map_keeps_empty_rooms_and_counts_only_active_placements(
        app: Application,
    ) -> laravel::Result<()> {
        let events = seed().await?;
        let quiet = insert_space(events.ours, "quiet").await?;
        let busy = insert_space(events.ours, "busy").await?;
        insert_space(events.ours, "empty").await?;
        insert_space(events.sibling, "elsewhere").await?;
        place(insert_accepted_session(events.ours, "one").await?, quiet).await?;
        place(insert_accepted_session(events.ours, "two").await?, busy).await?;
        place(insert_accepted_session(events.ours, "three").await?, busy).await?;

        let response = app
            .get("/panel/event/ours/timetable/overview/")
            .cookie("sessionid", SESSION_KEY)
            .await;
        response.assert_ok();
        let page = response.assert_inertia();
        assert_eq!(
            page.prop("roomNames"),
            Some(&serde_json::json!(["busy", "empty", "quiet"]))
        );
        let days = page.prop("days").expect("occupancy days");
        let empty = serde_json::json!(["empty", "empty", "empty"]);
        assert_eq!(days[0]["rows"][1]["cells"], empty);
        assert_eq!(
            days[0]["rows"][2]["cells"],
            serde_json::json!(["conflict", "empty", "scheduled"])
        );
        assert_eq!(days[0]["rows"][3]["cells"], empty, "placements end at this boundary");
        assert_eq!(days[1]["rows"][2]["cells"], empty);
        Ok(())
    }

    fn placement(session: i64, space: i64) -> [(&'static str, String); 4] {
        [
            ("session_pk", session.to_string()),
            ("space_pk", space.to_string()),
            ("start_time", "2030-05-01T12:00:00Z".to_owned()),
            ("end_time", "2030-05-01T13:00:00Z".to_owned()),
        ]
    }

    #[laravel::test(app = panel_app)]
    async fn an_empty_track_has_no_conflicts_even_when_other_sessions_overlap(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let empty = insert_track(events.ours, "empty").await?;
        let busy = insert_track(events.ours, "busy").await?;
        let room = insert_space(events.ours, "hall").await?;
        for slug in ["first", "second"] {
            let session = insert_accepted_session(events.ours, slug).await?;
            place(session, room).await?;
            db::query!("INSERT INTO session_tracks (session_id, track_id) VALUES ({session}, {busy})")
                .insert()
                .await?;
        }
        for (track, count) in [(empty, 0), (busy, 1)] {
            app.get(format!("/panel/event/ours/timetable/parts/conflicts/?track={track}"))
                .cookie("sessionid", SESSION_KEY)
                .await
                .assert_ok()
                .assert_json_count(count);
        }
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn the_timetable_places_only_this_events_sessions_in_its_rooms(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let ours = insert_accepted_session(events.ours, "ours").await?;
        let room = insert_space(events.ours, "hall").await?;
        let theirs = insert_accepted_session(events.sibling, "theirs").await?;
        let their_room = insert_space(events.sibling, "annex").await?;

        for (session, space) in [(theirs, room), (ours, their_room)] {
            app.post("/panel/event/ours/timetable/do/assign/")
                .cookie("sessionid", SESSION_KEY)
                .form(placement(session, space))
                .await
                .assert_status(422);
        }
        let stray_session = count("SELECT COUNT(*) FROM agenda_item WHERE session_id = $1", theirs).await?;
        assert_eq!(stray_session, 0, "another event's session was not placed");
        let stray_room = count("SELECT COUNT(*) FROM agenda_item WHERE space_id = $1", their_room).await?;
        assert_eq!(stray_room, 0, "nothing was placed in another event's room");

        app.post("/panel/event/ours/timetable/do/assign/")
            .cookie("sessionid", SESSION_KEY)
            .form(placement(ours, room))
            .await
            .assert_status(204);
        let placed = count("SELECT COUNT(*) FROM agenda_item WHERE session_id = $1", ours).await?;
        assert_eq!(placed, 1, "this event's session lands in this event's room");
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM session WHERE id = $1 AND modification_time <> creation_time",
                ours
            )
            .await?,
            1
        );
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn the_timetable_leaves_another_events_placement_alone(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let theirs = insert_accepted_session(events.sibling, "theirs").await?;
        let their_room = insert_space(events.sibling, "annex").await?;
        place(theirs, their_room).await?;
        let session = theirs.to_string();

        app.post("/panel/event/ours/timetable/do/confirm/")
            .cookie("sessionid", SESSION_KEY)
            .form([("session_pk", session.as_str()), ("confirmed", "true")])
            .await
            .assert_status(422);
        app.post("/panel/event/ours/timetable/do/unassign/")
            .cookie("sessionid", SESSION_KEY)
            .form([("session_pk", session.as_str())])
            .await
            .assert_status(422);
        app.get(format!("/panel/event/ours/timetable/parts/session/{theirs}/"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_status(404);

        let kept = count(
            "SELECT COUNT(*) FROM agenda_item a JOIN session s ON s.id = a.session_id
              WHERE a.session_id = $1 AND s.schedule_confirmed = FALSE",
            theirs,
        )
        .await?;
        assert_eq!(kept, 1, "the other event's session stays placed and unconfirmed");
        let logged = count("SELECT COUNT(*) FROM schedule_change_log WHERE session_id = $1", theirs).await?;
        assert_eq!(logged, 0, "no change was logged against it");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn a_grid_refresh_can_include_the_same_conflicts_as_the_separate_panel(
        app: Application,
    ) -> laravel::Result<()> {
        let events = seed().await?;
        let empty = insert_track(events.ours, "empty").await?;
        let foreign = insert_track(events.sibling, "foreign").await?;
        let room = insert_space(events.ours, "hall").await?;
        for slug in ["first", "second"] {
            place(insert_accepted_session(events.ours, slug).await?, room).await?;
        }
        let base = "/panel/event/ours/timetable/parts";
        for (search, count) in [(String::new(), 1), (format!("track={empty}"), 0)] {
            let grid = app
                .get(format!("{base}/grid/?{search}"))
                .cookie("sessionid", SESSION_KEY)
                .await;
            grid.assert_ok().assert_json_missing_path("conflicts");
            let conflicts = app
                .get(format!("{base}/conflicts/?{search}"))
                .cookie("sessionid", SESSION_KEY)
                .await;
            conflicts.assert_ok().assert_json_count(count);
            let mut expected = grid.json();
            expected["conflicts"] = conflicts.json();
            app.get(format!("{base}/grid/?include_conflicts=1&{search}"))
                .cookie("sessionid", SESSION_KEY)
                .await
                .assert_ok()
                .assert_exact_json(expected);
        }
        app.get(format!("{base}/grid/?include_conflicts=1&track={foreign}"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_status(404);
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn the_activity_log_reverts_only_this_events_changes(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let theirs = insert_accepted_session(events.sibling, "theirs").await?;
        let their_room = insert_space(events.sibling, "annex").await?;
        place(theirs, their_room).await?;
        let sibling = events.sibling;
        let log = db::query!(
            "INSERT INTO schedule_change_log (action, new_start_time, new_end_time, creation_time, event_id,
                 new_space_id, session_id, important)
             VALUES ('assign', '2030-05-01 10:00:00.000000', '2030-05-01 11:00:00.000000', '2030-01-01 00:00:00',
                 {sibling}, {their_room}, {theirs}, FALSE)
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default()
        .to_string();

        app.post("/panel/event/ours/timetable/do/revert/")
            .cookie("sessionid", SESSION_KEY)
            .form([("log_pk", log.as_str())])
            .await
            .assert_status(422);

        let kept = count("SELECT COUNT(*) FROM agenda_item WHERE session_id = $1", theirs).await?;
        assert_eq!(kept, 1, "the other event's placement was not undone");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn reordering_siblings_keeps_the_last_position_and_skips_unrelated_spaces(
        app: Application,
    ) -> laravel::Result<()> {
        let events = seed().await?;
        let first = insert_space(events.ours, "first").await?;
        let second = insert_space(events.ours, "second").await?;
        let child = insert_space(events.ours, "child").await?;
        let theirs = insert_space(events.sibling, "theirs").await?;
        db::query!("UPDATE space SET parent_id = {first} WHERE id = {child}")
            .update()
            .await?;

        let mut ids = vec![first, child, second, theirs];
        ids.extend([first; 100]);
        app.post("/panel/event/ours/venues/do/reorder")
            .cookie("sessionid", SESSION_KEY)
            .json(serde_json::json!({ "space_ids": ids }))
            .await
            .assert_status(200);
        let position = r#"SELECT "order" FROM space WHERE id = $1"#;
        assert_eq!(
            count(position, first).await?,
            103,
            "the repeated id takes its last position, even across batches"
        );
        assert_eq!(
            count(position, second).await?,
            2,
            "skipped ids still count toward the position"
        );
        assert_eq!(count(position, child).await?, 0, "another parent's child stays put");
        assert_eq!(count(position, theirs).await?, 0, "another event's space stays put");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn the_programme_order_takes_only_this_events_scheduled_rooms(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let first = insert_space(events.ours, "first").await?;
        let second = insert_space(events.ours, "second").await?;
        let spare = insert_space(events.ours, "unused").await?;
        place(insert_accepted_session(events.ours, "early").await?, first).await?;
        place(insert_accepted_session(events.ours, "late").await?, second).await?;
        let theirs = insert_space(events.sibling, "annex").await?;
        place(insert_accepted_session(events.sibling, "theirs").await?, theirs).await?;

        app.post("/panel/event/ours/venues/do/reorder-programme")
            .cookie("sessionid", SESSION_KEY)
            .json(serde_json::json!({ "space_ids": [theirs, second, first] }))
            .await
            .assert_status(400);
        let untouched = count(
            "SELECT COUNT(*) FROM space WHERE id = $1 AND programme_order = 0",
            theirs,
        )
        .await?;
        assert_eq!(untouched, 1, "another event's room keeps its programme order");

        app.post("/panel/event/ours/venues/do/reorder-programme")
            .cookie("sessionid", SESSION_KEY)
            .json(serde_json::json!({ "space_ids": [second, first] }))
            .await
            .assert_status(200);
        let moved = count("SELECT programme_order FROM space WHERE id = $1", first).await?;
        assert_eq!(moved, 1, "the first room now comes second");
        let after = count("SELECT programme_order FROM space WHERE id = $1", spare).await?;
        assert_eq!(after, 2, "unscheduled rooms follow the scheduled rooms");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn a_bulk_facilitator_action_skips_another_events_facilitator(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let ours = insert_facilitator(events.ours, "rowan").await?;
        let theirs = insert_facilitator(events.sibling, "ash").await?;

        for action in ["mark-guest", "delete"] {
            app.post("/panel/event/ours/facilitators/do/bulk-action")
                .cookie("sessionid", SESSION_KEY)
                .json(serde_json::json!({ "action": action, "facilitator_slugs": ["rowan", "ash"] }))
                .await
                .assert_redirect_to("/panel/event/ours/facilitators/");
        }

        let untouched = count(
            "SELECT COUNT(*) FROM facilitator WHERE id = $1 AND accreditation_type = 'none' AND deleted_at IS NULL",
            theirs,
        )
        .await?;
        assert_eq!(
            untouched, 1,
            "the other event's facilitator is neither a guest nor deleted"
        );
        let handled = count(
            "SELECT COUNT(*) FROM facilitator WHERE id = $1 AND accreditation_type = 'guest' AND deleted_at IS NOT NULL",
            ours,
        )
        .await?;
        assert_eq!(
            handled, 1,
            "this event's facilitator became a guest, then went to the bin"
        );
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn a_new_facilitator_answers_only_this_events_personal_questions(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        for (event_id, name) in [(events.ours, "Shirt"), (events.sibling, "Diet")] {
            db::query!(
                "INSERT INTO personal_data_field (name, slug, \"order\", event_id, field_type, is_multiple, allow_custom,
                     help_text, question, max_length, is_public, is_required)
                 VALUES ({name}, {name}, 0, {event_id}, 'text', FALSE, FALSE, '', {name}, 10, FALSE, FALSE)"
            )
            .insert()
            .await?;
        }

        app.post("/panel/event/ours/facilitators/create/")
            .cookie("sessionid", SESSION_KEY)
            .json(serde_json::json!({
                "display_name": "Rowan", "accreditation_type": "none",
                "personal_Shirt": "L", "personal_Diet": "vegan",
            }))
            .await
            .assert_redirect_to("/panel/event/ours/facilitators/");
        app.post("/panel/event/ours/facilitators/create/")
            .cookie("sessionid", SESSION_KEY)
            .json(serde_json::json!({
                "display_name": "Ash", "accreditation_type": "none", "personal_Shirt": "far too long for it",
            }))
            .await
            .assert_status(422);

        let answers = count(
            "SELECT COUNT(*) FROM personal_data_field_value v JOIN personal_data_field f ON f.id = v.field_id
              WHERE v.event_id = $1 AND f.slug = 'Shirt' AND v.value = '\"L\"'",
            events.ours,
        )
        .await?;
        assert_eq!(answers, 1, "the answer to this event's question is stored");
        let stray = count(
            "SELECT COUNT(*) FROM personal_data_field_value WHERE event_id = $1",
            events.sibling,
        )
        .await?;
        assert_eq!(stray, 0, "nothing answers the other event's question");
        let refused = count(
            "SELECT COUNT(*) FROM facilitator WHERE event_id = $1 AND display_name = 'Ash'",
            events.ours,
        )
        .await?;
        assert_eq!(refused, 0, "an over-long answer refuses the whole form");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn the_print_page_refuses_another_events_space_as_its_scope(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let ours = insert_space(events.ours, "hall").await?;
        let sibling = insert_space(events.sibling, "annex").await?;
        let printed = "SELECT COUNT(*) FROM event WHERE id = $1 AND printables_last_printed_at IS NOT NULL";

        app.get(format!("/event/ours/print/?material=timetable&scope={sibling}"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_status(404);
        assert_eq!(
            count(printed, events.ours).await?,
            0,
            "a refused scope marks nothing printed"
        );

        app.get(format!("/event/ours/print/?material=timetable&scope={ours}"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_successful();
        assert_eq!(
            count(printed, events.ours).await?,
            1,
            "a manager opening the page has printed"
        );
        Ok(())
    }

    /// An anonymous code may only take a seat in the event it was activated for, and only
    /// through that event's address.
    #[laravel::test(app = panel_app)]
    async fn an_anonymous_code_does_not_enroll_in_another_events_session(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let sibling = events.sibling;
        db::query!(
            "INSERT INTO \"user\" (id, password, is_superuser, date_joined, email, is_active, is_staff, name, slug,
                   user_type, username, discord_username, avatar_url, claim_token, email_verified,
                   pending_email, age_band, privacy_revision, language, avatar_source, uploaded_avatar)
             VALUES (2, '', FALSE, '2030-01-01 00:00:00.000000', '', TRUE, FALSE, '', 'code_abc123', 'anonymous',
                   'code_abc123', '', '', '', FALSE, '', '', '00000000000000000000000000000000', 'en', 'gravatar', '')"
        )
        .insert()
        .await?;
        let session = db::query!(
            "INSERT INTO session (title, slug, description, creation_time, modification_time, participants_limit,
                   min_age, status, contact_email, duration, cover_image, event_id, ident,
                   cover_image_original_name, facilitator_name, schedule_confirmed, contact_language)
             VALUES ('Duel', 'duel', '', '2030-01-01 00:00:00', '2030-01-01 00:00:00', 4, 0, 'scheduled', '',
                   'PT2H', '', {sibling}, 'duel', '', 'Host', TRUE, 'en')
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();
        let state = serde_json::json!({
            "anonymous_enrollment_active": true,
            "anonymous_site_id": 1,
            "anonymous_event_id": events.ours,
            "anonymous_user_code": "abc123",
        });
        let seats = "SELECT COUNT(*) FROM session_participant WHERE session_id = $1";
        let named = "SELECT COUNT(*) FROM \"user\" WHERE id = $1 AND name <> ''";

        // NOTE: refused through its own event's address, the code is sent back to the event it
        // was activated for, which shows the request reached the anonymous state.
        for (event, back) in [("ours", "/"), ("sibling", "/event/ours/")] {
            app.post(format!("/event/{event}/session/{session}/enrollment/anonymous"))
                .with_session(state.clone())
                .form(serde_json::json!({ "action": "enroll", "name": "Wren" }))
                .await
                .assert_redirect_to(back);
            assert_eq!(
                count(seats, session).await?,
                0,
                "no seat is taken through /event/{event}/"
            );
            assert_eq!(
                count(named, 2).await?,
                0,
                "the code is not renamed through /event/{event}/"
            );
        }
        Ok(())
    }

    /// A placed session of `event_id` facilitated by `facilitator`.
    async fn insert_placed_session(event_id: i64, facilitator: i64) -> laravel::Result<i64> {
        let session = db::query!(
            "INSERT INTO session (title, slug, description, creation_time, modification_time, participants_limit,
                 min_age, status, contact_email, duration, cover_image, event_id, ident, cover_image_original_name,
                 facilitator_name, schedule_confirmed, contact_language)
             VALUES ('Placed', 'placed', '', '2030-01-01 00:00:00', '2030-01-01 00:00:00', 0, 0, 'accepted', '',
                 '', '', {event_id}, 'placed', '', '', FALSE, 'en')
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();
        db::query!("INSERT INTO session_facilitators (session_id, facilitator_id) VALUES ({session}, {facilitator})")
            .insert()
            .await?;
        db::query!(
            "INSERT INTO agenda_item (session_id, start_time, end_time, space_id)
             VALUES ({session}, '2030-05-01 10:00:00', '2030-05-01 12:00:00', NULL)"
        )
        .insert()
        .await?;
        Ok(session)
    }

    #[laravel::test(app = panel_app)]
    async fn a_track_counts_shared_sessions_once_and_shows_every_hosts_program(
        app: Application,
    ) -> laravel::Result<()> {
        let events = seed().await?;
        let track = insert_track(events.ours, "lantern").await?;
        let ash = insert_facilitator(events.ours, "ash").await?;
        let sky = insert_facilitator(events.ours, "sky").await?;
        let moss = insert_facilitator(events.ours, "moss").await?;
        let shared = insert_placed_session(events.ours, ash).await?;
        let extra = insert_accepted_session(events.ours, "Zulu").await?;
        let other = insert_accepted_session(events.sibling, "other").await?;
        place(extra, insert_space(events.ours, "table").await?).await?;
        db::query!(
            "INSERT INTO session_facilitators (session_id, facilitator_id)
             VALUES ({shared}, {sky}), ({shared}, {moss}), ({extra}, {ash}), ({other}, {sky})"
        )
        .insert()
        .await?;
        db::query!("INSERT INTO session_tracks (session_id, track_id) VALUES ({shared}, {track})")
            .insert()
            .await?;

        let response = app
            .get(format!("/panel/event/ours/timetable/confirmations/?track={track}"))
            .cookie("sessionid", SESSION_KEY)
            .await;
        response.assert_ok();
        let page = response.assert_inertia();
        let view = page.prop("view").expect("track view");
        assert_eq!(view["scheduledCount"], 1);
        let hosts = &view["facilitators"];
        assert_eq!(hosts[0]["id"], ash);
        assert_eq!(hosts[0]["scheduledCount"], 2);
        let sessions = &hosts[0]["emailGroups"][0]["statusGroups"][0]["sessions"];
        assert_eq!(sessions[0]["id"], shared);
        assert_eq!(sessions[1]["id"], extra);
        assert_eq!(sessions[0]["coFacilitatorNames"], serde_json::json!(["moss", "sky"]));
        assert_eq!(hosts[2]["id"], sky);
        assert_eq!(hosts[2]["scheduledCount"], 1);
        assert_eq!(hosts[2]["unplacedCount"], 0, "the sibling event stays outside the card");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn a_facilitator_of_another_event_is_not_confirmed_claimed_or_released(
        app: Application,
    ) -> laravel::Result<()> {
        let events = seed().await?;
        let theirs = insert_facilitator(events.sibling, "ash").await?;
        let session = insert_placed_session(events.sibling, theirs).await?;
        let our_track = insert_track(events.ours, "lantern").await?.to_string();
        let their_track = insert_track(events.sibling, "harbour").await?.to_string();
        let facilitator = theirs.to_string();

        for track in [&our_track, &their_track] {
            app.post("/panel/event/ours/timetable/confirmations/do/confirm")
                .cookie("sessionid", SESSION_KEY)
                .form([
                    ("scope", "facilitator"),
                    ("facilitator_pk", facilitator.as_str()),
                    ("track_pk", track.as_str()),
                    ("confirmed", "true"),
                ])
                .await
                .assert_status(422);
        }
        app.post("/panel/event/ours/facilitators/ash/do/assign-organizer")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/facilitators/");
        let unclaimed = count(
            "SELECT COUNT(*) FROM facilitator WHERE id = $1 AND organizer_id IS NULL",
            theirs,
        )
        .await?;
        assert_eq!(unclaimed, 1, "the other event's facilitator is not claimed");
        db::query!("UPDATE facilitator SET organizer_id = 1 WHERE id = {theirs}")
            .update()
            .await?;
        app.post("/panel/event/ours/facilitators/ash/do/unassign-organizer")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/facilitators/");

        let confirmed = count(
            "SELECT COUNT(*) FROM session WHERE id = $1 AND schedule_confirmed",
            session,
        )
        .await?;
        assert_eq!(confirmed, 0, "the other event's session stays unconfirmed");
        let held = count(
            "SELECT COUNT(*) FROM facilitator WHERE id = $1 AND organizer_id = 1",
            theirs,
        )
        .await?;
        assert_eq!(held, 1, "the other event's facilitator is not released");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn a_discount_is_assigned_to_the_events_facilitator_at_its_typed_value(
        app: Application,
    ) -> laravel::Result<()> {
        let events = seed().await?;
        let ours = insert_facilitator(events.ours, "ash").await?;

        app.post(format!("/panel/event/ours/discounts/{ours}/assign/"))
            .cookie("sessionid", SESSION_KEY)
            .form([("kind", "percent"), ("value", "12.5"), ("note", "helper")])
            .await
            .assert_redirect_to("/panel/event/ours/discounts/");

        let assigned = count(
            "SELECT COUNT(*) FROM discount WHERE facilitator_id = $1 AND deleted_at IS NULL
               AND kind = 'percent' AND CAST(value AS DOUBLE PRECISION) = 12.5 AND note = 'helper'
               AND from_rules = FALSE",
            ours,
        )
        .await?;
        assert_eq!(assigned, 1, "one hand-set discount at the typed value");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn a_discount_is_not_assigned_to_or_removed_from_another_event(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let theirs = insert_facilitator(events.sibling, "ash").await?;
        let sibling = events.sibling;
        let discount = db::query!(
            "INSERT INTO discount (deleted_at, kind, value, note, creation_time, modification_time, event_id,
                 facilitator_id, from_rules)
             VALUES (NULL, 'percentage', '10.00', '', '2026-01-01 00:00:00', '2026-01-01 00:00:00',
                     {sibling}, {theirs}, FALSE)
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();

        app.post(format!("/panel/event/ours/discounts/{theirs}/assign/"))
            .cookie("sessionid", SESSION_KEY)
            .form([("kind", "percentage"), ("value", "5"), ("note", "")])
            .await
            .assert_redirect_to("/panel/event/ours/discounts/");
        app.post(format!("/panel/event/ours/discounts/{discount}/do/delete"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/discounts/");

        let live = count(
            "SELECT COUNT(*) FROM discount WHERE facilitator_id = $1 AND deleted_at IS NULL",
            theirs,
        )
        .await?;
        assert_eq!(live, 1, "no second discount is added for the other event's facilitator");
        let kept = count(
            "SELECT COUNT(*) FROM discount WHERE id = $1 AND deleted_at IS NULL",
            discount,
        )
        .await?;
        assert_eq!(kept, 1, "the other event's discount is not removed");
        Ok(())
    }

    /// Django's `apply_from_agenda`: a facilitator with placed program becomes a program creator
    /// and gets the first rule they reach; a creator without program goes back to none and loses
    /// the rule discount; a chosen accreditation and a hand-set discount stay. A co-run session
    /// splits its length, and another event's rules count for nothing here.
    #[laravel::test(app = panel_app)]
    async fn applying_the_agenda_marks_creators_and_gives_the_first_rule_reached(
        app: Application,
    ) -> laravel::Result<()> {
        let events = seed().await?;
        let (ours, sibling) = (events.ours, events.sibling);
        let ada = insert_facilitator(ours, "ada").await?;
        let bea = insert_facilitator(ours, "bea").await?;
        let cid = insert_facilitator(ours, "cid").await?;
        db::query!(
            "UPDATE facilitator SET accreditation_type = CASE id WHEN {bea} THEN 'creator' ELSE 'guest' END
              WHERE id IN ({bea}, {cid})"
        )
        .update()
        .await?;
        let session = insert_placed_session(ours, ada).await?;
        db::query!("INSERT INTO session_facilitators (session_id, facilitator_id) VALUES ({session}, {cid})")
            .insert()
            .await?;
        db::query!(
            "INSERT INTO discount (deleted_at, kind, value, note, creation_time, modification_time, event_id,
                 facilitator_id, from_rules)
             VALUES (NULL, 'percent', 20, '', '2026-01-01 00:00:00', '2026-01-01 00:00:00', {ours}, {bea}, TRUE),
                    (NULL, 'amount', 5, 'friend', '2026-01-01 00:00:00', '2026-01-01 00:00:00', {ours}, {cid}, FALSE)"
        )
        .insert()
        .await?;
        db::query!(
            "INSERT INTO discount_rule (method, quantity, percent, \"order\", event_id)
             VALUES ('started_hours', 2, 50, 0, {ours}), ('started_hours', 1, 30, 1, {ours}),
                    ('session_count', 1, 90, 0, {sibling})"
        )
        .insert()
        .await?;

        app.post("/panel/event/ours/discounts/do/sync")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/discounts/");

        let accreditation = |id: i64, wanted: &'static str| async move {
            db::query!("SELECT COUNT(*) FROM facilitator WHERE id = {id} AND accreditation_type = {wanted}")
                .scalar::<i64>()
                .await
                .map(Option::unwrap_or_default)
        };
        assert_eq!(
            accreditation(ada, "creator").await?,
            1,
            "placed program makes a creator"
        );
        assert_eq!(
            accreditation(bea, "none").await?,
            1,
            "a creator without program is unmarked"
        );
        assert_eq!(accreditation(cid, "guest").await?, 1, "a chosen accreditation stays");
        let rule_discount = count(
            "SELECT COUNT(*) FROM discount WHERE facilitator_id = $1 AND deleted_at IS NULL AND from_rules
               AND kind = 'percent' AND CAST(value AS REAL) = 30",
            ada,
        )
        .await?;
        assert_eq!(
            rule_discount, 1,
            "half of a two-hour co-run session reaches the one-hour rule"
        );
        let withdrawn = count(
            "SELECT COUNT(*) FROM discount WHERE facilitator_id = $1 AND deleted_at IS NULL",
            bea,
        )
        .await?;
        assert_eq!(withdrawn, 0, "the rule discount goes with the program");
        let hand = count(
            "SELECT COUNT(*) FROM discount WHERE facilitator_id = $1 AND deleted_at IS NULL AND NOT from_rules
               AND kind = 'amount' AND note = 'friend'",
            cid,
        )
        .await?;
        assert_eq!(hand, 1, "a hand-set discount is left alone");
        let logged = count("SELECT COUNT(*) FROM facilitator_change_log WHERE event_id = $1", ours).await?;
        assert_eq!(logged, 2, "each moved accreditation is logged");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn a_discount_rule_or_discount_of_another_event_is_not_edited_or_deleted(
        app: Application,
    ) -> laravel::Result<()> {
        let events = seed().await?;
        let (ours, sibling) = (events.ours, events.sibling);
        let theirs = db::query!(
            "INSERT INTO discount_rule (method, quantity, percent, \"order\", event_id)
             VALUES ('started_hours', 4, 40, 0, {sibling}) RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();
        let ash = insert_facilitator(sibling, "ash").await?;
        let their_discount = db::query!(
            "INSERT INTO discount (deleted_at, kind, value, note, creation_time, modification_time, event_id,
                 facilitator_id, from_rules)
             VALUES (NULL, 'percent', 10, '', '2026-01-01 00:00:00', '2026-01-01 00:00:00', {sibling}, {ash}, TRUE)
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();
        let rule_form = [
            ("method", "session_count"),
            ("quantity", "2"),
            ("percent", "10"),
            ("order", "0"),
        ];

        app.post(format!("/panel/event/ours/settings/discounts/{theirs}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .form(rule_form)
            .await
            .assert_redirect_to("/panel/event/ours/settings/discounts/");
        app.post(format!("/panel/event/ours/settings/discounts/{theirs}/do/delete"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/settings/discounts/");
        app.post(format!("/panel/event/ours/discounts/{their_discount}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .form([("kind", "amount"), ("value", "99"), ("note", "")])
            .await
            .assert_redirect_to("/panel/event/ours/discounts/");
        app.post("/panel/event/ours/settings/discounts/create/")
            .cookie("sessionid", SESSION_KEY)
            .form(rule_form)
            .await
            .assert_redirect_to("/panel/event/ours/settings/discounts/");

        let kept = count(
            "SELECT COUNT(*) FROM discount_rule WHERE id = $1 AND method = 'started_hours' AND quantity = 4",
            theirs,
        )
        .await?;
        assert_eq!(kept, 1, "the other event's rule is neither changed nor deleted");
        let untouched = count(
            "SELECT COUNT(*) FROM discount WHERE id = $1 AND kind = 'percent' AND from_rules",
            their_discount,
        )
        .await?;
        assert_eq!(untouched, 1, "the other event's discount is not edited");
        let created = count("SELECT COUNT(*) FROM discount_rule WHERE event_id = $1", ours).await?;
        assert_eq!(created, 1, "a new rule lands in the event the URL names");
        Ok(())
    }

    /// Django's `BansPageView.post`: a person named by username or email is banned from this
    /// event only, and their chat pass on the sphere is taken back.
    #[laravel::test(app = panel_app)]
    async fn a_ban_names_a_person_by_email_and_revokes_their_chat_pass(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        db::query!("UPDATE sphere SET parley_enabled = TRUE WHERE id = 1")
            .update()
            .await?;
        insert_person(7, "rowdy", "active", None).await?;

        app.post("/panel/event/ours/bans/")
            .cookie("sessionid", SESSION_KEY)
            .form([("identifier", "  ROWDY@other.test "), ("reason", " shouted ")])
            .await
            .assert_redirect_to("/panel/event/ours/bans/");
        app.post("/panel/event/ours/bans/")
            .cookie("sessionid", SESSION_KEY)
            .form([("identifier", "nobody@other.test"), ("reason", "")])
            .await
            .assert_redirect_to("/panel/event/ours/bans/");

        let banned = count(
            "SELECT COUNT(*) FROM event_ban WHERE user_id = 7 AND reason = 'shouted' AND event_id = $1",
            events.ours,
        )
        .await?;
        assert_eq!(banned, 1, "the person is banned from this event");
        assert_eq!(
            count("SELECT COUNT(*) FROM event_ban WHERE $1 = 1", 1).await?,
            1,
            "an unknown identifier bans nobody, and no other event gets the ban"
        );
        let payload = db::query!("SELECT payload FROM rust_job WHERE kind = 'parley_revocation'")
            .scalar::<String>()
            .await?
            .unwrap_or_default();
        let job: app::jobs::Job =
            serde_json::from_str(&payload).map_err(|error| laravel::Error::msg(error.to_string()))?;
        assert_eq!(
            job,
            app::jobs::Job::ParleyRevocation {
                sphere_id: 1,
                subject: "7".to_owned()
            },
            "the banned person's pass still lists the event's sessions, so it is taken back"
        );
        Ok(())
    }

    /// Django's `MemberEnrollErrorCode.BANNED`: the enrollment page and its form send a banned
    /// person back to the event page, and nothing is written.
    #[laravel::test(app = panel_app)]
    async fn a_person_banned_from_the_event_cannot_enroll(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let ours = events.ours;
        let session = db::query!(
            "INSERT INTO session (title, slug, description, creation_time, modification_time, participants_limit,
                 min_age, status, contact_email, duration, cover_image, event_id, ident, cover_image_original_name,
                 facilitator_name, schedule_confirmed, contact_language)
             VALUES ('Ours', 'ours', '', '2030-01-01 00:00:00', '2030-01-01 00:00:00', 6, 0, 'accepted', '',
                 '', '', {ours}, 'ours', '', '', FALSE, 'en')
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();
        db::query!(
            "INSERT INTO agenda_item (session_id, start_time, end_time, space_id)
             VALUES ({session}, '2030-05-01 10:00:00', '2030-05-01 12:00:00', NULL)"
        )
        .insert()
        .await?;
        db::query!(
            "INSERT INTO event_ban (reason, created_at, event_id, user_id)
             VALUES ('', '2030-01-01 00:00:00', {ours}, 1)"
        )
        .insert()
        .await?;

        app.get(format!("/event/ours/session/{session}/enrollment/"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/event/ours/");
        app.post(format!("/event/ours/session/{session}/enrollment/"))
            .cookie("sessionid", SESSION_KEY)
            .form([("user_1", "enroll")])
            .await
            .assert_redirect_to("/event/ours/");

        let written = count(
            "SELECT COUNT(*) FROM session_participant WHERE session_id = $1",
            session,
        )
        .await?;
        assert_eq!(written, 0, "the banned person is not seated");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn a_ban_of_another_event_is_not_removed(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        insert_person(7, "rowdy", "active", None).await?;
        let sibling = events.sibling;
        let ban = db::query!(
            "INSERT INTO event_ban (reason, created_at, event_id, user_id)
             VALUES ('', '2030-01-01 00:00:00', {sibling}, 7)
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();

        app.post(format!("/panel/event/ours/bans/{ban}/do/delete"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/bans/");

        let kept = count("SELECT COUNT(*) FROM event_ban WHERE id = $1", ban).await?;
        assert_eq!(kept, 1, "the other event's ban stays");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn a_ticket_type_or_order_of_another_event_is_not_changed(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let sibling = events.sibling;
        let ticket_type = db::query!(
            "INSERT INTO ticket_type (name, description, price, currency, quantity, sales_start, sales_end,
                 is_archived, \"order\", creation_time, modification_time, event_id)
             VALUES ('Weekend', '', 5000, 'pln', NULL, NULL, NULL, FALSE, 0, '2026-01-01 00:00:00',
                     '2026-01-01 00:00:00', {sibling})
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();
        let order = db::query!(
            "INSERT INTO ticket_order (reference, email, guest_client, status, currency, total, platform_fee,
                 stripe_account_id, stripe_checkout_session_id, stripe_payment_intent_id, hold_until, paid_at,
                 refunded_at, creation_time, modification_time, event_id, buyer_id, claim_mailed_at)
             VALUES ('theirs', 'a@b.test', '', 'paid', 'pln', 5000, 175, 'acct', 'cs', 'pi',
                     '2026-01-01 00:00:00', '2026-01-01 00:00:00', NULL, '2026-01-01 00:00:00',
                     '2026-01-01 00:00:00', {sibling}, NULL, NULL)
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();

        app.post(format!("/panel/event/ours/tickets/{ticket_type}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .form([
                ("name", "Renamed"),
                ("price", "60"),
                ("description", ""),
                ("quantity", ""),
            ])
            .await
            .assert_redirect_to("/panel/event/ours/tickets/");
        app.post(format!("/panel/event/ours/tickets/{ticket_type}/do/archive"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/tickets/");
        app.post(format!("/panel/event/ours/tickets/orders/{order}/do/refund"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/tickets/");

        let kept = count(
            "SELECT COUNT(*) FROM ticket_type WHERE id = $1 AND name = 'Weekend' AND price = 5000 AND is_archived = FALSE",
            ticket_type,
        )
        .await?;
        assert_eq!(
            kept, 1,
            "the other event's ticket type is neither renamed nor taken off sale"
        );
        let paid = count(
            "SELECT COUNT(*) FROM ticket_order WHERE id = $1 AND status = 'paid'",
            order,
        )
        .await?;
        assert_eq!(paid, 1, "the other event's order is not refunded");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn an_enrollment_window_of_another_event_is_not_changed(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let sibling = events.sibling;
        let window = db::query!(
            "INSERT INTO enrollment_config (start_time, end_time, percentage_slots, event_id, limit_to_end_time,
                 banner_text, max_waitlist_sessions, restrict_to_configured_users, allow_anonymous_enrollment)
             VALUES ('2026-01-01 00:00:00', '2026-02-01 00:00:00', 100, {sibling}, FALSE, 'theirs', 10, FALSE, FALSE)
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();

        app.post(format!("/panel/event/ours/settings/enrollment/{window}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .form([
                ("start_time", "2026-03-01T10:00"),
                ("end_time", "2026-03-02T10:00"),
                ("percentage_slots", "50"),
                ("max_waitlist_sessions", "1"),
                ("banner_text", "ours"),
            ])
            .await
            .assert_redirect_to("/panel/event/ours/settings/enrollment/");
        app.post(format!("/panel/event/ours/settings/enrollment/{window}/do/delete"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/settings/enrollment/");

        let kept = count(
            "SELECT COUNT(*) FROM enrollment_config WHERE id = $1 AND banner_text = 'theirs' AND percentage_slots = 100",
            window,
        )
        .await?;
        assert_eq!(kept, 1, "the other event's window is neither changed nor deleted");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn proposal_list_distinguishes_an_empty_event_from_an_empty_filter(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        insert_accepted_session(events.sibling, "sibling").await?;
        let empty = app
            .get("/panel/event/ours/proposals/")
            .cookie("sessionid", SESSION_KEY)
            .await;
        assert_eq!(
            empty.assert_inertia().prop("hasProposals"),
            Some(&serde_json::json!(false))
        );

        insert_accepted_session(events.ours, "accepted").await?;
        for (status, expected) in [("pending", 0), ("accepted", 1)] {
            let page = app
                .get(format!("/panel/event/ours/proposals/?status={status}"))
                .cookie("sessionid", SESSION_KEY)
                .await;
            let props = page.assert_inertia();
            assert_eq!(props.prop("hasProposals"), Some(&serde_json::json!(true)));
            assert_eq!(
                props
                    .prop("proposals")
                    .and_then(serde_json::Value::as_array)
                    .map(Vec::len),
                Some(expected)
            );
        }
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn an_export_column_of_another_event_is_not_read(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let sibling = events.sibling;
        let field = db::query!(
            r#"INSERT INTO session_field (name, slug, field_type, "order", event_id, is_multiple, allow_custom,
                   help_text, question, max_length, icon, is_public, show_on_cards)
               VALUES ('Secret', 'secret', 'text', 0, {sibling}, FALSE, FALSE, '', 'Secret?', 0, '', TRUE, TRUE)
               RETURNING id"#
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();

        app.get(format!("/panel/event/ours/proposals/export/?columns=field_{field}"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_successful()
            .assert_header_missing("content-disposition");
        app.get("/panel/event/ours/proposals/export/?columns=title")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_header_contains("content-disposition", ".ods");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn export_choosers_preserve_filters_without_reading_the_list_rows(app: Application) -> laravel::Result<()> {
        seed().await?;
        // Make a dependency of each list query unavailable in this test's schema.
        db::query!(
            "ALTER TABLE session_tracks RENAME TO unavailable_tracks;
             ALTER TABLE session_facilitators RENAME TO unavailable_facilitators;"
        )
        .unprepared()
        .await?;

        for list in ["proposals", "facilitators"] {
            for columns in ["", "&columns=unknown"] {
                let page = app
                    .get(format!("/panel/event/ours/{list}/export/?search=RPG{columns}"))
                    .cookie("sessionid", SESSION_KEY)
                    .await;
                page.assert_successful().assert_header_missing("content-disposition");
                let props = page.assert_inertia().page().props.clone();
                assert_eq!(props["hidden"], serde_json::json!([["search", "RPG"]]));
                assert_eq!(props["error"].is_string(), !columns.is_empty(), "{list}{columns}");
            }
        }
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn proposal_exports_reject_another_events_track_even_before_download(
        app: Application,
    ) -> laravel::Result<()> {
        let events = seed().await?;
        let track = insert_track(events.sibling, "sibling-track").await?;
        for columns in ["", "&columns=unknown", "&columns=title"] {
            app.get(format!("/panel/event/ours/proposals/export/?track={track}{columns}"))
                .cookie("sessionid", SESSION_KEY)
                .await
                .assert_status(404);
        }
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn session_replay_hides_only_the_columns_that_hold_a_persons_data(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let ours = events.ours;
        db::query!(
            r#"INSERT INTO session_field (name, slug, field_type, "order", event_id, is_multiple, allow_custom,
                   help_text, question, max_length, icon, is_public, show_on_cards)
               VALUES ('Shown', 'shown', 'text', 0, {ours}, FALSE, FALSE, '', 'Shown?', 0, '', TRUE, FALSE),
                      ('Kept', 'kept', 'text', 1, {ours}, FALSE, FALSE, '', 'Kept?', 0, '', FALSE, FALSE)"#
        )
        .insert()
        .await?;

        let page = app
            .get("/panel/event/ours/proposals/columns/")
            .cookie("sessionid", SESSION_KEY)
            .await;
        let props = page.assert_inertia().page().props.clone();
        let columns: Vec<(String, bool)> = props["chosen"]
            .as_array()
            .into_iter()
            .chain(props["available"].as_array())
            .flatten()
            .map(|column| {
                (
                    column["key"].as_str().unwrap_or_default().to_owned(),
                    column["personal"].as_bool().unwrap_or_default(),
                )
            })
            .collect();
        let fields: Vec<bool> = columns
            .iter()
            .filter(|(key, _)| key.starts_with("field_"))
            .map(|(_, personal)| *personal)
            .collect();
        assert_eq!(
            fields,
            [false, true],
            "the public field's column is recorded, the private one's is not"
        );
        assert!(
            columns.iter().any(|(key, personal)| key == "title" && !personal),
            "a built-in column such as the title is recorded: {columns:?}"
        );
        Ok(())
    }

    async fn insert_person(id: i64, name: &str, user_type: &str, manager_id: Option<i64>) -> laravel::Result<()> {
        let email = if user_type == "connected" {
            String::new()
        } else {
            format!("{name}@other.test")
        };
        db::query!(
            "INSERT INTO \"user\" (id, password, is_superuser, date_joined, email, is_active, is_staff, name, slug,
                   user_type, username, discord_username, avatar_url, claim_token, email_verified,
                   pending_email, age_band, privacy_revision, language, avatar_source, uploaded_avatar, manager_id)
             VALUES ({id}, '', FALSE, '2030-01-01 00:00:00.000000', {email}, TRUE, FALSE, {name}, {name}, {user_type},
                   {name}, '', '', '', TRUE, '', '16_plus', '00000000000000000000000000000000', 'en', 'gravatar', '', {manager_id})"
        )
        .insert()
        .await?;
        Ok(())
    }

    type Form = [(&'static str, &'static str)];

    async fn insert_membership(party_id: i64, member_id: i64, status: &str) -> laravel::Result<i64> {
        let id = db::query!(
            "INSERT INTO party_membership (consent_mode, status, member_id, party_id)
             VALUES ('accept_invites', {status}, {member_id}, {party_id})
             RETURNING id"
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    /// Django's `PartyJoinPageView`: the link's token names the party, the person joins it as
    /// an active member, and the party's chat takes them in the same transaction. A token that
    /// names no party joins nothing.
    #[laravel::test(app = panel_app)]
    async fn a_party_link_joins_its_party_and_its_chat(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_person(7, "leader", "active", None).await?;
        db::query!("UPDATE \"user\" SET age_band = '16_plus' WHERE id = 1")
            .update()
            .await?;
        let party = db::query!(
            "INSERT INTO party (name, created_at, leader_id, invite_token)
             VALUES ('Dice', '2030-01-01 00:00:00', 7, 'join-token') RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();
        insert_membership(party, 7, "active").await?;

        app.get("/crowd/parties/join/join-token/")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_ok();
        app.post("/crowd/parties/join/wrong-token/")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/crowd/profile/parties/");
        assert_eq!(
            count("SELECT COUNT(*) FROM party_membership WHERE member_id = $1", 1).await?,
            0,
            "a token naming no party joins nothing"
        );
        app.post("/crowd/parties/join/join-token/")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to(format!("/crowd/profile/parties/{party}/"));

        let joined = count(
            "SELECT COUNT(*) FROM party_membership WHERE member_id = 1 AND status = 'active' AND party_id = $1",
            party,
        )
        .await?;
        assert_eq!(joined, 1, "the person is an active member");
        let chat = count(
            "SELECT COUNT(*) FROM parley_conversation_member m JOIN parley_conversation c ON c.id = m.conversation_id
              WHERE c.party_id = $1",
            party,
        )
        .await?;
        assert_eq!(chat, 2, "the party's chat holds both members");
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM rust_job WHERE kind = 'parley_membership' AND $1 = 1",
                1
            )
            .await?,
            1,
            "the Worker hears the chat's member list"
        );
        app.get("/crowd/parties/join/join-token/")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to(format!("/crowd/profile/parties/{party}/"));
        Ok(())
    }

    /// Profile requests name parties, memberships and subscriptions by id; each is scoped to
    /// the signed-in person, so another person's party is neither changed nor joined.
    #[laravel::test(app = panel_app)]
    async fn another_persons_party_is_not_changed_or_joined(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_person(2, "rook", "active", None).await?;
        insert_person(3, "wren", "active", None).await?;
        insert_person(4, "pip", "connected", Some(1)).await?;
        db::query!(
            "INSERT INTO party (id, name, created_at, leader_id, invite_token)
             VALUES (10, 'Rooks', '2030-01-01 00:00:00.000000', 2, 'rook-token')"
        )
        .insert()
        .await?;
        insert_membership(10, 2, "active").await?;
        let wren = insert_membership(10, 3, "active").await?;
        let invited = insert_membership(10, 4, "invited").await?;
        let subscription = db::query!(
            "INSERT INTO notification_subscription (muted, source, creation_time, sphere_id, user_id)
             VALUES (FALSE, 'visit', '2030-01-01 00:00:00.000000', 1, 2)
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();

        let party = "/crowd/profile/parties/10";
        let writes: [(String, &Form); 9] = [
            (format!("{party}/do/rename"), &[("name", "Mine now")]),
            (format!("{party}/do/delete"), &[]),
            (format!("{party}/do/invite-link"), &[]),
            (format!("{party}/do/invite"), &[("identifier", "manager@panel.test")]),
            (format!("{party}/do/add-companion"), &[("display_name", "pip")]),
            (format!("{party}/members/{wren}/do/remove"), &[]),
            (format!("{party}/do/consent"), &[("mode", "accept_by_default")]),
            (format!("{party}/do/leave"), &[]),
            (format!("/crowd/profile/party-invites/{invited}/do/accept"), &[]),
        ];
        for (url, form) in writes {
            let response = app
                .post(url.clone())
                .cookie("sessionid", SESSION_KEY)
                .form(form.to_vec())
                .await;
            assert_ne!(response.status(), 500, "{url} is refused, not a crash");
        }
        app.post(format!("/crowd/profile/party-invites/{invited}/do/decline"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/crowd/profile/parties/");
        app.post(format!("/crowd/profile/notifications/{subscription}/do/mute"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_status(404);

        let party_kept = "SELECT COUNT(*) FROM party WHERE id = $1 AND name = 'Rooks' AND invite_token = 'rook-token'";
        assert_eq!(
            count(party_kept, 10).await?,
            1,
            "the party keeps its name and invite link"
        );
        let members = "SELECT COUNT(*) FROM party_membership WHERE party_id = $1";
        assert_eq!(count(members, 10).await?, 3, "nobody joined or was removed");
        let pending = "SELECT COUNT(*) FROM party_membership WHERE id = $1 AND status = 'invited'";
        assert_eq!(
            count(pending, invited).await?,
            1,
            "another person's invite stays pending"
        );
        let consent = "SELECT COUNT(*) FROM party_membership WHERE consent_mode <> 'accept_invites' AND party_id = $1";
        assert_eq!(count(consent, 10).await?, 0, "no consent changed");
        let bells = "SELECT COUNT(*) FROM notification WHERE recipient_id = $1";
        assert_eq!(count(bells, 1).await?, 0, "no invite was sent");
        let muted = "SELECT COUNT(*) FROM notification_subscription WHERE id = $1 AND muted = TRUE";
        assert_eq!(
            count(muted, subscription).await?,
            0,
            "another person's subscription is not muted"
        );
        Ok(())
    }

    async fn seed_dashboard_roles() -> laravel::Result<()> {
        let events = seed().await?;
        insert_person(2, "rook", "active", None).await?;
        let host = insert_facilitator(events.ours, "host").await?;
        let removed = insert_facilitator(events.sibling, "removed").await?;
        let both = insert_presented_session(events.ours, "both", Some(1)).await?;
        let cohost = insert_accepted_session(events.ours, "cohost").await?;
        insert_presented_session(events.ours, "solo", Some(1)).await?;
        let seat = insert_accepted_session(events.foreign, "seat").await?;
        let star = insert_accepted_session(events.foreign, "star").await?;
        let hidden = insert_presented_session(events.sibling, "hidden", Some(2)).await?;
        let deleted = insert_presented_session(events.sibling, "deleted", Some(1)).await?;
        db::query!(
            "INSERT INTO session_facilitators (session_id, facilitator_id)
             VALUES ({both}, {host}), ({cohost}, {host}), ({hidden}, {removed})"
        )
        .insert()
        .await?;
        db::query!(
            "INSERT INTO session_participant (creation_time, modification_time, status, session_id, user_id, claim_token)
             VALUES ('2020-01-01', '2020-01-01', 'confirmed', {both}, 1, ''),
                    ('2020-01-01', '2020-01-01', 'waiting', {seat}, 1, '')"
        )
        .insert()
        .await?;
        db::query!(
            "INSERT INTO session_bookmark (session_id, user_id, creation_time)
             VALUES ({both}, 1, '2020-01-01'), ({seat}, 1, '2020-01-01'), ({star}, 1, '2020-01-01'),
                    ({hidden}, 2, '2020-01-01')"
        )
        .insert()
        .await?;
        db::query!("UPDATE session SET deleted_at = '2020-01-01' WHERE id = {deleted}")
            .update()
            .await?;
        db::query!("UPDATE facilitator SET deleted_at = '2020-01-01' WHERE id = {removed}")
            .update()
            .await?;
        db::query!(
            "UPDATE facilitator SET user_id = 1;
             INSERT INTO agenda_item (session_id, start_time, end_time)
             SELECT id, '2998-05-01 10:00:00', '2998-05-01 11:00:00' FROM session;"
        )
        .unprepared()
        .await?;
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn dashboard_combines_member_roles_without_repeating_sessions_or_events(
        app: Application,
    ) -> laravel::Result<()> {
        seed_dashboard_roles().await?;
        let response = app.get("/dashboard/").cookie("sessionid", SESSION_KEY).await;
        let page = response.assert_inertia();
        let agenda: Vec<_> = page.page().props["agenda"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|card| (card["title"].as_str(), card["role"].as_str()))
            .collect();
        assert_eq!(
            agenda,
            [
                (Some("both"), Some("running")),
                (Some("cohost"), Some("running")),
                (Some("solo"), Some("running")),
                (Some("seat"), Some("waitlisted")),
                (Some("star"), Some("bookmarked"))
            ],
            "one card per session with the strongest role first, across spheres"
        );

        assert_eq!(page.page().props["agendaMore"], serde_json::json!([]));

        db::query!(
            "UPDATE event SET start_time = '2019-01-01', end_time = '2019-01-02';
             UPDATE agenda_item SET start_time = '2019-01-01 10:00:00', end_time = '2019-01-01 11:00:00';"
        )
        .unprepared()
        .await?;
        let history = app.get("/dashboard/").cookie("sessionid", SESSION_KEY).await;
        let past_page = history.assert_inertia();
        let past: Vec<_> = past_page.page().props["past"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|card| card["title"].as_str())
            .collect();
        assert_eq!(
            past,
            ["theirs", "ours"],
            "only events with an eligible session, newest id first on a tie"
        );
        Ok(())
    }

    /// The dashboard's actions name a sphere or a session by id: a subscription only reaches a
    /// public sphere other than the root, an unsubscribe only the person's own row, and a claim
    /// only a seat held for the person claiming it.
    #[laravel::test(app = panel_app)]
    async fn dashboard_actions_reach_only_the_members_own_rows(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        db::query!("UPDATE \"user\" SET age_band = '16_plus' WHERE id = 1")
            .update()
            .await?;
        insert_person(2, "rook", "active", None).await?;
        db::query!(
            "INSERT INTO django_site (id, name, domain) VALUES (3, 'Hidden', 'hidden.test');
             INSERT INTO sphere (id, name, site_id, allow_facilitator_session_edit, logo, logo_original_name,
                   encounters_policy, event_cover_buttons_at_bottom, visibility, parley_enabled,
                   parley_events_enabled, parley_organizers_enabled, require_session_space)
             VALUES (3, 'Hidden', 3, FALSE, '', '', 'disabled', FALSE, 'private', FALSE, FALSE, FALSE, FALSE);
             INSERT INTO notification_subscription (muted, source, creation_time, sphere_id, user_id, email_consent_time)
             VALUES (FALSE, 'dashboard', '2030-01-01 00:00:00', 2, 2, '2030-01-01 00:00:00');"
        )
        .unprepared()
        .await?;
        let foreign = events.foreign;
        let session = db::query!(
            "INSERT INTO session (title, slug, description, creation_time, modification_time, participants_limit,
                 min_age, status, contact_email, duration, cover_image, event_id, ident, cover_image_original_name,
                 facilitator_name, schedule_confirmed, contact_language)
             VALUES ('Duel', 'duel', '', '2030-01-01 00:00:00', '2030-01-01 00:00:00', 2, 0, 'accepted', '',
                 '', '', {foreign}, 'duel', '', '', FALSE, 'en')
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();
        db::query!(
            "INSERT INTO session_participant (creation_time, modification_time, status, session_id, user_id,
                 claim_token, offer_expires_at, offered_at)
             VALUES ('2030-01-01 00:00:00', '2030-01-01 00:00:00', 'offered', {session}, 2, 'rook-claim',
                 '2999-01-01 00:00:00.000000', '2030-01-01 00:00:00')"
        )
        .insert()
        .await?;

        for sphere in [1, 3, 99] {
            app.post(format!("/dashboard/spheres/{sphere}/do/subscribe"))
                .cookie("sessionid", SESSION_KEY)
                .await
                .assert_status(404);
        }
        app.post("/dashboard/spheres/2/do/unsubscribe")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/dashboard/");
        app.post(format!("/dashboard/sessions/{session}/do/claim-offer"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/dashboard/");

        let mine = "SELECT COUNT(*) FROM notification_subscription
                     WHERE user_id = $1 AND source = 'dashboard' AND NOT muted";
        assert_eq!(
            count(mine, 1).await?,
            0,
            "no subscription to the root, a private or a missing sphere"
        );
        assert_eq!(count(mine, 2).await?, 1, "another person's subscription stays");
        let offered = "SELECT COUNT(*) FROM session_participant WHERE session_id = $1 AND status = 'offered'";
        assert_eq!(
            count(offered, session).await?,
            1,
            "another person's held seat is not claimed"
        );

        app.post("/dashboard/spheres/2/do/subscribe")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/dashboard/");
        assert_eq!(count(mine, 1).await?, 1, "a public sphere is subscribed");
        app.get("/dashboard/")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_status(200);
        Ok(())
    }

    /// Django's `SphereSubscribeActionView` and `SphereUnsubscribeActionView`: subscribing turns
    /// the bell on, email only when asked for, and unsubscribing turns both off and keeps the row.
    #[laravel::test(app = panel_app)]
    async fn a_dashboard_subscription_switches_the_bell_and_email_apart(app: Application) -> laravel::Result<()> {
        seed().await?;
        db::query!("UPDATE \"user\" SET age_band = '16_plus' WHERE id = 1")
            .update()
            .await?;
        let bell = "SELECT COUNT(*) FROM notification_subscription WHERE sphere_id = 2 AND user_id = $1 AND NOT muted";
        let email = "SELECT COUNT(*) FROM notification_subscription
                      WHERE sphere_id = 2 AND user_id = $1 AND email_consent_time IS NOT NULL";

        app.post("/dashboard/spheres/2/do/subscribe")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/dashboard/");
        assert_eq!(count(bell, 1).await?, 1, "subscribing turns the bell on");
        assert_eq!(count(email, 1).await?, 0, "the bell alone is no consent to email");

        app.post("/dashboard/spheres/2/do/subscribe")
            .cookie("sessionid", SESSION_KEY)
            .form([("email", "on")])
            .await
            .assert_redirect_to("/dashboard/");
        assert_eq!(count(email, 1).await?, 1, "email is its own yes");

        app.post("/dashboard/spheres/2/do/unsubscribe")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/dashboard/");
        assert_eq!(count(bell, 1).await?, 0, "unsubscribing turns the bell off");
        assert_eq!(count(email, 1).await?, 0, "and the email");
        let kept = "SELECT COUNT(*) FROM notification_subscription WHERE sphere_id = 2 AND user_id = $1";
        assert_eq!(count(kept, 1).await?, 1, "the row stays for the profile list");
        Ok(())
    }

    async fn insert_guest_order(event_id: i64, reference: &str, buyer_id: Option<i64>) -> laravel::Result<i64> {
        let id = db::query!(
            "INSERT INTO ticket_order (reference, email, guest_client, status, currency, total, platform_fee,
                 stripe_account_id, stripe_checkout_session_id, stripe_payment_intent_id, hold_until, paid_at,
                 refunded_at, creation_time, modification_time, event_id, buyer_id, claim_mailed_at)
             VALUES ({reference}, 'guest@other.test', 'client', 'paid', 'pln', 5000, 175, 'acct', {reference}, {reference},
                     '2026-01-01 00:00:00', '2026-01-01 00:00:00', NULL, '2026-01-01 00:00:00',
                     '2026-01-01 00:00:00', {event_id}, {buyer_id}, NULL)
             RETURNING id"
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    /// Django's `signing.dumps` of an order claim, at the present second.
    fn claim_token(order_id: i64, user_id: i64) -> String {
        const BASE62: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
        let mut number = laravel::now().timestamp().as_second().unsigned_abs();
        let mut digits = Vec::new();
        while number > 0 {
            digits.push(char::from(BASE62[usize::try_from(number % 62).unwrap_or_default()]));
            number /= 62;
        }
        let stamp: String = digits.into_iter().rev().collect();
        let payload = format!(r#"{{"order_pk":{order_id},"user_id":{user_id}}}"#);
        let value = format!("{}:{stamp}", URL_SAFE_NO_PAD.encode(payload));
        let signature = URL_SAFE_NO_PAD.encode(salted_hmac("ludamus.ticket-order-claimsigner", value.as_bytes()));
        format!("{value}:{signature}")
    }

    /// A claim names the order by its reference: another event's order, another person's, or a
    /// link signed for another account moves nothing; the link signed for this one does.
    #[laravel::test(app = panel_app)]
    async fn a_ticket_claim_moves_only_this_events_guest_order(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        insert_person(2, "holder", "active", None).await?;
        let sibling = insert_guest_order(events.sibling, "sibling-order", None).await?;
        let held = insert_guest_order(events.ours, "held-order", Some(2)).await?;
        let guest = insert_guest_order(events.ours, "guest-order", None).await?;

        app.post("/event/ours/tickets/orders/sibling-order/do/claim")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_status(404);
        app.post("/event/ours/tickets/orders/held-order/do/claim")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_status(404);
        let foreign_link = claim_token(sibling, 1);
        app.post(format!(
            "/event/ours/tickets/orders/sibling-order/claim/{foreign_link}/"
        ))
        .cookie("sessionid", SESSION_KEY)
        .await
        .assert_status(404);
        let others_link = claim_token(guest, 2);
        app.post(format!("/event/ours/tickets/orders/guest-order/claim/{others_link}/"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/event/ours/tickets/orders/guest-order/");

        let untouched = count(
            "SELECT COUNT(*) FROM ticket_order WHERE id = $1 AND buyer_id IS NULL",
            sibling,
        )
        .await?;
        assert_eq!(untouched, 1, "the other event's order is still a guest's");
        let still_held = count("SELECT COUNT(*) FROM ticket_order WHERE id = $1 AND buyer_id = 2", held).await?;
        assert_eq!(still_held, 1, "another person's order stays theirs");
        let unclaimed = count(
            "SELECT COUNT(*) FROM ticket_order WHERE id = $1 AND buyer_id IS NULL",
            guest,
        )
        .await?;
        assert_eq!(unclaimed, 1, "a link signed for another account claims nothing");

        let own_link = claim_token(guest, 1);
        app.post(format!("/event/ours/tickets/orders/guest-order/claim/{own_link}/"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/event/ours/tickets/orders/guest-order/");
        let claimed = count(
            "SELECT COUNT(*) FROM ticket_order WHERE id = $1 AND buyer_id = 1",
            guest,
        )
        .await?;
        assert_eq!(claimed, 1, "the link signed for this account claims the order");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn safety_lists_only_the_viewers_bans_and_people_they_met(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        app.get("/crowd/profile/safety/")
            .await
            .assert_redirect_to("/crowd/auth0/do/login?next=/crowd/profile/safety/");
        for (id, name) in [
            (2, "zoe"),
            (3, "alex"),
            (4, "pat"),
            (5, "guest"),
            (6, "stranger"),
            (7, "bea"),
        ] {
            insert_person(id, name, "active", None).await?;
        }
        let hosted = insert_presented_session(events.ours, "zebra", Some(1)).await?;
        let shared = insert_presented_session(events.ours, "alpha", Some(6)).await?;
        let another = insert_presented_session(events.foreign, "alpha", None).await?;
        let waiting = insert_presented_session(events.sibling, "waiting", None).await?;
        for (session, user, status) in [
            (hosted, 1, "confirmed"),
            (hosted, 2, "confirmed"),
            (hosted, 3, "offered"),
            (shared, 1, "confirmed"),
            (shared, 2, "confirmed"),
            (shared, 5, "waiting"),
            (shared, 7, "confirmed"),
            (another, 1, "confirmed"),
            (another, 2, "confirmed"),
            (waiting, 1, "waiting"),
            (waiting, 6, "confirmed"),
        ] {
            db::query!(
                "INSERT INTO session_participant (creation_time, modification_time, status, session_id, user_id, claim_token)
                 VALUES ('2030-01-01', '2030-01-01', {status}, {session}, {user}, '')"
            )
            .insert()
            .await?;
        }
        db::query!(
            "INSERT INTO shadowban (created_at, owner_id, target_id)
             VALUES ('2030-01-01', 1, 2), ('2030-01-01', 1, 4), ('2030-01-01', 2, 6)"
        )
        .insert()
        .await?;

        let page = app.get("/crowd/profile/safety/").cookie("sessionid", SESSION_KEY).await;
        let inertia = page.assert_inertia();
        let candidates = inertia.prop("candidates").and_then(serde_json::Value::as_array);
        let rows: Vec<_> = candidates
            .into_iter()
            .flatten()
            .map(|person| {
                let titles: Vec<_> = person["metSessions"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|met| &met["title"])
                    .collect();
                serde_json::json!([person["slug"], person["isShadowbanned"], titles])
            })
            .collect();
        assert_eq!(
            serde_json::Value::Array(rows),
            serde_json::json!([
                ["pat", true, []],
                ["zoe", true, ["alpha", "alpha", "zebra"]],
                ["alex", false, ["zebra"]],
                ["bea", false, ["alpha"]]
            ]),
            "bans first, all hosted players, only confirmed peers, each shared session once even when titles tie"
        );
        Ok(())
    }

    /// The Safety page writes only the viewer's own shadowbans and never bans the viewer.
    #[laravel::test(app = panel_app)]
    async fn a_shadowban_change_touches_only_the_viewers_own_bans(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_person(2, "owner", "active", None).await?;
        insert_person(3, "target", "active", None).await?;
        db::query!("INSERT INTO shadowban (created_at, owner_id, target_id) VALUES ('2030-01-01 00:00:00', 2, 3)")
            .insert()
            .await?;

        app.post("/crowd/profile/safety/")
            .cookie("sessionid", SESSION_KEY)
            .form([("slug", "target"), ("banned", "false")])
            .await
            .assert_redirect_to("/crowd/profile/safety/");
        app.post("/crowd/profile/safety/")
            .cookie("sessionid", SESSION_KEY)
            .form([("slug", "manager"), ("banned", "true")])
            .await
            .assert_redirect_to("/crowd/profile/safety/");
        app.post("/crowd/profile/safety/")
            .cookie("sessionid", SESSION_KEY)
            .form([("slug", "nobody"), ("banned", "true")])
            .await
            .assert_status(404);

        let kept = count(
            "SELECT COUNT(*) FROM shadowban WHERE owner_id = $1 AND target_id = 3",
            2,
        )
        .await?;
        assert_eq!(kept, 1, "another person's shadowban stays");
        let own = count("SELECT COUNT(*) FROM shadowban WHERE owner_id = $1", 1).await?;
        assert_eq!(own, 0, "the viewer never shadowbans themself");
        app.get("/crowd/profile/safety/")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_status(200);
        Ok(())
    }

    async fn insert_presented_session(event_id: i64, slug: &str, presenter: Option<i64>) -> laravel::Result<i64> {
        let id = db::query!(
            "INSERT INTO session (title, slug, description, creation_time, modification_time, participants_limit,
                 min_age, status, contact_email, duration, cover_image, event_id, ident, cover_image_original_name,
                 facilitator_name, schedule_confirmed, contact_language, presenter_id)
             VALUES ({slug}, {slug}, '', '2030-01-01 00:00:00', '2030-01-01 00:00:00', 0, 0, 'pending', '',
                 '', '', {event_id}, {slug}, '', 'Host', FALSE, 'en', {presenter})
             RETURNING id"
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    #[laravel::test(app = panel_app)]
    async fn proposal_cards_keep_the_times_offered_by_each_presenter(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let event = events.ours;
        let own = insert_presented_session(event, "own", Some(1)).await?;
        let other = insert_presented_session(event, "other", None).await?;
        db::query!(
            "UPDATE event SET publication_time = '2000-01-01', proposal_start_time = '2000-01-01',
                    proposal_end_time = '2999-01-01' WHERE id = {event}"
        )
        .update()
        .await?;
        db::query!(
            "INSERT INTO session_availability (session_id, day, part)
             VALUES ({own}, '2030-05-02', 'morning'), ({other}, '2030-05-03', 'evening')"
        )
        .insert()
        .await?;
        db::query!(
            "INSERT INTO time_slot (id, start_time, end_time, event_id)
             VALUES (1, '2030-05-01 08:00:00', '2030-05-01 09:00:00', {event})"
        )
        .insert()
        .await?;
        db::query!("INSERT INTO session_time_slots (session_id, timeslot_id) VALUES ({own}, 1)")
            .insert()
            .await?;

        let review = app.get("/event/ours/").cookie("sessionid", SESSION_KEY).await;
        let review = review.assert_inertia();
        let queue = &review.page().props["reviewQueue"]["cards"];
        assert_eq!(queue[0]["id"], other);
        assert!(queue[0]["firstOffer"].as_str().is_some_and(|text| !text.is_empty()));
        assert_eq!(queue[1]["id"], own);

        db::query!("DELETE FROM sphere_managers WHERE user_id = 1")
            .delete()
            .await?;
        let author = app.get("/event/ours/").cookie("sessionid", SESSION_KEY).await;
        let author = author.assert_inertia();
        let cards = &author.page().props["ownProposals"]["cards"];
        assert_eq!(cards.as_array().map(Vec::len), Some(1));
        assert_eq!(cards[0]["id"], own);
        assert!(cards[0]["firstOffer"].as_str().is_some_and(|text| text.contains('–')));
        assert_eq!(cards[0]["moreOffers"].as_array().map(Vec::len), Some(1));
        assert_eq!(cards[0]["firstOffer"], queue[1]["firstOffer"]);
        assert_eq!(cards[0]["moreOffers"], queue[1]["moreOffers"]);
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn a_presenter_edits_only_their_own_session_in_the_event_named(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        db::query!("UPDATE event SET allow_facilitator_session_edit = TRUE")
            .update()
            .await?;
        let own = insert_presented_session(events.ours, "own", Some(1)).await?;
        let others = insert_presented_session(events.ours, "others", None).await?;
        let foreign = insert_presented_session(events.foreign, "abroad", Some(1)).await?;
        let edit = [("title", "Renamed"), ("facilitator_name", "Host")];

        for (slug, session) in [
            ("ours", others),
            ("ours", foreign),
            ("theirs", foreign),
            ("sibling", own),
        ] {
            app.post(format!("/event/{slug}/session/{session}/edit/"))
                .cookie("sessionid", SESSION_KEY)
                .header("hx-request", "true")
                .form(edit)
                .await
                .assert_status(404);
        }
        let renamed = "SELECT COUNT(*) FROM session WHERE title = 'Renamed' AND id <> $1";
        assert_eq!(count(renamed, own).await?, 0, "no one else's session was renamed");

        app.post(format!("/event/ours/session/{own}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .header("hx-request", "true")
            .form(edit)
            .await
            .assert_no_content();
        let changed = "SELECT COUNT(*) FROM session WHERE id = $1 AND title = 'Renamed'";
        assert_eq!(count(changed, own).await?, 1, "the presenter's own session is renamed");
        let logged = "SELECT COUNT(*) FROM content_change_log WHERE session_id = $1";
        assert_eq!(count(logged, own).await?, 1, "the edit is in the change log");
        Ok(())
    }

    /// The table refuses a minimum age above 80, so the form must refuse it first.
    #[laravel::test(app = panel_app)]
    async fn a_minimum_age_above_the_limit_is_refused_by_the_form(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        db::query!("UPDATE event SET allow_facilitator_session_edit = TRUE")
            .update()
            .await?;
        let own = insert_presented_session(events.ours, "own", Some(1)).await?;

        app.post(format!("/event/ours/session/{own}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .header("hx-request", "true")
            .form([("title", "Renamed"), ("facilitator_name", "Host"), ("min_age", "81")])
            .await
            .assert_status(302);

        app.post(format!("/panel/event/ours/proposals/{own}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .form([("title", "Renamed"), ("facilitator_name", "Host"), ("min_age", "81")])
            .await
            .assert_status(302);

        let renamed = "SELECT COUNT(*) FROM session WHERE id = $1 AND title = 'Renamed'";
        assert_eq!(count(renamed, own).await?, 0, "nothing was saved");
        Ok(())
    }

    /// Django's `_collect_availability` and `set_availability`: the picker's ticks replace
    /// the session's offered times, and a time the event does not offer is dropped.
    #[laravel::test(app = panel_app)]
    async fn the_panel_edit_saves_the_offered_times_the_form_ticks(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let event_id = events.ours;
        db::query!(
            "UPDATE event SET start_time = '2030-04-01 08:00:00.000000', end_time = '2030-04-01 16:00:00.000000'
              WHERE id = {event_id}"
        )
        .update()
        .await?;
        let own = insert_presented_session(event_id, "own", Some(1)).await?;
        let offered = "SELECT COUNT(*) FROM session_availability WHERE session_id = $1";

        app.post(format!("/panel/event/ours/proposals/{own}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .form([
                ("title", "Renamed"),
                ("facilitator_name", "Host"),
                ("availability_submitted", "1"),
                ("availability[0]", "2030-04-01:morning"),
                ("availability[1]", "2030-04-01:afternoon"),
                ("availability[2]", "2031-01-01:morning"),
            ])
            .await
            .assert_status(302);
        assert_eq!(
            count(offered, own).await?,
            2,
            "the two offered times are stored, the foreign one is not"
        );

        app.post(format!("/panel/event/ours/proposals/{own}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .form([("title", "Renamed"), ("facilitator_name", "Host")])
            .await
            .assert_status(302);
        assert_eq!(
            count(offered, own).await?,
            2,
            "a form without the picker leaves the times alone"
        );

        app.post(format!("/panel/event/ours/proposals/{own}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .form([
                ("title", "Renamed"),
                ("facilitator_name", "Host"),
                ("availability_submitted", "1"),
            ])
            .await
            .assert_status(302);
        assert_eq!(
            count(offered, own).await?,
            0,
            "a picker with nothing ticked clears them"
        );
        Ok(())
    }

    async fn insert_genre(event_id: i64, max_length: i64) -> laravel::Result<i64> {
        let id = db::query!(
            r#"INSERT INTO session_field (name, slug, field_type, "order", event_id, is_multiple, allow_custom,
                   help_text, question, max_length, icon, is_public, show_on_cards)
               VALUES ('Genre', 'genre', 'text', 0, {event_id}, FALSE, FALSE, '', 'Genre?', {max_length}, '',
                   TRUE, TRUE)
               RETURNING id"#
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    #[laravel::test(app = panel_app)]
    async fn a_presenter_answers_the_events_session_fields_only_when_the_form_carries_them(
        app: Application,
    ) -> laravel::Result<()> {
        let events = seed().await?;
        db::query!("UPDATE event SET allow_facilitator_session_edit = TRUE")
            .update()
            .await?;
        let own = insert_presented_session(events.ours, "own", Some(1)).await?;
        let ours = insert_genre(events.ours, 6).await?;
        let siblings = insert_genre(events.sibling, 0).await?;
        let stored =
            "SELECT COUNT(*) FROM session_field_value WHERE session_id = $1 AND CAST(value AS TEXT) = '\"Horror\"'";
        let logged = "SELECT COUNT(*) FROM content_change_log WHERE session_id = $1";

        app.post(format!("/event/ours/session/{own}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .header("hx-request", "true")
            .header("accept", "application/json")
            .form([
                ("title", "own"),
                ("facilitator_name", "Host"),
                ("session_fields_submitted", "1"),
                ("session_genre", "Horror and more"),
            ])
            .await
            .assert_status(422)
            .assert_json_path(
                "errors.session_genre.0",
                "Upewnij się, że ta wartość ma co najwyżej 6 znaków (obecnie ma 15).",
            );
        assert_eq!(count(logged, own).await?, 0, "a refused answer saves nothing");

        app.post(format!("/event/ours/session/{own}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .header("hx-request", "true")
            .form([
                ("title", "own"),
                ("facilitator_name", "Host"),
                ("session_fields_submitted", "1"),
                ("session_genre", "Horror"),
            ])
            .await
            .assert_no_content();
        assert_eq!(count(stored, own).await?, 1, "the answer is stored");
        let under = "SELECT COUNT(*) FROM session_field_value WHERE field_id = $1";
        assert_eq!(count(under, ours).await?, 1, "under this event's field");
        assert_eq!(
            count(under, siblings).await?,
            0,
            "never the sibling's field of that slug"
        );
        let answer_logged =
            "SELECT COUNT(*) FROM content_change_log WHERE session_id = $1 AND CAST(changes AS TEXT) LIKE '%Horror%'";
        assert_eq!(count(answer_logged, own).await?, 1, "the answer is in the change log");

        app.post(format!("/event/ours/session/{own}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .header("hx-request", "true")
            .form([("title", "Renamed"), ("facilitator_name", "Host")])
            .await
            .assert_no_content();
        assert_eq!(count(stored, own).await?, 1, "without the marker the answer stays");

        app.get(format!("/event/ours/session/{own}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .header("hx-request", "true")
            .await
            .assert_json_path("fields.0.key", "session_genre")
            .assert_json_path("fields.0.value", "Horror");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn a_deletion_approval_names_only_the_panel_event(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let deleted = "SELECT COUNT(*) FROM event WHERE id = $1 AND deleted_at IS NOT NULL";

        app.post("/panel/event/theirs/settings/do/approve-deletion")
            .cookie("sessionid", SESSION_KEY)
            .form([("event_name", "theirs")])
            .await
            .assert_redirect_to("/panel/");
        app.post("/panel/event/ours/settings/do/approve-deletion")
            .cookie("sessionid", SESSION_KEY)
            .from("/panel/event/ours/settings/")
            .form([("event_name", "sibling")])
            .await
            .assert_redirect_back_with_errors(&["event_name"]);
        assert_eq!(count(deleted, events.foreign).await?, 0, "another sphere's event stays");
        assert_eq!(count(deleted, events.ours).await?, 0, "a mistyped name deletes nothing");

        app.post("/panel/event/ours/settings/do/approve-deletion")
            .cookie("sessionid", SESSION_KEY)
            .form([("event_name", "ours")])
            .await
            .assert_redirect_to("/panel/");
        assert_eq!(
            count(deleted, events.ours).await?,
            1,
            "a solo manager's approval deletes it"
        );
        assert_eq!(
            count(deleted, events.sibling).await?,
            0,
            "the sphere's other event stays"
        );
        Ok(())
    }
    #[laravel::test(app = panel_app)]
    async fn an_encounter_of_another_sphere_takes_no_signup(app: Application) -> laravel::Result<()> {
        seed().await?;
        db::query!("UPDATE sphere SET encounters_policy = 'everyone'")
            .update()
            .await?;
        let theirs = db::query!(
            "INSERT INTO encounter (title, description, game, start_time, end_time, place, max_participants,
                   share_code, header_image, creation_time, creator_id, sphere_id, header_image_original_name,
                   is_public)
             VALUES ('Abroad', '', '', '2030-05-01 18:00:00', NULL, '', 0, 'ABROAD', '', '2030-01-01 00:00:00',
                   1, 2, '', FALSE)
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();

        app.post("/encounters/ABROAD/do/rsvp")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_status(404);
        app.get("/e/ABROAD/")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_status(404);
        app.get("/e/ABROAD/qr.svg")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_status(404);
        let signups = "SELECT COUNT(*) FROM encounter_rsvp WHERE encounter_id = $1";
        assert_eq!(
            count(signups, theirs).await?,
            0,
            "no signup lands on another sphere's encounter"
        );
        Ok(())
    }

    /// Django's `EncounterGuests.send`: the creator's own copy and each invitee's invite go out with
    /// a calendar REQUEST; deleting the encounter sends each of them a CANCEL with the same UID.
    #[laravel::test(app = panel_app)]
    async fn an_encounter_mails_its_guests_calendar_invites_and_their_cancellation(
        app: Application,
    ) -> laravel::Result<()> {
        seed().await?;
        insert_person(2, "Friend", "active", None).await?;
        db::query!("UPDATE sphere SET encounters_policy = 'everyone' WHERE id = 1")
            .update()
            .await?;

        app.post("/encounters/create/")
            .cookie("sessionid", SESSION_KEY)
            .form([
                ("title", "Board night"),
                ("start_time", "2030-06-01T18:30"),
                ("place", "Club"),
                ("invitees", "guest@example.com\nfriend@other.test"),
            ])
            .await
            .assert_status(302);
        app::jobs::run_due("test", laravel::now().timestamp()).await?;
        let invites = mailed().await?;
        assert_eq!(invites.len(), 3, "the creator and two invitees: {invites:?}");
        for invite in &invites {
            assert!(
                invite.contains("Content-Type: text/calendar; method=\"REQUEST\""),
                "{invite}"
            );
            assert!(invite.contains("Subject: Invitation: Board night"), "{invite}");
        }
        assert!(
            invites
                .iter()
                .any(|invite| invite.contains("To: guest@example.com") && invite.contains("PARTSTAT=NEEDS-ACTION")),
            "an invitee is asked"
        );
        assert!(
            invites
                .iter()
                .any(|invite| invite.contains("To: friend@other.test") && invite.contains("ATTENDEE;CN=\"Friend\";")),
            "an account address matches regardless of case"
        );
        assert!(
            invites.iter().any(|invite| invite.contains("To: guest@example.com")
                && invite.contains("ATTENDEE;CN=\"guest@example.com\";")),
            "unregistered guests keep their address"
        );
        let mailings = count(
            "SELECT COALESCE(SUM(count), 0) FROM encounter_invite_mailing WHERE creator_id = $1",
            1,
        )
        .await?;
        assert_eq!(mailings, 2, "the invitees' messages count against the creator's day");

        let encounter = count("SELECT id FROM encounter WHERE creator_id = $1", 1).await?;
        app.post(format!("/encounters/{encounter}/do/delete"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_status(302);
        app::jobs::run_due("test", laravel::now().timestamp()).await?;
        let cancellations: Vec<String> = mailed()
            .await?
            .into_iter()
            .filter(|mail| mail.contains("method=\"CANCEL\""))
            .collect();
        assert_eq!(cancellations.len(), 3, "each guest hears");
        assert!(
            cancellations
                .iter()
                .all(|mail| mail.contains("Subject: Cancelled: Board night") && mail.contains("STATUS:CANCELLED")),
            "{cancellations:?}"
        );
        Ok(())
    }

    async fn forget_mail() -> laravel::Result<()> {
        drop(std::fs::remove_dir_all(crate::support::mail_dir().await?));
        Ok(())
    }

    fn subjects_to(mails: &[String], address: &str) -> Vec<String> {
        mails
            .iter()
            .filter(|mail| mail.contains(&format!("To: {address}")))
            .filter_map(|mail| {
                mail.lines()
                    .find(|line| line.starts_with("Subject: "))
                    .map(str::to_owned)
            })
            .collect()
    }

    /// An encounter with two invitees, its first mails already sent and forgotten.
    async fn board_night(app: &Application) -> laravel::Result<(i64, String)> {
        seed().await?;
        db::query!("UPDATE sphere SET encounters_policy = 'everyone' WHERE id = 1")
            .update()
            .await?;
        app.post("/encounters/create/")
            .cookie("sessionid", SESSION_KEY)
            .form([
                ("title", "Board night"),
                ("start_time", "2030-06-01T18:30"),
                ("place", "Club"),
                ("invitees", "guest@example.com\nfriend@example.com"),
            ])
            .await
            .assert_status(302);
        app::jobs::run_due("test", laravel::now().timestamp()).await?;
        forget_mail().await?;
        let id = count("SELECT id FROM encounter WHERE creator_id = $1", 1).await?;
        let code: String = db::query!("SELECT share_code FROM encounter WHERE id = {id}")
            .scalar()
            .await?
            .unwrap_or_default();
        Ok((id, code))
    }

    /// Django's `update_owned`: a change a calendar shows mails every guest an update, an
    /// address taken off the list hears it is no longer invited, and a new one is invited.
    #[laravel::test(app = panel_app)]
    async fn an_encounter_edit_mails_its_guests_the_change_the_dropped_and_the_new(
        app: Application,
    ) -> laravel::Result<()> {
        let (id, code) = board_night(&app).await?;

        let page = app
            .get(format!("/encounters/{id}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .await;
        assert_eq!(
            page.assert_inertia()
                .prop("values.invitees")
                .and_then(serde_json::Value::as_str),
            Some("friend@example.com\nguest@example.com"),
            "the edit form offers the addresses still asked"
        );
        app.post(format!("/encounters/{id}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .form([
                ("title", "Board night"),
                ("start_time", "2030-06-01T19:00"),
                ("place", "Club"),
                ("invitees", "friend@example.com, new@example.com"),
            ])
            .await
            .assert_redirect_to(format!("/e/{code}/"));
        app::jobs::run_due("test", laravel::now().timestamp()).await?;
        let mails = mailed().await?;
        assert_eq!(mails.len(), 4, "{mails:?}");
        assert_eq!(
            subjects_to(&mails, "guest@example.com"),
            ["Subject: Cancelled: Board night"]
        );
        assert_eq!(
            subjects_to(&mails, "friend@example.com"),
            ["Subject: Updated: Board night"]
        );
        assert_eq!(
            subjects_to(&mails, "new@example.com"),
            ["Subject: Invitation: Board night"]
        );
        assert!(
            mails
                .iter()
                .any(|mail| mail.contains("You are no longer invited to Board night.")
                    && mail.contains("method=\"CANCEL\"")),
            "the dropped address hears why"
        );
        let invited = "SELECT COUNT(*) FROM encounter_invitee WHERE encounter_id = $1 AND status = 'invited'";
        assert_eq!(count(invited, id).await?, 2, "the list is the one the form sent");

        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn calendar_updates_use_the_language_of_each_guest_address(app: Application) -> laravel::Result<()> {
        let (id, code) = board_night(&app).await?;
        insert_person(2, "Friend", "active", None).await?;
        db::query!("UPDATE \"user\" SET email = 'Friend@example.com', language = 'pl' WHERE id = 2")
            .update()
            .await?;

        app.post(format!("/encounters/{id}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .form([
                ("title", "Board night"),
                ("start_time", "2030-06-01T19:00"),
                ("place", "Club"),
                ("invitees", "friend@example.com, guest@example.com"),
            ])
            .await
            .assert_redirect_to(format!("/e/{code}/"));
        app::jobs::run_due("test", laravel::now().timestamp()).await?;
        let mails = mailed().await?;
        assert_eq!(
            subjects_to(&mails, "friend@example.com"),
            ["Subject: Zmiana: Board night"]
        );
        assert_eq!(
            subjects_to(&mails, "guest@example.com"),
            ["Subject: Updated: Board night"]
        );
        Ok(())
    }

    /// Django's `_calendar_view`: a change no calendar shows mails nobody.
    #[laravel::test(app = panel_app)]
    async fn an_encounter_edit_no_calendar_shows_mails_nobody(app: Application) -> laravel::Result<()> {
        let (id, _) = board_night(&app).await?;

        app.post(format!("/encounters/{id}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .form([
                ("title", "Board night"),
                ("start_time", "2030-06-01T18:30"),
                ("place", "Club"),
                ("max_participants", "6"),
                ("invitees", "guest@example.com, friend@example.com"),
            ])
            .await
            .assert_status(302);
        app::jobs::run_due("test", laravel::now().timestamp()).await?;
        assert_eq!(
            mailed().await?.len(),
            0,
            "a capacity change is no reason to mail anyone"
        );
        Ok(())
    }

    const REPLY_HOOK_SECRET: &str = "hook-secret";

    /// Django's `SignedReplyAddress.address_for`: the guest's own organizer address.
    fn reply_address(code: &str, email: &str) -> String {
        const ALPHABET: &[u8; 32] = b"abcdefghijklmnopqrstuvwxyz234567";
        let digest = salted_hmac("ludamus.encounter-reply", format!("{code}@ludamus\n{email}").as_bytes());
        let (mut buffer, mut bits, mut token) = (0_u32, 0_u32, String::new());
        for byte in digest.iter().take(10) {
            buffer = (buffer << 8) | u32::from(*byte);
            bits = bits.saturating_add(8);
            while bits >= 5 {
                bits = bits.saturating_sub(5);
                let index = usize::try_from((buffer >> bits) & 31).unwrap_or_default();
                token.extend(ALPHABET.get(index).map(|letter| char::from(*letter)));
            }
        }
        format!("rsvp+{token}@reply.test")
    }

    fn calendar_reply(code: &str, email: &str, partstat: &str) -> String {
        format!(
            "From: {email}\r\nSubject: Accepted\r\nContent-Type: multipart/mixed; boundary=\"XX\"\r\n\r\n\
             --XX\r\nContent-Type: text/plain\r\n\r\nSee you\r\n\
             --XX\r\nContent-Type: text/calendar; method=REPLY; charset=utf-8\r\n\r\n\
             BEGIN:VCALENDAR\r\nMETHOD:REPLY\r\nBEGIN:VEVENT\r\nUID:{code}@ludamus\r\n\
             ATTENDEE;CN=\"Guest: one\";PARTSTAT={partstat}:mailto:{email}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n\
             --XX--\r\n"
        )
    }

    /// An encounter of one seat with two invitees, its first mails sent and forgotten.
    async fn one_seat_night(app: &Application) -> laravel::Result<String> {
        seed().await?;
        db::query!("UPDATE sphere SET encounters_policy = 'everyone' WHERE id = 1")
            .update()
            .await?;
        app.post("/encounters/create/")
            .cookie("sessionid", SESSION_KEY)
            .form([
                ("title", "Board night"),
                ("start_time", "2030-06-01T18:30"),
                ("max_participants", "1"),
                ("invitees", "first@example.com second@example.com"),
            ])
            .await
            .assert_status(302);
        app::jobs::run_due("test", laravel::now().timestamp()).await?;
        forget_mail().await?;
        let code: Option<String> = db::query!("SELECT share_code FROM encounter WHERE creator_id = 1")
            .scalar()
            .await?;
        Ok(code.unwrap_or_default())
    }

    async fn invitee_status(email: &str) -> laravel::Result<Option<String>> {
        db::query!("SELECT status FROM encounter_invitee WHERE email = {email}")
            .scalar()
            .await
    }

    /// Django's `EncounterCalendarReplyView`: a wrong secret, a reply signed for another guest
    /// and a mail with no calendar reply change nothing.
    #[laravel::test(app = reply_app)]
    async fn a_calendar_reply_not_signed_for_its_guest_changes_nothing(app: Application) -> laravel::Result<()> {
        let code = one_seat_night(&app).await?;
        let first = calendar_reply(&code, "first@example.com", "ACCEPTED");
        let reply = |to: String, body: String, bearer: &str| {
            app.post("/hooks/calendar-replies")
                .header("authorization", format!("Bearer {bearer}"))
                .header("x-envelope-to", to)
                .body(body)
        };

        reply(reply_address(&code, "first@example.com"), first.clone(), "wrong")
            .await
            .assert_status(401);
        reply(reply_address(&code, "second@example.com"), first, REPLY_HOOK_SECRET)
            .await
            .assert_status(403)
            .assert_json_path("outcome", "forged");
        reply(
            reply_address(&code, "first@example.com"),
            "Subject: hi\r\n\r\nhello".to_owned(),
            REPLY_HOOK_SECRET,
        )
        .await
        .assert_status(422);
        assert_eq!(
            invitee_status("first@example.com").await?.as_deref(),
            Some("invited"),
            "a refused reply changes nothing"
        );
        Ok(())
    }

    /// Django's `EncounterReplyService`: an acceptance takes a spot while there is one, else
    /// the guest hears the encounter is full; a decline gives the spot up.
    #[laravel::test(app = reply_app)]
    async fn a_calendar_reply_takes_a_spot_or_hears_the_encounter_is_full(app: Application) -> laravel::Result<()> {
        let code = one_seat_night(&app).await?;
        let reply = |email: &str, partstat: &str| {
            app.post("/hooks/calendar-replies")
                .header("authorization", format!("Bearer {REPLY_HOOK_SECRET}"))
                .header("x-envelope-to", reply_address(&code, email))
                .body(calendar_reply(&code, email, partstat))
        };

        reply("first@example.com", "ACCEPTED")
            .await
            .assert_json_path("outcome", "accepted");
        reply("second@example.com", "ACCEPTED")
            .await
            .assert_json_path("outcome", "full");
        assert_eq!(invitee_status("first@example.com").await?.as_deref(), Some("accepted"));
        assert_eq!(
            invitee_status("second@example.com").await?.as_deref(),
            Some("invited"),
            "no spot is taken"
        );
        app::jobs::run_due("test", laravel::now().timestamp()).await?;
        let mails = mailed().await?;
        assert_eq!(
            subjects_to(&mails, "second@example.com"),
            ["Subject: Cancelled: Board night"]
        );
        assert!(
            mails
                .iter()
                .any(|mail| mail.contains("Board night is full, so your acceptance could not be saved.")),
            "{mails:?}"
        );
        assert!(
            subjects_to(&mails, "first@example.com").is_empty(),
            "the calendar already shows an acceptance"
        );

        reply("first@example.com", "DECLINED")
            .await
            .assert_json_path("outcome", "declined");
        assert_eq!(invitee_status("first@example.com").await?.as_deref(), Some("declined"));
        Ok(())
    }

    /// What a calendar reply changes where people look: the shared page counts the accepted
    /// guest's spot, and the organizer's guest list shows each answer.
    #[laravel::test(app = reply_app)]
    async fn a_calendar_reply_shows_on_the_encounter_page(app: Application) -> laravel::Result<()> {
        let code = one_seat_night(&app).await?;
        let page = |share: String| app.get(format!("/e/{share}/")).cookie("sessionid", SESSION_KEY);
        let before = page(code.clone()).await;
        assert_eq!(
            before
                .assert_inertia()
                .prop("encounter.spotsRemaining")
                .and_then(serde_json::Value::as_i64),
            Some(1)
        );

        for (email, partstat) in [("first@example.com", "ACCEPTED"), ("second@example.com", "DECLINED")] {
            app.post("/hooks/calendar-replies")
                .header("authorization", format!("Bearer {REPLY_HOOK_SECRET}"))
                .header("x-envelope-to", reply_address(&code, email))
                .body(calendar_reply(&code, email, partstat))
                .await
                .assert_status(200);
        }

        let after = page(code.clone()).await;
        let shown = after.assert_inertia();
        assert_eq!(
            shown
                .prop("encounter.spotsRemaining")
                .and_then(serde_json::Value::as_i64),
            Some(0)
        );
        assert_eq!(shown.prop("encounter.isFull"), Some(&serde_json::json!(true)));
        assert_eq!(
            shown.prop("encounter.invitees"),
            Some(&serde_json::json!([
                {"email": "first@example.com", "status": "accepted"},
                {"email": "second@example.com", "status": "declined"},
            ])),
            "the organizer sees each answer"
        );
        let anonymous = app.get(format!("/e/{code}/")).await;
        let public = anonymous.assert_inertia();
        assert_eq!(public.prop("encounter.isFull"), Some(&serde_json::json!(true)));
        assert_eq!(
            public.prop("encounter.invitees"),
            Some(&serde_json::json!([])),
            "guests' addresses stay with the organizer"
        );
        Ok(())
    }

    /// Django's `read_owned`: only the creator edits, and another sphere's encounter is not found.
    #[laravel::test(app = panel_app)]
    async fn an_encounter_is_edited_only_by_its_creator_in_its_sphere(app: Application) -> laravel::Result<()> {
        seed().await?;
        db::query!("UPDATE sphere SET encounters_policy = 'everyone'")
            .update()
            .await?;
        insert_person(2, "other", "active", None).await?;
        let mut ids = Vec::new();
        for (code, creator, sphere) in [("OTHERS", 2, 1), ("ABROAD", 1, 2)] {
            let id = db::query!(
                "INSERT INTO encounter (title, description, game, start_time, end_time, place, max_participants,
                       share_code, header_image, creation_time, creator_id, sphere_id, header_image_original_name,
                       is_public)
                 VALUES ('Kept', '', '', '2030-05-01 18:00:00', NULL, '', 0, {code}, '', '2030-01-01 00:00:00',
                       {creator}, {sphere}, '', FALSE)
                 RETURNING id"
            )
            .insert_returning_id()
            .await?
            .unwrap_or_default();
            ids.push(id);
        }
        for id in ids {
            app.get(format!("/encounters/{id}/edit/"))
                .cookie("sessionid", SESSION_KEY)
                .await
                .assert_status(404);
            app.post(format!("/encounters/{id}/edit/"))
                .cookie("sessionid", SESSION_KEY)
                .form([("title", "Taken"), ("start_time", "2030-06-01T19:00")])
                .await
                .assert_status(404);
        }
        assert_eq!(
            count("SELECT COUNT(*) FROM encounter WHERE title = 'Kept' AND $1 = 1", 1).await?,
            2,
            "neither changes"
        );
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn an_encounter_of_another_sphere_is_not_deleted_and_its_guests_hear_nothing(
        app: Application,
    ) -> laravel::Result<()> {
        seed().await?;
        db::query!("UPDATE sphere SET encounters_policy = 'everyone'")
            .update()
            .await?;
        let theirs = db::query!(
            "INSERT INTO encounter (title, description, game, start_time, end_time, place, max_participants,
                   share_code, header_image, creation_time, creator_id, sphere_id, header_image_original_name,
                   is_public)
             VALUES ('Abroad', '', '', '2030-05-01 18:00:00', NULL, '', 0, 'ABROAD', '', '2030-01-01 00:00:00',
                   1, 2, '', FALSE)
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();

        app.post(format!("/encounters/{theirs}/do/delete"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_status(404);
        assert_eq!(
            count("SELECT COUNT(*) FROM encounter WHERE id = $1", theirs).await?,
            1,
            "it stays"
        );
        assert_eq!(
            count("SELECT COUNT(*) FROM rust_job WHERE $1 = 1", 1).await?,
            0,
            "nothing is queued"
        );
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn guild_membership_needs_a_nonempty_handle_or_email(app: Application) -> laravel::Result<()> {
        seed().await?;
        db::query!(
            "INSERT INTO guild (id, name, slug, logo, creation_time, modification_time, sphere_id, logo_original_name)
             VALUES (1, 'Home', 'home', '', '2030-01-01 00:00:00', '2030-01-01 00:00:00', 1, '')"
        )
        .insert()
        .await?;
        for (identifier, expected) in [("@", 0), ("MANAGER@Panel.test", 1)] {
            app.post("/multiverse/panel/guilds/1/do/add-member/")
                .cookie("sessionid", SESSION_KEY)
                .form([("identifier", identifier)])
                .await
                .assert_redirect_to("/multiverse/panel/guilds/1/edit/");
            assert_eq!(
                count(
                    "SELECT COUNT(*) FROM guild_membership WHERE guild_id = $1 AND member_id = 1",
                    1
                )
                .await?,
                expected
            );
        }
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn a_guild_of_another_sphere_is_not_found_and_keeps_its_roster(app: Application) -> laravel::Result<()> {
        seed().await?;
        let theirs = db::query!(
            "INSERT INTO guild (name, slug, logo, creation_time, modification_time, sphere_id, logo_original_name)
             VALUES ('Abroad', 'abroad', '', '2030-01-01 00:00:00', '2030-01-01 00:00:00', 2, '')
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();
        let membership = db::query!(
            "INSERT INTO guild_membership (creation_time, guild_id, member_id, sphere_id)
             VALUES ('2030-01-01 00:00:00', {theirs}, 1, 2) RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();

        for path in [
            format!("/multiverse/panel/guilds/{theirs}/do/delete/"),
            format!("/multiverse/panel/guilds/{theirs}/edit/"),
            format!("/multiverse/panel/guilds/{theirs}/members/{membership}/do/remove/"),
        ] {
            app.post(path)
                .cookie("sessionid", SESSION_KEY)
                .form([("name", "Renamed")])
                .await
                .assert_redirect_to("/multiverse/panel/guilds/");
        }
        app.post(format!("/multiverse/panel/guilds/{theirs}/do/add-member/"))
            .cookie("sessionid", SESSION_KEY)
            .form([("identifier", "someone@example.com")])
            .await
            .assert_redirect_to("/multiverse/panel/guilds/");
        assert_eq!(
            count("SELECT COUNT(*) FROM guild WHERE id = $1 AND name = 'Abroad'", theirs).await?,
            1
        );
        assert_eq!(
            count("SELECT COUNT(*) FROM guild_membership WHERE guild_id = $1", theirs).await?,
            1,
            "another sphere's roster is left as it was"
        );
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn a_guild_attach_takes_neither_another_spheres_guild_nor_another_events_facilitator(
        app: Application,
    ) -> laravel::Result<()> {
        let events = seed().await?;
        let ours = insert_facilitator(events.ours, "bob").await?;
        let sibling = insert_facilitator(events.sibling, "eve").await?;
        let mut guilds = Vec::new();
        for sphere_id in [1_i64, 2] {
            let slug = format!("guild-{sphere_id}");
            let id = db::query!(
                "INSERT INTO guild (name, slug, logo, creation_time, modification_time, sphere_id, logo_original_name)
                 VALUES ({slug}, {slug}, '', '2030-01-01 00:00:00', '2030-01-01 00:00:00', {sphere_id}, '')
                 RETURNING id"
            )
            .insert_returning_id()
            .await?;
            guilds.push(id.unwrap_or_default());
        }
        let (home, abroad) = (guilds[0], guilds[1]);

        app.post("/panel/event/ours/facilitators/bob/do/assign-guild")
            .cookie("sessionid", SESSION_KEY)
            .form([("guild_pk", abroad.to_string())])
            .await
            .assert_redirect_to("/panel/event/ours/facilitators/");
        app.post("/panel/event/ours/facilitators/eve/do/assign-guild")
            .cookie("sessionid", SESSION_KEY)
            .form([("guild_pk", home.to_string())])
            .await
            .assert_redirect_to("/panel/event/ours/facilitators/");
        let marked = "SELECT COUNT(*) FROM facilitator WHERE id = $1 AND guild_id IS NOT NULL";
        assert_eq!(count(marked, ours).await?, 0, "another sphere's guild is not attached");
        assert_eq!(
            count(marked, sibling).await?,
            0,
            "another event's facilitator is not found"
        );

        app.post("/panel/event/ours/facilitators/bob/do/assign-guild")
            .cookie("sessionid", SESSION_KEY)
            .form([("guild_pk", home.to_string())])
            .await
            .assert_redirect_to("/panel/event/ours/facilitators/");
        assert_eq!(count(marked, ours).await?, 1, "the sphere's own guild is attached");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn another_spheres_invitation_is_neither_reissued_nor_withdrawn(app: Application) -> laravel::Result<()> {
        seed().await?;
        let theirs = db::query!(
            "INSERT INTO sphere_invitation (role, token_hash, note, creation_time, expires_at, sphere_id)
             VALUES ('manager', 'abroad-hash', 'Abroad', '2030-01-01 00:00:00', '2999-01-01 00:00:00', 2)
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();
        for action in ["reissue", "revoke"] {
            app.post(format!("/multiverse/panel/team/invitations/{theirs}/do/{action}"))
                .cookie("sessionid", SESSION_KEY)
                .form([("next", "/")])
                .await
                .assert_redirect_to("/multiverse/panel/team/");
        }
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM sphere_invitation WHERE id = $1 AND token_hash = 'abroad-hash'",
                theirs
            )
            .await?,
            1,
            "another sphere's link keeps working"
        );
        Ok(())
    }

    /// Django's `signing.dumps({"user_id": ...}, salt="ludamus.parley-mention-unsubscribe")`.
    fn mention_token(user_id: i64, secret_salt: &str) -> String {
        let value = format!(
            "{}:1tUZ7a",
            URL_SAFE_NO_PAD.encode(format!(r#"{{"user_id":{user_id}}}"#))
        );
        let signature = URL_SAFE_NO_PAD.encode(salted_hmac(secret_salt, value.as_bytes()));
        format!("{value}:{signature}")
    }

    #[laravel::test(app = panel_app)]
    async fn a_mention_mail_link_stops_only_the_mail_it_was_signed_for(app: Application) -> laravel::Result<()> {
        seed().await?;
        let forged = mention_token(1, "another-saltsigner");
        app.post(format!("/parley/mentions/unsubscribe/{forged}/do/unsubscribe"))
            .form([("List-Unsubscribe", "One-Click")])
            .await
            .assert_status(404);
        assert_eq!(
            count("SELECT COUNT(*) FROM parley_mention_mail WHERE user_id = $1", 1).await?,
            0,
            "a link signed under another salt turns nobody's mail off"
        );

        let sound = mention_token(1, "ludamus.parley-mention-unsubscribesigner");
        app.post(format!("/parley/mentions/unsubscribe/{sound}/do/unsubscribe"))
            .form([("List-Unsubscribe", "One-Click")])
            .await
            .assert_status(200);
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM parley_mention_mail WHERE user_id = $1 AND enabled = FALSE",
                1
            )
            .await?,
            1,
            "the signed link turns its own person's mail off"
        );
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn a_join_link_that_grants_nothing_is_gone(app: Application) -> laravel::Result<()> {
        seed().await?;
        // NOTE: the stored hash is SHA-256 of the token "live".
        db::query!(
            "INSERT INTO sphere_invitation (role, token_hash, note, creation_time, expires_at, sphere_id)
             VALUES ('manager', '247610f4dedd4ab7247d07dbda19c81ca9817f85820742cad49d407ffae9e4ed', 'Live', '2030-01-01 00:00:00', '2999-01-01 00:00:00', 1)"
        )
        .insert()
        .await?;

        app.get("/multiverse/join/live/").await.assert_status(200);
        app.get("/multiverse/join/dead/").await.assert_status(410);
        Ok(())
    }

    async fn insert_map(event_id: i64, name: &str) -> laravel::Result<i64> {
        let id = db::query!(
            "INSERT INTO event_map (name, creation_time, modification_time, event_id)
             VALUES ({name}, '2030-01-01 00:00:00', '2030-01-01 00:00:00', {event_id})
             RETURNING id"
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    #[laravel::test(app = panel_app)]
    async fn another_events_map_is_not_renamed_given_venues_or_deleted(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let ours = insert_map(events.ours, "Ground floor").await?;
        let sibling = insert_map(events.sibling, "Annex").await?;
        let sibling_space = insert_space(events.sibling, "annex").await?;
        let our_space = insert_space(events.ours, "hall").await?;

        app.post(format!("/event/ours/maps/{sibling}/do/edit"))
            .cookie("sessionid", SESSION_KEY)
            .form([("name", "Renamed")])
            .await
            .assert_redirect_to("/event/ours/maps/");
        app.post(format!("/event/ours/maps/{sibling}/do/attach"))
            .cookie("sessionid", SESSION_KEY)
            .json(serde_json::json!({ "spaces": [our_space] }))
            .await
            .assert_redirect_to("/event/ours/maps/");
        app.post(format!("/event/ours/maps/{sibling}/do/delete"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/event/ours/maps/");
        app.post(format!("/event/ours/maps/{ours}/do/attach"))
            .cookie("sessionid", SESSION_KEY)
            .json(serde_json::json!({ "spaces": [sibling_space] }))
            .await
            .assert_ok();

        let kept = count(
            "SELECT COUNT(*) FROM event_map WHERE id = $1 AND name = 'Annex'",
            sibling,
        )
        .await?;
        assert_eq!(kept, 1, "the other event's map is still there, unchanged");
        let linked = count("SELECT COUNT(*) FROM event_map_spaces WHERE eventmap_id = $1", sibling).await?;
        assert_eq!(linked, 0, "the other event's map was given no venue");
        let ours_linked = count("SELECT COUNT(*) FROM event_map_spaces WHERE eventmap_id = $1", ours).await?;
        assert_eq!(ours_linked, 0, "our map was not given another event's venue");

        app.post(format!("/event/ours/maps/{ours}/do/attach"))
            .cookie("sessionid", SESSION_KEY)
            .json(serde_json::json!({ "spaces": [our_space] }))
            .await
            .assert_redirect_to("/event/ours/maps/");
        let attached = count("SELECT COUNT(*) FROM event_map_spaces WHERE eventmap_id = $1", ours).await?;
        assert_eq!(attached, 1, "our own venue is attached");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn a_case_is_neither_read_nor_closed_by_anyone_off_staff(app: Application) -> laravel::Result<()> {
        seed().await?;
        let case = db::query!(
            "INSERT INTO moderation_case (created_at, status) VALUES ('2030-01-01 00:00:00', 'open') RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();

        app.get(format!("/staff/cases/{case}/"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_status(404);
        app.post(format!("/staff/cases/{case}/do/close"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_status(404);

        let open = count(
            "SELECT COUNT(*) FROM moderation_case WHERE id = $1 AND status = 'open'",
            case,
        )
        .await?;
        assert_eq!(open, 1, "a sphere manager off staff leaves the case open");
        Ok(())
    }

    async fn insert_listing(author: i64) -> laravel::Result<i64> {
        Ok(db::query!(
            "INSERT INTO listing (seeking, title, what, description, seats, medium, place, starts_at, when_text,
                   contact, status, opened_at, header_image, header_image_original_name, creation_time,
                   author_id, sphere_id, party_id)
             VALUES ('players', 'Table', 'Dungeon', '', NULL, '', '', NULL, 'Fridays', 'email', 'open',
                   '2030-01-01 00:00:00', '', '', '2030-01-01 00:00:00', {author}, 1, NULL)
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default())
    }

    #[laravel::test(app = panel_app)]
    async fn only_its_author_closes_a_listing(app: Application) -> laravel::Result<()> {
        seed().await?;
        db::query!(
            "INSERT INTO \"user\" (id, password, is_superuser, date_joined, email, is_active, is_staff, name, slug,
                   user_type, username, discord_username, avatar_url, claim_token, email_verified,
                   pending_email, age_band, privacy_revision, language, avatar_source, uploaded_avatar)
             VALUES (2, '', FALSE, '2030-01-01 00:00:00.000000', 'author@panel.test', TRUE, FALSE, 'Author',
                   'author', 'active', 'author', '', '', '', TRUE, '', '', '00000000000000000000000000000000', 'en', 'gravatar', '')"
        )
        .insert()
        .await?;
        let own = insert_listing(1).await?;
        let foreign = insert_listing(2).await?;

        app.post(format!("/board/{foreign}/do/close"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_status(404);
        app.post(format!("/board/{own}/do/close"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to(format!("/board/{own}/"));

        let open = count(
            "SELECT COUNT(*) FROM listing WHERE id = $1 AND status = 'open'",
            foreign,
        )
        .await?;
        assert_eq!(open, 1, "someone else's listing stays open");
        let closed = count("SELECT COUNT(*) FROM listing WHERE id = $1 AND status = 'closed'", own).await?;
        assert_eq!(closed, 1, "the author's own listing closes");
        Ok(())
    }

    /// Django's `ListingService.close`: whoever still waits on the listing is marked not chosen
    /// and hears so in the bell; someone already declined is left alone.
    #[laravel::test(app = panel_app)]
    async fn closing_a_listing_dismisses_who_still_waits(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_person(2, "Waiting", "active", None).await?;
        insert_person(3, "Declined", "active", None).await?;
        let listing = insert_listing(1).await?;
        db::query!(
            "INSERT INTO listing_response (message, contact, status, decline_message, creation_time, listing_id,
                   user_id, party_id)
             VALUES ('', 'email', 'waiting', '', '2030-01-01 00:00:00', {listing}, 2, NULL),
                    ('', 'email', 'declined', '', '2030-01-01 00:00:00', {listing}, 3, NULL)"
        )
        .insert()
        .await?;

        app.post(format!("/board/{listing}/do/close"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to(format!("/board/{listing}/"));

        let status = "SELECT COUNT(*) FROM listing_response WHERE user_id = $1 AND status = 'not_chosen'";
        assert_eq!(count(status, 2).await?, 1, "the waiting responder is not chosen");
        assert_eq!(count(status, 3).await?, 0, "the declined responder stays declined");
        let bell = "SELECT COUNT(*) FROM notification WHERE recipient_id = $1 AND kind = 'listing_not_chosen'";
        assert_eq!(count(bell, 2).await?, 1, "and hears so");
        assert_eq!(count(bell, 3).await?, 0, "nobody else does");
        Ok(())
    }

    /// Django's `add_to_party` locks the response: a double click on Invite makes one party
    /// and rings the responder once.
    #[laravel::test(app = panel_app)]
    async fn two_invites_at_once_make_one_party(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_person(2, "Waiting", "active", None).await?;
        let listing = insert_listing(1).await?;
        let response = db::query!(
            "INSERT INTO listing_response (message, contact, status, decline_message, creation_time, listing_id,
                   user_id, party_id)
             VALUES ('', 'email', 'waiting', '', '2030-01-01 00:00:00', {listing}, 2, NULL) RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();
        let invite = || {
            app.post(format!("/board/{listing}/responses/{response}/do/invite"))
                .cookie("sessionid", SESSION_KEY)
        };

        let (first, second) = tokio::join!(invite(), invite());

        first.assert_redirect_to(format!("/board/{listing}/responses/"));
        second.assert_redirect_to(format!("/board/{listing}/responses/"));
        assert_eq!(count("SELECT COUNT(*) FROM party WHERE leader_id = $1", 1).await?, 1);
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM notification WHERE recipient_id = $1 AND kind = 'party_invite'",
                2
            )
            .await?,
            1
        );
        Ok(())
    }

    const LISTING_FORM: [(&str, &str); 5] = [
        ("seeking", "players"),
        ("title", "Table"),
        ("what", "Dungeon"),
        ("when_text", "Fridays"),
        ("contact", "email"),
    ];

    /// Django's `ListingService.update`: an edit that changes nothing rings nobody; one that
    /// does rings each responder still waiting, in the bell only.
    #[laravel::test(app = panel_app)]
    async fn a_listing_edit_rings_its_waiting_responders_only_when_it_changes(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_person(3, "waiting", "active", None).await?;
        insert_person(4, "declined", "active", None).await?;
        insert_person(5, "waiting-pl", "active", None).await?;
        db::query!("UPDATE \"user\" SET language = 'pl' WHERE id = 5")
            .update()
            .await?;
        let own = insert_listing(1).await?;
        insert_response(own, 3).await?;
        insert_response(own, 5).await?;
        let declined = insert_response(own, 4).await?;
        db::query!("UPDATE listing_response SET status = 'declined' WHERE id = {declined}")
            .update()
            .await?;
        let page = app
            .get(format!("/board/{own}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .await;
        assert_eq!(
            page.assert_inertia()
                .prop("values.whenText")
                .and_then(serde_json::Value::as_str),
            Some("Fridays"),
            "the form opens with the listing's values"
        );
        let rung = "SELECT COUNT(*) FROM notification WHERE kind = 'listing_changed' AND recipient_id = $1";

        app.post(format!("/board/{own}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .form(LISTING_FORM)
            .await
            .assert_redirect_to(format!("/board/{own}/"));
        assert_eq!(count(rung, 3).await?, 0, "an edit that changes nothing rings nobody");

        let mut renamed = LISTING_FORM;
        renamed[1] = ("title", "Table for four");
        app.post(format!("/board/{own}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .form(renamed)
            .await
            .assert_redirect_to(format!("/board/{own}/"));
        assert_eq!(count(rung, 3).await?, 1, "the waiting responder hears");
        assert_eq!(count(rung, 4).await?, 0, "a declined responder does not");
        let english =
            "SELECT COUNT(*) FROM notification WHERE title = 'Table for four has changed' AND recipient_id = $1";
        let polish = "SELECT COUNT(*) FROM notification WHERE title = 'Ogłoszenie zmienione: Table for four' AND recipient_id = $1";
        assert_eq!(count(english, 3).await?, 1);
        assert_eq!(count(polish, 5).await?, 1);
        Ok(())
    }

    /// Django's `read_authored`: someone else's listing is neither shown for editing nor changed.
    #[laravel::test(app = panel_app)]
    async fn another_authors_listing_is_not_edited(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_person(2, "author", "active", None).await?;
        let foreign = insert_listing(2).await?;
        app.get(format!("/board/{foreign}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_status(404);
        let mut taken = LISTING_FORM;
        taken[1] = ("title", "Taken");
        app.post(format!("/board/{foreign}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .form(taken)
            .await
            .assert_status(404);
        let kept = "SELECT COUNT(*) FROM listing WHERE title = 'Table' AND id = $1";
        assert_eq!(count(kept, foreign).await?, 1, "the listing keeps its title");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn navbar_counts_unread_beyond_the_newest_ten_notifications(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_person(2, "other", "active", None).await?;
        let empty = app.get("/board/mine/").cookie("sessionid", SESSION_KEY).await;
        assert_eq!(
            empty.assert_inertia().prop("shell.notifications"),
            Some(&serde_json::json!({ "items": [], "unread": 0 }))
        );

        db::query!(
            "INSERT INTO notification (kind, title, body, url, payload, creation_time, recipient_id)
             VALUES ('listing_changed', 'Older', '', '', '{{}}', '2030-01-01 00:00:00', 1),
                    ('listing_changed', 'Other', '', '', '{{}}', '2030-01-03 00:00:00', 2)"
        )
        .insert()
        .await?;
        for _ in 0..10 {
            db::query!(
                "INSERT INTO notification (kind, title, body, url, payload, creation_time, read_at, recipient_id)
                 VALUES ('listing_changed', 'Newer', '', '', '{{}}', '2030-01-02 00:00:00', '2030-01-02 01:00:00', 1)"
            )
            .insert()
            .await?;
        }

        let page = app.get("/board/mine/").cookie("sessionid", SESSION_KEY).await;
        let props = page.assert_inertia();
        assert_eq!(props.prop("shell.notifications.unread"), Some(&serde_json::json!(1)));
        let titles: Vec<_> = props
            .prop("shell.notifications.items")
            .and_then(serde_json::Value::as_array)
            .map_or_default(|items| items.iter().filter_map(|item| item["title"].as_str()).collect());
        assert_eq!(titles, ["Newer"; 10]);
        Ok(())
    }

    /// Django's `NotificationsMarkReadView`: "Mark all read" reads the viewer's bell only, and
    /// goes back to a page of this site, never elsewhere.
    #[laravel::test(app = panel_app)]
    async fn mark_all_read_clears_only_the_viewers_bell(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_person(2, "other", "active", None).await?;
        for recipient in [1, 1, 2] {
            db::query!(
                "INSERT INTO notification (kind, title, body, url, payload, creation_time, read_at, recipient_id)
                 VALUES ('listing_changed', 'Changed', '', '', '{{}}', '2030-01-01 00:00:00', NULL, {recipient})"
            )
            .insert()
            .await?;
        }
        let unread = "SELECT COUNT(*) FROM notification WHERE read_at IS NULL AND recipient_id = $1";

        app.post("/notifications/do/mark-read")
            .cookie("sessionid", SESSION_KEY)
            .form([("next", "/board/")])
            .await
            .assert_redirect_to("/board/");
        assert_eq!(count(unread, 1).await?, 0, "the viewer's bell is read");
        assert_eq!(count(unread, 2).await?, 1, "someone else's bell is untouched");

        app.post("/notifications/do/mark-read")
            .cookie("sessionid", SESSION_KEY)
            .form([("next", "//elsewhere.example/")])
            .await
            .assert_redirect_to("/");
        Ok(())
    }

    /// Django's `EventICSView`: an event of this sphere as a private calendar download; an
    /// unpublished one only to its managers, another sphere's not at all.
    #[laravel::test(app = panel_app)]
    async fn an_events_calendar_file_is_scoped_to_who_may_see_it(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let address = "Hall 2\n\nMain St 5";
        db::query!("UPDATE event SET address = {address} WHERE id = {events.ours}")
            .update()
            .await?;
        let file = app
            .get("/event/ours/calendar.ics")
            .cookie("sessionid", SESSION_KEY)
            .await;
        file.assert_successful()
            .assert_header("content-type", "text/calendar; charset=utf-8")
            .assert_header("content-disposition", "attachment; filename=\"ours.ics\"")
            .assert_header_contains("cache-control", "private")
            .assert_see_in_order(&[
                "BEGIN:VCALENDAR\r\n",
                &format!("UID:event-{}@", events.ours),
                "DTSTART:20300501T080000Z\r\nDTEND:20300503T200000Z\r\nSUMMARY:ours\r\n",
                "LOCATION:Hall 2\\, Main St 5\r\n",
                "/event/ours/\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n",
            ]);
        app.get("/event/ours/calendar.ics").await.assert_status(404);
        app.get("/event/theirs/calendar.ics")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_status(404);
        Ok(())
    }

    async fn insert_party(leader: i64, token: &str) -> laravel::Result<i64> {
        Ok(db::query!(
            "INSERT INTO party (name, created_at, leader_id, invite_token)
             VALUES ('Crew', '2030-01-01 00:00:00', {leader}, {token}) RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default())
    }

    /// Django's listing party field: the author shows a party they lead and hides it again on
    /// edit; a party someone else leads is refused and saves nothing.
    #[laravel::test(app = panel_app)]
    async fn a_listing_shows_only_a_party_its_author_leads(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_person(2, "author", "active", None).await?;
        let own = insert_party(1, "own-token").await?;
        let foreign = insert_party(2, "foreign-token").await?;
        let page = app.get("/board/create/").cookie("sessionid", SESSION_KEY).await;
        assert_eq!(
            page.assert_inertia()
                .prop("parties")
                .and_then(serde_json::Value::as_array)
                .map(Vec::len),
            Some(1),
            "only the author's own party is offered"
        );
        let form = |party: String| {
            let mut form: Vec<(&str, String)> = LISTING_FORM
                .iter()
                .map(|(key, value)| (*key, (*value).to_owned()))
                .collect();
            form.push(("party", party));
            form
        };

        app.post("/board/create/")
            .cookie("sessionid", SESSION_KEY)
            .form(form(foreign.to_string()))
            .await
            .assert_invalid(&["party"]);
        assert_eq!(count("SELECT COUNT(*) FROM listing WHERE author_id = $1", 1).await?, 0);

        app.post("/board/create/")
            .cookie("sessionid", SESSION_KEY)
            .form(form(own.to_string()))
            .await
            .assert_status(302);
        let shown = "SELECT COUNT(*) FROM listing WHERE author_id = 1 AND party_id = $1";
        assert_eq!(count(shown, own).await?, 1, "the listing shows the author's party");
        let id = db::query!("SELECT id FROM listing WHERE author_id = 1")
            .scalar::<i64>()
            .await?
            .unwrap_or_default();

        app.post(format!("/board/{id}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .form(form(foreign.to_string()))
            .await
            .assert_invalid(&["party"]);
        assert_eq!(count(shown, own).await?, 1, "a refused edit keeps the party");
        app.post(format!("/board/{id}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .form(form(String::new()))
            .await
            .assert_redirect_to(format!("/board/{id}/"));
        let hidden = "SELECT COUNT(*) FROM listing WHERE id = $1 AND party_id IS NULL";
        assert_eq!(count(hidden, id).await?, 1, "the edit hides the party");
        Ok(())
    }

    async fn insert_response(listing: i64, user: i64) -> laravel::Result<i64> {
        Ok(db::query!(
            "INSERT INTO listing_response (message, contact, status, decline_message, creation_time, listing_id,
                   user_id, party_id)
             VALUES ('Hi', 'email', 'waiting', '', '2030-01-01 00:00:00', {listing}, {user}, NULL)
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default())
    }

    /// A response names a listing and a response by id: only the listing's author answers,
    /// only a response to that listing, and only into a party the author leads.
    #[laravel::test(app = panel_app)]
    async fn only_its_author_answers_a_listings_responses(app: Application) -> laravel::Result<()> {
        seed().await?;
        for (id, slug) in [(2, "author"), (3, "player")] {
            let email = format!("{slug}@panel.test");
            db::query!(
                "INSERT INTO \"user\" (id, password, is_superuser, date_joined, email, is_active, is_staff, name, slug,
                       user_type, username, discord_username, avatar_url, claim_token, email_verified,
                       pending_email, age_band, privacy_revision, language, avatar_source, uploaded_avatar)
                 VALUES ({id}, '', FALSE, '2030-01-01 00:00:00.000000', {email}, TRUE, FALSE, {slug},
                       {slug}, 'active', {slug}, '', '', '', TRUE, '', '', '00000000000000000000000000000000', 'en', 'gravatar', '')"
            )
            .insert()
            .await?;
        }
        let own = insert_listing(1).await?;
        let foreign = insert_listing(2).await?;
        let to_own = insert_response(own, 3).await?;
        let to_foreign = insert_response(foreign, 3).await?;
        let foreign_party = db::query!(
            "INSERT INTO party (name, created_at, leader_id, invite_token)
             VALUES ('Theirs', '2030-01-01 00:00:00', 2, 'foreign-token') RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();

        for url in [
            format!("/board/{foreign}/responses/{to_foreign}/do/decline"),
            format!("/board/{own}/responses/{to_foreign}/do/decline"),
            format!("/board/{own}/responses/{to_foreign}/do/invite"),
            format!("/board/{foreign}/responses/"),
        ] {
            let sent = if url.ends_with('/') {
                app.get(url)
            } else {
                app.post(url)
            };
            sent.cookie("sessionid", SESSION_KEY).await.assert_status(404);
        }
        let picked = foreign_party.to_string();
        app.post(format!("/board/{own}/responses/{to_own}/do/invite"))
            .cookie("sessionid", SESSION_KEY)
            .form([("party", picked.as_str())])
            .await
            .assert_redirect_to(format!("/board/{own}/responses/"));

        let waiting = count(
            "SELECT COUNT(*) FROM listing_response WHERE listing_id = $1 AND status = 'waiting'",
            foreign,
        )
        .await?;
        assert_eq!(waiting, 1, "a response to someone else's listing stays waiting");
        let joined = count(
            "SELECT COUNT(*) FROM party_membership WHERE party_id = $1",
            foreign_party,
        )
        .await?;
        assert_eq!(joined, 0, "nobody is invited into a party the author does not lead");
        let parties = count("SELECT COUNT(*) FROM party WHERE leader_id = $1", 1).await?;
        assert_eq!(parties, 0, "no party is formed from a foreign response");

        app.post(format!("/board/{own}/responses/{to_own}/do/decline"))
            .cookie("sessionid", SESSION_KEY)
            .form([("message", "Full")])
            .await
            .assert_redirect_to(format!("/board/{own}/responses/"));
        let declined = count(
            "SELECT COUNT(*) FROM listing_response WHERE id = $1 AND status = 'declined'",
            to_own,
        )
        .await?;
        assert_eq!(declined, 1, "the author answers a response to their own listing");
        Ok(())
    }

    async fn insert_design(event_id: i64) -> laravel::Result<i64> {
        let design = db::query!(
            "INSERT INTO cover_design (data, preview, created_at, event_id)
             VALUES ('{{}}', 'coverdesigns/preview.png', '2030-01-01 00:00:00', {event_id}) RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();
        db::query!(
            "INSERT INTO cover_design_asset (position, image, design_id)
             VALUES (0, 'coverdesignassets/missing.png', {design})"
        )
        .insert()
        .await?;
        Ok(design)
    }

    /// The cover designer lists and serves only the designs of the panel's own sphere: a
    /// design id from another sphere is a 404 however the URL names it.
    #[laravel::test(app = panel_app)]
    async fn cover_designs_stay_inside_their_sphere(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let ours = insert_design(events.sibling).await?;
        let theirs = insert_design(events.foreign).await?;

        app.get("/panel/event/ours/settings/cover-designs/")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_ok()
            .assert_json_count_at("designs", 1)
            .assert_json_path("designs.0.id", ours);
        app.get(format!("/panel/event/ours/settings/cover-designs/{theirs}/images/0"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_status(404);
        Ok(())
    }

    const SECRET_BYTES: &[u8] = &[0];

    async fn insert_export(event_id: i64) -> laravel::Result<i64> {
        db::query!(
            "INSERT INTO connection (id, display_name, sphere_id, secret) VALUES (1, 'Sheets', 1, {SECRET_BYTES})
             ON CONFLICT DO NOTHING"
        )
        .insert()
        .await?;
        let id = db::query!(
            "INSERT INTO event_integration (kind, implementation, display_name, config_json, connection_id,
                   event_id, settings_json, questions_snapshot_json, last_run_json)
             VALUES ('export', 'konwencik-sheet-pusher', 'Agenda', '{{}}', 1, {event_id}, '{{}}', '{{}}', '{{}}')
             RETURNING id"
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    /// The Konwencik export saves only onto the event's own export, and keeps an icon only
    /// for the event's own attraction kinds.
    #[laravel::test(app = panel_app)]
    async fn konwencik_settings_stay_inside_their_event(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let ours = insert_export(events.ours).await?;
        let sibling = insert_export(events.sibling).await?;
        let own_kind = insert_category(events.ours, "rpg").await?.to_string();
        let foreign_kind = insert_category(events.sibling, "larp").await?.to_string();
        let form = [
            ("icons-TOTAL_FORMS", "2"),
            ("icons-0-pk", own_kind.as_str()),
            ("icons-0-icon", "fa.diceD20"),
            ("icons-1-pk", foreign_kind.as_str()),
            ("icons-1-icon", "fa.gamepad"),
            ("colors-TOTAL_FORMS", "0"),
        ];

        app.post(format!("/panel/event/ours/export/{sibling}/"))
            .cookie("sessionid", SESSION_KEY)
            .form(form)
            .await
            .assert_redirect_to("/panel/event/ours/export/");
        let untouched = count(
            "SELECT COUNT(*) FROM event_integration WHERE id = $1 AND settings_json = '{}'",
            sibling,
        )
        .await?;
        assert_eq!(untouched, 1, "another event's export is not written");

        app.post(format!("/panel/event/ours/export/{ours}/"))
            .cookie("sessionid", SESSION_KEY)
            .form(form)
            .await
            .assert_redirect_to(format!("/panel/event/ours/export/{ours}/"));
        let settings: String = db::query!("SELECT settings_json FROM event_integration WHERE id = {ours}")
            .scalar()
            .await?
            .unwrap_or_default();
        assert!(
            settings.contains("fa.diceD20"),
            "the event's own kind keeps its icon: {settings}"
        );
        assert!(
            !settings.contains("fa.gamepad"),
            "another event's kind is dropped: {settings}"
        );
        Ok(())
    }

    /// A save posted to the bare export page lands on the event's first export, and on none
    /// where the event has no export.
    #[laravel::test(app = panel_app)]
    async fn a_bare_konwencik_save_lands_on_the_first_export(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let sibling = insert_export(events.sibling).await?;
        let form = [
            ("icons-TOTAL_FORMS", "0"),
            ("colors-TOTAL_FORMS", "0"),
            ("sync_enabled", "on"),
        ];

        app.post("/panel/event/ours/export/")
            .cookie("sessionid", SESSION_KEY)
            .form(form)
            .await
            .assert_ok();
        let untouched = count(
            "SELECT COUNT(*) FROM event_integration WHERE id = $1 AND settings_json = '{}'",
            sibling,
        )
        .await?;
        assert_eq!(untouched, 1, "an event with no export saves onto nobody's");

        let ours = insert_export(events.ours).await?;
        app.post("/panel/event/ours/export/")
            .cookie("sessionid", SESSION_KEY)
            .form(form)
            .await
            .assert_redirect_to(format!("/panel/event/ours/export/{ours}/"));
        let settings: String = db::query!("SELECT settings_json FROM event_integration WHERE id = {ours}")
            .scalar()
            .await?
            .unwrap_or_default();
        assert!(settings.contains(r#""sync_enabled":true"#), "{settings}");
        Ok(())
    }

    /// A companion is named by its slug; only its own manager renames it.
    #[laravel::test(app = panel_app)]
    async fn another_persons_companion_is_not_renamed(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_person(2, "rook", "active", None).await?;
        insert_person(3, "pip", "connected", Some(2)).await?;
        insert_person(4, "kit", "connected", Some(1)).await?;

        app.post("/crowd/profile/companions/pip/do/update")
            .cookie("sessionid", SESSION_KEY)
            .form([("name", "Mine now")])
            .await
            .assert_status(404);
        app.post("/crowd/profile/companions/kit/do/update")
            .cookie("sessionid", SESSION_KEY)
            .form([("name", "Kitty")])
            .await
            .assert_redirect_to("/crowd/profile/parties/");

        let kept = count("SELECT COUNT(*) FROM \"user\" WHERE id = $1 AND name = 'pip'", 3).await?;
        assert_eq!(kept, 1, "another person's companion keeps its name");
        let renamed = count("SELECT COUNT(*) FROM \"user\" WHERE id = $1 AND name = 'Kitty'", 4).await?;
        assert_eq!(renamed, 1, "the manager's own companion is renamed");
        Ok(())
    }

    /// A listing's tags come from the shared vocabulary; an id outside it saves nothing.
    #[laravel::test(app = panel_app)]
    async fn a_listing_with_an_unknown_tag_is_not_saved(app: Application) -> laravel::Result<()> {
        seed().await?;
        db::query!(
            "INSERT INTO tag_category (id, name, slug) VALUES (1, 'Game system', 'game-system');
             INSERT INTO tag (id, name, slug, search_key, parent_id, category_id)
             VALUES (7, 'Mörk Borg', 'mork-borg', 'mork borg', NULL, 1);"
        )
        .unprepared()
        .await?;
        let listing = |tags: serde_json::Value| {
            serde_json::json!({
                "seeking": "players", "title": "Table", "what": "Dungeon", "when_text": "Fridays",
                "contact": "email", "tags": tags,
            })
        };

        app.post("/board/create/")
            .cookie("sessionid", SESSION_KEY)
            .json(listing(serde_json::json!(["7", "999"])))
            .await
            .assert_invalid(&["tags"]);
        assert_eq!(count("SELECT COUNT(*) FROM listing WHERE author_id = $1", 1).await?, 0);

        app.post("/board/create/")
            .cookie("sessionid", SESSION_KEY)
            .json(listing(serde_json::json!(["7"])))
            .await
            .assert_status(302);
        let tagged = count("SELECT COUNT(*) FROM listing_picked_tags WHERE tag_id = $1", 7).await?;
        assert_eq!(tagged, 1, "a known tag is saved with the listing");
        Ok(())
    }

    fn notice(email: &str) -> serde_json::Value {
        serde_json::json!({
            "url": "https://panel.test/event/ours/", "category": "harassment",
            "explanation": "Abuse in the description", "reporter_name": "Reporter",
            "reporter_email": email, "good_faith": "on",
        })
    }

    /// Django's `_over_limit`: five notices an hour from one address, then a refusal that
    /// opens no case.
    #[laravel::test(app = panel_app)]
    async fn the_report_form_takes_five_notices_an_hour_from_one_address(app: Application) -> laravel::Result<()> {
        seed().await?;
        for number in 0..5 {
            app.post("/report/")
                .header("host", HOST)
                .header("cf-connecting-ip", "203.0.113.7")
                .json(notice(&format!("reporter{number}@panel.test")))
                .await
                .assert_status(302);
        }
        app.post("/report/")
            .header("host", HOST)
            .header("cf-connecting-ip", "203.0.113.7")
            .json(notice("reporter5@panel.test"))
            .await
            .assert_invalid(&["form"]);
        let cases = count("SELECT COUNT(*) FROM moderation_case WHERE id > $1", 0).await?;
        assert_eq!(cases, 5, "the sixth notice in the hour opens no case");
        app.post("/report/")
            .header("host", HOST)
            .header("cf-connecting-ip", "198.51.100.9")
            .json(notice("reporter6@panel.test"))
            .await
            .assert_status(302);
        Ok(())
    }

    /// Django's `_may_receipt`: anyone may type someone else's address, so one address gets
    /// three receipts a day however many notices name it.
    #[laravel::test(app = panel_app)]
    async fn one_address_gets_three_receipts_a_day(app: Application) -> laravel::Result<()> {
        seed().await?;
        for number in 0..4 {
            app.post("/report/")
                .header("host", HOST)
                .header("cf-connecting-ip", format!("203.0.113.{number}"))
                .json(notice("Victim@panel.test"))
                .await
                .assert_status(302);
        }
        let receipts = db::default_connection()?
            .query(
                "SELECT COUNT(*) FROM rust_job WHERE kind = 'mail' AND payload LIKE '%\"to\":\"Victim@panel.test\"%'",
            )
            .scalar::<i64>()
            .await?
            .unwrap_or_default();
        assert_eq!(receipts, 3, "the fourth notice naming the address sends it nothing");
        let cases = count("SELECT COUNT(*) FROM moderation_case WHERE id > $1", 0).await?;
        assert_eq!(cases, 4, "every notice still opens its case");
        Ok(())
    }

    /// A refused write goes back to the page it came from only when `Referer` names this host;
    /// a sign-in keeps the whole address, query and all, encoded.
    #[laravel::test(app = panel_app)]
    async fn a_refusal_returns_only_to_a_page_of_this_host(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let hall = insert_space(events.ours, "hall").await?;
        db::query!("UPDATE sphere_managers SET role = 'coordinator' WHERE user_id = 1")
            .update()
            .await?;

        for elsewhere in ["https://evil.test/phish", "//evil.test/phish", "https:/\\evil.test/"] {
            app.post(format!("/panel/event/ours/venues/{hall}/do/delete"))
                .header("host", HOST)
                .cookie("sessionid", SESSION_KEY)
                .header("referer", elsewhere)
                .await
                .assert_redirect_to("/");
        }
        app.post(format!("/panel/event/ours/venues/{hall}/do/delete"))
            .header("host", HOST)
            .cookie("sessionid", SESSION_KEY)
            .header("referer", "http://panel.test/panel/event/ours/venues/")
            .await
            .assert_redirect_to("http://panel.test/panel/event/ours/venues/");
        let kept = count("SELECT COUNT(*) FROM space WHERE id = $1", hall).await?;
        assert_eq!(kept, 1, "a reader's delete changes nothing");

        app.get("/panel/event/ours/venues/?tab=a&b=c")
            .header("host", HOST)
            .await
            .assert_redirect_to("/crowd/auth0/do/login?next=/panel/event/ours/venues/%3Ftab%3Da%26b%3Dc");
        Ok(())
    }

    /// Organisers undo the same removal at once: the check runs inside the write, so one puts
    /// the session back and the others are told there is nothing left to undo.
    #[laravel::test(app = panel_wal_app)]
    async fn organisers_reverting_one_change_at_once_get_one_success_and_clean_refusals(
        app: Application,
    ) -> laravel::Result<()> {
        let events = seed().await?;
        let session = insert_accepted_session(events.ours, "dragons").await?;
        let room = insert_space(events.ours, "hall").await?;
        let ours = events.ours;
        let log = db::query!(
            "INSERT INTO schedule_change_log (action, old_start_time, old_end_time, creation_time, event_id,
                 old_space_id, session_id, important)
             VALUES ('unassign', '2030-05-01 10:00:00.000000', '2030-05-01 11:00:00.000000', '2030-01-01 00:00:00',
                 {ours}, {room}, {session}, FALSE)
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default()
        .to_string();

        let requests: Vec<_> = (0..8)
            .map(|_| {
                let request = app
                    .post("/panel/event/ours/timetable/do/revert/")
                    .cookie("sessionid", SESSION_KEY)
                    .form([("log_pk", log.as_str())]);
                tokio::spawn(request.into_future())
            })
            .collect();
        let mut statuses = Vec::new();
        for request in requests {
            let response = request.await.map_err(|error| laravel::Error::msg(error.to_string()))?;
            statuses.push(response.status().as_u16());
        }
        statuses.sort_unstable();
        assert_eq!(
            statuses,
            [302, 422, 422, 422, 422, 422, 422, 422],
            "one revert wins, the others are refused cleanly"
        );
        let placed = count("SELECT COUNT(*) FROM agenda_item WHERE session_id = $1", session).await?;
        assert_eq!(placed, 1, "the session is back once");
        Ok(())
    }

    async fn insert_log(
        event_id: i64,
        session_id: i64,
        start: Option<&str>,
        moved_from: Option<i64>,
    ) -> laravel::Result<i64> {
        let start = start
            .and_then(|start| start.parse::<laravel::time::Timestamp>().ok())
            .map(app::stamp::Stamp::at);
        let id = db::query!(
            "INSERT INTO schedule_change_log (action, old_start_time, new_start_time, creation_time, event_id,
                 session_id, important, moved_from_id)
             VALUES ('assign', NULL, {start}, '2030-03-01 00:00:00', {event_id}, {session_id}, FALSE, {moved_from})
             RETURNING id"
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    struct Logs {
        moved: i64,
        left: i64,
        landed: i64,
        new: i64,
        foreign: i64,
        early: i64,
    }

    /// Both events published; in ours a move (two rows), an addition and a row from before
    /// publication, and an addition in the sibling.
    async fn seed_errata() -> laravel::Result<Logs> {
        let events = seed().await?;
        db::query!("UPDATE event SET publication_time = '2030-02-01 00:00:00' WHERE slug IN ('ours', 'sibling')")
            .update()
            .await?;
        let (ours, sibling) = (events.ours, events.sibling);
        let moved = insert_accepted_session(ours, "moved").await?;
        let added = insert_accepted_session(ours, "added").await?;
        let theirs = insert_accepted_session(sibling, "theirs").await?;
        let left = insert_log(ours, moved, None, None).await?;
        let landed = insert_log(ours, moved, Some("2030-05-01T10:00:00Z"), Some(left)).await?;
        let new = insert_log(ours, added, Some("2030-05-01T12:00:00Z"), None).await?;
        let foreign = insert_log(sibling, theirs, Some("2030-05-01T12:00:00Z"), None).await?;
        let early = db::query!(
            "INSERT INTO schedule_change_log (action, creation_time, event_id, session_id, important)
             VALUES ('assign', '2030-01-15 00:00:00', {ours}, {added}, FALSE) RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();
        Ok(Logs {
            moved,
            left,
            landed,
            new,
            foreign,
            early,
        })
    }

    /// Django's `ErrataService`: the page lists a move as one erratum and counts what is still
    /// to announce; a batch is refused whole when it names half a move, a row of another event
    /// or a row from before publication, and a move is ticked off as both its rows.
    #[laravel::test(app = panel_app)]
    async fn errata_are_flagged_whole_and_only_within_their_event(app: Application) -> laravel::Result<()> {
        let Logs {
            moved,
            left,
            landed,
            new,
            foreign,
            early,
        } = seed_errata().await?;

        let page = app
            .get("/panel/event/ours/errata/")
            .cookie("sessionid", SESSION_KEY)
            .await;
        let inertia = page.assert_inertia();
        assert_eq!(
            inertia.prop("pendingCount"),
            Some(&serde_json::json!(2)),
            "a move and an addition"
        );
        let kinds: Vec<String> = inertia
            .prop("errata")
            .and_then(serde_json::Value::as_array)
            .map_or_default(|rows| {
                rows.iter()
                    .map(|row| format!("{}:{}", row["kind"], row["logPks"]))
                    .collect()
            });
        assert_eq!(
            kinds,
            [format!("\"added\":\"{new}\""), format!("\"moved\":\"{left},{landed}\"")],
            "newest first, a move read as the two rows it was logged as"
        );

        for refused in [
            landed.to_string(),
            format!("{new},{foreign}"),
            format!("{new},{early}"),
            "x".to_owned(),
        ] {
            app.post("/panel/event/ours/errata/do/acknowledge")
                .cookie("sessionid", SESSION_KEY)
                .form([("log_pk", refused.as_str()), ("acknowledged", "1")])
                .await
                .assert_status(422);
        }
        app.post("/panel/event/ours/errata/do/important")
            .cookie("sessionid", SESSION_KEY)
            .form([("log_pk", foreign.to_string().as_str()), ("important", "1")])
            .await
            .assert_status(422);
        let flagged = count(
            "SELECT COUNT(*) FROM schedule_change_log WHERE (acknowledgement_time IS NOT NULL OR important) AND $1 > 0",
            1,
        )
        .await?;
        assert_eq!(flagged, 0, "a refused batch writes nothing");

        app.post("/panel/event/ours/errata/do/acknowledge")
            .cookie("sessionid", SESSION_KEY)
            .form([
                ("log_pk", format!("{left},{landed}").as_str()),
                ("acknowledged", "1"),
                ("next", "/panel/event/ours/errata/?page=1"),
            ])
            .await
            .assert_redirect_to("/panel/event/ours/errata/?page=1");
        let announced = count(
            "SELECT COUNT(*) FROM schedule_change_log WHERE acknowledged_by_id = 1 AND session_id = $1",
            moved,
        )
        .await?;
        assert_eq!(announced, 2, "both rows of the move are ticked off");
        Ok(())
    }

    /// Django's `passes_panel_access`: any sphere role reads a panel page, a form page included,
    /// and only its write needs the manager role. Stripe's return addresses are the exception:
    /// those GETs change money settings.
    #[laravel::test(app = panel_app)]
    async fn a_reader_opens_a_form_page_but_cannot_post_it(app: Application) -> laravel::Result<()> {
        seed().await?;
        db::query!("UPDATE sphere_managers SET role = 'comms' WHERE user_id = 1")
            .update()
            .await?;

        app.get("/panel/event/ours/venues/create/")
            .header("host", HOST)
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_ok();
        app.post("/panel/event/ours/venues/create/")
            .header("host", HOST)
            .cookie("sessionid", SESSION_KEY)
            .form([("name", "Hall")])
            .await
            .assert_redirect_to("/");
        app.get("/multiverse/panel/billing/do/resume")
            .header("host", HOST)
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/");
        let made = count("SELECT COUNT(*) FROM space WHERE name = 'Hall' AND $1 = 1", 1).await?;
        assert_eq!(made, 0, "a reader's post changes nothing");
        Ok(())
    }

    /// Django's `ERRATUM_ACK`: a comms member ticks off errata, the one write their role has.
    #[laravel::test(app = panel_app)]
    async fn a_comms_member_ticks_off_errata_but_changes_nothing_else(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        db::query!("UPDATE sphere_managers SET role = 'comms' WHERE user_id = 1")
            .update()
            .await?;
        db::query!("UPDATE event SET publication_time = '2030-02-01 00:00:00' WHERE slug = 'ours'")
            .update()
            .await?;
        let session = insert_accepted_session(events.ours, "added").await?;
        let log = insert_log(events.ours, session, Some("2030-05-01T12:00:00Z"), None).await?;
        insert_person(7, "rowdy", "active", None).await?;

        app.post("/panel/event/ours/errata/do/important")
            .cookie("sessionid", SESSION_KEY)
            .form([("log_pk", log.to_string().as_str()), ("important", "1")])
            .await
            .assert_redirect_to("/panel/event/ours/errata/");
        app.post("/panel/event/ours/bans/")
            .cookie("sessionid", SESSION_KEY)
            .form([("identifier", "rowdy"), ("reason", "")])
            .await
            .assert_redirect_to("/");
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM schedule_change_log WHERE important AND id = $1",
                log
            )
            .await?,
            1,
            "the erratum is starred"
        );
        assert_eq!(
            count("SELECT COUNT(*) FROM event_ban WHERE user_id = $1", 7).await?,
            0,
            "no ban"
        );
        Ok(())
    }

    /// A toast waits for the page that shows it. A request the browser makes in between on the
    /// same session, from this tab's scripts or from another tab, answers no page and must not
    /// use the toast up.
    #[laravel::test(app = panel_app)]
    async fn a_toast_outlives_a_request_that_shows_no_page(app: Application) -> laravel::Result<()> {
        seed().await?;
        let own = insert_listing(1).await?;
        db::query!("UPDATE listing SET status = 'draft', opened_at = NULL WHERE id = {own}")
            .update()
            .await?;
        let published = app
            .post(format!("/board/{own}/do/publish"))
            .cookie("sessionid", SESSION_KEY)
            .cookie("django_language", "en")
            .await;
        published.assert_redirect_to(format!("/board/{own}/"));
        let between = app
            .get("/command-menu/")
            .cookie("sessionid", SESSION_KEY)
            .with_cookies_from(&published)
            .await;
        between.assert_status(200);
        assert!(
            between
                .header("set-cookie")
                .is_none_or(|cookie| !cookie.contains("session")),
            "the menu's entries leave the session alone, so a slow answer cannot save an older copy over the toast"
        );
        let missing = app
            .get("/pixels-no-such-page/")
            .cookie("sessionid", SESSION_KEY)
            .with_cookies_from(&published)
            .await;
        missing.assert_status(404);
        let page = app
            .get(format!("/board/{own}/"))
            .cookie("sessionid", SESSION_KEY)
            .with_cookies_from(&missing)
            .await;
        let shown = page.assert_inertia().page().flash.get("success").cloned();
        assert_eq!(
            shown.as_ref().and_then(serde_json::Value::as_str),
            Some("Listing published."),
            "the page after the redirect still shows the toast"
        );
        let again = app
            .get(format!("/board/{own}/"))
            .cookie("sessionid", SESSION_KEY)
            .with_cookies_from(&page)
            .await;
        assert!(
            again.assert_inertia().page().flash.get("success").is_none(),
            "and shows it once"
        );
        Ok(())
    }

    /// Django's `MyListingsPageView`: the viewer's own listings, drafts included, and nobody
    /// else's; a visitor is sent to sign in.
    #[laravel::test(app = panel_app)]
    async fn my_listings_are_the_viewers_own(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_person(2, "author", "active", None).await?;
        let own = insert_listing(1).await?;
        insert_listing(2).await?;
        db::query!("UPDATE listing SET status = 'draft', opened_at = NULL WHERE id = {own}")
            .update()
            .await?;
        let page = app.get("/board/mine/").cookie("sessionid", SESSION_KEY).await;
        let ids: Vec<i64> = page
            .assert_inertia()
            .prop("listings")
            .and_then(serde_json::Value::as_array)
            .map_or_default(|rows| rows.iter().filter_map(|row| row["id"].as_i64()).collect());
        assert_eq!(ids, [own], "only the viewer's listing, though it is a draft");
        app.get("/board/mine/")
            .await
            .assert_redirect_to("/crowd/auth0/do/login?next=/board/mine/");
        app.get("/crowd/login-required/?next=/board/mine/")
            .await
            .assert_redirect_to("/crowd/auth0/do/login?next=/board/mine/");
        let visit = app
            .get("/crowd/auth0/do/login?next=/board/mine/")
            .header("x-inertia", "true")
            .await;
        visit.assert_status(409);
        visit.assert_header(
            "x-inertia-location",
            "http://panel.test/crowd/auth0/do/login?next=/board/mine/",
        );
        app.get("/crowd/auth0/do/login?next=/board/mine/")
            .header("sec-fetch-mode", "cors")
            .await
            .assert_status(401);
        Ok(())
    }

    /// The manager's companion `kid` (id 3) in a party and seated at `table`, where the manager
    /// sits too, enrolled by the kid; another person's companion `theirs` (id 4).
    async fn seed_companions() -> laravel::Result<i64> {
        let events = seed().await?;
        insert_person(2, "other", "active", None).await?;
        insert_person(3, "kid", "connected", Some(1)).await?;
        insert_person(4, "theirs", "connected", Some(2)).await?;
        let party = insert_party(1, "kid-party").await?;
        db::query!(
            "INSERT INTO party_membership (consent_mode, status, party_id, member_id)
             VALUES ('ask', 'active', {party}, 3)"
        )
        .insert()
        .await?;
        let session = insert_accepted_session(events.ours, "table").await?;
        db::query!(
            "INSERT INTO session_participant (creation_time, modification_time, status, session_id, user_id, claim_token,
                 party_id, enrolled_by_id)
             VALUES ('2030-01-01 00:00:00', '2030-01-01 00:00:00', 'confirmed', {session}, 3, '', {party}, 1),
                    ('2030-01-01 00:00:00', '2030-01-01 00:00:00', 'confirmed', {session}, 1, '', NULL, 3)"
        )
        .insert()
        .await?;
        Ok(session)
    }

    /// Django's companion actions: a claim link and a delete reach only the viewer's own
    /// companion; another person's is untouched. A delete takes the companion's party
    /// membership and enrolment with it and leaves the rows that only name them.
    #[laravel::test(app = panel_app)]
    async fn only_the_viewers_own_companion_gets_a_claim_link_or_is_deleted(app: Application) -> laravel::Result<()> {
        let session = seed_companions().await?;

        app.post("/crowd/profile/companions/theirs/do/claim-link")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/crowd/profile/parties/");
        app.post("/crowd/profile/companions/kid/do/claim-link")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/crowd/profile/parties/");
        assert_eq!(
            count("SELECT COUNT(*) FROM \"user\" WHERE claim_token <> '' AND id = $1", 4).await?,
            0,
            "another person's companion gets no link"
        );
        let token = db::query!("SELECT claim_token FROM \"user\" WHERE id = 3")
            .scalar::<String>()
            .await?
            .unwrap_or_default();
        assert_eq!(token.len(), 64, "Django's token_urlsafe(48)");
        let page = app.get(format!("/crowd/claim/{token}/")).await;
        assert_eq!(
            page.assert_inertia().prop("claimable"),
            Some(&serde_json::json!({ "name": "kid", "managerName": "Manager" })),
            "a signed-out visitor sees whose profile it is and who offers it"
        );
        app.get(format!("/crowd/claim/{token}/"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/");
        app.post("/crowd/claim/not-a-token/").await.assert_redirect_to("/");
        app.post(format!("/crowd/claim/{token}/"))
            .await
            .assert_redirect_to("/crowd/auth0/do/login?next=%2Fcrowd%2Fprofile%2F");

        app.post("/crowd/profile/companions/theirs/do/delete")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_status(404);
        app.post("/crowd/profile/companions/kid/do/delete")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/crowd/profile/parties/");
        assert_eq!(
            count("SELECT COUNT(*) FROM \"user\" WHERE id = $1", 4).await?,
            1,
            "theirs stays"
        );
        assert_eq!(
            count("SELECT COUNT(*) FROM \"user\" WHERE id = $1", 3).await?,
            0,
            "the companion is gone"
        );
        assert_eq!(
            count("SELECT COUNT(*) FROM party_membership WHERE member_id = $1", 3).await?,
            0,
            "with their membership"
        );
        assert_eq!(
            count("SELECT COUNT(*) FROM session_participant WHERE user_id = $1", 3).await?,
            0,
            "and their enrolment"
        );
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM session_participant WHERE user_id = 1 AND enrolled_by_id IS NULL AND session_id = $1",
                session
            )
            .await?,
            1,
            "the manager's own seat stays, no longer naming who enrolled it"
        );
        Ok(())
    }

    async fn insert_content_log(event_id: i64, session_id: i64) -> laravel::Result<()> {
        db::default_connection()?
            .query(
                "INSERT INTO content_change_log (changes, creation_time, event_id, session_id, user_id)
                 VALUES ('[{\"field\": \"title\", \"field_id\": null, \"old\": \"Old\", \"new\": \"New\"}]',
                         '2030-01-01 00:00:00', $1, $2, 1)",
            )
            .bind(event_id)
            .bind(session_id)
            .insert()
            .await?;
        Ok(())
    }

    /// Django's content log: a session's latest change is listed as revertible and put back,
    /// the revert logged as an edit of its own; another event's change, or one no longer the
    /// latest, is refused and changes nothing; another event's proposal has no history here.
    #[laravel::test(app = panel_app)]
    async fn a_content_change_is_reverted_only_within_its_event_and_only_when_latest(
        app: Application,
    ) -> laravel::Result<()> {
        let events = seed().await?;
        let ours = insert_accepted_session(events.ours, "ours").await?;
        let theirs = insert_accepted_session(events.sibling, "theirs").await?;
        db::query!("UPDATE session SET title = 'New' WHERE id IN ({ours}, {theirs})")
            .update()
            .await?;
        insert_content_log(events.ours, ours).await?;
        insert_content_log(events.sibling, theirs).await?;
        let log = |session: i64| count("SELECT MAX(id) FROM content_change_log WHERE session_id = $1", session);
        let (ours_log, theirs_log) = (log(ours).await?, log(theirs).await?);

        let page = app
            .get("/panel/event/ours/proposals/log/")
            .cookie("sessionid", SESSION_KEY)
            .await;
        let rows = page.assert_inertia().prop("sessions").cloned().unwrap_or_default();
        assert_eq!(
            rows,
            serde_json::json!([{
                "id": ours_log, "time": "01.01 01:00:00", "user": "Manager", "item": "New", "revertible": true,
                "changes": [{ "label": "Tytuł", "old": "Old", "new": "New" }]
            }]),
            "only this event's change, newest and so revertible"
        );

        app.post(format!("/panel/event/ours/proposals/log/{theirs_log}/revert/"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/proposals/log/");
        app.post(format!("/panel/event/ours/proposals/log/{ours_log}/revert/"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/proposals/log/");
        app.post(format!("/panel/event/ours/proposals/log/{ours_log}/revert/"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/proposals/log/");
        assert_eq!(
            count("SELECT COUNT(*) FROM session WHERE title = 'Old' AND id = $1", ours).await?,
            1,
            "the latest change is put back once"
        );
        assert_eq!(
            count("SELECT COUNT(*) FROM session WHERE title = 'New' AND id = $1", theirs).await?,
            1,
            "the other event's session is untouched"
        );
        assert_eq!(
            count("SELECT COUNT(*) FROM content_change_log WHERE session_id = $1", ours).await?,
            2,
            "the revert is logged as a change of its own, and the refused second revert logs nothing"
        );

        app.get(format!("/panel/event/ours/proposals/{theirs}/history/"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/proposals/");
        let history = app
            .get(format!("/panel/event/ours/proposals/{ours}/history/"))
            .cookie("sessionid", SESSION_KEY)
            .await;
        assert_eq!(
            history
                .assert_inertia()
                .prop("entries")
                .and_then(serde_json::Value::as_array)
                .map(Vec::len),
            Some(2),
            "the proposal's own two changes"
        );
        app.get("/panel/event/ours/facilitators/nobody/history/")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/facilitators/");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn a_facilitator_is_marked_guest_only_within_the_event(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let ours = insert_facilitator(events.ours, "rowan").await?;
        let theirs = insert_facilitator(events.sibling, "ash").await?;

        app.post("/panel/event/ours/facilitators/ash/do/mark-guest")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/facilitators/");
        app.post("/panel/event/ours/facilitators/rowan/do/mark-guest")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/facilitators/");

        let guest = "SELECT COUNT(*) FROM facilitator WHERE id = $1 AND accreditation_type = 'guest'";
        assert_eq!(count(guest, ours).await?, 1, "our facilitator is now a guest");
        assert_eq!(
            count(guest, theirs).await?,
            0,
            "the sibling event's facilitator is untouched"
        );
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn set_facilitators_keeps_only_the_events_own(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let ours = insert_accepted_session(events.ours, "ours-talk").await?;
        let theirs = insert_accepted_session(events.sibling, "their-talk").await?;
        let rowan = insert_facilitator(events.ours, "rowan").await?;
        let ash = insert_facilitator(events.sibling, "ash").await?;
        let ids = format!("{rowan},{ash},junk");

        app.post(format!("/panel/event/ours/proposals/{ours}/do/set-facilitators"))
            .cookie("sessionid", SESSION_KEY)
            .form([("facilitator_ids", ids.as_str())])
            .await
            .assert_redirect_to(format!("/panel/event/ours/proposals/{ours}/"));
        app.post(format!("/panel/event/ours/proposals/{theirs}/do/set-facilitators"))
            .cookie("sessionid", SESSION_KEY)
            .form([("facilitator_ids", ids.as_str())])
            .await
            .assert_redirect_to("/panel/event/ours/proposals/");

        let linked = "SELECT COUNT(*) FROM session_facilitators WHERE session_id = $1";
        assert_eq!(count(linked, ours).await?, 1, "only our event's facilitator is linked");
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM session_facilitators WHERE facilitator_id = $1",
                ash
            )
            .await?,
            0,
            "the sibling's facilitator is never linked"
        );
        assert_eq!(count(linked, theirs).await?, 0, "the sibling's proposal is untouched");
        Ok(())
    }

    async fn insert_public_field(event: i64, slug: &str, shown: bool) -> laravel::Result<i64> {
        let id = db::query!(
            r#"INSERT INTO session_field (name, slug, field_type, "order", event_id, is_multiple, allow_custom,
                   help_text, question, max_length, icon, is_public, show_on_cards)
               VALUES ({slug}, {slug}, 'text', 0, {event}, FALSE, FALSE, '', '', 0, '', TRUE, {shown})
               RETURNING id"#
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();
        Ok(id)
    }

    #[laravel::test(app = panel_app)]
    async fn display_settings_touch_only_the_events_public_fields(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let genre = insert_public_field(events.ours, "genre", false).await?;
        let mood = insert_public_field(events.ours, "mood", true).await?;
        let theirs = insert_public_field(events.sibling, "theirs", false).await?;

        app.post("/panel/event/ours/settings/display/")
            .cookie("sessionid", SESSION_KEY)
            .form([("show_on_cards", format!("{genre},{theirs}").as_str())])
            .await
            .assert_redirect_to("/panel/event/ours/settings/display/");
        app.post("/panel/event/ours/settings/display/")
            .cookie("sessionid", SESSION_KEY)
            .form([("show_on_cards", "x")])
            .await
            .assert_redirect_to("/panel/event/ours/settings/display/");

        let shown = "SELECT COUNT(*) FROM session_field WHERE id = $1 AND show_on_cards";
        assert_eq!(count(shown, genre).await?, 1, "the ticked field shows");
        assert_eq!(count(shown, mood).await?, 0, "the unticked field is hidden");
        assert_eq!(count(shown, theirs).await?, 0, "the sibling event's field is untouched");
        let page = app
            .get("/panel/event/ours/settings/display/")
            .cookie("sessionid", SESSION_KEY)
            .await;
        assert_eq!(
            page.assert_inertia()
                .prop("fields")
                .and_then(serde_json::Value::as_array)
                .map(Vec::len),
            Some(2),
            "only our event's public fields are listed"
        );
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn a_refused_anonymous_code_goes_back_only_to_an_event_page_of_this_host(
        app: Application,
    ) -> laravel::Result<()> {
        seed().await?;
        let own = format!("http://{HOST}/event/ours/");

        for (referer, back) in [
            (own.as_str(), "/event/ours/"),
            ("https://evil.example/event/ours/", "/"),
            ("//evil.example/event/ours/", "/"),
        ] {
            app.post("/anonymous/do/load")
                .header("host", HOST)
                .header("referer", referer)
                .form([("code", "no-such-code")])
                .await
                .assert_redirect_to(back);
        }
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn a_404_a_page_raises_is_drawn_inside_the_navbar_and_footer(app: Application) -> laravel::Result<()> {
        seed().await?;
        let missing = app
            .get("/staff/cases/")
            .header("host", HOST)
            .cookie("sessionid", SESSION_KEY)
            .await;
        missing.assert_status(404);
        let page = missing.assert_inertia().page().clone();
        assert_eq!(page.component, "Error");
        assert!(
            page.props["shell"].is_object(),
            "the missing-page copy comes with the shell, as Django's handler404 draws it"
        );
        assert!(
            missing.headers().get_all("set-cookie").iter().any(|cookie| cookie
                .to_str()
                .is_ok_and(|cookie| cookie.starts_with("ludamus.privacy="))),
            "the privacy band still reaches the browser, so the consent banner can ask"
        );
        app.get("/staff/cases/")
            .header("host", HOST)
            .header("accept", "application/json")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_status(404)
            .assert_json_path("message", "Not Found");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn the_language_address_opened_without_a_choice_goes_to_a_page_of_this_host(
        app: Application,
    ) -> laravel::Result<()> {
        seed().await?;
        let own = format!("http://{HOST}/events/");

        app.get("/language/").header("host", HOST).await.assert_redirect_to("/");
        app.get("/language/?next=/events/")
            .header("host", HOST)
            .await
            .assert_redirect_to("/events/");
        app.get("/language/?next=https://evil.example/")
            .header("host", HOST)
            .await
            .assert_redirect_to("/");
        app.get("/language/")
            .header("host", HOST)
            .header("referer", own.as_str())
            .await
            .assert_redirect_to(own.as_str());
        app.get("/language/")
            .header("host", HOST)
            .header("referer", "https://evil.example/events/")
            .await
            .assert_redirect_to("/");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn the_new_availability_window_address_opens_the_list_with_its_form(app: Application) -> laravel::Result<()> {
        seed().await?;

        app.get("/panel/event/ours/settings/availability/create/")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/settings/availability/?create=1");
        app.get("/panel/event/ours/settings/availability/create/?date=2030-05-02")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/settings/availability/?create=1&date=2030-05-02");
        app.get("/panel/event/ours/settings/availability/create/?date=tomorrow%26x=1")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/settings/availability/?create=1");
        app.get("/panel/event/theirs/settings/availability/create/")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/");
        Ok(())
    }

    #[laravel::test(app = panel_app)]
    async fn an_events_chat_setting_is_saved_and_closing_it_queues_the_revocation(
        app: Application,
    ) -> laravel::Result<()> {
        let events = seed().await?;
        let settings = |chat: &'static str| {
            [
                ("name", "ours"),
                ("slug", "ours"),
                ("start_time", "2030-05-01T08:00"),
                ("end_time", "2030-05-03T20:00"),
                ("publication", "public_now"),
                ("parley_enabled", chat),
            ]
        };
        let chat_is = "SELECT COUNT(*) FROM event WHERE id = $1 AND parley_enabled";
        let queued = "SELECT COUNT(*) FROM rust_job WHERE kind = 'parley_revocation' AND $1 = 1";

        app.post("/panel/event/ours/settings/")
            .cookie("sessionid", SESSION_KEY)
            .form(settings("true"))
            .await
            .assert_redirect_to("/panel/event/ours/settings/");
        assert_eq!(count(chat_is, events.ours).await?, 1, "the event's chat is on");
        assert_eq!(count(queued, 1).await?, 0, "opening a chat takes back no pass");

        app.post("/panel/event/ours/settings/")
            .cookie("sessionid", SESSION_KEY)
            .form(settings("false"))
            .await
            .assert_redirect_to("/panel/event/ours/settings/");
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM event WHERE id = $1 AND parley_enabled = FALSE",
                events.ours
            )
            .await?,
            1,
            "the event's chat is off"
        );
        assert_eq!(
            count(queued, 1).await?,
            1,
            "closing the chat takes back the sphere's passes"
        );

        app.post("/panel/event/theirs/settings/")
            .cookie("sessionid", SESSION_KEY)
            .form(settings("true"))
            .await
            .assert_redirect_to("/panel/");
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM event WHERE id = $1 AND parley_enabled IS NULL",
                events.foreign
            )
            .await?,
            1,
            "another sphere's event keeps following its sphere"
        );
        Ok(())
    }
}
