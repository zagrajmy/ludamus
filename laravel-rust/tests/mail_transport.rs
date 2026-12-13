//! `EMAIL_URL` picks the transport, as in Django: an SMTP relay on a local port receives the
//! message with its headers, body and credentials, a relay that refuses keeps the mail in the job
//! table for a retry, and `filemail://` writes a file.
//!
//! Ways it could fail, each tested below: the relay never hears from us (wrong host/port); the
//! credentials go undecoded or not at all; the envelope names the wrong sender or recipient;
//! headers or the non-ASCII body arrive mangled; a refused send counts as sent and the mail is
//! gone; the file transport writes nowhere the variable names; an attachment arrives cut or
//! re-encoded; `smtp+tls://` sends in plain text when the relay offers no `STARTTLS`; the sender
//! ignores `DEFAULT_FROM_EMAIL`; a URL Django would read differently boots anyway.

mod support;

#[cfg(test)]
mod transport {
    use std::cell::RefCell;
    use std::sync::{Arc, Mutex};

    use app::jobs::{self, Job, Mail};
    use base64::Engine;
    use laravel::db;
    use laravel::testing::prelude::*;
    use laravel::time::{SignedDuration, Timestamp};
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

    const SCHEMA: &str = include_str!("fixtures/schema.sql");

    thread_local! {
        /// The relay's socket, bound before the application reads `EMAIL_URL`.
        static RELAY: RefCell<Option<std::net::TcpListener>> = const { RefCell::new(None) };
    }

    fn app_with(url: impl FnOnce(&std::path::Path) -> String) -> Application {
        app_from(url, ("MAIL_FROM_ADDRESS", "noreply@zagrajmy.net"))
    }

    /// The application with `EMAIL_URL` and one sender variable.
    fn app_from(url: impl FnOnce(&std::path::Path) -> String, sender: (&str, &str)) -> Application {
        crate::support::scratch_app("mail", |database| {
            let sqlite = format!("sqlite://{}?mode=rwc", database.display());
            app::configure().for_testing(env!("CARGO_MANIFEST_DIR")).with_envs([
                ("APP_URL", "http://mail.test".to_owned()),
                ("DB_CONNECTION", "sqlite".to_owned()),
                ("DATABASE_URL", sqlite),
                ("DJANGO_SECRET_KEY", "mail-test-secret".to_owned()),
                ("INERTIA_SSR", "false".to_owned()),
                ("LOG_LEVEL", "error".to_owned()),
                ("MAIL_FROM_NAME", "Zagrajmy".to_owned()),
                (sender.0, sender.1.to_owned()),
                ("EMAIL_URL", url(database)),
            ])
        })
    }

    fn bind_relay() -> u16 {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("a free local port");
        let port = listener.local_addr().expect("a bound port").port();
        RELAY.with_borrow_mut(|relay| *relay = Some(listener));
        port
    }

    fn smtp_app() -> Application {
        let port = bind_relay();
        app_with(|_| format!("smtp://mailer%40zagrajmy.net:s%40cret@127.0.0.1:{port}"))
    }

    /// Resend's form: `STARTTLS` required, credentials, and Django's `DEFAULT_FROM_EMAIL`.
    fn starttls_app() -> Application {
        let port = bind_relay();
        app_from(
            |_| format!("smtp+tls://resend:re_key@127.0.0.1:{port}"),
            ("DEFAULT_FROM_EMAIL", "Zagrajmy Test <hello@zagrajmy.test>"),
        )
    }

    fn django_sender_app() -> Application {
        let port = bind_relay();
        app_from(
            |_| format!("smtp://resend:re_key@127.0.0.1:{port}"),
            ("DEFAULT_FROM_EMAIL", "Zagrajmy Test <hello@zagrajmy.test>"),
        )
    }

    fn file_app() -> Application {
        // NOTE: the scratch guard removes `<database>-mail` with the database. django-environ drops
        // the path's first slash, so an absolute directory takes four.
        app_with(|database| format!("filemail:///{}-mail", database.display()))
    }

    /// A relay that speaks just enough SMTP, refusing the first `refusals` messages with a 451.
    fn relay(refusals: usize) -> Arc<Mutex<Vec<String>>> {
        let heard = Arc::new(Mutex::new(Vec::new()));
        let listener = RELAY.with_borrow_mut(Option::take).expect("smtp_app bound the relay");
        listener.set_nonblocking(true).expect("a non-blocking socket");
        let listener = tokio::net::TcpListener::from_std(listener).expect("a tokio listener");
        let transcript = Arc::clone(&heard);
        tokio::spawn(async move {
            let mut refusals = refusals;
            while let Ok((stream, _)) = listener.accept().await {
                let (read, mut write) = stream.into_split();
                let mut lines = BufReader::new(read).lines();
                drop(write.write_all(b"220 relay.test ESMTP\r\n").await);
                let mut in_data = false;
                while let Ok(Some(line)) = lines.next_line().await {
                    transcript.lock().expect("transcript").push(line.clone());
                    let reply: &[u8] = if in_data {
                        if line != "." {
                            continue;
                        }
                        in_data = false;
                        if refusals > 0 {
                            refusals = refusals.saturating_sub(1);
                            b"451 try again later\r\n"
                        } else {
                            b"250 queued\r\n"
                        }
                    } else if line.starts_with("EHLO") {
                        b"250-relay.test\r\n250-8BITMIME\r\n250 AUTH PLAIN LOGIN\r\n"
                    } else if line.starts_with("AUTH") {
                        b"235 ok\r\n"
                    } else if line == "DATA" {
                        in_data = true;
                        b"354 go on\r\n"
                    } else if line == "QUIT" {
                        drop(write.write_all(b"221 bye\r\n").await);
                        break;
                    } else {
                        b"250 ok\r\n"
                    };
                    drop(write.write_all(reply).await);
                }
            }
        });
        heard
    }

    async fn seed() -> laravel::Result<()> {
        db::default_connection()?.query(SCHEMA).unprepared().await?;
        jobs::create_table().await
    }

    fn at(minutes: i64) -> Timestamp {
        let start = Timestamp::from_second(1_900_000_000).unwrap_or_default();
        start.checked_add(SignedDuration::from_mins(minutes)).unwrap_or(start)
    }

    fn mail() -> Job {
        let mut mail = Mail::new(
            "gracz@example.com".to_owned(),
            "Zapisano Cię na sesję".to_owned(),
            "Zażółć gęślą jaźń.\nhttps://mail.test/event/e/".to_owned(),
        );
        mail.reply_to = Some("org@example.com".to_owned());
        mail.headers = vec![("List-Unsubscribe".to_owned(), "<https://mail.test/u/T/>".to_owned())];
        Job::Mail(mail)
    }

    async fn rows(sql: &'static str) -> laravel::Result<i64> {
        Ok(db::default_connection()?
            .query(sql)
            .scalar::<i64>()
            .await?
            .unwrap_or_default())
    }

    fn heard(transcript: &Arc<Mutex<Vec<String>>>) -> Vec<String> {
        transcript.lock().expect("transcript").clone()
    }

    #[laravel::test(app = smtp_app)]
    async fn the_relay_receives_the_message_whole(_app: Application) -> laravel::Result<()> {
        let transcript = relay(0);
        seed().await?;
        jobs::enqueue(&mail(), at(0)).await?;

        let handed = jobs::run_due("worker", at(0)).await?;
        let error = db::default_connection()?
            .query("SELECT last_error FROM rust_job")
            .scalar::<String>()
            .await?;
        assert_eq!(handed, 1, "the mail is handed over: {error:?}");
        let lines = heard(&transcript);
        let plain = base64::engine::general_purpose::STANDARD.encode("\0mailer@zagrajmy.net\0s@cret");
        assert!(
            lines.contains(&format!("AUTH PLAIN {plain}")),
            "decoded credentials: {lines:?}"
        );
        assert!(
            lines
                .iter()
                .any(|line| line.starts_with("MAIL FROM:<noreply@zagrajmy.net>")),
            "{lines:?}"
        );
        assert!(lines.contains(&"RCPT TO:<gracz@example.com>".to_owned()), "{lines:?}");
        for header in [
            "From: Zagrajmy <noreply@zagrajmy.net>",
            "To: gracz@example.com",
            "Reply-To: org@example.com",
            "Subject: =?utf-8?b?WmFwaXNhbm8gQ2nEmSBuYSBzZXNqxJk=?=",
            "List-Unsubscribe: <https://mail.test/u/T/>",
            "Content-Type: text/plain; charset=utf-8",
            "Content-Transfer-Encoding: 8bit",
            "Zażółć gęślą jaźń.",
            "https://mail.test/event/e/",
        ] {
            assert!(lines.iter().any(|line| line == header), "{header} in {lines:?}");
        }
        assert!(
            lines
                .iter()
                .any(|line| line.starts_with("Message-ID: <") && line.ends_with("@zagrajmy.net>")),
            "a Message-ID at the sender's domain: {lines:?}"
        );
        assert_eq!(rows("SELECT COUNT(*) FROM rust_job").await?, 0, "the job is done");
        Ok(())
    }

    #[laravel::test(app = smtp_app)]
    async fn a_refused_send_waits_in_the_table_and_goes_on_retry(_app: Application) -> laravel::Result<()> {
        let transcript = relay(1);
        seed().await?;
        jobs::enqueue(&mail(), at(0)).await?;

        assert_eq!(jobs::run_due("worker", at(0)).await?, 0, "the relay refuses");
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job WHERE state = 'pending' AND last_error LIKE '%451%'").await?,
            1,
            "the mail is kept, with the relay's answer"
        );
        assert_eq!(jobs::run_due("worker", at(1)).await?, 1, "the retry goes through");
        let offers = heard(&transcript).iter().filter(|line| *line == "DATA").count();
        assert_eq!(offers, 2, "the message was offered twice");
        assert_eq!(rows("SELECT COUNT(*) FROM rust_job").await?, 0, "and is done");
        Ok(())
    }

    #[laravel::test(app = file_app)]
    async fn filemail_writes_one_file_per_message(_app: Application) -> laravel::Result<()> {
        seed().await?;
        jobs::enqueue(&mail(), at(0)).await?;
        jobs::enqueue(&mail(), at(0)).await?;

        assert_eq!(jobs::run_due("worker", at(0)).await?, 2, "both are written");
        let database = db::default_connection()?
            .query("SELECT file FROM pragma_database_list WHERE name = 'main'")
            .scalar::<String>()
            .await?
            .unwrap_or_default();
        let files: Vec<_> = std::fs::read_dir(format!("{database}-mail"))?
            .filter_map(Result::ok)
            .map(|entry| entry.path())
            .collect();
        assert_eq!(files.len(), 2, "one file each");
        let text = std::fs::read_to_string(&files[0])?;
        assert!(
            text.contains("\r\n\r\nZażółć gęślą jaźń.\r\nhttps://mail.test/event/e/\r\n"),
            "{text}"
        );
        Ok(())
    }

    /// The attachment's body: every byte value, so an encoding slip shows.
    fn plan() -> Vec<u8> {
        (0..=255_u8).cycle().take(1000).collect()
    }

    /// The base64 lines of the part that names `file_name`, decoded.
    fn attachment_in(lines: &[String], file_name: &str) -> Vec<u8> {
        let start = lines
            .iter()
            .position(|line| line.contains(file_name))
            .unwrap_or(lines.len());
        let encoded: String = lines
            .iter()
            .skip(start)
            .skip_while(|line| !line.is_empty())
            .skip(1)
            .take_while(|line| !line.is_empty() && !line.starts_with("--"))
            .map(String::as_str)
            .collect();
        base64::engine::general_purpose::STANDARD
            .decode(encoded)
            .unwrap_or_default()
    }

    #[laravel::test(app = django_sender_app)]
    async fn an_attachment_arrives_whole_from_djangos_sender(_app: Application) -> laravel::Result<()> {
        let transcript = relay(0);
        laravel::mail::to("gracz@example.com")
            .send(
                laravel::mail::Message::new()
                    .subject("Plan")
                    .text("The plan is attached.")
                    .attach(laravel::mail::Attachment::from_bytes(plan(), "plan.bin")),
            )
            .await?;

        let lines = heard(&transcript);
        let plain = base64::engine::general_purpose::STANDARD.encode("\0resend\0re_key");
        assert!(lines.contains(&format!("AUTH PLAIN {plain}")), "{lines:?}");
        assert!(
            lines
                .iter()
                .any(|line| line.starts_with("MAIL FROM:<hello@zagrajmy.test>")),
            "the envelope sender is DEFAULT_FROM_EMAIL: {lines:?}"
        );
        for header in ["Subject: Plan", "To: <gracz@example.com>", "The plan is attached."] {
            assert!(lines.iter().any(|line| line == header), "{header} in {lines:?}");
        }
        assert!(
            lines.iter().any(|line| line.starts_with("From: ")
                && line.contains("Zagrajmy Test")
                && line.contains("<hello@zagrajmy.test>")),
            "{lines:?}"
        );
        assert_eq!(attachment_in(&lines, "plan.bin"), plan(), "the attachment's bytes");
        Ok(())
    }

    #[laravel::test(app = starttls_app)]
    async fn starttls_is_never_skipped_when_the_relay_does_not_offer_it(_app: Application) -> laravel::Result<()> {
        let transcript = relay(0);
        seed().await?;
        jobs::enqueue(&mail(), at(0)).await?;

        assert_eq!(jobs::run_due("worker", at(0)).await?, 0, "nothing is sent");
        let lines = heard(&transcript);
        assert!(
            !lines.iter().any(|line| line.starts_with("AUTH") || line == "DATA"),
            "neither the password nor the message went in plain text: {lines:?}"
        );
        assert_eq!(
            rows("SELECT COUNT(*) FROM rust_job WHERE state = 'pending'").await?,
            1,
            "the mail waits for a retry"
        );
        Ok(())
    }

    #[laravel::test]
    async fn a_url_django_would_read_differently_stops_the_boot() -> laravel::Result<()> {
        for (url, reason) in [
            ("smtp+tls://h?tls=True", "Django ignores"),
            ("submission://h", "not one Django accepts"),
            ("memorymail://", "memorymail"),
            ("smtp://u@h", "not both"),
        ] {
            let app = app_with(|_| url.to_owned());
            let error = app
                .boot()
                .await
                .err()
                .map_or_else(String::new, |error| error.to_string());
            assert!(error.contains(reason), "{url}: {error:?}");
        }
        Ok(())
    }
}
