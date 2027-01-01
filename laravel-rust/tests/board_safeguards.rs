//! What keeps people safe on the looking-for-group board: the limits on publishing, creating
//! and responding (Django's `test_throttles_and_shadowbans.py`), and what a shadowban between
//! an author and a viewer hides from each.

#[cfg(test)]
mod support;

#[cfg(test)]
#[path = "support/session.rs"]
mod session;

#[cfg(test)]
mod board_safeguards {

    use laravel::db;
    use laravel::testing::TestResponse;
    use laravel::testing::prelude::*;
    use serde_json::{Value, json};

    use crate::session::{PASSWORD, session_data};

    const SECRET: &str = "safeguards-test-secret";
    const HOST: &str = "board.test";
    const AUTHOR: i64 = 1;
    const VIEWER: i64 = 2;

    fn board_app() -> Application {
        let database = crate::support::database("board-safeguards", "");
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

    /// The root sphere, with an author and a viewer who are both signed in as `user-<id>`.
    async fn seed() -> laravel::Result<()> {
        crate::support::build_schema().await?;
        db::query!(
            "INSERT INTO django_site (id, name, domain) VALUES (1, 'Board', 'board.test');
             INSERT INTO sphere (id, name, site_id, allow_facilitator_session_edit, logo, logo_original_name,
                   encounters_policy, event_cover_buttons_at_bottom, visibility, parley_enabled,
                   parley_events_enabled, parley_organizers_enabled, require_session_space)
             VALUES (1, 'Board', 1, FALSE, '', '', 'disabled', FALSE, 'public', FALSE, FALSE, FALSE, FALSE);"
        )
        .unprepared()
        .await?;
        for (id, name) in [(AUTHOR, "author"), (VIEWER, "viewer")] {
            let email = format!("{name}@board.test");
            db::query!(
                "INSERT INTO \"user\" (id, password, is_superuser, date_joined, email, is_active, is_staff, name, slug,
                       user_type, username, discord_username, avatar_url, claim_token, email_verified,
                       pending_email, age_band, privacy_revision, language, avatar_source, uploaded_avatar)
                 VALUES ({id}, {PASSWORD}, FALSE, '2030-01-01 00:00:00.000000', {email}, TRUE, FALSE, {name}, {name},
                       'active', {name}, '', '', '', TRUE, '', '', '00000000000000000000000000000000', 'en',
                       'gravatar', '')"
            )
            .insert()
            .await?;
            let (key, data) = (session_key(id), session_data(SECRET, id));
            db::query!(
                "INSERT INTO django_session (session_key, session_data, expire_date)
                 VALUES ({key}, {data}, '2999-01-01 00:00:00.000000')"
            )
            .insert()
            .await?;
        }
        Ok(())
    }

    fn session_key(user_id: i64) -> String {
        format!("user-{user_id}")
    }

    async fn insert_listing(title: &str, status: &str) -> laravel::Result<i64> {
        Ok(db::query!(
            "INSERT INTO listing (seeking, title, what, description, seats, medium, place, starts_at, when_text,
                   contact, status, opened_at, header_image, header_image_original_name, creation_time,
                   author_id, sphere_id, party_id)
             VALUES ('players', {title}, 'Dungeon', '', NULL, '', '', NULL, 'Fridays', 'email', {status},
                   '2020-01-01 00:00:00', '', '', '2020-01-01 00:00:00', {AUTHOR}, 1, NULL)
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default())
    }

    async fn shadowban(owner: i64, target: i64) -> laravel::Result<()> {
        db::query!(
            "INSERT INTO shadowban (created_at, owner_id, target_id)
             VALUES ('2030-01-01 00:00:00', {owner}, {target})"
        )
        .insert()
        .await?;
        Ok(())
    }

    async fn insert_response(listing: i64) -> laravel::Result<()> {
        db::query!(
            "INSERT INTO listing_response (message, contact, status, decline_message, creation_time, listing_id,
                   user_id, party_id)
             VALUES ('Hi', 'email', 'waiting', '', '2030-01-02', {listing}, {VIEWER}, NULL)"
        )
        .insert()
        .await?;
        Ok(())
    }

    async fn status(id: i64) -> laravel::Result<String> {
        Ok(db::query!("SELECT status FROM listing WHERE id = {id}")
            .scalar::<String>()
            .await?
            .unwrap_or_default())
    }

    async fn listings() -> laravel::Result<i64> {
        Ok(db::query!("SELECT COUNT(*) FROM listing")
            .scalar::<i64>()
            .await?
            .unwrap_or_default())
    }

    async fn act(app: &Application, id: i64, verb: &str) {
        app.post(format!("/board/{id}/do/{verb}"))
            .cookie("sessionid", session_key(AUTHOR))
            .await
            .assert_redirect();
    }

    async fn submit(app: &Application, publish: bool) -> TestResponse {
        let mut form = vec![
            ("seeking", "players"),
            ("title", "Dragons"),
            ("what", "Dungeon"),
            ("when_text", "Fridays"),
            ("contact", "email"),
        ];
        if publish {
            form.push(("publish", "1"));
        }
        app.post("/board/create/")
            .cookie("sessionid", session_key(AUTHOR))
            .header("Referer", format!("http://{HOST}/board/create/"))
            .form(form)
            .await
    }

    /// A page's props as this user sees it; `None` is a signed-out visitor.
    async fn props(app: &Application, path: &str, user: Option<i64>) -> Value {
        let mut request = app.get(path);
        if let Some(user) = user {
            request = request.cookie("sessionid", session_key(user));
        }
        let response = request.await;
        response.assert_ok();
        json!(response.assert_inertia().page().props)
    }

    #[laravel::test(app = board_app)]
    async fn an_author_publishes_once_a_minute_and_drafts_freely(app: Application) -> laravel::Result<()> {
        seed().await?;
        submit(&app, true).await.assert_redirect();
        assert_eq!(listings().await?, 1);
        submit(&app, true).await;
        assert_eq!(listings().await?, 1, "the refused listing is not stored");
        submit(&app, false).await.assert_redirect();
        assert_eq!(listings().await?, 2, "a draft is free of the limit");

        app.travel(61.seconds());
        submit(&app, true).await.assert_redirect();
        assert_eq!(listings().await?, 3);
        Ok(())
    }

    #[laravel::test(app = board_app)]
    async fn every_reopening_counts_towards_the_hour(app: Application) -> laravel::Result<()> {
        seed().await?;
        let id = insert_listing("Dragons", "closed").await?;
        for _ in 0..6 {
            act(&app, id, "reopen").await;
            assert_eq!(status(id).await?, "open");
            act(&app, id, "close").await;
            app.travel(61.seconds());
        }
        act(&app, id, "reopen").await;
        assert_eq!(status(id).await?, "closed", "the seventh in the hour is refused");
        // The first of the six leaves the window an hour after it, and the refusal cost nothing.
        app.travel(54.minutes());
        act(&app, id, "reopen").await;
        assert_eq!(status(id).await?, "open");
        Ok(())
    }

    #[laravel::test(app = board_app)]
    async fn a_day_holds_a_hundred_new_listings(app: Application) -> laravel::Result<()> {
        seed().await?;
        submit(&app, false).await.assert_redirect();
        db::query!(
            "INSERT INTO listing (seeking, title, what, description, seats, medium, place, starts_at, when_text,
                   contact, status, opened_at, header_image, header_image_original_name, creation_time,
                   author_id, sphere_id, party_id)
             WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 99)
             SELECT l.seeking, l.title, l.what, '', l.seats, '', '', l.starts_at, l.when_text, l.contact, l.status,
                    l.opened_at, '', '', l.creation_time, l.author_id, l.sphere_id, l.party_id
               FROM listing l CROSS JOIN n"
        )
        .insert()
        .await?;
        assert_eq!(listings().await?, 100);
        submit(&app, false).await;
        assert_eq!(listings().await?, 100);
        app.travel(25.hours());
        submit(&app, false).await.assert_redirect();
        assert_eq!(listings().await?, 101);
        Ok(())
    }

    #[laravel::test(app = board_app)]
    async fn the_eleventh_response_in_a_minute_is_refused(app: Application) -> laravel::Result<()> {
        seed().await?;
        let id = insert_listing("Dragons", "open").await?;
        let respond = async || {
            app.post(format!("/board/{id}/do/respond"))
                .cookie("sessionid", session_key(VIEWER))
                .header("Referer", format!("http://{HOST}/board/{id}/"))
                .form([("message", "Hi"), ("contact", "email")])
                .await
        };
        for _ in 0..10 {
            respond().await.assert_redirect();
            // Withdrawing deletes the row, so stored rows would miss this loop.
            app.post(format!("/board/{id}/do/withdraw"))
                .cookie("sessionid", session_key(VIEWER))
                .await
                .assert_redirect();
        }
        respond().await;
        let count = async || {
            db::query!("SELECT COUNT(*) FROM listing_response")
                .scalar::<i64>()
                .await
        };
        assert_eq!(count().await?, Some(0));
        app.travel(61.seconds());
        respond().await;
        assert_eq!(count().await?, Some(1));
        Ok(())
    }

    /// The hidden listing's page has no form to carry the refusal, as on a closed listing.
    #[laravel::test(app = board_app)]
    async fn a_throttled_response_to_a_hidden_listing_is_told_on_the_page(app: Application) -> laravel::Result<()> {
        seed().await?;
        let id = insert_listing("Dragons", "open").await?;
        let respond = async || {
            app.post(format!("/board/{id}/do/respond"))
                .cookie("sessionid", session_key(VIEWER))
                .cookie("django_language", "en")
                .header("Referer", format!("http://{HOST}/board/{id}/"))
                .form([("message", "Hi"), ("contact", "email")])
                .await
        };
        for _ in 0..10 {
            respond().await.assert_redirect();
            app.post(format!("/board/{id}/do/withdraw"))
                .cookie("sessionid", session_key(VIEWER))
                .await
                .assert_redirect();
        }
        shadowban(AUTHOR, VIEWER).await?;
        respond().await.assert_redirect().assert_session_has(
            "inertia.flash_data",
            json!({ "error": "You're going too fast. Try again in 1\u{a0}minute." }),
        );
        Ok(())
    }

    /// A shadowban by `owner` hides the author's listing from the viewer alone, and the page
    /// looks closed without saying why. `offers_hiding` is whether "Hide this person" stays.
    async fn hides_the_listing(
        app: &Application,
        (owner, target): (i64, i64),
        offers_hiding: bool,
    ) -> laravel::Result<()> {
        seed().await?;
        let id = insert_listing("Dragons", "open").await?;
        insert_response(id).await?;
        let detail = props(app, &format!("/board/{id}/"), Some(VIEWER)).await;
        assert_eq!(detail["listing"]["card"]["status"], "open");
        assert_eq!(detail["listing"]["ownResponse"]["stage"], "waiting");
        assert_eq!(detail["listing"]["hideAuthor"], "author");

        db::query!(
            "INSERT INTO shadowban (created_at, owner_id, target_id) VALUES ('2030-01-01 00:00:00', {owner}, {target})"
        )
        .insert()
        .await?;
        for (user, shown) in [(Some(VIEWER), 0), (Some(AUTHOR), 1), (None, 1)] {
            let board = props(app, "/board/", user).await;
            assert_eq!(board["listings"].as_array().map(Vec::len), Some(shown), "{user:?}");
        }
        let after = props(app, &format!("/board/{id}/"), Some(VIEWER)).await;
        assert_eq!(after["listing"]["card"]["status"], "closed");
        assert_eq!(after["listing"]["canRespond"], false);
        assert_eq!(after["listing"]["ownResponse"]["stage"], "not_chosen");
        assert_eq!(!after["listing"]["hideAuthor"].is_null(), offers_hiding);
        assert_eq!(status(id).await?, "open", "nothing is written");
        Ok(())
    }

    #[laravel::test(app = board_app)]
    async fn an_author_the_viewer_shadowbanned_is_off_their_board(app: Application) -> laravel::Result<()> {
        hides_the_listing(&app, (VIEWER, AUTHOR), false).await
    }

    /// The button stays, as on a listing that really closed, so it gives nothing away.
    #[laravel::test(app = board_app)]
    async fn an_author_who_shadowbanned_the_viewer_is_off_their_board(app: Application) -> laravel::Result<()> {
        hides_the_listing(&app, (AUTHOR, VIEWER), true).await
    }

    #[laravel::test(app = board_app)]
    async fn only_the_authors_own_shadowban_flags_a_responder(app: Application) -> laravel::Result<()> {
        seed().await?;
        let id = insert_listing("Dragons", "open").await?;
        insert_response(id).await?;
        let path = format!("/board/{id}/responses/");
        shadowban(VIEWER, AUTHOR).await?;
        let row = props(&app, &path, Some(AUTHOR)).await["responses"][0].clone();
        assert_eq!(row["isShadowbanned"], false, "the author never learns they were banned");
        assert_eq!(row["userSlug"], "viewer");
        shadowban(AUTHOR, VIEWER).await?;
        let marked = props(&app, &path, Some(AUTHOR)).await["responses"][0].clone();
        assert_eq!(marked["isShadowbanned"], true);
        Ok(())
    }

    #[laravel::test(app = board_app)]
    async fn a_refusal_says_when_to_try_again(app: Application) -> laravel::Result<()> {
        seed().await?;
        submit(&app, true).await.assert_redirect();
        let refused = app
            .post("/board/create/")
            .cookie("sessionid", session_key(AUTHOR))
            .cookie("django_language", "en")
            .header("Accept", "application/json")
            .form([
                ("seeking", "players"),
                ("title", "Dragons"),
                ("what", "Dungeon"),
                ("when_text", "Fridays"),
                ("contact", "email"),
                ("publish", "1"),
            ])
            .await;
        refused.assert_status(422);
        refused.assert_json_path("errors.form.0", "You're going too fast. Try again in 1\u{a0}minute.");
        Ok(())
    }
}
