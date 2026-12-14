//! The sphere's import connections and the event integrations that speak through them: secrets
//! sealed as Django seals them, every id scoped to the current sphere or event, and the check
//! answered by a local fake of Google's token, Sheets and Forms endpoints, the way Django's tests
//! patch the session instead of calling Google.

#[cfg(test)]
mod support;

#[cfg(test)]
mod integrations {

    use std::collections::BTreeMap;
    use std::io::{Read, Write};
    use std::net::{TcpListener, TcpStream};
    use std::sync::{Mutex, OnceLock};

    use base64::Engine;
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use hmac::{Hmac, KeyInit, Mac};
    use laravel::db;
    use laravel::testing::prelude::*;
    use sha2::{Digest, Sha256};

    const SECRET: &str = "integrations-test-secret";
    const HOST: &str = "panel.test";
    const SESSION_KEY: &str = "manager-session-key";
    const PASSWORD: &str = "pbkdf2_sha256$1$salt$hash";
    // .env.test's key, the one Django's tests seal with.
    const KEY: &str = "gWc408f8j3ZQUm5Ly4EXQC2EwFRf50AhePkmZKL5N9E=";
    /// What Django's `FernetEncryptor` made of
    /// `{"type": "service_account", "client_email": "django@example.iam"}` under [`KEY`].
    const DJANGO_TOKEN: &str = "gAAAAABrH1bQYYU1GmNKmfEXfZjfFtNjndeDvpElqz5bY5mX5wNhemJly_RKEdAYvlOEz9Pa_gga-Wuq2iIn17Vav18pkwVrRIRiT1TZ_bMZPPC-1dbHpQ0xkiNdrm4FeaIo6yqM4W6ZMjUBVfDMTvjtjiB-Rs5P0mPr1mySCEnrAZP8AlOrMSs=";
    const CLIENT_EMAIL: &str = "importer@zagrajmy.iam.gserviceaccount.com";

    // --- the fake Google ---

    #[derive(Default)]
    pub(crate) struct Fake {
        pub(crate) issuers: Vec<String>,
        pub(crate) requests: Vec<String>,
    }

    pub(crate) fn with_fake<T>(read: impl FnOnce(&mut Fake) -> T) -> T {
        static FAKE: OnceLock<Mutex<Fake>> = OnceLock::new();
        let mut held = FAKE
            .get_or_init(Mutex::default)
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        read(&mut held)
    }

    struct Request {
        method: String,
        target: String,
        authorization: String,
        body: Vec<u8>,
    }

    fn read_request(stream: &mut TcpStream) -> Option<Request> {
        let mut buffer = Vec::new();
        let mut chunk = [0_u8; 8192];
        let head_end = loop {
            let read = stream.read(&mut chunk).ok().filter(|read| *read > 0)?;
            buffer.extend_from_slice(chunk.get(..read)?);
            if let Some(at) = buffer.windows(4).position(|window| window == b"\r\n\r\n") {
                break at;
            }
        };
        let head = String::from_utf8_lossy(buffer.get(..head_end)?).into_owned();
        let mut lines = head.lines();
        let mut first = lines.next()?.split(' ');
        let method = first.next()?.to_owned();
        let target = first.next()?.to_owned();
        let headers: BTreeMap<String, String> = lines
            .filter_map(|line| line.split_once(':'))
            .map(|(name, value)| (name.trim().to_ascii_lowercase(), value.trim().to_owned()))
            .collect();
        let length: usize = headers
            .get("content-length")
            .and_then(|value| value.parse().ok())
            .unwrap_or(0);
        let mut body = buffer.get(head_end.saturating_add(4)..)?.to_vec();
        while body.len() < length {
            let read = stream.read(&mut chunk).ok().filter(|read| *read > 0)?;
            body.extend_from_slice(chunk.get(..read)?);
        }
        Some(Request {
            method,
            target,
            authorization: headers.get("authorization").cloned().unwrap_or_default(),
            body,
        })
    }

    fn issuer(form: &str) -> String {
        let assertion = form
            .split('&')
            .find_map(|pair| pair.strip_prefix("assertion="))
            .unwrap_or_default();
        let claims = assertion.split('.').nth(1).unwrap_or_default();
        let claims: serde_json::Value = URL_SAFE_NO_PAD
            .decode(claims)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        claims["iss"].as_str().unwrap_or_default().to_owned()
    }

    /// The sheets and forms the fake knows: `sheet-1` with `form-1`, and `sheet-denied`.
    fn answer(request: &Request) -> (u16, String) {
        if request.target == "/token" {
            let form = String::from_utf8_lossy(&request.body).into_owned();
            with_fake(|fake| fake.issuers.push(issuer(&form)));
            return (200, r#"{"access_token":"fake-token","expires_in":3600}"#.to_owned());
        }
        if request.authorization != "Bearer fake-token" {
            return (401, r#"{"error":"unauthenticated"}"#.to_owned());
        }
        with_fake(|fake| fake.requests.push(format!("{} {}", request.method, request.target)));
        google_answer(&request.method, &request.target)
    }

    fn serve(listener: &TcpListener) {
        for mut stream in listener.incoming().flatten() {
            let Some(request) = read_request(&mut stream) else {
                continue;
            };
            let (status, body) = answer(&request);
            let head = format!(
                "HTTP/1.1 {status} Fake\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                body.len()
            );
            drop(
                stream
                    .write_all(head.as_bytes())
                    .and_then(|()| stream.write_all(body.as_bytes())),
            );
        }
    }

    pub(crate) fn address() -> &'static str {
        static ADDRESS: OnceLock<String> = OnceLock::new();
        ADDRESS.get_or_init(|| {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap_or_else(|error| panic!("{error}"));
            let address = listener
                .local_addr()
                .map_or_else(|_| String::new(), |address| address.to_string());
            std::thread::spawn(move || serve(&listener));
            address
        })
    }

    /// A throwaway service-account key, made per run; none is committed.
    pub(crate) fn service_account() -> String {
        static KEY_JSON: OnceLock<String> = OnceLock::new();
        KEY_JSON
            .get_or_init(|| {
                let made = std::process::Command::new("openssl")
                    .args(["genpkey", "-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048"])
                    .output()
                    .map_or_else(
                        |_| String::new(),
                        |output| String::from_utf8_lossy(&output.stdout).into_owned(),
                    );
                assert!(made.contains("PRIVATE KEY"), "openssl made a key");
                serde_json::json!({
                    "type": "service_account",
                    "client_email": CLIENT_EMAIL,
                    "private_key": made,
                    "token_uri": format!("http://{}/token", address()),
                })
                .to_string()
            })
            .clone()
    }

    /// The fake Google's Sheets and Forms answers, by method and request target.
    pub(crate) fn google_answer(method: &str, target: &str) -> (u16, String) {
        let ok = |body: &str| (200, body.to_owned());
        match (method, target) {
            ("GET", "/v4/spreadsheets/sheet-1/values/A1:Z1") => ok(r#"{"values": [["Timestamp"]]}"#),
            ("GET", "/v4/spreadsheets/sheet-denied/values/A1:Z1") => (403, "denied".to_owned()),
            ("GET", "/v1/forms/form-1") => ok(r#"{"items": []}"#),
            _ => (404, "{}".to_owned()),
        }
    }

    // --- the app and its rows ---

    pub(crate) fn integrations_app() -> Application {
        let database = crate::support::database("integrations", "");
        let app = app::configure()
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs([
                ("APP_URL", format!("http://{HOST}")),
                ("DB_CONNECTION", database.connection),
                ("DATABASE_URL", database.url),
                ("MAIL_FILE_DIR", database.mail_dir),
                ("DJANGO_SECRET_KEY", SECRET.to_owned()),
                ("CREDENTIALS_ENCRYPTION_KEY", KEY.to_owned()),
                ("GOOGLE_APIS_EMULATOR_HOST", format!("http://{}", address())),
                ("INERTIA_SSR", "false".to_owned()),
                ("LOG_LEVEL", "error".to_owned()),
                ("MAIL_MAILER", "file".to_owned()),
            ])
            .create();
        crate::support::remember(app)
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

    /// Django's `integration_signature` under this test's `SECRET_KEY`.
    pub(crate) fn check_signature(connection_id: i64, canonical: &str) -> String {
        hex(&salted_hmac(
            "ludamus.chronology.integration-check",
            format!("{connection_id}:{canonical}").as_bytes(),
        ))
    }

    pub(crate) struct Events {
        pub(crate) ours: i64,
        pub(crate) sibling: i64,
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

    /// Two spheres, a manager of the first signed in, an event of each and a second of ours.
    pub(crate) async fn seed() -> laravel::Result<Events> {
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
        insert_event(2, "theirs").await?;
        Ok(Events {
            ours: insert_event(1, "ours").await?,
            sibling: insert_event(1, "sibling").await?,
        })
    }

    pub(crate) async fn count(sql: &'static str, id: i64) -> laravel::Result<i64> {
        let found = db::default_connection()?.query(sql).bind(id).scalar::<i64>().await?;
        Ok(found.unwrap_or_default())
    }

    pub(crate) async fn insert_connection(sphere_id: i64, name: &str, secret: &[u8]) -> laravel::Result<i64> {
        let secret = secret.to_vec();
        let id = db::query!(
            "INSERT INTO connection (display_name, sphere_id, secret) VALUES ({name}, {sphere_id}, {secret}) RETURNING id"
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    pub(crate) async fn insert_integration(
        event_id: i64,
        connection_id: i64,
        name: &str,
        settings_json: &str,
    ) -> laravel::Result<i64> {
        let id = db::query!(
            "INSERT INTO event_integration (kind, implementation, display_name, config_json, connection_id, event_id,
                   settings_json, questions_snapshot_json, last_run_json)
             VALUES ('import', 'google-proposal-puller', {name}, '{{\"sheet_id\": \"sheet-1\", \"form_id\": \"form-1\"}}',
                   {connection_id}, {event_id}, {settings_json}, '[]', '{{}}')
             RETURNING id"
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    async fn stored_secret(id: i64) -> laravel::Result<Vec<u8>> {
        let secret: Option<(Vec<u8>,)> = db::query!("SELECT secret FROM connection WHERE id = {id}")
            .select_one_as()
            .await?;
        Ok(secret.map_or_else(Vec::new, |(secret,)| secret))
    }

    async fn check(app: &Application, connection_id: i64, config: &str) -> serde_json::Value {
        let connection = connection_id.to_string();
        let response = app
            .post("/panel/event/ours/settings/integrations/check/")
            .cookie("sessionid", SESSION_KEY)
            .form([
                ("implementation", "google-proposal-puller"),
                ("connection", connection.as_str()),
                ("config_json", config),
            ])
            .await;
        response.assert_ok();
        serde_json::from_str(&response.text()).unwrap_or_default()
    }

    // --- connections ---

    #[laravel::test(app = integrations_app)]
    async fn a_connection_is_sealed_as_django_seals_it_and_checks_through_its_key(
        app: Application,
    ) -> laravel::Result<()> {
        seed().await?;
        let account = service_account();
        app.post("/multiverse/panel/connections/create/")
            .cookie("sessionid", SESSION_KEY)
            .form([("display_name", "  Forms  "), ("secret", account.as_str())])
            .await
            .assert_redirect_to("/multiverse/panel/connections/");
        let id = count(
            "SELECT id FROM connection WHERE sphere_id = $1 AND display_name = 'Forms'",
            1,
        )
        .await?;
        let stored = stored_secret(id).await?;
        assert!(stored.starts_with(b"gAAAAA"), "a Fernet token, version byte first");
        assert!(
            !String::from_utf8_lossy(&stored).contains(CLIENT_EMAIL),
            "the secret is not stored in the clear"
        );

        let answer = check(&app, id, r#"{"sheet_id": "sheet-1", "form_id": "form-1"}"#).await;
        assert_eq!(answer["passed"], true, "{answer}");
        assert_eq!(
            answer["signature"],
            check_signature(id, r#"{"form_id":"form-1","sheet_id":"sheet-1"}"#),
            "Django's signature over the canonical config"
        );
        assert!(with_fake(|fake| fake
            .issuers
            .iter()
            .any(|issuer| issuer == CLIENT_EMAIL)));
        Ok(())
    }

    #[laravel::test(app = integrations_app)]
    async fn a_secret_django_sealed_opens_here(app: Application) -> laravel::Result<()> {
        seed().await?;
        let id = insert_connection(1, "Django's", DJANGO_TOKEN.as_bytes()).await?;
        let answer = check(&app, id, r#"{"sheet_id": "sheet-1", "form_id": "form-1"}"#).await;
        assert_eq!(answer["passed"], false);
        let hint = answer["hint"].as_str().unwrap_or_default();
        assert!(
            hint.starts_with("Invalid service-account credentials: missing field `private_key`"),
            "the token opened to Django's JSON, which has no key: {hint}"
        );
        Ok(())
    }

    #[laravel::test(app = integrations_app)]
    async fn the_check_reports_what_google_refuses(app: Application) -> laravel::Result<()> {
        seed().await?;
        let empty = insert_connection(1, "Empty", b"").await?;
        let answer = check(&app, empty, r#"{"sheet_id": "sheet-1", "form_id": "form-1"}"#).await;
        assert_eq!(answer["hint"], "Connection has no service-account credentials.");
        assert_eq!(answer["signature"], "");

        app.post("/multiverse/panel/connections/create/")
            .cookie("sessionid", SESSION_KEY)
            .form([("display_name", "Forms"), ("secret", service_account().as_str())])
            .await
            .assert_redirect_to("/multiverse/panel/connections/");
        let id = count(
            "SELECT id FROM connection WHERE display_name = 'Forms' AND sphere_id = $1",
            1,
        )
        .await?;
        let denied = check(&app, id, r#"{"sheet_id": "sheet-denied", "form_id": "form-1"}"#).await;
        assert_eq!(denied["hint"], "Credentials cannot access this spreadsheet: denied");
        let missing = check(&app, id, r#"{"sheet_id": "sheet-1", "form_id": "nope"}"#).await;
        assert_eq!(missing["hint"], "Form not found: {}");
        let invalid = check(&app, id, r#"{"sheet_id": "sheet-1"}"#).await;
        assert_eq!(invalid["hint"], "Invalid config: form_id: Field required");
        Ok(())
    }

    #[laravel::test(app = integrations_app)]
    async fn a_connection_of_another_sphere_is_not_read_changed_or_deleted(app: Application) -> laravel::Result<()> {
        seed().await?;
        let foreign = insert_connection(2, "Theirs", b"").await?;
        app.get(format!("/multiverse/panel/connections/{foreign}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/multiverse/panel/connections/");
        app.post(format!("/multiverse/panel/connections/{foreign}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .form([("display_name", "Ours now"), ("replace_secret", "on"), ("secret", "x")])
            .await
            .assert_redirect_to("/multiverse/panel/connections/");
        app.post(format!("/multiverse/panel/connections/{foreign}/do/delete/"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/multiverse/panel/connections/");
        let answer = check(&app, foreign, r#"{"sheet_id": "sheet-1", "form_id": "form-1"}"#).await;
        assert_eq!(answer["hint"], "Connection not found.");

        let kept = count(
            "SELECT COUNT(*) FROM connection WHERE id = $1 AND display_name = 'Theirs' AND length(secret) = 0",
            foreign,
        )
        .await?;
        assert_eq!(kept, 1, "the other sphere's connection is untouched");
        Ok(())
    }

    #[laravel::test(app = integrations_app)]
    async fn a_connection_in_use_or_a_taken_name_is_refused(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let used = insert_connection(1, "Used", b"").await?;
        insert_integration(events.ours, used, "Form", "{}").await?;
        app.post(format!("/multiverse/panel/connections/{used}/do/delete/"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/multiverse/panel/connections/");
        assert_eq!(count("SELECT COUNT(*) FROM connection WHERE id = $1", used).await?, 1);

        app.post("/multiverse/panel/connections/create/")
            .cookie("sessionid", SESSION_KEY)
            .from("/multiverse/panel/connections/create/")
            .form([("display_name", "Used"), ("secret", "x")])
            .await
            .assert_redirect_back_with_errors(&["display_name"]);
        app.post(format!("/multiverse/panel/connections/{used}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .from("/multiverse/panel/connections/")
            .form([("display_name", "Used"), ("replace_secret", "on"), ("secret", "  ")])
            .await
            .assert_redirect_back_with_errors(&["secret"]);
        assert_eq!(
            count("SELECT COUNT(*) FROM connection WHERE sphere_id = $1", 1).await?,
            1
        );
        Ok(())
    }

    // --- event integrations ---

    #[laravel::test(app = integrations_app)]
    async fn an_integration_saves_only_after_a_passing_check(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let connection = insert_connection(1, "Forms", b"").await?;
        let config = r#"{"sheet_id": "sheet-1", "form_id": "form-1"}"#;
        let id = connection.to_string();
        app.post("/panel/event/ours/settings/integrations/add/")
            .cookie("sessionid", SESSION_KEY)
            .from("/panel/event/ours/settings/integrations/add/")
            .form([
                ("display_name", "Form"),
                ("implementation", "google-proposal-puller"),
                ("connection", id.as_str()),
                ("config_json", config),
                ("last_ok_signature", "forged"),
            ])
            .await
            .assert_redirect_back_with_errors(&["__all__"]);
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM event_integration WHERE event_id = $1",
                events.ours
            )
            .await?,
            0
        );

        let signature = check_signature(connection, r#"{"form_id":"form-1","sheet_id":"sheet-1"}"#);
        app.post("/panel/event/ours/settings/integrations/add/")
            .cookie("sessionid", SESSION_KEY)
            .form([
                ("display_name", "Form"),
                ("implementation", "google-proposal-puller"),
                ("connection", id.as_str()),
                ("config_json", config),
                ("last_ok_signature", signature.as_str()),
            ])
            .await
            .assert_redirect_to("/panel/event/ours/settings/integrations/");
        let made = count(
            "SELECT COUNT(*) FROM event_integration WHERE event_id = $1 AND kind = 'import' AND display_name = 'Form'",
            events.ours,
        )
        .await?;
        assert_eq!(made, 1);
        Ok(())
    }

    #[laravel::test(app = integrations_app)]
    async fn an_integration_of_another_event_or_a_foreign_connection_is_refused(
        app: Application,
    ) -> laravel::Result<()> {
        let events = seed().await?;
        let ours = insert_connection(1, "Ours", b"").await?;
        let foreign = insert_connection(2, "Theirs", b"").await?;
        let sibling = insert_integration(events.sibling, ours, "Sibling's", "{}").await?;
        let mine = insert_integration(events.ours, ours, "Mine", "{}").await?;

        app.get(format!("/panel/event/ours/settings/integrations/{sibling}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/settings/integrations/");
        app.post(format!("/panel/event/ours/settings/integrations/{sibling}/delete/"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/settings/integrations/");
        let foreign_id = foreign.to_string();
        let config = r#"{"sheet_id": "sheet-1", "form_id": "form-1"}"#;
        let forged = check_signature(foreign, r#"{"form_id":"form-1","sheet_id":"sheet-1"}"#);
        app.post(format!("/panel/event/ours/settings/integrations/{mine}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .from("/panel/event/ours/settings/integrations/")
            .form([
                ("display_name", "Mine"),
                ("connection", foreign_id.as_str()),
                ("config_json", config),
                ("last_ok_signature", forged.as_str()),
            ])
            .await
            .assert_redirect_back_with_errors(&["connection"]);

        assert_eq!(
            count("SELECT COUNT(*) FROM event_integration WHERE id = $1", sibling).await?,
            1
        );
        let kept = count(
            "SELECT COUNT(*) FROM event_integration WHERE id = $1 AND display_name = 'Mine'",
            mine,
        )
        .await?;
        assert_eq!(kept, 1);
        let unmoved = count(
            "SELECT COUNT(*) FROM event_integration WHERE connection_id = $1",
            foreign,
        )
        .await?;
        assert_eq!(unmoved, 0, "no integration speaks through another sphere's connection");
        Ok(())
    }

    #[laravel::test(app = integrations_app)]
    async fn an_unchanged_config_saves_without_a_check(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let connection = insert_connection(1, "Forms", b"").await?;
        let id = insert_integration(events.ours, connection, "Form", "{}").await?;
        let connection_id = connection.to_string();
        app.post(format!("/panel/event/ours/settings/integrations/{id}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .form([
                ("display_name", "Renamed"),
                ("connection", connection_id.as_str()),
                ("config_json", r#"{"sheet_id": "sheet-1", "form_id": "form-1"}"#),
            ])
            .await
            .assert_redirect_to("/panel/event/ours/settings/integrations/");
        let renamed = count(
            "SELECT COUNT(*) FROM event_integration WHERE id = $1 AND display_name = 'Renamed'",
            id,
        )
        .await?;
        assert_eq!(renamed, 1);
        app.post(format!("/panel/event/ours/settings/integrations/{id}/delete/"))
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/settings/integrations/");
        assert_eq!(
            count("SELECT COUNT(*) FROM event_integration WHERE id = $1", id).await?,
            0
        );
        Ok(())
    }
}
