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
        // A spreadsheet's rows by its id, served as its one tab, "Form Responses 1".
        pub(crate) sheets: BTreeMap<String, serde_json::Value>,
        // A form's JSON by its id.
        pub(crate) forms: BTreeMap<String, serde_json::Value>,
        // A spreadsheet an export writes, by its id.
        exports: BTreeMap<String, ExportSheet>,
        // Every request about an export's spreadsheet, and the token exchanges, as the recording
        // of Django's holds them.
        export_calls: Vec<serde_json::Value>,
    }

    /// A spreadsheet the Konwencik export writes: its tabs, the data it holds, and how Google
    /// answers the write.
    #[derive(Clone)]
    struct ExportSheet {
        tabs: Vec<&'static str>,
        held: serde_json::Value,
        write_status: u16,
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
        content_type: Option<String>,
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
            content_type: headers.get("content-type").cloned(),
            body,
        })
    }

    fn claims(form: &str) -> serde_json::Value {
        let assertion = form
            .split('&')
            .find_map(|pair| pair.strip_prefix("assertion="))
            .unwrap_or_default();
        let claims = assertion.split('.').nth(1).unwrap_or_default();
        URL_SAFE_NO_PAD
            .decode(claims)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    /// The token exchange as the recording of Django's holds it.
    fn token_call(form: &str) -> serde_json::Value {
        let claims = claims(form);
        let grant = form
            .split('&')
            .find_map(|pair| pair.strip_prefix("grant_type="))
            .unwrap_or_default()
            .replace("%3A", ":");
        serde_json::json!({
            "method": "POST",
            "target": "/token",
            "grant_type": grant,
            "claims": {"iss": claims["iss"], "scope": claims["scope"], "aud": claims["aud"]},
        })
    }

    /// The fake's answer about a spreadsheet an export writes, the request kept.
    fn export_answer(request: &Request) -> Option<(u16, String)> {
        let rest = request.target.strip_prefix("/v4/spreadsheets/")?;
        let sheet = with_fake(|fake| {
            fake.exports
                .iter()
                .find(|(id, _)| {
                    rest.strip_prefix(id.as_str())
                        .is_some_and(|tail| tail.starts_with(['?', '/']))
                })
                .map(|(_, sheet)| sheet.clone())
        })?;
        let body: serde_json::Value = serde_json::from_slice(&request.body).unwrap_or_default();
        with_fake(|fake| {
            fake.export_calls.push(serde_json::json!({
                "method": request.method,
                "target": request.target,
                "authorization": request.authorization,
                "content_type": request.content_type,
                "body": body,
            }));
        });
        Some(match request.method.as_str() {
            "PUT" if sheet.write_status != 200 => (sheet.write_status, "denied".to_owned()),
            "PUT" => (200, "{}".to_owned()),
            _ if request.target.contains("/values/") => (200, serde_json::json!({ "values": sheet.held }).to_string()),
            _ => {
                let tabs: Vec<serde_json::Value> = sheet
                    .tabs
                    .iter()
                    .map(|title| serde_json::json!({"properties": {"title": title}}))
                    .collect();
                (200, serde_json::json!({ "sheets": tabs }).to_string())
            }
        })
    }

    /// The sheets and forms the fake knows: `sheet-1` with `form-1`, and `sheet-denied`.
    fn answer(request: &Request) -> (u16, String) {
        if let Some(query) = request.target.strip_prefix("/shop/members?") {
            with_fake(|fake| fake.requests.push(format!("SHOP {query}")));
            return shop_answer(&request.authorization, query);
        }
        if request.target == "/token" {
            let form = String::from_utf8_lossy(&request.body).into_owned();
            with_fake(|fake| {
                fake.issuers
                    .push(claims(&form)["iss"].as_str().unwrap_or_default().to_owned());
                fake.export_calls.push(token_call(&form));
            });
            return (200, r#"{"access_token":"fake-token","expires_in":3600}"#.to_owned());
        }
        if request.authorization != "Bearer fake-token" {
            return (401, r#"{"error":"unauthenticated"}"#.to_owned());
        }
        if let Some(answered) = export_answer(request) {
            return answered;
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

    /// A sheet or form a test put in the fake, as Google would answer for it.
    fn registered(target: &str) -> Option<String> {
        if let Some(rest) = target.strip_prefix("/v4/spreadsheets/") {
            let (id, tail) = rest.split_once(['/', '?']).unwrap_or((rest, ""));
            let rows = with_fake(|fake| fake.sheets.get(id).cloned())?;
            if tail.starts_with("fields=") {
                return Some(r#"{"sheets": [{"properties": {"title": "Form Responses 1"}}]}"#.to_owned());
            }
            let range = tail.strip_prefix("values/")?;
            if range == "Form%20Responses%201" {
                return Some(serde_json::json!({ "values": rows }).to_string());
            }
            let row: usize = range
                .strip_prefix("Form%20Responses%201%21")?
                .split("%3A")
                .next()?
                .parse()
                .ok()?;
            let header = rows
                .get(row.checked_sub(1)?)
                .cloned()
                .unwrap_or_else(|| serde_json::json!([]));
            return Some(serde_json::json!({ "values": [header] }).to_string());
        }
        let id = target.strip_prefix("/v1/forms/")?;
        with_fake(|fake| fake.forms.get(id).map(ToString::to_string))
    }

    /// The fake Google's Sheets and Forms answers, by method and request target.
    pub(crate) fn google_answer(method: &str, target: &str) -> (u16, String) {
        if let Some(body) = registered(target).filter(|_| method == "GET") {
            return (200, body);
        }
        let ok = |body: &str| (200, body.to_owned());
        match (method, target) {
            ("GET", "/v4/spreadsheets/sheet-1/values/A1:Z1") => ok(r#"{"values": [["Timestamp"]]}"#),
            ("GET", "/v4/spreadsheets/sheet-denied/values/A1:Z1") => (403, "denied".to_owned()),
            ("GET", "/v1/forms/form-1") => ok(r#"{"items": []}"#),
            _ => (404, "{}".to_owned()),
        }
    }

    /// The fake Sklep Kapitularz: the count a test's address holds, by its local part.
    fn shop_answer(authorization: &str, query: &str) -> (u16, String) {
        if authorization != "Token shop-token" {
            return (401, "Invalid token.".to_owned());
        }
        let email = query.strip_prefix("email=").unwrap_or_default();
        let local = email.split("%40").next().unwrap_or_default();
        match local.split('-').next().unwrap_or_default() {
            "two" => (200, r#"{"membership_count": 2}"#.to_owned()),
            "none" => (200, r#"{"membership_count": 0}"#.to_owned()),
            "down" => (503, "unavailable".to_owned()),
            "html" => (200, "<html>log in</html>".to_owned()),
            _ => (200, "{}".to_owned()),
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
                ("TICKETING_EMULATOR_HOST", format!("http://{}", address())),
                ("STRIPE_SECRET_KEY", "sk_test_integrations".to_owned()),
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

    // --- the import ---

    const IMPORT_BASE: &str = "/panel/event/ours/import";

    /// A connection sealed from a throwaway service account, the way the panel saves one.
    async fn account_connection(app: &Application) -> laravel::Result<i64> {
        app.post("/multiverse/panel/connections/create/")
            .cookie("sessionid", SESSION_KEY)
            .form([("display_name", "Importer"), ("secret", service_account().as_str())])
            .await
            .assert_redirect_to("/multiverse/panel/connections/");
        count(
            "SELECT id FROM connection WHERE display_name = 'Importer' AND sphere_id = $1",
            1,
        )
        .await
    }

    async fn import_integration(
        event_id: i64,
        connection_id: i64,
        (name, sheet): (&str, &str),
        settings_json: &str,
    ) -> laravel::Result<i64> {
        let config = serde_json::json!({ "sheet_id": sheet, "form_id": sheet }).to_string();
        let id = db::query!(
            "INSERT INTO event_integration (kind, implementation, display_name, config_json, connection_id, event_id,
                   settings_json, questions_snapshot_json, last_run_json)
             VALUES ('import', 'google-proposal-puller', {name}, {config}, {connection_id}, {event_id},
                   {settings_json}, '[]', '{{}}')
             RETURNING id"
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    /// Runs the queued jobs, as the worker would.
    async fn work() -> laravel::Result<usize> {
        let later = laravel::time::Timestamp::now()
            .checked_add(laravel::time::SignedDuration::from_secs(60))
            .unwrap_or_else(|_| laravel::time::Timestamp::now());
        app::jobs::run_due("import-test", later).await
    }

    /// Each of the fixture's queries, its rows as `[key, JSON or null]`, sorted by key.
    async fn dump(queries: &serde_json::Map<String, serde_json::Value>) -> laravel::Result<serde_json::Value> {
        let mut dumped = serde_json::Map::new();
        for (name, sql) in queries {
            let sql: &'static str = sql.as_str().unwrap_or_default().to_owned().leak();
            let rows: Vec<(Option<String>, Option<String>)> = db::default_connection()?.query(sql).select_as().await?;
            let mut rows: Vec<(String, serde_json::Value)> = rows
                .into_iter()
                .map(|(key, json)| {
                    let parsed = json
                        .filter(|text| !text.is_empty())
                        .map_or(serde_json::Value::Null, |text| {
                            serde_json::from_str(&text).unwrap_or(serde_json::Value::String(text))
                        });
                    (key.unwrap_or_else(|| "<null>".to_owned()), parsed)
                })
                .collect();
            rows.sort_by(|left, right| left.0.cmp(&right.0));
            let rows: Vec<serde_json::Value> = rows
                .into_iter()
                .map(|(key, json)| serde_json::json!([key, json]))
                .collect();
            dumped.insert(name.clone(), serde_json::Value::Array(rows));
        }
        Ok(serde_json::Value::Object(dumped))
    }

    /// The fixture's sheets run through the import, compared with what Django's import wrote
    /// for the same sheets and recipes.
    #[laravel::test(app = integrations_app)]
    async fn the_import_writes_what_django_writes(app: Application) -> laravel::Result<()> {
        seed().await?;
        let connection = account_connection(&app).await?;
        let fixture: serde_json::Value =
            serde_json::from_str(include_str!("fixtures/import_cases.json")).unwrap_or_default();
        let queries = fixture["queries"].as_object().cloned().unwrap_or_default();
        let cases = fixture["cases"].as_array().cloned().unwrap_or_default();
        assert!(!cases.is_empty(), "the fixture has cases");
        for (number, case) in cases.iter().enumerate() {
            let slug = format!("case-{number}");
            let event = insert_event(1, &slug).await?;
            db::query!("UPDATE event_integration SET display_name = 'Compared' WHERE display_name = 'Comparison'")
                .update()
                .await?;
            let sheet = format!("compare-{number}");
            with_fake(|fake| fake.sheets.insert(sheet.clone(), case["values"].clone()));
            let id =
                import_integration(event, connection, ("Comparison", &sheet), &case["settings"].to_string()).await?;
            for _ in 0..case["runs"].as_u64().unwrap_or(1) {
                app.post(format!("/panel/event/{slug}/import/{id}/do/run/"))
                    .cookie("sessionid", SESSION_KEY)
                    .await
                    .assert_redirect_to(format!("/panel/event/{slug}/import/{id}/run/"));
                assert_eq!(work().await?, 1, "the run is one job");
            }
            let dumped = dump(&queries).await?;
            for (table, rows) in fixture["cases"][number]["expected"]
                .as_object()
                .cloned()
                .unwrap_or_default()
            {
                assert_eq!(dumped[&table], rows, "{}: {table}", case["name"]);
            }
        }
        Ok(())
    }

    #[laravel::test(app = integrations_app)]
    async fn the_form_is_read_by_a_job_and_its_questions_shown(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let connection = account_connection(&app).await?;
        let form = serde_json::json!({"items": [
            {"title": "Title", "questionItem": {"question": {"textQuestion": {}}}},
            {"title": "Kind", "questionItem": {"question": {"choiceQuestion": {"type": "RADIO", "options": [
                {"value": "Workshop"}, {"value": "Game"}, {"isOther": true}]}}}},
        ]});
        with_fake(|fake| fake.forms.insert("form-read".to_owned(), form));
        let id = import_integration(events.ours, connection, ("Form", "form-read"), "{}").await?;

        let cold = app
            .get(format!("{IMPORT_BASE}/{id}/"))
            .cookie("sessionid", SESSION_KEY)
            .await;
        cold.assert_ok();
        assert_eq!(
            cold.assert_inertia()
                .prop("summaryRows")
                .and_then(serde_json::Value::as_array)
                .map(Vec::len),
            Some(0),
            "the page does not call Google; it queues the read"
        );
        assert_eq!(work().await?, 1);
        let warm = app
            .get(format!("{IMPORT_BASE}/{id}/"))
            .cookie("sessionid", SESSION_KEY)
            .await;
        let page = warm.assert_inertia();
        assert_eq!(
            page.prop("summaryRows.1.question").and_then(serde_json::Value::as_str),
            Some("Kind")
        );
        assert_eq!(
            page.prop("summaryRows.1.status").and_then(serde_json::Value::as_str),
            Some("unconfirmed")
        );

        let review = app
            .get(format!("{IMPORT_BASE}/{id}/review/?edit=1"))
            .cookie("sessionid", SESSION_KEY)
            .await;
        let editor = review.assert_inertia();
        assert_eq!(
            editor.prop("editRow.question").and_then(serde_json::Value::as_str),
            Some("Kind")
        );
        assert_eq!(
            editor.prop("editRow.allowCustom").and_then(serde_json::Value::as_bool),
            Some(true)
        );
        assert_eq!(
            editor.prop("editRow.options").and_then(serde_json::Value::as_str),
            Some("Workshop\nGame")
        );
        Ok(())
    }

    #[laravel::test(app = integrations_app)]
    async fn a_saved_row_and_the_json_tab_keep_the_recipe_as_pydantic_reads_it(
        app: Application,
    ) -> laravel::Result<()> {
        let events = seed().await?;
        let connection = account_connection(&app).await?;
        let snapshot = r#"[{"title": "Kind", "field_type": "select", "is_multiple": false, "allow_custom": false, "options": ["Workshop", "Game"]}]"#;
        let id = import_integration(events.ours, connection, ("Form", "unused"), "{}").await?;
        db::query!("UPDATE event_integration SET questions_snapshot_json = {snapshot} WHERE id = {id}")
            .update()
            .await?;
        app.post(format!("{IMPORT_BASE}/{id}/do/save-row/"))
            .cookie("sessionid", SESSION_KEY)
            .json(serde_json::json!({
                "index": "0",
                "question_0": "Kind",
                "target_0": "category",
                "entoption_0": ["Workshop", "Game"],
                "entname_0": ["Warsztat", ""],
                "entslug_0": ["", ""],
                "entcatchname_0": "Inne",
                "entcatchslug_0": "",
                "ovraw_0": ["Gra", ""],
                "ovreplacement_0": ["Game", ""],
            }))
            .await
            .assert_redirect_to(format!("{IMPORT_BASE}/{id}/"));
        let stored: Option<String> = db::query!("SELECT settings_json FROM event_integration WHERE id = {id}")
            .scalar()
            .await?;
        assert_eq!(
            stored.as_deref(),
            Some(
                r#"{"questions":{"Kind":{"to":"category","ignore":false,"values":{"Workshop":{"name":"Warsztat","slug":"warsztat"}},"overrides":{"Gra":"Game"},"catchall":{"name":"Inne","slug":"inne"},"confirmed":true}},"definitions":{"personal_fields":{},"session_fields":{}},"header_row":1,"unique_key_columns":[],"facilitator_key_columns":[],"sheet_headers":[]}"#
            ),
            "pydantic's model_dump_json of what Django's view builds from the same post"
        );

        app.post(format!("{IMPORT_BASE}/{id}/json/"))
            .cookie("sessionid", SESSION_KEY)
            .form([("settings_json", "{\"questions\": 3}")])
            .await
            .assert_ok();
        let kept: Option<String> = db::query!("SELECT settings_json FROM event_integration WHERE id = {id}")
            .scalar()
            .await?;
        assert_eq!(kept, stored, "a recipe pydantic would refuse is not saved");
        app.post(format!("{IMPORT_BASE}/{id}/do/save-row/"))
            .cookie("sessionid", SESSION_KEY)
            .form([("index", "x"), ("question_x", "Kind")])
            .await
            .assert_redirect_to(format!("{IMPORT_BASE}/{id}/review/"));
        Ok(())
    }

    #[laravel::test(app = integrations_app)]
    async fn an_import_of_another_event_is_not_read_run_or_changed(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let connection = account_connection(&app).await?;
        let settings = r#"{"questions": {"Title": {"to": "session.title"}}}"#;
        with_fake(|fake| {
            fake.sheets
                .insert("sibling-sheet".to_owned(), serde_json::json!([["Title"], ["Theirs"]]))
        });
        let sibling = import_integration(events.sibling, connection, ("Sibling's", "sibling-sheet"), settings).await?;
        let theirs = r#"{"Title": "Theirs"}"#;
        db::query!(
            "INSERT INTO import_log_entry (row_index, status, reason, response_json, title, display_name, attempted_at,
                   integration_id, session_id)
             VALUES (0, 'skipped', 'kept', {theirs}, 'Theirs', '', '2030-01-01 00:00:00.000000', {sibling}, NULL)"
        )
        .insert()
        .await?;
        let entry = count("SELECT id FROM import_log_entry WHERE integration_id = $1", sibling).await?;
        let ours = import_integration(events.ours, connection, ("Ours", "sibling-sheet"), settings).await?;

        for tab in ["", "review/", "json/", "run/", "log/"] {
            app.get(format!("{IMPORT_BASE}/{sibling}/{tab}"))
                .cookie("sessionid", SESSION_KEY)
                .await
                .assert_redirect_to(format!("{IMPORT_BASE}/"));
        }
        for action in [
            "do/save-row/",
            "do/refetch/",
            "do/import-missing-fields/",
            "do/apply-field-layout/",
            "json/",
            "do/run/",
            "do/test/",
            "settings/",
            "do/retry-entry/",
            "do/reimport-entry/",
        ] {
            app.post(format!("{IMPORT_BASE}/{sibling}/{action}"))
                .cookie("sessionid", SESSION_KEY)
                .form([
                    ("settings_json", "{}"),
                    ("header_row", "3"),
                    ("index", "0"),
                    ("question_0", "Title"),
                    ("target_0", "ignore"),
                    ("entry_id", entry.to_string().as_str()),
                ])
                .await
                .assert_redirect_to(format!("{IMPORT_BASE}/"));
        }
        assert_eq!(work().await?, 0, "nothing was queued for the other event");

        for action in ["do/retry-entry/", "do/reimport-entry/"] {
            app.post(format!("{IMPORT_BASE}/{ours}/{action}"))
                .cookie("sessionid", SESSION_KEY)
                .form([("entry_id", entry.to_string().as_str())])
                .await
                .assert_redirect_to(format!("{IMPORT_BASE}/{ours}/log/"));
        }
        work().await?;
        assert_eq!(
            count("SELECT COUNT(*) FROM session WHERE event_id = $1", events.sibling).await?,
            0,
            "the other event's row is not imported through ours"
        );
        let untouched = count(
            "SELECT COUNT(*) FROM import_log_entry WHERE id = $1 AND reason = 'kept'",
            entry,
        )
        .await?;
        assert_eq!(untouched, 1, "the other event's log entry is untouched");
        let settings_kept = count(
            "SELECT COUNT(*) FROM event_integration WHERE id = $1 AND settings_json LIKE '%session.title%'",
            sibling,
        )
        .await?;
        assert_eq!(settings_kept, 1, "the other event's recipe is untouched");
        Ok(())
    }

    /// Fixes the sheet's failed row and fills the good one, then asks for a retry and a reimport.
    async fn retry_and_reimport(app: &Application, id: i64, (failed, good): (i64, i64)) {
        with_fake(|fake| {
            fake.sheets.insert(
                "retry-sheet".to_owned(),
                serde_json::json!([
                    ["Title", "Players", "Blurb"],
                    ["Good", "4", "Now described"],
                    ["Bad", "6", "x"]
                ]),
            )
        });
        app.post(format!("{IMPORT_BASE}/{id}/do/retry-entry/"))
            .cookie("sessionid", SESSION_KEY)
            .form([("entry_id", failed.to_string().as_str())])
            .await
            .assert_redirect_to(format!("{IMPORT_BASE}/{id}/log/"));
        app.post(format!("{IMPORT_BASE}/{id}/do/reimport-entry/"))
            .cookie("sessionid", SESSION_KEY)
            .form([("entry_id", good.to_string().as_str())])
            .await
            .assert_redirect_to(format!("{IMPORT_BASE}/{id}/log/"));
    }

    async fn assert_only_errors_show_raw_answers(app: &Application, id: i64) {
        let all = app
            .get(format!("{IMPORT_BASE}/{id}/log/"))
            .cookie("sessionid", SESSION_KEY)
            .await;
        let entries = all.assert_inertia();
        assert!(
            entries
                .prop("state.errors.0.responseJson")
                .and_then(serde_json::Value::as_str)
                .is_some_and(|answers| answers.contains("many"))
        );
        assert_eq!(
            entries
                .prop("state.successes.0.responseJson")
                .and_then(serde_json::Value::as_str),
            Some("")
        );
    }

    #[laravel::test(app = integrations_app)]
    async fn a_failed_row_is_logged_retried_and_its_proposal_reimported(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let connection = account_connection(&app).await?;
        let settings = r#"{"questions": {"Title": {"to": "session.title"}, "Players": {"to": "session.participants_limit"}, "Blurb": {"to": "session.description"}}, "unique_key_columns": ["Title"]}"#;
        with_fake(|fake| {
            fake.sheets.insert(
                "retry-sheet".to_owned(),
                serde_json::json!([["Title", "Players", "Blurb"], ["Good", "4", ""], ["Bad", "many", "x"]]),
            )
        });
        let id = import_integration(events.ours, connection, ("Form", "retry-sheet"), settings).await?;
        app.post(format!("{IMPORT_BASE}/{id}/do/run/"))
            .cookie("sessionid", SESSION_KEY)
            .await;
        work().await?;
        let failed = count(
            "SELECT id FROM import_log_entry WHERE integration_id = $1 AND status = 'skipped'",
            id,
        )
        .await?;
        let good = count(
            "SELECT id FROM import_log_entry WHERE integration_id = $1 AND status = 'success'",
            id,
        )
        .await?;
        let log = app
            .get(format!("{IMPORT_BASE}/{id}/log/?status=skipped"))
            .cookie("sessionid", SESSION_KEY)
            .await;
        let page = log.assert_inertia();
        assert_eq!(
            page.prop("state.errorCount").and_then(serde_json::Value::as_u64),
            Some(1)
        );
        assert_eq!(
            page.prop("state.successes")
                .and_then(serde_json::Value::as_array)
                .map(Vec::len),
            Some(0)
        );

        assert_only_errors_show_raw_answers(&app, id).await;
        db::query!("UPDATE session SET modification_time = '2000-01-01 00:00:00' WHERE title = 'Good'")
            .update()
            .await?;
        retry_and_reimport(&app, id, (failed, good)).await;
        assert_eq!(work().await?, 2);
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM session WHERE event_id = $1 AND title = 'Bad' AND participants_limit = 6",
                events.ours
            )
            .await?,
            1,
            "the retried row is imported"
        );
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM session WHERE event_id = $1 AND title = 'Good' AND description = 'Now described'
                    AND modification_time > '2000-01-01 00:00:00'",
                events.ours
            )
            .await?,
            1,
            "the reimport fills what the proposal lacked"
        );
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM import_log_entry WHERE integration_id = $1 AND status = 'success'",
                id
            )
            .await?,
            2
        );
        Ok(())
    }

    /// The same rows, run again after an organizer deleted the first one's proposal, say so
    /// instead of pointing at the deleted proposal.
    #[laravel::test(app = integrations_app)]
    async fn a_row_whose_proposal_was_deleted_is_not_called_imported(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let connection = account_connection(&app).await?;
        let settings = r#"{"questions": {"Title": {"to": "session.title"}}, "unique_key_columns": ["Title"]}"#;
        with_fake(|fake| {
            fake.sheets.insert(
                "deleted-sheet".to_owned(),
                serde_json::json!([["Title"], ["Dropped"], ["Kept"]]),
            )
        });
        let id = import_integration(events.ours, connection, ("Form", "deleted-sheet"), settings).await?;
        let run = async || {
            app.post(format!("{IMPORT_BASE}/{id}/do/run/"))
                .cookie("sessionid", SESSION_KEY)
                .await;
            work().await
        };
        run().await?;
        db::query!("UPDATE session SET deleted_at = '2030-01-01 00:00:00' WHERE title = 'Dropped'")
            .update()
            .await?;
        run().await?;
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM import_log_entry WHERE integration_id = $1 AND title = 'Dropped'
                   AND status = 'skipped' AND session_id IS NULL AND reason LIKE '%deleted%'",
                id
            )
            .await?,
            1
        );
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM session WHERE event_id = $1 AND title IN ('Dropped', 'Kept')",
                events.ours
            )
            .await?,
            2,
            "neither is made twice"
        );
        Ok(())
    }

    /// Django's `DataError` on a row's savepoint: a value the column has no room for takes out
    /// its own row. Only Postgres holds a text to its length, so SQLite imports all three.
    #[laravel::test(app = integrations_app)]
    async fn an_over_long_answer_stops_its_own_row_only(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let connection = account_connection(&app).await?;
        let settings = r#"{"questions": {"Title": {"to": "session.title"}, "Players": {"to": "session.participants_limit"}}, "unique_key_columns": ["Title"]}"#;
        with_fake(|fake| {
            fake.sheets.insert(
                "long-sheet".to_owned(),
                serde_json::json!([
                    ["Title", "Players"],
                    ["First", "4"],
                    ["L".repeat(400), "4"],
                    ["Last", "4"]
                ]),
            )
        });
        let id = import_integration(events.ours, connection, ("Form", "long-sheet"), settings).await?;
        app.post(format!("{IMPORT_BASE}/{id}/do/run/"))
            .cookie("sessionid", SESSION_KEY)
            .await;
        work().await?;
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM session WHERE event_id = $1 AND title IN ('First', 'Last')",
                events.ours
            )
            .await?,
            2,
            "the rows around it are imported"
        );
        assert_eq!(
            count("SELECT COUNT(*) FROM import_log_entry WHERE integration_id = $1", id).await?,
            3,
            "every row has its line in the log"
        );
        Ok(())
    }

    // --- Sklep Kapitularz: the shop that counts memberships ---

    const SHOP_CONFIG: &str = r#"{"base_url": "https://sklep.kapitularz.test/shop/members"}"#;

    /// A connection holding the shop's token, sealed the way the panel saves one.
    async fn shop_connection(app: &Application, sphere_name: &str) -> laravel::Result<i64> {
        app.post("/multiverse/panel/connections/create/")
            .cookie("sessionid", SESSION_KEY)
            .form([("display_name", sphere_name), ("secret", "shop-token")])
            .await
            .assert_redirect_to("/multiverse/panel/connections/");
        let id = db::query!("SELECT id FROM connection WHERE display_name = {sphere_name}")
            .scalar::<i64>()
            .await?;
        Ok(id.unwrap_or_default())
    }

    async fn ticketing_integration(event_id: i64, connection_id: i64, config: &str) -> laravel::Result<()> {
        db::query!(
            "INSERT INTO event_integration (kind, implementation, display_name, config_json, connection_id, event_id,
                   settings_json, questions_snapshot_json, last_run_json)
             VALUES ('ticketing', 'sklep-kapitularz', 'Shop', {config}, {connection_id}, {event_id}, '{{}}', '[]', '{{}}')"
        )
        .insert()
        .await?;
        Ok(())
    }

    /// An open window restricted to pass holders, and session 1 on the agenda, in `event_id`.
    async fn restricted_window_and_session(event_id: i64) -> laravel::Result<i64> {
        let window = db::query!(
            "INSERT INTO enrollment_config (start_time, end_time, percentage_slots, event_id, limit_to_end_time,
                   banner_text, max_waitlist_sessions, restrict_to_configured_users, allow_anonymous_enrollment)
             VALUES ('2000-01-01 00:00:00.000000', '2030-04-30 00:00:00.000000', 100, {event_id}, FALSE, '', 0, TRUE, FALSE)
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();
        db::query!(
            "INSERT INTO session (id, title, slug, description, creation_time, modification_time, participants_limit,
                 min_age, status, contact_email, duration, cover_image, event_id, ident, cover_image_original_name,
                 facilitator_name, schedule_confirmed, contact_language)
             VALUES (1, 'Dungeon', 'dungeon', '', '2000-01-01 00:00:00.000000', '2000-01-01 00:00:00.000000', 5, 0,
                 'accepted', '', '', '', {event_id}, 'dungeon', '', '', TRUE, 'en')"
        )
        .insert()
        .await?;
        db::default_connection()?
            .query(
                "INSERT INTO agenda_item (id, session_id, start_time, end_time)
                 VALUES (1, 1, '2030-05-01 10:00:00', '2030-05-01 12:00:00')",
            )
            .insert()
            .await?;
        Ok(window)
    }

    async fn sign_in_as(email: &str) -> laravel::Result<()> {
        db::query!("UPDATE \"user\" SET email = {email} WHERE id = 1")
            .update()
            .await?;
        Ok(())
    }

    fn shop_calls(email_local: &str) -> usize {
        with_fake(|fake| {
            fake.requests
                .iter()
                .filter(|request| request.starts_with(&format!("SHOP email={email_local}%40")))
                .count()
        })
    }

    /// `(allowed_slots, fetched_from_api)` of each stored pass for the window.
    async fn stored_passes(window: i64) -> laravel::Result<Vec<(i64, bool)>> {
        db::query!(
            "SELECT allowed_slots, fetched_from_api FROM user_enrollment_config WHERE enrollment_config_id = {window}"
        )
        .select_as()
        .await
    }

    async fn enroll_page(app: &Application) -> laravel::Result<()> {
        app.get("/event/ours/session/1/enrollment/")
            .cookie("sessionid", SESSION_KEY)
            .header("host", HOST)
            .await
            .assert_ok();
        Ok(())
    }

    #[laravel::test(app = integrations_app)]
    async fn the_shop_check_reads_a_count_through_the_token(app: Application) -> laravel::Result<()> {
        seed().await?;
        let connection = shop_connection(&app, "Shop").await?.to_string();
        let check = async |config: &str| -> serde_json::Value {
            let response = app
                .post("/panel/event/ours/settings/integrations/check/")
                .cookie("sessionid", SESSION_KEY)
                .form([
                    ("implementation", "sklep-kapitularz"),
                    ("connection", connection.as_str()),
                    ("config_json", config),
                ])
                .await;
            response.assert_ok();
            serde_json::from_str(&response.text()).unwrap_or_default()
        };
        let passed = check(SHOP_CONFIG).await;
        assert_eq!(passed["passed"], true, "{passed}");
        assert!(with_fake(|fake| fake
            .requests
            .iter()
            .any(|request| request == "SHOP email=integration-check%40example.invalid")));
        let plain = check(r#"{"base_url": "http://sklep.kapitularz.test/shop/members"}"#).await;
        assert_eq!(
            plain["hint"],
            "Invalid config: base_url: Value error, base_url must start with https://"
        );
        Ok(())
    }

    /// Django's `get_or_create_user_enrollment_config`: a pass first fetched from the shop is
    /// stored and read from then on; a stored none is asked again only once it is stale.
    #[laravel::test(app = integrations_app)]
    async fn passes_are_fetched_from_the_shop_stored_and_refreshed(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let connection = shop_connection(&app, "Shop").await?;
        ticketing_integration(events.ours, connection, SHOP_CONFIG).await?;
        let window = restricted_window_and_session(events.ours).await?;

        sign_in_as("two-fetched@member.test").await?;
        enroll_page(&app).await?;
        enroll_page(&app).await?;
        assert_eq!(stored_passes(window).await?, [(2, true)]);
        assert_eq!(shop_calls("two-fetched"), 1, "a stored pass is not asked again");

        db::query!("DELETE FROM user_enrollment_config WHERE enrollment_config_id = {window}")
            .delete()
            .await?;
        sign_in_as("none-fetched@member.test").await?;
        enroll_page(&app).await?;
        enroll_page(&app).await?;
        assert_eq!(stored_passes(window).await?, [(0, true)]);
        assert_eq!(shop_calls("none-fetched"), 1, "a fresh none stands");
        db::query!("UPDATE user_enrollment_config SET last_check = '2000-01-01 00:00:00.000000' WHERE enrollment_config_id = {window}")
            .update()
            .await?;
        enroll_page(&app).await?;
        assert_eq!(shop_calls("none-fetched"), 2, "a stale none is asked again");
        Ok(())
    }

    #[laravel::test(app = integrations_app)]
    async fn a_shop_that_does_not_answer_grants_nothing_and_stores_nothing(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let connection = shop_connection(&app, "Shop").await?;
        ticketing_integration(events.ours, connection, SHOP_CONFIG).await?;
        let window = restricted_window_and_session(events.ours).await?;
        sign_in_as("down-shop@member.test").await?;
        enroll_page(&app).await?;
        assert_eq!(
            shop_calls("down-shop"),
            3,
            "a 503 is tried three times, as Django's retries do"
        );
        sign_in_as("html-shop@member.test").await?;
        enroll_page(&app).await?;
        assert_eq!(stored_passes(window).await?.len(), 0, "no pass stored");
        Ok(())
    }

    /// The event page asks for every restricted window, as Django's `_windows_holding_passes` does.
    #[laravel::test(app = integrations_app)]
    async fn the_event_page_asks_the_shop_for_a_restricted_window(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let connection = shop_connection(&app, "Shop").await?;
        ticketing_integration(events.ours, connection, SHOP_CONFIG).await?;
        let window = restricted_window_and_session(events.ours).await?;
        sign_in_as("two-event@member.test").await?;
        app.get("/event/ours/")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_ok();
        assert_eq!(stored_passes(window).await?, [(2, true)]);
        Ok(())
    }

    /// A ticketing row whose connection is another sphere's, or whose config is invalid, binds to
    /// nothing: the shop is not asked and no pass is stored.
    #[laravel::test(app = integrations_app)]
    async fn a_foreign_connection_or_a_bad_config_asks_no_shop(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let foreign = insert_connection(2, "Theirs", &[]).await?;
        let ours = shop_connection(&app, "Shop").await?;
        let sealed: Vec<u8> = db::query!("SELECT secret FROM connection WHERE id = {ours}")
            .scalar::<Vec<u8>>()
            .await?
            .unwrap_or_default();
        db::query!("UPDATE connection SET secret = {sealed} WHERE id = {foreign}")
            .update()
            .await?;
        ticketing_integration(events.ours, foreign, SHOP_CONFIG).await?;
        let window = restricted_window_and_session(events.ours).await?;
        sign_in_as("two-foreign@member.test").await?;
        enroll_page(&app).await?;
        assert_eq!(shop_calls("two-foreign"), 0, "another sphere's connection is not read");

        db::query!(
            "UPDATE event_integration SET connection_id = {ours}, config_json = '{{\"base_url\": \"http://x\"}}'"
        )
        .update()
        .await?;
        enroll_page(&app).await?;
        assert_eq!(shop_calls("two-foreign"), 0, "an invalid config is skipped");
        assert_eq!(stored_passes(window).await?.len(), 0, "no pass stored");
        Ok(())
    }

    // --- Stripe: the sphere's payouts account, its plan, and a buyer's abandoned checkout ---

    const COMMS_SESSION_KEY: &str = "comms-session-key";
    const BILLING: &str = "/multiverse/panel/billing/";

    /// A comms member of the first sphere, who reads the panel but changes nothing.
    async fn comms_member() -> laravel::Result<()> {
        db::query!(
            "INSERT INTO \"user\" (id, password, is_superuser, date_joined, email, is_active, is_staff, name, slug,
                   user_type, username, discord_username, avatar_url, claim_token, email_verified,
                   pending_email, age_band, privacy_revision, language, avatar_source, uploaded_avatar)
             VALUES (2, {PASSWORD}, FALSE, '2030-01-01 00:00:00.000000', 'comms@panel.test', TRUE, FALSE, 'Comms',
                   'comms', 'active', 'comms', '', '', '', TRUE, '', '', '00000000000000000000000000000000', 'en', 'gravatar', '')"
        )
        .insert()
        .await?;
        db::query!("INSERT INTO sphere_managers (sphere_id, user_id, role) VALUES (1, 2, 'comms')")
            .insert()
            .await?;
        let data = session_data(2);
        db::query!(
            "INSERT INTO django_session (session_key, session_data, expire_date)
             VALUES ({COMMS_SESSION_KEY}, {data}, '2999-01-01 00:00:00.000000')"
        )
        .insert()
        .await?;
        Ok(())
    }

    async fn payout_account(sphere_id: i64, account: &str, charges: bool) -> laravel::Result<()> {
        db::query!(
            "INSERT INTO payout_account (stripe_account_id, details_submitted, charges_enabled, payouts_enabled,
                   creation_time, modification_time, sphere_id)
             VALUES ({account}, {charges}, {charges}, {charges}, '2030-01-01 00:00:00.000000',
                   '2030-01-01 00:00:00.000000', {sphere_id})"
        )
        .insert()
        .await?;
        Ok(())
    }

    async fn accounts() -> laravel::Result<Vec<(i64, String, bool)>> {
        db::query!("SELECT sphere_id, stripe_account_id, charges_enabled FROM payout_account ORDER BY sphere_id")
            .select_as()
            .await
    }

    #[laravel::test(app = integrations_app)]
    async fn the_billing_page_shows_the_deal_and_the_account(app: Application) -> laravel::Result<()> {
        seed().await?;
        payout_account(1, "acct_ours", true).await?;
        db::query!(
            "INSERT INTO sphere_plan (technical_partner, ticket_fee_bps, yearly_price, source, paid_until,
                   stripe_customer_id, stripe_subscription_id, modification_time, sphere_id)
             VALUES (TRUE, 250, 120000, 'stripe', '2999-06-01 10:00:00.000000', 'cus_ours', 'sub_ours',
                   '2030-01-01 00:00:00.000000', 1)"
        )
        .insert()
        .await?;
        let response = app.get(BILLING).cookie("sessionid", SESSION_KEY).await;
        response.assert_ok();
        let page = response.assert_inertia();
        let prop = |path: &str| page.prop(path).cloned().unwrap_or_default();
        assert_eq!(prop("payouts.status"), "active");
        assert_eq!(prop("payouts.payoutsEnabled"), true);
        assert_eq!(prop("plan.feePercent"), "2,5", "in Polish, the request's language");
        assert_eq!(prop("plan.technicalPartner"), true);
        assert_eq!(prop("plan.hasDeal"), true);
        assert_eq!(prop("plan.yearlyPrice"), "1\u{a0}200,00\u{a0}zł");
        assert_eq!(prop("plan.paidUntil"), "1 czerwca 2999");
        assert_eq!(prop("plan.hasBillingHistory"), true);
        assert_eq!(prop("canManage"), true);
        Ok(())
    }

    /// Django's `BillingConnectActionView`: one account per sphere, made once, then onboarding.
    #[laravel::test(app = integrations_app)]
    async fn connecting_makes_the_spheres_account_once_and_hands_over_to_stripe(
        app: Application,
    ) -> laravel::Result<()> {
        seed().await?;
        payout_account(2, "acct_theirs", true).await?;
        let http = laravel::http::client::fake()
            .with("api.stripe.com/v1/accounts", serde_json::json!({"id": "acct_new"}))
            .with(
                "api.stripe.com/v1/account_links",
                serde_json::json!({"url": "https://connect.stripe.com/setup/e/acct_new"}),
            );
        for _ in 0..2 {
            app.post("/multiverse/panel/billing/do/connect")
                .cookie("sessionid", SESSION_KEY)
                .form([("next", "/panel/event/ours/tickets/")])
                .await
                .assert_redirect_to("https://connect.stripe.com/setup/e/acct_new");
        }
        assert_eq!(
            accounts().await?,
            [(1, "acct_new".to_owned(), false), (2, "acct_theirs".to_owned(), true)]
        );
        let sent = http.sent();
        let made: Vec<_> = sent
            .iter()
            .filter(|request| request.url().ends_with("/v1/accounts"))
            .collect();
        assert_eq!(made.len(), 1, "the second click reuses the account");
        let body = String::from_utf8_lossy(made.first().map_or(&[][..], |request| request.body())).into_owned();
        assert!(body.contains("metadata%5Bsphere_id%5D=1"), "{body}");
        assert!(body.contains("email=manager%40panel.test"), "{body}");
        assert!(
            made.first()
                .and_then(|request| request.header("idempotency-key"))
                .is_some_and(|key| key.ends_with("-payout-account-1")),
            "one idempotency key per sphere"
        );
        let link = sent
            .iter()
            .find(|request| request.url().ends_with("/v1/account_links"))
            .map_or_else(String::new, |request| {
                String::from_utf8_lossy(request.body()).into_owned()
            });
        assert!(
            link.contains("return_url=http%3A%2F%2Fpanel.test%2Fmultiverse%2Fpanel%2Fbilling%2Fdo%2Freturn"),
            "{link}"
        );
        Ok(())
    }

    #[laravel::test(app = integrations_app)]
    async fn stripe_down_or_a_reader_changes_nothing(app: Application) -> laravel::Result<()> {
        seed().await?;
        comms_member().await?;
        let http =
            laravel::http::client::fake().with("api.stripe.com/*", laravel::http::client::response().status(500));
        app.post("/multiverse/panel/billing/do/connect")
            .cookie("sessionid", SESSION_KEY)
            .form([("next", "/panel/event/ours/tickets/")])
            .await
            .assert_redirect_to("/panel/event/ours/tickets/");
        assert_eq!(accounts().await?.len(), 0, "no account without Stripe's answer");

        payout_account(1, "acct_ours", false).await?;
        let before = http.sent().len();
        app.post("/multiverse/panel/billing/do/connect")
            .cookie("sessionid", COMMS_SESSION_KEY)
            .await
            .assert_redirect_to("/");
        app.get("/multiverse/panel/billing/do/return")
            .cookie("sessionid", COMMS_SESSION_KEY)
            .await
            .assert_redirect_to("/");
        assert_eq!(http.sent().len(), before, "a comms member reaches no Stripe call");
        app.get(BILLING)
            .cookie("sessionid", COMMS_SESSION_KEY)
            .await
            .assert_ok();
        Ok(())
    }

    /// Django's `BillingReturnActionView` reads the sphere's own account; another's stays as it was.
    #[laravel::test(app = integrations_app)]
    async fn the_return_from_onboarding_reads_the_spheres_own_account(app: Application) -> laravel::Result<()> {
        seed().await?;
        payout_account(1, "acct_ours", false).await?;
        payout_account(2, "acct_theirs", false).await?;
        let http = laravel::http::client::fake()
            .with(
                "api.stripe.com/v1/accounts/acct_ours",
                serde_json::json!({"id": "acct_ours", "details_submitted": true, "charges_enabled": true, "payouts_enabled": false}),
            )
            .with(
                "api.stripe.com/v1/account_links",
                serde_json::json!({"url": "https://connect.stripe.com/setup/e/acct_ours"}),
            );
        app.get("/multiverse/panel/billing/do/return")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to(BILLING);
        assert_eq!(
            accounts().await?,
            [(1, "acct_ours".to_owned(), true), (2, "acct_theirs".to_owned(), false)]
        );
        assert_eq!(http.sent().len(), 1);

        app.get("/multiverse/panel/billing/do/resume")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("https://connect.stripe.com/setup/e/acct_ours");
        let link = http.sent().last().map_or_else(String::new, |request| {
            String::from_utf8_lossy(request.body()).into_owned()
        });
        assert!(link.contains("account=acct_ours"), "{link}");
        Ok(())
    }

    #[laravel::test(app = integrations_app)]
    async fn the_portal_opens_only_for_a_sphere_billed_through_stripe(app: Application) -> laravel::Result<()> {
        seed().await?;
        let http = laravel::http::client::fake().with(
            "api.stripe.com/v1/billing_portal/sessions",
            serde_json::json!({"url": "https://billing.stripe.com/p/session/ours"}),
        );
        app.post("/multiverse/panel/billing/do/portal")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to(BILLING);
        assert_eq!(http.sent().len(), 0, "no customer, no call");
        db::query!(
            "INSERT INTO sphere_plan (technical_partner, ticket_fee_bps, yearly_price, source, paid_until,
                   stripe_customer_id, stripe_subscription_id, modification_time, sphere_id)
             VALUES (FALSE, NULL, NULL, 'stripe', NULL, 'cus_theirs', '', '2030-01-01 00:00:00.000000', 2)"
        )
        .insert()
        .await?;
        app.post("/multiverse/panel/billing/do/portal")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to(BILLING);
        assert_eq!(http.sent().len(), 0, "another sphere's customer is not ours");
        db::query!("UPDATE sphere_plan SET sphere_id = 1, stripe_customer_id = 'cus_ours'")
            .update()
            .await?;
        app.post("/multiverse/panel/billing/do/portal")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("https://billing.stripe.com/p/session/ours");
        let body = http.sent().first().map_or_else(String::new, |request| {
            String::from_utf8_lossy(request.body()).into_owned()
        });
        assert!(body.contains("customer=cus_ours"), "{body}");
        Ok(())
    }

    async fn pending_order(event_id: i64, reference: &str, session: &str) -> laravel::Result<()> {
        db::query!(
            "INSERT INTO ticket_order (reference, email, guest_client, status, currency, total, platform_fee,
                   stripe_account_id, stripe_checkout_session_id, stripe_payment_intent_id, hold_until,
                   creation_time, modification_time, event_id, buyer_id)
             VALUES ({reference}, 'buyer@shop.test', '203.0.113.9', 'pending', 'pln', 5000, 175, 'acct_ours',
                   {session}, '', '2999-01-01 00:00:00.000000', '2030-01-01 00:00:00.000000',
                   '2030-01-01 00:00:00.000000', {event_id}, NULL)"
        )
        .insert()
        .await?;
        Ok(())
    }

    async fn order_status(reference: &str) -> laravel::Result<String> {
        let status = db::query!("SELECT status FROM ticket_order WHERE reference = {reference}")
            .scalar::<String>()
            .await?;
        Ok(status.unwrap_or_default())
    }

    /// Django's `abandon_checkout`: Stripe's back link expires the session and frees the seats,
    /// for an order of the event in the link only.
    #[laravel::test(app = integrations_app)]
    async fn the_checkout_back_link_expires_the_order_of_its_own_event(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        pending_order(events.ours, "left-checkout", "cs_left").await?;
        pending_order(events.sibling, "sibling-order", "cs_sibling").await?;
        let http = laravel::http::client::fake().with(
            "api.stripe.com/v1/checkout/sessions/cs_left/expire",
            serde_json::json!({"id": "cs_left", "status": "expired"}),
        );
        app.get("/event/ours/tickets/orders/sibling-order/do/cancel")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_status(404);
        assert_eq!(order_status("sibling-order").await?, "pending");
        assert_eq!(http.sent().len(), 0, "a foreign order reaches no Stripe call");

        app.get("/event/ours/tickets/orders/left-checkout/do/cancel")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/event/ours/tickets/");
        assert_eq!(order_status("left-checkout").await?, "expired");
        let sent = http.sent();
        assert_eq!(
            sent.first().and_then(|request| request.header("stripe-account")),
            Some("acct_ours")
        );
        app.get("/event/ours/tickets/orders/left-checkout/do/cancel")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/event/ours/tickets/orders/left-checkout/");
        Ok(())
    }

    #[laravel::test(app = integrations_app)]
    async fn a_checkout_stripe_would_not_expire_stays_pending(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        pending_order(events.ours, "unconfirmed", "cs_done_elsewhere").await?;
        let ours = events.ours;
        db::query!("UPDATE event SET publication_time = '2000-01-01 00:00:00.000000' WHERE id = {ours}")
            .update()
            .await?;
        let _http = laravel::http::client::fake().with(
            "api.stripe.com/*",
            laravel::http::client::response()
                .status(400)
                .json(serde_json::json!({"error": {"message": "Only open sessions can be expired."}})),
        );
        app.get("/event/ours/tickets/orders/unconfirmed/do/cancel")
            .await
            .assert_redirect_to("/event/ours/tickets/");
        assert_eq!(order_status("unconfirmed").await?, "pending", "the webhook settles it");
        Ok(())
    }

    // --- the Konwencik export ---

    const EXPORTER: &str = "exporter@zagrajmy.iam.gserviceaccount.com";

    /// A connection holding the fake's key under another address, so its token is asked for and
    /// not one already had; sealed by the connections page.
    async fn exporter_connection(app: &Application, email: &str) -> laravel::Result<i64> {
        let mut account: serde_json::Value = serde_json::from_str(&service_account()).unwrap_or_default();
        account["client_email"] = serde_json::json!(email);
        app.post("/multiverse/panel/connections/create/")
            .cookie("sessionid", SESSION_KEY)
            .form([("display_name", email), ("secret", account.to_string().as_str())])
            .await
            .assert_redirect_to("/multiverse/panel/connections/");
        let found = db::query!("SELECT id FROM connection WHERE display_name = {email} AND sphere_id = 1")
            .scalar::<i64>()
            .await?;
        Ok(found.unwrap_or_default())
    }

    fn at(text: &str) -> laravel::time::Timestamp {
        text.parse().unwrap_or_default()
    }

    async fn export_integration(
        (id, event_id): (i64, i64),
        connection_id: i64,
        (config, settings): (&str, &str),
    ) -> laravel::Result<()> {
        let name = format!("Konwencik {id}");
        db::query!(
            "INSERT INTO event_integration (id, kind, implementation, display_name, config_json, connection_id,
                   event_id, settings_json, questions_snapshot_json, last_run_json)
             VALUES ({id}, 'export', 'konwencik-sheet-pusher', {name}, {config}, {connection_id}, {event_id},
                   {settings}, '[]', '{{}}')"
        )
        .insert()
        .await?;
        Ok(())
    }

    /// The programme the recording of Django's export was made from
    /// (`tests/fixtures/konwencik_django_requests.json`): a room in a building, public and
    /// internal blocks, an adults-only session, one past midnight, one longer than a day, one
    /// deleted, and answers to the two override fields.
    async fn programme(event_id: i64) -> laravel::Result<()> {
        let sql = format!(
            r#"INSERT INTO space (id, name, slug, creation_time, modification_time, capacity, "order", event_id,
                   description, location, programme_order, parent_id)
               VALUES (10, 'Main Building', 'main', '2030-01-01 00:00:00', '2030-01-01 00:00:00', NULL, 0, {event_id}, '', '', 0, NULL),
                      (11, 'Hall', 'hall', '2030-01-01 00:00:00', '2030-01-01 00:00:00', NULL, 1, {event_id}, '', '', 0, 10);
               INSERT INTO proposal_category (id, name, slug, max_participants_limit, min_participants_limit, event_id,
                   durations, description, offer_claim_window, promotion_mode, asks_availability)
               VALUES (20, 'RPG', 'rpg', 6, 1, {event_id}, '[]', '', CAST('0 microseconds' AS INTERVAL), 'off', FALSE),
                      (21, 'Talks', 'talks', 6, 1, {event_id}, '[]', '', CAST('0 microseconds' AS INTERVAL), 'off', FALSE);
               INSERT INTO track (id, name, slug, is_public, creation_time, modification_time, event_id)
               VALUES (30, 'Adventure', 'adventure', TRUE, '2030-01-01 00:00:00', '2030-01-01 00:00:00', {event_id}),
                      (31, 'Backstage', 'backstage', FALSE, '2030-01-01 00:00:00', '2030-01-01 00:00:00', {event_id}),
                      (32, 'Zeta', 'zeta', TRUE, '2030-01-01 00:00:00', '2030-01-01 00:00:00', {event_id});
               INSERT INTO session_field (id, name, slug, field_type, "order", event_id, is_multiple, allow_custom,
                   help_text, question, max_length, icon, is_public, show_on_cards)
               VALUES (40, 'Photo', 'photo', 'text', 0, {event_id}, FALSE, FALSE, '', 'Photo?', 0, '', TRUE, TRUE),
                      (41, 'Icon', 'icon', 'text', 1, {event_id}, FALSE, FALSE, '', 'Icon?', 0, '', TRUE, TRUE);"#
        );
        let sql: &'static str = sql.leak();
        db::default_connection()?.query(sql).unprepared().await?;
        for (id, title, category, min_age, deleted, host) in [
            (101, "Night of Dread", Some(20), 18, false, "Ada Host"),
            (102, "Crew briefing", Some(21), 0, false, "Ada Host"),
            (103, "Marathon", Some(20), 0, false, "Ada Host"),
            (104, "Żółw after midnight", None, 0, false, ""),
            (105, "Cancelled", Some(20), 0, true, "Ada Host"),
            (106, "Opening", Some(21), 0, false, "Ada Host"),
        ] {
            let (slug, about) = (format!("s-{id}"), format!("About {title}\nsecond line"));
            let deleted_at = deleted.then(|| app::stamp::Stamp::at(laravel::time::Timestamp::UNIX_EPOCH));
            db::query!(
                "INSERT INTO session (id, title, slug, description, creation_time, modification_time,
                     participants_limit, min_age, status, contact_email, duration, cover_image, event_id, ident,
                     cover_image_original_name, facilitator_name, schedule_confirmed, contact_language, category_id,
                     deleted_at)
                 VALUES ({id}, {title}, {slug}, {about}, '2030-01-01 00:00:00', '2030-01-01 00:00:00', 5, {min_age},
                     'accepted', '', '', '', {event_id}, {slug}, '', {host}, TRUE, 'en', {category}, {deleted_at})"
            )
            .insert()
            .await?;
        }
        db::default_connection()?
            .query(
                r#"INSERT INTO session_tracks (session_id, track_id) VALUES (101, 32), (101, 30), (101, 31), (102, 31), (106, 32);
                   INSERT INTO agenda_item (id, session_id, start_time, end_time, space_id)
                   VALUES (201, 101, '2030-05-01 16:00:00', '2030-05-01 18:30:00', 11),
                          (202, 102, '2030-05-01 09:00:00', '2030-05-01 10:00:00', 11),
                          (203, 103, '2030-05-01 10:00:00', '2030-05-02 12:00:00', 11),
                          (204, 104, '2030-05-01 20:30:00', '2030-05-01 23:15:00', NULL),
                          (205, 105, '2030-05-01 12:00:00', '2030-05-01 13:00:00', 11),
                          (206, 106, '2030-05-01 16:00:00', '2030-05-01 17:00:00', 10);
                   INSERT INTO session_field_value (creation_time, modification_time, field_id, session_id, value)
                   VALUES ('2030-01-01 00:00:00', '2030-01-01 00:00:00', 40, 101, '"https://img.example/dread.png"'),
                          ('2030-01-01 00:00:00', '2030-01-01 00:00:00', 41, 101, '"fa.skull"'),
                          ('2030-01-01 00:00:00', '2030-01-01 00:00:00', 41, 106, '["a", "b"]'),
                          ('2030-01-01 00:00:00', '2030-01-01 00:00:00', 40, 104, 'true');"#,
            )
            .unprepared()
            .await?;
        Ok(())
    }

    const EXPORT_SETTINGS: &str = r##"{"category_icons": {"20": "fa.dice-d20", "21": "fa.comments"},
        "track_colors": {"30": "#1e88e5", "32": "#00aa00"}, "photo_url_field_pk": 40, "icon_field_pk": 41,
        "sync_enabled": true}"##;

    async fn export_state(id: i64) -> laravel::Result<(serde_json::Value, serde_json::Value)> {
        let row: Option<(String, String)> =
            db::query!("SELECT settings_json, last_run_json FROM event_integration WHERE id = {id}")
                .select_one_as()
                .await?;
        let (settings, last_run) = row.unwrap_or_default();
        let mut last_run: serde_json::Value = serde_json::from_str(&last_run).unwrap_or_default();
        if last_run["time"].is_string() {
            last_run["time"] = serde_json::json!("<now>");
        }
        Ok((serde_json::from_str(&settings).unwrap_or_default(), last_run))
    }

    fn export_calls_about(sheet: &str) -> Vec<serde_json::Value> {
        with_fake(|fake| {
            fake.export_calls
                .iter()
                .filter(|call| {
                    call["target"].as_str().is_some_and(|target| target.contains(sheet))
                        || call["claims"]["iss"] == sheet
                })
                .cloned()
                .collect()
        })
    }

    /// The sweep's export of the recorded programme sends Google what Django's sent it, request
    /// for request, and records the run as Django's did.
    #[laravel::test(app = integrations_app)]
    async fn the_export_sends_google_what_django_sends(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        programme(events.ours).await?;
        let connection = exporter_connection(&app, EXPORTER).await?;
        export_integration(
            (7, events.ours),
            connection,
            (
                r#"{"spreadsheet_id": "sheet/7", "tab": "harmo'nogram"}"#,
                EXPORT_SETTINGS,
            ),
        )
        .await?;
        with_fake(|fake| {
            fake.exports.insert(
                "sheet/7".to_owned(),
                ExportSheet {
                    tabs: vec!["Arkusz1", "harmo'nogram"],
                    held: serde_json::json!([vec!["old"; 16], ["old"], [], ["old", "old"], ["x"], ["x"], ["x"], ["x"]]),
                    write_status: 200,
                },
            );
        });

        let summary = app::jobs::run_sweep_now(app::jobs::Sweep::KonwencikExport, at("2030-05-01T12:00:00Z")).await?;

        assert_eq!(summary, "Exported 1 integration(s) to Konwencik.");
        let django: serde_json::Value = serde_json::from_str(include_str!("fixtures/konwencik_django_requests.json"))?;
        let mut sent = export_calls_about(EXPORTER);
        sent.extend(export_calls_about("sheet/7"));
        let recorded = django["requests"].as_array().cloned().unwrap_or_default();
        assert_eq!(sent.len(), recorded.len(), "as many requests as Django sent");
        for (ours, theirs) in sent.iter().zip(&recorded) {
            assert_eq!(ours, theirs);
        }
        let (settings, last_run) = export_state(7).await?;
        assert_eq!(last_run, django["last_run"]);
        assert_eq!(settings, django["settings"]);
        Ok(())
    }

    fn export_sheet(id: &str, write_status: u16) {
        with_fake(|fake| {
            fake.exports.insert(
                id.to_owned(),
                ExportSheet {
                    tabs: vec!["harmonogram"],
                    held: serde_json::json!([]),
                    write_status,
                },
            );
        });
    }

    async fn queued_exports() -> laravel::Result<i64> {
        count(
            "SELECT COUNT(*) FROM rust_job WHERE kind = 'konwencik_export' AND $1 = 1",
            1,
        )
        .await
    }

    /// "Export now" queues the run for the event's own export; the worker writes the tab and
    /// the page then shows the run.
    #[laravel::test(app = integrations_app)]
    async fn export_now_runs_as_a_job_and_records_the_run(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        programme(events.ours).await?;
        let connection = exporter_connection(&app, "now@zagrajmy.iam.gserviceaccount.com").await?;
        export_integration(
            (8, events.ours),
            connection,
            (r#"{"spreadsheet_id": "sheet-now"}"#, "{}"),
        )
        .await?;
        export_sheet("sheet-now", 200);

        app.post("/panel/event/ours/export/8/run/")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/export/8/");
        assert_eq!(queued_exports().await?, 1);
        assert_eq!(work().await?, 1);

        let (settings, last_run) = export_state(8).await?;
        assert_eq!(
            last_run,
            serde_json::json!({"time": "<now>", "ok": true, "rows_written": 3,
                "skipped": {"internal_tracks": 1, "too_long": 1}, "error_hint": ""})
        );
        assert_eq!(
            settings["export_lock_time"],
            serde_json::Value::Null,
            "the lock is released"
        );
        let written = export_calls_about("sheet-now");
        assert_eq!(written.len(), 3, "the tabs, the old extent, the write");
        assert_eq!(
            written[2]["target"],
            "/v4/spreadsheets/sheet-now/values/%27harmonogram%27%21A1?valueInputOption=RAW"
        );
        assert_eq!(
            written[2]["body"]["values"][2][9], "Adventure",
            "no colour or icon is set, the block still is"
        );
        assert_eq!(written[2]["body"]["values"][2][12], "", "no icon without settings");
        Ok(())
    }

    /// A named tab the spreadsheet does not have: the run fails with Django's sentence and
    /// nothing is written, though the tab's data was asked for along with the tab list.
    #[laravel::test(app = integrations_app)]
    async fn a_named_tab_that_is_missing_fails_the_run_and_writes_nothing(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        programme(events.ours).await?;
        let connection = exporter_connection(&app, "tabless@zagrajmy.iam.gserviceaccount.com").await?;
        export_integration(
            (11, events.ours),
            connection,
            (r#"{"spreadsheet_id": "sheet-tabless", "tab": "plan"}"#, "{}"),
        )
        .await?;
        export_sheet("sheet-tabless", 200);

        app.post("/panel/event/ours/export/11/run/")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/panel/event/ours/export/11/");
        assert_eq!(work().await?, 1);

        let (settings, last_run) = export_state(11).await?;
        assert_eq!(last_run["ok"], false);
        assert_eq!(last_run["error_hint"], "Spreadsheet has no tab named \"plan\".");
        assert_eq!(settings["export_lock_time"], serde_json::Value::Null);
        let methods: Vec<String> = export_calls_about("sheet-tabless")
            .iter()
            .map(|call| call["method"].as_str().unwrap_or_default().to_owned())
            .collect();
        assert_eq!(
            methods,
            ["GET", "GET"],
            "the tabs and the data are read; nothing is written"
        );
        Ok(())
    }

    /// An id that is not one of this event's Konwencik exports (a sibling event's export, this
    /// event's importer, nothing at all) queues nothing and reaches no spreadsheet.
    #[laravel::test(app = integrations_app)]
    async fn an_export_of_another_event_or_another_kind_is_not_run(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let connection = exporter_connection(&app, "foreign@zagrajmy.iam.gserviceaccount.com").await?;
        export_integration(
            (9, events.sibling),
            connection,
            (r#"{"spreadsheet_id": "sheet-foreign"}"#, r#"{"sync_enabled": false}"#),
        )
        .await?;
        let importer = insert_integration(events.ours, connection, "Importer", "{}").await?;
        export_sheet("sheet-foreign", 200);

        for id in [9, importer, 4040] {
            app.post(format!("/panel/event/ours/export/{id}/run/"))
                .cookie("sessionid", SESSION_KEY)
                .await
                .assert_redirect_to("/panel/event/ours/export/");
        }

        assert_eq!(queued_exports().await?, 0);
        assert_eq!(work().await?, 0);
        assert_eq!(export_calls_about("sheet-foreign").len(), 0);
        let (_, last_run) = export_state(9).await?;
        assert_eq!(last_run, serde_json::json!({}), "the sibling's export never ran");
        Ok(())
    }

    /// The sweep runs the sync-enabled exports of events that are not long over; a refused
    /// write is recorded with Google's words and releases the lock; a lock in flight is left
    /// alone and a crashed worker's is taken over.
    /// Six exports on one key: one Google refuses, one with sync off, one whose connection has
    /// no key, one locked ten minutes ago, one locked an hour ago, and one of an event long over.
    async fn due_exports(app: &Application) -> laravel::Result<()> {
        let events = seed().await?;
        programme(events.ours).await?;
        let connection = exporter_connection(app, "sweep@zagrajmy.iam.gserviceaccount.com").await?;
        let bare = insert_connection(1, "No key", b"").await?;
        // NOTE: a lock's age is read against the clock, not the sweep's tick.
        let locked = |minutes: i64| {
            let now = laravel::time::Timestamp::now();
            now.checked_sub(laravel::time::SignedDuration::from_mins(minutes))
                .unwrap_or(now)
                .strftime("%Y-%m-%dT%H:%M:%S%.6fZ")
                .to_string()
        };
        let (held, stale) = (locked(10), locked(60));
        let on = r#"{"sync_enabled": true}"#;
        for (id, event_id, connection_id, sheet, settings) in [
            (11, events.ours, connection, "sheet-refused", on.to_owned()),
            (
                12,
                events.ours,
                connection,
                "sheet-off",
                r#"{"sync_enabled": false}"#.to_owned(),
            ),
            (13, events.ours, bare, "sheet-bare", on.to_owned()),
            (
                14,
                events.ours,
                connection,
                "sheet-held",
                format!(r#"{{"sync_enabled": true, "export_lock_time": "{held}"}}"#),
            ),
            (
                15,
                events.ours,
                connection,
                "sheet-stale",
                format!(r#"{{"sync_enabled": true, "export_lock_time": "{stale}"}}"#),
            ),
            (16, events.sibling, connection, "sheet-over", on.to_owned()),
        ] {
            let config = format!(r#"{{"spreadsheet_id": "{sheet}"}}"#);
            export_integration((id, event_id), connection_id, (&config, &settings)).await?;
            export_sheet(sheet, if sheet == "sheet-refused" { 403 } else { 200 });
        }
        let sibling = events.sibling;
        db::query!(
            "UPDATE event SET start_time = '2030-04-01 08:00:00.000000', end_time = '2030-04-02 20:00:00.000000'
              WHERE id = {sibling}"
        )
        .update()
        .await?;

        Ok(())
    }

    #[laravel::test(app = integrations_app)]
    async fn the_sweep_runs_what_is_due_and_records_a_refusal(app: Application) -> laravel::Result<()> {
        due_exports(&app).await?;
        let summary = app::jobs::run_sweep_now(app::jobs::Sweep::KonwencikExport, at("2030-05-02T12:00:00Z")).await?;

        assert_eq!(
            summary, "Exported 1 integration(s) to Konwencik.",
            "only the stale lock's export wrote"
        );
        let (settings, refused) = export_state(11).await?;
        assert_eq!(refused["ok"], false);
        assert_eq!(
            refused["error_hint"],
            "Spreadsheet write request failed with 403: denied"
        );
        assert_eq!(settings["export_lock_time"], serde_json::Value::Null);
        assert_eq!(export_calls_about("sheet-off").len(), 0, "sync is off");
        assert_eq!(
            export_state(13).await?.1["error_hint"],
            "Connection has no service-account credentials."
        );
        assert_eq!(export_calls_about("sheet-held").len(), 0, "a run is in flight");
        assert!(
            export_state(14).await?.0["export_lock_time"].is_string(),
            "its lock stays"
        );
        assert_eq!(
            export_state(15).await?.1["ok"],
            true,
            "a crashed worker's lock is taken over"
        );
        assert!(
            export_calls_about("sheet-over").is_empty(),
            "the event ended over a day ago"
        );
        Ok(())
    }
}
