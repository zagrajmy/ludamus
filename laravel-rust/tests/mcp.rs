//! What the MCP endpoints let a token reach. Organizer tokens bind one sphere, with the
//! event either fixed in the token or selected per call. Maintainers name the sphere too.
//!
//! The database is built from `tests/fixtures/schema.sql`, as in `tests/panel_writes.rs`.
//! Tokens are signed here exactly as Django's `signing.dumps` signs them.

#[cfg(test)]
mod support;

#[cfg(test)]
mod mcp {
    use std::time::{SystemTime, UNIX_EPOCH};

    use base64::Engine;
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use hmac::{Hmac, KeyInit, Mac};
    use laravel::db;
    use laravel::testing::prelude::*;
    use laravel::time::ToSpan;
    use serde_json::{Value, json};
    use sha2::{Digest, Sha256};

    const SECRET: &str = "mcp-scope-test-secret";
    const HOST: &str = "panel.test";
    const MANAGER: i64 = 1;
    const MAINTAINER: i64 = 2;
    const STRANGER: i64 = 3;

    fn mcp_app() -> Application {
        let database = crate::support::database("mcp", "");
        let app = app::configure()
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs([
                ("APP_URL", format!("http://{HOST}")),
                ("DB_CONNECTION", database.connection),
                ("DATABASE_URL", database.url),
                ("MAIL_FILE_DIR", database.mail_dir),
                ("DJANGO_SECRET_KEY", SECRET.to_owned()),
                ("STRIPE_SECRET_KEY", "sk_test_fake".to_owned()),
                ("INERTIA_SSR", "false".to_owned()),
                ("LOG_LEVEL", "error".to_owned()),
                ("SESSION_COOKIE", APP_SESSION.to_owned()),
            ])
            .create();
        crate::support::remember(app)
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

    fn sphere_organizer_token(user_id: i64, sphere_id: i64) -> String {
        token(&json!({ "user_id": user_id, "scope": "sphere_organizer", "sphere_id": sphere_id }))
    }

    fn call(name: &str, arguments: &Value) -> Value {
        json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": { "name": name, "arguments": arguments },
        })
    }

    /// The arguments of a `hard_delete` that names its row back.
    fn hard(model: &str, sphere_id: Option<i64>, pk: &impl serde::Serialize) -> Value {
        let pk = json!(pk);
        let mut arguments = json!({ "model": model, "pk": pk, "confirm": format!("{model} {pk}") });
        if let Some(sphere_id) = sphere_id {
            arguments["sphere_id"] = json!(sphere_id);
        }
        arguments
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
                   '', '', FALSE, FALSE, FALSE, '', '', '', 'public')
             RETURNING id"
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    async fn insert_user(id: i64, superuser: bool) -> laravel::Result<()> {
        let name = format!("user{id}");
        db::query!(
            "INSERT INTO \"user\" (id, password, is_superuser, date_joined, email, is_active, is_staff, name, slug,
                   user_type, username, discord_username, avatar_url, claim_token, email_verified,
                   pending_email, age_band, privacy_revision, language, avatar_source, uploaded_avatar)
             VALUES ({id}, '', {superuser}, '2030-01-01 00:00:00.000000', '', TRUE, FALSE, {name},
                   {name}, 'active', {name}, '', '', '', TRUE, '', '', '00000000000000000000000000000000', 'en', 'gravatar', '')"
        )
        .insert()
        .await?;
        Ok(())
    }

    /// Two spheres with an event each, a manager of the first, a superuser and a user who
    /// manages nothing.
    async fn seed() -> laravel::Result<Events> {
        crate::support::build_schema().await?;
        db::query!(
            "INSERT INTO django_site (name, domain) VALUES ('Panel', 'panel.test'), ('Other', 'other.test');
             INSERT INTO sphere (id, name, site_id, allow_facilitator_session_edit, logo, logo_original_name,
                   encounters_policy, event_cover_buttons_at_bottom, visibility, parley_enabled,
                   parley_events_enabled, parley_organizers_enabled, require_session_space)
             VALUES (1, 'Panel', 1, FALSE, '', '', 'disabled', FALSE, 'public', FALSE, FALSE, FALSE, FALSE),
                    (2, 'Other', 2, FALSE, '', '', 'disabled', FALSE, 'public', FALSE, FALSE, FALSE, FALSE);"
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
             VALUES ({title}, '', FALSE, '2030-01-01 00:00:00', '2030-01-01 00:00:00', {sphere_id})
             RETURNING id"
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    async fn title_of(id: i64) -> laravel::Result<Option<String>> {
        let conn = db::default_connection()?;
        conn.query("SELECT title FROM announcement WHERE id = $1")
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
        conn.query("SELECT COUNT(*) FROM event_map WHERE id = $1")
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
        // A NUL character, which no Postgres column keeps, is left out of what a tool is asked.
        app.post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(call("get_event", &json!({ "slug": "ou\0rs" })))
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
    async fn sphere_organizer_requires_an_explicit_grant_and_current_access(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let ping = json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" });
        let request = |host: &str, signed: &str| {
            app.post("/mcp/organizer/")
                .header("Host", host)
                .header("Authorization", format!("Bearer {signed}"))
                .json(&ping)
        };
        let manager = sphere_organizer_token(MANAGER, 1);
        let superuser = sphere_organizer_token(MAINTAINER, 1);
        request(HOST, &manager).await.assert_ok();
        request(HOST, &superuser).await.assert_ok();
        request("other.test", &superuser).await.assert_status(401);
        request("other.test", &organizer_token(MANAGER, 1, events.ours))
            .await
            .assert_status(401);
        app.post("/mcp/")
            .header("Authorization", format!("Bearer {superuser}"))
            .json(&ping)
            .await
            .assert_status(401);
        for refused in [
            sphere_organizer_token(STRANGER, 1),
            token(&json!({ "scope": "organizer", "user_id": MANAGER, "sphere_id": 1 })),
            token(&json!({ "scope": "sphere_organizer", "user_id": MANAGER })),
            token(&json!({ "scope": "sphere_organizer", "user_id": MANAGER, "sphere_id": 1, "event_id": null })),
            token(&json!({ "scope": "sphere_organizer", "user_id": MANAGER, "sphere_id": 1, "event_id": events.ours })),
        ] {
            request(HOST, &refused).await.assert_status(401);
        }
        db::query!("DELETE FROM sphere_managers WHERE user_id = {MANAGER}")
            .delete()
            .await?;
        db::query!("UPDATE \"user\" SET is_active = FALSE WHERE id = {MAINTAINER}")
            .update()
            .await?;
        request(HOST, &manager).await.assert_status(401);
        request(HOST, &superuser).await.assert_status(401);
        Ok(())
    }

    #[laravel::test(app = mcp_app)]
    async fn sphere_organizer_lists_only_organizer_tools_with_explicit_events(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let bearer = format!("Bearer {}", sphere_organizer_token(MAINTAINER, 1));
        let list = |authorization: &str| {
            app.post("/mcp/organizer/")
                .header("Authorization", authorization)
                .json(json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }))
        };
        let legacy = list(&format!("Bearer {}", organizer_token(MANAGER, 1, events.ours)))
            .await
            .json();
        let listed = list(&bearer).await.json();
        let tools = listed["result"]["tools"].as_array().expect("organizer catalog");
        let original = legacy["result"]["tools"].as_array().expect("event catalog");
        assert_eq!(
            tools.iter().map(|tool| &tool["name"]).collect::<Vec<_>>(),
            original
                .iter()
                .map(|tool| &tool["name"])
                .filter(|name| *name != "get_current_event")
                .collect::<Vec<_>>()
        );
        for tool in tools {
            let schema = &tool["inputSchema"];
            assert!(schema["properties"].get("sphere_id").is_none(), "{tool}");
            if matches!(
                tool["name"].as_str(),
                Some("update_event" | "create_space" | "get_konwencik_settings" | "list_spaces")
            ) {
                assert_eq!(schema["properties"]["event_id"]["type"], "integer");
                assert!(
                    schema["required"]
                        .as_array()
                        .is_some_and(|keys| keys.contains(&json!("event_id"))),
                    "{tool}"
                );
            }
        }
        for name in ["get_current_event", "list_spheres", "set_user_staff", "hard_delete"] {
            app.post("/mcp/organizer/")
                .header("Authorization", &bearer)
                .json(call(name, &json!({})))
                .await
                .assert_json_path("error.code", -32602);
        }
        Ok(())
    }

    #[laravel::test(app = mcp_app)]
    async fn sphere_organizer_selects_an_event_per_call_but_legacy_tokens_stay_bound(
        app: Application,
    ) -> laravel::Result<()> {
        let events = seed().await?;
        let second = insert_event(1, "second").await?;
        let bearer = format!("Bearer {}", sphere_organizer_token(MANAGER, 1));
        let legacy = format!("Bearer {}", organizer_token(MANAGER, 1, events.ours));
        let tool = |authorization: &str, name: &str, args: Value| {
            app.post("/mcp/organizer/")
                .header("Authorization", authorization)
                .json(call(name, &args))
        };
        tool(&bearer, "get_sphere", json!({}))
            .await
            .assert_json_path("result.isError", false);
        for (event_id, name) in [(events.ours, "First"), (second, "Second")] {
            tool(&bearer, "update_event", json!({ "event_id": event_id, "name": name }))
                .await
                .assert_json_path("result.isError", false);
        }
        assert_eq!(event_name(events.ours).await?.as_deref(), Some("First|"));
        assert_eq!(event_name(second).await?.as_deref(), Some("Second|"));
        tool(&bearer, "create_space", json!({ "event_id": second, "name": "Hall" }))
            .await
            .assert_json_path("result.isError", false);
        assert_eq!(space_count(second).await?, Some(1));
        assert_eq!(space_count(events.ours).await?, Some(0));
        let spaces = outcome(&tool(&legacy, "list_spaces", json!({ "event_id": second })).await.json());
        assert_eq!(spaces[0]["name"], "Hall");
        for args in [
            json!({ "event_id": second, "name": "Taken" }),
            json!({ "sphere_id": 2, "name": "Taken" }),
        ] {
            for write in ["update_event", "create_space"] {
                tool(&legacy, write, args.clone())
                    .await
                    .assert_json_path("result.isError", true);
            }
        }
        assert_eq!(space_count(events.ours).await?, Some(0));
        assert_eq!(space_count(second).await?, Some(1));
        let current = outcome(&tool(&legacy, "get_current_event", json!({})).await.json());
        assert_eq!(current["name"], "First");
        assert_eq!(event_name(second).await?.as_deref(), Some("Second|"));
        Ok(())
    }

    #[laravel::test(app = mcp_app)]
    async fn sphere_organizer_rejects_bad_targets_before_writing(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let deleted = insert_event(1, "deleted").await?;
        db::query!("UPDATE event SET deleted_at = '2030-02-01 00:00:00.000000' WHERE id = {deleted}")
            .update()
            .await?;
        let bearer = format!("Bearer {}", sphere_organizer_token(MANAGER, 1));
        let tool = |name: &str, args: Value| {
            app.post("/mcp/organizer/")
                .header("Authorization", &bearer)
                .json(call(name, &args))
        };
        tool("update_event", json!({ "name": "Taken" }))
            .await
            .assert_json_path("result.content.0.text", "Invalid arguments: event_id: Field required");
        for invalid in [json!(true), json!("1"), json!(null), json!(0), json!(-1)] {
            tool("update_event", json!({ "event_id": invalid, "name": "Taken" }))
                .await
                .assert_json_path("result.isError", true);
        }
        for event_id in [events.foreign, deleted, 99999] {
            tool(
                "update_event",
                json!({ "event_id": event_id, "name": "Taken", "parley_enabled": false }),
            )
            .await
            .assert_json_path("result.content.0.text", "Resource not found");
            tool("create_space", json!({ "event_id": event_id, "name": "Taken" }))
                .await
                .assert_json_path("result.content.0.text", "Resource not found");
            assert_eq!(space_count(event_id).await?, Some(0));
        }
        for event_id in [events.ours, events.foreign] {
            tool(
                "update_event",
                json!({ "sphere_id": 2, "event_id": event_id, "name": "Taken" }),
            )
            .await
            .assert_json_path("result.isError", true);
        }
        for args in [
            json!({ "sphere_id": 2, "visibility": "unlisted" }),
            json!({ "event_id": events.ours, "visibility": "unlisted" }),
        ] {
            tool("update_sphere_settings", args)
                .await
                .assert_json_path("result.isError", true);
        }
        assert_eq!(sphere_state(1).await?.as_deref(), Some("public||0"));
        assert_eq!(sphere_state(2).await?.as_deref(), Some("public||0"));
        assert_eq!(event_name(events.ours).await?.as_deref(), Some("ours|"));
        assert_eq!(event_name(events.foreign).await?.as_deref(), Some("theirs|"));
        assert_eq!(event_name(deleted).await?.as_deref(), Some("deleted|"));
        assert_eq!(count("SELECT COUNT(*) FROM rust_job WHERE $1 = 1", 1).await?, 0);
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
                format!("No map {theirs} in the selected event"),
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
            conn.query("SELECT COUNT(*) FROM event_map_spaces WHERE eventmap_id = $1")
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
    const HOST_ORIGIN: &str = "http://panel.test";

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
                   "value" text NOT NULL, "expires" timestamp with time zone NOT NULL)"#
        )
        .unprepared()
        .await?;
        // NOTE: a literal, which either database reads as a time; a text parameter is no time to Postgres.
        let sql = format!("INSERT INTO cache_table (cache_key, value, expires) VALUES ($1, $2, '{expires}')");
        db::default_connection()?
            .query(db::sqlx::AssertSqlSafe(sql))
            .bind(key)
            .bind(value)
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
        conn.query("SELECT COUNT(*) FROM space WHERE event_id = $1")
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
            .query("SELECT name FROM space WHERE id = $1")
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

    // The whole OAuth flow, as a client and a browser walk it. What can go wrong, and the test
    // that shows it does not:
    // - a code redeemed with another verifier than the challenge's: `the_full_flow_...`
    // - a code redeemed twice: `the_full_flow_...`
    // - a code redeemed after its 60 seconds: `a_code_lapses_after_a_minute`
    // - a code redeemed for another redirect address than it was issued to:
    //   `a_code_redeems_only_for_its_own_client_and_redirect`
    // - a code redeemed by another client: `a_code_redeems_only_for_its_own_client_and_redirect`
    // - a user who is not a superuser granting the maintainer tier:
    //   `only_a_superuser_grants_the_maintainer_endpoint`
    // - an organizer grant naming another sphere's event, or granted on a sphere the user does
    //   not manage: `an_organizer_grant_stays_in_the_managers_sphere`
    // - a consent posted for a request the browser never saw: `a_decision_needs_the_request_it_answers`
    // - the client's document naming another client or not listing the redirect address:
    //   `a_client_whose_document_disowns_it_gets_no_consent_page`

    /// The cookie of the session the consent page keeps its pending request in.
    const APP_SESSION: &str = "app_session";
    const DOCUMENT_URL: &str = "https://93.184.215.14/oauth/client.json";
    const PASSWORD: &str = "";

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

    /// A Django session row that signs `user_id` in, and its key for the `sessionid` cookie.
    async fn sign_in(user_id: i64) -> laravel::Result<String> {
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
        let data = format!("{value}:{signature}");
        let key = format!("session-of-user-{user_id}");
        db::query!(
            "INSERT INTO django_session (session_key, session_data, expire_date)
             VALUES ({key}, {data}, '2999-01-01 00:00:00.000000')"
        )
        .insert()
        .await?;
        Ok(key)
    }

    fn client_document() -> Value {
        json!({
            "client_id": DOCUMENT_URL,
            "client_name": "Test client",
            "redirect_uris": [REDIRECT],
            "token_endpoint_auth_method": "none",
        })
    }

    fn authorize_url(resource: &str) -> String {
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(VERIFIER.as_bytes()));
        let query = [
            ("response_type", "code"),
            ("client_id", DOCUMENT_URL),
            ("redirect_uri", REDIRECT),
            ("code_challenge", challenge.as_str()),
            ("code_challenge_method", "S256"),
            ("state", "client-state"),
            ("resource", resource),
        ]
        .iter()
        .map(|(key, value)| format!("{key}={}", percent(value)))
        .collect::<Vec<_>>()
        .join("&");
        format!("/mcp/oauth/authorize/?{query}")
    }

    fn percent(value: &str) -> String {
        value
            .bytes()
            .map(|byte| match byte {
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'_' | b'.' | b'-' | b'~' => char::from(byte).to_string(),
                _ => format!("%{byte:02X}"),
            })
            .collect()
    }

    /// The query parameters of the address the server sent the browser back to.
    fn returned(location: &str) -> Vec<(String, String)> {
        let query = location
            .strip_prefix(REDIRECT)
            .and_then(|rest| rest.strip_prefix('?'))
            .unwrap_or_else(|| panic!("not back at the client: {location}"));
        query
            .split('&')
            .filter_map(|pair| pair.split_once('='))
            .map(|(key, value)| (key.to_owned(), unquote(value)))
            .collect()
    }

    /// Python's `unquote_plus`, for the ASCII values these redirects carry.
    fn unquote(value: &str) -> String {
        let bytes = value.as_bytes();
        let mut out = Vec::with_capacity(bytes.len());
        let mut at = 0;
        while let Some(&byte) = bytes.get(at) {
            let escaped = bytes
                .get(at.saturating_add(1)..at.saturating_add(3))
                .and_then(|hex| u8::from_str_radix(std::str::from_utf8(hex).ok()?, 16).ok());
            match (byte, escaped) {
                (b'%', Some(decoded)) => {
                    out.push(decoded);
                    at = at.saturating_add(3);
                }
                (b'+', _) => {
                    out.push(b' ');
                    at = at.saturating_add(1);
                }
                _ => {
                    out.push(byte);
                    at = at.saturating_add(1);
                }
            }
        }
        String::from_utf8_lossy(&out).into_owned()
    }

    fn param(params: &[(String, String)], name: &str) -> Option<String> {
        params
            .iter()
            .find(|(key, _)| key == name)
            .map(|(_, value)| value.clone())
    }

    /// A consent page the signed-in browser opened: the request's id, and the session cookie
    /// it waits in.
    struct Consent {
        pending: String,
        cookie: String,
    }

    async fn consent_page(app: &Application, session: &str, resource: &str, status: u16) -> Consent {
        let response = app.get(authorize_url(resource)).cookie("sessionid", session).await;
        response.assert_status(status);
        Consent {
            pending: response
                .assert_inertia()
                .prop("consent.pending")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned(),
            cookie: response.cookie(APP_SESSION).unwrap_or_default(),
        }
    }

    /// Approves the pending request, and returns where the browser was sent.
    async fn approve(app: &Application, session: &str, consent: &Consent, event: Option<i64>) -> String {
        let event = event.map_or_else(String::new, |event| event.to_string());
        let response = app
            .post("/mcp/oauth/authorize/")
            .cookie("sessionid", session)
            .cookie(APP_SESSION, &consent.cookie)
            .form([
                ("pending", consent.pending.as_str()),
                ("decision", "approve"),
                ("event", event.as_str()),
            ])
            .await;
        response.assert_status(302);
        response.header("location").unwrap_or_default().to_owned()
    }

    /// How many authorization codes wait in the cache table.
    async fn stored_codes() -> laravel::Result<Option<i64>> {
        db::query!(
            r#"CREATE TABLE IF NOT EXISTS "cache_table" ("cache_key" varchar(255) NOT NULL PRIMARY KEY,
                   "value" text NOT NULL, "expires" timestamp with time zone NOT NULL)"#
        )
        .unprepared()
        .await?;
        db::default_connection()?
            .query("SELECT COUNT(*) FROM cache_table WHERE cache_key LIKE 'laravel-rust:mcp-oauth-code:%'")
            .scalar::<i64>()
            .await
    }

    /// A code the manager's browser was given for an organizer grant on `event`.
    async fn granted_code(app: &Application, session: &str, event: Option<i64>) -> String {
        let consent = consent_page(app, session, &format!("{HOST_ORIGIN}/mcp/organizer/"), 200).await;
        param(&returned(&approve(app, session, &consent, event).await), "code").unwrap_or_default()
    }

    fn exchange(code: &str, verifier: &str, redirect: &str) -> [(&'static str, String); 5] {
        [
            ("grant_type", "authorization_code".to_owned()),
            ("code", code.to_owned()),
            ("client_id", DOCUMENT_URL.to_owned()),
            ("redirect_uri", redirect.to_owned()),
            ("code_verifier", verifier.to_owned()),
        ]
    }

    #[laravel::test(app = mcp_app)]
    async fn the_full_flow_ends_in_a_token_that_calls_tools(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let session = sign_in(MANAGER).await?;
        let http = laravel::http::client::fake()
            .with(DOCUMENT_URL, client_document())
            .prevent_stray_requests();

        let resource = app
            .get("/.well-known/oauth-protected-resource/mcp/organizer/")
            .header("Host", HOST)
            .await
            .assert_ok()
            .json();
        assert_eq!(resource["resource"], format!("http://{HOST}/mcp/organizer/"));
        let issuer = resource["authorization_servers"][0]
            .as_str()
            .unwrap_or_default()
            .to_owned();
        let server = app
            .get("/.well-known/oauth-authorization-server")
            .header("Host", HOST)
            .await
            .assert_ok()
            .json();
        assert_eq!(server["issuer"], issuer);
        assert_eq!(server["code_challenge_methods_supported"], json!(["S256"]));
        assert_eq!(server["client_id_metadata_document_supported"], true);

        let pending = consent_page(&app, &session, &format!("{issuer}/mcp/organizer/"), 200).await;
        http.assert_sent(|request| request.url() == DOCUMENT_URL);
        let location = approve(&app, &session, &pending, Some(events.ours)).await;
        let params = returned(&location);
        assert_eq!(param(&params, "state").as_deref(), Some("client-state"));
        assert_eq!(param(&params, "iss"), Some(issuer));
        let code = param(&params, "code").unwrap_or_default();

        app.post("/mcp/oauth/token/")
            .form(exchange(&code, &"x".repeat(43), REDIRECT))
            .await
            .assert_status(400)
            .assert_json_path("error", "invalid_grant");
        let fresh = granted_code(&app, &session, Some(events.ours)).await;
        let granted = app
            .post("/mcp/oauth/token/")
            .form(exchange(&fresh, VERIFIER, REDIRECT))
            .await
            .assert_ok()
            .json();
        let access = granted["access_token"].as_str().unwrap_or_default().to_owned();
        app.post("/mcp/oauth/token/")
            .form(exchange(&fresh, VERIFIER, REDIRECT))
            .await
            .assert_status(400)
            .assert_json_path("error", "invalid_grant");

        let bearer = format!("Bearer {access}");
        app.post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(call("get_current_event", &json!({})))
            .await
            .assert_ok()
            .assert_json_path("result.isError", false);
        app.post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(call("get_event", &json!({ "slug": "theirs" })))
            .await
            .assert_json_path("result.content.0.text", "Resource not found");
        app.post("/mcp/")
            .header("Authorization", &bearer)
            .json(json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" }))
            .await
            .assert_status(401);
        Ok(())
    }

    #[laravel::test(app = mcp_app)]
    async fn a_code_lapses_after_a_minute(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let session = sign_in(MANAGER).await?;
        let _http = laravel::http::client::fake()
            .with(DOCUMENT_URL, client_document())
            .prevent_stray_requests();
        let code = granted_code(&app, &session, Some(events.ours)).await;

        app.travel(61.seconds());
        app.post("/mcp/oauth/token/")
            .form(exchange(&code, VERIFIER, REDIRECT))
            .await
            .assert_status(400)
            .assert_json_path("error", "invalid_grant");
        Ok(())
    }

    #[laravel::test(app = mcp_app)]
    async fn a_code_redeems_only_for_its_own_client_and_redirect(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let session = sign_in(MANAGER).await?;
        let _http = laravel::http::client::fake()
            .with(DOCUMENT_URL, client_document())
            .prevent_stray_requests();
        let code = granted_code(&app, &session, Some(events.ours)).await;

        app.post("/mcp/oauth/token/")
            .form(exchange(&code, VERIFIER, "http://127.0.0.1:3000/elsewhere"))
            .await
            .assert_status(400)
            .assert_json_path("error", "invalid_grant");
        // The refused attempt spent the code, as Django's `take` does.
        app.post("/mcp/oauth/token/")
            .form(exchange(&code, VERIFIER, REDIRECT))
            .await
            .assert_status(400);

        let second = granted_code(&app, &session, Some(events.ours)).await;
        let mut other_client = exchange(&second, VERIFIER, REDIRECT);
        other_client[2] = ("client_id", "https://93.184.215.14/other.json".to_owned());
        app.post("/mcp/oauth/token/")
            .form(other_client)
            .await
            .assert_status(400)
            .assert_json_path("error", "invalid_grant");
        Ok(())
    }

    #[laravel::test(app = mcp_app)]
    async fn only_a_superuser_grants_the_maintainer_endpoint(app: Application) -> laravel::Result<()> {
        seed().await?;
        let manager = sign_in(MANAGER).await?;
        let maintainer = sign_in(MAINTAINER).await?;
        let _http = laravel::http::client::fake()
            .with(DOCUMENT_URL, client_document())
            .prevent_stray_requests();

        let pending = consent_page(&app, &manager, &format!("{HOST_ORIGIN}/mcp/"), 403).await;
        let params = returned(&approve(&app, &manager, &pending, None).await);
        assert_eq!(param(&params, "error").as_deref(), Some("access_denied"));
        assert_eq!(param(&params, "code"), None);
        let stored = stored_codes().await?;
        assert_eq!(stored, Some(0), "a refused grant stores no code");

        let consent = consent_page(&app, &maintainer, &format!("{HOST_ORIGIN}/mcp/"), 200).await;
        let code = param(&returned(&approve(&app, &maintainer, &consent, None).await), "code").unwrap_or_default();
        let access = app
            .post("/mcp/oauth/token/")
            .form(exchange(&code, VERIFIER, REDIRECT))
            .await
            .assert_ok()
            .json()["access_token"]
            .as_str()
            .unwrap_or_default()
            .to_owned();
        app.post("/mcp/")
            .header("Authorization", format!("Bearer {access}"))
            .json(call("list_spheres", &json!({})))
            .await
            .assert_json_path("result.isError", false);
        Ok(())
    }

    #[laravel::test(app = mcp_app)]
    async fn an_organizer_grant_stays_in_the_managers_sphere(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let manager = sign_in(MANAGER).await?;
        let _http = laravel::http::client::fake()
            .with(DOCUMENT_URL, client_document())
            .prevent_stray_requests();

        let pending = consent_page(&app, &manager, &format!("{HOST_ORIGIN}/mcp/organizer/"), 200).await;
        app.post("/mcp/oauth/authorize/")
            .cookie("sessionid", &manager)
            .cookie(APP_SESSION, &pending.cookie)
            .form([
                ("pending", pending.pending.as_str()),
                ("decision", "approve"),
                ("event", events.foreign.to_string().as_str()),
            ])
            .await
            .assert_status(200)
            .assert_inertia()
            .has("consent.eventError");
        let stored = stored_codes().await?;
        assert_eq!(stored, Some(0), "another sphere's event gets no code");

        let other_origin = "http://other.test";
        let response = app
            .get(authorize_url(&format!("{other_origin}/mcp/organizer/")))
            .header("Host", "other.test")
            .cookie("sessionid", &manager)
            .await;
        response.assert_status(403);
        Ok(())
    }

    #[laravel::test(app = mcp_app)]
    async fn a_decision_needs_the_request_it_answers(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let manager = sign_in(MANAGER).await?;
        let _http = laravel::http::client::fake()
            .with(DOCUMENT_URL, client_document())
            .prevent_stray_requests();
        let consent = consent_page(&app, &manager, &format!("{HOST_ORIGIN}/mcp/organizer/"), 200).await;
        app.post("/mcp/oauth/authorize/")
            .cookie("sessionid", &manager)
            .cookie(APP_SESSION, &consent.cookie)
            .form([
                ("pending", "forged"),
                ("decision", "approve"),
                ("event", events.ours.to_string().as_str()),
            ])
            .await
            .assert_status(400);
        Ok(())
    }

    #[laravel::test(app = mcp_app)]
    async fn a_client_whose_document_disowns_it_gets_no_consent_page(app: Application) -> laravel::Result<()> {
        seed().await?;
        let manager = sign_in(MANAGER).await?;
        let _http = laravel::http::client::fake()
            .with(
                DOCUMENT_URL,
                json!({ "client_id": "https://93.184.215.14/someone-else.json", "redirect_uris": [REDIRECT] }),
            )
            .prevent_stray_requests();
        let response = app
            .get(authorize_url(&format!("{HOST_ORIGIN}/mcp/organizer/")))
            .cookie("sessionid", &manager)
            .await;
        response.assert_status(400);
        assert!(
            response.header("location").is_none(),
            "nothing redirects to an unvetted client"
        );
        Ok(())
    }

    async fn insert_session(event_id: i64, slug: &str) -> laravel::Result<i64> {
        let id = db::query!(
            "INSERT INTO session (title, slug, description, creation_time, modification_time, participants_limit,
                   min_age, status, contact_email, duration, cover_image, event_id, ident,
                   cover_image_original_name, facilitator_name, schedule_confirmed, contact_language)
             VALUES ({slug}, {slug}, '', '2030-01-01 00:00:00.000000', '2030-01-01 00:00:00.000000', 0, 0,
                   'accepted', '', '', '', {event_id}, '', '', 'Host', FALSE, 'pl')
             RETURNING id"
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    async fn host_line(id: i64) -> laravel::Result<Option<String>> {
        db::default_connection()?
            .query("SELECT facilitator_name FROM session WHERE id = $1")
            .bind(id)
            .scalar::<String>()
            .await
    }

    #[laravel::test(app = mcp_app)]
    async fn a_host_line_changes_only_in_the_token_event(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let ours = insert_session(events.ours, "ours").await?;
        let foreign = insert_session(events.foreign, "theirs").await?;
        let bearer = format!("Bearer {}", organizer_token(MANAGER, 1, events.ours));

        app.post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(call(
                "update_session",
                &json!({ "pk": foreign, "facilitator_name": "Taken" }),
            ))
            .await
            .assert_json_path("result.content.0.text", "Resource not found");
        assert_eq!(
            host_line(foreign).await?.as_deref(),
            Some("Host"),
            "another event's session stays"
        );
        app.post("/mcp/")
            .header(
                "Authorization",
                format!("Bearer {}", token(&json!({ "user_id": MAINTAINER }))),
            )
            .json(call(
                "update_session",
                &json!({ "sphere_id": 1, "event_id": events.ours, "pk": foreign, "facilitator_name": "Taken" }),
            ))
            .await
            .assert_json_path("result.content.0.text", "Resource not found");
        assert_eq!(
            host_line(foreign).await?.as_deref(),
            Some("Host"),
            "a maintainer names it through its own event"
        );

        app.post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(call(
                "update_session",
                &json!({ "pk": ours, "facilitator_name": "Ada" }),
            ))
            .await
            .assert_json_path("result.isError", false);
        assert_eq!(host_line(ours).await?.as_deref(), Some("Ada"));
        Ok(())
    }

    async fn insert_field(event_id: i64, slug: &str, field_type: &str) -> laravel::Result<()> {
        db::query!(
            r#"INSERT INTO personal_data_field (name, slug, "order", event_id, field_type, is_multiple, allow_custom,
                   help_text, question, max_length, is_public, is_required)
               VALUES ({slug}, {slug}, 0, {event_id}, {field_type}, FALSE, FALSE, '', '', 0, FALSE, FALSE)"#
        )
        .insert()
        .await?;
        Ok(())
    }

    async fn field_type(event_id: i64, slug: &str) -> laravel::Result<Option<String>> {
        db::default_connection()?
            .query("SELECT field_type FROM personal_data_field WHERE event_id = $1 AND slug = $2")
            .bind(event_id)
            .bind(slug.to_owned())
            .scalar::<String>()
            .await
    }

    #[laravel::test(app = mcp_app)]
    async fn a_field_switches_type_only_in_the_token_event(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        insert_field(events.ours, "nick", "text").await?;
        insert_field(events.ours, "diet", "select").await?;
        insert_field(events.foreign, "handle", "text").await?;
        let bearer = format!("Bearer {}", organizer_token(MANAGER, 1, events.ours));
        let switch = |slug: &str| {
            call(
                "set_personal_data_field_type",
                &json!({ "slug": slug, "field_type": "discord" }),
            )
        };

        app.post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(switch("handle"))
            .await
            .assert_json_path("result.content.0.text", "Resource not found");
        assert_eq!(field_type(events.foreign, "handle").await?.as_deref(), Some("text"));
        app.post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(switch("diet"))
            .await
            .assert_json_path(
                "result.content.0.text",
                "Only text and Discord username fields can switch type",
            );
        assert_eq!(field_type(events.ours, "diet").await?.as_deref(), Some("select"));
        app.post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(call(
                "set_personal_data_field_type",
                &json!({ "slug": "nick", "field_type": "select" }),
            ))
            .await
            .assert_json_path(
                "result.content.0.text",
                "Invalid arguments: field_type: Input should be 'text' or 'discord'",
            );
        app.post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(switch("nick"))
            .await
            .assert_json_path("result.isError", false);
        assert_eq!(field_type(events.ours, "nick").await?.as_deref(), Some("discord"));
        Ok(())
    }

    async fn count(sql: &'static str, id: i64) -> laravel::Result<i64> {
        Ok(db::default_connection()?
            .query(sql)
            .bind(id)
            .scalar::<i64>()
            .await?
            .unwrap_or_default())
    }

    async fn insert_category(event_id: i64, slug: &str) -> laravel::Result<i64> {
        let id = db::query!(
            "INSERT INTO proposal_category (name, slug, max_participants_limit, min_participants_limit, event_id,
                   durations, description, offer_claim_window, promotion_mode, asks_availability)
             VALUES ({slug}, {slug}, 0, 0, {event_id}, '[]', '', CAST('0 microseconds' AS INTERVAL), 'auto', FALSE)
             RETURNING id"
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    fn maintainer() -> String {
        format!("Bearer {}", token(&json!({ "user_id": MAINTAINER })))
    }

    #[laravel::test(app = mcp_app)]
    async fn a_session_is_imported_only_with_the_token_events_references(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let ours = insert_category(events.ours, "rpg").await?;
        let foreign = insert_category(events.foreign, "theirs").await?;
        let bearer = format!("Bearer {}", organizer_token(MANAGER, 1, events.ours));
        let create = |category: i64, row: &str| {
            call(
                "create_session",
                &json!({ "source_row_id": row, "title": "Smoki", "category_id": category }),
            )
        };
        let rows = "SELECT COUNT(*) FROM session WHERE $1 > 0";

        app.post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(create(foreign, "row-1"))
            .await
            .assert_json_path("result.content.0.text", "Resource not found");
        app.post("/mcp/")
            .header("Authorization", maintainer())
            .json(call(
                "create_session",
                &json!({ "sphere_id": 1, "event_id": events.foreign, "source_row_id": "row-1",
                         "title": "Smoki", "category_id": foreign }),
            ))
            .await
            .assert_json_path("result.content.0.text", "Resource not found");
        assert_eq!(count(rows, 1).await?, 0, "nothing is written for another event");

        for _ in 0..2 {
            app.post("/mcp/organizer/")
                .header("Authorization", &bearer)
                .json(create(ours, " row-1 "))
                .await
                .assert_json_path("result.isError", false);
        }
        assert_eq!(count(rows, 1).await?, 1, "the source row makes one session");
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM session WHERE event_id = $1 AND ident = 'row-1' AND status = 'accepted'",
                events.ours
            )
            .await?,
            1
        );
        Ok(())
    }

    #[laravel::test(app = mcp_app)]
    async fn a_batch_fails_only_the_row_with_a_minimum_age_above_the_limit(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let category = insert_category(events.ours, "rpg").await?;
        let bearer = format!("Bearer {}", organizer_token(MANAGER, 1, events.ours));
        let created = outcome(
            &app.post("/mcp/organizer/")
                .header("Authorization", &bearer)
                .json(call(
                    "create_sessions",
                    &json!({ "sessions": [
                        { "source_row_id": "good", "title": "Good row", "category_id": category, "min_age": 80 },
                        { "source_row_id": "bad", "title": "Bad row", "category_id": category, "min_age": 81 },
                    ] }),
                ))
                .await
                .json(),
        );
        assert_eq!(created["summary"], json!({ "total": 2, "succeeded": 1, "failed": 1 }));
        assert_eq!(
            created["results"][1],
            json!({ "index": 1, "source_row_id": "bad", "status": "failed",
                    "error": "min_age must be between 0 and 80" })
        );
        assert_eq!(
            count("SELECT COUNT(*) FROM session WHERE event_id = $1", events.ours).await?,
            1
        );
        Ok(())
    }

    /// Django's `AnnouncementService`: a published announcement is fanned out to subscribers at
    /// once, a draft is not.
    #[laravel::test(app = mcp_app)]
    async fn a_published_announcement_made_over_mcp_is_fanned_out(app: Application) -> laravel::Result<()> {
        seed().await?;
        let queued = "SELECT COUNT(*) FROM rust_job WHERE kind = 'announcement_fanout' AND $1 > 0";
        let create = |published: bool| {
            call(
                "create_announcement",
                &json!({ "sphere_id": 1, "title": "Doors open", "content": "At nine.", "is_published": published }),
            )
        };

        app.post("/mcp/")
            .header("Authorization", maintainer())
            .json(create(false))
            .await
            .assert_json_path("result.isError", false);
        assert_eq!(count(queued, 1).await?, 0, "a draft rings nobody");

        app.post("/mcp/")
            .header("Authorization", maintainer())
            .json(create(true))
            .await
            .assert_json_path("result.isError", false);
        assert_eq!(
            count(queued, 1).await?,
            1,
            "a published one is queued for its subscribers"
        );
        Ok(())
    }

    #[laravel::test(app = mcp_app)]
    async fn a_placement_names_only_the_token_events_session_and_room(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let ours = insert_session(events.ours, "ours").await?;
        let foreign = insert_session(events.foreign, "theirs").await?;
        let room = insert_space(events.ours, "hall").await?;
        let foreign_room = insert_space(events.foreign, "attic").await?;
        let bearer = format!("Bearer {}", organizer_token(MANAGER, 1, events.ours));
        let place = |session: i64, space: i64| {
            json!({ "session_id": session, "space_id": space,
                    "start_time": "2030-05-01T10:00:00Z", "end_time": "2030-05-01T11:00:00Z" })
        };
        let placed = "SELECT COUNT(*) FROM agenda_item WHERE $1 > 0";

        app.post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(call("assign_session", &place(foreign, room)))
            .await
            .assert_json_path("result.content.0.text", "Resource not found");
        app.post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(call("assign_session", &place(ours, foreign_room)))
            .await
            .assert_json_path("result.content.0.text", "Resource not found");
        app.post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(call(
                "assign_sessions",
                &json!({ "assignments": [place(foreign, room)] }),
            ))
            .await
            .assert_json_path("result.isError", true);
        assert_eq!(count(placed, 1).await?, 0, "nothing is placed");

        app.post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(call("assign_session", &place(ours, room)))
            .await
            .assert_json_path("result.isError", false);
        assert_eq!(
            count("SELECT COUNT(*) FROM agenda_item WHERE session_id = $1", ours).await?,
            1
        );
        Ok(())
    }

    async fn event_name(id: i64) -> laravel::Result<Option<String>> {
        db::default_connection()?
            .query("SELECT name || '|' || cover_image FROM event WHERE id = $1")
            .bind(id)
            .scalar::<String>()
            .await
    }

    #[laravel::test(app = mcp_app)]
    async fn event_settings_change_only_the_named_event(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC";
        for (tool, arguments) in [
            ("update_event", json!({ "name": "Taken" })),
            (
                "set_event_image",
                json!({ "filename": "c.png", "content_base64": png, "kind": "cover" }),
            ),
        ] {
            let mut named = arguments.clone();
            named["sphere_id"] = json!(1);
            named["event_id"] = json!(events.foreign);
            app.post("/mcp/")
                .header("Authorization", maintainer())
                .json(call(tool, &named))
                .await
                .assert_json_path("result.content.0.text", "Resource not found");
        }
        assert_eq!(event_name(events.foreign).await?.as_deref(), Some("theirs|"));

        let bearer = format!("Bearer {}", organizer_token(MANAGER, 1, events.ours));
        app.post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(call(
                "update_event",
                &json!({ "name": "Nowa", "parley_enabled": false }),
            ))
            .await
            .assert_json_path("result.isError", false);
        assert_eq!(event_name(events.ours).await?.as_deref(), Some("Nowa|"));
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM rust_job WHERE kind = 'parley_revocation' AND $1 = 1",
                1
            )
            .await?,
            1,
            "closing the event's chat takes its passes back"
        );
        app.post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(call(
                "create_event",
                &json!({ "name": "X", "slug": "x", "sphere_id": 2,
                "start_time": "2030-06-01T10:00:00Z", "end_time": "2030-06-02T10:00:00Z" }),
            ))
            .await
            .assert_json_path(
                "result.content.0.text",
                "Invalid arguments: sphere_id: Extra inputs are not permitted",
            );
        assert_eq!(count("SELECT COUNT(*) FROM event WHERE sphere_id = $1", 2).await?, 1);
        Ok(())
    }

    async fn sphere_state(id: i64) -> laravel::Result<Option<String>> {
        db::default_connection()?
            .query("SELECT visibility || '|' || logo || '|' || CASE WHEN parley_organizers_enabled THEN '1' ELSE '0' END FROM sphere WHERE id = $1")
            .bind(id)
            .scalar::<String>()
            .await
    }

    async fn user_flags(id: i64) -> laravel::Result<String> {
        Ok(db::query!(
            "SELECT CASE WHEN is_staff THEN '1' ELSE '0' END || CASE WHEN is_superuser THEN '1' ELSE '0' END
                    || CASE WHEN is_active THEN '1' ELSE '0' END FROM \"user\" WHERE id = {id}"
        )
        .scalar::<String>()
        .await?
        .unwrap_or_default())
    }

    /// The admin's account flags through the maintainer endpoint: each tool changes only the
    /// account it names, an unknown account changes nothing, and an organizer token is not
    /// served the tools at all.
    #[laravel::test(app = mcp_app)]
    async fn an_account_flag_changes_only_through_the_maintainer_tier(app: Application) -> laravel::Result<()> {
        seed().await?;
        let maintainer = format!("Bearer {}", token(&json!({ "user_id": MAINTAINER })));
        let organizer = format!("Bearer {}", organizer_token(MANAGER, 1, 1));
        let tool = |bearer: &str, endpoint: &'static str, name: &str, arguments: Value| {
            app.post(endpoint)
                .header("Authorization", bearer)
                .json(call(name, &arguments))
        };
        tool(
            &organizer,
            "/mcp/organizer/",
            "set_user_staff",
            json!({ "user": "user1" }),
        )
        .await
        .assert_json_path("error.code", -32602);
        assert_eq!(user_flags(MANAGER).await?, "001", "an organizer cannot reach it");

        tool(&maintainer, "/mcp/", "set_user_staff", json!({ "user": "USER3" }))
            .await
            .assert_json_path("result.isError", false);
        tool(&maintainer, "/mcp/", "set_user_superuser", json!({ "user": "user3" }))
            .await
            .assert_json_path("result.isError", false);
        assert_eq!(user_flags(STRANGER).await?, "111", "named by username, in any case");
        assert_eq!(user_flags(MANAGER).await?, "001", "nobody else changes");
        tool(
            &maintainer,
            "/mcp/",
            "set_user_active",
            json!({ "user": "user3", "is_active": false }),
        )
        .await
        .assert_json_path("result.isError", false);
        assert_eq!(user_flags(STRANGER).await?, "110", "deactivated");
        tool(&maintainer, "/mcp/", "set_user_staff", json!({ "user": "nobody" }))
            .await
            .assert_json_path("result.isError", true);
        tool(
            &maintainer,
            "/mcp/",
            "send_notification",
            json!({ "user_ids": [STRANGER, 999], "kind": "announcement", "title": "Dziękujemy" }),
        )
        .await
        .assert_json_path("result.isError", false);
        tool(
            &maintainer,
            "/mcp/",
            "send_notification",
            json!({ "user_ids": [MANAGER], "kind": "nonsense", "title": "x" }),
        )
        .await
        .assert_json_path("result.isError", true);
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM notification WHERE title = 'Dziękujemy' AND recipient_id = $1",
                STRANGER
            )
            .await?,
            1,
            "the named account's bell rings as written"
        );
        assert_eq!(
            count("SELECT COUNT(*) FROM notification WHERE $1 = 1", 1).await?,
            1,
            "an unknown account and a refused kind ring nobody"
        );
        Ok(())
    }

    async fn insert_report(reporter_id: i64, message_id: i64, case_id: i64) -> laravel::Result<i64> {
        let id = db::query!(
            "INSERT INTO parley_report (room_id, message_id, reason, created_at, resolved_at, reporter_id, sphere_id,
                   author_name, body, reported_user_id, decision, decision_text, ground, legal_provision, status,
                   case_id)
             VALUES ('sphere-1', {message_id}, 'abuse', '2030-01-01 00:00:00', NULL, {reporter_id}, 1, 'user3',
                   'rude', 3, '', '', '', '', 'open', {case_id})
             RETURNING id"
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    /// A tool's answer, read back from the text Django's server writes it as.
    fn outcome(body: &Value) -> Value {
        body.pointer("/result/content/0/text")
            .and_then(Value::as_str)
            .and_then(|text| serde_json::from_str(text).ok())
            .unwrap_or(Value::Null)
    }

    async fn insert_case() -> laravel::Result<i64> {
        let id = db::query!(
            "INSERT INTO moderation_case (created_at, status) VALUES ('2030-01-01 00:00:00', 'open') RETURNING id"
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    async fn seed_moderation() -> laravel::Result<String> {
        seed().await?;
        db::query!("UPDATE \"user\" SET email = 'user3@example.test' WHERE id = 3")
            .update()
            .await?;
        Ok(format!("Bearer {}", token(&json!({ "user_id": MAINTAINER }))))
    }

    const STATEMENTS: &str = "SELECT COUNT(*) FROM statement_of_reasons WHERE user_id = $1";

    /// Django's `decide_notices` action through the maintainer endpoint: a verdict that does
    /// not hold together closes nothing, a notice closes once, the affected account hears
    /// once, and an organizer token is not served the tool.
    #[laravel::test(app = mcp_app)]
    async fn a_notice_is_decided_once_and_its_account_hears_once(app: Application) -> laravel::Result<()> {
        let maintainer = seed_moderation().await?;
        let case_id = insert_case().await?;
        let notice = db::query!(
            "INSERT INTO content_notice (url, category, explanation, reporter_name, reporter_email, language, status,
                   decision, ground, legal_provision, decision_text, created_at, case_id)
             VALUES ('https://panel.test/x', 'other', 'bad', 'R', 'reporter@example.test', 'en', 'open', '', '', '',
                   '', '2030-01-01 00:00:00', {case_id})
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();
        let organizer = format!("Bearer {}", organizer_token(MANAGER, 1, 1));
        let removal = json!({ "notice_ids": [notice], "status": "actioned", "decision": "content_removed",
            "ground": "terms_4_1_4", "decision_text": "The post insulted players.", "affected_account": "user3" });

        app.post("/mcp/organizer/")
            .header("Authorization", &organizer)
            .json(call("decide_notice", &removal))
            .await
            .assert_json_path("error.code", -32602);
        app.post("/mcp/")
            .header("Authorization", &maintainer)
            .json(call(
                "decide_notice",
                &json!({ "notice_ids": [notice], "status": "actioned", "decision_text": "x" }),
            ))
            .await
            .assert_json_path("result.isError", true)
            .assert_json_path(
                "result.content.0.text",
                "An actioned report names the action taken and its ground.",
            );
        let open = "SELECT COUNT(*) FROM content_notice WHERE status = 'open' AND id = $1";
        assert_eq!(count(open, notice).await?, 1, "a refused verdict closes nothing");

        let first = outcome(
            &app.post("/mcp/")
                .header("Authorization", &maintainer)
                .json(call("decide_notice", &removal))
                .await
                .json(),
        );
        assert_eq!(first["decided"], json!(1), "{first}");
        assert_eq!(first["statements_mailed"], json!(1));
        let again = outcome(
            &app.post("/mcp/")
                .header("Authorization", &maintainer)
                .json(call("decide_notice", &removal))
                .await
                .json(),
        );
        assert_eq!(again["decided"], json!(0), "a closed notice is not decided again");
        assert_eq!(count(STATEMENTS, 3).await?, 1, "the affected account hears once");
        Ok(())
    }

    /// Django's `delete_reported_messages` and `decide_chat_reports`: a chat that does not
    /// answer leaves its reports open, and a message's author hears once for all its reports.
    #[laravel::test(app = mcp_app)]
    async fn a_reported_message_is_explained_once_to_its_author(app: Application) -> laravel::Result<()> {
        let maintainer = seed_moderation().await?;
        let chat_case = insert_case().await?;
        let first = insert_report(MANAGER, 7, chat_case).await?;
        let second = insert_report(MAINTAINER, 7, chat_case).await?;

        let removal = outcome(
            &app.post("/mcp/")
                .header("Authorization", &maintainer)
                .json(call(
                    "delete_reported_messages",
                    &json!({ "report_ids": [first], "ground": "terms_4_1_4", "decision_text": "Removed." }),
                ))
                .await
                .json(),
        );
        assert_eq!(removal["failed"], json!(1));
        assert_eq!(removal["decided"], json!(0));
        let open = "SELECT COUNT(*) FROM parley_report WHERE status = 'open' AND resolved_at IS NULL AND case_id = $1";
        assert_eq!(
            count(open, chat_case).await?,
            2,
            "a chat that does not answer leaves its reports open"
        );

        let warned = outcome(
            &app.post("/mcp/")
                .header("Authorization", &maintainer)
                .json(call(
                    "decide_chat_report",
                    &json!({ "report_ids": [first, second], "status": "actioned", "decision": "warning",
                        "ground": "terms_4_1_4", "decision_text": "A warning." }),
                ))
                .await
                .json(),
        );
        assert_eq!(warned["decided"], json!(2));
        assert_eq!(count(STATEMENTS, 3).await?, 1, "one statement for the one message");
        Ok(())
    }

    /// The Users admin's statement of reasons and age range: a statement missing a term Art.
    /// 17(3) needs goes nowhere, an unknown account gets nothing, and below 13 an account is
    /// disabled.
    #[laravel::test(app = mcp_app)]
    async fn a_statement_and_an_age_range_reach_only_the_accounts_named(app: Application) -> laravel::Result<()> {
        let maintainer = seed_moderation().await?;
        let tool = |name: &str, arguments: Value| {
            app.post("/mcp/")
                .header("Authorization", &maintainer)
                .json(call(name, &arguments))
        };
        let suspension = json!({ "user_ids": [3, 999], "decision": "account_suspended", "ground": "terms_4_1_2",
            "facts": "A second account." });
        tool("send_statement_of_reasons", suspension)
            .await
            .assert_json_path("result.isError", true)
            .assert_json_path("result.content.0.text", "Say until when the account is suspended.");
        let sent = outcome(
            &tool(
                "send_statement_of_reasons",
                json!({ "user_ids": [3, 999], "decision": "account_suspended", "ground": "terms_4_1_2",
                    "suspended_until": "2031-02-03", "facts": "A second account." }),
            )
            .await
            .json(),
        );
        assert_eq!(sent["statements_mailed"], json!(1));
        assert_eq!(count(STATEMENTS, 3).await?, 1, "an unknown account gets nothing");
        let closed = "SELECT COUNT(*) FROM moderation_case WHERE status = 'closed' AND $1 = 1";
        assert_eq!(
            count(closed, 1).await?,
            1,
            "staff's own action files its own closed case"
        );

        tool("set_user_age_band", json!({ "user": "user1", "age_band": "13_15" }))
            .await
            .assert_json_path("result.isError", false);
        tool("set_user_age_band", json!({ "user": "user3", "age_band": "under_13" }))
            .await
            .assert_json_path("result.isError", false);
        let band = "SELECT COUNT(*) FROM \"user\" WHERE age_band = '13_15' AND id = $1";
        assert_eq!(count(band, MANAGER).await?, 1);
        assert_eq!(user_flags(STRANGER).await?, "000", "below 13 the account is disabled");
        assert_eq!(user_flags(MANAGER).await?, "001", "13 to 15 stays active");
        Ok(())
    }

    /// The admin's sphere membership inline and its "restore deleted events" action, through
    /// the maintainer endpoint: a foreign or unknown sphere, account or event changes nothing.
    #[laravel::test(app = mcp_app)]
    async fn a_membership_and_a_restore_touch_only_what_they_name(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let maintainer = format!("Bearer {}", token(&json!({ "user_id": MAINTAINER })));
        let tool = |name: &str, arguments: Value| {
            app.post("/mcp/")
                .header("Authorization", &maintainer)
                .json(call(name, &arguments))
        };
        tool(
            "set_sphere_role",
            json!({ "sphere_id": 2, "user": "user3", "role": "comms" }),
        )
        .await
        .assert_json_path("result.isError", false);
        tool(
            "set_sphere_role",
            json!({ "sphere_id": 1, "user": "user1", "role": "none" }),
        )
        .await
        .assert_json_path("result.isError", false);
        tool(
            "set_sphere_role",
            json!({ "sphere_id": 99, "user": "user3", "role": "manager" }),
        )
        .await
        .assert_json_path("result.isError", true);
        tool(
            "set_sphere_role",
            json!({ "sphere_id": 1, "user": "user3", "role": "owner" }),
        )
        .await
        .assert_json_path("result.isError", true);
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM sphere_managers WHERE user_id = $1 AND sphere_id = 2 AND role = 'comms'",
                STRANGER
            )
            .await?,
            1,
            "the named sphere gains the member"
        );
        assert_eq!(
            count("SELECT COUNT(*) FROM sphere_managers WHERE user_id = $1", MANAGER).await?,
            0,
            "none removes the membership"
        );
        assert_eq!(
            count("SELECT COUNT(*) FROM sphere_managers WHERE user_id = $1", STRANGER).await?,
            1,
            "a refused call adds nothing"
        );

        let ours = events.ours;
        db::query!("UPDATE event SET deleted_at = '2030-02-01 00:00:00.000000' WHERE id = {ours}")
            .update()
            .await?;
        tool("restore_event", json!({ "event_id": events.foreign }))
            .await
            .assert_json_path("result.isError", true);
        tool("restore_event", json!({ "event_id": ours }))
            .await
            .assert_json_path("result.isError", false);
        assert_eq!(
            count("SELECT COUNT(*) FROM event WHERE deleted_at IS NULL AND id = $1", ours).await?,
            1,
            "the deleted event is back"
        );
        Ok(())
    }

    #[laravel::test(app = mcp_app)]
    async fn sphere_settings_change_only_the_tokens_sphere(app: Application) -> laravel::Result<()> {
        seed().await?;
        db::query!("UPDATE sphere SET parley_enabled = TRUE, parley_organizers_enabled = TRUE")
            .update()
            .await?;
        let bearer = format!("Bearer {}", organizer_token(MANAGER, 1, 1));
        app.post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(call(
                "update_sphere_settings",
                &json!({ "visibility": "unlisted", "parley_organizers_enabled": false }),
            ))
            .await
            .assert_json_path("result.isError", false);
        let svg = "PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=";
        app.post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(call(
                "set_sphere_logo",
                &json!({ "filename": "l.svg", "content_base64": svg }),
            ))
            .await
            .assert_json_path("result.isError", false);
        assert_eq!(
            sphere_state(2).await?.as_deref(),
            Some("public||1"),
            "the other sphere stays"
        );
        assert!(
            sphere_state(1)
                .await?
                .is_some_and(|state| state.starts_with("unlisted|spheres/") && state.ends_with("|0"))
        );
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM rust_job WHERE kind = 'parley_revocation' AND $1 = 1",
                1
            )
            .await?,
            1,
            "closing the team's room takes its passes back"
        );
        Ok(())
    }

    #[laravel::test(app = mcp_app)]
    async fn a_map_is_made_and_renamed_only_in_the_token_event(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let foreign = insert_map(events.foreign, "Theirs").await?;
        let bearer = format!("Bearer {}", organizer_token(MANAGER, 1, events.ours));
        app.post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(call(
                "update_map",
                &json!({ "map_id": foreign, "name": "Stolen", "pages": [] }),
            ))
            .await
            .assert_json_path(
                "result.content.0.text",
                format!("No map {foreign} in the selected event"),
            );
        let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC";
        app.post("/mcp/")
            .header("Authorization", maintainer())
            .json(call(
                "create_map",
                &json!({ "sphere_id": 1, "event_id": events.foreign, "name": "X",
                "pages": [{ "filename": "a.png", "content_base64": png }] }),
            ))
            .await
            .assert_json_path("result.content.0.text", "Resource not found");
        assert_eq!(
            count("SELECT COUNT(*) FROM event_map WHERE event_id = $1", events.foreign).await?,
            1
        );
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM event_map WHERE id = $1 AND name = 'Theirs'",
                foreign
            )
            .await?,
            1
        );
        app.post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(call(
                "create_map",
                &json!({ "name": "Parter",
                "pages": [{ "filename": "a.png", "content_base64": png }] }),
            ))
            .await
            .assert_json_path("result.isError", false);
        assert_eq!(
            count("SELECT COUNT(*) FROM event_map WHERE event_id = $1", events.ours).await?,
            1
        );
        Ok(())
    }

    const SECRET_BYTES: &[u8] = &[0];

    async fn insert_export(event_id: i64, settings: &str) -> laravel::Result<i64> {
        db::query!(
            "INSERT INTO connection (id, display_name, sphere_id, secret) VALUES (1, 'Sheets', 1, {SECRET_BYTES})
             ON CONFLICT DO NOTHING"
        )
        .insert()
        .await?;
        let id = db::query!(
            "INSERT INTO event_integration (kind, implementation, display_name, config_json, connection_id, event_id,
                   settings_json, questions_snapshot_json, last_run_json)
             VALUES ('export', 'konwencik-sheet-pusher', 'Konwencik', '{{}}', 1, {event_id}, {settings}, '[]', '')
             RETURNING id"
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    #[laravel::test(app = mcp_app)]
    async fn konwencik_styles_change_only_the_token_events_export(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let category = insert_category(events.ours, "rpg").await?;
        let ours = insert_export(events.ours, "{}").await?;
        let foreign = insert_export(events.foreign, r#"{"category_icons":{"9":"fa.x"}}"#).await?;
        let session = insert_session(events.ours, "trackless").await?;
        db::query!("UPDATE session SET category_id = {category} WHERE id = {session}")
            .update()
            .await?;
        db::query!(
            "INSERT INTO agenda_item (session_id, start_time, end_time, space_id)
             VALUES ({session}, '2030-05-01 10:00:00', '2030-05-01 11:00:00', NULL)"
        )
        .insert()
        .await?;
        let bearer = format!("Bearer {}", organizer_token(MANAGER, 1, events.ours));
        app.post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(call(
                "update_konwencik_styles",
                &json!({ "integration_id": foreign, "category_icons": {} }),
            ))
            .await
            .assert_json_path("result.content.0.text", "Resource not found");
        let stored = db::default_connection()?
            .query("SELECT settings_json FROM event_integration WHERE id = $1")
            .bind(foreign)
            .scalar::<String>()
            .await?;
        assert_eq!(stored.as_deref(), Some(r#"{"category_icons":{"9":"fa.x"}}"#));

        app.post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(call(
                "update_konwencik_styles",
                &json!({ "integration_id": ours, "category_icons": { category.to_string(): " fa.dice " } }),
            ))
            .await
            .assert_json_path("result.isError", false);
        let listed = app
            .post("/mcp/organizer/")
            .header("Authorization", &bearer)
            .json(call("get_konwencik_settings", &json!({})))
            .await;
        let body = listed.json();
        let settings: Value = serde_json::from_str(body["result"]["content"][0]["text"].as_str().unwrap_or_default())?;
        assert_eq!(
            settings[0]["context"]["programme_combinations"],
            json!([[category, null]]),
            "a session in no track is still programme"
        );
        assert_eq!(
            settings[0]["context"]["settings"]["category_icons"][category.to_string()],
            "fa.dice"
        );
        Ok(())
    }

    /// What one account leaves across the tables: each key that names it, counted.
    async fn rows_naming(user_id: i64) -> laravel::Result<i64> {
        let mut total: i64 = 0;
        for (table, column) in [
            ("\"user\"", "id"),
            ("\"user\"", "manager_id"),
            ("party", "leader_id"),
            ("party_membership", "member_id"),
            ("listing", "author_id"),
            ("session", "presenter_id"),
            ("facilitator", "user_id"),
            ("encounter", "creator_id"),
            ("encounter_rsvp", "user_id"),
            ("session_participant", "user_id"),
            ("session_participant", "enrolled_by_id"),
            ("notification", "recipient_id"),
            ("sphere_managers", "user_id"),
            ("statement_of_reasons", "user_id"),
            ("ticket_order", "buyer_id"),
        ] {
            let found = db::default_connection()?
                .query(db::sqlx::AssertSqlSafe(format!(
                    "SELECT COUNT(*) FROM {table} WHERE {column} = {user_id}"
                )))
                .scalar::<i64>()
                .await?
                .unwrap_or_default();
            total = total.saturating_add(found);
        }
        Ok(total)
    }

    /// Account 3 with a companion (4), a party, listing, encounter, session it presents, a
    /// statement, an order and a bell; account 1 with its own of each, and rows tying the two.
    async fn seed_account(event: i64) -> laravel::Result<()> {
        insert_user(4, false).await?;
        db::query!("UPDATE \"user\" SET manager_id = {STRANGER}, user_type = 'connected' WHERE id = 4;")
            .update()
            .await?;
        db::query!(
            "INSERT INTO party (id, name, created_at, leader_id, invite_token)
             VALUES (1, 'Theirs', '2030-01-01 00:00:00', 3, 'tok-3'), (2, 'Ours', '2030-01-01 00:00:00', 1, 'tok-1');
             INSERT INTO party_membership (consent_mode, status, member_id, party_id)
             VALUES ('ask', 'active', 1, 1), ('ask', 'active', 3, 2), ('ask', 'active', 1, 2);
             INSERT INTO listing (seeking, title, what, description, medium, place, when_text, contact, status,
                   header_image, header_image_original_name, creation_time, author_id, sphere_id, party_id)
             VALUES ('players', 'Theirs', '', '', '', '', 'soon', 'chat', 'draft', '', '', '2030-01-01 00:00:00', 3, 1, NULL),
                    ('players', 'Ours', '', '', '', '', 'soon', 'chat', 'draft', '', '', '2030-01-01 00:00:00', 1, 1, 1);
             INSERT INTO encounter (id, title, description, game, start_time, place, max_participants, share_code,
                   header_image, creation_time, creator_id, sphere_id, header_image_original_name, is_public)
             VALUES (1, 'Theirs', '', '', '2030-05-01 10:00:00', '', 4, 'AAAAAA', '', '2030-01-01 00:00:00', 3, 1, '', TRUE),
                    (2, 'Ours', '', '', '2030-05-01 10:00:00', '', 4, 'BBBBBB', '', '2030-01-01 00:00:00', 1, 1, '', TRUE);
             INSERT INTO encounter_rsvp (creation_time, encounter_id, user_id)
             VALUES ('2030-01-01 00:00:00', 1, 1), ('2030-01-01 00:00:00', 2, 3);
             INSERT INTO statement_of_reasons (decision, ground, legal_provision, facts, from_report, automated, created_at, user_id)
             VALUES ('content_removed', 'terms_4_1_2', '', 'Facts.', FALSE, FALSE, '2030-01-01 00:00:00', 3);
             INSERT INTO ticket_order (reference, email, guest_client, status, currency, total, platform_fee,
                   stripe_account_id, stripe_checkout_session_id, stripe_payment_intent_id, hold_until,
                   creation_time, modification_time, buyer_id, event_id)
             VALUES ('REF-3', 'three@example.com', '', 'paid', 'pln', 100, 0, '', '', '', '2030-01-01 00:00:00',
                   '2030-01-01 00:00:00', '2030-01-01 00:00:00', 3, 1);
             INSERT INTO notification (kind, title, body, url, payload, creation_time, recipient_id)
             VALUES ('announcement', 'Theirs', '', '', '{{}}', '2030-01-01 00:00:00', 3),
                    ('announcement', 'Ours', '', '', '{{}}', '2030-01-01 00:00:00', 1);
             INSERT INTO sphere_managers (sphere_id, user_id, role) VALUES (2, 3, 'manager');"
        )
        .unprepared()
        .await?;
        let theirs = db::query!(
            "INSERT INTO session (title, slug, description, creation_time, modification_time, participants_limit,
                   min_age, presenter_id, status, contact_email, duration, cover_image, event_id, ident,
                   cover_image_original_name, facilitator_name, schedule_confirmed, contact_language)
             VALUES ('Theirs', 'theirs', '', '2030-01-01 00:00:00', '2030-01-01 00:00:00', 4, 0, 3, 'accepted', '',
                   'PT1H', '', {event}, 'theirs', '', '', FALSE, 'en')
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();
        let ours = db::query!(
            "INSERT INTO session (title, slug, description, creation_time, modification_time, participants_limit,
                   min_age, presenter_id, status, contact_email, duration, cover_image, event_id, ident,
                   cover_image_original_name, facilitator_name, schedule_confirmed, contact_language)
             VALUES ('Ours', 'ours', '', '2030-01-01 00:00:00', '2030-01-01 00:00:00', 4, 0, 1, 'accepted', '',
                   'PT1H', '', {event}, 'ours', '', '', FALSE, 'en')
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();
        db::query!(
            "INSERT INTO session_participant (creation_time, modification_time, status, session_id, user_id, claim_token, enrolled_by_id)
             VALUES ('2030-01-01 00:00:00', '2030-01-01 00:00:00', 'confirmed', {theirs}, 1, '', NULL),
                    ('2030-01-01 00:00:00', '2030-01-01 00:00:00', 'confirmed', {ours}, 4, '', 3),
                    ('2030-01-01 00:00:00', '2030-01-01 00:00:00', 'confirmed', {ours}, 1, '', 3)"
        )
        .insert()
        .await?;
        Ok(())
    }

    /// After account 3 is deleted: what only named it stays without it, what cascaded is gone,
    /// and only its sign-in sessions ended.
    async fn assert_cascaded() -> laravel::Result<()> {
        let left = |sql: &'static str| async move { count(sql, 1).await };
        assert_eq!(
            left("SELECT COUNT(*) FROM statement_of_reasons WHERE user_id IS NULL AND $1 = 1").await?,
            1
        );
        assert_eq!(
            left("SELECT COUNT(*) FROM ticket_order WHERE buyer_id IS NULL AND $1 = 1").await?,
            1
        );
        assert_eq!(
            left("SELECT COUNT(*) FROM session_participant WHERE enrolled_by_id IS NULL AND user_id = $1").await?,
            1,
            "who enrolled whom is cleared, the seat stays"
        );
        assert_eq!(
            left("SELECT COUNT(*) FROM party WHERE $1 = 1").await?,
            1,
            "the party it led goes"
        );
        assert_eq!(
            left("SELECT COUNT(*) FROM encounter WHERE $1 = 1").await?,
            1,
            "the encounter it made goes"
        );
        assert_eq!(
            left("SELECT COUNT(*) FROM session_participant WHERE session_id IN (SELECT id FROM session WHERE title = 'Theirs') AND $1 = 1").await?,
            0,
            "the session it presented goes with its seats"
        );
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM django_session WHERE session_key = 'session-of-user-3' AND $1 = 1",
                1
            )
            .await?,
            0,
            "its sign-in sessions end"
        );
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM django_session WHERE session_key = 'session-of-user-1' AND $1 = 1",
                1
            )
            .await?,
            1,
            "another account stays signed in"
        );
        Ok(())
    }

    /// Django's admin User delete through `hard_delete`: the account, the companion it manages
    /// and every row that cascades from either go in one transaction, with its sign-in sessions;
    /// rows that only name it stay without it; the other accounts' rows are untouched.
    #[laravel::test(app = mcp_app)]
    async fn deleting_an_account_takes_what_cascades_and_nothing_else(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let event = events.ours;
        let maintainer = format!("Bearer {}", token(&json!({ "user_id": MAINTAINER })));
        seed_account(events.ours).await?;
        sign_in(STRANGER).await?;
        sign_in(MANAGER).await?;
        let before = rows_naming(MANAGER).await?;

        app.post("/mcp/organizer/")
            .header(
                "Authorization",
                format!("Bearer {}", organizer_token(MANAGER, 1, event)),
            )
            .json(call("hard_delete", &hard("user", None, &STRANGER)))
            .await
            .assert_json_path("error.code", -32602);
        app.post("/mcp/")
            .header("Authorization", &maintainer)
            .json(call("hard_delete", &hard("user", None, &999)))
            .await
            .assert_json_path("result.isError", true)
            .assert_json_path("result.content.0.text", "Resource not found");
        assert!(rows_naming(STRANGER).await? > 0, "a refused call deletes nothing");

        let deleted = outcome(
            &app.post("/mcp/")
                .header("Authorization", &maintainer)
                .json(call("hard_delete", &hard("user", None, &STRANGER)))
                .await
                .assert_json_path("result.isError", false)
                .json(),
        );
        assert_eq!(
            deleted["accounts"],
            json!([3, 4]),
            "the companion goes with its manager"
        );
        assert_eq!(rows_naming(STRANGER).await?, 0, "nothing names the account");
        assert_eq!(rows_naming(4).await?, 0, "nothing names the companion");
        assert_cascaded().await?;
        assert_eq!(
            rows_naming(MANAGER).await?,
            before.saturating_sub(3),
            "another account loses only its seat in the deleted session, its place in the deleted party and its signup to the deleted encounter"
        );
        Ok(())
    }

    async fn insert_enrollment_config(event_id: i64) -> laravel::Result<i64> {
        let id = db::query!(
            "INSERT INTO enrollment_config (start_time, end_time, percentage_slots, event_id, limit_to_end_time,
                   banner_text, max_waitlist_sessions, restrict_to_configured_users, allow_anonymous_enrollment)
             VALUES ('2030-04-01 00:00:00.000000', '2030-04-30 00:00:00.000000', 100, {event_id}, FALSE, '', 0,
                   FALSE, FALSE)
             RETURNING id"
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    /// The admin's change forms for models no page edits: each answers list, create, update
    /// and delete on the maintainer endpoint only; an id outside the named sphere, or none at
    /// all, is not found and writes nothing.
    #[laravel::test(app = mcp_app)]
    async fn tags_and_categories_change_only_through_the_maintainer_tier(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let maintainer = format!("Bearer {}", token(&json!({ "user_id": MAINTAINER })));
        let tool = |name: &str, arguments: Value| {
            app.post("/mcp/")
                .header("Authorization", &maintainer)
                .json(call(name, &arguments))
        };
        app.post("/mcp/organizer/")
            .header(
                "Authorization",
                format!("Bearer {}", organizer_token(MANAGER, 1, events.ours)),
            )
            .json(call(
                "create_tag_category",
                &json!({ "name": "Systems", "slug": "systems" }),
            ))
            .await
            .assert_json_path("error.code", -32602);

        let category = outcome(
            &tool("create_tag_category", json!({ "name": "Systems", "slug": "systems" }))
                .await
                .assert_json_path("result.isError", false)
                .json(),
        );
        let category_id = category["id"].as_i64().unwrap_or_default();
        tool("create_tag_category", json!({ "name": "Again", "slug": "systems" }))
            .await
            .assert_json_path("result.isError", true)
            .assert_json_path("result.content.0.text", "A tag category with this slug already exists.");
        let tag = outcome(
            &tool(
                "create_tag",
                json!({ "category_id": category_id, "name": "Mörk Borg", "slug": "mork-borg" }),
            )
            .await
            .json(),
        );
        assert_eq!(tag["name"], json!("Mörk Borg"));
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM tag WHERE search_key = 'mork borg' AND category_id = $1",
                category_id
            )
            .await?,
            1,
            "the search key follows the name, as Django's Tag.clean sets it"
        );
        tool(
            "create_tag",
            json!({ "category_id": 999, "name": "Nowhere", "slug": "nowhere" }),
        )
        .await
        .assert_json_path("result.content.0.text", "Resource not found");
        tool("update_tag", json!({ "pk": tag["id"], "name": "Mork Borg" }))
            .await
            .assert_json_path("result.isError", false);
        tool("list_tags", json!({ "search": "MORK" }))
            .await
            .assert_json_path_where::<String>("result.content.0.text", |text| text.contains("Mork Borg"));
        tool("hard_delete", hard("tag", None, &999))
            .await
            .assert_json_path("result.content.0.text", "Resource not found");
        Ok(())
    }

    /// The sphere's plan and the enrollment configs' per-person and per-domain rows reach only
    /// rows within the sphere the call names.
    #[laravel::test(app = mcp_app)]
    async fn sphere_bound_admin_records_stay_in_their_sphere(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let maintainer = format!("Bearer {}", token(&json!({ "user_id": MAINTAINER })));
        let tool = |name: &str, arguments: Value| {
            app.post("/mcp/")
                .header("Authorization", &maintainer)
                .json(call(name, &arguments))
        };

        tool("create_sphere_plan", json!({ "sphere_id": 1, "ticket_fee_bps": 351 }))
            .await
            .assert_json_path("result.isError", true);
        let plan = outcome(
            &tool(
                "create_sphere_plan",
                json!({ "sphere_id": 1, "technical_partner": true, "ticket_fee_bps": 200,
                    "paid_until": "2031-01-01T00:00:00Z" }),
            )
            .await
            .json(),
        );
        assert_eq!(plan["paid_until"], json!("2031-01-01T00:00:00Z"));
        tool("create_sphere_plan", json!({ "sphere_id": 1 }))
            .await
            .assert_json_path(
                "result.content.0.text",
                "A sphere plan with this sphere_id already exists.",
            );
        tool(
            "update_sphere_plan",
            json!({ "sphere_id": 2, "pk": plan["id"], "yearly_price": 1 }),
        )
        .await
        .assert_json_path("result.content.0.text", "Resource not found");
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM sphere_plan WHERE yearly_price IS NULL AND sphere_id = $1",
                1
            )
            .await?,
            1,
            "another sphere's call changes nothing"
        );

        let foreign_config = insert_enrollment_config(events.foreign).await?;
        let config = insert_enrollment_config(events.ours).await?;
        tool(
            "create_user_enrollment_config",
            json!({ "sphere_id": 1, "enrollment_config_id": foreign_config, "user_email": "a@example.com", "allowed_slots": 2 }),
        )
        .await
        .assert_json_path("result.content.0.text", "Resource not found");
        tool(
            "create_user_enrollment_config",
            json!({ "sphere_id": 1, "enrollment_config_id": config, "user_email": "a@example.com", "allowed_slots": 2 }),
        )
        .await
        .assert_json_path("result.isError", false);
        tool(
            "create_domain_enrollment_config",
            json!({ "sphere_id": 2, "enrollment_config_id": foreign_config, "domain": "example.com", "allowed_slots_per_user": 1 }),
        )
        .await
        .assert_json_path("result.isError", false);
        let listed = outcome(
            &tool("list_user_enrollment_configs", json!({ "sphere_id": 2 }))
                .await
                .json(),
        );
        assert_eq!(listed, json!([]), "a sphere lists only its own");
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM user_enrollment_config WHERE enrollment_config_id = $1",
                foreign_config
            )
            .await?,
            0
        );
        Ok(())
    }

    /// The enrollment windows and proposal settings an admin edits run the panel's own writes:
    /// an event outside the named sphere, or a window of another event, is not found.
    #[laravel::test(app = mcp_app)]
    async fn event_settings_change_only_within_the_named_sphere(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let maintainer = format!("Bearer {}", token(&json!({ "user_id": MAINTAINER })));
        let tool = |name: &str, arguments: Value| {
            app.post("/mcp/")
                .header("Authorization", &maintainer)
                .json(call(name, &arguments))
        };
        let ours = json!({ "sphere_id": 1, "event_id": events.ours });
        let with = |extra: Value| {
            let mut merged = ours.clone();
            if let (Some(target), Value::Object(fields)) = (merged.as_object_mut(), extra) {
                target.extend(fields);
            }
            merged
        };
        app.post("/mcp/organizer/")
            .header(
                "Authorization",
                format!("Bearer {}", organizer_token(MANAGER, 1, events.ours)),
            )
            .json(call("list_enrollment_configs", &ours))
            .await
            .assert_json_path("error.code", -32602);
        tool(
            "list_enrollment_configs",
            json!({ "sphere_id": 1, "event_id": events.foreign }),
        )
        .await
        .assert_json_path("result.content.0.text", "Resource not found");
        tool(
            "create_enrollment_config",
            with(json!({ "start_time": "2030-04-02T00:00:00Z", "end_time": "2030-04-01T00:00:00Z" })),
        )
        .await
        .assert_json_path_where::<String>("result.content.0.text", |text| text.contains("close after it opens"));
        let window = outcome(
            &tool(
                "create_enrollment_config",
                with(
                    json!({ "start_time": "2030-04-01T00:00:00Z", "end_time": "2030-04-30T00:00:00Z",
                    "percentage_slots": 50 }),
                ),
            )
            .await
            .json(),
        );
        assert_eq!(window["percentage_slots"], json!(50));
        let foreign = insert_enrollment_config(events.foreign).await?;
        tool(
            "update_enrollment_config",
            with(json!({ "pk": foreign, "percentage_slots": 10 })),
        )
        .await
        .assert_json_path("result.content.0.text", "Resource not found");
        tool("hard_delete", hard("enrollment_config", Some(1), &foreign))
            .await
            .assert_json_path("result.content.0.text", "Resource not found");
        let updated = outcome(
            &tool(
                "update_enrollment_config",
                with(json!({ "pk": window["id"], "banner_text": "Zapisy!" })),
            )
            .await
            .json(),
        );
        assert_eq!(updated["percentage_slots"], json!(50), "what was not sent stays");
        assert_eq!(updated["banner_text"], json!("Zapisy!"));
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM enrollment_config WHERE percentage_slots = 100 AND id = $1",
                foreign
            )
            .await?,
            1
        );

        Ok(())
    }

    /// Proposal settings through the panel's own write, made on first save.
    #[laravel::test(app = mcp_app)]
    async fn proposal_settings_change_only_within_the_named_sphere(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let maintainer = format!("Bearer {}", token(&json!({ "user_id": MAINTAINER })));
        let tool = |name: &str, arguments: Value| {
            app.post("/mcp/")
                .header("Authorization", &maintainer)
                .json(call(name, &arguments))
        };
        let ours = json!({ "sphere_id": 1, "event_id": events.ours });
        let with = |extra: Value| {
            let mut merged = ours.clone();
            if let (Some(target), Value::Object(fields)) = (merged.as_object_mut(), extra) {
                target.extend(fields);
            }
            merged
        };
        tool(
            "update_proposal_settings",
            with(json!({ "allow_anonymous_proposals": true })),
        )
        .await
        .assert_json_path("result.isError", false);
        tool(
            "update_proposal_settings",
            with(json!({ "description": "Zgłoś sesję" })),
        )
        .await
        .assert_json_path("result.isError", false);
        tool(
            "update_proposal_settings",
            json!({ "sphere_id": 2, "event_id": events.ours, "description": "x" }),
        )
        .await
        .assert_json_path("result.content.0.text", "Resource not found");
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM event_proposal_settings WHERE allow_anonymous_proposals AND description = 'Zgłoś sesję' AND event_id = $1",
                events.ours
            )
            .await?,
            1
        );
        Ok(())
    }

    const REFUNDS: &str = "https://api.stripe.com/v1/refunds";

    async fn insert_paid_order(event_id: i64, reference: &str) -> laravel::Result<i64> {
        let id = db::query!(
            "INSERT INTO ticket_order (reference, email, guest_client, status, currency, total, platform_fee,
                   stripe_account_id, stripe_checkout_session_id, stripe_payment_intent_id, hold_until,
                   creation_time, modification_time, buyer_id, event_id)
             VALUES ({reference}, 'buyer@example.com', 'client', 'paid', 'pln', 2500, 88, 'acct_1', {reference},
                   {reference}, '2030-01-01 00:00:00', '2030-01-01 00:00:00', '2030-01-01 00:00:00', NULL, {event_id})
             RETURNING id"
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    /// Ticket types through the panel's writes, a refund Stripe is asked for first, and an
    /// encounter through the creator's removal: a foreign id is not found and changes nothing.
    #[laravel::test(app = mcp_app)]
    async fn tickets_change_only_within_the_named_sphere(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let maintainer = format!("Bearer {}", token(&json!({ "user_id": MAINTAINER })));
        let tool = |name: &str, arguments: Value| {
            app.post("/mcp/")
                .header("Authorization", &maintainer)
                .json(call(name, &arguments))
        };
        let created = outcome(
            &tool(
                "create_ticket_type",
                json!({ "sphere_id": 1, "event_id": events.ours, "name": "Weekend", "price": 4500 }),
            )
            .await
            .json(),
        );
        tool(
            "create_ticket_type",
            json!({ "sphere_id": 1, "event_id": events.ours, "name": "Cheap", "price": 100 }),
        )
        .await
        .assert_json_path("result.isError", true);
        tool(
            "update_ticket_type",
            json!({ "sphere_id": 2, "event_id": events.foreign, "pk": created["id"], "is_archived": true }),
        )
        .await
        .assert_json_path("result.content.0.text", "Resource not found");
        let archived = outcome(
            &tool(
                "update_ticket_type",
                json!({ "sphere_id": 1, "event_id": events.ours, "pk": created["id"], "is_archived": true }),
            )
            .await
            .json(),
        );
        assert_eq!(archived["is_archived"], json!(true));
        assert_eq!(archived["price"], json!(4500), "what was not sent stays");

        let stripe = laravel::http::client::fake()
            .with(REFUNDS, json!({"id": "re_fake", "object": "refund"}))
            .prevent_stray_requests();
        let order = insert_paid_order(events.ours, "pi_ours").await?;
        let foreign = insert_paid_order(events.foreign, "pi_theirs").await?;
        tool("refund_ticket_order", json!({ "sphere_id": 1, "pk": foreign }))
            .await
            .assert_json_path("result.content.0.text", "Resource not found");
        tool("refund_ticket_order", json!({ "sphere_id": 1, "pk": order }))
            .await
            .assert_json_path("result.isError", false);
        tool("refund_ticket_order", json!({ "sphere_id": 1, "pk": order }))
            .await
            .assert_json_path("result.content.0.text", "Only a paid order can be refunded.");
        let refunded = "SELECT COUNT(*) FROM ticket_order WHERE status = 'refunded' AND guest_client = '' AND id = $1";
        assert_eq!(count(refunded, order).await?, 1);
        assert_eq!(count(refunded, foreign).await?, 0);
        let asked = stripe.sent().iter().filter(|request| request.url() == REFUNDS).count();
        assert_eq!(asked, 1, "Stripe is asked once, for the order refunded");
        let orders = outcome(&tool("list_ticket_orders", json!({ "sphere_id": 1 })).await.json());
        assert_eq!(orders[0]["status"], json!("refunded"));
        assert_eq!(
            orders.as_array().map(Vec::len),
            Some(1),
            "another sphere's order is not listed"
        );

        Ok(())
    }

    /// An encounter through the creator's removal, and its fields as the admin edits them.
    #[laravel::test(app = mcp_app)]
    async fn an_encounter_changes_only_within_the_named_sphere(app: Application) -> laravel::Result<()> {
        seed().await?;
        let maintainer = format!("Bearer {}", token(&json!({ "user_id": MAINTAINER })));
        let tool = |name: &str, arguments: Value| {
            app.post("/mcp/")
                .header("Authorization", &maintainer)
                .json(call(name, &arguments))
        };
        db::query!(
            "INSERT INTO encounter (id, title, description, game, start_time, place, max_participants, share_code,
                   header_image, creation_time, creator_id, sphere_id, header_image_original_name, is_public)
             VALUES (7, 'Theirs', '', '', '2030-05-01 10:00:00', '', 4, 'CCCCCC', '', '2030-01-01 00:00:00', 3, 2, '', TRUE)"
        )
        .insert()
        .await?;
        tool("hard_delete", hard("encounter", Some(1), &7))
            .await
            .assert_json_path("result.content.0.text", "Resource not found");
        tool(
            "update_encounter",
            json!({ "sphere_id": 2, "pk": 7, "title": "Renamed" }),
        )
        .await
        .assert_json_path("result.isError", false);
        tool("hard_delete", hard("encounter", Some(2), &7))
            .await
            .assert_json_path("result.isError", false);
        assert_eq!(count("SELECT COUNT(*) FROM encounter WHERE id = $1", 7).await?, 0);
        Ok(())
    }

    /// The lookups that find a record before a change, across spheres.
    #[laravel::test(app = mcp_app)]
    async fn an_admin_finds_accounts_events_and_reports(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let maintainer = format!("Bearer {}", token(&json!({ "user_id": MAINTAINER })));
        let tool = |name: &str, arguments: Value| {
            app.post("/mcp/")
                .header("Authorization", &maintainer)
                .json(call(name, &arguments))
        };
        let found = outcome(&tool("find_users", json!({ "query": "USER3" })).await.json());
        assert_eq!(found[0]["id"], json!(STRANGER));
        assert_eq!(found.as_array().map(Vec::len), Some(1));
        let ours = events.ours;
        db::query!("UPDATE event SET deleted_at = '2030-02-01 00:00:00.000000' WHERE id = {ours}")
            .update()
            .await?;
        let events_found = outcome(&tool("find_events", json!({ "query": "our" })).await.json());
        assert_eq!(
            events_found[0]["deleted_at"],
            json!("2030-02-01T00:00:00Z"),
            "deleted events are found"
        );
        for name in [
            "list_content_notices",
            "list_chat_reports",
            "list_statements_of_reasons",
            "list_external_tools",
            "list_tag_categories",
        ] {
            tool(name, json!({}))
                .await
                .assert_json_path("result.content.0.text", "[]");
        }
        tool("list_payout_accounts", json!({ "sphere_id": 1 }))
            .await
            .assert_json_path("result.content.0.text", "[]");
        tool("list_payout_accounts", json!({ "sphere_id": 99 }))
            .await
            .assert_json_path("result.content.0.text", "Resource not found");
        Ok(())
    }

    /// Account, site, sphere, category and facilitator fields as the admin's change forms set
    /// them: a taken unique value, an unknown id or another sphere's row is refused.
    #[laravel::test(app = mcp_app)]
    async fn account_and_sphere_fields_change_as_named(app: Application) -> laravel::Result<()> {
        seed().await?;
        let maintainer = format!("Bearer {}", token(&json!({ "user_id": MAINTAINER })));
        let tool = |name: &str, arguments: Value| {
            app.post("/mcp/")
                .header("Authorization", &maintainer)
                .json(call(name, &arguments))
        };
        tool("update_user", json!({ "pk": STRANGER, "username": "user1" }))
            .await
            .assert_json_path("result.content.0.text", "A account with this username already exists.");
        tool("update_user", json!({ "pk": 999, "name": "Nobody" }))
            .await
            .assert_json_path("result.content.0.text", "Resource not found");
        tool(
            "update_user",
            json!({ "pk": STRANGER, "name": "Trzeci", "manager_id": MANAGER }),
        )
        .await
        .assert_json_path("result.isError", false);
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM \"user\" WHERE name = 'Trzeci' AND manager_id = 1 AND id = $1",
                STRANGER
            )
            .await?,
            1
        );
        let site = outcome(
            &tool("create_site", json!({ "domain": "new.test", "name": "New" }))
                .await
                .json(),
        );
        tool("update_sphere", json!({ "sphere_id": 1, "pk": 2, "name": "Taken" }))
            .await
            .assert_json_path("result.content.0.text", "Resource not found");
        tool("update_sphere", json!({ "sphere_id": 1, "pk": 1, "site_id": 2 }))
            .await
            .assert_json_path("result.content.0.text", "A sphere with this site_id already exists.");
        tool(
            "update_sphere",
            json!({ "sphere_id": 1, "pk": 1, "site_id": site["id"] }),
        )
        .await
        .assert_json_path("result.isError", false);
        tool(
            "update_proposal_category",
            json!({ "sphere_id": 1, "pk": 999, "name": "x" }),
        )
        .await
        .assert_json_path("result.content.0.text", "Resource not found");
        tool(
            "update_facilitator",
            json!({ "sphere_id": 1, "pk": 999, "display_name": "x" }),
        )
        .await
        .assert_json_path("result.content.0.text", "Resource not found");
        Ok(())
    }

    async fn insert_facilitator(event_id: i64, slug: &str) -> laravel::Result<i64> {
        let id = db::query!(
            "INSERT INTO facilitator (display_name, slug, event_id, accreditation_type, internal_comment, ident,
                   is_collective)
             VALUES ({slug}, {slug}, {event_id}, 'none', '', '', FALSE)
             RETURNING id"
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    async fn insert_time_slot(event_id: i64) -> laravel::Result<i64> {
        let id = db::query!(
            "INSERT INTO time_slot (start_time, end_time, event_id)
             VALUES ('2030-05-01 10:00:00', '2030-05-01 12:00:00', {event_id})
             RETURNING id"
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    async fn insert_track(event_id: i64, slug: &str) -> laravel::Result<i64> {
        let id = db::query!(
            "INSERT INTO track (name, slug, is_public, creation_time, modification_time, event_id)
             VALUES ({slug}, {slug}, TRUE, '2030-01-01 00:00:00', '2030-01-01 00:00:00', {event_id})
             RETURNING id"
        )
        .insert_returning_id()
        .await?;
        Ok(id.unwrap_or_default())
    }

    async fn text_of(sql: &'static str, id: i64) -> laravel::Result<String> {
        Ok(db::default_connection()?
            .query(sql)
            .bind(id)
            .scalar::<String>()
            .await?
            .unwrap_or_default())
    }

    /// The fields only Django's admin sets on a facilitator, a category, a space and a session
    /// change through the maintainer tier, within the sphere the call names: a row, an event or
    /// a related row of another sphere is not found, and nothing is written.
    #[laravel::test(app = mcp_app)]
    async fn admin_only_fields_change_within_the_named_sphere(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let second = insert_event(1, "second").await?;
        let maintainer = maintainer();
        let tool = |name: &str, arguments: Value| {
            app.post("/mcp/")
                .header("Authorization", &maintainer)
                .json(call(name, &arguments))
        };
        let not_found = "Resource not found";

        let host = insert_facilitator(events.ours, "host").await?;
        let theirs = insert_facilitator(events.foreign, "theirs").await?;
        let changed = outcome(
            &tool(
                "update_facilitator",
                json!({ "sphere_id": 1, "pk": host, "accreditation_type": "guest", "ident": "row-7",
                    "user_id": STRANGER, "deleted_at": "2030-02-01T10:00:00Z", "event_id": second }),
            )
            .await
            .json(),
        );
        assert_eq!(
            (
                &changed["accreditation_type"],
                &changed["ident"],
                &changed["event_id"],
                &changed["deleted_at"]
            ),
            (
                &json!("guest"),
                &json!("row-7"),
                &json!(second),
                &json!("2030-02-01T10:00:00Z")
            )
        );
        for refused in [
            json!({ "sphere_id": 1, "pk": host, "event_id": events.foreign }),
            json!({ "sphere_id": 1, "pk": theirs, "ident": "taken" }),
            json!({ "sphere_id": 1, "pk": host, "guild_id": 999 }),
        ] {
            tool("update_facilitator", refused)
                .await
                .assert_json_path("result.content.0.text", not_found);
        }
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM facilitator WHERE event_id = $1 AND ident = 'row-7'",
                second
            )
            .await?,
            1,
            "the refused calls moved and renamed nothing"
        );
        assert_eq!(
            text_of("SELECT ident FROM facilitator WHERE id = $1", theirs).await?,
            ""
        );

        Ok(())
    }

    /// A category's lengths, claim window and event change as its page keeps them.
    #[laravel::test(app = mcp_app)]
    async fn a_categorys_admin_fields_change_within_the_named_sphere(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let second = insert_event(1, "second").await?;
        let maintainer = maintainer();
        let tool = |name: &str, arguments: Value| {
            app.post("/mcp/")
                .header("Authorization", &maintainer)
                .json(call(name, &arguments))
        };

        let category = insert_category(events.ours, "rpg").await?;
        let lengths = outcome(
            &tool(
                "update_proposal_category",
                json!({ "sphere_id": 1, "pk": category, "durations": ["PT90M", "PT2H", "PT1H30M"],
                    "offer_claim_window_minutes": 45, "event_id": second }),
            )
            .await
            .json(),
        );
        assert_eq!(
            lengths["durations"],
            json!(["PT1H30M", "PT2H"]),
            "as the category page keeps them"
        );
        assert_eq!(lengths["offer_claim_window_minutes"], json!(45));
        assert_eq!(lengths["event_id"], json!(second));
        for refused in [
            json!({ "sphere_id": 1, "pk": category, "durations": ["two hours"] }),
            json!({ "sphere_id": 1, "pk": category, "offer_claim_window_minutes": 0 }),
        ] {
            tool("update_proposal_category", refused)
                .await
                .assert_json_path("result.isError", true);
        }
        assert_eq!(
            text_of(
                "SELECT CAST(durations AS TEXT) FROM proposal_category WHERE id = $1",
                category
            )
            .await?
            .replace(' ', ""),
            r#"["PT1H30M","PT2H"]"#
        );

        Ok(())
    }

    /// A space's slug, orders and event change only for a space of the named sphere.
    #[laravel::test(app = mcp_app)]
    async fn a_spaces_placement_changes_within_the_named_sphere(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let second = insert_event(1, "second").await?;
        let maintainer = maintainer();
        let tool = |name: &str, arguments: Value| {
            app.post("/mcp/")
                .header("Authorization", &maintainer)
                .json(call(name, &arguments))
        };
        let not_found = "Resource not found";

        let room = insert_space(events.ours, "hall").await?;
        let annex = insert_space(events.foreign, "annex").await?;
        let placed = outcome(
            &tool(
                "admin_update_space",
                json!({ "sphere_id": 1, "pk": room, "slug": "great-hall", "order": 4, "programme_order": 2,
                    "event_id": second }),
            )
            .await
            .json(),
        );
        assert_eq!(
            (
                &placed["slug"],
                &placed["order"],
                &placed["programme_order"],
                &placed["event_id"]
            ),
            (&json!("great-hall"), &json!(4), &json!(2), &json!(second))
        );
        tool("admin_update_space", json!({ "sphere_id": 1, "pk": annex, "order": 9 }))
            .await
            .assert_json_path("result.content.0.text", not_found);
        assert_eq!(count(r#"SELECT "order" FROM space WHERE id = $1"#, annex).await?, 0);
        Ok(())
    }

    /// A session's admin-only fields and its many-to-many sets, an agenda item's session, and
    /// the rows an admin moves between events and spheres.
    #[laravel::test(app = mcp_app)]
    async fn sessions_and_moves_stay_within_the_named_sphere(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let maintainer = maintainer();
        let tool = |name: &str, arguments: Value| {
            app.post("/mcp/")
                .header("Authorization", &maintainer)
                .json(call(name, &arguments))
        };
        let not_found = "Resource not found";

        let talk = insert_session(events.ours, "talk").await?;
        let foreign = insert_session(events.foreign, "theirs").await?;
        let host = insert_facilitator(events.ours, "host").await?;
        let stranger = insert_facilitator(events.foreign, "stranger").await?;
        let slot = insert_time_slot(events.ours).await?;
        let track = insert_track(events.ours, "main").await?;
        let category = insert_category(events.ours, "rpg").await?;
        let saved = outcome(
            &tool(
                "admin_update_session",
                json!({ "sphere_id": 1, "pk": talk, "title": "Smoki", "slug": "smoki", "status": "on_hold",
                    "category_id": category, "presenter_id": STRANGER, "contact_email": "a@example.com",
                    "contact_language": "en", "duration": "PT2H", "participants_limit": 6, "min_age": 16,
                    "ident": "row-1", "schedule_confirmed": true, "description": "Long",
                    "acceptance_mailed_at": "2030-03-01T09:00:00Z", "deleted_at": null,
                    "facilitators": [host, host], "time_slots": [slot], "tracks": [track] }),
            )
            .await
            .json(),
        );
        assert_eq!(
            (
                &saved["title"],
                &saved["status"],
                &saved["category_id"],
                &saved["min_age"]
            ),
            (&json!("Smoki"), &json!("on_hold"), &json!(category), &json!(16))
        );
        assert_eq!(
            (&saved["facilitators"], &saved["time_slots"], &saved["tracks"]),
            (&json!([host]), &json!([slot]), &json!([track]))
        );
        for refused in [
            json!({ "sphere_id": 1, "pk": talk, "facilitators": [stranger], "title": "Taken" }),
            json!({ "sphere_id": 1, "pk": foreign, "title": "Taken" }),
            json!({ "sphere_id": 1, "pk": talk, "event_id": events.foreign }),
        ] {
            tool("admin_update_session", refused)
                .await
                .assert_json_path("result.content.0.text", not_found);
        }
        assert_eq!(text_of("SELECT title FROM session WHERE id = $1", talk).await?, "Smoki");
        assert_eq!(
            text_of("SELECT title FROM session WHERE id = $1", foreign).await?,
            "theirs"
        );
        assert_eq!(
            count(
                "SELECT facilitator_id FROM session_facilitators WHERE session_id = $1",
                talk
            )
            .await?,
            host
        );
        tool(
            "admin_update_session",
            json!({ "sphere_id": 1, "pk": talk, "facilitators": [] }),
        )
        .await
        .assert_json_path("result.isError", false);
        assert_eq!(
            count("SELECT COUNT(*) FROM session_facilitators WHERE session_id = $1", talk).await?,
            0
        );

        Ok(())
    }

    /// An agenda item is listed, handed to another session and deleted only within its sphere.
    #[laravel::test(app = mcp_app)]
    async fn an_agenda_item_changes_within_the_named_sphere(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let maintainer = maintainer();
        let tool = |name: &str, arguments: Value| {
            app.post("/mcp/")
                .header("Authorization", &maintainer)
                .json(call(name, &arguments))
        };
        let not_found = "Resource not found";
        let talk = insert_session(events.ours, "talk").await?;
        let other = insert_session(events.ours, "other").await?;
        let foreign = insert_session(events.foreign, "theirs").await?;
        tool(
            "admin_update_session",
            json!({ "sphere_id": 1, "pk": other, "slug": "talk" }),
        )
        .await
        .assert_json_path(
            "result.content.0.text",
            "A session with this slug and event_id already exists.",
        );
        let room = insert_space(events.ours, "hall").await?;
        let placed = db::query!(
            "INSERT INTO agenda_item (session_id, space_id, start_time, end_time)
             VALUES ({talk}, {room}, '2030-05-01 10:00:00', '2030-05-01 12:00:00')
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();
        let listed = outcome(&tool("list_agenda_items", json!({ "sphere_id": 1 })).await.json());
        assert_eq!(listed[0]["session_id"], json!(talk));
        assert_eq!(listed[0]["start_time"], json!("2030-05-01T10:00:00Z"));
        assert_eq!(
            outcome(&tool("list_agenda_items", json!({ "sphere_id": 2 })).await.json()),
            json!([])
        );
        for refused in [
            json!({ "sphere_id": 1, "pk": placed, "session_id": foreign }),
            json!({ "sphere_id": 2, "pk": placed, "session_id": foreign }),
        ] {
            tool("update_agenda_item", refused)
                .await
                .assert_json_path("result.content.0.text", not_found);
        }
        tool(
            "update_agenda_item",
            json!({ "sphere_id": 1, "pk": placed, "session_id": other }),
        )
        .await
        .assert_json_path("result.isError", false);
        assert_eq!(
            count("SELECT session_id FROM agenda_item WHERE id = $1", placed).await?,
            other
        );
        tool("hard_delete", hard("agenda_item", Some(2), &placed))
            .await
            .assert_json_path("result.content.0.text", not_found);
        assert_eq!(
            count("SELECT COUNT(*) FROM agenda_item WHERE id = $1", placed).await?,
            1
        );
        tool("hard_delete", hard("agenda_item", Some(1), &placed))
            .await
            .assert_json_path("result.isError", false);
        assert_eq!(
            count("SELECT COUNT(*) FROM agenda_item WHERE id = $1", placed).await?,
            0
        );

        Ok(())
    }

    /// An enrollment config moves between a sphere's events, and an event between spheres.
    #[laravel::test(app = mcp_app)]
    async fn configs_and_events_move_only_where_the_call_may(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let second = insert_event(1, "second").await?;
        let maintainer = maintainer();
        let tool = |name: &str, arguments: Value| {
            app.post("/mcp/")
                .header("Authorization", &maintainer)
                .json(call(name, &arguments))
        };
        let not_found = "Resource not found";

        let config = insert_enrollment_config(events.ours).await?;
        tool(
            "move_enrollment_config",
            json!({ "sphere_id": 1, "pk": config, "event_id": events.foreign }),
        )
        .await
        .assert_json_path("result.content.0.text", not_found);
        tool(
            "move_enrollment_config",
            json!({ "sphere_id": 1, "pk": config, "event_id": second }),
        )
        .await
        .assert_json_path("result.isError", false);
        assert_eq!(
            count("SELECT event_id FROM enrollment_config WHERE id = $1", config).await?,
            second
        );

        tool(
            "move_event",
            json!({ "sphere_id": 1, "pk": second, "to_sphere_id": 999 }),
        )
        .await
        .assert_json_path("result.content.0.text", not_found);
        tool("move_event", json!({ "sphere_id": 2, "pk": second, "to_sphere_id": 2 }))
            .await
            .assert_json_path("result.content.0.text", not_found);
        assert_eq!(count("SELECT sphere_id FROM event WHERE id = $1", second).await?, 1);
        tool("move_event", json!({ "sphere_id": 1, "pk": second, "to_sphere_id": 2 }))
            .await
            .assert_json_path("result.isError", false);
        assert_eq!(count("SELECT sphere_id FROM event WHERE id = $1", second).await?, 2);
        Ok(())
    }

    /// A payout account is added, changed and moved, a plan moved, proposal settings listed
    /// and moved and a ticket type's admin-only fields set, each within its sphere.
    #[laravel::test(app = mcp_app)]
    async fn payouts_plans_and_tickets_stay_within_the_named_sphere(app: Application) -> laravel::Result<()> {
        seed().await?;
        let maintainer = maintainer();
        let tool = |name: &str, arguments: Value| {
            app.post("/mcp/")
                .header("Authorization", &maintainer)
                .json(call(name, &arguments))
        };
        let not_found = "Resource not found";

        tool("create_payout_account", json!({ "sphere_id": 1 }))
            .await
            .assert_json_path("result.isError", true);
        let account = outcome(
            &tool(
                "create_payout_account",
                json!({ "sphere_id": 1, "stripe_account_id": "acct_one", "charges_enabled": true }),
            )
            .await
            .json(),
        );
        assert_eq!(
            (
                &account["stripe_account_id"],
                &account["charges_enabled"],
                &account["payouts_enabled"]
            ),
            (&json!("acct_one"), &json!(true), &json!(false))
        );
        tool(
            "create_payout_account",
            json!({ "sphere_id": 2, "stripe_account_id": "acct_one" }),
        )
        .await
        .assert_json_path(
            "result.content.0.text",
            "A payout account with this stripe_account_id already exists.",
        );
        tool(
            "update_payout_account",
            json!({ "sphere_id": 2, "pk": account["id"], "payouts_enabled": true }),
        )
        .await
        .assert_json_path("result.content.0.text", not_found);
        tool(
            "update_payout_account",
            json!({ "sphere_id": 1, "pk": account["id"], "to_sphere_id": 2 }),
        )
        .await
        .assert_json_path("result.isError", false);
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM payout_account WHERE payouts_enabled = FALSE AND sphere_id = $1",
                2
            )
            .await?,
            1,
            "moved, and the refused call changed nothing"
        );

        Ok(())
    }

    /// A plan does not move onto a sphere that has one; proposal settings are listed and moved.
    #[laravel::test(app = mcp_app)]
    async fn plans_and_proposal_settings_stay_within_the_named_sphere(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let second = insert_event(1, "second").await?;
        let maintainer = maintainer();
        let tool = |name: &str, arguments: Value| {
            app.post("/mcp/")
                .header("Authorization", &maintainer)
                .json(call(name, &arguments))
        };
        let not_found = "Resource not found";

        let plan = outcome(&tool("create_sphere_plan", json!({ "sphere_id": 1 })).await.json());
        tool("create_sphere_plan", json!({ "sphere_id": 2 }))
            .await
            .assert_json_path("result.isError", false);
        tool(
            "update_sphere_plan",
            json!({ "sphere_id": 1, "pk": plan["id"], "to_sphere_id": 2 }),
        )
        .await
        .assert_json_path(
            "result.content.0.text",
            "A sphere plan with this sphere_id already exists.",
        );
        assert_eq!(
            count("SELECT COUNT(*) FROM sphere_plan WHERE sphere_id = $1", 1).await?,
            1
        );

        db::query!(
            "INSERT INTO event_proposal_settings (description, event_id, allow_anonymous_proposals)
             VALUES ('Send us games', {events.ours}, TRUE)"
        )
        .insert()
        .await?;
        let settings = outcome(&tool("list_proposal_settings", json!({ "sphere_id": 1 })).await.json());
        assert_eq!(
            (
                &settings[0]["event_id"],
                &settings[0]["description"],
                &settings[0]["allow_anonymous_proposals"]
            ),
            (&json!(events.ours), &json!("Send us games"), &json!(true))
        );
        assert_eq!(
            outcome(&tool("list_proposal_settings", json!({ "sphere_id": 2 })).await.json()),
            json!([])
        );
        tool(
            "move_proposal_settings",
            json!({ "sphere_id": 1, "pk": settings[0]["id"], "event_id": events.foreign }),
        )
        .await
        .assert_json_path("result.content.0.text", not_found);
        tool(
            "move_proposal_settings",
            json!({ "sphere_id": 1, "pk": settings[0]["id"], "event_id": second }),
        )
        .await
        .assert_json_path("result.isError", false);
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM event_proposal_settings WHERE event_id = $1",
                second
            )
            .await?,
            1
        );

        Ok(())
    }

    /// A ticket type's currency, order and event are the admin's to set, within the sphere.
    #[laravel::test(app = mcp_app)]
    async fn a_ticket_types_admin_fields_change_within_the_named_sphere(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let second = insert_event(1, "second").await?;
        let maintainer = maintainer();
        let tool = |name: &str, arguments: Value| {
            app.post("/mcp/")
                .header("Authorization", &maintainer)
                .json(call(name, &arguments))
        };
        let not_found = "Resource not found";

        let ticket = outcome(
            &tool(
                "create_ticket_type",
                json!({ "sphere_id": 1, "event_id": events.ours, "name": "Day pass", "price": 1000 }),
            )
            .await
            .json(),
        );
        tool(
            "admin_update_ticket_type",
            json!({ "sphere_id": 2, "pk": ticket["id"], "currency": "EUR" }),
        )
        .await
        .assert_json_path("result.content.0.text", not_found);
        let priced = outcome(
            &tool(
                "admin_update_ticket_type",
                json!({ "sphere_id": 1, "pk": ticket["id"], "currency": "EUR", "order": 3, "event_id": second }),
            )
            .await
            .json(),
        );
        assert_eq!(
            (&priced["currency"], &priced["order"], &priced["event_id"]),
            (&json!("EUR"), &json!(3), &json!(second))
        );
        Ok(())
    }

    struct Programme {
        talk: i64,
        kept: i64,
        foreign: i64,
        host: i64,
        room: i64,
        category: i64,
    }

    /// Two sessions of our event run by one host in one room, the second in a category, and a
    /// session of the other sphere's event.
    async fn placed_programme(events: &Events) -> laravel::Result<Programme> {
        let talk = insert_session(events.ours, "talk").await?;
        let kept = insert_session(events.ours, "kept").await?;
        let foreign = insert_session(events.foreign, "theirs").await?;
        let host = insert_facilitator(events.ours, "host").await?;
        let room = insert_space(events.ours, "hall").await?;
        let category = insert_category(events.ours, "rpg").await?;
        db::query!(
            "INSERT INTO session_facilitators (session_id, facilitator_id) VALUES ({talk}, {host}), ({kept}, {host})"
        )
        .insert()
        .await?;
        db::query!(
            "INSERT INTO agenda_item (session_id, space_id, start_time, end_time)
             VALUES ({talk}, {room}, '2030-05-01 10:00:00', '2030-05-01 12:00:00'),
                    ({kept}, {room}, '2030-05-01 12:00:00', '2030-05-01 14:00:00')"
        )
        .insert()
        .await?;
        db::query!("UPDATE session SET category_id = {category} WHERE id = {kept}")
            .update()
            .await?;
        Ok(Programme {
            talk,
            kept,
            foreign,
            host,
            room,
            category,
        })
    }

    /// Django admin's delete, through its collector: the row goes with what cascades from it,
    /// and a row of another sphere is not found and stays.
    #[laravel::test(app = mcp_app)]
    async fn an_admin_delete_takes_what_cascades_within_the_named_sphere(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let maintainer = maintainer();
        let tool = |name: &str, arguments: Value| {
            app.post("/mcp/")
                .header("Authorization", &maintainer)
                .json(call(name, &arguments))
        };
        let not_found = "Resource not found";
        let Programme {
            talk,
            kept,
            foreign,
            host,
            room,
            category,
        } = placed_programme(&events).await?;

        for (model, pk) in [("session", talk), ("space", room), ("facilitator", host)] {
            tool("hard_delete", hard(model, Some(2), &pk))
                .await
                .assert_json_path("result.content.0.text", not_found);
        }
        assert_eq!(
            count("SELECT COUNT(*) FROM agenda_item WHERE space_id = $1", room).await?,
            2
        );

        tool("hard_delete", hard("session", Some(1), &talk))
            .await
            .assert_json_path("result.isError", false);
        assert_eq!(count("SELECT COUNT(*) FROM session WHERE id = $1", talk).await?, 0);
        assert_eq!(
            count("SELECT COUNT(*) FROM agenda_item WHERE session_id = $1", talk).await?,
            0
        );
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM session_facilitators WHERE facilitator_id = $1",
                host
            )
            .await?,
            1,
            "the other session keeps its host"
        );
        tool("hard_delete", hard("space", Some(1), &room))
            .await
            .assert_json_path("result.isError", false);
        assert_eq!(
            count("SELECT COUNT(*) FROM agenda_item WHERE session_id = $1", kept).await?,
            0,
            "a room takes its placements, as Django's cascade does"
        );
        assert_eq!(count("SELECT COUNT(*) FROM session WHERE id = $1", kept).await?, 1);
        tool("hard_delete", hard("facilitator", Some(1), &host))
            .await
            .assert_json_path("result.isError", false);
        assert_eq!(
            count("SELECT COUNT(*) FROM session_facilitators WHERE session_id = $1", kept).await?,
            0
        );
        tool("hard_delete", hard("proposal_category", Some(1), &category))
            .await
            .assert_json_path("result.isError", false);
        assert_eq!(
            count("SELECT COUNT(*) FROM session WHERE id = $1", kept).await?,
            0,
            "a category takes its sessions, as Django's cascade does"
        );
        assert_eq!(count("SELECT COUNT(*) FROM session WHERE id = $1", foreign).await?, 1);
        Ok(())
    }

    /// An event, a site and a sphere go only where nothing protected holds them.
    #[laravel::test(app = mcp_app)]
    async fn a_protected_row_refuses_the_delete_and_a_sphere_takes_its_events(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        let maintainer = maintainer();
        let tool = |name: &str, arguments: Value| {
            app.post("/mcp/")
                .header("Authorization", &maintainer)
                .json(call(name, &arguments))
        };
        let not_found = "Resource not found";
        let ticket = outcome(
            &tool(
                "create_ticket_type",
                json!({ "sphere_id": 1, "event_id": events.ours, "name": "Day pass", "price": 1000 }),
            )
            .await
            .json(),
        );
        tool("hard_delete", hard("site", None, &1)).await.assert_json_path(
            "result.content.0.text",
            "Cannot delete the site: rows of sphere are protected from it.",
        );
        assert_eq!(count("SELECT COUNT(*) FROM django_site WHERE id = $1", 1).await?, 1);
        tool("hard_delete", hard("event", Some(1), &events.foreign))
            .await
            .assert_json_path("result.content.0.text", not_found);
        tool("hard_delete", hard("ticket_type", Some(2), &ticket["id"]))
            .await
            .assert_json_path("result.content.0.text", not_found);
        assert_eq!(
            count("SELECT COUNT(*) FROM ticket_type WHERE event_id = $1", events.ours).await?,
            1
        );
        tool("hard_delete", hard("ticket_type", Some(1), &ticket["id"]))
            .await
            .assert_json_path("result.isError", false);
        insert_space(events.ours, "hall").await?;
        tool("hard_delete", hard("event", Some(1), &events.ours))
            .await
            .assert_json_path("result.isError", false);
        assert_eq!(
            count("SELECT COUNT(*) FROM space WHERE event_id = $1", events.ours).await?,
            0
        );

        tool("hard_delete", hard("sphere", Some(1), &2))
            .await
            .assert_json_path("result.content.0.text", not_found);
        tool("hard_delete", hard("sphere", Some(2), &2))
            .await
            .assert_json_path("result.isError", false);
        assert_eq!(
            count("SELECT COUNT(*) FROM event WHERE id = $1", events.foreign).await?,
            0
        );
        assert_eq!(count("SELECT COUNT(*) FROM sphere WHERE id = $1", 1).await?, 1);
        tool("hard_delete", hard("site", None, &2))
            .await
            .assert_json_path("result.isError", false);
        Ok(())
    }

    /// A session's cover and its answers to its event's fields are the admin's to set, for a
    /// session of the named sphere and a field of the session's own event.
    #[laravel::test(app = mcp_app)]
    async fn a_cover_and_a_field_answer_land_only_on_the_named_spheres_session(
        app: Application,
    ) -> laravel::Result<()> {
        let events = seed().await?;
        let maintainer = maintainer();
        let tool = |name: &str, arguments: Value| {
            app.post("/mcp/")
                .header("Authorization", &maintainer)
                .json(call(name, &arguments))
        };
        let not_found = "Resource not found";
        let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC";
        let talk = insert_session(events.ours, "talk").await?;
        let foreign = insert_session(events.foreign, "theirs").await?;
        let image = |pk: i64, content: &str| json!({ "sphere_id": 1, "kind": "session_cover", "pk": pk, "filename": "c.png", "content_base64": content });
        tool("set_admin_image", image(foreign, png))
            .await
            .assert_json_path("result.content.0.text", not_found);
        tool("set_admin_image", image(talk, "bm90IGFuIGltYWdl"))
            .await
            .assert_json_path("result.isError", true);
        let set = outcome(&tool("set_admin_image", image(talk, png)).await.json());
        assert_eq!(set["original_name"], json!("c.png"));
        assert_eq!(
            text_of("SELECT cover_image FROM session WHERE id = $1", talk).await?,
            set["image"].as_str().unwrap_or_default()
        );
        assert_eq!(
            text_of("SELECT cover_image FROM session WHERE id = $1", foreign).await?,
            ""
        );

        let field = |event_id: i64| async move {
            db::query!(
                r#"INSERT INTO session_field (name, slug, field_type, "order", event_id, is_multiple, allow_custom,
                       help_text, question, max_length, icon, is_public, show_on_cards)
                   VALUES ('System', 'system', 'text', 0, {event_id}, FALSE, FALSE, '', '', 0, '', TRUE, FALSE)
                   RETURNING id"#
            )
            .insert_returning_id()
            .await
        };
        let ours = field(events.ours).await?.unwrap_or_default();
        let theirs = field(events.foreign).await?.unwrap_or_default();
        let answer = |session_id: i64, field_id: i64, value: Value| json!({ "sphere_id": 1, "session_id": session_id, "field_id": field_id, "value": value });
        for refused in [
            answer(talk, theirs, json!("D&D")),
            answer(foreign, theirs, json!("D&D")),
        ] {
            tool("set_session_field_value", refused)
                .await
                .assert_json_path("result.content.0.text", not_found);
        }
        assert_eq!(
            count("SELECT COUNT(*) FROM session_field_value WHERE field_id <> $1", 0).await?,
            0
        );
        for value in [json!("D&D"), json!("Dread")] {
            tool("set_session_field_value", answer(talk, ours, value))
                .await
                .assert_json_path("result.isError", false);
        }
        assert_eq!(
            text_of(
                "SELECT CAST(value AS TEXT) FROM session_field_value WHERE session_id = $1",
                talk
            )
            .await?,
            r#""Dread""#
        );
        tool("set_session_field_value", answer(talk, ours, Value::Null))
            .await
            .assert_json_path("result.isError", false);
        assert_eq!(
            count("SELECT COUNT(*) FROM session_field_value WHERE session_id = $1", talk).await?,
            0
        );
        Ok(())
    }

    /// NOTE: the seed names its spheres' and accounts' ids, which leaves Postgres's sequences
    /// behind them; a row the application adds would take an id the seed already used.
    async fn sequences_follow_the_seed() -> laravel::Result<()> {
        let connection = db::default_connection()?;
        if connection.driver() == db::Driver::Postgres {
            for sql in [
                r#"SELECT setval(pg_get_serial_sequence('"sphere"', 'id'), (SELECT MAX(id) FROM "sphere"))"#,
                r#"SELECT setval(pg_get_serial_sequence('"user"', 'id'), (SELECT MAX(id) FROM "user"))"#,
            ] {
                connection.query(sql).scalar::<i64>().await?;
            }
        }
        Ok(())
    }

    /// Django admin's add forms for a sphere, an account, a ticket order and a chat report: the
    /// columns the form leaves alone take Django's defaults, and what a new row names must be
    /// there, in the sphere the call names where it sits in one.
    #[laravel::test(app = mcp_app)]
    async fn the_admins_add_forms_make_rows_with_djangos_defaults(app: Application) -> laravel::Result<()> {
        let events = seed().await?;
        sequences_follow_the_seed().await?;
        let maintainer = maintainer();
        let tool = |name: &str, arguments: Value| {
            app.post("/mcp/")
                .header("Authorization", &maintainer)
                .json(call(name, &arguments))
        };
        let not_found = "Resource not found";

        tool("create_sphere", json!({ "name": "Twin", "site_id": 1 }))
            .await
            .assert_json_path("result.content.0.text", "A sphere with this site_id already exists.");
        let site = outcome(
            &tool("create_site", json!({ "domain": "new.test", "name": "New" }))
                .await
                .json(),
        );
        let sphere = outcome(
            &tool("create_sphere", json!({ "name": "New", "site_id": site["id"] }))
                .await
                .json(),
        );
        assert_eq!(
            text_of(
                "SELECT visibility || '/' || encounters_policy FROM sphere WHERE id = $1",
                sphere["id"].as_i64().unwrap_or_default()
            )
            .await?,
            "public/none"
        );

        let account = outcome(&tool("create_user", json!({ "email": "buyer@new.test" })).await.json());
        let account_id = account["id"].as_i64().unwrap_or_default();

        let order = |sphere_id: i64, event_id: i64| {
            json!({ "sphere_id": sphere_id, "event_id": event_id, "reference": "ORD-1", "currency": "PLN",
                "total": 5000, "platform_fee": 175, "stripe_account_id": "acct_one",
                "hold_until": "2030-05-01T10:00:00Z", "buyer_id": account_id })
        };
        tool("create_ticket_order", order(1, events.foreign))
            .await
            .assert_json_path("result.content.0.text", not_found);
        assert_eq!(
            count("SELECT COUNT(*) FROM ticket_order WHERE total = $1", 5000).await?,
            0
        );
        let made = outcome(&tool("create_ticket_order", order(1, events.ours)).await.json());
        assert_eq!((&made["status"], &made["total"]), (&json!("pending"), &json!(5000)));

        let report =
            |reporter: i64| json!({ "sphere_id": 1, "reporter_id": reporter, "room_id": "room", "message_id": 7 });
        tool("create_chat_report", report(999))
            .await
            .assert_json_path("result.content.0.text", not_found);
        let reported = outcome(&tool("create_chat_report", report(STRANGER)).await.json());
        assert_eq!(reported["status"], json!("open"));
        assert_eq!(
            count("SELECT COUNT(*) FROM parley_report WHERE sphere_id = $1", 1).await?,
            1
        );
        Ok(())
    }

    /// The address is needed and well formed; a password, a username or a right is not taken.
    #[laravel::test(app = mcp_app)]
    async fn an_account_is_not_made_without_an_address_or_with_a_password(app: Application) -> laravel::Result<()> {
        seed().await?;
        let maintainer = maintainer();
        let before = count("SELECT COUNT(*) FROM \"user\" WHERE id > $1", 0).await?;
        for bad in [
            json!({}),
            json!({ "email": "" }),
            json!({ "email": "not an address" }),
            json!({ "email": "a@b" }),
            json!({ "email": "new@panel.test", "password": "hunter2" }),
            json!({ "email": "new@panel.test", "username": "auth0|someone" }),
            json!({ "email": "new@panel.test", "is_staff": true }),
        ] {
            let body = app
                .post("/mcp/")
                .header("Authorization", &maintainer)
                .json(call("create_user", &bad))
                .await
                .json();
            assert_eq!(body["result"]["isError"], true, "{body}");
            let message = body["result"]["content"][0]["text"].as_str().unwrap_or_default();
            assert!(message.starts_with("Invalid arguments"), "{bad}: {message}");
        }
        assert_eq!(count("SELECT COUNT(*) FROM \"user\" WHERE id > $1", 0).await?, before);
        Ok(())
    }

    /// An account made by staff has no password and no identity: only its claim link leads in.
    /// The address is needed, well formed and nobody else's in any letter case, a pending
    /// change included; a password is neither taken nor given back.
    #[laravel::test(app = mcp_app)]
    async fn a_made_account_is_reached_by_its_claim_link_only(app: Application) -> laravel::Result<()> {
        seed().await?;
        sequences_follow_the_seed().await?;
        let maintainer = maintainer();
        let tool = |arguments: Value| {
            app.post("/mcp/")
                .header("Authorization", &maintainer)
                .json(call("create_user", &arguments))
        };
        let refused = |body: Value| {
            assert_eq!(body["result"]["isError"], true, "{body}");
            body["result"]["content"][0]["text"]
                .as_str()
                .unwrap_or_default()
                .to_owned()
        };
        let before = count("SELECT COUNT(*) FROM \"user\" WHERE id > $1", 0).await?;

        let made = outcome(
            &tool(json!({ "email": " New@Panel.test ", "name": "New Person", "language": "pl" }))
                .await
                .json(),
        );
        let id = made["id"].as_i64().unwrap_or_default();
        assert_eq!(made["email"], "New@Panel.test");
        assert_eq!(made["slug"], "new-person");
        assert!(
            made.get("password").is_none() && made.get("username").is_none(),
            "{made}"
        );
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM \"user\" WHERE id = $1 AND user_type = 'connected' AND password LIKE '!%'
                    AND username LIKE 'connected|%' AND NOT email_verified AND NOT is_staff AND NOT is_superuser
                    AND manager_id IS NULL AND language = 'pl' AND name = 'New Person'",
                id
            )
            .await?,
            1,
            "no password matches, no identity is named, and no right is given"
        );
        let token = db::query!("SELECT claim_token FROM \"user\" WHERE id = {id}")
            .scalar::<String>()
            .await?
            .unwrap_or_default();
        assert_eq!(token.len(), 64);
        assert_eq!(made["claim_url"], format!("https://panel.test/crowd/claim/{token}/"));
        let page = app.get(format!("/crowd/claim/{token}/")).await;
        assert_eq!(
            page.assert_inertia().prop("claimable"),
            Some(&json!({ "name": "New Person", "managerName": "" })),
            "the link opens the claim page"
        );

        let duplicate = "An account already has or is confirming this address; see find_users.";
        assert_eq!(
            refused(tool(json!({ "email": "NEW@panel.TEST" })).await.json()),
            duplicate
        );
        db::query!(
            "UPDATE \"user\" SET pending_email = 'Soon@Panel.test', email_verification_sent_at = '2099-01-01 00:00:00'
              WHERE id = {id}"
        )
        .update()
        .await?;
        assert_eq!(
            refused(tool(json!({ "email": "soon@panel.test" })).await.json()),
            duplicate
        );
        assert_eq!(
            count("SELECT COUNT(*) FROM \"user\" WHERE id > $1", 0).await?,
            before.saturating_add(1),
            "a refusal makes no account"
        );
        Ok(())
    }
}
