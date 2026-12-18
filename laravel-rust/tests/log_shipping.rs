//! Wide events shipped to `PostHog` Logs over OTLP/HTTP, against a fake endpoint: the decoded
//! request for one page is compared with what Django's `OTLPLogExporter` sends for the same page
//! (`tests/fixtures/otlp_django_wide_event.json`), no secret reaches an attribute, and a dead
//! endpoint neither fails nor holds up the requests it would have logged.
//!
//! The export queue is the process's own, so the tests here take turns.

#[cfg(test)]
mod support;

#[cfg(test)]
mod log_shipping {
    use laravel::db;
    use laravel::http::client;
    use laravel::testing::prelude::*;
    use serde_json::Value;

    const KEY: &str = "phc_shipping_secret";
    const SECRET: &str = "shipping-django-secret";
    const ENDPOINT: &str = "https://posthog.test/i/v1/logs";

    static TURN: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

    fn shipping_app() -> Application {
        shipping_app_with(Vec::new())
    }

    /// Nothing is kept by chance: only what the tail sampler must keep ships.
    fn unsampled_app() -> Application {
        shipping_app_with(vec![
            ("LOG_SAMPLE_RATE", "0".to_owned()),
            ("STRIPE_SECRET_KEY", "sk_test_fake".to_owned()),
            ("STRIPE_CONNECT_WEBHOOK_SECRET", "whsec_shipping".to_owned()),
        ])
    }

    fn shipping_app_with(extra: Vec<(&'static str, String)>) -> Application {
        let database = crate::support::database("log_shipping", "&journal_mode=wal");
        let app = app::configure()
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs([
                ("APP_URL", "http://testserver".to_owned()),
                ("DB_CONNECTION", database.connection),
                ("DATABASE_URL", database.url),
                ("MAIL_FILE_DIR", database.mail_dir),
                ("DJANGO_SECRET_KEY", SECRET.to_owned()),
                ("POSTHOG_API_KEY", KEY.to_owned()),
                ("POSTHOG_HOST", "https://posthog.test".to_owned()),
                ("INERTIA_SSR", "false".to_owned()),
                ("LOG_LEVEL", "error".to_owned()),
            ])
            .with_envs(extra)
            .create();
        crate::support::remember(app)
    }

    async fn seed() -> laravel::Result<()> {
        crate::support::build_schema().await?;
        db::query!(
            "INSERT INTO django_site (id, name, domain) VALUES (1, 'Testserver', 'testserver');
             INSERT INTO sphere (id, name, site_id, allow_facilitator_session_edit, logo, logo_original_name,
                   encounters_policy, event_cover_buttons_at_bottom, visibility, parley_enabled,
                   parley_events_enabled, parley_organizers_enabled, require_session_space)
             VALUES (1, 'Testserver', 1, FALSE, '', '', 'disabled', FALSE, 'public', FALSE, FALSE, FALSE, FALSE);"
        )
        .unprepared()
        .await?;
        Ok(())
    }

    /// One attribute's value as OTLP's `AnyValue` carries it, named as its JSON mapping names it.
    #[derive(Debug, Clone, PartialEq)]
    enum Any {
        Text(String),
        Bool(bool),
        Int(i64),
        Double(f64),
    }

    impl Any {
        const fn kind(&self) -> &'static str {
            match self {
                Self::Text(_) => "stringValue",
                Self::Bool(_) => "boolValue",
                Self::Int(_) => "intValue",
                Self::Double(_) => "doubleValue",
            }
        }
    }

    #[derive(Debug, Default)]
    struct LogRecord {
        severity_number: u64,
        severity_text: String,
        body: String,
        attributes: Vec<(String, Any)>,
        time_unix_nano: u64,
        observed_time_unix_nano: u64,
    }

    #[derive(Debug, Default)]
    struct Export {
        resource: Vec<(String, Any)>,
        scopes: Vec<(String, Vec<LogRecord>)>,
    }

    enum Field<'a> {
        Varint(u64),
        Fixed64(u64),
        Bytes(&'a [u8]),
    }

    /// A protobuf message's fields in order, decoded with nothing but the wire format.
    fn fields(mut input: &[u8]) -> Vec<(u64, Field<'_>)> {
        fn varint(input: &mut &[u8]) -> u64 {
            let mut value = 0_u64;
            let mut shift = 0_u32;
            while let Some((&byte, rest)) = input.split_first() {
                *input = rest;
                value |= u64::from(byte & 0x7f) << shift;
                shift = shift.saturating_add(7);
                if byte & 0x80 == 0 {
                    break;
                }
            }
            value
        }
        let mut out = Vec::new();
        while !input.is_empty() {
            let key = varint(&mut input);
            let field = match key & 7 {
                0 => Field::Varint(varint(&mut input)),
                1 => {
                    let (head, rest) = input.split_at(8.min(input.len()));
                    input = rest;
                    Field::Fixed64(u64::from_le_bytes(head.try_into().unwrap_or_default()))
                }
                2 => {
                    let length = usize::try_from(varint(&mut input)).unwrap_or(usize::MAX);
                    let (head, rest) = input.split_at(length.min(input.len()));
                    input = rest;
                    Field::Bytes(head)
                }
                wire => panic!("wire type {wire} is not one OTLP logs use"),
            };
            out.push((key >> 3, field));
        }
        out
    }

    fn text(bytes: &[u8]) -> String {
        String::from_utf8_lossy(bytes).into_owned()
    }

    fn any(bytes: &[u8]) -> Any {
        match fields(bytes).into_iter().next() {
            Some((1, Field::Bytes(value))) => Any::Text(text(value)),
            Some((2, Field::Varint(value))) => Any::Bool(value != 0),
            Some((3, Field::Varint(value))) => Any::Int(i64::from_ne_bytes(value.to_ne_bytes())),
            Some((4, Field::Fixed64(value))) => Any::Double(f64::from_bits(value)),
            _ => panic!("an AnyValue this exporter never sends"),
        }
    }

    fn key_value(bytes: &[u8]) -> (String, Any) {
        let mut key = String::new();
        let mut value = Any::Text(String::new());
        for (number, field) in fields(bytes) {
            match (number, field) {
                (1, Field::Bytes(name)) => key = text(name),
                (2, Field::Bytes(inner)) => value = any(inner),
                _ => {}
            }
        }
        (key, value)
    }

    fn log_record(bytes: &[u8]) -> LogRecord {
        let mut record = LogRecord::default();
        for (number, field) in fields(bytes) {
            match (number, field) {
                (1, Field::Fixed64(value)) => record.time_unix_nano = value,
                (2, Field::Varint(value)) => record.severity_number = value,
                (3, Field::Bytes(value)) => record.severity_text = text(value),
                (5, Field::Bytes(value)) => {
                    if let Any::Text(body) = any(value) {
                        record.body = body;
                    }
                }
                (6, Field::Bytes(value)) => record.attributes.push(key_value(value)),
                (11, Field::Fixed64(value)) => record.observed_time_unix_nano = value,
                _ => {}
            }
        }
        record
    }

    /// `ExportLogsServiceRequest` → `ResourceLogs` → (`Resource`, `ScopeLogs` → (`Scope`,
    /// `LogRecord`s)).
    fn decode(body: &[u8]) -> Export {
        let mut export = Export::default();
        for (_, resource_logs) in fields(body) {
            let Field::Bytes(resource_logs) = resource_logs else {
                continue;
            };
            for (number, field) in fields(resource_logs) {
                let Field::Bytes(inner) = field else { continue };
                if number == 1 {
                    export
                        .resource
                        .extend(fields(inner).into_iter().filter_map(|(_, attribute)| match attribute {
                            Field::Bytes(attribute) => Some(key_value(attribute)),
                            Field::Varint(_) | Field::Fixed64(_) => None,
                        }));
                    continue;
                }
                let mut scope = String::new();
                let mut records = Vec::new();
                for (part, value) in fields(inner) {
                    match (part, value) {
                        (1, Field::Bytes(name)) => {
                            if let Some((_, Field::Bytes(name))) = fields(name).into_iter().next() {
                                scope = text(name);
                            }
                        }
                        (2, Field::Bytes(record)) => records.push(log_record(record)),
                        _ => {}
                    }
                }
                export.scopes.push((scope, records));
            }
        }
        export
    }

    fn wide_events(sent: &[client::Request]) -> Vec<(Export, LogRecord)> {
        let mut out = Vec::new();
        for request in sent {
            let mut export = decode(request.body());
            let scopes = std::mem::take(&mut export.scopes);
            for (scope, records) in scopes {
                if scope != "wide_event" {
                    continue;
                }
                for record in records {
                    out.push((
                        Export {
                            resource: export.resource.clone(),
                            scopes: Vec::new(),
                        },
                        record,
                    ));
                }
            }
        }
        out
    }

    fn django() -> Value {
        serde_json::from_str(include_str!("fixtures/otlp_django_wide_event.json")).unwrap_or(Value::Null)
    }

    fn names(values: &Value) -> Vec<String> {
        values
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|value| value.as_str().map(str::to_owned))
            .collect()
    }

    /// What the Rust event carries that Django's does not: the framework's own request id, the
    /// tail sampler's verdict, the build and host Django keeps on the resource only, and which
    /// backend the rollout's front door chose, and why.
    const RUST_ONLY: [&str; 7] = [
        "request_id",
        "sample_rate",
        "keep_reason",
        "version",
        "instance",
        "backend",
        "rollout_reason",
    ];

    #[laravel::test(app = shipping_app)]
    async fn a_page_ships_the_wide_event_django_ships_for_it(app: Application) -> laravel::Result<()> {
        let _turn = TURN.lock().await;
        seed().await?;
        let http = client::fake()
            .with("posthog.test/*", client::response())
            .prevent_stray_requests();

        let started = laravel::now().timestamp();
        app.get("/no-such-page/").await.assert_status(404);
        app::log_shipping::tick().await?;

        let sent = http.sent();
        let shipped = sent
            .iter()
            .filter(|request| request.url() == ENDPOINT)
            .cloned()
            .collect::<Vec<_>>();
        let django = django();
        for request in &shipped {
            assert_eq!(request.header("content-type"), django["content_type"].as_str());
            assert_eq!(request.header("authorization"), Some(format!("Bearer {KEY}").as_str()));
        }
        let events = wide_events(&shipped);
        let (export, record) = events
            .iter()
            .find(|(_, record)| record.body.starts_with("GET /no-such-page/ 404 "))
            .ok_or_else(|| laravel::Error::msg(format!("no wide event for the page in {events:?}")))?;

        let resource: Vec<&str> = export.resource.iter().map(|(key, _)| key.as_str()).collect();
        assert_eq!(
            resource,
            names(&django["resource"]),
            "the resource's keys, in Django's order"
        );
        assert!(
            export
                .resource
                .contains(&("service.name".to_owned(), Any::Text("ludamus".to_owned())))
        );
        assert_eq!(Some(record.severity_number), django["severity_number"].as_u64());
        assert_eq!(
            record.severity_text,
            django["severity_text"].as_str().unwrap_or_default()
        );
        let since = u64::try_from(started.as_nanosecond()).unwrap_or_default();
        assert!(record.time_unix_nano >= since && record.observed_time_unix_nano >= record.time_unix_nano);

        let mut compared = 0_u32;
        for pair in django["attributes"].as_array().into_iter().flatten() {
            let (Some(key), Some(kind)) = (pair[0].as_str(), pair[1].as_str()) else {
                continue;
            };
            let ours = record.attributes.iter().find(|(name, _)| name == key);
            assert_eq!(
                ours.map(|(_, value)| value.kind()),
                Some(kind),
                "Django's `{key}` as a {kind}: {:?}",
                record.attributes
            );
            compared = compared.saturating_add(1);
        }
        assert_eq!(compared, 14, "every attribute Django sends for the page");
        let extra: Vec<&str> = record
            .attributes
            .iter()
            .map(|(name, _)| name.as_str())
            .filter(|name| {
                !django["attributes"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .any(|pair| pair[0] == *name)
            })
            .collect();
        assert!(
            extra.iter().all(|name| RUST_ONLY.contains(name)),
            "only the listed additions: {extra:?}"
        );
        let attribute = |key: &str| {
            record
                .attributes
                .iter()
                .find(|(name, _)| name == key)
                .map(|(_, value)| value.clone())
        };
        assert_eq!(attribute("status"), Some(Any::Int(404)));
        assert_eq!(attribute("path"), Some(Any::Text("/no-such-page/".to_owned())));
        assert_eq!(attribute("sample_rate"), Some(Any::Double(1.0)));
        Ok(())
    }

    #[laravel::test(app = shipping_app)]
    async fn no_secret_reaches_an_attribute(app: Application) -> laravel::Result<()> {
        let _turn = TURN.lock().await;
        seed().await?;
        let http = client::fake()
            .with("posthog.test/*", client::response())
            .prevent_stray_requests();
        let token = "claimtoken0123456789abcdef";
        let session = "sessionsecret0123456789";
        let code = "querysecret987";

        app.get(format!("/crowd/claim/{token}/?code={code}"))
            .header("cookie", format!("sessionid={session}; csrftoken=csrfsecret42"))
            .header("authorization", "Bearer bearersecret77")
            .await;
        app::log_shipping::tick().await?;

        let sent = http.sent();
        let shipped: Vec<_> = sent
            .iter()
            .filter(|request| request.url() == ENDPOINT)
            .cloned()
            .collect();
        let events = wide_events(&shipped);
        let (_, record) = events
            .iter()
            .find(|(_, record)| record.body.contains("/crowd/claim/"))
            .ok_or_else(|| laravel::Error::msg("no wide event for the claim page"))?;
        assert!(record.body.contains("/crowd/claim/:token/"), "{}", record.body);
        for secret in [KEY, SECRET, token, session, code, "csrfsecret42", "bearersecret77"] {
            assert!(!record.body.contains(secret), "{secret} in the body");
            for (name, value) in &record.attributes {
                if let Any::Text(value) = value {
                    assert!(!value.contains(secret), "{secret} in `{name}`");
                }
            }
        }
        Ok(())
    }

    #[laravel::test(app = shipping_app)]
    async fn a_dead_endpoint_neither_fails_nor_slows_a_request(app: Application) -> laravel::Result<()> {
        let _turn = TURN.lock().await;
        seed().await?;
        let http = client::fake()
            .with("posthog.test/*", client::failed_connection())
            .prevent_stray_requests();

        let started = std::time::Instant::now();
        for _ in 0..5 {
            app.get("/no-such-page/").await.assert_status(404);
        }
        let serving = started.elapsed();
        assert!(http.sent().is_empty(), "a request never waits on the export");
        assert!(
            serving < std::time::Duration::from_secs(5),
            "five pages took {serving:?}"
        );

        app::log_shipping::tick().await?;
        let attempts = http.sent().len();
        assert!(attempts >= 1, "the export was tried");
        app::log_shipping::tick().await?;
        assert_eq!(
            http.sent().len(),
            attempts,
            "the failed batch is dropped, not retried for ever"
        );
        Ok(())
    }

    /// At a sample rate of nothing an ordinary page does not ship, while a refused webhook, a
    /// request that leaves a warning, and a page the debug header asks for all do.
    #[laravel::test(app = unsampled_app)]
    async fn at_a_rate_of_nothing_only_what_must_be_kept_ships(app: Application) -> laravel::Result<()> {
        let _turn = TURN.lock().await;
        seed().await?;
        let http = client::fake()
            .with("posthog.test/*", client::response())
            .prevent_stray_requests();

        app.get("/no-such-page/").await.assert_status(404);
        app.post("/hooks/stripe/connect")
            .header("stripe-signature", "t=1,v1=00")
            .header("content-type", "application/json")
            .body("{}")
            .await
            .assert_status(400);
        app.get("/no-such-page/")
            .header("x-debug-log", "1")
            .await
            .assert_status(404);
        app::log_shipping::tick().await?;

        let sent = http.sent();
        let shipped: Vec<_> = sent
            .iter()
            .filter(|request| request.url() == ENDPOINT)
            .cloned()
            .collect();
        let mut kept: Vec<(String, Option<Any>)> = wide_events(&shipped)
            .into_iter()
            .map(|(_, record)| {
                let reason = record
                    .attributes
                    .iter()
                    .find(|(name, _)| name == "keep_reason")
                    .map(|(_, value)| value.clone());
                (record.body.split(' ').take(3).collect::<Vec<_>>().join(" "), reason)
            })
            .collect();
        kept.sort_by(|left, right| left.0.cmp(&right.0));
        assert_eq!(
            kept,
            [
                ("GET /no-such-page/ 404".to_owned(), Some(Any::Text("debug".to_owned()))),
                (
                    "POST /hooks/stripe/connect 400".to_owned(),
                    Some(Any::Text("refused".to_owned()))
                ),
            ]
        );
        Ok(())
    }
}
