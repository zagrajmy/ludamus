//! Django's staff case thread (`StaffCaseService._thread_of`, `_sync`, `_post` and
//! `links/db/django/staff_thread.py`): one chat conversation per case, holding every active staff
//! member, where the server notes what happened to the case.
//!
//! Staff share one thread, so it is written in the site's language, not any one reader's.

use laravel::db;
use laravel::time::Timestamp;
use serde::Serialize;

use crate::http::context::Locale;
use crate::jobs::{self, Job};
use crate::moderation_mail::reference;
use crate::stamp::Stamp;

/// Django's `STAFF_THREAD_POST_MAX_LENGTH`.
const POST_MAX_LENGTH: usize = 4_000;
/// Django's `_TTL_SECONDS`.
const TTL_SECONDS: i64 = 600;

/// Django's `StaffThreadMessage`: what the server writes into a case's thread.
pub(crate) enum Post<'a> {
    /// `CaseOpenedPost`.
    Opened { kind: &'a str, title: &'a str },
    /// `EmailInPost`.
    Arrived { sender: &'a str, subject: &'a str },
    /// `EmailOutPost`.
    Replied { staff: &'a str, address: &'a str },
    /// `DecisionPost`.
    Decision {
        staff: &'a str,
        actioned: bool,
        text: &'a str,
    },
}

/// Django's `_opened_by`.
fn opened_by(locale: Locale, kind: &str) -> String {
    match kind {
        "notice" => locale.t("Notice of illegal content"),
        "chat_report" => locale.t("Chat report"),
        "statement" => locale.t("Statement of reasons"),
        _ => locale.t("Email to staff"),
    }
}

const fn or_dash(text: &str) -> &str {
    if text.is_empty() { "—" } else { text }
}

/// Django's `_worded`: the name the thread shows a message under, and its text.
fn worded(post: &Post<'_>, case_reference: &str) -> (String, String) {
    let locale = Locale::Pl;
    match *post {
        Post::Opened { kind, title } => (
            opened_by(locale, kind),
            locale
                .t("Case %(reference)s opened: %(title)s")
                .replace("%(reference)s", case_reference)
                .replace("%(title)s", or_dash(title)),
        ),
        Post::Arrived { sender, subject } => (
            locale.t("%(name)s (email)").replace("%(name)s", sender),
            locale
                .t("Subject: %(subject)s")
                .replace("%(subject)s", or_dash(subject)),
        ),
        Post::Replied { staff, address } => (
            locale.t("%(name)s (email)").replace("%(name)s", staff),
            locale.t("Replied to %(address)s.").replace("%(address)s", address),
        ),
        Post::Decision { staff, actioned, text } => {
            let heading = if actioned {
                locale.t("Decided: acted on the content.")
            } else {
                locale.t("Decided: no action.")
            };
            (staff.to_owned(), format!("{heading}\n\n{text}"))
        }
    }
}

/// Django's `set_thread_members` then the membership outbox: every staff thread named (all of
/// them for `None`) holds exactly the active staff, and each that changed is queued.
///
/// # Errors
///
/// Returns the database's error.
pub(crate) async fn sync_staff(thread_ids: Option<&[i64]>, now: &Stamp) -> laravel::Result<()> {
    let staff: Vec<i64> = db::query!("SELECT id FROM \"user\" WHERE is_staff AND is_active ORDER BY id")
        .select_as::<(i64,)>()
        .await?
        .into_iter()
        .map(|(user_id,)| user_id)
        .collect();
    let named = crate::dialect::id_list(thread_ids.unwrap_or_default());
    let every = thread_ids.is_none();
    let threads: Vec<i64> = db::query!(
        "SELECT id FROM parley_conversation
          WHERE kind = 'staff' AND ({every} OR id IN ({...named}))
          ORDER BY id"
    )
    .select_as::<(i64,)>()
    .await?
    .into_iter()
    .map(|(thread_id,)| thread_id)
    .collect();
    let mut changed = Vec::new();
    for thread_id in threads {
        let present: Vec<i64> = db::query!(
            "SELECT user_id FROM parley_conversation_member
              WHERE conversation_id = {thread_id} AND state IN ('active', 'request') ORDER BY user_id"
        )
        .select_as::<(i64,)>()
        .await?
        .into_iter()
        .map(|(user_id,)| user_id)
        .collect();
        if present == staff {
            continue;
        }
        for gone in present.iter().filter(|user_id| !staff.contains(user_id)) {
            db::query!(
                "UPDATE parley_conversation_member SET state = 'left', updated_at = {now}
                  WHERE conversation_id = {thread_id} AND user_id = {gone}"
            )
            .update()
            .await?;
        }
        for joined in staff.iter().filter(|user_id| !present.contains(user_id)) {
            db::query!(
                "INSERT INTO parley_conversation_member (state, is_admin, joined_at, updated_at, conversation_id, user_id)
                 VALUES ('active', FALSE, {now}, {now}, {thread_id}, {joined})
                 ON CONFLICT (conversation_id, user_id)
                 DO UPDATE SET state = 'active', is_admin = FALSE, updated_at = excluded.updated_at"
            )
            .update()
            .await?;
        }
        changed.push(thread_id);
    }
    crate::parley_push::sync_conversations(&changed).await
}

/// Django's `_thread_of`: the case's thread, opened (with its staff and a first post) the first
/// time anyone needs it. Call it inside the write's transaction.
///
/// # Errors
///
/// Returns the database's error, or a 404 for a case that does not exist.
pub(crate) async fn thread_of(case_id: i64, now: &Stamp) -> laravel::Result<i64> {
    let heading = super::staff_cases::heading(case_id).await?;
    if let Some(thread_id) = heading.0 {
        return Ok(thread_id);
    }
    // NOTE: its number alone, so no reporter's words or mail subject outlive them.
    let title = reference(case_id);
    let made = db::query!(
        "INSERT INTO parley_conversation (kind, title, created_at, pair_key, created_by_id, party_id, encounter_id)
         VALUES ('staff', {title}, {now}, NULL, NULL, NULL, NULL) RETURNING id"
    )
    .insert_returning_id()
    .await?
    .ok_or_else(|| laravel::abort(500))?;
    let claimed =
        db::query!("UPDATE moderation_case SET thread_id = {made} WHERE id = {case_id} AND thread_id IS NULL")
            .update()
            .await?;
    if claimed == 0 {
        // NOTE: another request gave the case its thread first; keep that one.
        db::query!("DELETE FROM parley_conversation WHERE id = {made}")
            .delete()
            .await?;
        return super::staff_cases::heading(case_id)
            .await?
            .0
            .ok_or_else(|| laravel::abort(500));
    }
    sync_staff(Some(&[made]), now).await?;
    let (_, kind, case_title) = heading;
    queue(
        made,
        &Post::Opened {
            kind: &kind,
            title: &case_title,
        },
        &title,
        &format!("opened-{case_id}"),
    )
    .await?;
    tracing::info!(case = %title, thread_id = made, "staff case thread opened");
    Ok(made)
}

async fn queue(thread_id: i64, post: &Post<'_>, case_reference: &str, nonce: &str) -> laravel::Result<()> {
    let (name, body) = worded(post, case_reference);
    jobs::dispatch(&Job::StaffThreadPost {
        thread_id,
        name,
        body: body.chars().take(POST_MAX_LENGTH).collect(),
        nonce: nonce.to_owned(),
    })
    .await
}

/// Django's `_post`, through `InlineStaffThread`: queued in the caller's transaction and sent
/// once it commits; the case stands without it.
///
/// # Errors
///
/// Returns the database's error.
pub(crate) async fn post(case_id: i64, post: &Post<'_>, nonce: &str, now: &Stamp) -> laravel::Result<()> {
    let thread_id = thread_of(case_id, now).await?;
    queue(thread_id, post, &reference(case_id), nonce).await
}

/// Django's `StaffThreadPostClaims`, in its field order.
#[derive(Serialize)]
struct PostClaims<'a> {
    iss: &'a str,
    aud: &'a str,
    conversation: String,
    name: &'a str,
    body: &'a str,
    nonce: &'a str,
    iat: i64,
    exp: i64,
}

/// Django's `deliver_thread_post`: the post signed when it is sent and handed to the Worker.
///
/// # Errors
///
/// Returns why the Worker could not be told, so the job runner retries.
pub(crate) async fn deliver(
    thread_id: i64,
    (name, body, nonce): (&str, &str, &str),
    now: Timestamp,
) -> laravel::Result<bool> {
    let issued = now.as_second();
    crate::parley_push::post_to_conversation(
        thread_id,
        &PostClaims {
            iss: "ludamus",
            aud: "parley-post",
            conversation: thread_id.to_string(),
            name,
            body,
            nonce,
            iat: issued,
            exp: issued.saturating_add(TTL_SECONDS),
        },
    )
    .await
}
