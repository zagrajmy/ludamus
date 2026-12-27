//! Sign-in through `WorkOS` `AuthKit` against a stand-in for its code exchange (the framework's
//! HTTP fake, matched on the real `<WORKOS_BASE_URL>/user_management/authenticate` URL). Each
//! test starts at `/crowd/auth/do/login`, as a browser does, and reads Django's
//! `django_session` rows to see who the cookie now signs in.
//!
//! The database is built from `tests/fixtures/schema.sql` (Django's tables, no rows).

#[cfg(test)]
mod support;

#[cfg(test)]
mod workos {
    use std::collections::{HashMap, HashSet};
    use std::sync::{Arc, Mutex};

    use base64::Engine;
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use laravel::db;
    use laravel::http::client::{self, Request};
    use laravel::testing::prelude::*;
    use serde_json::{Value, json};

    const HOST: &str = "root.test";
    const WORKOS: &str = "https://workos.test";
    const CLIENT_ID: &str = "client_01";
    const API_KEY: &str = "sk_test_key";

    fn auth_app() -> Application {
        let database = crate::support::database("workos", "");
        let app = app::configure()
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs([
                ("APP_URL", format!("http://{HOST}")),
                ("DB_CONNECTION", database.connection),
                ("DATABASE_URL", database.url),
                ("MAIL_FILE_DIR", database.mail_dir),
                ("DJANGO_SECRET_KEY", "workos-test-secret".to_owned()),
                ("WORKOS_BASE_URL", WORKOS.to_owned()),
                ("WORKOS_CLIENT_ID", CLIENT_ID.to_owned()),
                ("WORKOS_API_KEY", API_KEY.to_owned()),
                ("INERTIA_SSR", "false".to_owned()),
                ("LOG_LEVEL", "error".to_owned()),
            ])
            .create();
        crate::support::remember(app)
    }

    async fn seed() -> laravel::Result<()> {
        crate::support::build_schema().await?;
        db::query!(
            "INSERT INTO django_site (id, name, domain) VALUES (1, 'Root', 'root.test');
             INSERT INTO sphere (id, name, site_id, allow_facilitator_session_edit, logo, logo_original_name,
                   encounters_policy, event_cover_buttons_at_bottom, visibility, parley_enabled,
                   parley_events_enabled, parley_organizers_enabled, require_session_space)
             VALUES (1, 'Root', 1, FALSE, '', '', 'disabled', FALSE, 'public', FALSE, FALSE, FALSE, FALSE);"
        )
        .unprepared()
        .await?;
        Ok(())
    }

    /// An account that signed in before, under `username`, holding `email`.
    async fn insert_account(username: &str, slug: &str, email: &str) -> laravel::Result<()> {
        db::query!(
            "INSERT INTO \"user\" (password, is_superuser, date_joined, email, is_active, is_staff, name, slug,
                   user_type, username, discord_username, avatar_url, claim_token, email_verified,
                   pending_email, age_band, privacy_revision, language, avatar_source, uploaded_avatar)
             VALUES ('!unusable', FALSE, '2030-01-01 00:00:00.000000', {email}, TRUE, FALSE, 'Returning', {slug},
                   'active', {username}, '', '', '', FALSE, '', '16_plus', '00000000000000000000000000000000', 'en', 'provider', '')"
        )
        .insert()
        .await?;
        Ok(())
    }

    async fn insert_returning_user(id: &str) -> laravel::Result<()> {
        insert_account(&format!("workos|{id}"), "returning", "").await
    }

    async fn scalar(sql: &'static str, value: &str) -> laravel::Result<i64> {
        let found = db::default_connection()?
            .query(sql)
            .bind(value.to_owned())
            .scalar::<i64>()
            .await?;
        Ok(found.unwrap_or_default())
    }

    async fn username_of(slug: &str) -> laravel::Result<String> {
        let found = db::default_connection()?
            .query("SELECT username FROM \"user\" WHERE slug = $1")
            .bind(slug.to_owned())
            .scalar::<String>()
            .await?;
        Ok(found.unwrap_or_default())
    }

    /// The payload of the `django_session` row a key names (saved unsigned-compressed, as JSON).
    async fn session(key: &str) -> laravel::Result<Option<Value>> {
        let data = db::default_connection()?
            .query("SELECT session_data FROM django_session WHERE session_key = $1")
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

    /// A sign-in started at `/crowd/auth/do/login`: the browser's session key, and the state
    /// `AuthKit` will send back.
    struct Started {
        session: String,
        state: String,
    }

    async fn start(app: &Application) -> Started {
        start_at(app, "/crowd/auth/do/login").await
    }

    async fn start_at(app: &Application, login: &str) -> Started {
        let response = app.get(login).await;
        response.assert_redirect_contains(&format!("{WORKOS}/user_management/authorize?"));
        let location = response.header("location").unwrap_or_default().to_owned();
        assert_eq!(query_value(&location, "client_id"), CLIENT_ID, "{location}");
        assert_eq!(query_value(&location, "provider"), "authkit", "{location}");
        Started {
            session: response.cookie("sessionid").unwrap_or_default(),
            state: query_value(&location, "state"),
        }
    }

    /// An access token whose claims name `AuthKit` session `sid`, as `WorkOS` signs one.
    fn access_token(sid: &str) -> String {
        format!(
            "{}.{}.signature",
            URL_SAFE_NO_PAD.encode(json!({"alg": "RS256"}).to_string()),
            URL_SAFE_NO_PAD.encode(json!({"sid": sid}).to_string())
        )
    }

    /// A `WorkOS` `User` with `id`, plus `extra`.
    fn user(id: &str, extra: &Value) -> Value {
        let mut user = json!({
            "object": "user", "id": id, "email": "", "email_verified": false,
            "first_name": null, "last_name": null, "profile_picture_url": null, "external_id": null,
        });
        if let (Some(user), Some(extra)) = (user.as_object_mut(), extra.as_object()) {
            user.extend(extra.clone());
        }
        user
    }

    /// `WorkOS`'s code exchange: each code it issued buys its user once, for this client and API
    /// key; a second use, or a code it never issued, is `invalid_grant`.
    #[derive(Clone, Default)]
    struct Provider {
        spent: Arc<Mutex<HashSet<String>>>,
        issued: Arc<Mutex<HashMap<String, Value>>>,
    }

    impl Provider {
        /// A code that signs in the `WorkOS` user `id` described by `extra`.
        fn issue(&self, code: &str, id: &str, extra: &Value) {
            if let Ok(mut issued) = self.issued.lock() {
                issued.insert(code.to_owned(), user(id, extra));
            }
        }

        fn authenticate(&self) -> impl Fn(&Request) -> client::FakeResponse + use<> {
            let provider = self.clone();
            move |request: &Request| {
                let body: Value = serde_json::from_slice(request.body()).unwrap_or_default();
                let code = body["code"].as_str().unwrap_or_default().to_owned();
                let fresh = provider.spent.lock().is_ok_and(|mut spent| spent.insert(code.clone()));
                let user = provider
                    .issued
                    .lock()
                    .ok()
                    .and_then(|issued| issued.get(&code).cloned());
                let ours = body["client_id"] == CLIENT_ID
                    && body["client_secret"] == API_KEY
                    && body["grant_type"] == "authorization_code";
                match user {
                    Some(user) if fresh && ours => client::response().json(json!({
                        "user": user,
                        "access_token": access_token(&format!("session_{code}")),
                        "refresh_token": "refresh",
                        "authentication_method": "Password",
                    })),
                    _ => client::response().status(400).json(json!({"error": "invalid_grant"})),
                }
            }
        }

        fn fake(&self) -> client::HttpFake {
            client::fake()
                .with("workos.test/user_management/authenticate", self.authenticate())
                .prevent_stray_requests()
        }
    }

    /// The callback for `started` with `code`.
    async fn callback(app: &Application, started: &Started, code: &str) -> laravel::testing::TestResponse {
        app.get(format!(
            "/crowd/auth/do/login/callback?state={}&code={code}",
            started.state
        ))
        .cookie("sessionid", &started.session)
        .await
    }

    /// Who the session row signs in after a callback with `code`, if anyone.
    async fn signed_in_after(app: &Application, started: &Started, code: &str) -> laravel::Result<Option<Value>> {
        let response = callback(app, started, code).await;
        response.assert_redirect_to(format!("http://{HOST}/"));
        let key = response.cookie("sessionid").unwrap_or_else(|| started.session.clone());
        Ok(session(&key).await?.and_then(|row| row.get("_auth_user_id").cloned()))
    }

    #[laravel::test(app = auth_app)]
    async fn a_state_this_browser_did_not_start_is_refused(app: Application) -> laravel::Result<()> {
        seed().await?;
        let http = client::fake().prevent_stray_requests();
        let started = start(&app).await;

        app.get("/crowd/auth/do/login/callback?state=forged&code=c1")
            .cookie("sessionid", &started.session)
            .await
            .assert_redirect_to(format!("http://{HOST}/"));
        app.get(format!("/crowd/auth/do/login/callback?state={}&code=c1", started.state))
            .await
            .assert_redirect_to(format!("http://{HOST}/"));

        http.assert_nothing_sent();
        assert_eq!(
            scalar("SELECT COUNT(*) FROM \"user\" WHERE username <> $1", "").await?,
            0,
            "no account"
        );
        Ok(())
    }

    /// `AuthKit` reports a cancelled or failed sign-in on the callback; the error page explains it
    /// and no code is exchanged.
    #[laravel::test(app = auth_app)]
    async fn an_authkit_error_goes_to_the_error_page(app: Application) -> laravel::Result<()> {
        seed().await?;
        let http = client::fake().prevent_stray_requests();
        let started = start(&app).await;

        app.get(format!(
            "/crowd/auth/do/login/callback?state={}&error=access_denied",
            started.state
        ))
        .cookie("sessionid", &started.session)
        .await
        .assert_redirect_to("/auth-error/?error=access_denied");

        http.assert_nothing_sent();
        Ok(())
    }

    #[laravel::test(app = auth_app)]
    async fn an_unknown_person_answers_the_age_question_and_gets_one_account(app: Application) -> laravel::Result<()> {
        seed().await?;
        let provider = Provider::default();
        let _http = provider.fake();
        let person = json!({"email": "new@example.com", "email_verified": true, "first_name": "new@example.com"});

        let started = start(&app).await;
        provider.issue("c1", "user_new", &person);
        callback(&app, &started, "c1")
            .await
            .assert_redirect_to(format!("http://{HOST}/crowd/auth/signup/age"));
        let pending = session(&started.session).await?.unwrap_or_default();
        assert_eq!(
            pending["pending_signup"]["authentication"]["identity"]["provider_user_id"], "user_new",
            "held for the age question, as Django holds it"
        );
        assert_eq!(pending["pending_signup"]["authentication"]["session_id"], "session_c1");
        assert!(pending.get("_auth_user_id").is_none(), "nobody is signed in yet");

        let page = app
            .get("/crowd/auth/signup/age")
            .cookie("sessionid", &started.session)
            .await;
        page.assert_successful();
        assert_eq!(
            page.assert_inertia().page().props["name"],
            "new",
            "an email-shaped name gives way to the address's local part"
        );
        let token = confirmation_token(&started.session).await?;
        let answered = app
            .post("/crowd/auth/signup/age")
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
        let user_id = scalar("SELECT id FROM \"user\" WHERE username = $1", "workos|user_new").await?;
        let row = session(&signed_in).await?.unwrap_or_default();
        assert_eq!(
            row["_auth_user_id"],
            user_id.to_string(),
            "Django's session signs the new account in"
        );
        assert_eq!(
            row["workos_session_id"], "session_c1",
            "the AuthKit session, to end at sign-out"
        );
        assert!(row.get("pending_signup").is_none(), "the pending signup is spent");
        assert_eq!(
            scalar(
                "SELECT COUNT(*) FROM \"user\" WHERE age_band = '16_plus' AND name = 'Newcomer' AND slug = $1",
                "user_new"
            )
            .await?,
            1,
            "the chosen name and age range, on the slug the provider id gives"
        );

        let again = start(&app).await;
        provider.issue("c2", "user_new", &person);
        assert!(signed_in_after(&app, &again, "c2").await?.is_some());
        assert_eq!(
            scalar("SELECT COUNT(*) FROM \"user\" WHERE username = $1", "workos|user_new").await?,
            1,
            "the second sign-in finds the account instead of making another"
        );
        Ok(())
    }

    /// On Postgres an account's insert waits before it lands, so the second sign-in reads the
    /// accounts while the first one's write is still open: only the identity lock orders them.
    async fn slow_account_writes() -> laravel::Result<()> {
        let connection = db::default_connection()?;
        if connection.driver() == db::Driver::Postgres {
            connection
                .query(
                    "CREATE FUNCTION slow_account() RETURNS trigger LANGUAGE plpgsql AS
                       $$ BEGIN PERFORM pg_sleep(0.3); RETURN NEW; END $$;
                     CREATE TRIGGER slow_account BEFORE INSERT ON \"user\"
                       FOR EACH ROW EXECUTE FUNCTION slow_account();",
                )
                .unprepared()
                .await?;
        }
        Ok(())
    }

    /// A browser held at the age question for `WorkOS` user `id`, and the token it carries.
    async fn held_at_age_question(app: &Application, provider: &Provider, code: &str, id: &str) -> (String, String) {
        let started = start(app).await;
        provider.issue(code, id, &json!({"email": "twin@example.com", "email_verified": true}));
        callback(app, &started, code)
            .await
            .assert_redirect_to(format!("http://{HOST}/crowd/auth/signup/age"));
        app.get("/crowd/auth/signup/age")
            .cookie("sessionid", &started.session)
            .await
            .assert_successful();
        let token = confirmation_token(&started.session).await.unwrap_or_default();
        (started.session, token)
    }

    /// Two first sign-ins of one identity at once (two tabs, say) hold the identity's advisory
    /// lock in turn on Postgres, and the write lock on SQLite: the second finds the account the
    /// first made, and neither fails.
    #[laravel::test(app = auth_app)]
    async fn one_identity_signing_up_twice_at_once_gets_one_account(app: Application) -> laravel::Result<()> {
        seed().await?;
        slow_account_writes().await?;
        let provider = Provider::default();
        let _http = provider.fake();
        let (first, first_token) = held_at_age_question(&app, &provider, "c1", "user_twin").await;
        let (second, second_token) = held_at_age_question(&app, &provider, "c2", "user_twin").await;

        let answer = |session: &str, token: &str| {
            app.post("/crowd/auth/signup/age").cookie("sessionid", session).form([
                ("name", "Twin"),
                ("age_band", "16_plus"),
                ("confirmation_token", token),
            ])
        };
        let (one, other) = tokio::join!(answer(&first, &first_token), answer(&second, &second_token));

        one.assert_redirect_to(format!("http://{HOST}/"));
        other.assert_redirect_to(format!("http://{HOST}/"));
        assert_eq!(
            scalar("SELECT COUNT(*) FROM \"user\" WHERE username = $1", "workos|user_twin").await?,
            1,
            "one account for the identity"
        );
        Ok(())
    }

    #[laravel::test(app = auth_app)]
    async fn a_nameless_organizer_resumes_setup_after_saving_the_profile(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_returning_user("user_back").await?;
        db::query!("UPDATE \"user\" SET name = ''").update().await?;
        let provider = Provider::default();
        let _http = provider.fake();
        let started = start_at(&app, "/crowd/auth/do/login?next=/organize/setup/").await;
        provider.issue("setup", "user_back", &json!({}));
        let response = callback(&app, &started, "setup").await;
        let profile = "/crowd/profile/?next=%2Forganize%2Fsetup%2F";
        response.assert_redirect_to(format!("http://{HOST}{profile}"));
        app.post(profile)
            .cookie("sessionid", response.cookie("sessionid").unwrap_or_default())
            .form([("name", "Dice Club Organizer")])
            .await
            .assert_redirect_to("/organize/setup/");
        Ok(())
    }

    /// An account with no name goes to its profile first, on the host its return address names:
    /// this host for a path, the named host for an address with or without a scheme.
    #[laravel::test(app = auth_app)]
    async fn a_nameless_account_lands_on_the_profile_of_the_host_it_came_from(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_returning_user("user_back").await?;
        db::query!("UPDATE \"user\" SET name = ''").update().await?;
        let provider = Provider::default();
        let _http = provider.fake();

        for (code, next, landing) in [
            (
                "path",
                "/a/b/c",
                format!("http://{HOST}/crowd/profile/?next=%2Fa%2Fb%2Fc"),
            ),
            (
                "unsafe",
                "https://sphere.root.test//other.test/",
                "https://sphere.root.test/crowd/profile/?next=%2F".to_owned(),
            ),
            (
                "full",
                "https://sphere.root.test/a",
                "https://sphere.root.test/crowd/profile/?next=%2Fa".to_owned(),
            ),
            (
                "bare",
                "//sphere.root.test/a",
                "http://sphere.root.test/crowd/profile/?next=%2Fa".to_owned(),
            ),
        ] {
            let started = start_at(&app, &format!("/crowd/auth/do/login?next={next}")).await;
            provider.issue(code, "user_back", &json!({}));
            callback(&app, &started, code).await.assert_redirect_to(landing);
        }
        Ok(())
    }

    #[laravel::test(app = auth_app)]
    async fn a_replayed_code_or_state_signs_nobody_in(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_returning_user("user_back").await?;
        let provider = Provider::default();
        let http = provider.fake();

        let first = start(&app).await;
        provider.issue("once", "user_back", &json!({}));
        assert!(
            signed_in_after(&app, &first, "once").await?.is_some(),
            "the code's first use"
        );

        let second = start(&app).await;
        assert_eq!(
            signed_in_after(&app, &second, "once").await?,
            None,
            "a code WorkOS refuses signs nobody in"
        );
        provider.issue("fresh", "user_back", &json!({}));
        assert_eq!(
            signed_in_after(&app, &second, "fresh").await?,
            None,
            "a spent state signs nobody in"
        );
        // NOTE: the first sign-in's exchange and the refused code's; the spent state sends none.
        http.assert_sent_count(2);
        Ok(())
    }

    #[laravel::test(app = auth_app)]
    async fn a_returning_person_is_signed_in_and_signs_out_through_authkit(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_returning_user("user_back").await?;
        let provider = Provider::default();
        let _http = provider.fake();

        let started = start(&app).await;
        provider.issue(
            "c1",
            "user_back",
            &json!({"first_name": "Provider", "last_name": "Name", "email": "back@example.com", "email_verified": true}),
        );
        let response = callback(&app, &started, "c1").await;
        response.assert_redirect_to(format!("http://{HOST}/"));
        let key = response.cookie("sessionid").unwrap_or_default();
        let row = session(&key).await?.unwrap_or_default();
        let user_id = scalar("SELECT id FROM \"user\" WHERE username = $1", "workos|user_back").await?;
        assert_eq!(
            row["_auth_user_id"],
            user_id.to_string(),
            "signed in as the returning account"
        );
        assert_eq!(
            scalar("SELECT COUNT(*) FROM \"user\" WHERE name = $1", "Returning").await?,
            1,
            "a chosen name stays"
        );
        assert_eq!(
            scalar("SELECT COUNT(*) FROM \"user\" WHERE email = $1", "back@example.com").await?,
            1,
            "the proven address is copied"
        );

        let out = app.get("/crowd/auth/do/logout").cookie("sessionid", &key).await;
        out.assert_redirect_to(format!(
            "{WORKOS}/user_management/sessions/logout?session_id=session_c1&return_to=http%3A%2F%2F{HOST}%2Fcrowd%2Fauth%2Fdo%2Flogout%2Fredirect"
        ));
        assert!(session(&key).await?.is_none(), "sign-out deletes the session row");
        let target = out.cookie("logout_target").unwrap_or_default();
        assert!(!target.is_empty(), "the sphere to land on rides in a cookie");

        app.get("/crowd/auth/do/logout/redirect")
            .cookie("logout_target", &target)
            .await
            .assert_redirect_to(format!("http://{HOST}/"));
        app.get("/crowd/auth/do/logout/redirect")
            .cookie("logout_target", "forged")
            .await
            .assert_redirect_to("/");
        Ok(())
    }

    /// A signed-in account that declares itself under 13 is disabled, and the guardian page's
    /// link ends its `AuthKit` session first, so the next sign-in cannot resume it silently.
    #[laravel::test(app = auth_app)]
    async fn an_under_13_answer_ends_the_authkit_session_on_the_guardian_page(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_returning_user("user_back").await?;
        let provider = Provider::default();
        let _http = provider.fake();
        let started = start(&app).await;
        provider.issue("c1", "user_back", &json!({}));
        let key = callback(&app, &started, "c1")
            .await
            .cookie("sessionid")
            .unwrap_or_default();

        let page = app
            .post("/crowd/profile/privacy/age/")
            .cookie("sessionid", &key)
            .form([("age_band", "under_13"), ("confirm", "disable")])
            .await;
        page.assert_successful();
        let login = format!("http%3A%2F%2F{HOST}%2Fcrowd%2Fauth%2Fdo%2Flogin");
        assert_eq!(
            page.assert_inertia().page().props["guardianUrl"],
            format!("{WORKOS}/user_management/sessions/logout?session_id=session_c1&return_to={login}"),
        );
        assert!(session(&key).await?.is_none(), "signed out");
        assert_eq!(
            scalar(
                "SELECT COUNT(*) FROM \"user\" WHERE is_active = FALSE AND username = $1",
                "workos|user_back"
            )
            .await?,
            1,
            "the account is disabled"
        );
        Ok(())
    }

    /// A session from before `WorkOS` has no `AuthKit` session to end, so sign-out goes straight
    /// back to the sphere.
    #[laravel::test(app = auth_app)]
    async fn signing_out_without_an_authkit_session_skips_the_hop(app: Application) -> laravel::Result<()> {
        seed().await?;
        let http = client::fake().prevent_stray_requests();
        app.get("/crowd/auth/do/logout")
            .await
            .assert_redirect_to(format!("http://{HOST}/"));
        http.assert_nothing_sent();
        Ok(())
    }

    /// The Auth0-era account the `WorkOS` import's `external_id` names is adopted: it takes the
    /// identity's username, so it is the account that signs in, now and later.
    #[laravel::test(app = auth_app)]
    async fn a_legacy_account_is_adopted_by_its_external_id(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_account("auth0|google-oauth2|123", "legacy", "old@example.com").await?;
        let provider = Provider::default();
        let _http = provider.fake();

        let started = start(&app).await;
        provider.issue(
            "c1",
            "user_moved",
            &json!({"external_id": "google-oauth2|123", "email": "other@example.com", "email_verified": true}),
        );
        let signed_in = signed_in_after(&app, &started, "c1").await?;
        let legacy_id = scalar("SELECT id FROM \"user\" WHERE slug = $1", "legacy").await?;
        assert_eq!(
            signed_in,
            Some(json!(legacy_id.to_string())),
            "no age question, the old account"
        );
        assert_eq!(username_of("legacy").await?, "workos|user_moved");
        assert_eq!(
            scalar("SELECT COUNT(*) FROM \"user\" WHERE username <> $1", "").await?,
            1,
            "no second account"
        );
        Ok(())
    }

    /// Without an `external_id`, a verified address finds the Auth0-era account that holds it;
    /// an unverified one does not, and neither does a verified one when the `external_id` it
    /// does carry names no account.
    #[laravel::test(app = auth_app)]
    async fn a_legacy_account_is_adopted_by_a_verified_address_only(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_account("auth0|email|1", "by-email", "Same@Example.com").await?;
        insert_account("auth0|email|2", "kept", "kept@example.com").await?;
        let provider = Provider::default();
        let _http = provider.fake();

        let verified = start(&app).await;
        provider.issue(
            "c1",
            "user_a",
            &json!({"email": "same@example.com", "email_verified": true}),
        );
        assert!(
            signed_in_after(&app, &verified, "c1").await?.is_some(),
            "the verified address signs in"
        );
        assert_eq!(username_of("by-email").await?, "workos|user_a", "in any letter case");

        for (code, id, extra) in [
            (
                "c2",
                "user_b",
                json!({"email": "kept@example.com", "email_verified": false}),
            ),
            (
                "c3",
                "user_c",
                json!({"email": "kept@example.com", "email_verified": true, "external_id": "gone"}),
            ),
        ] {
            let started = start(&app).await;
            provider.issue(code, id, &extra);
            callback(&app, &started, code)
                .await
                .assert_redirect_to(format!("http://{HOST}/crowd/auth/signup/age"));
        }
        assert_eq!(username_of("kept").await?, "auth0|email|2", "left alone");
        Ok(())
    }
}
