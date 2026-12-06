//! A mail transport that writes each email as an RFC 5322 file, as Django's `filemail://`
//! backend does for the e2e run (`EMAIL_URL` in `.env.e2e`). The framework ships Resend,
//! SES and a log transport; this registers a `file` driver beside them.

use std::path::PathBuf;

use base64::Engine;
use laravel::mail::{Email, SentMessage, Transport};

pub(crate) struct FileTransport {
    pub(crate) directory: PathBuf,
}

/// RFC 2047: a header word outside ASCII travels base64-encoded.
fn header_text(text: &str) -> String {
    if text.is_ascii() {
        return text.to_owned();
    }
    format!("=?utf-8?b?{}?=", base64::engine::general_purpose::STANDARD.encode(text))
}

impl Transport for FileTransport {
    #[expect(
        clippy::unused_async_trait_impl,
        reason = "the framework's `Transport` trait declares `send` async"
    )]
    async fn send(&self, email: &Email) -> laravel::Result<SentMessage> {
        let join = |addresses: &[laravel::mail::Address]| {
            addresses.iter().map(ToString::to_string).collect::<Vec<_>>().join(", ")
        };
        let message = format!(
            "From: {}\r\nTo: {}\r\nSubject: {}\r\nMessage-ID: <{}@zagrajmy.local>\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n{}\r\n",
            email.from(),
            join(email.to()),
            header_text(email.subject()),
            email.id(),
            base64::engine::general_purpose::STANDARD.encode(email.text().unwrap_or_default()),
        );
        std::fs::create_dir_all(&self.directory)?;
        let stamp = laravel::time::Timestamp::now().as_microsecond();
        std::fs::write(self.directory.join(format!("{stamp}-{}.eml", email.id())), message)?;
        Ok(SentMessage::new(email.id().to_owned()))
    }
}
