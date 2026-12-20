//! Django's `parley/mentions.py` `unread`: the Worker's signed word on someone's unread chat
//! mentions, and the email it may become (`ParleyMentionMailService`).
//!
//! The Worker knows what is unread; the app knows who may be mailed. A mention from someone the
//! reader blocked never reaches them, while one from someone who blocked the reader still does.

use std::collections::{BTreeMap, BTreeSet};

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use hmac::{Hmac, KeyInit, Mac};
use laravel::db;
use laravel::http::Json;
use laravel::prelude::*;
use laravel::time::Timestamp;
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::Sha256;

use crate::django_session::{self, Django};
use crate::http::context::{Context, parse_stored, stored};
use crate::http::handlers::parley::MENTION_UNSUBSCRIBE_SALT;
use crate::http::handlers::parley_api::full_name;
use crate::jobs::{self, Job, Mail};
use crate::moderation_mail::{locale_of, site_url};
use crate::parley_push::ParleyWorker;
use crate::stamp::Stamp;
use crate::write;

/// Django's `PARLEY_MENTIONS_ISSUER`, `PARLEY_MENTIONS_AUDIENCE` and `PARLEY_MENTIONS_MAX`.
const ISSUER: &str = "parley";
const AUDIENCE: &str = "ludamus-mentions";
const MENTIONS_MAX: usize = 50;
/// Django's `_LEEWAY_SECONDS`.
const LEEWAY_SECONDS: i64 = 30;
/// Django's `PARLEY_MENTION_MAIL_INTERVAL`.
const MAIL_INTERVAL_SECONDS: i64 = 60 * 60;
const MICROS: i64 = 1_000_000;
/// Django's `_SNIPPET_LENGTH`.
const SNIPPET_LENGTH: usize = 140;

/// Django's `ParleyMention`. Whole numbers come as JSON numbers or their text, as pydantic's lax
/// mode takes them.
#[derive(Deserialize)]
struct Mention {
    room: String,
    // Checked as Django's model checks it, never read.
    #[serde(rename = "message", deserialize_with = "lax_int")]
    _message: i64,
    author: String,
    #[serde(rename = "authorName")]
    author_name: String,
    body: String,
    #[serde(rename = "at", deserialize_with = "lax_int")]
    _at: i64,
}

/// Django's `ParleyMentionClaims`.
#[derive(Deserialize)]
struct Claims {
    iss: String,
    aud: String,
    sub: String,
    #[serde(rename = "iat", deserialize_with = "lax_int")]
    _iat: i64,
    #[serde(deserialize_with = "lax_int")]
    exp: i64,
    mentions: Vec<Mention>,
}

fn lax_int<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<i64, D::Error> {
    let value = Value::deserialize(deserializer)?;
    let whole = match &value {
        Value::Number(number) => number.as_i64(),
        Value::String(text) => text.trim().parse().ok(),
        Value::Null | Value::Bool(_) | Value::Array(_) | Value::Object(_) => None,
    };
    whole.ok_or_else(|| serde::de::Error::custom("not a whole number"))
}

fn digits(text: &str) -> bool {
    !text.is_empty() && text.bytes().all(|byte| byte.is_ascii_digit())
}

/// Why a report is refused, as Django's errors tell it.
enum Refusal {
    /// `ParleyMentionTokenError`.
    Token,
    /// `ParleyMentionClaimsError`.
    Claims,
}

fn decoded(segment: &str) -> Option<Vec<u8>> {
    URL_SAFE_NO_PAD.decode(segment.trim_end_matches('=')).ok()
}

/// Django's `HmacMentionVerifier.verify`.
fn verify(token: &str, secret: &str, now: i64) -> Result<Claims, Refusal> {
    let parts: Vec<&str> = token.split('.').collect();
    let [header, payload, signature] = parts.as_slice() else {
        return Err(Refusal::Token);
    };
    let signed = decoded(signature).ok_or(Refusal::Token)?;
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).map_err(|_error| Refusal::Token)?;
    mac.update(format!("{header}.{payload}").as_bytes());
    mac.verify_slice(&signed).map_err(|_error| Refusal::Token)?;
    let shape: Value = decoded(header)
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .ok_or(Refusal::Token)?;
    if shape != json!({ "alg": "HS256", "typ": "JWT" }) {
        return Err(Refusal::Token);
    }
    let payload = decoded(payload).ok_or(Refusal::Token)?;
    let claims: Claims = serde_json::from_slice(&payload).map_err(|_error| Refusal::Claims)?;
    if !digits(&claims.sub)
        || claims.mentions.len() > MENTIONS_MAX
        || claims.mentions.iter().any(|mention| !digits(&mention.author))
    {
        return Err(Refusal::Claims);
    }
    if claims.iss != ISSUER || claims.aud != AUDIENCE || claims.exp.saturating_add(LEEWAY_SECONDS) < now {
        return Err(Refusal::Token);
    }
    Ok(claims)
}

#[derive(db::FromRow)]
struct Recipient {
    active: bool,
    email: String,
    email_verified: bool,
    language: String,
    enabled: Option<bool>,
    last_sent_at: Option<Stamp>,
}

/// Django's `_mentioned_ids`: the people a message names as `<@id>`.
fn mentioned_ids(body: &str) -> BTreeSet<i64> {
    body.split("<@")
        .skip(1)
        .filter_map(|chunk| chunk.split_once('>'))
        .filter(|(head, _)| digits(head))
        .filter_map(|(head, _)| head.parse().ok())
        .collect()
}

/// Django's `_snippet`: names in place of `<@id>`, whitespace collapsed, cut at 140 characters.
fn snippet(body: &str, names: &BTreeMap<String, String>, someone: &str) -> String {
    let mut written = String::new();
    let mut rest = body;
    while let Some((before, after)) = rest.split_once("<@") {
        written.push_str(before);
        match after.split_once('>') {
            Some((head, tail)) if digits(head) => {
                let name = names
                    .get(head)
                    .filter(|name| !name.is_empty())
                    .map_or(someone, String::as_str);
                written.push('@');
                written.push_str(name);
                rest = tail;
            }
            _ => {
                written.push_str("<@");
                rest = after;
            }
        }
    }
    written.push_str(rest);
    let joined = written.split_whitespace().collect::<Vec<_>>().join(" ");
    if joined.chars().count() <= SNIPPET_LENGTH {
        return joined;
    }
    let kept: String = joined.chars().take(SNIPPET_LENGTH.saturating_sub(1)).collect();
    format!("{kept}…")
}

/// One chat's lines in the digest.
struct Chat {
    room_id: String,
    title: String,
    lines: Vec<(String, String)>,
}

/// Django's `_title`: a conversation the reader is in goes by the name they see.
async fn conversation_title(user_id: i64, room_id: &str) -> laravel::Result<Option<String>> {
    let Some(key) = room_id.strip_prefix("conversation:").filter(|key| digits(key)) else {
        return Ok(None);
    };
    let Ok(conversation_id) = key.parse::<i64>() else {
        return Ok(None);
    };
    crate::http::handlers::parley_api::title_for(conversation_id, user_id).await
}

/// What the delivery came to, as Django logs it.
enum Delivery {
    Skipped(&'static str),
    Throttled(i64),
    Sent,
}

struct Digest<'a> {
    user_id: i64,
    recipient: &'a Recipient,
    chats: &'a [Chat],
    names: &'a BTreeMap<String, String>,
    root_domain: &'a str,
    now: Timestamp,
}

/// Django's `DjangoParleyMentionMailer.send`, in the reader's language.
fn mention_mail(digest: &Digest<'_>) -> Mail {
    let locale = locale_of(&digest.recipient.language);
    let count: usize = digest.chats.iter().map(|chat| chat.lines.len()).sum();
    let subject = locale
        .n(
            "Someone mentioned you in the chat",
            "You were mentioned %(count)s times in the chat",
            u64::try_from(count).unwrap_or(u64::MAX),
        )
        .replace("%(count)s", &count.to_string());
    let home = site_url(digest.root_domain, "/");
    let someone = locale.t("Someone");
    let mut parts = vec![locale.t("Mentions of you that you have not read yet:")];
    for chat in digest.chats {
        let mut lines = vec![chat.title.clone()];
        lines.extend(
            chat.lines
                .iter()
                .map(|(author, body)| format!("{author}: {}", snippet(body, digest.names, &someone))),
        );
        lines.push(format!("{home}#parley:{}", chat.room_id));
        parts.push(lines.join("\n"));
    }
    let secret = laravel::config().section::<Django>().secret_key.clone();
    let token = django_session::dumps(
        &json!({ "user_id": digest.user_id }).to_string(),
        MENTION_UNSUBSCRIBE_SALT,
        &secret,
        digest.now.as_second(),
    );
    let page = site_url(digest.root_domain, &format!("/parley/mentions/unsubscribe/{token}/"));
    let confirm = site_url(
        digest.root_domain,
        &format!("/parley/mentions/unsubscribe/{token}/do/unsubscribe"),
    );
    let mut footer = vec![
        locale.t("You get this email because someone mentioned you in a chat."),
        locale.t("Turn these emails off: %(url)s").replace("%(url)s", &page),
    ];
    footer.extend(crate::deployment::mail_postal_address());
    let body = format!("{}\n\n-- \n{}", parts.join("\n\n"), footer.join("\n"));
    let mut mail = Mail::new(digest.recipient.email.clone(), subject, body);
    mail.headers = vec![
        ("List-Unsubscribe".to_owned(), format!("<{confirm}>")),
        (
            "List-Unsubscribe-Post".to_owned(),
            "List-Unsubscribe=One-Click".to_owned(),
        ),
    ];
    mail
}

/// Django's `_kept`, `_names` and `_chats`: the mentions left once one's own and the blocked
/// people's go, under the conversations the reader is in, and the names they use.
async fn chats_for(user_id: i64, mentions: &[Mention]) -> laravel::Result<(Vec<Chat>, BTreeMap<String, String>)> {
    let blocked: BTreeSet<String> = db::query!("SELECT blocked_id FROM parley_block WHERE blocker_id = {user_id}")
        .select_as::<(i64,)>()
        .await?
        .into_iter()
        .map(|(blocked_id,)| blocked_id.to_string())
        .collect();
    let own = user_id.to_string();
    let kept: Vec<&Mention> = mentions
        .iter()
        .filter(|mention| mention.author != own && !blocked.contains(&mention.author))
        .collect();
    let wanted: BTreeSet<i64> = kept
        .iter()
        .filter_map(|mention| mention.author.parse::<i64>().ok())
        .chain(kept.iter().flat_map(|mention| mentioned_ids(&mention.body)))
        .collect();
    let wanted = crate::dialect::id_list(&wanted);
    let names: BTreeMap<String, String> = db::query!("SELECT id, name, email FROM \"user\" WHERE id IN ({...wanted})")
        .select_as::<(i64, String, String)>()
        .await?
        .into_iter()
        .map(|(id, name, email)| (id.to_string(), full_name(&name, &email)))
        .collect();
    let mut chats: Vec<Chat> = Vec::new();
    let mut titles: BTreeMap<String, Option<String>> = BTreeMap::new();
    for mention in kept {
        if !titles.contains_key(&mention.room) {
            let title = conversation_title(user_id, &mention.room).await?;
            titles.insert(mention.room.clone(), title);
        }
        let Some(Some(title)) = titles.get(&mention.room) else {
            continue;
        };
        let author = names
            .get(&mention.author)
            .cloned()
            .unwrap_or_else(|| mention.author_name.clone());
        let line = (author, mention.body.clone());
        match chats.iter_mut().find(|chat| chat.room_id == mention.room) {
            Some(chat) => chat.lines.push(line),
            None => chats.push(Chat {
                room_id: mention.room.clone(),
                title: title.clone(),
                lines: vec![line],
            }),
        }
    }
    Ok((chats, names))
}

/// Django's `ParleyMentionMailService._deliver`.
async fn deliver(user_id: i64, mentions: &[Mention], root_domain: &str, now: Timestamp) -> laravel::Result<Delivery> {
    let recipient: Option<Recipient> = db::query!(
        "SELECT u.is_active AND u.user_type = 'active' AS active, u.email, u.email_verified, u.language,
                m.enabled, m.last_sent_at
           FROM \"user\" u LEFT JOIN parley_mention_mail m ON m.user_id = u.id
          WHERE u.id = {user_id}"
    )
    .select_one_as()
    .await?;
    let Some(recipient) = recipient.filter(|recipient| recipient.active) else {
        return Ok(Delivery::Skipped("inactive"));
    };
    if recipient.enabled == Some(false) {
        return Ok(Delivery::Skipped("off"));
    }
    if recipient.email.is_empty() || !recipient.email_verified {
        return Ok(Delivery::Skipped("no_address"));
    }
    let (chats, names) = chats_for(user_id, mentions).await?;
    if chats.is_empty() {
        return Ok(Delivery::Skipped("nothing_left"));
    }
    if let Some(last) = recipient.last_sent_at.as_deref().and_then(parse_stored) {
        let wait = last
            .as_microsecond()
            .saturating_add(MAIL_INTERVAL_SECONDS.saturating_mul(MICROS))
            .saturating_sub(now.as_microsecond());
        if wait > 0 {
            // Django's `math.ceil` of the seconds left.
            let whole = wait / MICROS;
            let seconds = if wait % MICROS == 0 {
                whole
            } else {
                whole.saturating_add(1)
            };
            return Ok(Delivery::Throttled(seconds));
        }
    }
    let mail = mention_mail(&Digest {
        user_id,
        recipient: &recipient,
        chats: &chats,
        names: &names,
        root_domain,
        now,
    });
    let at = stored(now);
    let free_since = stored(
        now.checked_sub(laravel::time::SignedDuration::from_secs(MAIL_INTERVAL_SECONDS))
            .map_err(|error| laravel::Error::msg(error.to_string()))?,
    );
    // Two deliveries at once both pass the read above; only one of them moves the stamp.
    let sent = write::transaction(async |_| {
        let claimed = db::query!(
            "INSERT INTO parley_mention_mail (user_id, enabled, last_sent_at) VALUES ({user_id}, TRUE, {at})
             ON CONFLICT (user_id) DO UPDATE SET last_sent_at = excluded.last_sent_at
              WHERE parley_mention_mail.last_sent_at IS NULL
                 OR parley_mention_mail.last_sent_at <= {free_since}"
        )
        .update()
        .await?;
        if claimed == 0 {
            return Ok(false);
        }
        jobs::dispatch(&Job::Mail(mail)).await?;
        Ok(true)
    })
    .await?;
    if !sent {
        return Ok(Delivery::Throttled(MAIL_INTERVAL_SECONDS));
    }
    Ok(Delivery::Sent)
}

fn answer(status: StatusCode, body: &Value) -> Response {
    (status, Json(body.clone())).into_response()
}

/// Django's `unread`: the Worker posts here; its signature, not a session, vouches for it.
pub(crate) async fn unread(request: Request) -> laravel::Result<Response> {
    let body: Option<Value> = request.parse().ok();
    let Some(token) = body
        .as_ref()
        .and_then(|body| body.get("token"))
        .and_then(Value::as_str)
        .map(str::to_owned)
    else {
        return Ok(answer(StatusCode::BAD_REQUEST, &json!({ "error": "invalid" })));
    };
    let secret = laravel::config().section::<ParleyWorker>().mentions_secret.clone();
    if secret.is_empty() {
        return Ok(answer(
            StatusCode::SERVICE_UNAVAILABLE,
            &json!({ "error": "unavailable" }),
        ));
    }
    let context = Context::load(&request).await?;
    let now = context.now;
    let claims = match verify(&token, &secret, now.as_second()) {
        Ok(claims) => claims,
        Err(Refusal::Token) => {
            tracing::warn!("parley mention report refused: bad token");
            return Ok(answer(StatusCode::UNAUTHORIZED, &json!({ "error": "unauthorized" })));
        }
        Err(Refusal::Claims) => {
            tracing::warn!("parley mention report refused: malformed claims");
            return Ok(answer(StatusCode::BAD_REQUEST, &json!({ "error": "invalid" })));
        }
    };
    let Ok(user_id) = claims.sub.parse::<i64>() else {
        return Ok(answer(StatusCode::BAD_REQUEST, &json!({ "error": "invalid" })));
    };
    let delivery = deliver(user_id, &claims.mentions, &context.root_sphere.domain, now).await?;
    let (status, reason) = match delivery {
        Delivery::Skipped(reason) => ("skipped", reason),
        Delivery::Throttled(_) => ("throttled", ""),
        Delivery::Sent => ("sent", ""),
    };
    crate::note!(
        user_id,
        mentions = claims.mentions.len(),
        status,
        reason,
        "parley mention mail"
    );
    Ok(match delivery {
        Delivery::Throttled(retry_after) => {
            answer(StatusCode::TOO_MANY_REQUESTS, &json!({ "retryAfter": retry_after }))
        }
        Delivery::Skipped(_) | Delivery::Sent => StatusCode::NO_CONTENT.into_response(),
    })
}
