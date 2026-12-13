//! `EMAIL_URL`, as Django reads it through django-environ's `email_url`.
//!
//! One variable picks the transport. `filemail://` writes each message as a file, `smtp://` (and its TLS forms) sends
//! over SMTP, `consolemail://` prints, `dummymail://` drops.
//!
//! Where this parts from Django on purpose:
//! - `filemail:///app/logs/emails` is the absolute path it reads as. django-environ drops the
//!   leading slash, so Django writes under its working directory (`/app/app/logs/emails` in the
//!   production image, outside the logs volume).
//! - `smtp+ssl://` connects over TLS from the first byte. Django's settings read only
//!   `EMAIL_USE_TLS`, so the same URL sends in plain text there.
//! - `submission://` (STARTTLS required, port 587) is accepted; django-environ refuses it.

use std::time::Duration;

use laravel::mail::{Email, SentMessage, Transport};
use lettre::transport::smtp::authentication::Credentials;
use lettre::transport::smtp::client::{Tls, TlsParameters};
use lettre::{AsyncSmtpTransport, AsyncTransport, Tokio1Executor};

/// How long one SMTP exchange may take before the job counts it as failed and retries.
const SMTP_TIMEOUT: Duration = Duration::from_secs(30);
/// Django's default `EMAIL_PORT`.
const SMTP_PORT: u16 = 25;
const SUBMISSION_PORT: u16 = 587;
const SMTPS_PORT: u16 = 465;

/// What the connection to the relay is wrapped in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Security {
    /// Plain text, as Django's `smtp://` (no `STARTTLS` even when offered).
    None,
    /// `STARTTLS`, required: Django's `EMAIL_USE_TLS`.
    StartTls,
    /// TLS from the first byte: Django's `EMAIL_USE_SSL`.
    Tls,
}

/// The relay and how to reach it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Smtp {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub password: String,
    pub security: Security,
}

/// The transport `EMAIL_URL` names.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MailUrl {
    File(std::path::PathBuf),
    Smtp(Smtp),
    Console,
    Dummy,
}

/// Percent-decoding, as `urllib.parse.unquote` does: a bad escape stays as it is.
fn unquote(text: &str) -> String {
    percent_encoding::percent_decode_str(text)
        .decode_utf8_lossy()
        .into_owned()
}

impl MailUrl {
    /// Reads an `EMAIL_URL`.
    ///
    /// # Errors
    ///
    /// A URL that does not parse, a scheme Django does not know (or `memorymail://`, which only a
    /// test process can read back), or an SMTP URL with no host.
    pub fn parse(text: &str) -> Result<Self, String> {
        let url = url::Url::parse(text).map_err(|error| format!("EMAIL_URL does not parse: {error}"))?;
        let security = match url.scheme() {
            "filemail" => {
                let path = unquote(url.path());
                let path = if url.host_str().is_some_and(|host| !host.is_empty()) {
                    // NOTE: `filemail://relative/dir` has its first segment in the host slot.
                    format!("{}{path}", url.host_str().unwrap_or_default())
                } else {
                    path
                };
                return Ok(Self::File(path.into()));
            }
            "consolemail" => return Ok(Self::Console),
            "dummymail" => return Ok(Self::Dummy),
            "smtp" => Security::None,
            "smtps" | "smtp+tls" | "submission" => Security::StartTls,
            "smtp+ssl" => Security::Tls,
            other => return Err(format!("EMAIL_URL has a scheme this server cannot send with: {other}")),
        };
        let host = url
            .host_str()
            .filter(|host| !host.is_empty())
            .ok_or_else(|| "EMAIL_URL names no SMTP host".to_owned())?;
        let default_port = match (url.scheme(), security) {
            ("submission", _) => SUBMISSION_PORT,
            (_, Security::Tls) => SMTPS_PORT,
            _ => SMTP_PORT,
        };
        Ok(Self::Smtp(Smtp {
            host: host.trim_start_matches('[').trim_end_matches(']').to_owned(),
            port: url.port().unwrap_or(default_port),
            username: unquote(url.username()),
            password: unquote(url.password().unwrap_or_default()),
            security,
        }))
    }
}

/// Sends each message over SMTP, as Django's `smtp.EmailBackend`: the bytes are the ones the file
/// transport writes, so what staging captures is what production sends.
pub(crate) struct SmtpTransport {
    transport: AsyncSmtpTransport<Tokio1Executor>,
}

impl SmtpTransport {
    pub(crate) fn new(smtp: &Smtp) -> laravel::Result<Self> {
        let tls = || {
            TlsParameters::new(smtp.host.clone())
                .map_err(|error| laravel::Error::msg(format!("SMTP TLS setup failed: {error}")))
        };
        let tls = match smtp.security {
            Security::None => Tls::None,
            Security::StartTls => Tls::Required(tls()?),
            Security::Tls => Tls::Wrapper(tls()?),
        };
        let mut builder = AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(smtp.host.as_str())
            .port(smtp.port)
            .tls(tls)
            .timeout(Some(SMTP_TIMEOUT));
        if !smtp.username.is_empty() {
            builder = builder.credentials(Credentials::new(smtp.username.clone(), smtp.password.clone()));
        }
        Ok(Self {
            transport: builder.build(),
        })
    }
}

/// Every address the message goes to: Bcc travels in the envelope only.
fn envelope(email: &Email) -> laravel::Result<lettre::address::Envelope> {
    let parse = |address: &laravel::mail::Address| {
        address
            .email()
            .parse::<lettre::Address>()
            .map_err(|error| laravel::Error::msg(format!("{} is not an address: {error}", address.email())))
    };
    let recipients = email
        .to()
        .iter()
        .chain(email.cc())
        .chain(email.bcc())
        .map(parse)
        .collect::<laravel::Result<Vec<_>>>()?;
    lettre::address::Envelope::new(Some(parse(email.from())?), recipients)
        .map_err(|error| laravel::Error::msg(format!("no envelope: {error}")))
}

impl Transport for SmtpTransport {
    async fn send(&self, email: &Email) -> laravel::Result<SentMessage> {
        let message = crate::mail_file::mime(email);
        self.transport
            .send_raw(&envelope(email)?, message.as_bytes())
            .await
            .map_err(|error| laravel::Error::msg(format!("SMTP send failed: {error}")))?;
        tracing::info!(id = email.id(), "mail handed to the SMTP relay");
        Ok(SentMessage::new(email.id().to_owned()))
    }
}

/// Django's `console.EmailBackend`: the message, then a rule, on standard output.
pub(crate) struct ConsoleTransport;

impl Transport for ConsoleTransport {
    #[expect(
        clippy::unused_async_trait_impl,
        reason = "the framework's `Transport` trait declares `send` async"
    )]
    async fn send(&self, email: &Email) -> laravel::Result<SentMessage> {
        use std::io::Write;
        let text = format!("{}\n{}\n", crate::mail_file::mime(email), "-".repeat(79));
        std::io::stdout().lock().write_all(text.as_bytes())?;
        Ok(SentMessage::new(email.id().to_owned()))
    }
}

/// Django's `dummy.EmailBackend`: nothing goes anywhere.
pub(crate) struct DummyTransport;

impl Transport for DummyTransport {
    #[expect(
        clippy::unused_async_trait_impl,
        reason = "the framework's `Transport` trait declares `send` async"
    )]
    async fn send(&self, email: &Email) -> laravel::Result<SentMessage> {
        Ok(SentMessage::new(email.id().to_owned()))
    }
}

/// Whichever transport `EMAIL_URL` names, as the one type the framework registers.
pub(crate) enum EmailUrlTransport {
    File(crate::mail_file::FileTransport),
    Smtp(SmtpTransport),
    Console(ConsoleTransport),
    Dummy(DummyTransport),
}

/// The transport for a parsed `EMAIL_URL`; an unusable one fails each send (so each mail waits
/// in the job table, retrying, until the variable is fixed).
pub(crate) fn transport(url: &Result<MailUrl, String>) -> laravel::Result<EmailUrlTransport> {
    Ok(
        match url.as_ref().map_err(|error| laravel::Error::msg(error.clone()))? {
            MailUrl::File(directory) => EmailUrlTransport::File(crate::mail_file::FileTransport {
                directory: directory.clone(),
            }),
            MailUrl::Smtp(smtp) => EmailUrlTransport::Smtp(SmtpTransport::new(smtp)?),
            MailUrl::Console => EmailUrlTransport::Console(ConsoleTransport),
            MailUrl::Dummy => EmailUrlTransport::Dummy(DummyTransport),
        },
    )
}

impl Transport for EmailUrlTransport {
    async fn send(&self, email: &Email) -> laravel::Result<SentMessage> {
        match self {
            Self::File(transport) => transport.send(email).await,
            Self::Smtp(transport) => transport.send(email).await,
            Self::Console(transport) => transport.send(email).await,
            Self::Dummy(transport) => transport.send(email).await,
        }
    }
}

/// Where the `file` mailer writes, from `MAIL_FILE_DIR`.
#[derive(Debug)]
pub(crate) struct MailDirectory(pub(crate) std::path::PathBuf);

/// The transport `EMAIL_URL` names, or why it names none.
#[derive(Debug)]
pub(crate) struct EmailUrl(pub(crate) Result<MailUrl, String>);

/// The mail section: the `file` mailer, the sender, and the mailer `EMAIL_URL` names.
pub(crate) fn configure(mail: &mut laravel::config::mail::Mail, env: &laravel::config::Env) {
    let directory = env
        .get::<String>("MAIL_FILE_DIR")
        .unwrap_or_else(|| "storage/mail".to_owned());
    mail.add_mailer(
        "file",
        laravel::config::mail::MailerConfig::custom("file").settings(MailDirectory(directory.into())),
    );
    // Django's `DEFAULT_FROM_EMAIL`, unless the framework's own `MAIL_FROM_ADDRESS` is set.
    if env.get::<String>("MAIL_FROM_ADDRESS").is_none() {
        let from = env
            .get::<String>("DEFAULT_FROM_EMAIL")
            .filter(|from| !from.trim().is_empty())
            .unwrap_or_else(|| DJANGO_FROM.to_owned());
        let (name, address) = sender(&from);
        let address = laravel::mail::Address::new(address);
        mail.from = match name {
            Some(name) => address.with_name(name),
            None => address,
        };
    }
    // Django's `EMAIL_URL` picks the transport whenever it is set; `MAIL_MAILER` only
    // chooses among this server's own mailers when it is not.
    if let Some(url) = env.get::<String>("EMAIL_URL").filter(|url| !url.trim().is_empty()) {
        let parsed = MailUrl::parse(url.trim());
        if let Err(error) = &parsed {
            tracing::error!(%error, "EMAIL_URL is not usable; mail will fail until it is fixed");
        }
        mail.add_mailer(
            "email_url",
            laravel::config::mail::MailerConfig::custom("email_url").settings(EmailUrl(parsed)),
        );
        "email_url".clone_into(&mut mail.default);
    }
}

/// Django's default `DEFAULT_FROM_EMAIL`.
pub const DJANGO_FROM: &str = "Zagrajmy <noreply@zagrajmy.net>";

/// `DEFAULT_FROM_EMAIL` split as Django's `"Name <address>"` reads: the name (if any) and address.
#[must_use]
pub fn sender(text: &str) -> (Option<String>, String) {
    let text = text.trim();
    match text.rsplit_once('<') {
        Some((name, address)) if address.ends_with('>') => {
            let name = name.trim().trim_matches('"').trim();
            (
                (!name.is_empty()).then(|| name.to_owned()),
                address.trim_end_matches('>').trim().to_owned(),
            )
        }
        _ => (None, text.to_owned()),
    }
}

/// The directory the file transport writes to: `MAIL_FILE_DIR`, else `EMAIL_URL`'s.
#[must_use]
pub fn file_directory() -> Option<std::path::PathBuf> {
    if let Ok(directory) = std::env::var("MAIL_FILE_DIR") {
        return Some(directory.into());
    }
    match MailUrl::parse(&std::env::var("EMAIL_URL").ok()?) {
        Ok(MailUrl::File(directory)) => Some(directory),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn smtp(text: &str) -> Smtp {
        match MailUrl::parse(text) {
            Ok(MailUrl::Smtp(smtp)) => smtp,
            other => panic!("{text} is not SMTP: {other:?}"),
        }
    }

    #[test]
    fn production_file_url_is_the_absolute_directory() {
        assert_eq!(
            MailUrl::parse("filemail:///app/logs/emails"),
            Ok(MailUrl::File("/app/logs/emails".into()))
        );
    }

    #[test]
    fn smtp_url_carries_decoded_credentials_and_django_ports() {
        assert_eq!(
            smtp("smtp://user%40x.pl:p%40ss%3Aw@mail.example.com"),
            Smtp {
                host: "mail.example.com".to_owned(),
                port: 25,
                username: "user@x.pl".to_owned(),
                password: "p@ss:w".to_owned(),
                security: Security::None,
            }
        );
        assert_eq!(smtp("smtps://h:2525").security, Security::StartTls);
        assert_eq!(smtp("smtp+tls://h").security, Security::StartTls);
        assert_eq!(
            (smtp("smtp+ssl://h").security, smtp("smtp+ssl://h").port),
            (Security::Tls, 465)
        );
        assert_eq!(
            (smtp("submission://h").security, smtp("submission://h").port),
            (Security::StartTls, 587)
        );
    }

    #[test]
    fn the_sender_reads_as_django_writes_it() {
        assert_eq!(
            sender(DJANGO_FROM),
            (Some("Zagrajmy".to_owned()), "noreply@zagrajmy.net".to_owned())
        );
        assert_eq!(sender(" a@b.pl "), (None, "a@b.pl".to_owned()));
        assert_eq!(
            sender("\"Z, Z\" <a@b.pl>"),
            (Some("Z, Z".to_owned()), "a@b.pl".to_owned())
        );
    }

    #[test]
    fn console_and_dummy_and_refusals() {
        assert_eq!(MailUrl::parse("consolemail://"), Ok(MailUrl::Console));
        assert_eq!(MailUrl::parse("dummymail://"), Ok(MailUrl::Dummy));
        assert!(MailUrl::parse("memorymail://").is_err());
        assert!(MailUrl::parse("smtp://").is_err());
        assert!(MailUrl::parse("nonsense").is_err());
    }
}
