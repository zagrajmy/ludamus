//! A mail transport that writes each email as an RFC 5322 file, as Django's `filemail://`
//! backend does for the e2e run (`EMAIL_URL` in `.env.e2e`). The framework ships Resend,
//! SES and a log transport; this registers a `file` driver beside them. The body travels as
//! Django sends it: 8-bit text, quoted-printable only once a line outgrows RFC 5322's 998.

use std::path::PathBuf;

use base64::Engine;
use laravel::mail::{Email, SentMessage, Transport};

pub(crate) struct FileTransport {
    pub(crate) directory: PathBuf,
}

/// RFC 5322's longest line, in bytes.
const MAX_LINE: usize = 998;
/// Quoted-printable's longest encoded line, soft break included.
const QP_LINE: usize = 76;

/// RFC 2045 quoted-printable, soft breaks before 76 columns.
fn quoted_printable(text: &str) -> String {
    let mut encoded = String::new();
    for (index, line) in text.split('\n').enumerate() {
        if index > 0 {
            encoded.push_str("\r\n");
        }
        let mut column: usize = 0;
        let bytes = line.as_bytes();
        for (at, byte) in bytes.iter().enumerate() {
            let last = at.saturating_add(1) == bytes.len();
            let plain = (b'!'..=b'~').contains(byte) && *byte != b'=' || (*byte == b' ' && !last);
            let piece = if plain {
                char::from(*byte).to_string()
            } else {
                format!("={byte:02X}")
            };
            if column.saturating_add(piece.len()) >= QP_LINE {
                encoded.push_str("=\r\n");
                column = 0;
            }
            column = column.saturating_add(piece.len());
            encoded.push_str(&piece);
        }
    }
    encoded
}

/// The body and its transfer encoding, as Django's `SafeMIMEText` picks them for UTF-8.
fn body(text: &str) -> (&'static str, String) {
    if text.split('\n').any(|line| line.len() > MAX_LINE) {
        ("quoted-printable", quoted_printable(text))
    } else {
        ("8bit", text.replace('\n', "\r\n"))
    }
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
        let (encoding, text) = body(email.text().unwrap_or_default());
        let extra: Vec<String> = email
            .headers()
            .iter()
            .map(|(name, value)| format!("{name}: {}\r\n", header_text(value)))
            .collect();
        let extra = extra.concat();
        let message = format!(
            "From: {}\r\nTo: {}\r\nSubject: {}\r\nMessage-ID: <{}@zagrajmy.local>\r\n{extra}MIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: {encoding}\r\n\r\n{text}\r\n",
            email.from(),
            join(email.to()),
            header_text(email.subject()),
            email.id(),
        );
        std::fs::create_dir_all(&self.directory)?;
        let stamp = laravel::time::Timestamp::now().as_microsecond();
        std::fs::write(self.directory.join(format!("{stamp}-{}.eml", email.id())), message)?;
        Ok(SentMessage::new(email.id().to_owned()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_short_body_goes_as_it_is() {
        assert_eq!(body("Zażółć\nhttps://x/"), ("8bit", "Zażółć\r\nhttps://x/".to_owned()));
    }

    #[test]
    fn a_long_line_goes_quoted_printable() {
        let line = "a=".repeat(600);
        let (encoding, encoded) = body(&line);
        assert_eq!(encoding, "quoted-printable");
        assert!(encoded.lines().all(|part| part.len() <= QP_LINE));
        let undone = encoded.replace("=\r\n", "").replace("=3D", "=");
        assert_eq!(undone, line);
    }
}
