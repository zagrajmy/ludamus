//! A self-service sphere belongs to the account that set it up, but only its current
//! managers can open the event editor.

#[cfg(test)]
mod support;

#[cfg(test)]
#[path = "support/session.rs"]
mod session;

#[cfg(test)]
mod setup {
    use laravel::db;
    use laravel::testing::prelude::*;
    use serde_json::json;

    use crate::session::{PASSWORD, session_data};

    const SECRET: &str = "setup-test-secret";
    const SETUP: &str = "/organize/setup/";
    const EDITOR: &str = "http://dice-club.root.test/panel/events/new/";
    const USER: &str = "organizer-session-key";
    const OTHER: &str = "other-organizer-session-key";
    const CLUB: [(&str, &str); 2] = [("name", "Dice Club"), ("subdomain", "dice-club")];

    fn setup_app() -> Application {
        let database = crate::support::database("setup", "&journal_mode=wal");
        let app = app::configure()
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs([
                ("APP_URL", "http://root.test".to_owned()),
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

    async fn seed() -> laravel::Result<()> {
        crate::support::build_schema().await?;
        db::query!(
            "INSERT INTO django_site (name, domain) VALUES ('Root', 'root.test');
             INSERT INTO sphere (name, site_id, allow_facilitator_session_edit, logo, logo_original_name,
                   encounters_policy, event_cover_buttons_at_bottom, visibility, parley_enabled,
                   parley_events_enabled, parley_organizers_enabled, require_session_space)
             VALUES ('Root', 1, FALSE, '', '', 'none', FALSE, 'public', FALSE, FALSE, FALSE, FALSE)"
        )
        .unprepared()
        .await?;
        for (id, key) in [(1_i64, USER), (2, OTHER)] {
            let data = session_data(SECRET, id);
            let email = format!("organizer{id}@root.test");
            db::query!(
                "INSERT INTO \"user\" (id, password, is_superuser, date_joined, email, is_active, is_staff, name, slug,
                       user_type, username, discord_username, avatar_url, claim_token, email_verified,
                       pending_email, age_band, privacy_revision, language, avatar_source, uploaded_avatar)
                 VALUES ({id}, {PASSWORD}, FALSE, '2000-01-01 00:00:00', {email}, TRUE, FALSE, 'Max', {key},
                       'active', {key}, '', '', '', TRUE, '', '16_plus',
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

    async fn sites() -> laravel::Result<Option<i64>> {
        db::query!("SELECT COUNT(*) FROM django_site").scalar::<i64>().await
    }

    #[laravel::test(app = setup_app)]
    async fn login_returns_to_setup_and_cross_site_posts_cannot_claim_it(app: Application) -> laravel::Result<()> {
        seed().await?;
        let login = "/crowd/login-required/?next=/organize/setup/";
        app.get(SETUP).await.assert_redirect_to(login);
        app.post(SETUP).form(CLUB).await.assert_redirect_to(login);
        let page = app.get(login).await;
        assert_eq!(
            page.assert_inertia().prop("login"),
            Some(&json!("/crowd/auth0/do/login?next=/organize/setup/"))
        );
        app.post(SETUP)
            .cookie("sessionid", USER)
            .header("sec-fetch-site", "cross-site")
            .form(CLUB)
            .await
            .assert_status(419);
        assert_eq!(sites().await?, Some(1));
        Ok(())
    }

    #[laravel::test(app = setup_app)]
    async fn the_new_manager_can_open_the_editor_but_setup_itself_is_root_only(
        app: Application,
    ) -> laravel::Result<()> {
        seed().await?;
        let setup = app.get(SETUP).cookie("sessionid", USER).await;
        setup
            .assert_header_contains("cache-control", "no-store")
            .assert_inertia()
            .component("SphereSetup");
        assert_eq!(
            setup.assert_inertia().prop("setup.rootDomain"),
            Some(&json!("root.test"))
        );
        assert_eq!(sites().await?, Some(1));
        let created = app.post(SETUP).cookie("sessionid", USER).form(CLUB).await;
        created
            .assert_status(200)
            .assert_header("refresh", &format!("0;url={EDITOR}"));
        assert_eq!(created.assert_inertia().prop("setup.destination"), Some(&json!(EDITOR)));
        let visibility = db::query!("SELECT visibility FROM sphere WHERE name = 'Dice Club' AND provisioned_by_id = 1")
            .scalar::<String>()
            .await?;
        assert_eq!(visibility.as_deref(), Some("unlisted"));
        app.get(SETUP)
            .cookie("sessionid", USER)
            .await
            .assert_redirect_to(EDITOR);
        app.get("/panel/events/new/")
            .header("host", "dice-club.root.test")
            .cookie("sessionid", USER)
            .await
            .assert_inertia()
            .component("Panel/EventCreate");
        app.get(SETUP)
            .header("host", "dice-club.root.test")
            .await
            .assert_status(404);
        app.post(SETUP)
            .header("host", "dice-club.root.test")
            .cookie("sessionid", OTHER)
            .form([("name", "Other"), ("subdomain", "other")])
            .await
            .assert_status(404);
        assert_eq!(sites().await?, Some(2));
        Ok(())
    }

    #[laravel::test(app = setup_app)]
    async fn a_demoted_owner_cannot_reprovision_or_regain_access(app: Application) -> laravel::Result<()> {
        seed().await?;
        app.post(SETUP)
            .cookie("sessionid", USER)
            .form(CLUB)
            .await
            .assert_status(200);
        db::query!("UPDATE sphere_managers SET role = 'comms' WHERE user_id = 1")
            .update()
            .await?;
        for response in [
            app.get(SETUP).cookie("sessionid", USER).await,
            app.post(SETUP)
                .cookie("sessionid", USER)
                .form([("name", "Other"), ("subdomain", "other")])
                .await,
        ] {
            assert_eq!(response.assert_inertia().prop("setup.kind"), Some(&json!("lost")));
        }
        assert_eq!(sites().await?, Some(2));
        let managers = db::query!("SELECT COUNT(*) FROM sphere_managers WHERE role = 'manager'")
            .scalar::<i64>()
            .await?;
        assert_eq!(managers, Some(0));
        Ok(())
    }

    #[laravel::test(app = setup_app)]
    async fn invalid_and_case_insensitively_taken_addresses_leave_no_site(app: Application) -> laravel::Result<()> {
        seed().await?;
        db::query!("INSERT INTO django_site (name, domain) VALUES ('Taken', 'TAKEN.root.test')")
            .insert()
            .await?;
        for subdomain in [
            "www",
            "xn--club",
            "two.labels",
            "-bad",
            "bad-",
            "Upper",
            "taken",
            "",
            &"a".repeat(64),
        ] {
            let page = app
                .post(SETUP)
                .cookie("sessionid", USER)
                .form([("name", "Dice Club"), ("subdomain", subdomain)])
                .await;
            let props = page.assert_inertia().page().props.clone();
            assert!(props["setup"]["subdomainError"].is_string(), "{subdomain}: {props:?}");
            assert_eq!(props["setup"]["name"], "Dice Club");
        }
        let invalid = app
            .post(SETUP)
            .header("accept-language", "en")
            .cookie("sessionid", USER)
            .form([("name", " "), ("subdomain", "club")])
            .await;
        assert_eq!(
            invalid.assert_inertia().prop("setup.nameError"),
            Some(&json!("This field is required."))
        );
        assert_eq!(sites().await?, Some(2));
        Ok(())
    }

    #[laravel::test(app = setup_app)]
    async fn concurrent_submissions_by_one_user_go_to_one_editor(app: Application) -> laravel::Result<()> {
        seed().await?;
        let submit = |label| {
            app.post(SETUP)
                .cookie("sessionid", USER)
                .header("x-inertia", "true")
                .form([("name", "Dice Club"), ("subdomain", label)])
        };
        let (first, second) = tokio::join!(async { submit("one").await }, async { submit("two").await });
        first.assert_status(409);
        second.assert_status(409);
        let editor = first.header("x-inertia-location");
        assert!(editor.is_some(), "the browser must leave the root host");
        assert_eq!(editor, second.header("x-inertia-location"));
        assert_eq!(sites().await?, Some(2));
        Ok(())
    }

    #[laravel::test(app = setup_app)]
    async fn concurrent_claims_by_two_users_have_one_winner(app: Application) -> laravel::Result<()> {
        seed().await?;
        let submit = |key| {
            app.post(SETUP)
                .header("accept-language", "en")
                .cookie("sessionid", key)
                .form(CLUB)
        };
        let responses = tokio::join!(async { submit(USER).await }, async { submit(OTHER).await });
        let [first_won, second_won] = <[_; 2]>::from(responses).map(|response| {
            response.assert_status(200);
            let page = response.assert_inertia();
            let setup = &page.page().props["setup"];
            if setup["kind"] == "ready" {
                assert_eq!(setup["destination"], EDITOR);
                return true;
            }
            assert_eq!(setup["subdomainError"], "Choose a different subdomain.");
            false
        });
        assert_ne!(first_won, second_won);
        assert_eq!(sites().await?, Some(2));
        Ok(())
    }
}
