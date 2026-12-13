//! Sign-in through Auth0 against a stand-in for its token and `/userinfo` endpoints (the
//! framework's HTTP fake, matched on the real `https://<AUTH0_DOMAIN>/…` URLs). Each test starts
//! at `/crowd/auth0/do/login`, as a browser does, and reads Django's `django_session` rows to
//! see who the cookie now signs in.
//!
//! The database is built from `tests/fixtures/schema.sql` (Django's tables, no rows).

#[cfg(test)]
mod auth0 {
    use std::collections::HashSet;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};

    use base64::Engine;
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use laravel::db;
    use laravel::http::client::{self, Request};
    use laravel::testing::prelude::*;
    use serde_json::{Value, json};

    const SCHEMA: &str = include_str!("fixtures/schema.sql");
    const HOST: &str = "root.test";
    const TENANT: &str = "tenant.test";

    static DATABASES: AtomicUsize = AtomicUsize::new(0);

    fn database_path() -> PathBuf {
        let number = DATABASES.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!("zagrajmy-auth0-{}-{number}.sqlite3", std::process::id()));
        // NOTE: a file left by an earlier run with the same process id would carry its rows.
        drop(std::fs::remove_file(&path));
        path
    }

    fn auth_app() -> Application {
        let url = format!("sqlite://{}?mode=rwc", database_path().display());
        app::configure()
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs([
                ("APP_URL", format!("http://{HOST}")),
                ("DB_CONNECTION", "sqlite".to_owned()),
                ("DATABASE_URL", url),
                ("DJANGO_SECRET_KEY", "auth0-test-secret".to_owned()),
                ("AUTH0_DOMAIN", TENANT.to_owned()),
                ("AUTH0_CLIENT_ID", "client-id".to_owned()),
                ("AUTH0_CLIENT_SECRET", "client-secret".to_owned()),
                ("INERTIA_SSR", "false".to_owned()),
                ("LOG_LEVEL", "error".to_owned()),
            ])
            .create()
    }

    async fn seed() -> laravel::Result<()> {
        db::default_connection()?.query(SCHEMA).unprepared().await?;
        db::query!(
            "INSERT INTO django_site (id, name, domain) VALUES (1, 'Root', 'root.test');
             INSERT INTO sphere (id, name, site_id, allow_facilitator_session_edit, logo, logo_original_name,
                   encounters_policy, event_cover_buttons_at_bottom, visibility, parley_enabled,
                   parley_events_enabled, parley_organizers_enabled, require_session_space)
             VALUES (1, 'Root', 1, 0, '', '', 'disabled', 0, 'public', 0, 0, 0, 0);"
        )
        .unprepared()
        .await?;
        Ok(())
    }

    async fn insert_returning_user(sub: &str) -> laravel::Result<()> {
        let username = format!("auth0|{sub}");
        db::query!(
            "INSERT INTO user (password, is_superuser, date_joined, email, is_active, is_staff, name, slug,
                   user_type, username, discord_username, avatar_url, claim_token, email_verified,
                   pending_email, age_band, privacy_revision, language, avatar_source, uploaded_avatar)
             VALUES ('!unusable', 0, '2030-01-01 00:00:00.000000', '', 1, 0, 'Returning', 'returning',
                   'active', {username}, '', '', '', 0, '', '16_plus', 'r', 'en', 'provider', '')"
        )
        .insert()
        .await?;
        Ok(())
    }

    async fn scalar(sql: &'static str, value: &str) -> laravel::Result<i64> {
        let found = db::default_connection()?
            .query(sql)
            .bind(value.to_owned())
            .scalar::<i64>()
            .await?;
        Ok(found.unwrap_or_default())
    }

    /// The payload of the `django_session` row a key names (saved unsigned-compressed, as JSON).
    async fn session(key: &str) -> laravel::Result<Option<Value>> {
        let data = db::default_connection()?
            .query("SELECT session_data FROM django_session WHERE session_key = ?")
            .bind(key.to_owned())
            .scalar::<String>()
            .await?;
        Ok(data.and_then(|data| {
            let encoded = data.split(':').next()?.to_owned();
            serde_json::from_slice(&URL_SAFE_NO_PAD.decode(encoded).ok()?).ok()
        }))
    }

    /// The age confirmation the signup page last showed this session.
    async fn confirmation_token(key: &str) -> laravel::Result<String> {
        let row = session(key).await?.unwrap_or_default();
        Ok(row["pending_signup"]["confirmation_token"]
            .as_str()
            .unwrap_or_default()
            .to_owned())
    }

    fn query_value(url: &str, name: &str) -> String {
        url.split_once('?')
            .map_or_default(|(_, query)| query)
            .split('&')
            .find_map(|pair| pair.strip_prefix(&format!("{name}=")))
            .unwrap_or_default()
            .to_owned()
    }

    /// A sign-in started at `/crowd/auth0/do/login`: the browser's session key and the state
    /// Auth0 will send back.
    struct Started {
        session: String,
        state: String,
    }

    async fn start(app: &Application) -> Started {
        let response = app.get("/crowd/auth0/do/login").await;
        response.assert_redirect_contains(&format!("https://{TENANT}/authorize?"));
        let location = response.header("location").unwrap_or_default().to_owned();
        Started {
            session: response.cookie("sessionid").unwrap_or_default(),
            state: query_value(&location, "state"),
        }
    }

    /// Auth0's token endpoint for codes it issued once each: a second use is `invalid_grant`.
    fn token_endpoint(spent: &Arc<Mutex<HashSet<String>>>) -> impl Fn(&Request) -> client::FakeResponse + use<> {
        let spent = Arc::clone(spent);
        move |request: &Request| {
            let body = String::from_utf8_lossy(request.body()).into_owned();
            let code = query_value(&format!("?{body}"), "code");
            let fresh = spent.lock().is_ok_and(|mut spent| spent.insert(code));
            let authenticated = request
                .header("authorization")
                .is_some_and(|value| value.starts_with("Basic "));
            if fresh && authenticated {
                client::response().json(json!({"access_token": "access", "token_type": "Bearer"}))
            } else {
                client::response().status(403).json(json!({"error": "invalid_grant"}))
            }
        }
    }

    #[laravel::test(app = auth_app)]
    async fn a_state_this_browser_did_not_start_is_refused(app: Application) -> laravel::Result<()> {
        seed().await?;
        let http = client::fake().prevent_stray_requests();
        let started = start(&app).await;

        app.get("/crowd/auth0/do/login/callback?state=forged&code=c1")
            .cookie("sessionid", &started.session)
            .await
            .assert_redirect_to(format!("http://{HOST}/"));
        app.get(format!(
            "/crowd/auth0/do/login/callback?state={}&code=c1",
            started.state
        ))
        .await
        .assert_redirect_to(format!("http://{HOST}/"));

        http.assert_nothing_sent();
        assert_eq!(
            scalar("SELECT COUNT(*) FROM user WHERE username <> ?", "").await?,
            0,
            "no account"
        );
        Ok(())
    }

    #[laravel::test(app = auth_app)]
    async fn an_unknown_person_answers_the_age_question_and_gets_one_account(app: Application) -> laravel::Result<()> {
        seed().await?;
        let spent = Arc::new(Mutex::new(HashSet::new()));
        let _http = client::fake()
            .with(&format!("{TENANT}/oauth/token"), token_endpoint(&spent))
            .with(
                &format!("{TENANT}/userinfo"),
                json!({"sub": "new-person", "name": "new@example.com", "email": "new@example.com", "email_verified": true}),
            )
            .prevent_stray_requests();

        let started = start(&app).await;
        let callback = app
            .get(format!(
                "/crowd/auth0/do/login/callback?state={}&code=c1",
                started.state
            ))
            .cookie("sessionid", &started.session)
            .await;
        callback.assert_redirect_to(format!("http://{HOST}/crowd/auth0/signup/age"));
        let pending = session(&started.session).await?.unwrap_or_default();
        assert_eq!(
            pending["pending_signup"]["userinfo"]["sub"], "new-person",
            "held for the age question"
        );
        assert!(pending.get("_auth_user_id").is_none(), "nobody is signed in yet");
        assert_eq!(
            scalar("SELECT COUNT(*) FROM user WHERE username = ?", "auth0|new-person").await?,
            0
        );

        app.get("/crowd/auth0/signup/age")
            .cookie("sessionid", &started.session)
            .await
            .assert_successful();
        let token = confirmation_token(&started.session).await?;
        let answered = app
            .post("/crowd/auth0/signup/age")
            .cookie("sessionid", &started.session)
            .form([
                ("name", "Newcomer"),
                ("age_band", "16_plus"),
                ("confirmation_token", token.as_str()),
            ])
            .await;
        answered.assert_redirect_to(format!("http://{HOST}/"));
        let signed_in = answered.cookie("sessionid").unwrap_or_default();
        assert_ne!(signed_in, started.session, "the session key cycles at sign-in");
        assert!(session(&started.session).await?.is_none(), "the old row is gone");
        let user_id = scalar("SELECT id FROM user WHERE username = ?", "auth0|new-person").await?;
        let row = session(&signed_in).await?.unwrap_or_default();
        assert_eq!(
            row["_auth_user_id"],
            user_id.to_string(),
            "Django's session signs the new account in"
        );
        assert_eq!(row["_auth_user_backend"], "django.contrib.auth.backends.ModelBackend");
        assert!(row.get("pending_signup").is_none(), "the pending signup is spent");
        assert_eq!(
            scalar(
                "SELECT COUNT(*) FROM user WHERE age_band = '16_plus' AND name = ?",
                "Newcomer"
            )
            .await?,
            1,
            "the chosen name and age range"
        );

        let again = start(&app).await;
        app.get(format!("/crowd/auth0/do/login/callback?state={}&code=c2", again.state))
            .cookie("sessionid", &again.session)
            .await
            .assert_redirect_to(format!("http://{HOST}/"));
        assert_eq!(
            scalar("SELECT COUNT(*) FROM user WHERE username = ?", "auth0|new-person").await?,
            1,
            "the second sign-in finds the account instead of making another"
        );
        Ok(())
    }

    #[laravel::test(app = auth_app)]
    async fn a_replayed_code_or_state_signs_nobody_in(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_returning_user("returning").await?;
        let spent = Arc::new(Mutex::new(HashSet::new()));
        let http = client::fake()
            .with(&format!("{TENANT}/oauth/token"), token_endpoint(&spent))
            .with(&format!("{TENANT}/userinfo"), json!({"sub": "returning"}))
            .prevent_stray_requests();

        let first = start(&app).await;
        app.get(format!(
            "/crowd/auth0/do/login/callback?state={}&code=once",
            first.state
        ))
        .cookie("sessionid", &first.session)
        .await
        .assert_redirect_to(format!("http://{HOST}/"));

        let second = start(&app).await;
        let reused = app
            .get(format!(
                "/crowd/auth0/do/login/callback?state={}&code=once",
                second.state
            ))
            .cookie("sessionid", &second.session)
            .await;
        reused.assert_redirect_to(format!("http://{HOST}/"));
        let row = session(&second.session).await?.unwrap_or_default();
        assert!(
            row.get("_auth_user_id").is_none(),
            "a code Auth0 refuses signs nobody in"
        );

        app.get(format!(
            "/crowd/auth0/do/login/callback?state={}&code=fresh",
            second.state
        ))
        .cookie("sessionid", &second.session)
        .await
        .assert_redirect_to(format!("http://{HOST}/"));
        let after_replay = session(&second.session).await?.unwrap_or_default();
        assert!(
            after_replay.get("_auth_user_id").is_none(),
            "a spent state signs nobody in"
        );
        // NOTE: the first sign-in's token and userinfo requests, and the refused code's token request.
        http.assert_sent_count(3);
        Ok(())
    }

    #[laravel::test(app = auth_app)]
    async fn a_returning_person_is_signed_in(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_returning_user("returning").await?;
        let spent = Arc::new(Mutex::new(HashSet::new()));
        let _http = client::fake()
            .with(&format!("{TENANT}/oauth/token"), token_endpoint(&spent))
            .with(
                &format!("{TENANT}/userinfo"),
                json!({"sub": "returning", "name": "Provider Name", "email": "back@example.com", "email_verified": true}),
            )
            .prevent_stray_requests();

        let started = start(&app).await;
        let response = app
            .get(format!(
                "/crowd/auth0/do/login/callback?state={}&code=c1",
                started.state
            ))
            .cookie("sessionid", &started.session)
            .await;
        response.assert_redirect_to(format!("http://{HOST}/"));
        let key = response.cookie("sessionid").unwrap_or_default();
        let row = session(&key).await?.unwrap_or_default();
        let user_id = scalar("SELECT id FROM user WHERE username = ?", "auth0|returning").await?;
        assert_eq!(
            row["_auth_user_id"],
            user_id.to_string(),
            "signed in as the returning account"
        );
        assert!(
            row["_auth_user_hash"].as_str().is_some_and(|hash| hash.len() == 64),
            "bound to the password"
        );
        assert_eq!(
            scalar(
                "SELECT COUNT(*) FROM user WHERE last_login IS NOT NULL AND username = ?",
                "auth0|returning"
            )
            .await?,
            1,
            "last_login stamped"
        );
        assert_eq!(
            scalar("SELECT COUNT(*) FROM user WHERE name = ?", "Returning").await?,
            1,
            "a chosen name stays"
        );
        assert_eq!(
            scalar("SELECT COUNT(*) FROM user WHERE email = ?", "back@example.com").await?,
            1,
            "the proven address is copied"
        );

        app.get("/crowd/auth0/do/logout")
            .cookie("sessionid", &key)
            .await
            .assert_redirect_contains(&format!("https://{TENANT}/v2/logout?returnTo="));
        assert!(session(&key).await?.is_none(), "sign-out deletes the session row");
        Ok(())
    }
}
