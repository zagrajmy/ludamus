//! Sign-in through Auth0 against a stand-in for its token endpoint and its JWKS (the
//! framework's HTTP fake, matched on the real `https://<AUTH0_DOMAIN>/…` URLs). ID tokens are
//! signed here with RSA keys made for these tests (`fixtures/id-token-*.der`, PKCS#8). Each test starts
//! at `/crowd/auth0/do/login`, as a browser does, and reads Django's `django_session` rows to
//! see who the cookie now signs in.
//!
//! The database is built from `tests/fixtures/schema.sql` (Django's tables, no rows).

#[cfg(test)]
mod support;

#[cfg(test)]
mod auth0 {
    use std::collections::{HashMap, HashSet};
    use std::sync::{Arc, Mutex};

    use base64::Engine;
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use laravel::db;
    use laravel::http::client::{self, Request};
    use laravel::testing::prelude::*;
    use serde_json::{Value, json};

    const HOST: &str = "root.test";
    const TENANT: &str = "tenant.test";
    const CLIENT_ID: &str = "client-id";
    const KEY: &[u8] = include_bytes!("fixtures/id-token-key.der");
    const OTHER_KEY: &[u8] = include_bytes!("fixtures/id-token-other-key.der");
    const KID: &str = "tenant-key-1";

    fn auth_app() -> Application {
        let database = crate::support::database("auth0", "");
        let app = app::configure()
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs([
                ("APP_URL", format!("http://{HOST}")),
                ("DB_CONNECTION", database.connection),
                ("DATABASE_URL", database.url),
                ("MAIL_FILE_DIR", database.mail_dir),
                ("DJANGO_SECRET_KEY", "auth0-test-secret".to_owned()),
                ("AUTH0_DOMAIN", TENANT.to_owned()),
                ("AUTH0_CLIENT_ID", CLIENT_ID.to_owned()),
                ("AUTH0_CLIENT_SECRET", "client-secret".to_owned()),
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

    async fn insert_returning_user(sub: &str) -> laravel::Result<()> {
        let username = format!("auth0|{sub}");
        db::query!(
            "INSERT INTO \"user\" (password, is_superuser, date_joined, email, is_active, is_staff, name, slug,
                   user_type, username, discord_username, avatar_url, claim_token, email_verified,
                   pending_email, age_band, privacy_revision, language, avatar_source, uploaded_avatar)
             VALUES ('!unusable', FALSE, '2030-01-01 00:00:00.000000', '', TRUE, FALSE, 'Returning', 'returning',
                   'active', {username}, '', '', '', FALSE, '', '16_plus', '00000000000000000000000000000000', 'en', 'provider', '')"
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

    /// A sign-in started at `/crowd/auth0/do/login`: the browser's session key, and the state
    /// and nonce Auth0 will send back.
    struct Started {
        session: String,
        state: String,
        nonce: String,
    }

    async fn start(app: &Application) -> Started {
        start_at(app, "/crowd/auth0/do/login").await
    }

    async fn start_at(app: &Application, login: &str) -> Started {
        let response = app.get(login).await;
        response.assert_redirect_contains(&format!("https://{TENANT}/authorize?"));
        let location = response.header("location").unwrap_or_default().to_owned();
        Started {
            session: response.cookie("sessionid").unwrap_or_default(),
            state: query_value(&location, "state"),
            nonce: query_value(&location, "nonce"),
        }
    }

    fn now() -> i64 {
        laravel::now().timestamp().as_second()
    }

    /// The claims Auth0 puts in an ID token for this client and sign-in, plus `extra`.
    fn claims(nonce: &str, extra: &Value) -> Value {
        let mut claims = json!({
            "iss": format!("https://{TENANT}/"),
            "aud": CLIENT_ID,
            "iat": now(),
            "exp": now().saturating_add(36000),
            "nonce": nonce,
        });
        if let (Some(claims), Some(extra)) = (claims.as_object_mut(), extra.as_object()) {
            claims.extend(extra.clone());
        }
        claims
    }

    fn encode(value: &Value) -> String {
        URL_SAFE_NO_PAD.encode(value.to_string())
    }

    /// A compact JWS of `claims`, signed RS256 with `key` under `kid`.
    fn signed(claims: &Value, key: &[u8], kid: &str) -> String {
        let pair = ring::signature::RsaKeyPair::from_pkcs8(key).expect("the fixture is a PKCS#8 RSA key");
        let input = format!(
            "{}.{}",
            encode(&json!({"alg": "RS256", "typ": "JWT", "kid": kid})),
            encode(claims)
        );
        let mut signature = vec![0; pair.public().modulus_len()];
        pair.sign(
            &ring::signature::RSA_PKCS1_SHA256,
            &ring::rand::SystemRandom::new(),
            input.as_bytes(),
            &mut signature,
        )
        .expect("RSA signing succeeds");
        format!("{input}.{}", URL_SAFE_NO_PAD.encode(signature))
    }

    /// The tenant's JWKS holding `keys`.
    fn jwks(keys: &[(&[u8], &str)]) -> Value {
        let keys: Vec<Value> = keys
            .iter()
            .map(|(key, kid)| {
                let pair = ring::signature::RsaKeyPair::from_pkcs8(key).expect("the fixture is a PKCS#8 RSA key");
                let public = ring::rsa::PublicKeyComponents::<Vec<u8>>::from(pair.public());
                json!({
                    "kty": "RSA", "use": "sig", "alg": "RS256", "kid": kid,
                    "n": URL_SAFE_NO_PAD.encode(public.n), "e": URL_SAFE_NO_PAD.encode(public.e),
                })
            })
            .collect();
        json!({ "keys": keys })
    }

    /// Auth0's token endpoint: each code it issued buys its ID token once; a second use, or a
    /// code it never issued, is `invalid_grant`.
    #[derive(Clone, Default)]
    struct Tenant {
        spent: Arc<Mutex<HashSet<String>>>,
        issued: Arc<Mutex<HashMap<String, String>>>,
    }

    impl Tenant {
        fn issue(&self, code: &str, id_token: String) {
            if let Ok(mut issued) = self.issued.lock() {
                issued.insert(code.to_owned(), id_token);
            }
        }

        /// A code whose ID token says `extra` about the person who started `started`.
        fn issue_for(&self, code: &str, started: &Started, extra: &Value) {
            self.issue(code, signed(&claims(&started.nonce, extra), KEY, KID));
        }

        fn token_endpoint(&self) -> impl Fn(&Request) -> client::FakeResponse + use<> {
            let tenant = self.clone();
            move |request: &Request| {
                let body = String::from_utf8_lossy(request.body()).into_owned();
                let code = query_value(&format!("?{body}"), "code");
                let fresh = tenant.spent.lock().is_ok_and(|mut spent| spent.insert(code.clone()));
                let id_token = tenant.issued.lock().ok().and_then(|issued| issued.get(&code).cloned());
                let authenticated = request
                    .header("authorization")
                    .is_some_and(|value| value.starts_with("Basic "));
                match id_token {
                    Some(id_token) if fresh && authenticated => client::response()
                        .json(json!({"access_token": "access", "token_type": "Bearer", "id_token": id_token})),
                    _ => client::response().status(403).json(json!({"error": "invalid_grant"})),
                }
            }
        }

        fn fake(&self) -> client::HttpFake {
            client::fake()
                .with(&format!("{TENANT}/oauth/token"), self.token_endpoint())
                .with(&format!("{TENANT}/.well-known/jwks.json"), jwks(&[(KEY, KID)]))
                .prevent_stray_requests()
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
            scalar("SELECT COUNT(*) FROM \"user\" WHERE username <> $1", "").await?,
            0,
            "no account"
        );
        Ok(())
    }

    #[laravel::test(app = auth_app)]
    async fn an_unknown_person_answers_the_age_question_and_gets_one_account(app: Application) -> laravel::Result<()> {
        seed().await?;
        let tenant = Tenant::default();
        let _http = tenant.fake();
        let person =
            json!({"sub": "new-person", "name": "new@example.com", "email": "new@example.com", "email_verified": true});

        let started = start(&app).await;
        tenant.issue_for("c1", &started, &person);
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
            scalar("SELECT COUNT(*) FROM \"user\" WHERE username = $1", "auth0|new-person").await?,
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
        let user_id = scalar("SELECT id FROM \"user\" WHERE username = $1", "auth0|new-person").await?;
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
                "SELECT COUNT(*) FROM \"user\" WHERE age_band = '16_plus' AND name = $1",
                "Newcomer"
            )
            .await?,
            1,
            "the chosen name and age range"
        );

        let again = start(&app).await;
        tenant.issue_for("c2", &again, &person);
        app.get(format!("/crowd/auth0/do/login/callback?state={}&code=c2", again.state))
            .cookie("sessionid", &again.session)
            .await
            .assert_redirect_to(format!("http://{HOST}/"));
        assert_eq!(
            scalar("SELECT COUNT(*) FROM \"user\" WHERE username = $1", "auth0|new-person").await?,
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

    /// A browser held at the age question for `person`, and the token that question carries.
    async fn held_at_age_question(app: &Application, tenant: &Tenant, code: &str, person: &Value) -> (String, String) {
        let started = start(app).await;
        tenant.issue_for(code, &started, person);
        app.get(format!(
            "/crowd/auth0/do/login/callback?state={}&code={code}",
            started.state
        ))
        .cookie("sessionid", &started.session)
        .await
        .assert_redirect_to(format!("http://{HOST}/crowd/auth0/signup/age"));
        app.get("/crowd/auth0/signup/age")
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
        let tenant = Tenant::default();
        let _http = tenant.fake();
        let person =
            json!({"sub": "twin", "name": "twin@example.com", "email": "twin@example.com", "email_verified": true});
        let (first, first_token) = held_at_age_question(&app, &tenant, "c1", &person).await;
        let (second, second_token) = held_at_age_question(&app, &tenant, "c2", &person).await;

        let answer = |session: &str, token: &str| {
            app.post("/crowd/auth0/signup/age").cookie("sessionid", session).form([
                ("name", "Twin"),
                ("age_band", "16_plus"),
                ("confirmation_token", token),
            ])
        };
        let (one, other) = tokio::join!(answer(&first, &first_token), answer(&second, &second_token));

        one.assert_redirect_to(format!("http://{HOST}/"));
        other.assert_redirect_to(format!("http://{HOST}/"));
        assert_eq!(
            scalar("SELECT COUNT(*) FROM \"user\" WHERE username = $1", "auth0|twin").await?,
            1,
            "one account for the identity"
        );
        Ok(())
    }

    #[laravel::test(app = auth_app)]
    async fn a_nameless_organizer_resumes_setup_after_saving_the_profile(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_returning_user("returning").await?;
        db::query!("UPDATE \"user\" SET name = ''").update().await?;
        let tenant = Tenant::default();
        let _http = tenant.fake();
        let started = start_at(&app, "/crowd/auth0/do/login?next=/organize/setup/").await;
        tenant.issue_for("setup", &started, &json!({"sub": "returning"}));
        let response = app
            .get(format!(
                "/crowd/auth0/do/login/callback?state={}&code=setup",
                started.state
            ))
            .cookie("sessionid", &started.session)
            .await;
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
        insert_returning_user("returning").await?;
        db::query!("UPDATE \"user\" SET name = ''").update().await?;
        let tenant = Tenant::default();
        let _http = tenant.fake();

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
            let login = format!("/crowd/auth0/do/login?next={next}");
            let started = start_at(&app, &login).await;
            tenant.issue_for(code, &started, &json!({"sub": "returning"}));
            app.get(format!(
                "/crowd/auth0/do/login/callback?state={}&code={code}",
                started.state
            ))
            .cookie("sessionid", &started.session)
            .await
            .assert_redirect_to(landing);
        }
        Ok(())
    }

    #[laravel::test(app = auth_app)]
    async fn a_replayed_code_or_state_signs_nobody_in(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_returning_user("returning").await?;
        let tenant = Tenant::default();
        let http = tenant.fake();

        let first = start(&app).await;
        tenant.issue_for("once", &first, &json!({"sub": "returning"}));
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
        // NOTE: the first sign-in's token and JWKS requests, and the refused code's token request.
        http.assert_sent_count(3);
        Ok(())
    }

    #[laravel::test(app = auth_app)]
    async fn a_returning_person_is_signed_in(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_returning_user("returning").await?;
        let tenant = Tenant::default();
        let _http = tenant.fake();

        let started = start(&app).await;
        tenant.issue_for(
            "c1",
            &started,
            &json!({"sub": "returning", "name": "Provider Name", "email": "back@example.com", "email_verified": true}),
        );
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
        let user_id = scalar("SELECT id FROM \"user\" WHERE username = $1", "auth0|returning").await?;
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
                "SELECT COUNT(*) FROM \"user\" WHERE last_login IS NOT NULL AND username = $1",
                "auth0|returning"
            )
            .await?,
            1,
            "last_login stamped"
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

        app.get("/crowd/auth0/do/logout")
            .cookie("sessionid", &key)
            .await
            .assert_redirect_contains(&format!("https://{TENANT}/v2/logout?returnTo="));
        assert!(session(&key).await?.is_none(), "sign-out deletes the session row");
        Ok(())
    }

    /// Who the session row signs in after a callback with `code`, if anyone.
    async fn signed_in_after(app: &Application, started: &Started, code: &str) -> laravel::Result<Option<Value>> {
        let response = app
            .get(format!(
                "/crowd/auth0/do/login/callback?state={}&code={code}",
                started.state
            ))
            .cookie("sessionid", &started.session)
            .await;
        response.assert_redirect_to(format!("http://{HOST}/"));
        let key = response.cookie("sessionid").unwrap_or_else(|| started.session.clone());
        Ok(session(&key).await?.and_then(|row| row.get("_auth_user_id").cloned()))
    }

    /// An ID token for `started` that fails the check `case` names.
    fn failing_id_token(case: &str, started: &Started) -> String {
        let person = json!({"sub": "returning"});
        let with = |extra: Value| signed(&claims(&started.nonce, &extra), KEY, KID);
        match case {
            "bad-signature" => signed(&claims(&started.nonce, &person), OTHER_KEY, KID),
            "wrong-aud" => with(json!({"sub": "returning", "aud": "another-client"})),
            "wrong-iss" => with(json!({"sub": "returning", "iss": "https://evil.test/"})),
            "expired" => with(json!({
                "sub": "returning",
                "iat": now().saturating_sub(3600),
                "exp": now().saturating_sub(121),
            })),
            "wrong-nonce" => signed(&claims("another-nonce", &person), KEY, KID),
            _ => format!(
                "{}.{}.",
                encode(&json!({"alg": "none", "typ": "JWT"})),
                encode(&claims(&started.nonce, &person))
            ),
        }
    }

    // What an ID token could get wrong, each refused with nobody signed in: a signature by a key
    // the tenant does not hold, another client's audience, another issuer, an expiry past the
    // leeway, another sign-in's nonce, `alg: none`, and a token answer with no ID token at all.
    #[laravel::test(app = auth_app)]
    async fn an_id_token_that_fails_a_check_signs_nobody_in(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_returning_user("returning").await?;
        let tenant = Tenant::default();
        let http = tenant.fake();

        for code in [
            "bad-signature",
            "wrong-aud",
            "wrong-iss",
            "expired",
            "wrong-nonce",
            "alg-none",
        ] {
            let started = start(&app).await;
            tenant.issue(code, failing_id_token(code, &started));
            assert_eq!(
                signed_in_after(&app, &started, code).await?,
                None,
                "{code} signs nobody in"
            );
        }

        drop(http);
        let started = start(&app).await;
        let _bare = client::fake()
            .with(
                &format!("{TENANT}/oauth/token"),
                json!({"access_token": "access", "token_type": "Bearer"}),
            )
            .with(&format!("{TENANT}/userinfo"), json!({"sub": "returning"}))
            .prevent_stray_requests();
        assert_eq!(
            signed_in_after(&app, &started, "no-id-token").await?,
            None,
            "/userinfo alone signs nobody in"
        );
        Ok(())
    }

    #[laravel::test(app = auth_app)]
    async fn a_good_id_token_signs_in_and_a_rotated_key_is_fetched_again(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_returning_user("returning").await?;
        let tenant = Tenant::default();
        let rotated = Arc::new(Mutex::new(false));
        let keys = {
            let rotated = Arc::clone(&rotated);
            move |_request: &Request| {
                if rotated.lock().is_ok_and(|rotated| *rotated) {
                    client::response().json(jwks(&[(KEY, KID), (OTHER_KEY, "tenant-key-2")]))
                } else {
                    client::response().json(jwks(&[(KEY, KID)]))
                }
            }
        };
        let http = client::fake()
            .with(&format!("{TENANT}/oauth/token"), tenant.token_endpoint())
            .with(&format!("{TENANT}/.well-known/jwks.json"), keys)
            .prevent_stray_requests();

        let first = start(&app).await;
        tenant.issue_for("c1", &first, &json!({"sub": "returning"}));
        assert!(
            signed_in_after(&app, &first, "c1").await?.is_some(),
            "a good token signs in"
        );

        if let Ok(mut rotated) = rotated.lock() {
            *rotated = true;
        }
        let second = start(&app).await;
        tenant.issue(
            "c2",
            signed(
                &claims(&second.nonce, &json!({"sub": "returning"})),
                OTHER_KEY,
                "tenant-key-2",
            ),
        );
        assert!(
            signed_in_after(&app, &second, "c2").await?.is_some(),
            "a key the cached set lacks is fetched"
        );
        let fetched = http
            .sent()
            .iter()
            .filter(|request| request.url().ends_with("/.well-known/jwks.json"))
            .count();
        assert_eq!(fetched, 2, "the set is fetched once, then again for the new kid");
        Ok(())
    }
}
