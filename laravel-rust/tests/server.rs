//! The server binary as the production container runs it: Django's env file under Django's
//! names, migrations first, then `serve`. What it writes to stdout is one JSON wide event per
//! request in the shape of Django's `JsonFormatter` and `WideEventMiddleware`, with no mailed-link
//! token or secret in it; `/healthz/` answers as Django's does; and `SIGTERM` lets the request in
//! flight finish before the process exits.

#[cfg(test)]
mod support;

#[cfg(test)]
mod server {

    use std::io::{Read, Write};
    use std::net::{TcpListener, TcpStream};
    use std::path::{Path, PathBuf};
    use std::process::{Child, Command, Stdio};
    use std::time::{Duration, Instant};

    use laravel::db;
    use laravel::testing::prelude::*;
    use serde_json::Value;

    const SECRET: &str = "server-test-secret-never-logged";
    const TOKEN: &str = "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90";
    const RAY: &str = "8f1e2d3c4b5a6978-WAW";
    const HOOK_SECRET: &str = "calendar-reply-hook-secret-never-logged";

    /// A folder to run in, holding what the container holds, and none of the developer's `.env`.
    fn workdir(name: &str) -> PathBuf {
        let manifest = Path::new(env!("CARGO_MANIFEST_DIR"));
        let dir = std::env::temp_dir().join(format!("zagrajmy-{name}-{}", std::process::id()));
        drop(std::fs::remove_dir_all(&dir));
        std::fs::create_dir_all(dir.join("storage/framework/sessions")).unwrap_or_else(|error| panic!("{error}"));
        for linked in ["resources", "public", "bootstrap"] {
            std::os::unix::fs::symlink(manifest.join(linked), dir.join(linked))
                .unwrap_or_else(|error| panic!("{error}"));
        }
        dir
    }

    /// The database a test's app and its spawned server share.
    type Kept = std::sync::Mutex<Option<crate::support::Database>>;

    static DATABASE: Kept = std::sync::Mutex::new(None);
    static SIDECAR_DATABASE: Kept = std::sync::Mutex::new(None);

    fn kept(slot: &Kept) -> crate::support::Database {
        slot.lock()
            .ok()
            .and_then(|held| held.clone())
            .unwrap_or_else(|| panic!("the app made the database"))
    }

    /// The app a test seeds through; the server under test is the spawned binary.
    fn seeding(name: &str, slot: &Kept) -> Application {
        let database = crate::support::database(name, "");
        if let Ok(mut held) = slot.lock() {
            *held = Some(database.clone());
        }
        let app = app::configure()
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs([
                ("APP_URL", "https://root.test".to_owned()),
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

    fn seeding_app() -> Application {
        seeding("server", &DATABASE)
    }

    fn sidecar_app() -> Application {
        seeding("sidecar", &SIDECAR_DATABASE)
    }

    async fn seed_root_sphere() -> laravel::Result<()> {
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

    fn free_port() -> u16 {
        TcpListener::bind("127.0.0.1:0")
            .and_then(|listener| listener.local_addr())
            .map_or_else(|error| panic!("{error}"), |address| address.port())
    }

    /// Django's production env file, plus where this test's database is.
    fn command(dir: &Path, database: &crate::support::Database, port: u16) -> Command {
        let mut command = Command::new(env!("CARGO_BIN_EXE_zagrajmy-rust"));
        command
            .current_dir(dir)
            .env_clear()
            .env("PATH", std::env::var("PATH").unwrap_or_default())
            .envs([
                ("ENV", "production"),
                ("DEBUG", "false"),
                ("SECRET_KEY", SECRET),
                ("ALLOWED_HOSTS", ".root.test,localhost"),
                ("ROOT_DOMAIN", "root.test"),
                ("SESSION_COOKIE_DOMAIN", ".root.test"),
                ("AUTH0_DOMAIN", "tenant.test"),
                ("AUTH0_CLIENT_ID", "client-id"),
                ("AUTH0_CLIENT_SECRET", "client-secret"),
                ("EMAIL_URL", "consolemail://"),
                ("ENCOUNTER_REPLY_EMAIL", "rsvp@reply.root.test"),
                ("ENCOUNTER_REPLY_WEBHOOK_SECRET", HOOK_SECRET),
                ("GIT_COMMIT_SHA", "0123456789abcdef"),
                ("INERTIA_SSR", "false"),
                ("SERVER_HOST", "127.0.0.1"),
                ("SESSION_DRIVER", "file"),
            ])
            .env("SERVER_PORT", port.to_string())
            .env("DB_CONNECTION", &database.connection)
            .env("DATABASE_URL", &database.url)
            .env("MAIL_FILE_DIR", &database.mail_dir);
        command
    }

    fn exchange(port: u16, request: &str) -> String {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap_or_else(|error| panic!("{error}"));
        stream
            .write_all(request.as_bytes())
            .unwrap_or_else(|error| panic!("{error}"));
        let mut answer = String::new();
        drop(stream.read_to_string(&mut answer));
        answer
    }

    fn get(port: u16, path: &str, host: &str, extra: &str) -> String {
        exchange(
            port,
            &format!("GET {path} HTTP/1.1\r\nHost: {host}\r\n{extra}Connection: close\r\n\r\n"),
        )
    }

    fn post(port: u16, path: &str, extra: &str) -> String {
        exchange(
            port,
            &format!(
                "POST {path} HTTP/1.1\r\nHost: root.test\r\nX-Forwarded-Proto: https\r\n{extra}\
                 Content-Length: 0\r\nConnection: close\r\n\r\n"
            ),
        )
    }

    /// The mailed links and the calendar-reply hook, each with its secret in the request.
    fn send_secrets(port: u16) {
        let https = "X-Forwarded-Proto: https\r\n";
        drop(get(port, &format!("/crowd/email/link/{TOKEN}/"), "root.test", https));
        drop(get(
            port,
            &format!("/dashboard/unsubscribe/{TOKEN}/"),
            "root.test",
            https,
        ));
        drop(post(
            port,
            &format!("/dashboard/unsubscribe/{TOKEN}/do/unsubscribe"),
            "",
        ));
        drop(post(
            port,
            "/hooks/calendar-replies",
            &format!("Authorization: Bearer {HOOK_SECRET}\r\nX-Envelope-To: rsvp+{TOKEN}@reply.root.test\r\n"),
        ));
    }

    fn wait_until_up(port: u16, server: &mut Child) {
        let started = Instant::now();
        while TcpStream::connect(("127.0.0.1", port)).is_err() {
            assert!(
                server.try_wait().ok().flatten().is_none(),
                "the server exited before listening"
            );
            assert!(started.elapsed() < Duration::from_secs(60), "the server never listened");
            std::thread::sleep(Duration::from_millis(100));
        }
    }

    fn wide_events(stdout: &str) -> Vec<Value> {
        stdout
            .lines()
            .filter_map(|line| serde_json::from_str::<Value>(line).ok())
            .filter(|line| line["logger"] == "wide_event")
            .collect()
    }

    /// Migrates with the binary, as the compose file's `migrations` service does, and seeds the
    /// root sphere.
    async fn migrate_and_seed(dir: &Path, database: &crate::support::Database, port: u16) -> laravel::Result<()> {
        let migrated = command(dir, database, port)
            .args(["migrate", "--force"])
            .output()
            .unwrap_or_else(|error| panic!("{error}"));
        assert!(
            migrated.status.success(),
            "migrate --force: {}",
            String::from_utf8_lossy(&migrated.stderr)
        );
        // A second run, through the test's app, finds nothing left to do.
        crate::support::build_schema().await?;
        seed_root_sphere().await
    }

    fn spawn_server(dir: &Path, database: &crate::support::Database, port: u16) -> Child {
        let mut server = command(dir, database, port)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap_or_else(|error| panic!("{error}"));
        wait_until_up(port, &mut server);
        server
    }

    /// How the server ended, and everything it wrote.
    fn ended(mut server: Child) -> (std::process::ExitStatus, String, String) {
        let started = Instant::now();
        let status = loop {
            if let Some(status) = server.try_wait().unwrap_or_else(|error| panic!("{error}")) {
                break status;
            }
            assert!(
                started.elapsed() < Duration::from_secs(30),
                "the server did not stop on SIGTERM"
            );
            std::thread::sleep(Duration::from_millis(100));
        };
        let mut stdout = String::new();
        let mut stderr = String::new();
        drop(server.stdout.take().map(|mut out| out.read_to_string(&mut stdout)));
        drop(server.stderr.take().map(|mut err| err.read_to_string(&mut stderr)));
        (status, stdout, stderr)
    }

    fn assert_djangos_healthz(health: &str, stranger: &str) {
        assert!(health.starts_with("HTTP/1.1 200"), "{health}");
        assert!(health.contains(r#"{"status":"ok"}"#), "{health}");
        assert!(
            health
                .to_ascii_lowercase()
                .contains("cache-control: max-age=0, no-cache, no-store, must-revalidate, private"),
            "never_cache: {health}"
        );
        assert!(
            stranger.starts_with("HTTP/1.1 400"),
            "ALLOWED_HOSTS still holds: {stranger}"
        );
    }

    /// Django's `WideEventMiddleware` fields, through its `JsonFormatter`.
    fn assert_djangos_wide_event(claimed: &Value) {
        assert_eq!(
            claimed["path"], "/offer/:token/claim/",
            "the token is named, never shown"
        );
        assert_eq!(claimed["route"], "/offer/{token}/claim", "the pattern, never the value");
        assert_eq!(claimed["level"], "INFO");
        assert_eq!(claimed["environment"], "production");
        assert_eq!(claimed["commit"], "01234567");
        assert_eq!(claimed["method"], "GET");
        for field in [
            "ts",
            "message",
            "worker",
            "htmx",
            "duration_ms",
            "db_queries",
            "db_ms",
            "status",
            "outcome",
            "route",
            "view",
            "language",
            "sphere_id",
            "user_id",
        ] {
            assert!(
                claimed.get(field).is_some(),
                "Django's wide event has `{field}`: {claimed}"
            );
        }
    }

    fn assert_page_event(about: &Value) {
        assert_eq!(about["status"], 200);
        assert_eq!(about["outcome"], "success");
        assert_eq!(about["route"], "/about");
        assert!(about["sphere_id"].is_i64(), "the sphere the host serves: {about}");
        assert!(
            about["db_queries"].as_u64().unwrap_or(0) > 0,
            "its queries counted: {about}"
        );
    }

    fn assert_secret_requests_logged(events: &[Value]) {
        for (method, path) in [
            ("GET", "/crowd/email/link/:token/"),
            ("GET", "/dashboard/unsubscribe/:token/"),
            ("POST", "/dashboard/unsubscribe/:token/do/unsubscribe"),
            ("POST", "/hooks/calendar-replies"),
        ] {
            assert!(
                events
                    .iter()
                    .any(|event| event["method"] == method && event["path"] == path && event["route"].is_string()),
                "{method} {path} logs one event with its route: {events:?}"
            );
        }
    }

    /// One page load without a cookie, then a second with the session cookie the first one set.
    fn visit_twice(port: u16) {
        let first = get(port, "/about/", "root.test", "X-Forwarded-Proto: https\r\n");
        let cookie = first
            .lines()
            .filter_map(|line| line.split_once(": "))
            .filter(|(name, _)| name.eq_ignore_ascii_case("set-cookie"))
            .filter_map(|(_, value)| value.split(';').next())
            .find(|pair| pair.starts_with("zagrajmy_session="))
            .unwrap_or_else(|| panic!("the first load sets the session cookie: {first}"))
            .to_owned();
        drop(get(
            port,
            "/about/",
            "root.test",
            &format!("X-Forwarded-Proto: https\r\nCookie: {cookie}\r\n"),
        ));
    }

    /// The session files kept for the whole lifetime, and those kept a day.
    fn session_files(dir: &Path) -> (usize, usize) {
        let count = |folder: PathBuf| {
            std::fs::read_dir(folder).map_or(0, |entries| {
                entries
                    .filter_map(Result::ok)
                    .filter(|entry| !entry.file_name().to_string_lossy().starts_with('.'))
                    .count()
            })
        };
        let sessions = dir.join("storage/framework/sessions");
        (count(sessions.clone()), count(sessions.join(".fresh")))
    }

    fn assert_nothing_secret(output: &str) {
        assert!(
            !output.contains(TOKEN),
            "a mailed-link token reached the log:\n{output}"
        );
        assert!(!output.contains(SECRET), "SECRET_KEY reached the log:\n{output}");
        assert!(
            !output.contains(HOOK_SECRET),
            "ENCOUNTER_REPLY_WEBHOOK_SECRET reached the log:\n{output}"
        );
        assert!(
            !output.contains("client-secret"),
            "AUTH0_CLIENT_SECRET reached the log:\n{output}"
        );
    }

    #[laravel::test(app = seeding_app)]
    async fn production_logs_one_django_shaped_event_per_request_and_drains_on_sigterm(
        _app: Application,
    ) -> laravel::Result<()> {
        let database = kept(&DATABASE);
        let dir = workdir("server");
        let port = free_port();
        migrate_and_seed(&dir, &database, port).await?;
        let server = spawn_server(&dir, &database, port);

        let health = get(port, "/healthz/", "localhost", "");
        let stranger = get(port, "/healthz/", "evil.test", "");
        let claim = format!("/offer/{TOKEN}/claim/?next=/{TOKEN}");
        drop(get(
            port,
            &claim,
            "root.test",
            &format!("X-Forwarded-Proto: https\r\nCF-Ray: {RAY}\r\n"),
        ));
        drop(get(port, "/about/", "root.test", "X-Forwarded-Proto: https\r\n"));
        send_secrets(port);
        visit_twice(port);
        let (kept, fresh) = session_files(&dir);
        // A form post whose body is still on its way when the deploy stops the container.
        let mut in_flight = TcpStream::connect(("127.0.0.1", port)).unwrap_or_else(|error| panic!("{error}"));
        in_flight
            .write_all(
                b"POST /about/ HTTP/1.1\r\nHost: root.test\r\nX-Forwarded-Proto: https\r\n\
                  Content-Type: application/x-www-form-urlencoded\r\nContent-Length: 10\r\n\
                  Connection: close\r\n\r\nfield=",
            )
            .unwrap_or_else(|error| panic!("{error}"));
        std::thread::sleep(Duration::from_millis(300));
        let signalled = Command::new("kill")
            .args(["-TERM", &server.id().to_string()])
            .status()
            .unwrap_or_else(|error| panic!("{error}"));
        std::thread::sleep(Duration::from_millis(300));
        in_flight.write_all(b"done").unwrap_or_else(|error| panic!("{error}"));
        let mut finished = String::new();
        drop(in_flight.read_to_string(&mut finished));
        let (status, stdout, stderr) = ended(server);
        drop(std::fs::remove_dir_all(&dir));

        assert_djangos_healthz(&health, &stranger);
        assert_eq!(
            kept, 1,
            "only the visitor who came back has a session kept for the year"
        );
        assert!(fresh >= 1, "a load without a cookie leaves a session kept for a day");
        assert!(signalled.success(), "SIGTERM sent");
        assert!(
            finished.starts_with("HTTP/1.1 "),
            "the request in flight got its answer: {finished:?}"
        );
        assert!(status.success(), "a clean exit after draining: {status:?}\n{stderr}");
        let events = wide_events(&stdout);
        assert_djangos_wide_event(
            events
                .iter()
                .find(|event| event["ray_id"] == RAY)
                .unwrap_or_else(|| panic!("the claim's event, keyed by its CF-Ray: {stdout}")),
        );
        assert_page_event(
            events
                .iter()
                .find(|event| event["path"] == "/about/" && event["method"] == "GET")
                .unwrap_or_else(|| panic!("the about page's event: {stdout}")),
        );
        assert!(
            events
                .iter()
                .any(|event| event["method"] == "POST" && event["path"] == "/about/"),
            "the drained request was logged too: {stdout}"
        );
        assert!(
            !events.iter().any(|event| event["path"] == "/healthz/"),
            "Django's SKIPPED_PREFIXES: the health check says nothing"
        );
        assert_secret_requests_logged(&events);
        assert_nothing_secret(&stdout);
        assert_nothing_secret(&stderr);
        Ok(())
    }

    /// The framework asks the rendering sidecar on this port and no other.
    const SIDECAR_PORT: u16 = 13714;

    /// The run folder with a bundle of its own, so the server asks the sidecar whatever was built.
    fn workdir_with_bundle(name: &str) -> PathBuf {
        let dir = workdir(name);
        std::fs::remove_file(dir.join("bootstrap")).unwrap_or_else(|error| panic!("{error}"));
        std::fs::create_dir_all(dir.join("bootstrap/ssr")).unwrap_or_else(|error| panic!("{error}"));
        std::fs::write(dir.join("bootstrap/ssr/app.js"), "").unwrap_or_else(|error| panic!("{error}"));
        dir
    }

    fn timed_about(port: u16) -> (String, Duration) {
        let started = Instant::now();
        let answer = get(port, "/about/", "root.test", "X-Forwarded-Proto: https\r\n");
        (answer, started.elapsed())
    }

    fn assert_rendered_by_the_browser(answer: &str, when: &str) {
        assert!(
            answer.starts_with("HTTP/1.1 200"),
            "{when}: the page is answered: {answer}"
        );
        assert!(
            answer.contains("data-page"),
            "{when}: the answer carries the page for the browser to render: {answer}"
        );
    }

    #[laravel::test(app = sidecar_app)]
    async fn a_page_is_answered_while_the_rendering_sidecar_hangs_or_is_down(_app: Application) -> laravel::Result<()> {
        let database = kept(&SIDECAR_DATABASE);
        let dir = workdir_with_bundle("sidecar");
        let port = free_port();
        migrate_and_seed(&dir, &database, port).await?;
        // A sidecar that takes the connection and never answers.
        let silent = TcpListener::bind(("127.0.0.1", SIDECAR_PORT)).unwrap_or_else(|error| {
            panic!("port {SIDECAR_PORT} must be free: stop any running rendering sidecar ({error})")
        });
        let mut command = command(&dir, &database, port);
        command.env("INERTIA_SSR", "true");
        let mut server = command
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap_or_else(|error| panic!("{error}"));
        wait_until_up(port, &mut server);

        let (hung, waited) = timed_about(port);
        drop(silent);
        let (down, refused) = timed_about(port);
        drop(server.kill());
        drop(server.wait());
        drop(std::fs::remove_dir_all(&dir));

        assert_rendered_by_the_browser(&hung, "sidecar hung");
        assert!(
            waited < Duration::from_secs(15),
            "a hung sidecar delays the page, it does not hold it: {waited:?}"
        );
        assert_rendered_by_the_browser(&down, "sidecar down");
        assert!(
            refused < Duration::from_secs(5),
            "a missing sidecar costs no wait: {refused:?}"
        );
        Ok(())
    }
}
