//! The app as production runs it (`ENV=production`), behind a proxy that ends HTTPS and says so
//! in `X-Forwarded-Proto`, as Django's `SECURE_PROXY_SSL_HEADER` reads it.
//!
//! The database is built from `tests/fixtures/schema.sql` (Django's tables, no rows).

#[cfg(test)]
mod production {
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use base64::Engine;
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use laravel::db;
    use laravel::testing::prelude::*;
    use serde_json::Value;

    const SCHEMA: &str = include_str!("fixtures/schema.sql");
    const HOST: &str = "root.test";

    static DATABASES: AtomicUsize = AtomicUsize::new(0);

    fn database_path() -> PathBuf {
        let number = DATABASES.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!("zagrajmy-production-{}-{number}.sqlite3", std::process::id()));
        // NOTE: a file left by an earlier run with the same process id would carry its rows.
        drop(std::fs::remove_file(&path));
        path
    }

    fn production_app() -> Application {
        let url = format!("sqlite://{}?mode=rwc", database_path().display());
        app::configure()
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs([
                ("APP_URL", format!("https://{HOST}")),
                ("DB_CONNECTION", "sqlite".to_owned()),
                ("DATABASE_URL", url),
                ("DJANGO_SECRET_KEY", "production-test-secret".to_owned()),
                ("ENV", "production".to_owned()),
                ("ROOT_DOMAIN", HOST.to_owned()),
                ("AUTH0_DOMAIN", "tenant.test".to_owned()),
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

    /// The `redirect_to` a sign-in keeps in the browser's Django session for after Auth0.
    async fn kept_return_address(session_key: &str) -> laravel::Result<Option<String>> {
        let data = db::default_connection()?
            .query("SELECT session_data FROM django_session WHERE session_key = ?")
            .bind(session_key.to_owned())
            .scalar::<String>()
            .await?
            .unwrap_or_default();
        let encoded = data.split(':').next().unwrap_or_default();
        let payload: Value = URL_SAFE_NO_PAD
            .decode(encoded)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        Ok(payload
            .as_object()
            .into_iter()
            .flat_map(|map| map.iter())
            .filter(|(key, _)| key.starts_with("_state_auth0_"))
            .find_map(|(_, state)| state["data"]["redirect_to"].as_str().map(str::to_owned)))
    }

    #[laravel::test(app = production_app)]
    async fn the_sign_in_link_over_https_returns_to_the_https_page(app: Application) -> laravel::Result<()> {
        seed().await?;
        let page = app
            .get("/about/")
            .header("host", HOST)
            .header("x-forwarded-proto", "https")
            .await;
        page.assert_status(200);
        let props = page.assert_inertia().page().props.clone();
        let login = props["shell"]["links"]["login"].as_str().unwrap_or_default().to_owned();
        assert_eq!(
            login, "/crowd/auth0/do/login?next=https%3A//root.test/about/",
            "the header's sign-in link names the page over HTTPS"
        );

        let started = app
            .get(login)
            .header("host", HOST)
            .header("x-forwarded-proto", "https")
            .await;
        started.assert_header_contains("location", "https://tenant.test/authorize");
        let cookie = started.header("set-cookie").unwrap_or_default().to_owned();
        let key = cookie
            .split(';')
            .next()
            .and_then(|pair| pair.strip_prefix("sessionid="))
            .unwrap_or_default()
            .to_owned();
        assert_eq!(
            kept_return_address(&key).await?.as_deref(),
            Some("https://root.test/about/"),
            "the sign-in accepts the HTTPS return address and goes back there after Auth0"
        );
        Ok(())
    }

    #[laravel::test(app = production_app)]
    async fn plain_http_is_sent_on_to_https_but_the_health_check_is_not(app: Application) -> laravel::Result<()> {
        seed().await?;
        app.get("/about/?tab=team")
            .header("host", HOST)
            .await
            .assert_status(301)
            .assert_header("location", "https://root.test/about/?tab=team");
        app.get("/up").header("host", HOST).await.assert_status(200);
        Ok(())
    }

    #[laravel::test(app = production_app)]
    async fn a_page_over_https_carries_djangos_security_headers(app: Application) -> laravel::Result<()> {
        seed().await?;
        let page = app
            .get("/about/")
            .header("host", HOST)
            .header("x-forwarded-proto", "https")
            .await;
        page.assert_status(200)
            .assert_header(
                "strict-transport-security",
                "max-age=31536000; includeSubDomains; preload",
            )
            .assert_header("x-frame-options", "DENY")
            .assert_header("x-content-type-options", "nosniff")
            .assert_header("referrer-policy", "strict-origin-when-cross-origin")
            .assert_header_contains("permissions-policy", "camera=()");
        let policy = page.header("content-security-policy").unwrap_or_default().to_owned();
        assert!(
            policy.starts_with("default-src 'none'; script-src 'self' 'nonce-"),
            "{policy}"
        );
        assert!(policy.contains("frame-ancestors 'none'"), "{policy}");
        assert!(
            policy.contains("connect-src 'self' https://parley.root.test wss://parley.root.test;"),
            "a deployment's Worker is reachable: {policy}"
        );
        let nonce = policy
            .split("'nonce-")
            .nth(1)
            .and_then(|rest| rest.split_once('\''))
            .map_or_default(|(nonce, _)| nonce.to_owned());
        assert!(!nonce.is_empty(), "{policy}");
        let html = page.text();
        let inline: Vec<&str> = html
            .split("<script")
            .skip(1)
            .filter_map(|tag| tag.split_once('>').map(|(attributes, _)| attributes))
            .filter(|attributes| !attributes.contains("src=") && !attributes.contains("application/json"))
            .collect();
        assert!(!inline.is_empty(), "the page has inline scripts");
        for attributes in inline {
            assert!(
                attributes.contains(&format!(r#"nonce="{nonce}""#)),
                "every inline script carries this response's nonce: <script{attributes}>"
            );
        }
        let again = app
            .get("/about/")
            .header("host", HOST)
            .header("x-forwarded-proto", "https")
            .await;
        assert!(!again.text().contains(&nonce), "each response draws its own nonce");
        Ok(())
    }

    #[laravel::test(app = production_app)]
    async fn an_upload_is_served_sandboxed(app: Application) -> laravel::Result<()> {
        seed().await?;
        app.get("/media/uploads/logo.svg")
            .header("host", HOST)
            .header("x-forwarded-proto", "https")
            .await
            .assert_header(
                "content-security-policy",
                "default-src 'none'; style-src 'unsafe-inline'; sandbox",
            )
            .assert_header("x-content-type-options", "nosniff");
        Ok(())
    }

    /// Django's `tool_page`: the catalogue tool's frame is the one frame a page's policy allows.
    #[laravel::test(app = production_app)]
    async fn a_tool_page_frames_only_the_tools_own_hosts(app: Application) -> laravel::Result<()> {
        seed().await?;
        db::query!(
            "INSERT INTO external_tool (name, slug, url, allowed_domains, is_active, creation_time, modification_time)
             VALUES ('Tables', 'tables', 'https://tables.example.test:8443/start', 'login.example.test', 1,
                   '2030-01-01 00:00:00', '2030-01-01 00:00:00')"
        )
        .insert()
        .await?;
        let page = app
            .get("/tools/tables/")
            .header("host", HOST)
            .header("x-forwarded-proto", "https")
            .await;
        page.assert_status(200).assert_header_contains(
            "content-security-policy",
            "; frame-src https://tables.example.test:8443 https://login.example.test",
        );
        let about = app
            .get("/about/")
            .header("host", HOST)
            .header("x-forwarded-proto", "https")
            .await;
        let policy = about.header("content-security-policy").unwrap_or_default().to_owned();
        assert!(!policy.contains("frame-src"), "another page frames nothing: {policy}");
        Ok(())
    }
}
