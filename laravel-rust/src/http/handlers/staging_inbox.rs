//! The staff reader for the mail the file transport captures (Django's `staging_inbox.py`):
//! every `.log` file in `MAIL_FILE_DIR`, newest first, split into messages on the rule the
//! transport writes after each one. A message's address is its file's stem and its position
//! there, which stays put because the transport only appends.

use std::path::Path;

use laravel::db;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::Context;
use crate::http::shell::{set_title, shell};

const LIST_LIMIT: usize = 100;
const URL_TRAILING_PUNCTUATION: &[char] = &['.', ',', ';', ':', '!', '?', ')', ']', '}', '\'', '"'];

#[derive(Serialize, TS, Clone)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct CapturedEmail {
    id: String,
    subject: String,
    sender: String,
    to: String,
    // The Date header as ISO 8601, and as the list and the reader show it.
    sent_at: Option<String>,
    sent_time: String,
    sent_long: String,
    body: String,
    preview: String,
    links: Vec<String>,
    source: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct InboxDay {
    label: String,
    emails: Vec<CapturedEmail>,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct Inbox {
    total: usize,
    newest_id: String,
    query: String,
    match_count: usize,
    days: Vec<InboxDay>,
    truncated: bool,
    selected: Option<CapturedEmail>,
    requested: String,
}

#[laravel::query]
pub(crate) struct InboxQuery {
    q: Option<String>,
    m: Option<String>,
}

/// RFC 2047's base64 words, the one encoding the file transport writes into headers.
fn decode_header(value: &str) -> String {
    use base64::Engine;
    value
        .split_whitespace()
        .map(|word| {
            word.strip_prefix("=?utf-8?b?")
                .or_else(|| word.strip_prefix("=?UTF-8?B?"))
                .and_then(|rest| rest.strip_suffix("?="))
                .and_then(|encoded| base64::engine::general_purpose::STANDARD.decode(encoded).ok())
                .and_then(|bytes| String::from_utf8(bytes).ok())
                .unwrap_or_else(|| word.to_owned())
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn links(body: &str) -> Vec<String> {
    let mut found: Vec<String> = Vec::new();
    for word in body.split(|c: char| c.is_whitespace() || matches!(c, '<' | '>' | '"' | '\'')) {
        let Some(start) = word.find("http://").or_else(|| word.find("https://")) else {
            continue;
        };
        let link = word
            .get(start..)
            .unwrap_or_default()
            .trim_end_matches(URL_TRAILING_PUNCTUATION);
        if !link.is_empty() && !found.iter().any(|seen| seen == link) {
            found.push(link.to_owned());
        }
    }
    found
}

fn without_links(body: &str) -> String {
    body.split_whitespace()
        .filter(|word| !word.contains("http://") && !word.contains("https://"))
        .collect::<Vec<_>>()
        .join(" ")
}

fn parse(context: &Context, raw: &str, id: String) -> CapturedEmail {
    let normalized = raw.replace("\r\n", "\n");
    let (head, body) = normalized.split_once("\n\n").unwrap_or((normalized.as_str(), ""));
    let mut headers: Vec<(String, String)> = Vec::new();
    for line in head.lines() {
        if line.starts_with([' ', '\t']) {
            if let Some((_, value)) = headers.last_mut() {
                value.push(' ');
                value.push_str(line.trim());
            }
        } else if let Some((name, value)) = line.split_once(':') {
            headers.push((name.trim().to_lowercase(), value.trim().to_owned()));
        }
    }
    let header = |name: &str| {
        headers
            .iter()
            .find(|(key, _)| key == name)
            .map_or_default(|(_, value)| decode_header(value))
    };
    let sent = laravel::time::fmt::rfc2822::parse(&header("date"))
        .ok()
        .map(|zoned| zoned.timestamp().to_zoned_datetime(context.zone.clone()));
    let body = body.trim().to_owned();
    CapturedEmail {
        id,
        subject: header("subject"),
        sender: header("from"),
        to: header("to"),
        sent_at: sent.as_ref().map(|at| at.timestamp().to_string()),
        sent_time: sent.as_ref().map_or_default(|at| at.strftime("%H:%M").to_string()),
        sent_long: sent
            .as_ref()
            .map_or_default(|at| crate::dates::render(context.locale, at, "l, j E Y, H:i:s")),
        preview: without_links(&body),
        links: links(&body),
        body,
        source: raw.trim().to_owned(),
    }
}

fn read_all(context: &Context, directory: &Path) -> Vec<CapturedEmail> {
    let separator = "-".repeat(79);
    // NOTE: a directory the transport has not created yet reads as no mail.
    let mut files: Vec<_> = std::fs::read_dir(directory).map_or_default(|entries| {
        entries
            .filter_map(Result::ok)
            .map(|entry| entry.path())
            .filter(|path| {
                path.extension()
                    .is_some_and(|extension| extension == "log" || extension == "eml")
            })
            .collect()
    });
    files.sort();
    files.reverse();
    let mut emails = Vec::new();
    for file in files {
        let Ok(text) = std::fs::read_to_string(&file) else {
            continue;
        };
        let stem = file
            .file_stem()
            .map_or_default(|stem| stem.to_string_lossy().into_owned());
        let chunks: Vec<&str> = text.split(separator.as_str()).collect();
        for (index, chunk) in chunks.iter().enumerate().rev() {
            if !chunk.trim().is_empty() {
                emails.push(parse(context, chunk, format!("{stem}-{index}")));
            }
        }
    }
    emails
}

fn matches(email: &CapturedEmail, query: &str) -> bool {
    let needle = query.to_lowercase();
    [&email.subject, &email.to, &email.sender, &email.body]
        .iter()
        .any(|text| text.to_lowercase().contains(&needle))
}

fn day_label(context: &Context, email: &CapturedEmail) -> String {
    let Some(at) = email
        .sent_at
        .as_deref()
        .and_then(|at| at.parse::<laravel::time::Timestamp>().ok())
        .map(|at| at.to_zoned_datetime(context.zone.clone()))
    else {
        return context.locale.t("No date");
    };
    let today = context.now.to_zoned_datetime(context.zone.clone()).date();
    let day = at.date();
    if day == today {
        context.locale.t("Today")
    } else if today.yesterday().is_ok_and(|yesterday| yesterday == day) {
        context.locale.t("Yesterday")
    } else {
        crate::dates::render(context.locale, &at, "l, j E")
    }
}

fn by_day(context: &Context, emails: &[CapturedEmail]) -> Vec<InboxDay> {
    let mut days: Vec<InboxDay> = Vec::new();
    for email in emails {
        let label = day_label(context, email);
        match days.last_mut() {
            Some(day) if day.label == label => day.emails.push(email.clone()),
            _ => days.push(InboxDay {
                label,
                emails: vec![email.clone()],
            }),
        }
    }
    days
}

pub(crate) async fn show(Query(query): Query<InboxQuery>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let Some(directory) = crate::mail_url::file_directory() else {
        return Err(laravel::abort(404));
    };
    let Some(viewer_id) = context.viewer.as_ref().map(|viewer| viewer.id) else {
        return Err(laravel::abort(404));
    };
    let is_staff = db::query!("SELECT is_staff FROM \"user\" WHERE id = {viewer_id}")
        .scalar::<bool>()
        .await?
        .unwrap_or(false);
    if !is_staff {
        return Err(laravel::abort(404));
    }
    let emails = read_all(&context, Path::new(&directory));
    let wanted = query.q.unwrap_or_default().trim().to_owned();
    let found: Vec<&CapturedEmail> = emails
        .iter()
        .filter(|email| wanted.is_empty() || matches(email, &wanted))
        .collect();
    let listed: Vec<CapturedEmail> = found.iter().take(LIST_LIMIT).map(|email| (*email).clone()).collect();
    let requested = query.m.unwrap_or_default();
    let selected = if requested.is_empty() {
        listed.first().cloned()
    } else {
        emails.iter().find(|email| email.id == requested).cloned()
    };
    let inbox = Inbox {
        total: emails.len(),
        newest_id: emails.first().map_or_default(|email| email.id.clone()),
        match_count: found.len(),
        truncated: found.len() > listed.len(),
        days: by_day(&context, &listed),
        query: wanted,
        selected,
        requested,
    };
    set_title(&context, &context.locale.t("Captured emails"), false);
    let shell = shell(&context).await?;
    Ok(inertia::render("StagingInbox", props! { shell, inbox }).into_response())
}
