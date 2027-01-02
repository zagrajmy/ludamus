//! The app as production runs it (`ENV=production`), behind a proxy that ends HTTPS and says so
//! in `X-Forwarded-Proto`, as Django's `SECURE_PROXY_SSL_HEADER` reads it.
//!
//! The database is built from `tests/fixtures/schema.sql` (Django's tables, no rows).

#[cfg(test)]
mod support;

#[cfg(test)]
mod production {

    use base64::Engine;
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use laravel::db;
    use laravel::testing::prelude::*;
    use serde_json::Value;

    const HOST: &str = "root.test";

    fn production_app() -> Application {
        let database = crate::support::database("production", "");
        let app = app::configure()
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs([
                ("APP_URL", format!("https://{HOST}")),
                ("DB_CONNECTION", database.connection),
                ("DATABASE_URL", database.url),
                ("MAIL_FILE_DIR", database.mail_dir),
                ("DJANGO_SECRET_KEY", "production-test-secret".to_owned()),
                ("ENV", "production".to_owned()),
                ("ROOT_DOMAIN", HOST.to_owned()),
                ("WORKOS_BASE_URL", "https://workos.test".to_owned()),
                ("WORKOS_CLIENT_ID", "client_01".to_owned()),
                ("WORKOS_API_KEY", "sk_test_key".to_owned()),
                ("INERTIA_SSR", "false".to_owned()),
                ("LOG_LEVEL", "error".to_owned()),
            ])
            .create();
        crate::support::remember(app)
    }

    /// Staging: production settings plus `IS_STAGING`, which Django's `BOARD_PUBLIC` follows.
    fn staging_app() -> Application {
        let database = crate::support::database("production-staging", "");
        let app = app::configure()
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs([
                ("APP_URL", format!("https://{HOST}")),
                ("DB_CONNECTION", database.connection),
                ("DATABASE_URL", database.url),
                ("MAIL_FILE_DIR", database.mail_dir),
                ("DJANGO_SECRET_KEY", "production-test-secret".to_owned()),
                ("ENV", "production".to_owned()),
                ("IS_STAGING", "true".to_owned()),
                ("ROOT_DOMAIN", HOST.to_owned()),
                ("WORKOS_BASE_URL", "https://workos.test".to_owned()),
                ("WORKOS_CLIENT_ID", "client_01".to_owned()),
                ("WORKOS_API_KEY", "sk_test_key".to_owned()),
                ("INERTIA_SSR", "false".to_owned()),
                ("LOG_LEVEL", "error".to_owned()),
            ])
            .create();
        crate::support::remember(app)
    }

    async fn board_link(app: &Application) -> Option<String> {
        let page = app
            .get("/about/")
            .header("host", HOST)
            .header("x-forwarded-proto", "https")
            .await;
        page.assert_status(200);
        page.assert_inertia().page().props["shell"]["links"]["board"]
            .as_str()
            .map(str::to_owned)
    }

    #[laravel::test(app = staging_app)]
    async fn staging_links_the_board_from_the_menus(app: Application) -> laravel::Result<()> {
        seed().await?;
        assert_eq!(board_link(&app).await.as_deref(), Some("https://root.test/board/"));
        Ok(())
    }

    #[laravel::test(app = production_app)]
    async fn production_leaves_the_board_out_of_the_menus(app: Application) -> laravel::Result<()> {
        seed().await?;
        assert_eq!(board_link(&app).await, None);
        Ok(())
    }

    /// Django's production env file, as `docker/compose/prod.yaml` hands it over, read the way
    /// `main` reads it: the framework's settings derived from Django's names.
    fn django_env_file_app() -> Application {
        let database = crate::support::database("production-env-file", "");
        let django = [
            ("ENV", "production"),
            ("DEBUG", "false"),
            ("SECRET_KEY", "production-test-secret"),
            ("ALLOWED_HOSTS", ".root.test"),
            ("ROOT_DOMAIN", HOST),
            ("SESSION_COOKIE_DOMAIN", ".root.test"),
            ("WORKOS_BASE_URL", "https://workos.test"),
            ("WORKOS_CLIENT_ID", "client_01"),
            ("WORKOS_API_KEY", "sk_test_key"),
            ("EMAIL_URL", "consolemail://"),
        ];
        let derived = app::django_env::derived(&laravel::config::Env::from_iter(django));
        let app = app::configure()
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs(django)
            .with_envs(derived)
            .with_envs([
                ("APP_ENV", "production".to_owned()),
                ("DB_CONNECTION", database.connection),
                ("DATABASE_URL", database.url),
                ("INERTIA_SSR", "false".to_owned()),
                ("LOG_LEVEL", "error".to_owned()),
            ])
            .create();
        crate::support::remember(app)
    }

    fn set_cookies(response: &laravel::testing::TestResponse) -> Vec<String> {
        response
            .headers()
            .get_all("set-cookie")
            .iter()
            .filter_map(|value| value.to_str().ok())
            .map(str::to_owned)
            .collect()
    }

    fn cookie<'a>(cookies: &'a [String], name: &str) -> &'a str {
        cookies
            .iter()
            .find(|line| line.starts_with(&format!("{name}=")))
            .map_or("", String::as_str)
    }

    /// Without the cookie's value and the two dates, which move with the clock.
    fn shape(line: &str) -> String {
        line.split("; ")
            .skip(1)
            .filter(|part| !part.starts_with("expires="))
            .collect::<Vec<_>>()
            .join("; ")
    }

    #[laravel::test(app = django_env_file_app)]
    async fn djangos_env_file_sets_djangos_cookies(app: Application) -> laravel::Result<()> {
        seed().await?;
        let started = app
            .get("/crowd/auth/do/login?next=/")
            .header("host", HOST)
            .header("x-forwarded-proto", "https")
            .await;
        started.assert_header_contains("location", "https://workos.test/user_management/authorize");
        let cookies = set_cookies(&started);
        // NOTE: what Django 5.2 sends under these settings (`SessionMiddleware`, `set_cookie`).
        assert_eq!(
            shape(cookie(&cookies, "sessionid")),
            "Domain=.root.test; HttpOnly; Max-Age=2592000; Path=/; SameSite=Lax; Secure",
            "{cookies:?}"
        );
        assert!(cookie(&cookies, "sessionid").contains("; expires="), "{cookies:?}");
        let page = app
            .get("/about/")
            .header("host", HOST)
            .header("x-forwarded-proto", "https")
            .await;
        page.assert_status(200);
        let page_cookies = set_cookies(&page);
        assert_eq!(
            cookie(&page_cookies, "ludamus.privacy"),
            "ludamus.privacy=off; Domain=.root.test; Path=/; SameSite=Lax; Secure",
            "{page_cookies:?}"
        );
        // Django's `csrftoken` under `CSRF_COOKIE_*`: HttpOnly, a year, no domain. The token it
        // carries reaches scripts as the page's `csrfToken` prop instead.
        assert_eq!(
            shape(cookie(&page_cookies, "XSRF-TOKEN")),
            "HttpOnly; Max-Age=31449600; Path=/; SameSite=Lax; Secure",
            "{page_cookies:?}"
        );
        Ok(())
    }

    /// Django's `DATA_UPLOAD_MAX_MEMORY_SIZE`: 5 MiB of form data is read, more is refused.
    #[laravel::test(app = django_env_file_app)]
    async fn a_form_body_over_five_mebibytes_is_refused(app: Application) -> laravel::Result<()> {
        seed().await?;
        let form = |bytes: usize| format!("language=en&next=/&pad={}", "a".repeat(bytes));
        let within = app
            .post("/language/")
            .header("host", HOST)
            .header("x-forwarded-proto", "https")
            .header("sec-fetch-site", "same-origin")
            .header("content-type", "application/x-www-form-urlencoded")
            .body(form(4 * 1024 * 1024))
            .await;
        within.assert_status(302);
        app.post("/language/")
            .header("host", HOST)
            .header("x-forwarded-proto", "https")
            .header("sec-fetch-site", "same-origin")
            .header("content-type", "application/x-www-form-urlencoded")
            .body(form(5 * 1024 * 1024))
            .await
            .assert_status(413);
        let cookies = set_cookies(&within);
        assert_eq!(
            shape(cookie(&cookies, "django_language")),
            "Domain=.root.test; Max-Age=31536000; Path=/; SameSite=Lax; Secure",
            "Django's `LANGUAGE_COOKIE_*`: {cookies:?}"
        );
        Ok(())
    }

    #[laravel::test(app = django_env_file_app)]
    async fn a_host_outside_allowed_hosts_is_refused_and_the_proxys_host_is_the_host(
        app: Application,
    ) -> laravel::Result<()> {
        seed().await?;
        app.get("/about/")
            .header("host", "evil.test")
            .header("x-forwarded-proto", "https")
            .await
            .assert_status(400);
        app.get("/about/")
            .header("host", "www.root.test")
            .header("x-forwarded-proto", "https")
            .await
            .assert_redirect_to("https://root.test/");
        let page = app
            .get("/about/")
            .header("host", "web:8000")
            .header("x-forwarded-host", HOST)
            .header("x-forwarded-proto", "https")
            .await;
        page.assert_status(200);
        let props = page.assert_inertia().page().props.clone();
        assert_eq!(
            props["shell"]["links"]["login"].as_str(),
            Some("/crowd/auth/do/login?next=https%3A//root.test/about/"),
            "links name the forwarded host"
        );
        Ok(())
    }

    #[laravel::test(app = django_env_file_app)]
    async fn a_sphere_domain_keeps_its_own_home_and_the_root_sites_links(app: Application) -> laravel::Result<()> {
        seed().await?;
        db::query!(
            "UPDATE sphere SET id = 42 WHERE site_id = 1;
             INSERT INTO django_site (id, name, domain) VALUES (2, 'Con', 'con.root.test'), (3, 'Empty', 'empty.root.test');
             INSERT INTO sphere (id, name, site_id, allow_facilitator_session_edit, logo, logo_original_name,
                   encounters_policy, event_cover_buttons_at_bottom, visibility, parley_enabled,
                   parley_events_enabled, parley_organizers_enabled, require_session_space)
             VALUES (1, 'Convention', 2, FALSE, '', '', 'disabled', FALSE, 'public', FALSE, FALSE, FALSE, FALSE);"
        )
        .unprepared()
        .await?;

        let page = app
            .get("/")
            .header("host", "con.root.test")
            .header("x-forwarded-proto", "https")
            .await;
        page.assert_status(200);
        let props = page.assert_inertia().page().props.clone();
        assert_eq!(props["shell"]["sphereName"], "Convention");
        assert_eq!(props["shell"]["links"]["sphereHome"], "https://con.root.test/");
        assert_eq!(props["shell"]["links"]["home"], "https://root.test/");
        assert_eq!(props["shell"]["links"]["pricing"], "https://root.test/pricing/");
        app.get("/pricing/")
            .header("host", "con.root.test")
            .header("x-forwarded-proto", "https")
            .await
            .assert_status(301)
            .assert_redirect_to("https://root.test/pricing/");

        app.get("/")
            .header("host", "empty.root.test")
            .header("x-forwarded-proto", "https")
            .await
            .assert_redirect_to("https://root.test/");
        Ok(())
    }

    /// Staging runs on a copy of production's database, so site 1 is production's root. Django reads
    /// the root sphere by `ROOT_DOMAIN`; a link or a sign-in that followed site 1 would leave staging.
    #[laravel::test(app = staging_app)]
    async fn the_root_sphere_is_the_one_root_domain_names(app: Application) -> laravel::Result<()> {
        seed().await?;
        db::query!(
            "UPDATE django_site SET domain = 'copied-from.test' WHERE id = 1;
             INSERT INTO django_site (id, name, domain) VALUES (2, 'Staging', 'root.test'), (3, 'Con', 'con.root.test');
             INSERT INTO sphere (id, name, site_id, allow_facilitator_session_edit, logo, logo_original_name,
                   encounters_policy, event_cover_buttons_at_bottom, visibility, parley_enabled,
                   parley_events_enabled, parley_organizers_enabled, require_session_space)
             VALUES (2, 'Staging', 2, FALSE, '', '', 'disabled', FALSE, 'public', FALSE, FALSE, FALSE, FALSE),
                    (3, 'Con', 3, FALSE, '', '', 'disabled', FALSE, 'public', FALSE, FALSE, FALSE, FALSE);"
        )
        .unprepared()
        .await?;
        let get = |host, url| app.get(url).header("host", host).header("x-forwarded-proto", "https");

        let page = get(HOST, "/about/").await;
        page.assert_status(200);
        let props = page.assert_inertia().page().props.clone();
        assert_eq!(props["shell"]["links"]["home"], "https://root.test/");
        assert_eq!(props["shell"]["links"]["pricing"], "https://root.test/pricing/");

        let own = get(HOST, "/crowd/auth/do/login").await;
        assert!(
            own.headers()["location"]
                .to_str()
                .is_ok_and(|url| url.starts_with("https://workos.test/user_management/authorize?")),
            "the root's own sign-in goes to WorkOS: {:?}",
            own.headers()["location"]
        );
        let other = get("con.root.test", "/crowd/auth/do/login").await;
        assert!(
            other.headers()["location"]
                .to_str()
                .is_ok_and(|url| url.starts_with("https://root.test/crowd/auth/do/login")),
            "another sphere's sign-in goes through the root: {:?}",
            other.headers()["location"]
        );
        Ok(())
    }

    /// Django's `branding`: the tab icon tells staging, production and a laptop apart.
    async fn tab_icon(app: &Application) -> laravel::Result<String> {
        seed().await?;
        let page = app
            .get("/about/")
            .header("host", HOST)
            .header("x-forwarded-proto", "https")
            .await;
        page.assert_status(200);
        let html = page.text();
        let (_, rest) = html.split_once("type=\"image/svg+xml\" href=\"").expect("a tab icon");
        Ok(rest.split('"').next().unwrap_or_default().to_owned())
    }

    #[laravel::test(app = staging_app)]
    async fn staging_has_its_own_tab_icon(app: Application) -> laravel::Result<()> {
        assert_eq!(tab_icon(&app).await?, "/static/favicon-staging.svg");
        Ok(())
    }

    #[laravel::test(app = production_app)]
    async fn production_has_the_brands_tab_icon(app: Application) -> laravel::Result<()> {
        assert_eq!(tab_icon(&app).await?, "/static/favicon.svg");
        Ok(())
    }

    #[laravel::test(app = django_env_file_app)]
    async fn pricing_estimates_paid_orders_and_rejects_invalid_input(app: Application) -> laravel::Result<()> {
        seed().await?;
        let pricing = |url| {
            app.get(url)
                .header("host", HOST)
                .header("x-forwarded-proto", "https")
                .header("accept-language", "en")
        };
        let example = pricing("/pricing/").await;
        let example = example.assert_inertia();
        assert_eq!(example.page().component, "Pricing");
        assert_eq!(example.page().props["estimate"]["orders"], 50);
        assert_eq!(example.page().props["estimate"]["net"], "1,857.00\u{a0}zł");

        let partial = pricing("/pricing/?price=2.07&tickets=5&per_order=2").await;
        let partial = partial.assert_inertia();
        assert_eq!(partial.page().props["estimate"]["orders"], 3);
        assert_eq!(partial.page().props["estimate"]["platform_fee"], "0.35\u{a0}zł");
        assert_eq!(partial.page().props["estimate"]["net"], "8.80\u{a0}zł");

        let free = pricing("/pricing/?price=0&tickets=10&per_order=1").await;
        let free = free.assert_inertia();
        assert_eq!(free.page().props["estimate"]["orders"], 0);
        assert_eq!(free.page().props["estimate"]["stripe_fee"], "0.00\u{a0}zł");

        let invalid = pricing("/pricing/?price=1.99&tickets=1000001&per_order=0").await;
        let invalid = invalid.assert_inertia();
        assert!(invalid.page().props["estimate"].is_null());
        for field in ["price", "tickets", "per_order"] {
            assert!(invalid.page().props["field_errors"][field].is_string(), "{field}");
        }
        Ok(())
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

    /// The `redirect_to` a sign-in keeps in the browser's Django session for after `AuthKit`.
    async fn kept_return_address(session_key: &str) -> laravel::Result<Option<String>> {
        let data = db::default_connection()?
            .query("SELECT session_data FROM django_session WHERE session_key = $1")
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
            .filter(|(key, _)| key.starts_with("_state_workos_"))
            .find_map(|(_, state)| state["redirect_to"].as_str().map(str::to_owned)))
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
            login, "/crowd/auth/do/login?next=https%3A//root.test/about/",
            "the header's sign-in link names the page over HTTPS"
        );

        let started = app
            .get(login)
            .header("host", HOST)
            .header("x-forwarded-proto", "https")
            .await;
        started.assert_header_contains("location", "https://workos.test/user_management/authorize");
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
            "the sign-in accepts the HTTPS return address and goes back there after the sign-in"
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
             VALUES ('Tables', 'tables', 'https://tables.example.test:8443/start', 'login.example.test', TRUE,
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
