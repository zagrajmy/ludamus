//! `EMAIL_URL`, as Django reads it through django-environ's `email_url` and its settings module.
//!
//! One variable picks the transport. Every form django-environ accepts either means here what it
//! means there, or stops the server at boot with the reason; nothing in it is silently dropped.
//!
//! - `smtp://user:password@host:port`: plain SMTP (no `STARTTLS`, even when offered), port 25
//!   unless given; the login happens when both the user and the password are there, as Django's.
//! - `smtps://`, `smtp+tls://`: the same with `STARTTLS` required (Django's `EMAIL_USE_TLS`).
//!   Production sends through Resend this way.
//! - `smtp+ssl://`: TLS from the first byte, port 465 unless given (`EMAIL_USE_SSL`, which
//!   django-environ sets; Django's settings module never reads it, so Django sends that URL in
//!   plain text: a Django bug, not copied).
//! - `?email_use_tls=` / `?email_use_ssl=` (any letter case) override the scheme, as there. A
//!   value of digits is off when zero; `true` is on. Any other word stops the boot: Python reads
//!   `False` as on.
//! - `filemail:///dir` writes one `.eml` per message into `dir`, relative to the working
//!   directory (django-environ drops the path's first slash); `filemail:////abs` is absolute.
//! - `consolemail://` prints each message; `dummymail://` drops it. Unset, the default is
//!   `consolemail://` as in Django, unless `MAIL_MAILER` names one of this server's mailers.
//!
//! Stops the boot: any other scheme (`memorymail://` too: only Django's own tests read it back),
//! an SMTP URL without a host, a user without a password, a path or an option Django ignores
//! (`?tls=`, `?ssl=`, `?timeout=`), both TLS options on, a `filemail://` URL with a host (Django
//! drops it) or without a directory.
//!
//! One deliberate difference: an SMTP exchange times out after 30 seconds and the job retries.
//! Django sets no `EMAIL_TIMEOUT`, so a silent relay holds its worker forever.

use std::time::Duration;

use laravel::mail::{Email, SentMessage, Transport};
use lettre::transport::smtp::authentication::Credentials;
use lettre::transport::smtp::client::{Tls, TlsParameters};
use lettre::{AsyncSmtpTransport, AsyncTransport, Tokio1Executor};

/// How long one SMTP exchange may take before the job counts it as failed and retries.
const SMTP_TIMEOUT: Duration = Duration::from_secs(30);
/// Django's default `EMAIL_PORT`.
const SMTP_PORT: u16 = 25;
/// Python's `SMTP_SSL.default_port`.
const SMTPS_PORT: u16 = 465;
/// The schemes django-environ's `EMAIL_SCHEMES` holds.
const DJANGO_SCHEMES: &str = "smtp, smtps, smtp+tls, smtp+ssl, consolemail, filemail, memorymail, dummymail";

/// What the connection to the relay is wrapped in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Security {
    /// Plain text, as Django's `smtp://` (no `STARTTLS` even when offered).
    None,
    /// `STARTTLS`, required: Django's `EMAIL_USE_TLS`.
    StartTls,
    /// TLS from the first byte: `EMAIL_USE_SSL`.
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

/// `email_use_tls=` / `email_use_ssl=` as Python's truth of django-environ's `_cast_int` reads it,
/// where that reading is not a trap.
fn flag(key: &str, value: &str) -> Result<bool, String> {
    if !value.is_empty() && value.bytes().all(|byte| byte.is_ascii_digit()) {
        return Ok(value.bytes().any(|byte| byte != b'0'));
    }
    if value.eq_ignore_ascii_case("true") {
        return Ok(true);
    }
    Err(format!(
        "EMAIL_URL option {key}={value}: Django reads every word but a number as on; write 1 or 0"
    ))
}

/// `filemail://`'s directory as django-environ reads it: the path without its first character,
/// `+` as a space, then percent-decoded.
fn file_directory_of(text: &str) -> Result<std::path::PathBuf, String> {
    let rest = text.get("filemail://".len()..).unwrap_or_default();
    let rest = rest.split(['?', '#']).next().unwrap_or_default();
    let (host, path) = rest.find('/').map_or((rest, ""), |at| rest.split_at(at));
    if !host.is_empty() {
        return Err(format!(
            "EMAIL_URL filemail://{host}{path}: Django ignores the host part `{host}`; write filemail:///{host}{path}"
        ));
    }
    // NOTE: `urlparse` splits `;params` off the last path segment, and Django never reads them.
    let last = path.rfind('/').unwrap_or_default();
    let path = path
        .find(';')
        .filter(|at| *at > last)
        .map_or(path, |at| path.split_at(at).0);
    let directory = unquote(&path.get(1..).unwrap_or_default().replace('+', " "));
    if directory.is_empty() {
        return Err("EMAIL_URL filemail:// names no directory; write filemail:///<dir>".to_owned());
    }
    Ok(directory.into())
}

/// The scheme's TLS choice with `?email_use_tls=` / `?email_use_ssl=` laid over it, as
/// django-environ lays the query over the scheme.
fn security(url: &url::Url, mut tls: bool, mut ssl: bool) -> Result<Security, String> {
    let mut seen = Vec::new();
    for (key, value) in url.query_pairs() {
        let upper = key.to_uppercase();
        // NOTE: `parse_qs` drops blank values and keeps the first of a repeated key; keys that
        // differ in case are separate there, and the later one wins.
        if value.is_empty() || seen.contains(&key) {
            continue;
        }
        match upper.as_str() {
            "EMAIL_USE_TLS" => tls = flag(&key, &value)?,
            "EMAIL_USE_SSL" => ssl = flag(&key, &value)?,
            _ => {
                return Err(format!(
                    "EMAIL_URL option {key}= is one Django ignores; use smtp+tls:// for STARTTLS or smtp+ssl:// for TLS"
                ));
            }
        }
        seen.push(key);
    }
    match (tls, ssl) {
        (false, false) => Ok(Security::None),
        (true, false) => Ok(Security::StartTls),
        (false, true) => Ok(Security::Tls),
        (true, true) => Err("EMAIL_URL turns on both STARTTLS and TLS, which Django's SMTP backend refuses".to_owned()),
    }
}

impl MailUrl {
    /// Reads an `EMAIL_URL`.
    ///
    /// # Errors
    ///
    /// The reason the server refuses to boot with it (see the module's list).
    pub fn parse(text: &str) -> Result<Self, String> {
        let url = url::Url::parse(text).map_err(|error| format!("EMAIL_URL does not parse: {error}"))?;
        let mut tls = false;
        let mut ssl = false;
        match url.scheme() {
            "filemail" | "consolemail" | "dummymail" if url.query().is_some_and(|query| !query.is_empty()) => {
                return Err(format!(
                    "EMAIL_URL {}:// takes no options, and Django ignores ?{}",
                    url.scheme(),
                    url.query().unwrap_or_default()
                ));
            }
            "filemail" => return file_directory_of(text.trim()).map(Self::File),
            "consolemail" => return Ok(Self::Console),
            "dummymail" => return Ok(Self::Dummy),
            "memorymail" => {
                return Err(
                    "EMAIL_URL memorymail:// keeps mail in memory for Django's own tests; use dummymail:// or filemail:///<dir>"
                        .to_owned(),
                );
            }
            "smtp" => {}
            "smtps" | "smtp+tls" => tls = true,
            "smtp+ssl" => ssl = true,
            other => {
                return Err(format!(
                    "EMAIL_URL scheme {other}:// is not one Django accepts ({DJANGO_SCHEMES})"
                ));
            }
        }
        let security = security(&url, tls, ssl)?;
        if !matches!(url.path(), "" | "/") {
            return Err(format!(
                "EMAIL_URL path {} means nothing to SMTP, and Django ignores it",
                url.path()
            ));
        }
        let host = url
            .host_str()
            .filter(|host| !host.is_empty())
            .ok_or_else(|| "EMAIL_URL names no SMTP host".to_owned())?;
        let username = unquote(url.username());
        let password = unquote(url.password().unwrap_or_default());
        if username.is_empty() != password.is_empty() {
            return Err(
                "EMAIL_URL has a user or a password but not both; Django would send without logging in".to_owned(),
            );
        }
        Ok(Self::Smtp(Smtp {
            host: host.trim_start_matches('[').trim_end_matches(']').to_lowercase(),
            port: url.port().unwrap_or(if security == Security::Tls {
                SMTPS_PORT
            } else {
                SMTP_PORT
            }),
            username,
            password,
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
        let message = crate::mail_file::mime(email).await?;
        self.transport
            .send_raw(&envelope(email)?, &message)
            .await
            .map_err(|error| laravel::Error::msg(format!("SMTP send failed: {error}")))?;
        tracing::info!(id = email.id(), "mail handed to the SMTP relay");
        Ok(SentMessage::new(email.id().to_owned()))
    }
}

/// Django's `console.EmailBackend`: the message, then a rule, on standard output.
pub(crate) struct ConsoleTransport;

impl Transport for ConsoleTransport {
    async fn send(&self, email: &Email) -> laravel::Result<SentMessage> {
        use std::io::Write;
        let mut text = crate::mail_file::mime(email).await?;
        text.extend_from_slice(format!("\n{}\n", "-".repeat(79)).as_bytes());
        std::io::stdout().lock().write_all(&text)?;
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

/// The transport for a parsed `EMAIL_URL`. An unusable one has already stopped the boot
/// ([`refuse_unusable`]); were it reached anyway, each send fails and the mail waits in the job
/// table.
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
    // chooses among this server's own mailers when it is not, and with neither the default is
    // Django's `consolemail://`.
    let url = env.get::<String>("EMAIL_URL").filter(|url| !url.trim().is_empty());
    if url.is_none() && env.get::<String>("MAIL_MAILER").is_some() {
        return;
    }
    let parsed = MailUrl::parse(url.as_deref().map_or(DJANGO_EMAIL_URL, str::trim));
    mail.add_mailer(
        "email_url",
        laravel::config::mail::MailerConfig::custom("email_url").settings(EmailUrl(parsed)),
    );
    "email_url".clone_into(&mut mail.default);
}

/// Django's default `EMAIL_URL`.
const DJANGO_EMAIL_URL: &str = "consolemail://";

/// Stops the boot when `EMAIL_URL` is one this server would not send with as Django does.
///
/// # Errors
///
/// The reason, naming the variable.
pub(crate) fn refuse_unusable() -> laravel::Result<()> {
    let config = laravel::config();
    let Some(laravel::config::mail::MailerConfig::Custom(mailer)) = config.mail.mailers.get("email_url") else {
        return Ok(());
    };
    let url = laravel::config::DriverSettings::downcast::<EmailUrl>(mailer.settings.as_ref(), "mailer `email_url`")?;
    match &url.0 {
        Ok(_) => Ok(()),
        Err(reason) => {
            tracing::error!(%reason, "EMAIL_URL refused");
            Err(laravel::Error::msg(reason.clone()))
        }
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
    fn a_file_url_reads_its_directory_as_django_environ_does() {
        assert_eq!(
            MailUrl::parse("filemail:///app/logs/emails"),
            Ok(MailUrl::File("app/logs/emails".into()))
        );
        assert_eq!(
            MailUrl::parse("filemail:////tmp/mail%20box+2"),
            Ok(MailUrl::File("/tmp/mail box 2".into()))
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
        assert_eq!(smtp("smtp+tls://h:587?EMAIL_USE_TLS=0").security, Security::None);
        assert_eq!(smtp("smtp://h?email_use_ssl=1").security, Security::Tls);
        assert_eq!(smtp("smtp://u:p@SMTP.Resend.com:587/").host, "smtp.resend.com");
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
        for refused in [
            "memorymail://",
            "submission://h",
            "smtp://",
            "nonsense",
            "smtp+tls://h?tls=True",
            "smtp://h?ssl=True",
            "smtp://h?timeout=5",
            "smtp://h?email_use_tls=False",
            "smtp://h?email_use_tls=1&email_use_ssl=1",
            "smtp://user@h",
            "smtp://h/path",
            "filemail://relative/dir",
            "filemail://",
            "consolemail://?x=1",
        ] {
            assert!(MailUrl::parse(refused).is_err(), "{refused} is refused");
        }
    }
}
