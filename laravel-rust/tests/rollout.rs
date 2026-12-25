//! The rollout's front door, as the production container runs it: the server binary in front of
//! a stand-in for Django (a socket server in this file) and a stand-in for `PostHog`'s
//! `local_evaluation` endpoint. Which backend answers each request, what Django is told about it,
//! that both bodies are streamed, what happens when Django is slow or gone, who owns the sweeps,
//! and what each request's wide event says.

#[cfg(test)]
mod support;

#[cfg(test)]
mod rollout {

    use std::collections::HashMap;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::{TcpListener, TcpStream};
    use std::path::{Path, PathBuf};
    use std::process::{Child, Command, Stdio};
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};

    use laravel::db;
    use laravel::testing::prelude::*;
    use serde_json::{Value, json};

    const SECRET: &str = "rollout-test-secret";
    const FLAGS_KEY: &str = "phs_rollout_test_flags_key";
    const PROJECT_KEY: &str = "phc_rollout_test_project";
    const MEBIBYTE: usize = 1024 * 1024;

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

    thread_local! {
        /// The running test's database: libtest runs each test on a thread of its own.
        static DATABASE: std::cell::RefCell<Option<crate::support::Database>> = const { std::cell::RefCell::new(None) };
    }

    fn database() -> crate::support::Database {
        DATABASE
            .with_borrow(Clone::clone)
            .unwrap_or_else(|| panic!("the app made the database"))
    }

    /// The app each test seeds and reads through; the server under test is the spawned binary.
    fn seeding_app() -> Application {
        let database = crate::support::database("rollout", "");
        DATABASE.with_borrow_mut(|held| *held = Some(database.clone()));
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

    /// Three spheres: the root, one the flag turns on (`council`) and one it leaves (`guild`).
    async fn seed_spheres() -> laravel::Result<()> {
        for (id, name, domain) in [
            (1, "Root", "root.test"),
            (2, "Council", "council.root.test"),
            (3, "Guild", "guild.root.test"),
        ] {
            db::query!("INSERT INTO django_site (id, name, domain) VALUES ({id}, {name}, {domain})")
                .insert()
                .await?;
            db::query!(
                "INSERT INTO sphere (id, name, site_id, allow_facilitator_session_edit, logo, logo_original_name,
                       encounters_policy, event_cover_buttons_at_bottom, visibility, parley_enabled,
                       parley_events_enabled, parley_organizers_enabled, require_session_space)
                 VALUES ({id}, {name}, {id}, FALSE, '', '', 'disabled', FALSE, 'public', FALSE, FALSE, FALSE, FALSE)"
            )
            .insert()
            .await?;
        }
        Ok(())
    }

    fn free_port() -> u16 {
        TcpListener::bind("127.0.0.1:0")
            .and_then(|listener| listener.local_addr())
            .map_or_else(|error| panic!("{error}"), |address| address.port())
    }

    /// One request as a stand-in server read it.
    #[derive(Debug, Clone, Default)]
    struct Seen {
        method: String,
        target: String,
        headers: HashMap<String, String>,
        body_bytes: usize,
    }

    fn read_head(reader: &mut BufReader<TcpStream>) -> Option<Seen> {
        let mut line = String::new();
        reader.read_line(&mut line).ok().filter(|read| *read > 0)?;
        let mut words = line.split_whitespace();
        let mut seen = Seen {
            method: words.next()?.to_owned(),
            target: words.next()?.to_owned(),
            ..Seen::default()
        };
        loop {
            let mut header = String::new();
            reader.read_line(&mut header).ok()?;
            let header = header.trim_end();
            if header.is_empty() {
                return Some(seen);
            }
            let (name, value) = header.split_once(':')?;
            seen.headers.insert(name.to_ascii_lowercase(), value.trim().to_owned());
        }
    }

    /// The stand-in for Django: what it was asked, and the levers the tests pull.
    #[derive(Default)]
    struct Upstream {
        seen: Mutex<Vec<Seen>>,
        /// Bytes of the upload in progress that have arrived so far.
        uploaded: AtomicUsize,
        /// Lets `/download` send its second half.
        release: AtomicBool,
        /// Requests that arrived on a connection `/kept/` left open, which was then closed on them.
        dropped: Mutex<Vec<Seen>>,
    }

    impl Upstream {
        fn last(&self, target: &str) -> Seen {
            self.seen
                .lock()
                .ok()
                .and_then(|seen| seen.iter().rev().find(|seen| seen.target == target).cloned())
                .unwrap_or_else(|| panic!("Django was not asked for {target}"))
        }

        fn asked(&self, target: &str) -> bool {
            self.seen
                .lock()
                .is_ok_and(|seen| seen.iter().any(|seen| seen.target == target))
        }
    }

    fn wait_for(what: &str, ready: impl Fn() -> bool) {
        let started = Instant::now();
        while !ready() {
            assert!(
                started.elapsed() < Duration::from_secs(20),
                "timed out waiting for {what}"
            );
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    fn answer_django(upstream: &Upstream, mut reader: BufReader<TcpStream>) -> std::io::Result<()> {
        let Some(mut seen) = read_head(&mut reader) else {
            return Ok(());
        };
        let length: usize = seen
            .headers
            .get("content-length")
            .and_then(|length| length.parse().ok())
            .unwrap_or(0);
        let mut left = length;
        let mut buffer = vec![0_u8; 64 * 1024];
        upstream.uploaded.store(0, Ordering::SeqCst);
        while left > 0 {
            let read = reader.read(&mut buffer[..left.min(64 * 1024)])?;
            if read == 0 {
                break;
            }
            left = left.saturating_sub(read);
            upstream.uploaded.fetch_add(read, Ordering::SeqCst);
        }
        seen.body_bytes = length.saturating_sub(left);
        let path = seen.target.split('?').next().unwrap_or_default().to_owned();
        let body_bytes = seen.body_bytes;
        if let Ok(mut all) = upstream.seen.lock() {
            all.push(seen);
        }
        let mut stream = reader.into_inner();
        match path.as_str() {
            "/slow/" => {
                std::thread::sleep(Duration::from_secs(4));
                stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close\r\n\r\nlate")
            }
            "/moved/" => stream.write_all(
                b"HTTP/1.1 302 Found\r\nLocation: https://elsewhere.test/landing\r\n\
                  Set-Cookie: seen=1; Path=/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
            ),
            "/kept/" => {
                // Django closing a kept connection just as the proxy reuses it: a worker recycled,
                // or its keep-alive running out.
                stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\nkept")?;
                stream.flush()?;
                let mut reused = BufReader::new(stream);
                if let (Some(next), Ok(mut dropped)) = (read_head(&mut reused), upstream.dropped.lock()) {
                    dropped.push(next);
                }
                Ok(())
            }
            "/download/" => {
                stream.write_all(
                    b"HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\n\
                      Transfer-Encoding: chunked\r\nConnection: close\r\n\r\n6\r\nfirst;\r\n",
                )?;
                stream.flush()?;
                wait_for("the download's release", || upstream.release.load(Ordering::SeqCst));
                stream.write_all(b"7\r\nsecond.\r\n0\r\n\r\n")
            }
            _ => {
                let body = format!("django answered {path} with {body_bytes} bytes read");
                stream.write_all(
                    format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: {}\r\n\
                         Set-Cookie: sessionid=abc123; Domain=.root.test; HttpOnly; Path=/; SameSite=Lax; Secure\r\n\
                         Set-Cookie: csrftoken=tok; Path=/; SameSite=Lax\r\n\
                         X-Answered-By: django\r\nKeep-Alive: timeout=5\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    )
                    .as_bytes(),
                )
            }
        }
    }

    fn start_django() -> (u16, Arc<Upstream>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap_or_else(|error| panic!("{error}"));
        let port = listener
            .local_addr()
            .map_or_else(|error| panic!("{error}"), |address| address.port());
        let upstream = Arc::new(Upstream::default());
        let shared = Arc::clone(&upstream);
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let asked = Arc::clone(&shared);
                std::thread::spawn(move || drop(answer_django(&asked, BufReader::new(stream))));
            }
        });
        (port, upstream)
    }

    /// The stand-in for `PostHog`: the flag definitions it serves, and whether it is up.
    struct Flags {
        definitions: Mutex<Value>,
        failing: AtomicBool,
        polls: Mutex<Vec<Seen>>,
    }

    fn start_posthog(definitions: Value) -> (u16, Arc<Flags>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap_or_else(|error| panic!("{error}"));
        let port = listener
            .local_addr()
            .map_or_else(|error| panic!("{error}"), |address| address.port());
        let flags = Arc::new(Flags {
            definitions: Mutex::new(definitions),
            failing: AtomicBool::new(false),
            polls: Mutex::new(Vec::new()),
        });
        let shared = Arc::clone(&flags);
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let mut reader = BufReader::new(stream);
                let Some(seen) = read_head(&mut reader) else {
                    continue;
                };
                let length: usize = seen
                    .headers
                    .get("content-length")
                    .and_then(|length| length.parse().ok())
                    .unwrap_or(0);
                drop(reader.read_exact(&mut vec![0_u8; length]));
                let polled = seen.target.starts_with("/api/feature_flag/local_evaluation/");
                let (status, body) = if !polled {
                    ("200 OK", "{}".to_owned())
                } else if shared.failing.load(Ordering::SeqCst) {
                    ("503 Service Unavailable", "{}".to_owned())
                } else {
                    (
                        "200 OK",
                        shared
                            .definitions
                            .lock()
                            .map_or_else(|_| String::new(), |held| held.to_string()),
                    )
                };
                if polled && let Ok(mut polls) = shared.polls.lock() {
                    polls.push(seen);
                }
                drop(
                    reader.into_inner().write_all(
                        format!(
                            "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\
                             Connection: close\r\n\r\n{body}",
                            body.len()
                        )
                        .as_bytes(),
                    ),
                );
            }
        });
        (port, flags)
    }

    /// The flag with one release condition: these hosts, everyone on them.
    fn flag_for(hosts: &[&str]) -> Value {
        json!({"flags": [{"key": "rust-backend", "active": true, "filters": {"groups": [{
            "properties": [{"key": "sphere_host", "type": "person", "operator": "exact", "value": hosts}],
            "rollout_percentage": 100,
        }]}}]})
    }

    fn command(dir: &Path, database: &crate::support::Database) -> Command {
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
                ("INERTIA_SSR", "false"),
                ("SERVER_HOST", "127.0.0.1"),
                ("SESSION_DRIVER", "file"),
            ])
            .env("SERVER_PORT", "0")
            .env("DB_CONNECTION", &database.connection)
            .env("DATABASE_URL", &database.url)
            .env("MAIL_FILE_DIR", &database.mail_dir);
        command
    }

    async fn migrate_and_seed(dir: &Path, database: &crate::support::Database) -> laravel::Result<()> {
        let migrated = command(dir, database)
            .args(["migrate", "--force"])
            .output()
            .unwrap_or_else(|error| panic!("{error}"));
        assert!(
            migrated.status.success(),
            "migrate --force: {}",
            String::from_utf8_lossy(&migrated.stderr)
        );
        crate::support::build_schema().await?;
        seed_spheres().await
    }

    /// The server under test; a test that fails before stopping it still leaves no process behind.
    struct Served(Option<Child>);

    impl Drop for Served {
        fn drop(&mut self) {
            if let Some(mut server) = self.0.take() {
                drop(server.kill());
                drop(server.wait());
            }
        }
    }

    /// Let the OS assign the port when the child binds. A port probed before migrations
    /// can be reused by a stand-in, whose listener would then pass a TCP readiness check.
    fn spawn_server(mut command: Command) -> (Served, u16) {
        let mut server = command
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap_or_else(|error| panic!("{error}"));
        let stderr = server.stderr.take().unwrap_or_else(|| panic!("stderr is piped"));
        let guard = Served(Some(server));
        let (ready, listening) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            // Keep draining stderr after Laravel announces its bound address.
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                if let Some(port) = line
                    .split_once("Server running at `http://127.0.0.1:")
                    .and_then(|(_, rest)| rest.split_once('`'))
                    .and_then(|(port, _)| port.parse::<u16>().ok())
                    && ready.send(port).is_err()
                {
                    break;
                }
            }
        });
        let port = listening
            .recv_timeout(Duration::from_secs(60))
            .unwrap_or_else(|error| panic!("waiting for the server's listening address: {error}"));
        (guard, port)
    }

    /// Stops the server as a deploy does, and returns its exit status and standard output.
    fn stopped(mut guard: Served) -> (std::process::ExitStatus, String) {
        let mut server = guard.0.take().unwrap_or_else(|| panic!("the server is running"));
        let signalled = Command::new("kill")
            .args(["-TERM", &server.id().to_string()])
            .status()
            .unwrap_or_else(|error| panic!("{error}"));
        assert!(signalled.success(), "SIGTERM sent");
        // NOTE: read to the end before waiting: a full pipe would block the server's last writes.
        let mut stdout = String::new();
        drop(server.stdout.take().map(|mut out| out.read_to_string(&mut stdout)));
        let status = server.wait().unwrap_or_else(|error| panic!("{error}"));
        (status, stdout)
    }

    fn wide_events(stdout: &str) -> Vec<Value> {
        stdout
            .lines()
            .filter_map(|line| serde_json::from_str::<Value>(line).ok())
            .filter(|line| line["logger"] == "wide_event")
            .collect()
    }

    fn event<'a>(events: &'a [Value], host_path: &str) -> &'a Value {
        events
            .iter()
            .find(|event| event["path"] == host_path)
            .unwrap_or_else(|| panic!("an event for {host_path}: {events:?}"))
    }

    fn exchange(port: u16, request: &[u8]) -> String {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap_or_else(|error| panic!("{error}"));
        stream.write_all(request).unwrap_or_else(|error| panic!("{error}"));
        let mut answer = Vec::new();
        drop(stream.read_to_end(&mut answer));
        String::from_utf8_lossy(&answer).into_owned()
    }

    /// A request as the platform's proxy hands it over behind Cloudflare.
    fn get(port: u16, path: &str, host: &str, extra: &str) -> String {
        exchange(
            port,
            format!(
                "GET {path} HTTP/1.1\r\nHost: internal:8000\r\nX-Forwarded-Host: {host}\r\n\
                 X-Forwarded-Proto: https\r\n{extra}Connection: close\r\n\r\n"
            )
            .as_bytes(),
        )
    }

    fn header_lines<'a>(answer: &'a str, name: &str) -> Vec<&'a str> {
        answer
            .split("\r\n\r\n")
            .next()
            .unwrap_or_default()
            .lines()
            .filter(|line| {
                line.split_once(':')
                    .is_some_and(|(found, _)| found.eq_ignore_ascii_case(name))
            })
            .collect()
    }

    fn session_files(dir: &Path) -> usize {
        std::fs::read_dir(dir.join("storage/framework/sessions")).map_or(0, Iterator::count)
    }

    async fn sweep_rows() -> laravel::Result<i64> {
        Ok(
            db::query!("SELECT COUNT(*) FROM rust_job WHERE dedupe_key LIKE 'sweep:%'")
                .scalar::<i64>()
                .await?
                .unwrap_or_default(),
        )
    }

    fn assert_django_was_told_the_origin(upstream: &Upstream) {
        let seen = upstream.last("/events/?page=2");
        let header = |name: &str| seen.headers.get(name).map(String::as_str);
        assert_eq!(seen.method, "GET");
        assert_eq!(
            header("host"),
            Some("guild.root.test"),
            "ALLOWED_HOSTS sees the public host"
        );
        assert_eq!(header("x-forwarded-host"), Some("guild.root.test"));
        assert_eq!(header("x-forwarded-proto"), Some("https"));
        assert_eq!(
            header("cf-connecting-ip"),
            Some("203.0.113.9"),
            "get_client_ip's first source"
        );
        assert_eq!(header("x-forwarded-for"), Some("203.0.113.9, 172.70.1.1"));
        assert_eq!(header("cookie"), Some("sessionid=abc123; csrftoken=tok"));
        assert_eq!(header("connection"), None, "hop-by-hop headers stop at the front door");
        assert_eq!(header("x-hop"), None, "and so does what Connection names");
    }

    fn assert_djangos_answer_is_untouched(answer: &str) {
        assert!(answer.starts_with("HTTP/1.1 200"), "{answer}");
        assert!(
            answer.ends_with("django answered /events/ with 0 bytes read"),
            "{answer}"
        );
        assert_eq!(
            header_lines(answer, "set-cookie"),
            [
                "set-cookie: sessionid=abc123; Domain=.root.test; HttpOnly; Path=/; SameSite=Lax; Secure",
                "set-cookie: csrftoken=tok; Path=/; SameSite=Lax",
            ],
            "Django's cookies as Django wrote them, and none of this server's"
        );
        assert_eq!(header_lines(answer, "x-answered-by").len(), 1, "{answer}");
        assert_eq!(header_lines(answer, "x-served-by"), ["x-served-by: django"]);
        assert!(header_lines(answer, "keep-alive").is_empty(), "{answer}");
        assert!(
            header_lines(answer, "content-security-policy").is_empty(),
            "this server's security headers stay off Django's pages: {answer}"
        );
    }

    /// A six-mebibyte upload, half of it held back until Django has begun to receive the first.
    fn upload_in_two_halves(port: u16, upstream: &Upstream) -> String {
        let half = vec![b'u'; 3 * MEBIBYTE];
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap_or_else(|error| panic!("{error}"));
        stream
            .write_all(
                format!(
                    "POST /upload/ HTTP/1.1\r\nHost: internal:8000\r\nX-Forwarded-Host: guild.root.test\r\n\
                     X-Forwarded-Proto: https\r\nContent-Type: application/octet-stream\r\n\
                     Content-Length: {}\r\nConnection: close\r\n\r\n",
                    6 * MEBIBYTE
                )
                .as_bytes(),
            )
            .and_then(|()| stream.write_all(&half))
            .unwrap_or_else(|error| panic!("{error}"));
        wait_for(
            "Django to receive the upload's first half while the second is unsent",
            || upstream.uploaded.load(Ordering::SeqCst) >= MEBIBYTE,
        );
        // Longer than the proxy's timeout: an upload that keeps moving is not cut off.
        for part in half.chunks(MEBIBYTE) {
            std::thread::sleep(Duration::from_millis(700));
            stream.write_all(part).unwrap_or_else(|error| panic!("{error}"));
        }
        let mut answer = String::new();
        drop(stream.read_to_string(&mut answer));
        answer
    }

    /// Reads `/download/` through the front door: its first chunk arrives while Django still
    /// holds the second.
    fn download_in_two_halves(port: u16, upstream: &Upstream) -> String {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap_or_else(|error| panic!("{error}"));
        stream
            .write_all(
                b"GET /download/ HTTP/1.1\r\nHost: internal:8000\r\nX-Forwarded-Host: guild.root.test\r\n\
                  X-Forwarded-Proto: https\r\nConnection: close\r\n\r\n",
            )
            .unwrap_or_else(|error| panic!("{error}"));
        stream
            .set_read_timeout(Some(Duration::from_secs(10)))
            .unwrap_or_else(|error| panic!("{error}"));
        let mut received = Vec::new();
        let mut buffer = [0_u8; 1024];
        while !String::from_utf8_lossy(&received).contains("first;") {
            let read = stream
                .read(&mut buffer)
                .unwrap_or_else(|error| panic!("the first chunk never came: {error}"));
            assert!(read > 0, "the answer ended before its first chunk");
            received.extend_from_slice(&buffer[..read]);
        }
        assert!(
            !String::from_utf8_lossy(&received).contains("second."),
            "Django has not sent the second chunk yet"
        );
        upstream.release.store(true, Ordering::SeqCst);
        drop(stream.read_to_end(&mut received));
        String::from_utf8_lossy(&received).into_owned()
    }

    fn assert_events_name_the_backend(events: &[Value]) {
        let proxied = event(events, "/events/");
        assert_eq!(proxied["backend"], "django");
        assert_eq!(proxied["rollout_reason"], "flag");
        assert_eq!(proxied["sphere_id"], 3, "the sphere, so backends compare per sphere");
        assert_eq!(proxied["status"], 200);
        assert_eq!(proxied["db_queries"], 0, "a proxied request costs this server no query");
        assert!(proxied["upstream_ms"].is_u64(), "{proxied}");
        let hook = event(events, "/hooks/stripe/billing");
        assert_eq!(
            (&hook["backend"], &hook["rollout_reason"]),
            (&json!("django"), &json!("route"))
        );
        let slow = event(events, "/slow/");
        assert_eq!(slow["status"], 504);
        assert_eq!(slow["error_type"], "UpstreamTimeout");
        assert_eq!(slow["outcome"], "error");
        let reasons: Vec<(&str, &str)> = events
            .iter()
            .filter(|event| event["path"] == "/brand/")
            .filter_map(|event| Some((event["backend"].as_str()?, event["rollout_reason"].as_str()?)))
            .collect();
        assert_eq!(
            reasons,
            [("rust", "flag"), ("rust", "cookie"), ("rust", "flag"), ("rust", "flag"),],
            "council by the flag, guild by the cookie, guild once the flag names it, guild while PostHog is down"
        );
    }

    /// Guild is not on the flag: Django answers, told what it is told today, and both bodies
    /// pass through as they come.
    fn assert_django_serves_guild(port: u16, upstream: &Upstream) {
        let proxied = get(
            port,
            "/events/?page=2",
            "guild.root.test",
            "CF-Connecting-IP: 203.0.113.9\r\nX-Forwarded-For: 203.0.113.9, 172.70.1.1\r\n\
             Cookie: sessionid=abc123; csrftoken=tok\r\nConnection: X-Hop\r\nX-Hop: 1\r\n",
        );
        assert_djangos_answer_is_untouched(&proxied);
        assert_django_was_told_the_origin(upstream);
        let moved = get(port, "/moved/", "guild.root.test", "");
        assert!(
            moved.starts_with("HTTP/1.1 302"),
            "a redirect is handed on, not followed: {moved}"
        );
        assert_eq!(
            header_lines(&moved, "location"),
            ["location: https://elsewhere.test/landing"]
        );
        assert_eq!(header_lines(&moved, "set-cookie"), ["set-cookie: seen=1; Path=/"]);
        let uploaded = upload_in_two_halves(port, upstream);
        assert!(
            uploaded.ends_with(&format!("django answered /upload/ with {} bytes read", 6 * MEBIBYTE)),
            "past this server's 5 MiB body limit and its CSRF check: {uploaded}"
        );
        let downloaded = download_in_two_halves(port, upstream);
        assert!(downloaded.contains("second."), "{downloaded}");
        let hook = exchange(
            port,
            b"POST /hooks/stripe/billing HTTP/1.1\r\nHost: internal:8000\r\nX-Forwarded-Host: council.root.test\r\n\
              X-Forwarded-Proto: https\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}",
        );
        assert!(
            hook.contains("django answered /hooks/stripe/billing with 2 bytes read"),
            "a webhook is Django's even on a Rust sphere: {hook}"
        );
        let slow = get(port, "/slow/", "guild.root.test", "");
        assert!(slow.starts_with("HTTP/1.1 504"), "{slow}");
    }

    /// Council is on the flag; the health check is always this server's; and a maintainer's
    /// cookie beats the flag both ways.
    fn assert_rust_serves_council_and_a_cookie_overrides(port: u16, upstream: &Upstream) {
        let council = get(port, "/brand/", "council.root.test", "");
        assert!(council.starts_with("HTTP/1.1 200"), "{council}");
        assert_eq!(header_lines(&council, "x-served-by"), ["x-served-by: rust"]);
        let health = get(port, "/healthz/", "guild.root.test", "");
        assert!(health.contains(r#"{"status":"ok"}"#), "{health}");
        assert!(!upstream.asked("/healthz/"), "the health check is never proxied");

        let now = laravel::time::Timestamp::now().as_second();
        let rust = app::rollout::cookie::signed(app::rollout::Backend::Rust, SECRET, now);
        let django = app::rollout::cookie::signed(app::rollout::Backend::Django, SECRET, now);
        let peeked = get(
            port,
            "/brand/",
            "guild.root.test",
            &format!("Cookie: rollout={rust}\r\n"),
        );
        assert!(peeked.starts_with("HTTP/1.1 200"), "{peeked}");
        assert!(
            !upstream.asked("/brand/"),
            "Django was asked for no page this server serves"
        );
        let stepped_back = get(
            port,
            "/peek/",
            "council.root.test",
            &format!("Cookie: rollout={django}\r\n"),
        );
        assert!(stepped_back.contains("django answered /peek/"), "{stepped_back}");
        let forged = get(port, "/forged/", "guild.root.test", "Cookie: rollout=rust\r\n");
        assert!(
            forged.contains("django answered /forged/"),
            "an unsigned cookie decides nothing: {forged}"
        );
    }

    /// One flag edit turns the next sphere on, and a `PostHog` outage afterwards changes nothing.
    fn assert_a_flag_edit_moves_guild_and_an_outage_keeps_it(port: u16, upstream: &Upstream, flags: &Flags) {
        if let Ok(mut definitions) = flags.definitions.lock() {
            *definitions = flag_for(&["council.root.test", "guild.root.test"]);
        }
        wait_for("guild to move to this server", || {
            !get(port, "/turned-on/", "guild.root.test", "").contains("django answered")
        });
        let turned_on = get(port, "/brand/", "guild.root.test", "");
        flags.failing.store(true, Ordering::SeqCst);
        std::thread::sleep(Duration::from_millis(2500));
        let during_outage = get(port, "/brand/", "guild.root.test", "");
        assert!(turned_on.starts_with("HTTP/1.1 200"), "{turned_on}");
        assert!(during_outage.starts_with("HTTP/1.1 200"), "{during_outage}");
        assert!(!upstream.asked("/brand/"), "the last good definitions are kept");

        let poll = flags
            .polls
            .lock()
            .ok()
            .and_then(|polls| polls.first().cloned())
            .unwrap_or_default();
        assert_eq!(
            poll.target,
            format!("/api/feature_flag/local_evaluation/?token={PROJECT_KEY}")
        );
        assert_eq!(
            poll.headers.get("authorization").map(String::as_str),
            Some(format!("Bearer {FLAGS_KEY}").as_str())
        );
    }

    #[laravel::test(app = seeding_app)]
    async fn the_front_door_sends_each_request_to_the_backend_its_sphere_is_on(
        _app: Application,
    ) -> laravel::Result<()> {
        let database = database();
        let dir = workdir("rollout");
        migrate_and_seed(&dir, &database).await?;
        let (django_port, upstream) = start_django();
        let (posthog_port, flags) = start_posthog(flag_for(&["council.root.test"]));
        let mut command = command(&dir, &database);
        command.envs([
            ("DJANGO_UPSTREAM", format!("http://127.0.0.1:{django_port}/")),
            ("DJANGO_UPSTREAM_TIMEOUT_MS", "1500".to_owned()),
            ("ROLLOUT_POLL_SECONDS", "1".to_owned()),
            ("POSTHOG_API_KEY", PROJECT_KEY.to_owned()),
            ("POSTHOG_FEATURE_FLAGS_KEY", FLAGS_KEY.to_owned()),
            ("POSTHOG_HOST", format!("http://127.0.0.1:{posthog_port}")),
        ]);
        let (server, port) = spawn_server(command);
        wait_for("the first poll of the flag", || {
            flags.polls.lock().is_ok_and(|polls| !polls.is_empty())
        });
        std::thread::sleep(Duration::from_millis(300));

        assert_django_serves_guild(port, &upstream);
        assert_eq!(
            session_files(&dir),
            0,
            "a proxied request starts no session of this server's"
        );
        let sweeps = sweep_rows().await?;
        assert_rust_serves_council_and_a_cookie_overrides(port, &upstream);
        assert_a_flag_edit_moves_guild_and_an_outage_keeps_it(port, &upstream, &flags);
        let (status, stdout) = stopped(server);
        drop(std::fs::remove_dir_all(&dir));

        assert_eq!(sweeps, 0, "with Django behind it, the sweeps are Django's");
        assert!(status.success(), "a clean exit: {status:?}");
        assert_events_name_the_backend(&wide_events(&stdout));
        assert!(!stdout.contains(FLAGS_KEY), "the flags key never reaches the log");
        Ok(())
    }

    #[laravel::test(app = seeding_app)]
    async fn with_django_down_a_forced_request_gets_a_502_and_the_health_check_still_answers(
        _app: Application,
    ) -> laravel::Result<()> {
        let database = database();
        let dir = workdir("rollout-down");
        migrate_and_seed(&dir, &database).await?;
        let mut command = command(&dir, &database);
        command.envs([
            ("DJANGO_UPSTREAM", format!("http://127.0.0.1:{}", free_port())),
            ("ROLLOUT_FORCE", "django".to_owned()),
            ("ROLLOUT_SWEEPS", "rust".to_owned()),
        ]);
        let (server, port) = spawn_server(command);

        let page = get(port, "/brand/", "council.root.test", "");
        let health = get(port, "/healthz/", "council.root.test", "");
        let started = Instant::now();
        while sweep_rows().await? < 10 {
            assert!(
                started.elapsed() < Duration::from_secs(20),
                "the sweeps were never all placed"
            );
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        let sweeps = sweep_rows().await?;
        let (status, stdout) = stopped(server);
        drop(std::fs::remove_dir_all(&dir));

        assert!(page.starts_with("HTTP/1.1 502"), "{page}");
        assert!(health.starts_with("HTTP/1.1 200"), "{health}");
        assert_eq!(sweeps, 10, "ROLLOUT_SWEEPS=rust: every sweep is this server's");
        assert!(status.success(), "{status:?}");
        let events = wide_events(&stdout);
        let refused = event(&events, "/brand/");
        assert_eq!(refused["status"], 502);
        assert_eq!(refused["outcome"], "error");
        assert_eq!(refused["error_type"], "UpstreamUnreachable");
        assert_eq!(refused["backend"], "django");
        assert_eq!(refused["rollout_reason"], "force");
        Ok(())
    }

    fn dropped(upstream: &Upstream) -> Vec<(String, String)> {
        upstream.dropped.lock().map_or_else(
            |_| Vec::new(),
            |dropped| {
                dropped
                    .iter()
                    .map(|seen| (seen.method.clone(), seen.target.clone()))
                    .collect()
            },
        )
    }

    #[laravel::test(app = seeding_app)]
    async fn a_kept_connection_django_closes_costs_a_read_one_more_try_and_a_write_a_502(
        _app: Application,
    ) -> laravel::Result<()> {
        let database = database();
        let dir = workdir("rollout-kept");
        migrate_and_seed(&dir, &database).await?;
        let (django_port, upstream) = start_django();
        let mut command = command(&dir, &database);
        command.envs([
            ("DJANGO_UPSTREAM", format!("http://127.0.0.1:{django_port}")),
            ("ROLLOUT_FORCE", "django".to_owned()),
        ]);
        let (server, port) = spawn_server(command);

        let kept = get(port, "/kept/", "guild.root.test", "");
        let read = get(port, "/events/", "guild.root.test", "");
        let kept_again = get(port, "/kept/", "guild.root.test", "");
        let write = exchange(
            port,
            b"POST /enroll/ HTTP/1.1\r\nHost: internal:8000\r\nX-Forwarded-Host: guild.root.test\r\n\
              X-Forwarded-Proto: https\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}",
        );
        let (status, stdout) = stopped(server);
        drop(std::fs::remove_dir_all(&dir));

        assert!(kept.ends_with("kept"), "{kept}");
        assert!(
            read.ends_with("django answered /events/ with 0 bytes read"),
            "a read Django never answered is asked once more, on a new connection: {read}"
        );
        assert!(kept_again.ends_with("kept"), "{kept_again}");
        assert!(
            write.starts_with("HTTP/1.1 502"),
            "a write may have been taken, so it is never sent twice: {write}"
        );
        assert_eq!(
            dropped(&upstream),
            [
                ("GET".to_owned(), "/events/".to_owned()),
                ("POST".to_owned(), "/enroll/".to_owned())
            ],
            "both met the closed connection"
        );
        assert!(
            !upstream.asked("/enroll/"),
            "the write reached Django only on the connection that closed"
        );
        assert!(status.success(), "{status:?}");
        let events = wide_events(&stdout);
        assert_eq!(event(&events, "/events/")["status"], 200);
        assert_eq!(event(&events, "/events/")["upstream_retries"], 1);
        assert_eq!(event(&events, "/enroll/")["status"], 502);
        assert_eq!(event(&events, "/enroll/")["error_type"], "UpstreamUnreachable");
        Ok(())
    }

    #[laravel::test(app = seeding_app)]
    async fn past_the_waiting_limit_a_request_is_refused_at_once_and_the_next_is_served(
        _app: Application,
    ) -> laravel::Result<()> {
        let database = database();
        let dir = workdir("rollout-busy");
        migrate_and_seed(&dir, &database).await?;
        let (django_port, upstream) = start_django();
        let mut command = command(&dir, &database);
        command.envs([
            ("DJANGO_UPSTREAM", format!("http://127.0.0.1:{django_port}")),
            ("DJANGO_UPSTREAM_TIMEOUT_MS", "1500".to_owned()),
            ("DJANGO_UPSTREAM_MAX_WAITING", "1".to_owned()),
            ("ROLLOUT_FORCE", "django".to_owned()),
        ]);
        let (server, port) = spawn_server(command);

        let held = std::thread::spawn(move || get(port, "/slow/", "guild.root.test", ""));
        wait_for("Django to be asked for the slow page", || upstream.asked("/slow/"));
        let asked = Instant::now();
        let refused = get(port, "/events/", "guild.root.test", "");
        let refused_after = asked.elapsed();
        let health = get(port, "/healthz/", "guild.root.test", "");
        let slow = held.join().unwrap_or_else(|_| panic!("the slow request's thread"));
        let after = get(port, "/events/", "guild.root.test", "");
        let (status, stdout) = stopped(server);
        drop(std::fs::remove_dir_all(&dir));

        assert!(refused.starts_with("HTTP/1.1 503"), "{refused}");
        assert!(
            refused_after < Duration::from_millis(1000),
            "refused at once, not after the timeout: {refused_after:?}"
        );
        assert!(
            health.starts_with("HTTP/1.1 200"),
            "this server's own pages wait for no one: {health}"
        );
        assert!(slow.starts_with("HTTP/1.1 504"), "{slow}");
        assert!(
            after.ends_with("django answered /events/ with 0 bytes read"),
            "the place is free again: {after}"
        );
        assert!(status.success(), "{status:?}");
        let events = wide_events(&stdout);
        let busy = event(&events, "/events/");
        assert_eq!(busy["status"], 503);
        assert_eq!(busy["error_type"], "UpstreamBusy");
        assert_eq!(busy["backend"], "django");
        Ok(())
    }

    #[laravel::test(app = seeding_app)]
    async fn without_django_the_server_serves_alone_and_refuses_settings_that_need_one(
        _app: Application,
    ) -> laravel::Result<()> {
        let database = database();
        let dir = workdir("rollout-alone");
        migrate_and_seed(&dir, &database).await?;
        let refused = command(&dir, &database)
            .env("ROLLOUT_FORCE", "django")
            .output()
            .unwrap_or_else(|error| panic!("{error}"));
        let (server, port) = spawn_server(command(&dir, &database));
        let page = get(port, "/brand/", "guild.root.test", "");
        let (status, stdout) = stopped(server);
        drop(std::fs::remove_dir_all(&dir));

        assert!(!refused.status.success(), "the server does not start");
        assert!(
            String::from_utf8_lossy(&refused.stderr).contains("ROLLOUT_FORCE=django needs DJANGO_UPSTREAM"),
            "{}",
            String::from_utf8_lossy(&refused.stderr)
        );
        assert!(page.starts_with("HTTP/1.1 200"), "{page}");
        assert!(status.success(), "{status:?}");
        let events = wide_events(&stdout);
        let brand = event(&events, "/brand/");
        assert_eq!(brand["backend"], "rust");
        assert_eq!(brand["rollout_reason"], "force");
        Ok(())
    }
}

#[cfg(test)]
mod flag {
    //! `src/rollout/flag.rs` against posthog-python's local evaluation of the same definitions
    //! (`scripts/rollout_oracle.py` writes the fixture from the SDK).

    use app::rollout::flag::{Entity, parse};
    use serde_json::{Value, json};

    /// The definitions this server refuses whole rather than half-read; the rollout then
    /// follows `ROLLOUT_DEFAULT`.
    const REFUSED: [&str; 8] = [
        "half of everyone",
        "nobody by percentage",
        "a variant",
        "a cohort",
        "a regex",
        "another property",
        "a group flag",
        "experience continuity",
    ];

    #[test]
    fn every_definition_it_reads_is_answered_as_posthogs_sdk_answers_it() {
        let fixture: Value =
            serde_json::from_str(include_str!("fixtures/rollout-flags.json")).unwrap_or_else(|error| panic!("{error}"));
        let spheres = fixture["spheres"].as_array().cloned().unwrap_or_default();
        let cases = fixture["cases"].as_array().cloned().unwrap_or_default();
        let mut read = 0;
        for case in &cases {
            let name = case["name"].as_str().unwrap_or_default();
            let parsed = parse(&json!({ "flags": [case["flag"]] }));
            if REFUSED.contains(&name) {
                assert!(parsed.is_err(), "`{name}` is refused, with the reason: {parsed:?}");
                continue;
            }
            let flag = parsed
                .unwrap_or_else(|reason| panic!("`{name}` is read: {reason}"))
                .unwrap_or_else(|| panic!("`{name}` holds the flag"));
            for (sphere, sdk) in spheres.iter().zip(case["sdk"].as_array().into_iter().flatten()) {
                let entity = Entity {
                    id: sphere["id"].as_i64().unwrap_or_default(),
                    host: sphere["host"].as_str().unwrap_or_default(),
                };
                assert_eq!(
                    Some(flag.enabled(entity)),
                    sdk.as_bool(),
                    "`{name}` for {sphere}: the SDK says {sdk}"
                );
            }
            read += 1;
        }
        assert_eq!(read, cases.len() - REFUSED.len(), "every other case was compared");
        assert!(read >= 19, "the fixture holds the cases: {read}");
    }

    #[test]
    fn a_project_without_the_flag_has_none_and_an_answer_without_flags_is_an_error() {
        assert_eq!(parse(&json!({"flags": [{"key": "another", "active": true}]})), Ok(None));
        assert!(parse(&json!({"detail": "Invalid API key"})).is_err());
    }
}
