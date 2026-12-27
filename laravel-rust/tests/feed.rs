//! The event feed shares its past-card limit between public events and encounters.

#[cfg(test)]
mod support;

#[cfg(test)]
mod feed {
    use app::stamp::Stamp;
    use laravel::db;
    use laravel::testing::prelude::*;
    use laravel::time::Timestamp;
    use serde_json::Value;

    fn feed_app() -> Application {
        let database = crate::support::database("feed", "");
        let app = app::configure()
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs([
                ("APP_URL", "http://feed.test".to_owned()),
                ("DB_CONNECTION", database.connection),
                ("DATABASE_URL", database.url),
                ("MAIL_FILE_DIR", database.mail_dir),
                ("DJANGO_SECRET_KEY", "feed-test-secret".to_owned()),
                ("INERTIA_SSR", "false".to_owned()),
                ("LOG_LEVEL", "error".to_owned()),
            ])
            .create();
        crate::support::remember(app)
    }

    #[laravel::test(app = feed_app)]
    async fn newest_visible_cards_share_the_past_limit_only(app: Application) -> laravel::Result<()> {
        crate::support::build_schema().await?;
        db::query!(
            "INSERT INTO django_site (id, name, domain) VALUES (1, 'Base', 'base.test'), (2, 'Feed', 'feed.test');
             INSERT INTO sphere (id, name, site_id, allow_facilitator_session_edit, logo, logo_original_name,
                   encounters_policy, event_cover_buttons_at_bottom, visibility, parley_enabled,
                   parley_events_enabled, parley_organizers_enabled, require_session_space)
             VALUES (2, 'Base', 1, FALSE, '', '', 'none', FALSE, 'public', FALSE, FALSE, FALSE, FALSE),
                    (1, 'Feed', 2, FALSE, '', '', 'everyone', FALSE, 'public', FALSE, FALSE, FALSE, FALSE);
             INSERT INTO \"user\" (id, password, is_superuser, date_joined, email, is_active, is_staff, name, slug,
                   user_type, username, discord_username, avatar_url, claim_token, email_verified,
                   pending_email, age_band, privacy_revision, language, avatar_source, uploaded_avatar)
             VALUES (1, '!', FALSE, '2020-01-01 00:00:00', 'host@feed.test', TRUE, FALSE, 'Host', 'host',
                   'active', 'host', '', '', '', TRUE, '', '', '00000000000000000000000000000000', 'en', 'gravatar', '');
             INSERT INTO encounter (title, description, game, start_time, place, max_participants, share_code,
                   header_image, creation_time, creator_id, sphere_id, header_image_original_name, is_public)
             VALUES ('Meetup', '', '', '2020-01-27 12:00:00', '', 0, 'meetup', '', '2020-01-01 00:00:00', 1, 1, '', TRUE);"
        )
        .unprepared()
        .await?;
        for year in [2020, 2999] {
            for day in 1..=28 {
                let slug = format!("event-{year}-{day}");
                let start = Stamp::at(format!("{year}-01-{day:02}T00:00:00Z").parse::<Timestamp>()?);
                let end = Stamp::at(format!("{year}-01-{day:02}T01:00:00Z").parse::<Timestamp>()?);
                let visibility = if day == 26 { "unlisted" } else { "public" };
                db::query!(
                    "INSERT INTO event (name, slug, description, start_time, end_time, publication_time,
                           sphere_id, cover_image, logo, auto_confirm_sessions, use_session_cover_placeholders,
                           use_participants_label, cover_image_original_name, logo_original_name, address, visibility)
                     VALUES ({slug}, {slug}, '**Welcome**', {start}, {end}, '2019-01-01 00:00:00',
                           1, '', '', FALSE, FALSE, FALSE, '', '', '', {visibility})"
                )
                .insert()
                .await?;
            }
        }

        let response = app.get("/").await;
        response.assert_ok();
        let page = response.assert_inertia();
        let cards = |prop: &str| {
            page.prop(prop)
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(|card| card.get("slug").or_else(|| card.get("shareCode"))?.as_str())
                .collect::<Vec<_>>()
        };
        let mut past: Vec<_> = (5..=28)
            .rev()
            .filter(|&day| day != 26)
            .map(|day| format!("event-2020-{day}"))
            .collect();
        past.insert(1, "meetup".to_owned());
        assert_eq!(cards("past"), past);
        let upcoming: Vec<_> = (1..=28)
            .filter(|&day| day != 26)
            .map(|day| format!("event-2999-{day}"))
            .collect();
        assert_eq!(cards("upcoming"), upcoming);
        Ok(())
    }
}
