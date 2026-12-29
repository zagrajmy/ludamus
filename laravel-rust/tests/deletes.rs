//! The maintainer's deletes. A soft delete is the app's own reversible form and leaves every
//! row, file and chat room where it was. A hard delete takes the cascade and then, as a queued
//! job, every stored file and every chat room the removed rows left behind, and nothing a
//! surviving row still uses. Django's admin deletes the rows and leaves the rest: this is
//! deliberately not its behaviour.
//!
//! The bucket and the chat Worker are faked at the HTTP client, each test with a world of its own.

#[cfg(test)]
mod support;

#[cfg(test)]
mod deletes {
    use std::collections::BTreeSet;
    use std::path::PathBuf;
    use std::sync::{Arc, Mutex, OnceLock, PoisonError};
    use std::time::{SystemTime, UNIX_EPOCH};

    use base64::Engine;
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use hmac::{Hmac, KeyInit, Mac};
    use laravel::db;
    use laravel::http::client::{Request, response};
    use laravel::testing::prelude::*;
    use laravel::time::{SignedDuration, Timestamp};
    use serde_json::{Value, json};
    use sha2::{Digest, Sha256};

    const SECRET: &str = "deletes-test-secret";
    const BUCKET: &str = "zagrajmy-media";
    const MAINTAINER: i64 = 2;
    const NOT_FOUND: &str = "Resource not found";

    fn signing_key() -> &'static str {
        static KEY: OnceLock<String> = OnceLock::new();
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

    thread_local! {
        /// The media folder of the test running on this thread, when its media is on disk.
        static MEDIA: std::cell::RefCell<Option<PathBuf>> = const { std::cell::RefCell::new(None) };
    }

    fn media_root() -> PathBuf {
        static ROOTS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let root = std::env::temp_dir().join(format!(
            "zagrajmy-deletes-media-{}-{}",
            std::process::id(),
            ROOTS.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        ));
        drop(std::fs::remove_dir_all(&root));
        MEDIA.with_borrow_mut(|held| *held = Some(root.clone()));
        root
    }

    fn base_envs(database: crate::support::Database) -> Vec<(&'static str, String)> {
        vec![
            ("APP_URL", "http://panel.test".to_owned()),
            ("DB_CONNECTION", database.connection),
            ("DATABASE_URL", database.url),
            ("MAIL_FILE_DIR", database.mail_dir),
            ("DJANGO_SECRET_KEY", SECRET.to_owned()),
            ("INERTIA_SSR", "false".to_owned()),
            ("LOG_LEVEL", "error".to_owned()),
            ("PARLEY_AGENT_HOST", "parley.test".to_owned()),
            ("PARLEY_SIGNING_PRIVATE_KEY", signing_key().replace('\n', "\\n")),
        ]
    }

    /// Media on the disk, in a folder of the test's own.
    fn disk_app() -> Application {
        let mut envs = base_envs(crate::support::database("deletes", ""));
        envs.push(("MEDIA_ROOT", media_root().display().to_string()));
        let app = app::configure()
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs(envs)
            .create();
        crate::support::remember(app)
    }

    /// Media in the bucket, as production keeps it.
    fn bucket_app() -> Application {
        let credentials = json!({
            "type": "service_account",
            "client_email": "media@zagrajmy.iam.gserviceaccount.com",
            "private_key": signing_key(),
            "token_uri": "http://gcs.test/token",
        });
        let mut envs = base_envs(crate::support::database("deletes", ""));
        envs.extend([
            ("GS_BUCKET_NAME", BUCKET.to_owned()),
            ("GS_LOCATION", "media".to_owned()),
            ("GS_CREDENTIALS_JSON", credentials.to_string()),
            ("STORAGE_EMULATOR_HOST", "http://gcs.test".to_owned()),
        ]);
        let app = app::configure()
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs(envs)
            .create();
        crate::support::remember(app)
    }

    /// What the bucket and the Worker hold, and how the Worker is doing.
    #[derive(Default)]
    struct World {
        objects: BTreeSet<String>,
        rooms: BTreeSet<String>,
        /// The spheres whose every pass was taken back.
        revoked: BTreeSet<String>,
        worker_down: bool,
        deletions: Vec<Value>,
    }

    type Shared = Arc<Mutex<World>>;

    fn with<T>(world: &Shared, read: impl FnOnce(&mut World) -> T) -> T {
        read(&mut world.lock().unwrap_or_else(PoisonError::into_inner))
    }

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

    fn claims_of(request: &Request) -> Value {
        let body: Value = serde_json::from_slice(request.body()).unwrap_or_default();
        body["token"]
            .as_str()
            .and_then(|token| token.split('.').nth(1))
            .and_then(|payload| URL_SAFE_NO_PAD.decode(payload).ok())
            .and_then(|json| serde_json::from_slice(&json).ok())
            .unwrap_or_default()
    }

    fn names(list: &Value) -> Vec<String> {
        list.as_array().map_or_default(|items| {
            items
                .iter()
                .filter_map(|item| item.as_str().map(str::to_owned))
                .collect()
        })
    }

    /// The bucket's object delete and the Worker's room deletion, over the test's world.
    fn faked(world: &Shared) -> laravel::http::client::HttpFake {
        let (bucket, worker, revoker) = (Arc::clone(world), Arc::clone(world), Arc::clone(world));
        laravel::http::client::fake()
            .with(
                "gcs.test/token",
                response().json(json!({ "access_token": "fake-token", "expires_in": 3600 })),
            )
            .with("gcs.test/storage/*", move |request: &Request| {
                let name = request
                    .url()
                    .rsplit_once("/o/")
                    .map_or_default(|(_, name)| unquote(name));
                if request.method().as_str() != "DELETE" {
                    return response().status(405);
                }
                if with(&bucket, |held| held.objects.remove(&name)) {
                    response().status(204)
                } else {
                    response().status(404)
                }
            })
            .with("parley.test/rooms/delete", move |request: &Request| {
                let claims = claims_of(request);
                with(&worker, |held| {
                    if held.worker_down {
                        return response().status(503);
                    }
                    for room in names(&claims["rooms"]) {
                        held.rooms.remove(&room);
                    }
                    held.deletions.push(claims.clone());
                    response().status(204)
                })
            })
            .with("parley.test/revoke", move |request: &Request| {
                let claims = claims_of(request);
                with(&revoker, |held| {
                    if claims["sub"] == "*" {
                        held.revoked
                            .insert(claims["sphere"].as_str().unwrap_or_default().to_owned());
                    }
                    response().status(204)
                })
            })
            .with("parley.test/*", response().status(204))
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

    /// `signing.dumps({"user_id": …}, salt="ludamus.mcp")`: a maintainer token.
    fn maintainer() -> String {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |elapsed| elapsed.as_secs());
        let payload = json!({ "user_id": MAINTAINER }).to_string();
        let value = format!("{}:{}", URL_SAFE_NO_PAD.encode(payload), base62(now));
        let key = Sha256::digest(format!("ludamus.mcpsigner{SECRET}").as_bytes());
        let mut mac = Hmac::<Sha256>::new_from_slice(&key).expect("HMAC takes a key of any length");
        mac.update(value.as_bytes());
        format!("Bearer {value}:{}", URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes()))
    }

    async fn tool(app: &Application, name: &str, arguments: Value) -> Value {
        app.post("/mcp/")
            .header("Authorization", maintainer())
            .json(json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": { "name": name, "arguments": arguments },
            }))
            .await
            .json()
    }

    fn text(body: &Value) -> String {
        body.pointer("/result/content/0/text")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned()
    }

    fn outcome(body: &Value) -> Value {
        serde_json::from_str(&text(body)).unwrap_or(Value::Null)
    }

    async fn count(sql: &'static str) -> laravel::Result<i64> {
        Ok(db::default_connection()?
            .query(sql)
            .scalar::<i64>()
            .await?
            .unwrap_or_default())
    }

    async fn insert_user(id: i64, superuser: bool, avatar: &str) -> laravel::Result<()> {
        let (name, email) = (format!("user{id}"), format!("user{id}@panel.test"));
        db::query!(
            "INSERT INTO \"user\" (id, password, is_superuser, date_joined, email, is_active, is_staff, name, slug,
                   user_type, username, discord_username, avatar_url, claim_token, email_verified,
                   pending_email, age_band, privacy_revision, language, avatar_source, uploaded_avatar)
             VALUES ({id}, '', {superuser}, '2030-01-01 00:00:00.000000', {email}, TRUE, FALSE, {name},
                   {name}, 'active', {name}, '', '', '', TRUE, '', '16_plus', '00000000000000000000000000000000', 'en',
                   'gravatar', {avatar})"
        )
        .insert()
        .await?;
        Ok(())
    }

    async fn insert_event(id: i64, sphere_id: i64, cover: &str, logo: &str) -> laravel::Result<()> {
        let slug = format!("event{id}");
        db::query!(
            "INSERT INTO event (id, name, slug, description, start_time, end_time, sphere_id, cover_image, logo,
                   auto_confirm_sessions, use_session_cover_placeholders, use_participants_label,
                   cover_image_original_name, logo_original_name, address, visibility)
             VALUES ({id}, {slug}, {slug}, '', '2030-05-01 08:00:00.000000', '2030-05-03 20:00:00.000000', {sphere_id},
                   {cover}, {logo}, FALSE, FALSE, FALSE, '', '', '', 'public')"
        )
        .insert()
        .await?;
        Ok(())
    }

    async fn insert_session(id: i64, event_id: i64, cover: &str) -> laravel::Result<()> {
        let slug = format!("session{id}");
        db::query!(
            "INSERT INTO session (id, title, slug, description, creation_time, modification_time, participants_limit,
                   min_age, status, contact_email, duration, cover_image, event_id, ident,
                   cover_image_original_name, facilitator_name, schedule_confirmed, contact_language)
             VALUES ({id}, {slug}, {slug}, '', '2030-01-01 00:00:00.000000', '2030-01-01 00:00:00.000000', 0, 0,
                   'accepted', '', '', {cover}, {event_id}, '', '', 'Host', FALSE, 'pl')"
        )
        .insert()
        .await?;
        Ok(())
    }

    async fn insert_map_page(event_id: i64, image: &str) -> laravel::Result<()> {
        let map = db::query!(
            "INSERT INTO event_map (name, creation_time, modification_time, event_id)
             VALUES ('Plan', '2030-01-01 00:00:00', '2030-01-01 00:00:00', {event_id})
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();
        db::query!(
            "INSERT INTO event_map_page (image, image_original_name, \"order\", event_map_id)
             VALUES ({image}, 'plan.png', 0, {map})"
        )
        .insert()
        .await?;
        Ok(())
    }

    /// An encounter with a header, a signup and the chat its two people share.
    async fn insert_encounter(id: i64, sphere_id: i64, header: &str) -> laravel::Result<()> {
        let code = format!("ENC{id:03}");
        db::query!(
            "INSERT INTO encounter (id, title, description, game, start_time, end_time, place, max_participants,
                   share_code, header_image, creation_time, creator_id, sphere_id, header_image_original_name, is_public)
             VALUES ({id}, 'Game night', '', '', '2999-01-01 10:00:00', NULL, '', 0, {code}, {header},
                   '2030-01-01 00:00:00', 1, {sphere_id}, '', TRUE)"
        )
        .insert()
        .await?;
        db::query!(
            "INSERT INTO encounter_rsvp (creation_time, encounter_id, user_id) VALUES ('2030-01-01 00:00:00', {id}, 3)"
        )
        .insert()
        .await?;
        db::query!(
            "INSERT INTO parley_conversation (id, kind, title, created_at, pair_key, created_by_id, party_id, encounter_id)
             VALUES ({id}, 'encounter', '', '2030-01-01 00:00:00', NULL, 1, NULL, {id})"
        )
        .insert()
        .await?;
        for member in [1_i64, 3] {
            db::query!(
                "INSERT INTO parley_conversation_member (state, is_admin, joined_at, updated_at, conversation_id, user_id)
                 VALUES ('active', FALSE, '2030-01-01 00:00:00', '2030-01-01 00:00:00', {id}, {member})"
            )
            .insert()
            .await?;
        }
        Ok(())
    }

    /// Two spheres. The first holds events 10 (to delete) and 11 (its sibling); the second holds
    /// event 20 and encounter 40. Every stored name is written to `world` and, on disk, to the
    /// media folder; session 101 of event 10 shares its cover with session 110 of event 11.
    async fn seed(world: &Shared) -> laravel::Result<()> {
        crate::support::build_schema().await?;
        db::query!(
            "INSERT INTO django_site (id, name, domain) VALUES (1, 'Panel', 'panel.test'), (2, 'Other', 'other.test');
             INSERT INTO sphere (id, name, site_id, allow_facilitator_session_edit, logo, logo_original_name,
                   encounters_policy, event_cover_buttons_at_bottom, visibility, parley_enabled,
                   parley_events_enabled, parley_organizers_enabled, require_session_space)
             VALUES (1, 'Panel', 1, FALSE, 'spheres/one.svg', '', 'everyone', FALSE, 'public', TRUE, TRUE, TRUE, FALSE),
                    (2, 'Other', 2, FALSE, 'spheres/two.svg', '', 'everyone', FALSE, 'public', TRUE, TRUE, TRUE, FALSE);"
        )
        .unprepared()
        .await?;
        insert_user(1, false, "users/one.png").await?;
        insert_user(MAINTAINER, true, "").await?;
        insert_user(3, false, "users/three.png").await?;
        insert_event(10, 1, "events/ten-cover.png", "events/ten-logo.svg").await?;
        insert_event(11, 1, "events/eleven-cover.png", "").await?;
        insert_event(20, 2, "events/twenty-cover.png", "").await?;
        insert_session(100, 10, "sessions/hundred.png").await?;
        insert_session(101, 10, "sessions/shared.png").await?;
        insert_session(110, 11, "sessions/shared.png").await?;
        insert_session(200, 20, "sessions/two-hundred.png").await?;
        insert_map_page(10, "eventmappages/ten.png").await?;
        insert_map_page(11, "eventmappages/eleven.png").await?;
        insert_encounter(40, 2, "encounters/forty.png").await?;
        insert_encounter(41, 1, "encounters/forty-one.png").await?;
        db::query!("DELETE FROM rust_job").update().await?;
        let files = [
            "spheres/one.svg",
            "spheres/two.svg",
            "users/one.png",
            "users/three.png",
            "events/ten-cover.png",
            "events/ten-logo.svg",
            "events/eleven-cover.png",
            "events/twenty-cover.png",
            "sessions/hundred.png",
            "sessions/shared.png",
            "sessions/two-hundred.png",
            "eventmappages/ten.png",
            "eventmappages/eleven.png",
            "encounters/forty.png",
            "encounters/forty-one.png",
        ];
        let root = MEDIA.with_borrow(Clone::clone);
        for file in files {
            with(world, |held| held.objects.insert(format!("media/{file}")));
            if let Some(root) = &root {
                let path = root.join(file);
                if let Some(folder) = path.parent() {
                    std::fs::create_dir_all(folder)?;
                }
                std::fs::write(path, b"bytes")?;
            }
        }
        with(world, |held| {
            for room in [
                "organizers:1",
                "organizers:2",
                "event:1:10",
                "event:1:11",
                "event:2:20",
                "session:1:100",
                "session:1:101",
                "session:1:110",
                "session:2:200",
                "conversation:40",
                "conversation:41",
            ] {
                held.rooms.insert(room.to_owned());
            }
        });
        Ok(())
    }

    fn on_disk(file: &str) -> bool {
        MEDIA.with_borrow(|root| root.as_ref().is_some_and(|root| root.join(file).is_file()))
    }

    fn later(seconds: i64) -> Timestamp {
        let now = laravel::now().timestamp();
        now.checked_add(SignedDuration::from_secs(seconds)).unwrap_or(now)
    }

    async fn purge_jobs() -> laravel::Result<i64> {
        count("SELECT COUNT(*) FROM rust_job WHERE kind = 'purge'").await
    }

    /// The blast radius is shown first, the shared cover left out of it; a delete that names
    /// another sphere, the wrong row or no row is refused and queues nothing.
    #[laravel::test(app = disk_app)]
    async fn a_preview_lists_what_goes_and_an_unconfirmed_delete_is_refused(app: Application) -> laravel::Result<()> {
        let world = Shared::default();
        seed(&world).await?;
        let http = faked(&world);

        let preview = outcome(
            &tool(
                &app,
                "preview_hard_delete",
                json!({ "model": "event", "sphere_id": 1, "pk": 10 }),
            )
            .await,
        );
        assert_eq!(preview["rows"]["event"], 1, "{preview}");
        assert_eq!(preview["rows"]["session"], 2, "{preview}");
        assert_eq!(preview["rows"]["event_map_page"], 1, "{preview}");
        assert_eq!(
            preview["files"],
            json!([
                "eventmappages/ten.png",
                "events/ten-cover.png",
                "events/ten-logo.svg",
                "sessions/hundred.png"
            ]),
            "the shared cover is not listed: {preview}"
        );
        assert_eq!(
            preview["rooms"],
            json!(["event:1:10", "session:1:100", "session:1:101"])
        );
        assert_eq!(preview["confirm"], "event 10");
        assert_eq!(
            count("SELECT COUNT(*) FROM event WHERE id = 10").await?,
            1,
            "a preview deletes nothing"
        );

        let foreign = tool(
            &app,
            "hard_delete",
            json!({ "model": "event", "sphere_id": 2, "pk": 10, "confirm": "event 10" }),
        )
        .await;
        assert_eq!(text(&foreign), NOT_FOUND);
        let unconfirmed = tool(
            &app,
            "hard_delete",
            json!({ "model": "event", "sphere_id": 1, "pk": 10, "confirm": "event 11" }),
        )
        .await;
        assert_eq!(unconfirmed["result"]["isError"], true, "{unconfirmed}");
        let unnamed = tool(
            &app,
            "hard_delete",
            json!({ "model": "event", "sphere_id": 1, "pk": 10 }),
        )
        .await;
        assert_eq!(unnamed["result"]["isError"], true, "{unnamed}");
        assert_eq!(count("SELECT COUNT(*) FROM event WHERE id = 10").await?, 1);
        assert_eq!(purge_jobs().await?, 0, "a refused delete queues nothing");
        assert!(on_disk("events/ten-cover.png"));
        drop(http);
        Ok(())
    }

    /// No row, no file on disk and no room of the event remains, and its sibling keeps all of
    /// its own, the cover they share included.
    #[laravel::test(app = disk_app)]
    async fn a_hard_deleted_event_leaves_no_row_file_or_room_and_spares_its_sibling(
        app: Application,
    ) -> laravel::Result<()> {
        let world = Shared::default();
        seed(&world).await?;
        let http = faked(&world);

        let deleted = tool(
            &app,
            "hard_delete",
            json!({ "model": "event", "sphere_id": 1, "pk": 10, "confirm": "event 10" }),
        )
        .await;
        assert_eq!(deleted["result"]["isError"], false, "{deleted}");
        assert_eq!(count("SELECT COUNT(*) FROM event WHERE id = 10").await?, 0);
        assert_eq!(count("SELECT COUNT(*) FROM session WHERE event_id = 10").await?, 0);
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM event_map_page p JOIN event_map m ON m.id = p.event_map_id WHERE m.event_id = 10"
            )
            .await?,
            0
        );
        assert_eq!(purge_jobs().await?, 1, "the cleanup commits with the delete");
        assert!(on_disk("events/ten-cover.png"), "files wait for the job");

        app::jobs::run_due("test", laravel::now().timestamp()).await?;

        for gone in [
            "events/ten-cover.png",
            "events/ten-logo.svg",
            "sessions/hundred.png",
            "eventmappages/ten.png",
        ] {
            assert!(!on_disk(gone), "{gone} is gone");
        }
        for kept in [
            "events/eleven-cover.png",
            "sessions/shared.png",
            "eventmappages/eleven.png",
            "spheres/one.svg",
            "encounters/forty-one.png",
        ] {
            assert!(on_disk(kept), "{kept} stays");
        }
        let rooms = with(&world, |held| held.rooms.clone());
        for gone in ["event:1:10", "session:1:100", "session:1:101"] {
            assert!(!rooms.contains(gone), "{gone} is deleted on the Worker");
        }
        for kept in ["event:1:11", "session:1:110", "organizers:1", "conversation:41"] {
            assert!(rooms.contains(kept), "{kept} stays on the Worker");
        }
        let deletion = with(&world, |held| held.deletions.first().cloned()).unwrap_or_default();
        assert_eq!(deletion["aud"], "parley-room-deletion", "{deletion}");
        assert_eq!(
            with(&world, |held| held.revoked.clone()),
            BTreeSet::from(["1".to_owned()]),
            "a pass that still names the event is taken back"
        );
        assert_eq!(count("SELECT COUNT(*) FROM event WHERE id = 11").await?, 1);
        assert_eq!(count("SELECT COUNT(*) FROM session WHERE id = 110").await?, 1);
        assert_eq!(purge_jobs().await?, 0, "the job is done");
        drop(http);
        Ok(())
    }

    #[laravel::test(app = disk_app)]
    async fn a_room_cleanup_without_files_survives_an_unavailable_media_table(app: Application) -> laravel::Result<()> {
        let world = Shared::default();
        seed(&world).await?;
        let http = faked(&world);

        let deleted = tool(
            &app,
            "hard_delete",
            json!({ "model": "session", "sphere_id": 1, "pk": 101, "confirm": "session 101" }),
        )
        .await;
        assert_eq!(deleted["result"]["isError"], false, "{deleted}");
        assert_eq!(purge_jobs().await?, 1);
        db::query!("ALTER TABLE cover_design RENAME TO cover_design_gone")
            .unprepared()
            .await?;

        assert_eq!(app::jobs::run_due("test", laravel::now().timestamp()).await?, 1);
        assert_eq!(purge_jobs().await?, 0);
        assert!(with(&world, |held| held.revoked.contains("1")));
        assert!(!with(&world, |held| held.rooms.contains("session:1:101")));
        assert!(on_disk("sessions/shared.png"), "session 110 still uses the cover");
        drop(http);
        Ok(())
    }

    fn assert_only_sphere_two_was_purged(world: &Shared) {
        let (objects, rooms, revoked) = with(world, |held| {
            (held.objects.clone(), held.rooms.clone(), held.revoked.clone())
        });
        for gone in [
            "media/spheres/two.svg",
            "media/events/twenty-cover.png",
            "media/sessions/two-hundred.png",
            "media/encounters/forty.png",
        ] {
            assert!(!objects.contains(gone), "{gone} is gone from the bucket");
        }
        for kept in [
            "media/spheres/one.svg",
            "media/events/ten-cover.png",
            "media/sessions/shared.png",
            "media/encounters/forty-one.png",
            "media/users/one.png",
        ] {
            assert!(objects.contains(kept), "{kept} stays in the bucket");
        }
        for gone in ["organizers:2", "event:2:20", "session:2:200", "conversation:40"] {
            assert!(!rooms.contains(gone), "{gone} is deleted on the Worker");
        }
        for kept in ["organizers:1", "event:1:10", "session:1:100", "conversation:41"] {
            assert!(rooms.contains(kept), "{kept} stays on the Worker");
        }
        assert_eq!(
            revoked,
            BTreeSet::from(["2".to_owned()]),
            "only the deleted sphere's passes go"
        );
    }

    /// A whole sphere, with media in the bucket: its rows, objects, rooms and its encounter's
    /// chat go; the other sphere's stay. The Worker is down for the first attempt, and the
    /// retried job finishes the work.
    #[laravel::test(app = bucket_app)]
    async fn a_hard_deleted_sphere_is_cleaned_up_by_a_job_that_survives_a_failure(
        app: Application,
    ) -> laravel::Result<()> {
        let world = Shared::default();
        seed(&world).await?;
        let http = faked(&world);
        with(&world, |held| held.worker_down = true);

        let deleted = tool(
            &app,
            "hard_delete",
            json!({ "model": "sphere", "sphere_id": 2, "pk": 2, "confirm": "sphere 2" }),
        )
        .await;
        assert_eq!(deleted["result"]["isError"], false, "{deleted}");
        for table in ["sphere", "event", "encounter"] {
            let left = match table {
                "sphere" => count("SELECT COUNT(*) FROM sphere WHERE id = 2").await?,
                "event" => count("SELECT COUNT(*) FROM event WHERE sphere_id = 2").await?,
                _ => count("SELECT COUNT(*) FROM encounter WHERE sphere_id = 2").await?,
            };
            assert_eq!(left, 0, "no {table} of the sphere remains");
        }
        assert_eq!(count("SELECT COUNT(*) FROM session WHERE id = 200").await?, 0);
        assert_eq!(
            count("SELECT COUNT(*) FROM parley_conversation WHERE id = 40").await?,
            0,
            "the encounter's chat goes with it"
        );
        assert_eq!(
            count("SELECT COUNT(*) FROM parley_conversation_member WHERE conversation_id = 40").await?,
            0
        );

        assert_eq!(
            app::jobs::run_due("test", laravel::now().timestamp()).await?,
            0,
            "the Worker is down"
        );
        assert_eq!(purge_jobs().await?, 1, "the job waits for another attempt");
        assert!(
            with(&world, |held| held.rooms.contains("event:2:20")),
            "the rooms are still there"
        );

        with(&world, |held| held.worker_down = false);
        assert_eq!(app::jobs::run_due("test", later(120)).await?, 1, "the retry finishes");
        assert_eq!(purge_jobs().await?, 0);

        assert_only_sphere_two_was_purged(&world);
        assert_eq!(count("SELECT COUNT(*) FROM sphere WHERE id = 1").await?, 1);
        assert_eq!(
            count("SELECT COUNT(*) FROM parley_conversation WHERE id = 41").await?,
            1
        );
        assert_eq!(count("SELECT COUNT(*) FROM \"user\"").await?, 3, "no account is taken");
        drop(http);
        Ok(())
    }

    /// An event with a ticket order is protected: the preview says by what, the delete refuses,
    /// and no row, file or room is touched.
    #[laravel::test(app = disk_app)]
    async fn a_protected_row_refuses_and_nothing_is_removed(app: Application) -> laravel::Result<()> {
        let world = Shared::default();
        seed(&world).await?;
        let http = faked(&world);
        db::query!(
            "INSERT INTO ticket_order (reference, email, guest_client, status, currency, total, platform_fee,
                   stripe_account_id, stripe_checkout_session_id, stripe_payment_intent_id, hold_until,
                   creation_time, modification_time, event_id)
             VALUES ('REF1', 'buyer@panel.test', '', 'paid', 'PLN', 1000, 0, '', '', '', '2030-01-01 00:00:00',
                   '2030-01-01 00:00:00', '2030-01-01 00:00:00', 10)"
        )
        .insert()
        .await?;

        let preview = outcome(
            &tool(
                &app,
                "preview_hard_delete",
                json!({ "model": "event", "sphere_id": 1, "pk": 10 }),
            )
            .await,
        );
        assert_eq!(preview["protected_by"], "ticket_order", "{preview}");

        let refused = tool(
            &app,
            "hard_delete",
            json!({ "model": "event", "sphere_id": 1, "pk": 10, "confirm": "event 10" }),
        )
        .await;
        assert_eq!(
            text(&refused),
            "Cannot delete the event: rows of ticket_order are protected from it."
        );
        assert_eq!(count("SELECT COUNT(*) FROM event WHERE id = 10").await?, 1);
        assert_eq!(count("SELECT COUNT(*) FROM session WHERE event_id = 10").await?, 2);
        assert_eq!(purge_jobs().await?, 0);
        app::jobs::run_due("test", laravel::now().timestamp()).await?;
        assert!(on_disk("events/ten-cover.png"));
        assert!(with(&world, |held| held.rooms.contains("event:1:10")));
        http.assert_nothing_sent();
        Ok(())
    }

    /// The reversible form: a soft-deleted event hides with its sessions and comes back with
    /// them, and its files and rooms are never touched. A model with no reversible form says so
    /// and names the hard delete.
    #[laravel::test(app = disk_app)]
    async fn a_soft_delete_is_undone_by_a_restore_and_touches_nothing_outside(app: Application) -> laravel::Result<()> {
        let world = Shared::default();
        seed(&world).await?;
        let http = faked(&world);

        let foreign = tool(
            &app,
            "soft_delete",
            json!({ "model": "event", "sphere_id": 2, "pk": 10 }),
        )
        .await;
        assert_eq!(text(&foreign), NOT_FOUND);
        let hidden = tool(
            &app,
            "soft_delete",
            json!({ "model": "event", "sphere_id": 1, "pk": 10 }),
        )
        .await;
        assert_eq!(hidden["result"]["isError"], false, "{hidden}");
        assert_eq!(
            count("SELECT COUNT(*) FROM event WHERE id = 10 AND deleted_at IS NOT NULL").await?,
            1
        );
        assert_eq!(
            count("SELECT COUNT(*) FROM session WHERE event_id = 10 AND deleted_at IS NOT NULL").await?,
            2,
            "its sessions hide with it"
        );
        assert_eq!(
            count("SELECT COUNT(*) FROM session WHERE event_id = 11 AND deleted_at IS NOT NULL").await?,
            0
        );
        app::jobs::run_due("test", laravel::now().timestamp()).await?;
        assert!(on_disk("events/ten-cover.png") && on_disk("sessions/hundred.png"));
        assert_eq!(purge_jobs().await?, 0);

        let restored = tool(
            &app,
            "restore_deleted",
            json!({ "model": "event", "sphere_id": 1, "pk": 10 }),
        )
        .await;
        assert_eq!(restored["result"]["isError"], false, "{restored}");
        assert_eq!(
            count("SELECT COUNT(*) FROM event WHERE id = 10 AND deleted_at IS NULL").await?,
            1
        );
        assert_eq!(
            count("SELECT COUNT(*) FROM session WHERE event_id = 10 AND deleted_at IS NULL").await?,
            2,
            "and come back with it"
        );
        assert_eq!(count("SELECT COUNT(*) FROM event_map_page").await?, 2);

        for (hide, undo) in [("soft_delete", "restore_deleted")] {
            let session = json!({ "model": "session", "sphere_id": 1, "pk": 100 });
            assert_eq!(tool(&app, hide, session.clone()).await["result"]["isError"], false);
            assert_eq!(
                count("SELECT COUNT(*) FROM session WHERE id = 100 AND deleted_at IS NOT NULL").await?,
                1
            );
            assert_eq!(tool(&app, undo, session).await["result"]["isError"], false);
            assert_eq!(
                count("SELECT COUNT(*) FROM session WHERE id = 100 AND deleted_at IS NULL").await?,
                1
            );
        }

        let no_form = tool(
            &app,
            "soft_delete",
            json!({ "model": "sphere", "sphere_id": 1, "pk": 1 }),
        )
        .await;
        assert_eq!(no_form["result"]["isError"], true, "{no_form}");
        assert!(text(&no_form).contains("hard_delete"), "{}", text(&no_form));
        assert_eq!(count("SELECT COUNT(*) FROM sphere").await?, 2);
        assert!(with(&world, |held| held.rooms.len()) == 11, "no room was touched");
        http.assert_nothing_sent();
        Ok(())
    }

    /// An account: deactivating is its reversible form; the hard delete ends its sessions and
    /// removes its avatar, and the old unconfirmed tool is gone.
    #[laravel::test(app = disk_app)]
    async fn an_account_is_deactivated_softly_and_deleted_with_its_avatar(app: Application) -> laravel::Result<()> {
        let world = Shared::default();
        seed(&world).await?;
        let http = faked(&world);

        let gone = tool(&app, "delete_user", json!({ "user": "user3" })).await;
        assert!(gone["error"].is_object() || gone["result"]["isError"] == true, "{gone}");
        assert_eq!(count("SELECT COUNT(*) FROM \"user\" WHERE id = 3").await?, 1);

        let off = tool(&app, "soft_delete", json!({ "model": "user", "pk": 3 })).await;
        assert_eq!(off["result"]["isError"], false, "{off}");
        assert_eq!(
            count("SELECT COUNT(*) FROM \"user\" WHERE id = 3 AND NOT is_active").await?,
            1
        );
        let on = tool(&app, "restore_deleted", json!({ "model": "user", "pk": 3 })).await;
        assert_eq!(on["result"]["isError"], false, "{on}");
        assert_eq!(
            count("SELECT COUNT(*) FROM \"user\" WHERE id = 3 AND is_active").await?,
            1
        );

        let preview = outcome(&tool(&app, "preview_hard_delete", json!({ "model": "user", "pk": 3 })).await);
        assert_eq!(preview["files"], json!(["users/three.png"]), "{preview}");
        let deleted = tool(
            &app,
            "hard_delete",
            json!({ "model": "user", "pk": 3, "confirm": "user 3" }),
        )
        .await;
        assert_eq!(deleted["result"]["isError"], false, "{deleted}");
        assert_eq!(count("SELECT COUNT(*) FROM \"user\" WHERE id = 3").await?, 0);
        assert_eq!(
            count("SELECT COUNT(*) FROM parley_conversation_member WHERE user_id = 3").await?,
            0
        );
        app::jobs::run_due("test", laravel::now().timestamp()).await?;
        assert!(!on_disk("users/three.png"), "the avatar is gone");
        assert!(on_disk("users/one.png"), "another's avatar stays");
        assert!(on_disk("encounters/forty.png"), "an encounter of someone else stays");
        drop(http);
        Ok(())
    }
    /// The sphere someone set up belongs to its managers and visitors too: it outlives the account.
    #[laravel::test(app = disk_app)]
    async fn a_deleted_account_leaves_the_sphere_it_set_up(app: Application) -> laravel::Result<()> {
        let world = Shared::default();
        seed(&world).await?;
        let http = faked(&world);
        let spheres = count("SELECT COUNT(*) FROM sphere").await?;
        db::query!("UPDATE sphere SET provisioned_by_id = 3 WHERE id = 1")
            .update()
            .await?;

        let deleted = tool(
            &app,
            "hard_delete",
            json!({ "model": "user", "pk": 3, "confirm": "user 3" }),
        )
        .await;

        assert_eq!(deleted["result"]["isError"], false, "{deleted}");
        assert_eq!(count("SELECT COUNT(*) FROM \"user\" WHERE id = 3").await?, 0);
        assert_eq!(count("SELECT COUNT(*) FROM sphere").await?, spheres);
        assert_eq!(
            count("SELECT COUNT(*) FROM sphere WHERE provisioned_by_id IS NOT NULL").await?,
            0
        );
        drop(http);
        Ok(())
    }

    /// An encounter the account created goes with it, and so does the chat of that encounter:
    /// its rows and its room on the Worker.
    #[laravel::test(app = disk_app)]
    async fn a_deleted_account_takes_the_chat_of_the_encounter_it_created(app: Application) -> laravel::Result<()> {
        let world = Shared::default();
        seed(&world).await?;
        let http = faked(&world);
        insert_encounter(42, 1, "").await?;
        db::query!("UPDATE encounter SET creator_id = 3 WHERE id = 42")
            .update()
            .await?;
        with(&world, |held| held.rooms.insert("conversation:42".to_owned()));

        let preview = outcome(&tool(&app, "preview_hard_delete", json!({ "model": "user", "pk": 3 })).await);
        let deleted = tool(
            &app,
            "hard_delete",
            json!({ "model": "user", "pk": 3, "confirm": "user 3" }),
        )
        .await;
        app::jobs::run_due("test", laravel::now().timestamp()).await?;

        assert_eq!(preview["rooms"], json!(["conversation:42"]), "{preview}");
        assert_eq!(deleted["result"]["isError"], false, "{deleted}");
        assert_eq!(count("SELECT COUNT(*) FROM encounter WHERE id = 42").await?, 0);
        assert_eq!(
            count("SELECT COUNT(*) FROM parley_conversation WHERE id = 42").await?,
            0
        );
        assert_eq!(
            count("SELECT COUNT(*) FROM parley_conversation_member WHERE conversation_id = 42").await?,
            0
        );
        assert!(
            !with(&world, |held| held.rooms.contains("conversation:42")),
            "the room is deleted on the Worker"
        );
        assert!(
            with(&world, |held| held.rooms.contains("conversation:40")),
            "the chat of someone else's encounter stays"
        );
        drop(http);
        Ok(())
    }
}
