//! Mail to the staff address, forwarded by the posta mail Worker (Django's
//! `staff/mail.py`). posta posts each message raw, signed with an HMAC of a timestamp and
//! the body, so a replayed or altered message is refused. The Worker has no login, so the
//! route leaves out the CSRF check. A `[Z-n]` in the subject files the mail under that
//! case and reopens it; anything else opens a new one.

use crate::write;
use hmac::{Hmac, KeyInit, Mac};
use laravel::db;
use laravel::prelude::*;
use sha2::{Digest, Sha256};

use crate::django_session::hex;
use crate::http::context::Context;
use crate::http::handlers::staff_thread::{self, Post};
use crate::moderation_mail::reference;
use crate::stamp::Stamp;

const SIGNATURE_HEADER: &str = "x-posta-signature";
const SIGNATURE_TOLERANCE_SECONDS: i64 = 300;
/// What `CaseEmail.address`, an `EmailField`, holds.
const ADDRESS_MAX_LENGTH: usize = 254;
/// Django's `CASE_EMAIL_LINE_MAX_LENGTH`: a subject, a name or a Message-ID.
const LINE_MAX_LENGTH: usize = 255;

fn hex_bytes(text: &str) -> Option<Vec<u8>> {
    if !text.len().is_multiple_of(2) {
        return None;
    }
    (0..text.len())
        .step_by(2)
        .map(|at| {
            text.get(at..at.saturating_add(2))
                .and_then(|pair| u8::from_str_radix(pair, 16).ok())
        })
        .collect()
}

/// Django's `_signed`: `t=<unix seconds>,v1=<hex HMAC-SHA256 of "t." and the body>`.
fn signed(header: &str, secret: &str, body: &[u8], now: i64) -> bool {
    let mut timestamp = None;
    let mut signature = None;
    for part in header.split(',') {
        match part.trim().split_once('=') {
            Some(("t", value)) => timestamp = value.trim().parse::<i64>().ok(),
            Some(("v1", value)) => signature = hex_bytes(value.trim()),
            _ => {}
        }
    }
    let (Some(timestamp), Some(signature)) = (timestamp, signature) else {
        return false;
    };
    if now.abs_diff(timestamp) > SIGNATURE_TOLERANCE_SECONDS.unsigned_abs() {
        return false;
    }
    Hmac::<Sha256>::new_from_slice(secret.as_bytes()).is_ok_and(|mut mac| {
        mac.update(format!("{timestamp}.").as_bytes());
        mac.update(body);
        mac.verify_slice(&signature).is_ok()
    })
}

/// A message's header block, unfolded, with lower-case names.
fn headers(head: &str) -> Vec<(String, String)> {
    let mut found: Vec<(String, String)> = Vec::new();
    for line in head.lines() {
        if line.starts_with([' ', '\t']) {
            if let Some((_, value)) = found.last_mut() {
                value.push(' ');
                value.push_str(line.trim());
            }
        } else if let Some((name, value)) = line.split_once(':') {
            found.push((name.trim().to_ascii_lowercase(), value.trim().to_owned()));
        }
    }
    found
}

fn header<'a>(found: &'a [(String, String)], name: &str) -> &'a str {
    found
        .iter()
        .find(|(key, _)| key == name)
        .map_or("", |(_, value)| value.as_str())
}

fn split_message(raw: &str) -> (&str, &str) {
    raw.split_once("\r\n\r\n")
        .or_else(|| raw.split_once("\n\n"))
        .unwrap_or((raw, ""))
}

fn parameter(value: &str, name: &str) -> Option<String> {
    value.split(';').skip(1).find_map(|part| {
        let (key, found) = part.trim().split_once('=')?;
        key.trim()
            .eq_ignore_ascii_case(name)
            .then(|| found.trim().trim_matches('"').to_owned())
    })
}

fn quoted_printable(text: &str) -> Vec<u8> {
    let bytes = text.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while let Some(&byte) = bytes.get(at) {
        if byte == b'=' {
            let pair = bytes.get(at.saturating_add(1)..at.saturating_add(3));
            match pair {
                Some(b"\r\n") => at = at.saturating_add(3),
                Some([b'\n', ..]) => at = at.saturating_add(2),
                Some(pair) => {
                    if let Some(value) = std::str::from_utf8(pair)
                        .ok()
                        .and_then(|digits| u8::from_str_radix(digits, 16).ok())
                    {
                        decoded.push(value);
                        at = at.saturating_add(3);
                    } else {
                        decoded.push(b'=');
                        at = at.saturating_add(1);
                    }
                }
                None => at = at.saturating_add(1),
            }
        } else {
            decoded.push(byte);
            at = at.saturating_add(1);
        }
    }
    decoded
}

/// Bytes as text, less the NUL characters no Postgres column keeps.
fn without_nul(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).replace('\0', "")
}

fn decoded_body(found: &[(String, String)], body: &str) -> String {
    let encoding = header(found, "content-transfer-encoding").to_ascii_lowercase();
    let bytes = match encoding.as_str() {
        "quoted-printable" => quoted_printable(body),
        "base64" => {
            use base64::Engine;
            let compact: String = body.chars().filter(|character| !character.is_whitespace()).collect();
            base64::engine::general_purpose::STANDARD
                .decode(compact)
                .unwrap_or_default()
        }
        _ => body.as_bytes().to_vec(),
    };
    without_nul(&bytes)
}

/// Django's `strip_tags`, enough for an HTML-only mail.
fn strip_tags(html: &str) -> String {
    let mut text = String::with_capacity(html.len());
    let mut inside = false;
    for character in html.chars() {
        match character {
            '<' => inside = true,
            '>' => inside = false,
            _ if !inside => text.push(character),
            _ => {}
        }
    }
    text
}

struct Parsed {
    plain: Option<String>,
    html: Option<String>,
    attachments: Vec<String>,
    calendars: Vec<String>,
}

impl Parsed {
    const fn new() -> Self {
        Self {
            plain: None,
            html: None,
            attachments: Vec::new(),
            calendars: Vec::new(),
        }
    }
}

/// Walks a MIME tree for its first plain and HTML bodies, its calendar parts and its
/// attachments' names.
fn walk(found: &[(String, String)], body: &str, parsed: &mut Parsed, depth: usize) {
    let content_type = header(found, "content-type");
    let kind = content_type
        .split(';')
        .next()
        .unwrap_or("text/plain")
        .trim()
        .to_ascii_lowercase();
    let disposition = header(found, "content-disposition");
    if kind.starts_with("multipart/") && depth < 8 {
        let Some(boundary) = parameter(content_type, "boundary") else {
            return;
        };
        let marker = format!("--{boundary}");
        for part in body.split(marker.as_str()).skip(1) {
            if part.starts_with("--") {
                break;
            }
            let part = part.trim_start_matches(['\r', '\n']);
            let (head, inner) = split_message(part);
            walk(&headers(head), inner, parsed, depth.saturating_add(1));
        }
        return;
    }
    if matches!(kind.as_str(), "text/calendar" | "application/ics") {
        parsed.calendars.push(decoded_body(found, body));
    }
    let kind_label = if kind.is_empty() {
        "text/plain".to_owned()
    } else {
        kind.clone()
    };
    if disposition.to_ascii_lowercase().starts_with("attachment") {
        let name = parameter(disposition, "filename")
            .or_else(|| parameter(content_type, "name"))
            .unwrap_or(kind_label);
        parsed.attachments.push(name);
        return;
    }
    match kind.as_str() {
        "text/plain" | "" if parsed.plain.is_none() => parsed.plain = Some(decoded_body(found, body)),
        "text/html" if parsed.html.is_none() => parsed.html = Some(decoded_body(found, body)),
        _ => {}
    }
}

/// Django's `parseaddr` and `validate_email`, enough for a sender line.
fn address(from: &str) -> (String, String) {
    let (name, address) = match (from.rfind('<'), from.rfind('>')) {
        (Some(open), Some(close)) if open < close => (
            from.get(..open).unwrap_or_default().trim().trim_matches('"').to_owned(),
            from.get(open.saturating_add(1)..close)
                .unwrap_or_default()
                .trim()
                .to_owned(),
        ),
        _ => (String::new(), from.trim().to_owned()),
    };
    let valid = address.len() <= ADDRESS_MAX_LENGTH
        && address.split_once('@').is_some_and(|(local, domain)| {
            !local.is_empty() && domain.contains('.') && !address.contains(char::is_whitespace)
        });
    (name, if valid { address.to_lowercase() } else { String::new() })
}

fn clipped(text: &str) -> String {
    text.chars().take(LINE_MAX_LENGTH).collect()
}

pub(crate) struct InboundEmail {
    pub(crate) message_id: String,
    pub(crate) from_address: String,
    pub(crate) from_name: String,
    pub(crate) subject: String,
    pub(crate) body: String,
    pub(crate) attachments: Vec<String>,
}

/// Django's `parse_mail`.
pub(crate) fn parse_mail(raw: &[u8]) -> InboundEmail {
    let text = without_nul(raw);
    let (head, body) = split_message(&text);
    let found = headers(head);
    let (name, from_address) = address(header(&found, "from"));
    let mut message_id = header(&found, "message-id").trim().to_owned();
    if message_id.is_empty() || message_id.chars().count() > LINE_MAX_LENGTH {
        // NOTE: a mail without a usable one is still filed once, by its bytes.
        message_id = format!("<{}@posta>", hex(&Sha256::digest(raw)));
    }
    let mut parsed = Parsed::new();
    walk(&found, body, &mut parsed, 0);
    let content = parsed
        .plain
        .or_else(|| parsed.html.map(|html| strip_tags(&html)))
        .unwrap_or_default();
    InboundEmail {
        message_id,
        from_address,
        from_name: clipped(&name),
        subject: clipped(
            &header(&found, "subject")
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" "),
        ),
        body: content.replace("\r\n", "\n").trim().to_owned(),
        attachments: parsed.attachments,
    }
}

/// Every `text/calendar` or `application/ics` part of a raw message, decoded, in order.
#[must_use]
pub(crate) fn calendar_parts(raw: &[u8]) -> Vec<String> {
    let text = without_nul(raw);
    let (head, body) = split_message(&text);
    let mut parsed = Parsed::new();
    walk(&headers(head), body, &mut parsed, 0);
    parsed.calendars
}

/// The case a subject names in "[Z-1234]", if there is one.
pub(crate) fn subject_reference(subject: &str) -> Option<i64> {
    let at = subject.find("[Z-")?;
    let rest = subject.get(at.saturating_add(3)..)?;
    let digits: String = rest.chars().take_while(char::is_ascii_digit).collect();
    if digits.is_empty() || !rest.get(digits.len()..)?.starts_with(']') {
        return None;
    }
    digits.parse().ok()
}

fn answer(status: StatusCode, body: serde_json::Value) -> Response {
    (status, Json(body)).into_response()
}

#[derive(db::FromRow)]
struct CaseRow {
    case_id: i64,
}

/// Django's `StaffCaseService.receive_email`: filed once by its Message-ID.
/// Django's `_email_nonce`: a mail delivered twice is posted once.
fn email_nonce(message_id: &str) -> String {
    let digest = hex(&Sha256::digest(message_id.as_bytes()));
    format!("email-{}", digest.chars().take(40).collect::<String>())
}

async fn receive(mail: &InboundEmail, now: &Stamp) -> laravel::Result<(&'static str, i64)> {
    let message_id = mail.message_id.as_str();
    let seen: Option<CaseRow> = db::query!("SELECT case_id FROM case_email WHERE message_id = {message_id}")
        .select_one_as()
        .await?;
    if let Some(seen) = seen {
        crate::note!(case = %reference(seen.case_id), "staff email already filed");
        return Ok(("duplicate", seen.case_id));
    }
    let named = subject_reference(&mail.subject);
    let attachments = serde_json::to_string(&mail.attachments).unwrap_or_else(|_| "[]".to_owned());
    let (outcome, case_id) = write::transaction(async |tx| {
        let existing = match named {
            Some(number) => db::query!(tx, "SELECT COUNT(*) FROM moderation_case WHERE id = {number}")
                .scalar::<i64>()
                .await?
                .filter(|found| *found > 0)
                .map(|_| number),
            None => None,
        };
        let (outcome, case_id) = if let Some(case_id) = existing {
            ("attached", case_id)
        } else {
            let case_id = db::query!(
                tx,
                "INSERT INTO moderation_case (created_at, status) VALUES ({now}, 'open') RETURNING id"
            )
            .insert_returning_id()
            .await?
            .ok_or_else(|| laravel::abort(500))?;
            ("opened", case_id)
        };
        db::query!(tx, "UPDATE moderation_case SET status = 'open' WHERE id = {case_id}")
            .update()
            .await?;
        let attachments = crate::dialect::JsonText(&attachments);
        db::query!(
            tx,
            "INSERT INTO case_email (direction, message_id, address, name, subject, body, attachments,
                   created_at, case_id, sent_by_id)
             VALUES ('in', {message_id}, {mail.from_address}, {mail.from_name}, {mail.subject}, {mail.body},
                   {attachments}, {now}, {case_id}, NULL)"
        )
        .insert()
        .await?;
        let sender = if mail.from_name.is_empty() {
            &mail.from_address
        } else {
            &mail.from_name
        };
        let arrived = Post::Arrived {
            sender,
            subject: &mail.subject,
        };
        staff_thread::post(case_id, &arrived, &email_nonce(message_id), now).await?;
        Ok((outcome, case_id))
    })
    .await?;
    crate::note!(
        case = %reference(case_id),
        outcome,
        attachments = mail.attachments.len(),
        "staff email filed"
    );
    Ok((outcome, case_id))
}

pub(crate) async fn hook(request: Request) -> laravel::Result<Response> {
    let secret = std::env::var("STAFF_MAIL_WEBHOOK_SECRET").unwrap_or_default();
    if secret.is_empty() {
        return Err(laravel::abort(404));
    }
    let raw = request.content().map_or_default(|bytes| bytes.to_vec());
    let header = request.header(SIGNATURE_HEADER).unwrap_or_default();
    if !signed(header, &secret, &raw, laravel::now().timestamp().as_second()) {
        tracing::warn!("staff mail hook: signature refused");
        return Ok(answer(
            StatusCode::UNAUTHORIZED,
            serde_json::json!({ "error": "Bad signature." }),
        ));
    }
    let mail = parse_mail(&raw);
    if mail.from_address.is_empty() {
        crate::note!("staff mail hook: no sender address");
        return Ok(answer(
            StatusCode::UNPROCESSABLE_ENTITY,
            serde_json::json!({ "error": "No sender address." }),
        ));
    }
    let now = Context::load(&request).await?.now_stored();
    let (outcome, case_id) = receive(&mail, &now).await?;
    Ok(answer(
        StatusCode::OK,
        serde_json::json!({ "outcome": outcome, "case": reference(case_id) }),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_plain_mail_gives_its_sender_subject_and_body() {
        let raw = "From: Ola W. <Ola@Example.com>\r\nSubject: Re: [Z-12]  Question\r\n \
                   continued\r\nMessage-ID: <a@b>\r\n\r\nHello\r\nthere\r\n";
        let mail = parse_mail(raw.as_bytes());
        assert_eq!(mail.from_address, "ola@example.com");
        assert_eq!(mail.from_name, "Ola W.");
        assert_eq!(mail.subject, "Re: [Z-12] Question continued");
        assert_eq!(mail.body, "Hello\nthere");
        assert_eq!(subject_reference(&mail.subject), Some(12));
    }

    /// Postgres keeps none, and a mail the hook cannot file is sent to it again and again.
    #[test]
    fn a_mail_loses_its_nul_characters() {
        let raw = "From: O\0la <ola@example.com>\r\nSubject: Hi\0 there\r\nMessage-ID: <a\0@b>\r\n\
                   Content-Transfer-Encoding: quoted-printable\r\n\r\nHel=00lo\0\r\n";
        let mail = parse_mail(raw.as_bytes());
        assert_eq!(
            [mail.from_name, mail.subject, mail.message_id, mail.body],
            ["Ola", "Hi there", "<a@b>", "Hello"]
        );
    }

    #[test]
    fn a_multipart_mail_reads_its_plain_part_and_names_its_attachments() {
        let raw = "From: a@example.com\r\nContent-Type: multipart/mixed; boundary=\"XX\"\r\n\r\n\
                   --XX\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n\
                   Za=C5=BC=C3=B3=C5=82=C4=87\r\n--XX\r\nContent-Type: image/png\r\n\
                   Content-Disposition: attachment; filename=\"plan.png\"\r\n\r\nAAAA\r\n--XX--\r\n";
        let mail = parse_mail(raw.as_bytes());
        assert_eq!(mail.body, "Zażółć");
        assert_eq!(mail.attachments, vec!["plan.png".to_owned()]);
        assert!(mail.message_id.ends_with("@posta>"));
    }

    #[test]
    fn a_signature_outside_the_window_or_for_another_body_is_refused() {
        let mac = Hmac::<Sha256>::new_from_slice(b"secret");
        assert!(mac.is_ok(), "HMAC takes a key of any length");
        let Ok(mut mac) = mac else { return };
        mac.update(b"1000.body");
        let header = format!("t=1000,v1={}", hex(&mac.finalize().into_bytes()));
        assert!(signed(&header, "secret", b"body", 1100));
        assert!(!signed(&header, "secret", b"body", 1400));
        assert!(!signed(&header, "secret", b"other", 1100));
        assert!(!signed(&header, "other", b"body", 1100));
    }
}
