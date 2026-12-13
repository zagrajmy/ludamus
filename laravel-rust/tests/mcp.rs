//! What the MCP endpoints let a token reach. An organizer token is bound to one sphere and
//! one of its events, a maintainer token names the sphere in every call: each test names
//! another sphere's object or a token that no longer stands, and checks the refusal and
//! that nothing is written.
//!
//! The database is built from `tests/fixtures/schema.sql`, as in `tests/panel_writes.rs`.
//! Tokens are signed here exactly as Django's `signing.dumps` signs them.

#[cfg(test)]
mod mcp {
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    use base64::Engine;
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use hmac::{Hmac, KeyInit, Mac};
    use laravel::db;
    use laravel::testing::prelude::*;
    use serde_json::{Value, json};
    use sha2::{Digest, Sha256};

    const SCHEMA: &str = include_str!("fixtures/schema.sql");
    const SECRET: &str = "mcp-scope-test-secret";
    const HOST: &str = "panel.test";
    const MANAGER: i64 = 1;
    const MAINTAINER: i64 = 2;
    const STRANGER: i64 = 3;

    static DATABASES: AtomicUsize = AtomicUsize::new(0);

    fn database_path() -> PathBuf {
        let number = DATABASES.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!("zagrajmy-rust-mcp-{}-{number}.sqlite3", std::process::id()));
        // NOTE: a file left by an earlier run with the same process id would carry its rows.
        drop(std::fs::remove_file(&path));
        path
    }

    fn mcp_app() -> Application {
        let url = format!("sqlite://{}?mode=rwc", database_path().display());
        app::configure()
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs([
                ("APP_URL", format!("http://{HOST}")),
                ("DB_CONNECTION", "sqlite".to_owned()),
                ("DATABASE_URL", url),
                ("DJANGO_SECRET_KEY", SECRET.to_owned()),
                ("INERTIA_SSR", "false".to_owned()),
                ("LOG_LEVEL", "error".to_owned()),
            ])
            .create()
    }

    fn base62(mut number: u64) -> String {
        const DIGITS: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
        let mut digits = Vec::new();
        loop {
            digits.push(DIGITS[usize::try_from(number % 62).unwrap_or_default()]);
            number /= 62;
            if number == 0 {
                break;
            }
        }
        digits.reverse();
        String::from_utf8(digits).unwrap_or_default()
    }

    /// `signing.dumps(payload, salt="ludamus.mcp")`, signed now.
    fn token(payload: &Value) -> String {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |elapsed| elapsed.as_secs());
        let value = format!("{}:{}", URL_SAFE_NO_PAD.encode(payload.to_string()), base62(now));
        let key = Sha256::digest(format!("ludamus.mcpsigner{SECRET}").as_bytes());
        let mut mac = Hmac::<Sha256>::new_from_slice(&key).expect("HMAC takes a key of any length");
        mac.update(value.as_bytes());
        format!("{value}:{}", URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes()))
    }

    fn organizer_token(user_id: i64, sphere_id: i64, event_id: i64) -> String {
        token(&json!({ "user_id": user_id, "scope": "organizer", "sphere_id": sphere_id, "event_id": event_id }))
    }

    fn call(name: &str, arguments: &Value) -> Value {
        json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": { "name": name, "arguments": arguments },
        })
    }

    struct Events {
        ours: i64,
        foreign: i64,
    }

    async fn insert_event(sphere_id: i64, slug: &str) -> laravel::Result<i64> {
        let id = db::query!(
            "INSERT INTO event (name, slug, description, start_time, end_time, sphere_id, cover_image, logo,
                   auto_confirm_sessions, use_session_cover_placeholders, use_participants_label,
                   cover_image_original_name, logo_original_name, address, visibility)
             VALUES ({slug}, {slug}, '', '2030-05-01 08:00:00.000000', '2030-05-03 20:00:00.000000', {sphere_id},
                   '', '', 0, 0, 0, '', '', '', 'public')
             RETURNING id"
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    async fn insert_user(id: i64, superuser: bool) -> laravel::Result<()> {
        let name = format!("user{id}");
        db::query!(
            "INSERT INTO user (id, password, is_superuser, date_joined, email, is_active, is_staff, name, slug,
                   user_type, username, discord_username, avatar_url, claim_token, email_verified,
                   pending_email, age_band, privacy_revision, language, avatar_source, uploaded_avatar)
             VALUES ({id}, '', {superuser}, '2030-01-01 00:00:00.000000', '', 1, 0, {name},
                   {name}, 'active', {name}, '', '', '', 1, '', '', '', 'en', 'gravatar', '')"
        )
        .insert()
        .await?;
        Ok(())
    }

    /// Two spheres with an event each, a manager of the first, a superuser and a user who
    /// manages nothing.
    async fn seed() -> laravel::Result<Events> {
        db::default_connection()?.query(SCHEMA).unprepared().await?;
        db::query!(
            "INSERT INTO django_site (id, name, domain) VALUES (1, 'Panel', 'panel.test'), (2, 'Other', 'other.test');
             INSERT INTO sphere (id, name, site_id, allow_facilitator_session_edit, logo, logo_original_name,
                   encounters_policy, event_cover_buttons_at_bottom, visibility, parley_enabled,
                   parley_events_enabled, parley_organizers_enabled, require_session_space)
             VALUES (1, 'Panel', 1, 0, '', '', 'disabled', 0, 'public', 0, 0, 0, 0),
                    (2, 'Other', 2, 0, '', '', 'disabled', 0, 'public', 0, 0, 0, 0);"
        )
        .unprepared()
        .await?;
        insert_user(MANAGER, false).await?;
        insert_user(MAINTAINER, true).await?;
        insert_user(STRANGER, false).await?;
        db::query!("INSERT INTO sphere_managers (sphere_id, user_id, role) VALUES (1, {MANAGER}, 'manager')")
            .insert()
            .await?;
        Ok(Events {
            ours: insert_event(1, "ours").await?,
            foreign: insert_event(2, "theirs").await?,
        })
    }

    async fn insert_announcement(sphere_id: i64, title: &str) -> laravel::Result<i64> {
        let id = db::query!(
            "INSERT INTO announcement (title, content, is_published, creation_time, modification_time, sphere_id)
             VALUES ({title}, '', 0, '2030-01-01 00:00:00', '2030-01-01 00:00:00', {sphere_id})
             RETURNING id"
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    async fn title_of(id: i64) -> laravel::Result<Option<String>> {
        let conn = db::default_connection()?;
        conn.query("SELECT title FROM announcement WHERE id = ?")
            .bind(id)
            .scalar::<String>()
            .await
    }

    async fn insert_map(event_id: i64, name: &str) -> laravel::Result<i64> {
        let id = db::query!(
            "INSERT INTO event_map (name, creation_time, modification_time, event_id)
             VALUES ({name}, '2030-01-01 00:00:00', '2030-01-01 00:00:00', {event_id})
             RETURNING id"
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    async fn maps_with_id(id: i64) -> laravel::Result<Option<i64>> {
        let conn = db::default_connection()?;
        conn.query("SELECT COUNT(*) FROM event_map WHERE id = ?")
            .bind(id)
            .scalar::<i64>()
            .await
    }

    async fn insert_space(event_id: i64, name: &str) -> laravel::Result<i64> {
        let id = db::query!(
            r#"INSERT INTO space (name, slug, creation_time, modification_time, capacity, "order", event_id,
                   description, location, programme_order, parent_id)
               VALUES ({name}, {name}, '2030-01-01 00:00:00', '2030-01-01 00:00:00', NULL, 0, {event_id},
                   '', '', 0, NULL)
               RETURNING id"#
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    #[laravel::test(app = mcp_app)]
    async fn an_organizer_token_reaches_only_its_own_sphere(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let bearer = format!("Bearer {}", organizer_token(MANAGER, 1, events.ours));

        app.post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(call("get_event", &json!({ "slug": "ours" })))
            .await
            .assert_ok()
            .assert_json_path("result.isError", false);
        app.post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(call("get_event", &json!({ "slug": "theirs" })))
            .await
            .assert_json_path("result.isError", true)
            .assert_json_path("result.content.0.text", "Resource not found");
        for tool in [
            "list_spaces",
            "list_time_slots",
            "list_tracks",
            "list_proposal_categories",
            "list_personal_data_fields",
            "list_sessions",
            "list_facilitators",
            "list_maps",
        ] {
            app.post("/mcp/organizer/")
                .header("Authorization", &bearer)
                .json(call(tool, &json!({ "event_id": events.foreign })))
                .await
                .assert_json_path("result.isError", true)
                .assert_json_path("result.content.0.text", "Resource not found");
        }
        Ok(())
    }

    #[laravel::test(app = mcp_app)]
    async fn a_token_that_no_longer_stands_is_refused(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let ping = json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" });
        for stale in [
            organizer_token(STRANGER, 1, events.ours),
            organizer_token(MANAGER, 1, events.foreign),
            organizer_token(MANAGER, 2, events.foreign),
            token(&json!({ "user_id": MAINTAINER })),
        ] {
            app.post("/mcp/organizer/")
                .header("Authorization", format!("Bearer {stale}"))
                .json(&ping)
                .await
                .assert_status(401)
                .assert_header_contains(
                    "www-authenticate",
                    "/.well-known/oauth-protected-resource/mcp/organizer",
                );
        }
        app.post("/mcp/")
            .header(
                "Authorization",
                format!("Bearer {}", token(&json!({ "user_id": MANAGER }))),
            )
            .json(&ping)
            .await
            .assert_status(401);
        Ok(())
    }

    #[laravel::test(app = mcp_app)]
    async fn a_maintainer_touches_an_announcement_only_through_its_sphere(app: Application) -> laravel::Result<()> {
        seed().await?;
        let theirs = insert_announcement(2, "Theirs").await?;
        let bearer = format!("Bearer {}", token(&json!({ "user_id": MAINTAINER })));

        app.post("/mcp/")
            .header("Authorization", &bearer)
            .json(call(
                "update_announcement",
                &json!({ "sphere_id": 1, "announcement_id": theirs, "title": "Hijacked", "content": "" }),
            ))
            .await
            .assert_json_path("result.isError", true)
            .assert_json_path("result.content.0.text", "Resource not found");
        app.post("/mcp/")
            .header("Authorization", &bearer)
            .json(call(
                "delete_announcement",
                &json!({ "sphere_id": 1, "announcement_id": theirs }),
            ))
            .await
            .assert_json_path("result.isError", true);
        assert_eq!(
            title_of(theirs).await?.as_deref(),
            Some("Theirs"),
            "the other sphere's announcement is untouched"
        );

        app.post("/mcp/")
            .header("Authorization", &bearer)
            .json(call(
                "delete_announcement",
                &json!({ "sphere_id": 2, "announcement_id": theirs }),
            ))
            .await
            .assert_json_path("result.isError", false);
        assert_eq!(title_of(theirs).await?, None, "its own sphere deletes it");
        Ok(())
    }

    #[laravel::test(app = mcp_app)]
    async fn a_maintainer_reaches_an_event_only_through_its_sphere(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let bearer = format!("Bearer {}", token(&json!({ "user_id": MAINTAINER })));

        app.post("/mcp/")
            .header("Authorization", &bearer)
            .json(call(
                "list_spaces",
                &json!({ "sphere_id": 1, "event_id": events.foreign }),
            ))
            .await
            .assert_json_path("result.isError", true)
            .assert_json_path("result.content.0.text", "Resource not found");
        app.post("/mcp/")
            .header("Authorization", &bearer)
            .json(call(
                "get_current_event",
                &json!({ "sphere_id": 1, "event_id": events.foreign }),
            ))
            .await
            .assert_json_path("result.isError", true);
        app.post("/mcp/")
            .header("Authorization", &bearer)
            .json(call(
                "get_current_event",
                &json!({ "sphere_id": 2, "event_id": events.foreign }),
            ))
            .await
            .assert_json_path("result.isError", false);
        Ok(())
    }

    #[laravel::test(app = mcp_app)]
    async fn an_organizer_deletes_only_its_own_events_map(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let ours = insert_map(events.ours, "Hall plan").await?;
        let theirs = insert_map(events.foreign, "Their plan").await?;
        let bearer = format!("Bearer {}", organizer_token(MANAGER, 1, events.ours));

        app.post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(call("delete_map", &json!({ "map_id": theirs })))
            .await
            .assert_json_path("result.isError", true)
            .assert_json_path(
                "result.content.0.text",
                format!("No map {theirs} in this token's event"),
            );
        assert_eq!(
            maps_with_id(theirs).await?,
            Some(1),
            "the other sphere's map is still there"
        );

        app.post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(call("delete_map", &json!({ "map_id": ours })))
            .await
            .assert_json_path("result.isError", false)
            .assert_json_path(
                "result.content.0.text",
                format!("{{\n  \"deleted\": {ours},\n  \"name\": \"Hall plan\"\n}}"),
            );
        assert_eq!(maps_with_id(ours).await?, Some(0), "its own map is gone");
        Ok(())
    }

    #[laravel::test(app = mcp_app)]
    async fn a_map_draws_only_its_own_events_spaces(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let map = insert_map(events.ours, "Hall plan").await?;
        let hall = insert_space(events.ours, "hall").await?;
        let annex = insert_space(events.foreign, "annex").await?;
        let bearer = format!("Bearer {}", organizer_token(MANAGER, 1, events.ours));

        app.post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(call(
                "set_map_spaces",
                &json!({ "map_id": map, "space_ids": [hall, annex] }),
            ))
            .await
            .assert_json_path("result.isError", true)
            .assert_json_path("result.content.0.text", "A space id does not belong to this event");
        let drawn = || async {
            let conn = db::default_connection()?;
            conn.query("SELECT COUNT(*) FROM event_map_spaces WHERE eventmap_id = ?")
                .bind(map)
                .scalar::<i64>()
                .await
        };
        assert_eq!(drawn().await?, Some(0), "a refused set writes nothing");

        app.post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(call(
                "set_map_spaces",
                &json!({ "map_id": map, "space_ids": [hall, hall] }),
            ))
            .await
            .assert_json_path("result.isError", false)
            .assert_json_path_where("result.content.0.text", |text: String| {
                serde_json::from_str::<Value>(&text).is_ok_and(|item| item["space_pks"] == json!([hall]))
            });
        assert_eq!(drawn().await?, Some(1));
        Ok(())
    }

    const CLIENT: &str = "https://client.example/oauth/client.json";
    const REDIRECT: &str = "http://127.0.0.1:3000/callback";
    const VERIFIER: &str = "a-verifier-of-at-least-forty-three-characters-0123";

    /// A code as `put_code` stores it, in Django's cache table: under its digest, as JSON.
    async fn store_code(code: &str, expires: &str) -> laravel::Result<()> {
        let digest: String = Sha256::digest(code.as_bytes())
            .iter()
            .flat_map(|byte| [byte >> 4, byte & 0x0f])
            .filter_map(|nibble| char::from_digit(u32::from(nibble), 16))
            .collect();
        let key = format!("laravel-rust:mcp-oauth-code:{digest}");
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(VERIFIER.as_bytes()));
        let value = json!({
            "client_id": CLIENT, "redirect_uri": REDIRECT, "code_challenge": challenge,
            "user_id": MANAGER, "target": [1, 1],
        })
        .to_string();
        db::query!(
            r#"CREATE TABLE IF NOT EXISTS "cache_table" ("cache_key" varchar(255) NOT NULL PRIMARY KEY,
                   "value" text NOT NULL, "expires" datetime NOT NULL)"#
        )
        .unprepared()
        .await?;
        db::query!("INSERT INTO cache_table (cache_key, value, expires) VALUES ({key}, {value}, {expires})")
            .insert()
            .await?;
        Ok(())
    }

    fn redeem(code: &str) -> [(&'static str, String); 5] {
        [
            ("grant_type", "authorization_code".to_owned()),
            ("code", code.to_owned()),
            ("client_id", CLIENT.to_owned()),
            ("redirect_uri", REDIRECT.to_owned()),
            ("code_verifier", VERIFIER.to_owned()),
        ]
    }

    #[laravel::test(app = mcp_app)]
    async fn an_authorization_code_redeems_once_and_only_before_it_lapses(app: Application) -> laravel::Result<()> {
        seed().await?;
        store_code("fresh-code", "2999-01-01 00:00:00.000000").await?;
        store_code("lapsed-code", "2000-01-01 00:00:00.000000").await?;

        app.post("/mcp/oauth/token/")
            .form(redeem("fresh-code"))
            .await
            .assert_ok()
            .assert_json_path("token_type", "Bearer");
        app.post("/mcp/oauth/token/")
            .form(redeem("fresh-code"))
            .await
            .assert_status(400)
            .assert_json_path("error", "invalid_grant");
        app.post("/mcp/oauth/token/")
            .form(redeem("lapsed-code"))
            .await
            .assert_status(400)
            .assert_json_path("error", "invalid_grant");
        Ok(())
    }

    async fn space_count(event_id: i64) -> laravel::Result<Option<i64>> {
        let conn = db::default_connection()?;
        conn.query("SELECT COUNT(*) FROM space WHERE event_id = ?")
            .bind(event_id)
            .scalar::<i64>()
            .await
    }

    #[laravel::test(app = mcp_app)]
    async fn space_writes_stay_in_the_token_event(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let hall = insert_space(events.ours, "hall").await?;
        let annex = insert_space(events.foreign, "annex").await?;
        let bearer = format!("Bearer {}", organizer_token(MANAGER, 1, events.ours));
        let not_found = |name: &str, arguments: Value| {
            app.post("/mcp/organizer/")
                .header("Authorization", &bearer)
                .json(call(name, &arguments))
        };

        not_found("create_space", json!({ "name": "Nested", "parent_id": annex }))
            .await
            .assert_json_path("result.content.0.text", "Resource not found");
        not_found("update_space", json!({ "pk": annex, "name": "Taken" }))
            .await
            .assert_json_path("result.content.0.text", "Resource not found");
        not_found("update_space", json!({ "pk": hall, "parent_id": annex }))
            .await
            .assert_json_path("result.content.0.text", "Resource not found");
        assert_eq!(
            space_count(events.ours).await?,
            Some(1),
            "nothing is created in our event"
        );
        assert_eq!(
            space_count(events.foreign).await?,
            Some(1),
            "nothing is created in theirs"
        );
        let conn = db::default_connection()?;
        let name = conn
            .query("SELECT name FROM space WHERE id = ?")
            .bind(annex)
            .scalar::<String>()
            .await?;
        assert_eq!(name.as_deref(), Some("annex"), "their space keeps its name");

        app.post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(call("create_space", &json!({ "name": "Annex", "parent_id": hall })))
            .await
            .assert_json_path_where("result.content.0.text", |text: String| {
                serde_json::from_str::<Value>(&text).is_ok_and(|space| space["parent_id"] == json!(hall))
            });
        Ok(())
    }

    #[laravel::test(app = mcp_app)]
    async fn a_time_slot_lands_only_in_the_named_event(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let bearer = format!("Bearer {}", token(&json!({ "user_id": MAINTAINER })));
        let window = |event_id: i64| {
            json!({
                "sphere_id": 1, "event_id": event_id,
                "start_time": "2030-05-01T10:00:00Z", "end_time": "2030-05-01T12:00:00+02:00",
            })
        };

        app.post("/mcp/")
            .header("Authorization", &bearer)
            .json(call("create_time_slot", &window(events.foreign)))
            .await
            .assert_json_path("result.content.0.text", "Resource not found");
        let conn = db::default_connection()?;
        let slots = conn.query("SELECT COUNT(*) FROM time_slot").scalar::<i64>().await?;
        assert_eq!(slots, Some(0), "another sphere's event gets no window");

        app.post("/mcp/")
            .header("Authorization", &bearer)
            .json(call("create_time_slot", &window(events.ours)))
            .await
            .assert_json_path("result.isError", true)
            .assert_json_path("result.content.0.text", "start_not_before_end");
        Ok(())
    }

    #[laravel::test(app = mcp_app)]
    async fn a_category_lands_only_in_the_named_event(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let bearer = format!("Bearer {}", token(&json!({ "user_id": MAINTAINER })));

        app.post("/mcp/")
            .header("Authorization", &bearer)
            .json(call(
                "create_proposal_category",
                &json!({ "sphere_id": 1, "event_id": events.foreign, "name": "RPG" }),
            ))
            .await
            .assert_json_path("result.content.0.text", "Resource not found");
        let conn = db::default_connection()?;
        let made = conn
            .query("SELECT COUNT(*) FROM proposal_category")
            .scalar::<i64>()
            .await?;
        assert_eq!(made, Some(0), "another sphere's event gets no category");

        app.post("/mcp/")
            .header("Authorization", &bearer)
            .json(call(
                "create_proposal_category",
                &json!({ "sphere_id": 2, "event_id": events.foreign, "name": " RPG " }),
            ))
            .await
            .assert_json_path_where("result.content.0.text", |text: String| {
                serde_json::from_str::<Value>(&text).is_ok_and(|category| category["slug"] == json!("rpg"))
            });
        Ok(())
    }

    #[laravel::test(app = mcp_app)]
    async fn a_facilitator_is_found_or_made_only_in_the_named_event(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let bearer = format!("Bearer {}", token(&json!({ "user_id": MAINTAINER })));
        let named = |event_id: i64, sphere_id: i64| json!({ "sphere_id": sphere_id, "event_id": event_id, "display_name": "Ala" });

        app.post("/mcp/")
            .header("Authorization", &bearer)
            .json(call("find_or_create_facilitator", &named(events.foreign, 1)))
            .await
            .assert_json_path("result.content.0.text", "Resource not found");
        let conn = db::default_connection()?;
        let made = conn.query("SELECT COUNT(*) FROM facilitator").scalar::<i64>().await?;
        assert_eq!(made, Some(0), "another sphere's event gets no facilitator");

        for _ in 0..2 {
            app.post("/mcp/")
                .header("Authorization", &bearer)
                .json(call("find_or_create_facilitator", &named(events.ours, 1)))
                .await
                .assert_json_path("result.isError", false);
        }
        let kept = conn.query("SELECT COUNT(*) FROM facilitator").scalar::<i64>().await?;
        assert_eq!(kept, Some(1), "a repeated name finds the first one");
        Ok(())
    }

    #[laravel::test(app = mcp_app)]
    async fn a_track_takes_only_the_events_spaces_and_the_spheres_managers(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let hall = insert_space(events.ours, "hall").await?;
        let annex = insert_space(events.foreign, "annex").await?;
        let bearer = format!("Bearer {}", organizer_token(MANAGER, 1, events.ours));
        let refused = "space_ids must belong to this event and manager_ids to its sphere";

        for arguments in [
            json!({ "name": "Blok", "space_ids": [hall, annex] }),
            json!({ "name": "Blok", "manager_ids": [STRANGER] }),
        ] {
            app.post("/mcp/organizer/")
                .header("Authorization", &bearer)
                .json(call("create_track", &arguments))
                .await
                .assert_json_path("result.content.0.text", refused);
        }
        let conn = db::default_connection()?;
        let made = conn.query("SELECT COUNT(*) FROM track").scalar::<i64>().await?;
        assert_eq!(made, Some(0), "a refused selection writes no track");

        app.post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(call(
                "create_track",
                &json!({ "name": "Blok", "space_ids": [hall], "manager_ids": [MANAGER] }),
            ))
            .await
            .assert_json_path("result.isError", false);
        let drawn = conn.query("SELECT COUNT(*) FROM track_spaces").scalar::<i64>().await?;
        assert_eq!(drawn, Some(1));
        Ok(())
    }
}
