//! Django's `custom_404` recovery: an event link that an autolinker ran into the sentence's
//! closing paren and dot. A visible event moves to its clean address for good; a missing one
//! and an unpublished one get the same answer, so a miss never tells that an unannounced event
//! exists.

#[cfg(test)]
mod support;

#[cfg(test)]
mod url_recovery {
    use laravel::db;
    use laravel::testing::prelude::*;

    const HOST: &str = "recovery.test";

    fn recovery_app() -> Application {
        let database = crate::support::database("url_recovery", "");
        let app = app::configure()
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs([
                ("APP_URL", format!("http://{HOST}")),
                ("DB_CONNECTION", database.connection),
                ("DATABASE_URL", database.url),
                ("MAIL_FILE_DIR", database.mail_dir),
                ("DJANGO_SECRET_KEY", "recovery-test-secret".to_owned()),
                ("INERTIA_SSR", "false".to_owned()),
                ("LOG_LEVEL", "error".to_owned()),
            ])
            .create();
        crate::support::remember(app)
    }

    /// The root sphere with a published event and one not yet announced.
    async fn seed() -> laravel::Result<()> {
        crate::support::build_schema().await?;
        db::query!(
            "INSERT INTO django_site (id, name, domain) VALUES (1, 'Recovery', 'recovery.test');
             INSERT INTO sphere (id, name, site_id, allow_facilitator_session_edit, logo, logo_original_name,
                   encounters_policy, event_cover_buttons_at_bottom, visibility, parley_enabled,
                   parley_events_enabled, parley_organizers_enabled, require_session_space)
             VALUES (1, 'Recovery', 1, FALSE, '', '', 'disabled', FALSE, 'public', FALSE, FALSE, FALSE, FALSE);
             INSERT INTO event (id, name, slug, description, start_time, end_time, sphere_id, cover_image, logo,
                   auto_confirm_sessions, use_session_cover_placeholders, use_participants_label,
                   cover_image_original_name, logo_original_name, address, visibility, publication_time)
             VALUES (1, 'Open Day', 'open-day', '', '2030-05-01 08:00:00.000000', '2030-05-03 20:00:00.000000', 1,
                   '', '', FALSE, FALSE, FALSE, '', '', '', 'public', '2000-01-01 00:00:00.000000'),
                    (2, 'Secret Day', 'secret-day', '', '2030-05-01 08:00:00.000000', '2030-05-03 20:00:00.000000', 1,
                   '', '', FALSE, FALSE, FALSE, '', '', '', 'public', NULL);"
        )
        .unprepared()
        .await?;
        Ok(())
    }

    #[laravel::test(app = recovery_app)]
    async fn an_address_no_sphere_has_leads_to_the_main_site_and_says_why(app: Application) -> laravel::Result<()> {
        seed().await?;

        for path in ["/", "/event/open-day/", "/no-such-page/"] {
            let response = app
                .get(path)
                .header("host", "mistyped.recovery.test")
                .header("accept-language", "en")
                .await;

            response.assert_redirect_to(format!("https://{HOST}/"));
            response.assert_session_has("inertia.flash_data", serde_json::json!({ "error": "Sphere not found" }));
        }
        // A page the main site lacks is still a missing page, not a loop.
        app.get("/no-such-page/").await.assert_status(404);
        Ok(())
    }

    #[laravel::test(app = recovery_app)]
    async fn a_junk_tail_on_a_published_event_moves_to_its_clean_address(app: Application) -> laravel::Result<()> {
        seed().await?;

        let response = app.get("/event/open-day/).").await;

        response.assert_status(301);
        assert_eq!(
            response
                .header("location")
                .unwrap_or_default()
                .trim_start_matches(&format!("http://{HOST}")),
            "/event/open-day/"
        );
        Ok(())
    }

    #[laravel::test(app = recovery_app)]
    async fn an_unpublished_event_answers_as_a_missing_one(app: Application) -> laravel::Result<()> {
        seed().await?;

        let unpublished = app.get("/event/secret-day/).").await;
        let missing = app.get("/event/no-such-day/).").await;

        unpublished.assert_redirect_to(format!("http://{HOST}/"));
        missing.assert_redirect_to(format!("http://{HOST}/"));
        assert_eq!(unpublished.status(), missing.status());
        Ok(())
    }

    #[laravel::test(app = recovery_app)]
    async fn a_junk_tail_off_an_event_address_stays_a_404(app: Application) -> laravel::Result<()> {
        seed().await?;

        app.get("/about-us/).").await.assert_status(404);
        Ok(())
    }
}
