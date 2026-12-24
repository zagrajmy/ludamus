//! What a request may carry that no form of ours sends: a NUL character, a number or a moment no
//! Postgres column holds. Each gets an answer, never a server error. The laws bite on Postgres
//! (`TEST_POSTGRES_URL`); SQLite stores all of it.

#[cfg(test)]
mod support;

#[cfg(test)]
#[path = "support/session.rs"]
mod session;

#[cfg(test)]
mod hostile_input {
    use laravel::db;
    use laravel::testing::TestResponse;
    use laravel::testing::prelude::*;

    use crate::session::{PASSWORD, session_data};

    const SECRET: &str = "hostile-test-secret";
    const HOST: &str = "hostile.test";
    const SESSION: &str = "hostile-session-key";

    fn hostile_app() -> Application {
        let database = crate::support::database("hostile", "");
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

    /// A sphere with encounters on, an event, and a signed-in superuser.
    async fn seed() -> laravel::Result<()> {
        crate::support::build_schema().await?;
        let data = session_data(SECRET, 1);
        db::query!(
            "INSERT INTO django_site (id, name, domain) VALUES (1, 'Hostile', 'hostile.test');
             INSERT INTO sphere (id, name, site_id, allow_facilitator_session_edit, logo, logo_original_name,
                   encounters_policy, event_cover_buttons_at_bottom, visibility, parley_enabled,
                   parley_events_enabled, parley_organizers_enabled, require_session_space)
             VALUES (1, 'Hostile', 1, FALSE, '', '', 'everyone', FALSE, 'public', FALSE, FALSE, FALSE, FALSE);
             INSERT INTO event (id, name, slug, description, start_time, end_time, sphere_id, cover_image, logo,
                   auto_confirm_sessions, use_session_cover_placeholders, use_participants_label,
                   cover_image_original_name, logo_original_name, address, visibility)
             VALUES (1, 'Con', 'con', '', '2998-05-01 08:00:00', '2998-05-03 20:00:00', 1, '', '',
                   FALSE, FALSE, FALSE, '', '', '', 'public')"
        )
        .unprepared()
        .await?;
        db::query!(
            "INSERT INTO \"user\" (id, password, is_superuser, date_joined, email, is_active, is_staff, name, slug,
                   user_type, username, discord_username, avatar_url, claim_token, email_verified,
                   pending_email, age_band, privacy_revision, language, avatar_source, uploaded_avatar)
             VALUES (1, {PASSWORD}, TRUE, '2000-01-01 00:00:00', 'ada@hostile.test', TRUE, FALSE, 'Ada',
                   'ada', 'active', 'ada', '', '', '', TRUE, '', '16_plus',
                   '00000000-0000-0000-0000-000000000000', 'en', 'gravatar', '')"
        )
        .insert()
        .await?;
        db::query!(
            "INSERT INTO django_session (session_key, session_data, expire_date)
             VALUES ({SESSION}, {data}, '2999-01-01 00:00:00')"
        )
        .insert()
        .await?;
        Ok(())
    }

    async fn new_encounter(app: &Application, changed: (&'static str, &str)) -> TestResponse {
        let mut form = vec![
            ("title", "Night"),
            ("start_time", "2998-05-01T18:00"),
            ("max_participants", "4"),
        ];
        form.retain(|(name, _)| *name != changed.0);
        form.push(changed);
        app.post("/encounters/create/")
            .cookie("sessionid", SESSION)
            .form(form)
            .await
    }

    /// The event panel's form at `page` comes back with an error on `field`.
    async fn refused(app: &Application, page: &str, form: &[(&str, &str)], field: &str) {
        app.post(format!("/panel/event/con/{page}"))
            .cookie("sessionid", SESSION)
            .form(form.to_vec())
            .await
            .assert_invalid(&[field]);
    }

    async fn encounters() -> laravel::Result<i64> {
        Ok(db::query!("SELECT COUNT(*) FROM encounter")
            .scalar::<i64>()
            .await?
            .unwrap_or_default())
    }

    #[laravel::test(app = hostile_app)]
    async fn a_nul_character_in_an_address_is_no_page(app: Application) -> laravel::Result<()> {
        seed().await?;

        for path in ["/event/c%00on/", "/panel/event/%00/settings/"] {
            app.get(path).cookie("sessionid", SESSION).await.assert_status(404);
        }
        app.get("/panel/event/con/proposals/?q=a%00b")
            .cookie("sessionid", SESSION)
            .await
            .assert_status(400);
        Ok(())
    }

    #[laravel::test(app = hostile_app)]
    async fn a_nul_character_in_a_field_is_left_out(app: Application) -> laravel::Result<()> {
        seed().await?;

        new_encounter(&app, ("title", "Long\0 night")).await.assert_redirect();

        let title = db::query!("SELECT title FROM encounter").scalar::<String>().await?;
        assert_eq!(title.as_deref(), Some("Long night"));
        Ok(())
    }

    #[laravel::test(app = hostile_app)]
    async fn a_number_no_column_holds_is_refused(app: Application) -> laravel::Result<()> {
        seed().await?;

        new_encounter(&app, ("max_participants", "2147483648"))
            .await
            .assert_invalid(&["max_participants"]);
        assert_eq!(encounters().await?, 0);

        app.post("/panel/event/con/settings/discounts/create/")
            .cookie("sessionid", SESSION)
            .form([
                ("method", "sessions"),
                ("percent", "10"),
                ("quantity", "2147483648"),
                ("order", "2147483648"),
            ])
            .await
            .assert_invalid(&["quantity", "order"]);
        Ok(())
    }

    #[laravel::test(app = hostile_app)]
    async fn panel_numbers_and_options_no_column_holds_are_refused(app: Application) -> laravel::Result<()> {
        const TOO_LARGE: &str = "2147483648";
        seed().await?;
        db::query!(
            "INSERT INTO proposal_category (id, name, slug, max_participants_limit, min_participants_limit, event_id,
                   durations, description, offer_claim_window, promotion_mode, asks_availability)
             VALUES (1, 'RPG', 'rpg', 10, 0, 1, '[]', '', '1 day', 'auto', FALSE)"
        )
        .insert()
        .await?;
        let option = "o".repeat(256);
        let field = [
            ("name", "Snack"),
            ("question", "Which snack?"),
            ("field_type", "select"),
            ("options", option.as_str()),
            ("max_length", TOO_LARGE),
        ];
        refused(
            &app,
            "venues/create/",
            &[("name", "Hall"), ("capacity", TOO_LARGE)],
            "capacity",
        )
        .await;
        let limits = [("name", "RPG"), ("max_participants_limit", TOO_LARGE)];
        refused(&app, "cfp/rpg/", &limits, "max_participants_limit").await;
        let window = [
            ("start_time", "2998-01-01T10:00"),
            ("end_time", "2998-04-01T10:00"),
            ("percentage_slots", "100"),
            ("max_waitlist_sessions", TOO_LARGE),
        ];
        refused(&app, "settings/enrollment/create/", &window, "max_waitlist_sessions").await;
        for page in ["cfp/personal-data/create/", "cfp/session-fields/create/"] {
            refused(&app, page, &field, "max_length").await;
            refused(&app, page, &field, "options").await;
        }
        Ok(())
    }

    /// Midnight of the first day of year 1 in Warsaw is still year 0 in UTC.
    #[laravel::test(app = hostile_app)]
    async fn a_moment_no_column_holds_is_refused(app: Application) -> laravel::Result<()> {
        seed().await?;

        new_encounter(&app, ("start_time", "0001-01-01T00:00"))
            .await
            .assert_invalid(&["start_time"]);
        assert_eq!(encounters().await?, 0);
        Ok(())
    }
}
