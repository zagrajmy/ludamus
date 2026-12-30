//! The chat's own endpoints (`/parley/bootstrap/`, `/parley/people/`, `/parley/conversations/`)
//! on the schema fixture: what the pass and the lists hold is the caller's own, and a sphere,
//! event or conversation of someone else's stays out.

#[cfg(test)]
mod support;

#[cfg(test)]
mod chat {

    use base64::Engine;
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use hmac::{Hmac, KeyInit, Mac};
    use laravel::db;
    use laravel::testing::prelude::*;
    use sha2::{Digest, Sha256};

    const SECRET: &str = "parley-test-secret";
    const HOST: &str = "chat.test";
    const SESSION_KEY: &str = "chatter-session-key";
    const MENTIONS_SECRET: &str = "mentions-test-secret";
    const PASSWORD: &str = "pbkdf2_sha256$1$salt$hash";

    /// Django's `MAIL_POSTAL_ADDRESS`, which a bulk mail's footer ends with.
    const POSTAL_ADDRESS: &str = "Zagrajmy, ul. Kostki 6, 00-001 Warszawa";

    fn parley_app() -> Application {
        chat_app("parley.test", &parley_key().replace('\n', "\\n"))
    }

    /// Django with `PARLEY_AGENT_HOST` and `PARLEY_SIGNING_PRIVATE_KEY` both unset.
    fn unconfigured_app() -> Application {
        chat_app("", "")
    }

    /// Django with a signing key but no Worker address.
    fn hostless_app() -> Application {
        chat_app("", &parley_key().replace('\n', "\\n"))
    }

    fn chat_app(agent_host: &str, signing_key: &str) -> Application {
        let database = crate::support::database("parley", "");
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
                ("MAIL_POSTAL_ADDRESS", format!("  {POSTAL_ADDRESS} ")),
                ("PARLEY_AGENT_HOST", agent_host.to_owned()),
                ("PARLEY_MENTIONS_SECRET", MENTIONS_SECRET.to_owned()),
                ("PARLEY_SIGNING_PRIVATE_KEY", signing_key.to_owned()),
            ])
            .create();
        crate::support::remember(app)
    }

    /// The mail the test's app wrote, beside its database.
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

    /// What `django.contrib.sessions` stores for a signed-in user, signed as Django signs it.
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

    /// A throwaway signing key per test run, as Django's parley helpers make one; none is
    /// committed.
    fn parley_key() -> &'static str {
        static KEY: std::sync::OnceLock<String> = std::sync::OnceLock::new();
        KEY.get_or_init(|| {
            let made = std::process::Command::new("openssl")
                .args(["genpkey", "-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048"])
                .output()
                .map_or_else(
                    |_| String::new(),
                    |output| String::from_utf8_lossy(&output.stdout).into_owned(),
                );
            assert!(made.contains("PRIVATE KEY"), "openssl made a key");
            made
        })
    }

    fn claims_of(token: &str) -> laravel::Result<serde_json::Value> {
        use base64::Engine;
        use base64::engine::general_purpose::URL_SAFE_NO_PAD;
        use ring::signature::{RSA_PKCS1_2048_8192_SHA256, RsaKeyPair, UnparsedPublicKey};

        let fail = |what: &str| laravel::Error::msg(what.to_owned());
        let (unsigned, signature) = token.rsplit_once('.').ok_or_else(|| fail("no signature"))?;
        let body: String = parley_key().lines().filter(|line| !line.starts_with("-----")).collect();
        let der = base64::engine::general_purpose::STANDARD
            .decode(body)
            .map_err(|_e| fail("key"))?;
        let key = RsaKeyPair::from_pkcs8(&der).map_err(|_e| fail("key"))?;
        let signature = URL_SAFE_NO_PAD.decode(signature).map_err(|_e| fail("signature"))?;
        UnparsedPublicKey::new(&RSA_PKCS1_2048_8192_SHA256, key.public().as_ref())
            .verify(unsigned.as_bytes(), &signature)
            .map_err(|_e| fail("the signature does not verify"))?;
        let payload = unsigned.split('.').nth(1).ok_or_else(|| fail("no payload"))?;
        let json = URL_SAFE_NO_PAD.decode(payload).map_err(|_e| fail("payload"))?;
        serde_json::from_slice(&json).map_err(|error| laravel::Error::msg(error.to_string()))
    }

    const PEOPLE: &[(i64, &str, &str)] = &[
        (1, "Manager", "16_plus"),
        (2, "Kuba Nowak", "16_plus"),
        (3, "Kuba Blocked", "16_plus"),
        (4, "Kuba Young", "13_15"),
        (5, "Stranger", "16_plus"),
    ];

    /// Two spheres with their chats on, a manager of the first signed in, an event in each, and
    /// a conversation the manager is in beside one they are not.
    async fn seed() -> laravel::Result<()> {
        crate::support::build_schema().await?;
        db::query!(
            "INSERT INTO django_site (id, name, domain) VALUES (1, 'Chat', 'chat.test'), (2, 'Other', 'other.test');
             INSERT INTO sphere (id, name, site_id, allow_facilitator_session_edit, logo, logo_original_name,
                   encounters_policy, event_cover_buttons_at_bottom, visibility, parley_enabled,
                   parley_events_enabled, parley_organizers_enabled, require_session_space)
             VALUES (1, 'Chat', 1, FALSE, '', '', 'disabled', FALSE, 'public', TRUE, TRUE, TRUE, FALSE),
                    (2, 'Other', 2, FALSE, '', '', 'disabled', FALSE, 'public', TRUE, TRUE, TRUE, FALSE);"
        )
        .unprepared()
        .await?;
        for &(id, name, age_band) in PEOPLE {
            let (email, slug) = (format!("user{id}@chat.test"), format!("user{id}"));
            db::query!(
                "INSERT INTO \"user\" (id, password, is_superuser, date_joined, email, is_active, is_staff, name, slug,
                       user_type, username, discord_username, avatar_url, claim_token, email_verified,
                       pending_email, age_band, privacy_revision, language, avatar_source, uploaded_avatar)
                 VALUES ({id}, {PASSWORD}, FALSE, '2030-01-01 00:00:00.000000', {email}, TRUE, FALSE, {name}, {slug},
                       'active', {slug}, '', '', '', TRUE, '', {age_band}, '00000000000000000000000000000000', 'en', 'gravatar', '')"
            )
            .insert()
            .await?;
        }
        db::query!(
            "INSERT INTO sphere_managers (sphere_id, user_id, role) VALUES (1, 1, 'manager');
             INSERT INTO event (id, name, slug, description, start_time, end_time, sphere_id, cover_image, logo,
                   auto_confirm_sessions, use_session_cover_placeholders, use_participants_label,
                   cover_image_original_name, logo_original_name, address, visibility)
             VALUES (10, 'Ours', 'ours', '', '2999-05-01 08:00:00.000000', '2999-05-03 20:00:00.000000', 1,
                   '', '', FALSE, FALSE, FALSE, '', '', '', 'public'),
                    (20, 'Theirs', 'theirs', '', '2999-05-01 08:00:00.000000', '2999-05-03 20:00:00.000000', 2,
                   '', '', FALSE, FALSE, FALSE, '', '', '', 'public');
             INSERT INTO parley_block (created_at, blocker_id, blocked_id) VALUES ('2030-01-01 00:00:00', 3, 1);
             INSERT INTO parley_conversation (id, kind, title, created_at, pair_key, created_by_id, party_id, encounter_id)
             VALUES (7, 'direct', '', '2030-01-01 00:00:00', '1:2', 1, NULL, NULL),
                    (8, 'direct', '', '2030-01-02 00:00:00', '2:5', 2, NULL, NULL);
             INSERT INTO parley_conversation_member (state, is_admin, joined_at, updated_at, conversation_id, user_id)
             VALUES ('active', FALSE, '2030-01-01 00:00:00', '2030-01-01 00:00:00', 7, 1),
                    ('active', FALSE, '2030-01-01 00:00:00', '2030-01-01 00:00:00', 7, 2),
                    ('active', FALSE, '2030-01-02 00:00:00', '2030-01-02 00:00:00', 8, 2),
                    ('active', FALSE, '2030-01-02 00:00:00', '2030-01-02 00:00:00', 8, 5);"
        )
        .unprepared()
        .await?;
        let data = session_data(1);
        db::query!(
            "INSERT INTO django_session (session_key, session_data, expire_date)
             VALUES ({SESSION_KEY}, {data}, '2999-01-01 00:00:00.000000')"
        )
        .insert()
        .await?;
        Ok(())
    }

    fn ids(list: &serde_json::Value) -> Vec<String> {
        list.as_array()
            .into_iter()
            .flatten()
            .map(|item| item["id"].as_str().unwrap_or_default().to_owned())
            .collect()
    }

    async fn assert_launcher(app: &Application, shown: bool) {
        let page = app.get("/about/").cookie("sessionid", SESSION_KEY).await;
        assert_eq!(page.assert_inertia().page().props["shell"]["parleyOpen"], shown);
    }

    #[laravel::test(app = parley_app)]
    async fn launcher_follows_the_viewers_event_and_session_rooms(app: Application) -> laravel::Result<()> {
        seed().await?;
        // A viewer without direct messages, with a session on the other sphere.
        let data = session_data(4);
        db::query!("UPDATE django_session SET session_data = {data} WHERE session_key = {SESSION_KEY}")
            .update()
            .await?;
        db::query!(
            "INSERT INTO session (id, title, slug, description, creation_time, modification_time, participants_limit,
                 min_age, status, contact_email, duration, cover_image, event_id, ident, cover_image_original_name,
                 facilitator_name, schedule_confirmed, contact_language)
             VALUES (33, 'Game', 'game', '', '2030-01-01', '2030-01-01', 1, 0,
                 'accepted', '', '', '', 20, 'game', '', '', TRUE, 'en');
             INSERT INTO session_participant (creation_time, modification_time, status, session_id, user_id, claim_token)
             VALUES ('2030-01-01', '2030-01-01', 'confirmed', 33, 2, ''),
                    ('2030-01-01', '2030-01-01', 'waiting', 33, 4, '');"
        )
        .unprepared()
        .await?;
        assert_launcher(&app, true).await;
        db::query!("UPDATE event SET parley_enabled = FALSE WHERE id = 20")
            .update()
            .await?;
        assert_launcher(&app, false).await;
        db::query!("UPDATE session_participant SET status = 'confirmed' WHERE user_id = 4")
            .update()
            .await?;
        assert_launcher(&app, true).await;

        db::query!(
            "DELETE FROM session_participant WHERE user_id = 4;
             UPDATE session SET status = 'proposed' WHERE id = 33;
             INSERT INTO facilitator (id, display_name, slug, event_id, accreditation_type, internal_comment,
                                      ident, is_collective, user_id)
             VALUES (55, 'Host', 'host', 20, 'normal', '', '', FALSE, 4);
             INSERT INTO session_facilitators (session_id, facilitator_id) VALUES (33, 55);"
        )
        .unprepared()
        .await?;
        assert_launcher(&app, true).await;
        // A deleted session no longer opens its event's room, which is on again.
        db::query!(
            "UPDATE event SET parley_enabled = TRUE WHERE id = 20;
             UPDATE session SET deleted_at = '2030-01-02' WHERE id = 33;"
        )
        .unprepared()
        .await?;
        assert_launcher(&app, false).await;
        db::query!("UPDATE session SET deleted_at = NULL WHERE id = 33")
            .update()
            .await?;
        assert_launcher(&app, true).await;
        db::query!("INSERT INTO event_ban (reason, created_at, event_id, user_id) VALUES ('', '2030-01-01', 20, 4)")
            .insert()
            .await?;
        assert_launcher(&app, false).await;
        Ok(())
    }

    #[laravel::test(app = parley_app)]
    async fn manager_launcher_requires_a_retained_event_on_the_current_sphere(app: Application) -> laravel::Result<()> {
        seed().await?;
        db::query!(
            "UPDATE \"user\" SET age_band = 'unknown' WHERE id = 1;
             UPDATE sphere SET parley_organizers_enabled = FALSE, parley_events_enabled = FALSE;
             UPDATE sphere_managers SET sphere_id = 2 WHERE user_id = 1;"
        )
        .unprepared()
        .await?;
        assert_launcher(&app, false).await;
        db::query!("UPDATE sphere_managers SET sphere_id = 1 WHERE user_id = 1")
            .update()
            .await?;
        assert_launcher(&app, true).await;
        db::query!("UPDATE sphere SET parley_enabled = FALSE WHERE id = 1")
            .update()
            .await?;
        assert_launcher(&app, false).await;
        db::query!(
            "UPDATE sphere SET parley_enabled = TRUE WHERE id = 1;
             UPDATE event SET deleted_at = '2020-01-01' WHERE id = 10;"
        )
        .unprepared()
        .await?;
        assert_launcher(&app, false).await;
        db::query!(
            "UPDATE event SET deleted_at = NULL, start_time = '2000-01-01', end_time = '2000-01-02' WHERE id = 10"
        )
        .update()
        .await?;
        assert_launcher(&app, false).await;
        db::query!("UPDATE \"user\" SET age_band = '16_plus' WHERE id = 1")
            .update()
            .await?;
        assert_launcher(&app, true).await;
        Ok(())
    }

    #[laravel::test(app = unconfigured_app)]
    async fn with_no_signing_key_a_pass_fails_as_djangos_signer_does(app: Application) -> laravel::Result<()> {
        seed().await?;
        app.get("/parley/bootstrap/").await.assert_status(401);
        app.get("/parley/bootstrap/")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_status(500);
        Ok(())
    }

    #[laravel::test(app = hostless_app)]
    async fn with_no_worker_a_pass_names_no_host(app: Application) -> laravel::Result<()> {
        seed().await?;
        let answer = app.get("/parley/bootstrap/").cookie("sessionid", SESSION_KEY).await;
        answer.assert_ok();
        assert_eq!(answer.json()["agentHost"], "");
        Ok(())
    }

    #[laravel::test(app = parley_app)]
    async fn the_pass_names_only_the_callers_rooms_and_conversations(app: Application) -> laravel::Result<()> {
        seed().await?;
        app.get("/parley/bootstrap/").await.assert_status(401);

        let page = app.get("/about/").cookie("sessionid", SESSION_KEY).await;
        let token = page.assert_inertia().page().props["csrfToken"]
            .as_str()
            .map(str::to_owned);
        let answer = app
            .get("/parley/bootstrap/")
            .cookie("sessionid", SESSION_KEY)
            .with_cookies_from(&page)
            .await;
        answer.assert_ok();
        assert!(
            answer.header("set-cookie").is_none(),
            "the pass leaves the session alone, so a slow one cannot save an older copy over a toast"
        );
        let body = answer.json();
        assert_eq!(
            body["csrfToken"].as_str().map(str::to_owned),
            token,
            "the chat posts with the token the page's session checks"
        );
        assert!(token.is_some_and(|token| !token.is_empty()));
        assert_eq!(
            ids(&body["rooms"]),
            ["organizers:1", "event:1:10"],
            "the other sphere's organizers and event stay out"
        );
        assert_eq!(
            ids(&body["conversations"]),
            ["conversation:7"],
            "only their own conversation"
        );
        assert_eq!(
            body["conversations"][0]["title"], "Kuba Nowak",
            "a direct one goes by the other person"
        );
        assert_eq!(
            body["moderationUrl"], "/multiverse/panel/chats/",
            "they only moderate the event"
        );
        assert_eq!(body["canMessage"], true);
        assert_eq!(body["copy"]["title"], "Czat", "the copy comes in the site's Polish");
        assert!(
            body["copy"]["membersFew"]
                .as_str()
                .is_some_and(|few| few.contains("%(count)s")),
            "the client fills in the count"
        );
        let claims = claims_of(body["capabilityToken"].as_str().unwrap_or_default())?;
        assert_eq!(claims["sub"], "1");
        assert_eq!(claims["aud"], "parley");
        assert_eq!(claims["managed"], serde_json::json!({ "1": { "organizers": true } }));
        assert_eq!(
            claims["events"]
                .as_object()
                .map(|events| events.keys().cloned().collect::<Vec<_>>()),
            Some(vec!["1:10".to_owned()]),
            "the pass grants no event of the other sphere"
        );
        Ok(())
    }

    async fn moderated_ids(app: &Application) -> Vec<String> {
        let response = app
            .get("/multiverse/panel/chats/")
            .cookie("sessionid", SESSION_KEY)
            .await;
        response.assert_inertia().page().props["events"]
            .as_array()
            .expect("events")
            .iter()
            .flat_map(|event| ids(&event["rooms"]))
            .collect()
    }

    #[laravel::test(app = parley_app)]
    async fn moderators_do_not_moderate_their_own_rooms(app: Application) -> laravel::Result<()> {
        seed().await?;
        db::query!(
            "INSERT INTO session (id, title, slug, description, creation_time, modification_time, participants_limit,
                 min_age, status, contact_email, duration, cover_image, event_id, ident, cover_image_original_name,
                 facilitator_name, schedule_confirmed, contact_language)
             VALUES (31, 'Game', 'game', '', '2030-01-01', '2030-01-01', 1, 0,
                     'proposed', '', '', '', 10, 'game', '', '', TRUE, 'en'),
                    (32, 'Other', 'other', '', '2030-01-01', '2030-01-01', 1, 0,
                     'accepted', '', '', '', 10, 'other', '', '', TRUE, 'en');
             INSERT INTO facilitator (id, display_name, slug, event_id, accreditation_type, internal_comment,
                                      ident, is_collective, user_id)
             VALUES (55, 'Host', 'host', 10, 'normal', '', '', FALSE, 1);
             INSERT INTO session_facilitators (session_id, facilitator_id) VALUES (31, 55);
             INSERT INTO session_participant (creation_time, modification_time, status, session_id, user_id, claim_token)
             VALUES ('2030-01-01', '2030-01-01', 'confirmed', 32, 2, '');"
        )
        .unprepared()
        .await?;
        assert_eq!(moderated_ids(&app).await, ["event:1:10", "session:1:32"]);
        db::query!("UPDATE session SET status = 'accepted' WHERE id = 31")
            .update()
            .await?;
        assert_eq!(moderated_ids(&app).await, ["session:1:32"]);

        db::query!(
            "DELETE FROM session_facilitators;
             INSERT INTO session_participant (creation_time, modification_time, status, session_id, user_id, claim_token)
             VALUES ('2030-01-01', '2030-01-01', 'waiting', 31, 1, '');"
        )
        .unprepared()
        .await?;
        assert_eq!(moderated_ids(&app).await, ["session:1:31", "session:1:32"]);
        db::query!("UPDATE session_participant SET status = 'confirmed' WHERE user_id = 1")
            .update()
            .await?;
        assert_eq!(moderated_ids(&app).await, ["session:1:32"]);
        for path in ["event/10", "session/31", "event/20"] {
            app.get(format!("/multiverse/panel/chats/{path}/"))
                .cookie("sessionid", SESSION_KEY)
                .await
                .assert_status(404);
        }
        Ok(())
    }

    #[laravel::test(app = parley_app)]
    async fn a_search_finds_only_people_one_may_write_to(app: Application) -> laravel::Result<()> {
        seed().await?;
        let search = |query: &str| {
            app.get(format!("/parley/people/?q={query}"))
                .cookie("sessionid", SESSION_KEY)
        };
        let found = search("kuba").await.json();
        assert_eq!(
            ids(&found["people"]),
            ["2"],
            "the one who blocked them and the one under 16 stay out"
        );
        assert_eq!(
            ids(&search("k").await.json()["people"]),
            Vec::<String>::new(),
            "too short to search"
        );
        assert_eq!(
            ids(&search("user5").await.json()["people"]),
            ["5"],
            "a username matches whole"
        );
        Ok(())
    }

    #[laravel::test(app = parley_app)]
    async fn the_conversation_list_leaves_out_others_conversations(app: Application) -> laravel::Result<()> {
        seed().await?;
        app.get("/parley/conversations/").await.assert_status(401);
        let listed = app
            .get("/parley/conversations/")
            .cookie("sessionid", SESSION_KEY)
            .await
            .json();
        assert_eq!(ids(&listed["conversations"]), ["conversation:7"]);
        assert_eq!(listed["conversations"][0]["canWrite"], true);
        Ok(())
    }

    async fn rows(sql: &'static str) -> laravel::Result<i64> {
        Ok(db::default_connection()?
            .query(sql)
            .scalar::<i64>()
            .await?
            .unwrap_or_default())
    }

    #[laravel::test(app = parley_app)]
    async fn a_block_names_someone_real_and_resyncs_only_shared_conversations(app: Application) -> laravel::Result<()> {
        seed().await?;
        let block = |user_id: serde_json::Value| {
            app.post("/parley/blocks/")
                .cookie("sessionid", SESSION_KEY)
                .json(serde_json::json!({ "userId": user_id }))
        };
        block(serde_json::json!(999)).await.assert_status(404);
        block(serde_json::json!(1)).await.assert_status(422);
        block(serde_json::json!("nobody")).await.assert_status(422);
        assert_eq!(
            rows("SELECT COUNT(*) FROM parley_block WHERE blocker_id = 1").await?,
            0,
            "a refused block writes nothing"
        );
        assert_eq!(rows("SELECT COUNT(*) FROM rust_job").await?, 0, "and queues nothing");

        block(serde_json::json!(2)).await.assert_status(204);
        block(serde_json::json!(2)).await.assert_status(204);
        assert_eq!(
            rows("SELECT COUNT(*) FROM parley_block WHERE blocker_id = 1 AND blocked_id = 2").await?,
            1
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job WHERE kind = 'parley_membership' AND payload LIKE '%\"conversation_id\":7%'")
                .await?,
            2,
            "the conversation they share hears its member list, once per change"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job WHERE payload LIKE '%\"conversation_id\":8%'").await?,
            0,
            "a conversation of others is not touched"
        );

        app.post("/parley/blocks/3/remove/")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_status(204);
        assert_eq!(
            rows("SELECT COUNT(*) FROM parley_block WHERE blocker_id = 3 AND blocked_id = 1").await?,
            1,
            "someone else's block of them stays"
        );
        app.post("/parley/blocks/2/remove/")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_status(204);
        assert_eq!(rows("SELECT COUNT(*) FROM parley_block WHERE blocker_id = 1").await?, 0);
        Ok(())
    }

    #[laravel::test(app = parley_app)]
    async fn a_member_list_leaves_out_who_may_not_be_there(_app: Application) -> laravel::Result<()> {
        seed().await?;
        let http = laravel::http::client::fake().with("parley.test/*", laravel::http::client::response());
        db::query!(
            "INSERT INTO parley_conversation_member (state, is_admin, joined_at, updated_at, conversation_id, user_id)
             VALUES ('active', FALSE, '2030-01-03 00:00:00', '2030-01-03 00:00:00', 7, 4)"
        )
        .insert()
        .await?;
        let now = laravel::time::Timestamp::from_second(1_900_000_000).unwrap_or_default();
        assert!(app::parley_push::sync_conversation(7, now).await?, "the Worker is told");
        let sent = http.sent();
        let last = sent.last().ok_or_else(|| laravel::Error::msg("nothing sent"))?;
        assert_eq!(last.url(), "https://parley.test/conversations");
        let body: serde_json::Value = last.json().map_err(|error| laravel::Error::msg(error.to_string()))?;
        let claims = claims_of(body["token"].as_str().unwrap_or_default())?;
        assert_eq!(claims["aud"], "parley-membership");
        assert_eq!(
            claims["members"],
            serde_json::json!([
                { "user": "1", "state": "active", "writable": true },
                { "user": "2", "state": "active", "writable": true },
            ]),
            "someone under 16 stays out of a direct conversation"
        );
        Ok(())
    }

    #[laravel::test(app = parley_app)]
    async fn a_conversation_of_others_is_neither_answered_left_nor_renamed(app: Application) -> laravel::Result<()> {
        seed().await?;
        db::query!(
            "INSERT INTO parley_conversation (id, kind, title, created_at, pair_key, created_by_id, party_id, encounter_id)
             VALUES (9, 'group', '', '2030-01-03 00:00:00', NULL, 2, NULL, NULL);
             INSERT INTO parley_conversation_member (state, is_admin, joined_at, updated_at, conversation_id, user_id)
             VALUES ('active', TRUE, '2030-01-03 00:00:00', '2030-01-03 00:00:00', 9, 2),
                    ('request', FALSE, '2030-01-03 00:00:00', '2030-01-03 00:00:00', 9, 1);"
        )
        .unprepared()
        .await?;
        let post = |path: String| app.post(path).cookie("sessionid", SESSION_KEY);
        for action in ["accept", "decline", "leave"] {
            post(format!("/parley/conversations/8/{action}/"))
                .await
                .assert_status(404);
        }
        post("/parley/conversations/8/name/".to_owned())
            .json(serde_json::json!({ "name": "Ours now" }))
            .await
            .assert_status(404);
        assert_eq!(
            rows("SELECT COUNT(*) FROM parley_conversation WHERE id = 8 AND title = ''").await?,
            1,
            "another pair's conversation keeps its name"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM parley_conversation_member WHERE conversation_id = 8 AND state = 'active'")
                .await?,
            2
        );
        assert_eq!(rows("SELECT COUNT(*) FROM rust_job").await?, 0, "nothing is queued");

        post("/parley/conversations/9/name/".to_owned())
            .json(serde_json::json!({ "name": "Table" }))
            .await
            .assert_status(403);
        let accepted = post("/parley/conversations/9/accept/".to_owned()).await;
        accepted.assert_ok();
        assert_eq!(accepted.json()["state"], "active");
        post("/parley/conversations/9/accept/".to_owned())
            .await
            .assert_status(404);
        let renamed = post("/parley/conversations/9/name/".to_owned())
            .json(serde_json::json!({ "name": "  Table  " }))
            .await;
        renamed.assert_ok();
        assert_eq!(renamed.json()["title"], "Table");
        post("/parley/conversations/9/leave/".to_owned())
            .await
            .assert_status(204);
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job WHERE kind = 'parley_membership'").await?,
            2,
            "the accept and the leave each resync the group"
        );
        Ok(())
    }

    #[laravel::test(app = parley_app)]
    async fn a_direct_conversation_reaches_only_someone_one_may_write_to(app: Application) -> laravel::Result<()> {
        seed().await?;
        let start = |user_id: serde_json::Value| {
            app.post("/parley/conversations/direct/")
                .cookie("sessionid", SESSION_KEY)
                .json(serde_json::json!({ "userId": user_id }))
        };
        for (someone, status) in [(3, 404), (4, 404), (1, 404), (999, 404)] {
            start(serde_json::json!(someone)).await.assert_status(status);
        }
        start(serde_json::json!(-1)).await.assert_status(422);
        assert_eq!(
            rows("SELECT COUNT(*) FROM parley_conversation").await?,
            2,
            "no refused start makes a conversation"
        );
        assert_eq!(rows("SELECT COUNT(*) FROM rust_job").await?, 0, "or queues anything");

        let started = start(serde_json::json!("5")).await;
        started.assert_status(201);
        let conversation = started.json();
        assert_eq!(conversation["kind"], "direct");
        assert_eq!(conversation["title"], "Stranger");
        assert_eq!(
            rows("SELECT COUNT(*) FROM parley_conversation_member m JOIN parley_conversation c ON c.id = m.conversation_id
                   WHERE c.pair_key = '1:5' AND m.user_id = 5 AND m.state = 'request'")
                .await?,
            1,
            "the other person is asked"
        );
        let again = start(serde_json::json!(5)).await;
        again.assert_status(201);
        assert_eq!(
            again.json()["id"],
            conversation["id"],
            "one direct conversation per pair"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job WHERE kind = 'parley_membership'").await?,
            2
        );
        Ok(())
    }

    #[laravel::test(app = parley_app)]
    async fn bootstrap_distinguishes_watched_rooms_from_event_and_session_membership(
        app: Application,
    ) -> laravel::Result<()> {
        seed().await?;
        db::query!(
            "INSERT INTO session (id, title, slug, description, creation_time, modification_time, participants_limit,
                 min_age, status, contact_email, duration, cover_image, event_id, ident, cover_image_original_name,
                 facilitator_name, schedule_confirmed, contact_language)
             VALUES (31, 'A', 'a', '', '2030-01-01', '2030-01-01', 1, 0, 'accepted', '', '', '', 10, 'a', '', '', TRUE, 'en'),
                    (32, 'B', 'b', '', '2030-01-01', '2030-01-01', 1, 0, 'proposed', '', '', '', 20, 'b', '', '', TRUE, 'en'),
                    (33, 'C', 'c', '', '2030-01-01', '2030-01-01', 1, 0, 'accepted', '', '', '', 20, 'c', '', '', TRUE, 'en');
             INSERT INTO facilitator (id, display_name, slug, event_id, accreditation_type, internal_comment,
                                      ident, is_collective, user_id)
             VALUES (55, 'Host', 'host', 20, 'normal', '', '', FALSE, 1);
             INSERT INTO session_facilitators (session_id, facilitator_id) VALUES (32, 55);
             INSERT INTO session_participant (creation_time, modification_time, status, session_id, user_id, claim_token)
             VALUES ('2030-01-01', '2030-01-01', 'confirmed', 33, 2, '');"
        )
        .unprepared()
        .await?;

        let bootstrap = || app.get("/parley/bootstrap/").cookie("sessionid", SESSION_KEY);
        let rooms = &bootstrap().await.json()["rooms"];
        assert_eq!(
            ids(rooms),
            ["organizers:1", "event:1:10", "session:1:31", "session:2:32"],
            "facilitating a proposal opens only its session, and another person's seat opens nothing"
        );
        assert_eq!(rooms[2]["moderating"], true);
        assert_eq!(rooms[3]["moderating"], false);

        db::query!(
            "INSERT INTO session_participant (creation_time, modification_time, status, session_id, user_id, claim_token)
             VALUES ('2030-01-01', '2030-01-01', 'waiting', 33, 1, '')"
        )
        .insert()
        .await?;
        assert_eq!(
            ids(&bootstrap().await.json()["rooms"]),
            [
                "organizers:1",
                "event:1:10",
                "event:2:20",
                "session:1:31",
                "session:2:32"
            ],
            "waiting opens the event but not the session"
        );
        db::query!("UPDATE session_participant SET status = 'confirmed' WHERE user_id = 1")
            .update()
            .await?;
        assert!(
            ids(&bootstrap().await.json()["rooms"])
                .iter()
                .any(|id| id == "session:2:33")
        );

        db::query!("INSERT INTO event_ban (reason, created_at, event_id, user_id) VALUES ('', '2030-01-01', 20, 1)")
            .insert()
            .await?;
        assert_eq!(
            ids(&bootstrap().await.json()["rooms"]),
            ["organizers:1", "event:1:10", "session:1:31"],
            "the ban supersedes both forms of membership"
        );
        Ok(())
    }

    /// Django's `_guarded`: a body that does not parse is a 422 `invalid` in JSON once the
    /// caller is signed in, a 401 before; the mention hook answers its own 400 `invalid`.
    #[laravel::test(app = parley_app)]
    async fn a_malformed_json_body_is_refused_in_json(app: Application) -> laravel::Result<()> {
        seed().await?;
        let malformed = |path: &str| app.post(path).header("content-type", "application/json").body("{oops");
        for path in [
            "/parley/conversations/direct/",
            "/parley/conversations/groups/",
            "/parley/blocks/",
        ] {
            let answer = malformed(path).cookie("sessionid", SESSION_KEY).await;
            answer.assert_status(422);
            assert_eq!(answer.json(), serde_json::json!({ "error": "invalid" }), "{path}");
        }
        let anonymous = malformed("/parley/conversations/direct/").await;
        anonymous.assert_status(401);
        assert_eq!(
            anonymous.json(),
            serde_json::json!({ "error": "authentication_required" })
        );
        let report = malformed("/parley/reports/").cookie("sessionid", SESSION_KEY).await;
        report.assert_status(422);
        assert_eq!(report.json(), serde_json::json!({ "error": "invalid_report" }));
        let mention = malformed("/parley/mentions/").await;
        mention.assert_status(400);
        assert_eq!(mention.json(), serde_json::json!({ "error": "invalid" }));
        assert_eq!(rows("SELECT COUNT(*) FROM rust_job").await?, 0, "nothing is queued");
        Ok(())
    }

    #[laravel::test(app = parley_app)]
    async fn a_group_is_run_only_by_its_admin(app: Application) -> laravel::Result<()> {
        seed().await?;
        db::query!(
            "INSERT INTO parley_conversation (id, kind, title, created_at, pair_key, created_by_id, party_id, encounter_id)
             VALUES (9, 'group', '', '2030-01-03 00:00:00', NULL, 2, NULL, NULL),
                    (11, 'group', '', '2030-01-03 00:00:00', NULL, 2, NULL, NULL);
             INSERT INTO parley_conversation_member (state, is_admin, joined_at, updated_at, conversation_id, user_id)
             VALUES ('active', TRUE, '2030-01-03 00:00:00', '2030-01-03 00:00:00', 9, 2),
                    ('active', FALSE, '2030-01-03 00:00:00', '2030-01-03 00:00:00', 9, 1),
                    ('active', TRUE, '2030-01-03 00:00:00', '2030-01-03 00:00:00', 11, 2),
                    ('active', FALSE, '2030-01-03 00:00:00', '2030-01-03 00:00:00', 11, 5);"
        )
        .unprepared()
        .await?;
        let post = |path: &str| app.post(path).cookie("sessionid", SESSION_KEY);
        let group = |body: serde_json::Value| post("/parley/conversations/groups/").json(body);

        group(serde_json::json!({ "memberIds": [3, 4] }))
            .await
            .assert_status(422);
        group(serde_json::json!({ "memberIds": "2" })).await.assert_status(422);
        group(serde_json::json!({ "memberIds": [2, 5], "title": "x".repeat(81) }))
            .await
            .assert_status(422);
        post("/parley/conversations/11/members/")
            .json(serde_json::json!({ "memberIds": [1] }))
            .await
            .assert_status(404);
        post("/parley/conversations/11/members/5/remove/")
            .await
            .assert_status(404);
        post("/parley/conversations/9/members/")
            .json(serde_json::json!({ "memberIds": [5] }))
            .await
            .assert_status(403);
        post("/parley/conversations/9/members/2/remove/")
            .await
            .assert_status(403);
        assert_eq!(
            rows(
                "SELECT COUNT(*) FROM parley_conversation_member WHERE state = 'active' AND conversation_id IN (9, 11)"
            )
            .await?,
            4,
            "a group of others, or one they do not run, keeps its people"
        );
        assert_eq!(rows("SELECT COUNT(*) FROM parley_conversation").await?, 4);
        assert_eq!(rows("SELECT COUNT(*) FROM rust_job").await?, 0, "nothing is queued");

        let made = group(serde_json::json!({ "memberIds": [2, 5, 2, 3], "title": " Table " })).await;
        made.assert_status(201);
        let made = made.json();
        assert_eq!(made["kind"], "group");
        assert_eq!(made["title"], "Table");
        assert_eq!(made["isAdmin"], true);
        assert_eq!(ids(&made["members"]), ["1", "2", "5"], "the blocked one drops out");
        let id = made["id"]
            .as_str()
            .unwrap_or_default()
            .trim_start_matches("conversation:")
            .to_owned();
        let same = group(serde_json::json!({ "memberIds": [5, 2] })).await;
        same.assert_status(201);
        assert_eq!(same.json()["id"], made["id"], "the same people are the same group");

        post(&format!("/parley/conversations/{id}/members/5/remove/"))
            .await
            .assert_status(204);
        post(&format!("/parley/conversations/{id}/members/1/remove/"))
            .await
            .assert_status(404);
        let added = post(&format!("/parley/conversations/{id}/members/"))
            .json(serde_json::json!({ "memberIds": [5] }))
            .await;
        added.assert_ok();
        assert_eq!(ids(&added.json()["members"]), ["1", "2", "5"]);
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job WHERE kind = 'parley_membership'").await?,
            3,
            "the new group, the removal and the addition each resync it"
        );
        Ok(())
    }

    /// The room the Worker is asked about: message 1 is person 2's, 2 is the reporter's own, 3
    /// is gone, and anything else finds the Worker down.
    fn worker_lookup(request: &laravel::http::client::Request) -> laravel::http::client::FakeResponse {
        use laravel::http::client::response;
        let body: serde_json::Value = serde_json::from_slice(request.body()).unwrap_or_default();
        let token = body["token"].as_str().unwrap_or_default();
        let claims: serde_json::Value = token
            .split('.')
            .nth(1)
            .and_then(|payload| URL_SAFE_NO_PAD.decode(payload).ok())
            .and_then(|json| serde_json::from_slice(&json).ok())
            .unwrap_or_default();
        let found = |author: &str| {
            response().json(serde_json::json!({
                "authorId": author, "authorName": "Kuba", "body": "rude words",
                "createdAt": 1_900_000_000_000_i64, "deletedAt": null,
            }))
        };
        match claims["message"].as_i64() {
            Some(1) => found("2"),
            Some(2) => found("1"),
            Some(3) => response().status(404),
            _ => response().status(503),
        }
    }

    /// Django's `UnconfiguredParleyMessages` with no signing key: nothing can be signed to ask
    /// the Worker, so the report is kept without its message rather than failing.
    #[laravel::test(app = unconfigured_app)]
    async fn with_no_signing_key_a_report_is_kept_without_its_message(app: Application) -> laravel::Result<()> {
        seed().await?;
        app.post("/parley/reports/")
            .cookie("sessionid", SESSION_KEY)
            .form([("room_id", "conversation:7"), ("message_id", "1"), ("good_faith", "1")])
            .await
            .assert_status(201);
        assert_eq!(
            rows("SELECT COUNT(*) FROM parley_report WHERE message_id = 1 AND body = ''").await?,
            1,
            "the report stands without its copy"
        );
        Ok(())
    }

    #[laravel::test(app = parley_app)]
    async fn a_report_names_a_room_the_reporter_sees(app: Application) -> laravel::Result<()> {
        seed().await?;
        let _http = laravel::http::client::fake().with("parley.test/*", worker_lookup);
        let report = |room: &str, message: &str| {
            app.post("/parley/reports/").cookie("sessionid", SESSION_KEY).form([
                ("room_id", room),
                ("message_id", message),
                ("good_faith", "1"),
            ])
        };
        app.post("/parley/reports/").await.assert_status(401);
        app.post("/parley/reports/")
            .cookie("sessionid", SESSION_KEY)
            .form([("room_id", "conversation:7"), ("message_id", "1")])
            .await
            .assert_status(422);
        for (room, message) in [
            ("conversation:8", "1"),
            ("event:2:20", "1"),
            ("conversation:7", "0"),
            ("conversation:7", "2"),
            ("conversation:7", "3"),
        ] {
            report(room, message).await.assert_status(422);
        }
        assert_eq!(
            rows("SELECT COUNT(*) FROM parley_report").await?,
            0,
            "a room of others, one's own message or a missing one is not reported"
        );
        assert_eq!(rows("SELECT COUNT(*) FROM rust_job").await?, 0, "and nobody is mailed");

        report("conversation:7", "1").await.assert_status(201);
        report("conversation:7", "1").await.assert_status(201);
        assert_eq!(
            rows(
                "SELECT COUNT(*) FROM parley_report WHERE conversation_id = 7 AND sphere_id IS NULL
                   AND reported_user_id = 2 AND body = 'rude words' AND case_id IS NOT NULL"
            )
            .await?,
            1,
            "one report, with what the room says the message said"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job WHERE kind = 'mail'").await?,
            1,
            "staff hear once"
        );

        report("event:1:10", "4").await.assert_status(201);
        assert_eq!(
            rows("SELECT COUNT(*) FROM parley_report WHERE sphere_id = 1 AND room_id = 'event:1:10' AND body = ''")
                .await?,
            1,
            "a report stands without its copy when the room does not answer"
        );
        Ok(())
    }

    fn mention_token(claims: &serde_json::Value, secret: &str) -> String {
        let header = URL_SAFE_NO_PAD.encode(br#"{"alg":"HS256","typ":"JWT"}"#);
        let payload = URL_SAFE_NO_PAD.encode(claims.to_string());
        let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("HMAC takes a key of any length");
        mac.update(format!("{header}.{payload}").as_bytes());
        format!(
            "{header}.{payload}.{}",
            URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes())
        )
    }

    fn mentions_of(room: &str, aud: &str) -> serde_json::Value {
        serde_json::json!({
            "iss": "parley", "aud": aud, "sub": "1", "iat": 1, "exp": 4_000_000_000_i64,
            "mentions": [{
                "room": room, "message": 5, "author": "2", "authorName": "K",
                "body": "hi <@5> and <@1>", "at": 1,
            }],
        })
    }

    #[laravel::test(app = parley_app)]
    async fn a_mention_mail_goes_only_for_the_readers_own_conversations(app: Application) -> laravel::Result<()> {
        seed().await?;
        let post = |token: String| {
            app.post("/parley/mentions/")
                .json(serde_json::json!({ "token": token }))
        };
        app.post("/parley/mentions/")
            .json(serde_json::json!({ "token": 5 }))
            .await
            .assert_status(400);
        post(mention_token(
            &mentions_of("conversation:7", "ludamus-mentions"),
            "wrong",
        ))
        .await
        .assert_status(401);
        post(mention_token(&mentions_of("conversation:7", "parley"), MENTIONS_SECRET))
            .await
            .assert_status(401);
        post(mention_token(
            &mentions_of("conversation:8", "ludamus-mentions"),
            MENTIONS_SECRET,
        ))
        .await
        .assert_status(204);
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job").await?,
            0,
            "a conversation of others is not mailed about"
        );

        let token = mention_token(&mentions_of("conversation:7", "ludamus-mentions"), MENTIONS_SECRET);
        post(token.clone()).await.assert_status(204);
        let mail = db::query!("SELECT payload FROM rust_job WHERE kind = 'mail'")
            .scalar::<String>()
            .await?
            .unwrap_or_default();
        assert!(mail.contains("Kuba Nowak: hi @Stranger and @Manager"), "{mail}");
        assert!(mail.contains("List-Unsubscribe"), "{mail}");
        assert!(
            mail.contains(&format!("\\n{POSTAL_ADDRESS}\"")),
            "the footer ends with the sender's postal address: {mail}"
        );
        let again = post(token).await;
        again.assert_status(429);
        assert!(
            again.json()["retryAfter"].as_i64().is_some_and(|wait| wait > 3500),
            "an hour between mails"
        );
        let two_hours_ago = app::stamp::Stamp::at(
            laravel::now()
                .timestamp()
                .checked_sub(laravel::time::SignedDuration::from_hours(2))
                .map_err(|error| laravel::Error::msg(error.to_string()))?,
        );
        db::query!("UPDATE parley_mention_mail SET last_sent_at = {two_hours_ago}")
            .update()
            .await?;
        let later = mention_token(&mentions_of("conversation:7", "ludamus-mentions"), MENTIONS_SECRET);
        post(later).await.assert_status(204);
        let mails = db::query!("SELECT COUNT(*) FROM rust_job WHERE kind = 'mail'")
            .scalar::<i64>()
            .await?;
        assert_eq!(mails, Some(2), "after the hour the next report is mailed");
        Ok(())
    }

    /// Who is in the party's chat (`party`) or the encounter's.
    async fn chat_people(party: bool, owner_id: i64) -> laravel::Result<Vec<i64>> {
        Ok(db::query!(
            "SELECT m.user_id FROM parley_conversation_member m JOIN parley_conversation c ON c.id = m.conversation_id
              WHERE (CASE WHEN {party} THEN c.party_id ELSE c.encounter_id END) = {owner_id} AND m.state = 'active'
              ORDER BY m.user_id"
        )
        .select_as::<(i64,)>()
        .await?
        .into_iter()
        .map(|(user_id,)| user_id)
        .collect())
    }

    #[laravel::test(app = parley_app)]
    async fn an_age_or_a_sphere_switch_resyncs_only_the_chats_that_hang_on_it(
        _app: Application,
    ) -> laravel::Result<()> {
        use app::parley_owned::{Owner, sphere_chat_switched, sync};
        seed().await?;
        db::query!(
            "INSERT INTO party (id, name, created_at, leader_id, invite_token)
             VALUES (30, 'Trio', '2030-01-01 00:00:00', 1, 'a'), (31, 'Pair', '2030-01-01 00:00:00', 1, 'b');
             INSERT INTO party_membership (consent_mode, status, member_id, party_id)
             VALUES ('accept_by_default', 'active', 1, 30), ('accept_by_default', 'active', 5, 30),
                    ('accept_by_default', 'active', 4, 30), ('accept_by_default', 'active', 1, 31),
                    ('accept_by_default', 'active', 2, 31), ('accept_invites', 'invited', 5, 31);
             INSERT INTO encounter (id, title, description, game, start_time, end_time, place, max_participants,
                   share_code, header_image, creation_time, creator_id, sphere_id, header_image_original_name, is_public)
             VALUES (40, 'Ours', '', '', '2999-01-01 10:00:00', NULL, '', 0, 'AAAAAA', '', '2030-01-01 00:00:00', 1, 1, '', TRUE),
                    (41, 'Theirs', '', '', '2999-01-01 10:00:00', NULL, '', 0, 'BBBBBB', '', '2030-01-01 00:00:00', 2, 2, '', TRUE);
             INSERT INTO encounter_rsvp (creation_time, encounter_id, user_id)
             VALUES ('2030-01-01 00:00:00', 40, 5), ('2030-01-01 00:00:00', 41, 3), ('2030-01-01 00:00:00', 41, 5);"
        )
        .unprepared()
        .await?;
        for (owner, owner_id) in [
            (Owner::Party, 30),
            (Owner::Party, 31),
            (Owner::Encounter, 40),
            (Owner::Encounter, 41),
        ] {
            sync(owner, owner_id).await?;
        }
        assert_eq!(chat_people(true, 30).await?, [1, 4, 5], "three of any age");
        assert_eq!(chat_people(true, 31).await?, [1, 2], "the invited one is not in yet");
        assert_eq!(chat_people(false, 40).await?, [1, 5]);
        sync(Owner::Party, 30).await?;
        let synced = rows("SELECT COUNT(*) FROM rust_job WHERE kind = 'parley_membership'").await?;
        assert_eq!(synced, 4, "an unchanged chat is not sent again");

        db::query!("UPDATE \"user\" SET age_band = '13_15' WHERE id = 2")
            .update()
            .await?;
        app::parley_push::age_changed(2).await?;
        assert_eq!(
            chat_people(true, 31).await?,
            Vec::<i64>::new(),
            "a pair who cannot message directly has no chat of its own"
        );
        assert_eq!(chat_people(true, 30).await?, [1, 4, 5], "a party they are not in stays");

        db::query!("UPDATE sphere SET parley_enabled = FALSE WHERE id = 1")
            .update()
            .await?;
        sphere_chat_switched(1).await?;
        assert_eq!(
            chat_people(false, 40).await?,
            Vec::<i64>::new(),
            "nobody while the sphere's chat is off"
        );
        assert_eq!(
            chat_people(false, 41).await?,
            [2, 3, 5],
            "another sphere's encounter keeps its people"
        );
        Ok(())
    }

    /// Django's `EncounterService.delete_owned`: only the creator deletes, within the sphere, and
    /// the encounter's chat is emptied in the same transaction.
    #[laravel::test(app = parley_app)]
    async fn deleting_an_encounter_empties_its_chat_and_spares_others(app: Application) -> laravel::Result<()> {
        use app::parley_owned::{Owner, sync};
        seed().await?;
        db::query!(
            "UPDATE sphere SET encounters_policy = 'everyone';
             INSERT INTO encounter (id, title, description, game, start_time, end_time, place, max_participants,
                   share_code, header_image, creation_time, creator_id, sphere_id, header_image_original_name, is_public)
             VALUES (40, 'Ours', '', '', '2999-01-01 10:00:00', NULL, '', 0, 'AAAAAA', '', '2030-01-01 00:00:00', 1, 1, '', TRUE),
                    (41, 'Theirs', '', '', '2999-01-01 10:00:00', NULL, '', 0, 'BBBBBB', '', '2030-01-01 00:00:00', 5, 1, '', TRUE),
                    (42, 'Abroad', '', '', '2999-01-01 10:00:00', NULL, '', 0, 'CCCCCC', '', '2030-01-01 00:00:00', 1, 2, '', TRUE);
             INSERT INTO encounter_rsvp (creation_time, encounter_id, user_id)
             VALUES ('2030-01-01 00:00:00', 40, 5), ('2030-01-01 00:00:00', 41, 1);"
        )
        .unprepared()
        .await?;
        for encounter_id in [40, 41] {
            sync(Owner::Encounter, encounter_id).await?;
        }
        db::query!("DELETE FROM rust_job").update().await?;

        for foreign in [41, 42, 999] {
            app.post(format!("/encounters/{foreign}/do/delete"))
                .cookie("sessionid", SESSION_KEY)
                .await
                .assert_status(404);
        }
        assert_eq!(
            rows("SELECT COUNT(*) FROM encounter").await?,
            3,
            "another's encounter, or another sphere's, is not deleted"
        );
        assert_eq!(rows("SELECT COUNT(*) FROM rust_job").await?, 0);

        app.post("/encounters/40/do/delete")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_redirect_to("/");
        assert_eq!(rows("SELECT COUNT(*) FROM encounter WHERE id = 40").await?, 0);
        assert_eq!(
            rows("SELECT COUNT(*) FROM encounter_rsvp WHERE encounter_id = 40").await?,
            0
        );
        assert_eq!(
            rows(
                "SELECT COUNT(*) FROM parley_conversation_member m JOIN parley_conversation c
                   ON c.id = m.conversation_id WHERE c.encounter_id = 40 AND m.state = 'active'"
            )
            .await?,
            0,
            "the chat holds nobody"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job WHERE kind = 'parley_membership'").await?,
            1,
            "the Worker hears it"
        );
        Ok(())
    }

    #[laravel::test(app = parley_app)]
    async fn a_case_gives_its_author_one_statement_and_mails_no_unproven_reporter(
        app: Application,
    ) -> laravel::Result<()> {
        seed().await?;
        db::query!(
            "UPDATE \"user\" SET is_staff = TRUE WHERE id = 1;
             UPDATE \"user\" SET email = 'reporter@example.test', email_verified = FALSE WHERE id = 5;
             UPDATE \"user\" SET email = 'author@example.test' WHERE id = 2;
             INSERT INTO moderation_case (id, created_at, status) VALUES (52, '2030-01-01 00:00:00', 'open');
             INSERT INTO parley_report (room_id, message_id, reason, created_at, reporter_id, sphere_id, author_name,
                   body, conversation_id, reported_user_id, decision, decision_text, ground, legal_provision,
                   status, case_id)
             VALUES ('conversation:8', 9, '', '2030-01-01 00:00:00', 5, NULL, 'Kuba', 'rude', 8, 2, '', '', '',
                   '', 'open', 52),
                    ('conversation:8', 10, '', '2030-01-01 00:00:00', 5, NULL, 'Kuba', 'ruder', 8, 2, '', '', '',
                   '', 'open', 52);"
        )
        .unprepared()
        .await?;

        app.post("/staff/cases/52/do/decide")
            .cookie("sessionid", SESSION_KEY)
            .form([
                ("decision", "warning"),
                ("ground", "terms_unlawful_content"),
                ("decision_text", "Insults."),
            ])
            .await
            .assert_redirect_to("/staff/cases/52/");

        assert_eq!(
            rows("SELECT COUNT(*) FROM parley_report WHERE case_id = 52 AND status = 'actioned'").await?,
            2
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM statement_of_reasons WHERE user_id = 2 AND case_id = 52").await?,
            1,
            "one statement of reasons for the account in a case"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job WHERE kind = 'mail'").await?,
            1,
            "the author's statement; the reporter's address is not proven"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM moderation_case WHERE id = 52 AND status = 'closed' AND decided_by_id = 1")
                .await?,
            1
        );
        Ok(())
    }

    #[laravel::test(app = parley_app)]
    async fn a_removal_decides_a_chat_report_only_once_its_message_is_gone(app: Application) -> laravel::Result<()> {
        seed().await?;
        db::query!(
            "UPDATE \"user\" SET is_staff = TRUE WHERE id = 1;
             INSERT INTO moderation_case (id, created_at, status) VALUES (50, '2030-01-01 00:00:00', 'open'),
                    (51, '2030-01-01 00:00:00', 'open');
             INSERT INTO parley_report (room_id, message_id, reason, created_at, reporter_id, sphere_id, author_name,
                   body, conversation_id, reported_user_id, decision, decision_text, ground, legal_provision,
                   status, case_id)
             VALUES ('conversation:8', 9, '', '2030-01-01 00:00:00', 5, NULL, 'Kuba', 'rude', 8, 2, '', '', '',
                   '', 'open', 50),
                    ('conversation:8', 10, '', '2030-01-01 00:00:00', 5, NULL, 'Kuba', 'ruder', 8, 2, '', '', '',
                   '', 'open', 51);"
        )
        .unprepared()
        .await?;
        let decide = |case: i64| {
            app.post(format!("/staff/cases/{case}/do/decide"))
                .cookie("sessionid", SESSION_KEY)
                .form([
                    ("decision", "content_removed"),
                    ("ground", "terms_unlawful_content"),
                    ("decision_text", "Insults."),
                ])
        };
        let down = laravel::http::client::fake().with("parley.test/*", laravel::http::client::response().status(503));
        decide(50).await.assert_redirect_to("/staff/cases/50/");
        assert_eq!(
            rows("SELECT COUNT(*) FROM parley_report WHERE status = 'open' AND resolved_at IS NULL").await?,
            2,
            "a room that does not answer leaves the report open"
        );
        assert_eq!(rows("SELECT COUNT(*) FROM rust_job").await?, 0);
        drop(down);

        let up = laravel::http::client::fake().with("parley.test/*", laravel::http::client::response());
        decide(50).await.assert_redirect_to("/staff/cases/50/");
        let deleted = up
            .sent()
            .iter()
            .filter(|request| request.url() == "https://parley.test/moderation")
            .count();
        assert_eq!(deleted, 1, "only the decided case's message is deleted");
        assert_eq!(
            rows(
                "SELECT COUNT(*) FROM parley_report WHERE case_id = 50 AND status = 'actioned'
                   AND decision = 'content_removed' AND resolved_at IS NOT NULL"
            )
            .await?,
            1
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM parley_report WHERE case_id = 51 AND status = 'open'").await?,
            1,
            "another case's report stays open"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM statement_of_reasons WHERE user_id = 2 AND case_id = 50").await?,
            1,
            "the author is told why"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM moderation_case WHERE id = 50 AND status = 'closed' AND decided_by_id = 1")
                .await?,
            1
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job WHERE kind = 'mail'").await?,
            2,
            "the reporter's outcome and the author's statement"
        );
        assert_eq!(
            rows(
                "SELECT COUNT(*) FROM rust_job j JOIN moderation_case c ON c.id = 50
                  WHERE j.kind = 'staff_thread_post'
                    AND j.payload LIKE '%\"thread_id\":' || CAST(c.thread_id AS TEXT) || '%'"
            )
            .await?,
            2,
            "the case's thread hears it opened and decided"
        );
        Ok(())
    }

    #[laravel::test(app = parley_app)]
    async fn a_decision_preview_returns_the_current_case_without_the_inbox(app: Application) -> laravel::Result<()> {
        const PATH: &str = "/staff/cases/60/?decision=warning&ground=terms_disruption&decision_text=Noise";
        seed().await?;
        let initial = app.get("/about/").await;
        let inertia = initial.assert_inertia();
        db::query!("INSERT INTO moderation_case (id, created_at, status) VALUES (60, '2030-01-01 00:00:00', 'open');")
            .unprepared()
            .await?;
        let preview = || {
            app.get(PATH)
                .cookie("sessionid", SESSION_KEY)
                .header("X-Inertia", "true")
                .header("X-Inertia-Version", &inertia.page().version)
                .header("X-Inertia-Partial-Component", "Staff/Cases")
                .header("X-Inertia-Partial-Data", "detail")
        };
        preview().await.assert_status(404);
        db::query!("UPDATE \"user\" SET is_staff = TRUE WHERE id = 1")
            .update()
            .await?;
        let full = app.get(PATH).cookie("sessionid", SESSION_KEY).await;
        let page = full.assert_inertia();
        assert!(page.page().props.contains_key("cases"));

        let response = preview().await;
        response.assert_ok();
        let partial = response.json();
        assert_eq!(partial["props"]["detail"], page.page().props["detail"]);
        assert!(
            partial["props"]["detail"]["statement"]
                .as_str()
                .is_some_and(|text| text.contains("Noise"))
        );
        assert!(partial["props"].get("cases").is_none());
        assert_eq!(
            rows("SELECT COUNT(*) FROM parley_conversation WHERE kind = 'staff'").await?,
            1
        );
        Ok(())
    }

    #[laravel::test(app = parley_app)]
    async fn a_case_opens_one_thread_for_the_active_staff(app: Application) -> laravel::Result<()> {
        seed().await?;
        db::query!(
            "UPDATE \"user\" SET is_staff = TRUE WHERE id IN (1, 2);
             UPDATE \"user\" SET is_active = FALSE WHERE id = 2;
             UPDATE \"user\" SET is_staff = TRUE WHERE id = 5;
             INSERT INTO moderation_case (id, created_at, status) VALUES (60, '2030-01-01 00:00:00', 'open');"
        )
        .unprepared()
        .await?;
        app.get("/staff/cases/61/")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_status(404);
        assert_eq!(
            rows("SELECT COUNT(*) FROM parley_conversation WHERE kind = 'staff'").await?,
            0,
            "a case that does not exist opens nothing"
        );
        assert_eq!(rows("SELECT COUNT(*) FROM rust_job").await?, 0);

        for _ in 0..2 {
            app.get("/staff/cases/60/")
                .cookie("sessionid", SESSION_KEY)
                .await
                .assert_ok();
        }
        assert_eq!(
            rows(
                "SELECT COUNT(*) FROM parley_conversation p JOIN moderation_case c ON c.thread_id = p.id
                  WHERE c.id = 60 AND p.kind = 'staff' AND p.title = 'Z-60'"
            )
            .await?,
            1,
            "a second look reuses the thread"
        );
        assert_eq!(
            rows(
                "SELECT SUM(CASE WHEN m.user_id IN (1, 5) THEN 1 ELSE 10 END) FROM parley_conversation_member m
                  JOIN moderation_case c ON c.thread_id = m.conversation_id
                  WHERE c.id = 60 AND m.state = 'active'"
            )
            .await?,
            2,
            "the active staff, and nobody else"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job WHERE kind = 'staff_thread_post'").await?,
            1
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job WHERE kind = 'parley_membership'").await?,
            1
        );
        Ok(())
    }

    /// Django's `deliver_thread_post`: the queued line reaches the Worker, signed for the
    /// thread, and the job is done.
    #[laravel::test(app = parley_app)]
    async fn a_staff_thread_post_reaches_the_worker(app: Application) -> laravel::Result<()> {
        use laravel::http::client::response;
        seed().await?;
        db::query!(
            "UPDATE \"user\" SET is_staff = TRUE WHERE id = 1;
             INSERT INTO moderation_case (id, created_at, status) VALUES (60, '2030-01-01 00:00:00', 'open');"
        )
        .unprepared()
        .await?;
        app.get("/staff/cases/60/")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_ok();
        let http = laravel::http::client::fake().with("parley.test/*", response().status(200));

        app::jobs::run_due("test", laravel::now().timestamp()).await?;

        let posts: Vec<serde_json::Value> = http
            .sent()
            .iter()
            .filter(|request| request.url().ends_with("/conversations/messages"))
            .map(|request| serde_json::from_slice(request.body()).unwrap_or_default())
            .collect();
        assert_eq!(posts.len(), 1, "one post reaches the Worker");
        let claims = claims_of(posts[0]["token"].as_str().unwrap_or_default())?;
        let thread = rows("SELECT thread_id FROM moderation_case WHERE id = 60").await?;
        assert_eq!(claims["conversation"], thread.to_string(), "{claims}");
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job WHERE kind = 'staff_thread_post'").await?,
            0,
            "the job is done"
        );
        Ok(())
    }

    /// No admin here: `user:staff` is where someone becomes staff or stops being it, and the
    /// case threads take in exactly the active staff in the same transaction, as Django's
    /// `UserAdmin.save_model` does.
    #[laravel::test(app = parley_app)]
    async fn making_someone_staff_brings_the_case_threads_in_step(app: Application) -> laravel::Result<()> {
        seed().await?;
        db::query!(
            "UPDATE \"user\" SET is_staff = TRUE WHERE id = 1;
             INSERT INTO moderation_case (id, created_at, status) VALUES (60, '2030-01-01 00:00:00', 'open');"
        )
        .unprepared()
        .await?;
        app.get("/staff/cases/60/")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_ok();
        db::query!("DELETE FROM rust_job").update().await?;
        let members = "SELECT COUNT(*) FROM parley_conversation_member m JOIN moderation_case c
                        ON c.thread_id = m.conversation_id WHERE c.id = 60 AND m.state = 'active'";

        app.command("user:staff nobody@chat.test").await.assert_failed();
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job").await?,
            0,
            "nobody named, nothing queued"
        );

        app.command("user:staff USER5@chat.test").await.assert_successful();
        assert_eq!(
            rows("SELECT COUNT(*) FROM \"user\" WHERE is_staff AND id = 5").await?,
            1
        );
        assert_eq!(rows(members).await?, 2, "the new staff member is in the thread");
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job WHERE kind = 'parley_membership'").await?,
            1
        );

        app.command("user:staff user5 --revoke").await.assert_successful();
        assert_eq!(
            rows("SELECT COUNT(*) FROM \"user\" WHERE is_staff AND id = 5").await?,
            0
        );
        assert_eq!(rows(members).await?, 1, "and out again");
        Ok(())
    }

    #[laravel::test(app = parley_app)]
    async fn an_oversized_pass_keeps_every_granted_room_in_listing_order(app: Application) -> laravel::Result<()> {
        seed().await?;
        db::query!(
            "UPDATE event SET start_time = '2020-01-01 00:00:00' WHERE id = 10;
             WITH RECURSIVE n(id) AS (SELECT 100 UNION ALL SELECT id + 1 FROM n WHERE id < 149)
             INSERT INTO event (id, name, slug, description, start_time, end_time, sphere_id, cover_image, logo,
                   auto_confirm_sessions, use_session_cover_placeholders, use_participants_label,
                   cover_image_original_name, logo_original_name, address, visibility)
             SELECT id, 'Event ' || id, 'event-' || id, '', '2998-01-01 00:00:00', '2998-01-02 00:00:00',
                    1, '', '', FALSE, FALSE, FALSE, '', '', '', 'public' FROM n;"
        )
        .unprepared()
        .await?;

        let response = app.get("/parley/bootstrap/").cookie("sessionid", SESSION_KEY).await;
        response.assert_ok();
        let body = response.json();
        let token = body["capabilityToken"].as_str().unwrap_or_default();
        assert!(token.len() > 2048);
        let claims = claims_of(token)?;
        let rooms = ids(&body["rooms"]);
        let mut expected = vec!["organizers:1".to_owned(), "event:1:10".to_owned()];
        expected.extend((100..150).map(|id| format!("event:1:{id}")));
        assert_eq!(rooms, expected);
        assert_eq!(claims["events"].as_object().map(serde_json::Map::len), Some(51));
        for room in rooms.iter().skip(1) {
            assert_eq!(claims["events"][room.trim_start_matches("event:")]["chat"], true);
        }
        Ok(())
    }
}
