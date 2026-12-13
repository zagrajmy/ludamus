//! Django's email verification on the profile (`EmailVerificationService`): the Verify dialog's
//! facts, the signed confirm link it mails, and the throttled resend.
//!
//! The link is Django's own `signing.dumps` under the `ludamus.email-verification` salt, so
//! Django's `/crowd/email/link/<token>/` page reads it. Django mails it on commit; here the mail
//! is a job written with the bell (`crate::jobs`).

use crate::write;
use laravel::db;
use laravel::inertia;
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use laravel::time::{SignedDuration, Timestamp};

use crate::django_session::{self, Django};
use crate::http::context::stored;
use crate::http::context::{Context, Locale};
use crate::http::handlers::crowd::signed_in;
use crate::jobs::{self, Job, Mail};

const SALT: &str = "ludamus.email-verification";
const SENDER: &str = "noreply@zagrajmy.net";
/// Django's `EMAIL_LINK_MAX_AGE` in hours, and `EMAIL_VERIFICATION_RESEND_THROTTLE`.
const LINK_HOURS: u64 = 24;
const RESEND_THROTTLE_MINUTES: i64 = 5;
const PROFILE_URL: &str = "/crowd/profile/";
/// Django's `EMAIL_VERIFICATION_REMINDER_INTERVAL`.
const REMINDER_INTERVAL_DAYS: i64 = 7;

/// What the Verify dialog says: the address being proven, the one still active meanwhile,
/// and whether a link went out already.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) struct Verification {
    email: String,
    current: Option<String>,
    sent: bool,
    sender: &'static str,
    gmail_url: Option<String>,
}

#[derive(db::FromRow)]
struct EmailRow {
    email: String,
    email_verified: bool,
    pending_email: String,
    email_verification_sent_at: Option<String>,
    language: String,
}

impl EmailRow {
    /// Django's `UserDTO.needs_email_verification`.
    const fn needs_verification(&self) -> bool {
        !self.pending_email.is_empty() || (!self.email.is_empty() && !self.email_verified)
    }

    fn target(&self) -> &str {
        if self.pending_email.is_empty() {
            &self.email
        } else {
            &self.pending_email
        }
    }
}

async fn email_row(user_id: i64) -> laravel::Result<Option<EmailRow>> {
    db::query!(
        "SELECT email, email_verified, pending_email, email_verification_sent_at, language
           FROM user WHERE id = {user_id}"
    )
    .select_one_as()
    .await
}

fn percent_encode(raw: &str) -> String {
    raw.bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => char::from(byte).to_string(),
            _ => format!("%{byte:02X}"),
        })
        .collect()
}

/// Django's `verification_mailbox`: a Gmail search for the mail, for a Gmail address only.
fn gmail_url(email: &str) -> Option<String> {
    let domain = email.rsplit_once('@').map(|(_, domain)| domain.to_lowercase())?;
    (domain == "gmail.com").then(|| {
        let query = format!("in:anywhere from:{SENDER} to:{email}");
        format!(
            "https://mail.google.com/mail/?authuser={}#search/{}",
            percent_encode(email).replace("%20", "+"),
            percent_encode(&query)
        )
    })
}

/// The Verify dialog's facts, when the person has an address to prove.
pub(crate) async fn verification(user_id: i64) -> laravel::Result<Option<Verification>> {
    let Some(row) = email_row(user_id).await? else {
        return Ok(None);
    };
    if !row.needs_verification() {
        return Ok(None);
    }
    let email = row.target().to_owned();
    Ok(Some(Verification {
        gmail_url: gmail_url(&email),
        current: (!row.pending_email.is_empty() && !row.email.is_empty()).then(|| row.email.clone()),
        sent: row.email_verification_sent_at.is_some(),
        sender: SENDER,
        email,
    }))
}

fn locale_of(language: &str) -> Locale {
    if language == "en" { Locale::En } else { Locale::Pl }
}

/// Django's `_send_confirm_link`: the signed link, the bell, then the mail to the address
/// being proven. The caller owns the send stamp.
pub(crate) async fn send_confirm_link(
    root_domain: &str,
    now: Timestamp,
    user_id: i64,
    (address, language): (&str, &str),
) -> laravel::Result<()> {
    let payload = serde_json::json!({ "act": "confirm", "uid": user_id, "addr": address }).to_string();
    let secret = laravel::config().section::<Django>().secret_key.clone();
    let token = django_session::dumps(&payload, SALT, &secret, now.as_second());
    let url = format!(
        "{}/crowd/email/link/{token}/",
        crate::deployment::link_origin(root_domain)
    );
    let locale = locale_of(language);
    let title = locale.t("Confirm your email address");
    let body = locale
        .n(
            "Use the link below to confirm this address for your account. The link is valid for %(hours)d hour.",
            "Use the link below to confirm this address for your account. The link is valid for %(hours)d hours.",
            LINK_HOURS,
        )
        .replace("%(hours)d", &LINK_HOURS.to_string());
    let (now, empty) = (stored(now), "{}");
    let mail = Mail::new(address.to_owned(), title.clone(), format!("{body}\n\n{url}"));
    // The bell and the mail job commit together; the mail goes once they have.
    write::transaction(async |_| {
        db::query!(
            "INSERT INTO notification (kind, title, body, url, payload, creation_time, read_at, recipient_id)
             VALUES ('email_verification', {title}, {body}, {url}, {empty}, {now}, NULL, {user_id})"
        )
        .insert()
        .await?;
        jobs::dispatch(&Job::Mail(mail.clone())).await
    })
    .await
}

/// Django's `claim_verification_send`: the send stamp moves to `now` unless a link went out
/// within the resend throttle, and only the caller that moved it sends.
async fn claim_send(user_id: i64, now: Timestamp) -> laravel::Result<bool> {
    let cutoff = stored(
        now.checked_sub(SignedDuration::from_mins(RESEND_THROTTLE_MINUTES))
            .unwrap_or(now),
    );
    let at = stored(now);
    Ok(db::query!(
        "UPDATE user SET email_verification_sent_at = {at}
          WHERE id = {user_id} AND (email_verification_sent_at IS NULL OR email_verification_sent_at <= {cutoff})"
    )
    .update()
    .await?
        == 1)
}

#[derive(db::FromRow)]
struct DueReminder {
    id: i64,
    email: String,
    pending_email: String,
    language: String,
}

/// Django's `EmailVerificationService.send_due_reminders`: every active account with an
/// unproven address (an unverified `email`, or a `pending_email`) that was last sent a link
/// more than a week ago, or never, gets a fresh link. Each send claims the throttle in its own
/// transaction with its bell and mail, so a resend racing the sweep mails once.
pub(crate) async fn send_due_reminders(now: Timestamp) -> laravel::Result<u64> {
    let cutoff = stored(
        now.checked_sub(SignedDuration::from_hours(REMINDER_INTERVAL_DAYS.saturating_mul(24)))
            .unwrap_or(now),
    );
    let due: Vec<DueReminder> = db::query!(
        "SELECT id, email, pending_email, language FROM user
          WHERE user_type = 'active' AND ((NOT email_verified AND email <> '') OR pending_email <> '')
            AND (email_verification_sent_at IS NULL OR email_verification_sent_at < {cutoff})
          ORDER BY id"
    )
    .select_as()
    .await?;
    let root_domain = db::query!("SELECT domain FROM django_site WHERE id = 1")
        .scalar::<String>()
        .await?
        .unwrap_or_default();
    let mut sent: u64 = 0;
    for user in due {
        let target = if user.pending_email.is_empty() {
            &user.email
        } else {
            &user.pending_email
        };
        let claimed = write::transaction(async |_| {
            if !claim_send(user.id, now).await? {
                return Ok(false);
            }
            send_confirm_link(&root_domain, now, user.id, (target, &user.language)).await?;
            Ok(true)
        })
        .await?;
        if claimed {
            tracing::info!(user_id = user.id, "verification reminder sent");
            sent = sent.saturating_add(1);
        }
    }
    Ok(sent)
}

/// Django's `EmailResendActionView`: the throttle is claimed, not read, so a double click
/// mails the link once.
pub(crate) async fn resend(request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let user_id = match signed_in(&context) {
        Ok(viewer) => viewer.id,
        Err(response) => return Ok(response),
    };
    let locale = context.locale;
    let row = email_row(user_id).await?.ok_or_else(|| laravel::abort(404))?;
    let (level, message, outcome) = if row.needs_verification() {
        let claimed = write::transaction(async |_| {
            if !claim_send(user_id, context.now).await? {
                return Ok(false);
            }
            send_confirm_link(
                &context.root_sphere.domain,
                context.now,
                user_id,
                (row.target(), &row.language),
            )
            .await?;
            Ok(true)
        })
        .await?;
        if claimed {
            ("success", "Verification email sent.", "sent")
        } else {
            (
                "warning",
                "A verification email was sent a moment ago — try again in a few minutes.",
                "throttled",
            )
        }
    } else {
        ("warning", "Your email address needs no verification.", "not_needed")
    };
    tracing::info!(user_id, outcome, "verification resend requested");
    inertia::flash(level, locale.t(message))?;
    Ok(Redirect::to(PROFILE_URL.to_owned()).into_response())
}
