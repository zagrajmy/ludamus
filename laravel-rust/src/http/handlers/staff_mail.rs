//! Mail to the staff address, forwarded by the posta mail Worker (Django's
//! `staff/mail.py`). posta posts each message raw, signed with an HMAC of a timestamp and
//! the body, so a replayed or altered message is refused. The Worker has no login, so the
//! route leaves out the CSRF check. A `[Z-n]` in the subject files the mail under that
//! case and reopens it; anything else opens a new one.

use crate::write;
use hmac::{Hmac, KeyInit, Mac};
use laravel::db;
use laravel::prelude::*;
use mail_parser::{Message, MessageParser, MessagePart, PartKind};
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

/// The text less the NUL characters no Postgres column keeps.
fn without_nul(text: &str) -> String {
    text.replace('\0', "")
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

/// The sender's address in lower case, or `""` for one Django's `validate_email` refuses.
fn valid_address(address: &str) -> String {
    let valid = address.len() <= ADDRESS_MAX_LENGTH
        && address.split_once('@').is_some_and(|(local, domain)| {
            !local.is_empty() && domain.contains('.') && !address.contains(char::is_whitespace)
        });
    if valid { address.to_lowercase() } else { String::new() }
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

/// The body a reader sees: the plain text, else the HTML without its tags.
fn body(message: &Message<'_>) -> String {
    let Some(part) = message.text_body().next() else {
        return String::new();
    };
    let text = part.text().unwrap_or_default();
    if matches!(part.kind(), PartKind::Html) {
        strip_tags(&text)
    } else {
        text.into_owned()
    }
}

/// An attachment's name, or its content type when the sender gave none.
fn attachment_name(part: &MessagePart<'_>) -> String {
    if let Some(name) = part.attachment_name() {
        return without_nul(name);
    }
    part.content_type().map_or_else(
        || "text/plain".to_owned(),
        |kind| {
            kind.subtype().map_or_else(
                || kind.ctype().to_owned(),
                |subtype| format!("{}/{subtype}", kind.ctype()),
            )
        },
    )
}

/// Django's `parse_mail`: headers, names and bodies decoded from whatever the sender wrote.
pub(crate) fn parse_mail(raw: &[u8]) -> InboundEmail {
    let bytes: Vec<u8> = raw.iter().copied().filter(|byte| *byte != 0).collect();
    let message = MessageParser::default().parse(&bytes);
    let sender = message.as_ref().and_then(|message| message.from()?.first());
    let mut message_id = message
        .as_ref()
        .and_then(|message| message.message_id())
        .map_or_default(|id| format!("<{}>", without_nul(id)));
    if message_id.is_empty() || message_id.chars().count() > LINE_MAX_LENGTH {
        // NOTE: a mail without a usable one is still filed once, by its bytes.
        message_id = format!("<{}@posta>", hex(&Sha256::digest(raw)));
    }
    let subject = message.as_ref().and_then(Message::subject).unwrap_or_default();
    let subject = subject.split_whitespace().collect::<Vec<_>>().join(" ");
    InboundEmail {
        message_id,
        from_address: valid_address(sender.and_then(|sender| sender.address()).unwrap_or_default()),
        from_name: clipped(&without_nul(
            sender.and_then(|sender| sender.name()).unwrap_or_default(),
        )),
        subject: clipped(&without_nul(&subject)),
        body: without_nul(&message.as_ref().map_or_default(body))
            .replace("\r\n", "\n")
            .trim()
            .to_owned(),
        attachments: message
            .iter()
            .flat_map(Message::attachments)
            .map(|part| attachment_name(&part))
            .collect(),
    }
}

/// Every `text/calendar` or `application/ics` part of a raw message, decoded, in order.
#[must_use]
pub(crate) fn calendar_parts(raw: &[u8]) -> Vec<String> {
    let message = MessageParser::default().parse(raw);
    message
        .iter()
        .flat_map(Message::parts)
        .filter(|part| part.is_content_type("text", "calendar") || part.is_content_type("application", "ics"))
        .map(|part| {
            let text = part
                .text()
                .unwrap_or_else(|| String::from_utf8_lossy(&part.decoded()).into_owned().into());
            without_nul(&text)
        })
        .collect()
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

    /// Mail clients write accented headers as encoded words, and older ones send bodies in the
    /// charset of their language; a reply's case reference can sit inside the encoded subject.
    #[test]
    fn a_polish_mail_is_decoded_wherever_it_is_encoded() {
        let raw = b"From: =?UTF-8?Q?Micha=C5=82_=C5=BB?= <michal@example.com>\r\n\
            Subject: =?UTF-8?B?UmU6IFtaLTEyXSBaZ8WCb3N6ZW5pZQ==?=\r\n =?ISO-8859-2?Q?_o_b=B3=EAdzie?=\r\n\
            Content-Type: multipart/mixed; boundary=XX\r\n\r\n\
            --XX\r\nContent-Type: text/plain; charset=iso-8859-2\r\nContent-Transfer-Encoding: 8bit\r\n\r\n\
            Za\xbf\xf3\xb3\xe6\r\n--XX\r\nContent-Type: application/pdf\r\n\
            Content-Disposition: attachment; filename*=UTF-8''regu%C5%82y.pdf\r\n\r\nAAAA\r\n--XX--\r\n";
        let mail = parse_mail(raw);
        assert_eq!(mail.from_name, "Micha\u{142} \u{17b}");
        assert_eq!(mail.from_address, "michal@example.com");
        assert_eq!(mail.subject, "Re: [Z-12] Zg\u{142}oszenie o b\u{142}\u{119}dzie");
        assert_eq!(subject_reference(&mail.subject), Some(12));
        assert_eq!(mail.body, "Za\u{17c}\u{f3}\u{142}\u{107}");
        assert_eq!(mail.attachments, vec!["regu\u{142}y.pdf".to_owned()]);
    }

    /// Senders name charsets nobody knows; the text still arrives.
    #[test]
    fn an_html_mail_in_an_unknown_charset_still_gives_its_words() {
        let raw = b"From: a@example.com\r\nContent-Type: text/html; charset=unknown-8bit\r\n\r\n\
            <p>Hello <b>there</b></p>\r\n";
        assert_eq!(parse_mail(raw).body, "Hello there");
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
