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
    // SAFETY: a line break in a header value starts a header of the writer's choosing, and a
    // subject can carry an event's name. Django refuses such a value (`BadHeaderError`); here
    // the mail still goes, on one line.
    let text: String = text
        .chars()
        .map(|character| if character.is_control() { ' ' } else { character })
        .collect();
    if text.is_ascii() {
        return text;
    }
    format!("=?utf-8?b?{}?=", base64::engine::general_purpose::STANDARD.encode(text))
}

/// The message as Django's `EmailMessage.message()` writes it, for every transport here: the
/// file one, SMTP and the console. Plain text, with the calendar part beside it when there is one,
/// is written here byte for byte as Django does; HTML or attachments go through the framework's
/// MIME writer.
///
/// # Errors
///
/// An unreadable calendar option, a calendar beside HTML or attachments (Django never sends
/// that), or an attachment the framework cannot read: the send fails and the job retries.
pub(crate) async fn mime(email: &Email) -> laravel::Result<Vec<u8>> {
    let calendar = email.option::<crate::jobs::Calendar>()?;
    if email.html().is_none() && email.attachments().is_empty() {
        return Ok(text_mime(email, calendar.as_ref()).into_bytes());
    }
    if calendar.is_some() {
        return Err(laravel::Error::msg(format!(
            "mail {} has a calendar part beside HTML or attachments, which no mailer here writes",
            email.id()
        )));
    }
    email.to_mime().await
}

fn text_mime(email: &Email, calendar: Option<&crate::jobs::Calendar>) -> String {
    let join =
        |addresses: &[laravel::mail::Address]| addresses.iter().map(ToString::to_string).collect::<Vec<_>>().join(", ");
    let (encoding, text) = body(email.text().unwrap_or_default());
    let extra: Vec<String> = email
        .headers()
        .iter()
        .map(|(name, value)| format!("{name}: {}\r\n", header_text(value)))
        .collect();
    let extra = extra.concat();
    let cc = if email.cc().is_empty() {
        String::new()
    } else {
        format!("Cc: {}\r\n", join(email.cc()))
    };
    let reply_to = if email.reply_to().is_empty() {
        String::new()
    } else {
        format!("Reply-To: {}\r\n", join(email.reply_to()))
    };
    // NOTE: the email's id stays the same across retries, so a relay can drop a repeat.
    let domain = email
        .from()
        .email()
        .rsplit_once('@')
        .map_or("localhost", |(_, domain)| domain);
    let date = laravel::time::Timestamp::now().strftime("%a, %d %b %Y %H:%M:%S -0000");
    let head = format!(
        "From: {}\r\nTo: {}\r\n{cc}{reply_to}Subject: {}\r\nDate: {date}\r\nMessage-ID: <{}@{domain}>\r\n{extra}MIME-Version: 1.0\r\n",
        email.from(),
        join(email.to()),
        header_text(email.subject()),
        email.id(),
    );
    let text_part =
        format!("Content-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: {encoding}\r\n\r\n{text}\r\n");
    calendar.map_or_else(
        || format!("{head}{text_part}"),
        |calendar| {
            let boundary = format!("=============={}==", email.id());
            let ics = calendar.ics.replace("\r\n", "\n").replace('\n', "\r\n");
            format!(
                "{head}Content-Type: multipart/alternative; boundary=\"{boundary}\"\r\n\r\n--{boundary}\r\n{text_part}--{boundary}\r\nContent-Type: text/calendar; method=\"{}\"; charset=utf-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n{ics}--{boundary}--\r\n",
                calendar.method,
            )
        },
    )
}

impl Transport for FileTransport {
    async fn send(&self, email: &Email) -> laravel::Result<SentMessage> {
        let message = mime(email).await?;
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
    fn a_line_break_in_a_header_value_starts_no_header() {
        assert_eq!(
            header_text("Tickets for Con\r\nBcc: x@evil.example"),
            "Tickets for Con  Bcc: x@evil.example"
        );
        assert!(!header_text("Zażółć\nBcc: x").contains('\n'));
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
