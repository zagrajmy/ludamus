//! Media on Google Cloud Storage, set up the way Django's settings set up
//! `storages.backends.gcloud` (`GS_BUCKET_NAME`, `GS_CREDENTIALS_JSON`, `GS_LOCATION`), against a
//! local fake of the GCS JSON API that `STORAGE_EMULATOR_HOST` points at, as it points Google's
//! Python client. Each server must read what the other wrote: the same object names, content
//! types and public URLs.

#[cfg(test)]
mod media {

    use std::collections::BTreeMap;
    use std::io::{Read, Write};
    use std::net::{TcpListener, TcpStream};
    use std::sync::{Mutex, OnceLock};

    use base64::Engine;
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use laravel::testing::prelude::*;

    const BUCKET: &str = "zagrajmy-media";
    const CLIENT_EMAIL: &str = "media@zagrajmy.iam.gserviceaccount.com";

    /// What the fake bucket holds and what it was asked.
    #[derive(Default)]
    struct Fake {
        /// Object name to its content type and bytes.
        objects: BTreeMap<String, (String, Vec<u8>)>,
        /// The JWT assertions the token endpoint was given.
        assertions: Vec<String>,
        /// Storage calls made without the token the endpoint handed out.
        unauthorised: u32,
    }

    fn fake() -> &'static Mutex<Fake> {
        static FAKE: OnceLock<Mutex<Fake>> = OnceLock::new();
        FAKE.get_or_init(Mutex::default)
    }

    fn with_fake<T>(read: impl FnOnce(&mut Fake) -> T) -> T {
        let mut held = fake().lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        read(&mut held)
    }

    /// `%xx` decoding, enough for the names the server quotes.
    fn unquote(text: &str) -> String {
        let mut out = Vec::new();
        let mut bytes = text.bytes();
        while let Some(byte) = bytes.next() {
            if byte == b'%' {
                let pair: String = bytes.by_ref().take(2).map(char::from).collect();
                out.push(u8::from_str_radix(&pair, 16).unwrap_or(b'?'));
            } else {
                out.push(byte);
            }
        }
        String::from_utf8_lossy(&out).into_owned()
    }

    struct Request {
        method: String,
        path: String,
        query: String,
        headers: BTreeMap<String, String>,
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
        let target = first.next()?;
        let (path, query) = target.split_once('?').unwrap_or((target, ""));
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
            path: path.to_owned(),
            query: query.to_owned(),
            headers,
            body,
        })
    }

    fn query_value(query: &str, key: &str) -> Option<String> {
        query
            .split('&')
            .find_map(|pair| pair.strip_prefix(key)?.strip_prefix('='))
            .map(unquote)
    }

    /// The token endpoint and the three object calls django-storages makes.
    fn answer(request: &Request) -> (u16, String, Vec<u8>) {
        let json = || "application/json".to_owned();
        if request.path == "/token" {
            let form = String::from_utf8_lossy(&request.body).into_owned();
            with_fake(|fake| {
                fake.assertions
                    .push(query_value(&form, "assertion").unwrap_or_default());
            });
            if query_value(&form, "grant_type").as_deref() != Some("urn:ietf:params:oauth:grant-type:jwt-bearer") {
                return (400, json(), b"{}".to_vec());
            }
            return (
                200,
                json(),
                br#"{"access_token":"fake-token","expires_in":3600}"#.to_vec(),
            );
        }
        if request.headers.get("authorization").map(String::as_str) != Some("Bearer fake-token") {
            with_fake(|fake| fake.unauthorised = fake.unauthorised.saturating_add(1));
            return (401, json(), b"{}".to_vec());
        }
        let upload = format!("/upload/storage/v1/b/{BUCKET}/o");
        if request.method == "POST" && request.path == upload {
            let name = query_value(&request.query, "name").unwrap_or_default();
            let kind = request.headers.get("content-type").cloned().unwrap_or_default();
            with_fake(|fake| fake.objects.insert(name.clone(), (kind, request.body.clone())));
            return (200, json(), format!(r#"{{"name":"{name}"}}"#).into_bytes());
        }
        let objects = format!("/storage/v1/b/{BUCKET}/o/");
        let Some(name) = request.path.strip_prefix(&objects).map(unquote) else {
            return (404, json(), b"{}".to_vec());
        };
        match request.method.as_str() {
            "GET" if request.query.contains("alt=media") => with_fake(|fake| {
                fake.objects.get(&name).map_or_else(
                    || (404, json(), b"{}".to_vec()),
                    |(kind, bytes)| (200, kind.clone(), bytes.clone()),
                )
            }),
            "DELETE" => match with_fake(|fake| fake.objects.remove(&name)) {
                Some(_) => (204, "text/plain".to_owned(), Vec::new()),
                None => (404, json(), b"{}".to_vec()),
            },
            _ => (405, "text/plain".to_owned(), Vec::new()),
        }
    }

    fn serve(listener: &TcpListener) {
        for mut stream in listener.incoming().flatten() {
            let Some(request) = read_request(&mut stream) else {
                continue;
            };
            let (status, kind, body) = answer(&request);
            let head = format!(
                "HTTP/1.1 {status} Fake\r\ncontent-type: {kind}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                body.len()
            );
            drop(stream.write_all(head.as_bytes()).and_then(|()| stream.write_all(&body)));
        }
    }

    /// The fake's address, started once per test binary.
    fn address() -> &'static str {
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

    /// A throwaway service-account key; none is committed.
    fn private_key() -> String {
        let made = std::process::Command::new("openssl")
            .args(["genpkey", "-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048"])
            .output()
            .map_or_else(
                |_| String::new(),
                |output| String::from_utf8_lossy(&output.stdout).into_owned(),
            );
        assert!(made.contains("PRIVATE KEY"), "openssl made a key");
        made
    }

    fn media_app() -> Application {
        let credentials = serde_json::json!({
            "type": "service_account",
            "client_email": CLIENT_EMAIL,
            "private_key": private_key(),
            "token_uri": format!("http://{}/token", address()),
        });
        app::configure()
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs([
                ("APP_URL", "http://media.test".to_owned()),
                ("DJANGO_SECRET_KEY", "media-test-secret".to_owned()),
                ("INERTIA_SSR", "false".to_owned()),
                ("LOG_LEVEL", "error".to_owned()),
                ("GS_BUCKET_NAME", BUCKET.to_owned()),
                ("GS_LOCATION", "media".to_owned()),
                ("GS_CREDENTIALS_JSON", credentials.to_string()),
                ("STORAGE_EMULATOR_HOST", format!("http://{}", address())),
            ])
            .create()
    }

    fn disk_app() -> Application {
        app::configure()
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs([
                ("APP_URL", "http://media.test"),
                ("DJANGO_SECRET_KEY", "media-test-secret"),
                ("INERTIA_SSR", "false"),
                ("LOG_LEVEL", "error"),
                ("GS_BUCKET_NAME", BUCKET),
                ("GS_LOCATION", "media"),
            ])
            .create()
    }

    #[laravel::test(app = media_app)]
    async fn an_upload_lands_where_django_keeps_it_and_reads_back(_app: Application) -> laravel::Result<()> {
        let stored = app::uploads::store("sessions", "Cover.JPG", b"rust bytes").await?;
        let has_django_name = stored
            .strip_prefix("sessions/")
            .and_then(|name| name.strip_suffix(".jpg"))
            .is_some_and(|hex| hex.len() == 32 && hex.bytes().all(|byte| byte.is_ascii_hexdigit()));
        assert!(has_django_name, "unique_upload_to's name: {stored}");
        assert_eq!(
            with_fake(|fake| fake.objects.get(&format!("media/{stored}")).cloned()),
            Some(("image/jpeg".to_owned(), b"rust bytes".to_vec())),
            "GS_LOCATION, then the stored name, typed as mimetypes guesses"
        );
        assert_eq!(app::uploads::read(&stored).await?, Some(b"rust bytes".to_vec()));
        assert_eq!(
            app::uploads::url(&stored),
            format!("http://{}/{BUCKET}/media/{stored}", address()),
            "blob.public_url, on the emulator's host as Google's client puts it"
        );

        app::uploads::delete(&stored).await;
        assert_eq!(app::uploads::read(&stored).await?, None, "deleted from the bucket");
        app::uploads::delete(&stored).await;

        assert_eq!(
            with_fake(|fake| fake.unauthorised),
            0,
            "every storage call carried the token"
        );
        let claims: serde_json::Value = with_fake(|fake| fake.assertions.first().cloned())
            .and_then(|assertion| assertion.split('.').nth(1).map(str::to_owned))
            .and_then(|payload| URL_SAFE_NO_PAD.decode(payload).ok())
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        assert_eq!(
            (claims["iss"].as_str(), claims["aud"].as_str()),
            (Some(CLIENT_EMAIL), Some("https://oauth2.googleapis.com/token")),
            "the JWT-bearer grant names the service account and, as google-auth does, Google's endpoint"
        );
        Ok(())
    }

    #[laravel::test(app = media_app)]
    async fn an_object_django_wrote_is_read_and_linked(app: Application) -> laravel::Result<()> {
        with_fake(|fake| {
            fake.objects.insert(
                "media/avatars/from django ł.png".to_owned(),
                ("image/png".to_owned(), b"django bytes".to_vec()),
            )
        });
        assert_eq!(
            app::uploads::read("avatars/from django ł.png").await?,
            Some(b"django bytes".to_vec())
        );
        assert_eq!(
            app::uploads::url("avatars/from django ł.png"),
            format!("http://{}/{BUCKET}/media/avatars/from%20django%20%C5%82.png", address()),
            "quoted as Google's client quotes it, slashes kept"
        );
        assert_eq!(app::uploads::read("avatars/missing.png").await?, None);

        app.get("/media/avatars/a.png")
            .await
            .assert_redirect_to(format!("http://{}/{BUCKET}/media/avatars/a.png", address()));
        Ok(())
    }

    #[laravel::test(app = disk_app)]
    async fn without_all_three_settings_media_stay_on_disk(app: Application) -> laravel::Result<()> {
        assert_eq!(app::uploads::url("sessions/a.jpg"), "/media/sessions/a.jpg");
        app.get("/media/sessions/missing.jpg").await.assert_status(404);
        Ok(())
    }
}
