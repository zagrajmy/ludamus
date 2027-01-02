//! The event settings page issues a sphere token only on an explicit request from a manager.

#[cfg(test)]
mod support;

#[cfg(test)]
#[path = "support/session.rs"]
mod session;

#[cfg(test)]
mod issuance {
    use base64::Engine;
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use laravel::db;
    use laravel::testing::prelude::*;
    use serde_json::{Value, json};

    use crate::session::{PASSWORD, session_data};

    const SECRET: &str = "issuance-test-secret";
    const PAGE: &str = "/panel/event/con/settings/mcp/";
    const SPHERE: [(&str, &str); 1] = [("scope", "sphere_organizer")];

    fn issuance_app() -> Application {
        let database = crate::support::database("mcp_issuance", "");
        let app = app::configure()
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs([
                ("APP_URL", "http://panel.test".to_owned()),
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
            "INSERT INTO django_site (name, domain) VALUES ('Panel', 'panel.test'), ('Other', 'other.test');
             INSERT INTO sphere (id, name, site_id, allow_facilitator_session_edit, logo, logo_original_name,
                   encounters_policy, event_cover_buttons_at_bottom, visibility, parley_enabled,
                   parley_events_enabled, parley_organizers_enabled, require_session_space)
             VALUES (1, 'Panel', 1, FALSE, '', '', 'disabled', FALSE, 'public', FALSE, FALSE, FALSE, FALSE),
                    (2, 'Other', 2, FALSE, '', '', 'disabled', FALSE, 'public', FALSE, FALSE, FALSE, FALSE);
             INSERT INTO event (id, name, slug, description, start_time, end_time, sphere_id, cover_image, logo,
                   auto_confirm_sessions, use_session_cover_placeholders, use_participants_label,
                   cover_image_original_name, logo_original_name, address, visibility)
             VALUES (7, 'Con', 'con', '', '2030-05-01 08:00:00', '2030-05-03 20:00:00', 1,
                     '', '', FALSE, FALSE, FALSE, '', '', '', 'public'),
                    (8, 'Other', 'other', '', '2030-05-01 08:00:00', '2030-05-03 20:00:00', 2,
                     '', '', FALSE, FALSE, FALSE, '', '', '', 'public')"
        )
        .unprepared()
        .await?;
        for (id, key) in [(1_i64, "manager"), (2, "superuser"), (3, "comms")] {
            let data = session_data(SECRET, id);
            let superuser = key == "superuser";
            db::query!(
                "INSERT INTO \"user\" (id, password, is_superuser, date_joined, email, is_active, is_staff, name, slug,
                       user_type, username, discord_username, avatar_url, claim_token, email_verified,
                       pending_email, age_band, privacy_revision, language, avatar_source, uploaded_avatar)
                 VALUES ({id}, {PASSWORD}, {superuser}, '2000-01-01 00:00:00', '', TRUE, FALSE, {key}, {key},
                       'active', {key}, '', '', '', TRUE, '', '', '00000000000000000000000000000000', 'en', 'gravatar', '')"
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
        db::query!("INSERT INTO sphere_managers (sphere_id, user_id, role) VALUES (1, 1, 'manager'), (1, 3, 'comms')")
            .insert()
            .await?;
        Ok(())
    }

    fn claims(token: &str) -> Option<Value> {
        let (encoded, _) = token.split_once(':')?;
        serde_json::from_slice(&URL_SAFE_NO_PAD.decode(encoded).ok()?).ok()
    }

    #[laravel::test(app = issuance_app)]
    async fn a_manager_or_superuser_can_request_the_current_sphere(app: Application) -> laravel::Result<()> {
        seed().await?;
        for (id, key) in [(1, "manager"), (2, "superuser")] {
            let request = app.post(PAGE).cookie("sessionid", key);
            let response = if key == "manager" {
                request
                    .json(json!({ "scope": "sphere_organizer", "sphere_id": 2, "event_id": 8 }))
                    .await
            } else {
                request.form(SPHERE).await
            };
            let page = response.assert_inertia();
            assert_eq!(page.prop("access.canMint"), Some(&json!(true)));
            assert_eq!(page.prop("access.scope"), Some(&json!("sphere_organizer")));
            let token = page.prop("access.token").and_then(Value::as_str).unwrap_or_default();
            assert_eq!(
                claims(token),
                Some(json!({ "user_id": id, "scope": "sphere_organizer", "sphere_id": 1 }))
            );
            app.post("/mcp/organizer/")
                .header("authorization", format!("Bearer {token}"))
                .json(json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" }))
                .await
                .assert_ok();
            let reopened = app.get(PAGE).cookie("sessionid", key).await;
            let fresh = reopened.assert_inertia();
            assert_eq!(fresh.prop("access.canMint"), Some(&json!(true)));
            assert_eq!(fresh.prop("access.token"), Some(&Value::Null));
            assert_eq!(fresh.prop("access.scope"), Some(&Value::Null));
        }
        Ok(())
    }

    #[laravel::test(app = issuance_app)]
    async fn only_a_posted_scope_can_expand_access_beyond_the_event(app: Application) -> laravel::Result<()> {
        seed().await?;
        for path in [PAGE.to_owned(), format!("{PAGE}?scope=sphere_organizer")] {
            let response = app.post(path).cookie("sessionid", "manager").json(json!({})).await;
            let page = response.assert_inertia();
            assert_eq!(page.prop("access.scope"), Some(&json!("organizer")));
            assert_eq!(
                page.prop("access.token").and_then(Value::as_str).and_then(claims),
                Some(json!({ "user_id": 1, "scope": "organizer", "sphere_id": 1, "event_id": 7 }))
            );
        }
        app.post(PAGE)
            .cookie("sessionid", "manager")
            .form([("scope", "maintainer")])
            .await
            .assert_status(422);
        Ok(())
    }

    #[laravel::test(app = issuance_app)]
    async fn readers_and_foreign_events_cannot_issue_sphere_tokens(app: Application) -> laravel::Result<()> {
        seed().await?;
        let page = app.get(PAGE).cookie("sessionid", "comms").await;
        assert_eq!(page.assert_inertia().prop("access.canMint"), Some(&json!(false)));
        app.post(PAGE)
            .cookie("sessionid", "comms")
            .form(SPHERE)
            .await
            .assert_redirect_to("/");
        app.post("/panel/event/other/settings/mcp/")
            .cookie("sessionid", "manager")
            .form(SPHERE)
            .await
            .assert_redirect_to("/panel/");
        Ok(())
    }
}
