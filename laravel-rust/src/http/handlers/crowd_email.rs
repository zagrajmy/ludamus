//! Django's email verification on the profile (`EmailVerificationService`): the Verify dialog's
//! facts, the signed confirm link it mails, and the throttled resend.
//!
//! The link is Django's own `signing.dumps` under the `ludamus.email-verification` salt, so
//! Django's `/crowd/email/link/<token>/` page reads it. Django mails it directly on commit (no
//! DBOS step), so this sends it through the mailer the same way.

use laravel::db;
use laravel::inertia;
use laravel::mail::{self, Mailable, Message};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::django_session::{self, Django};
use crate::http::context::{Context, Locale};
use crate::http::handlers::crowd::signed_in;

const SALT: &str = "ludamus.email-verification";
const SENDER: &str = "noreply@zagrajmy.net";
/// Django's `EMAIL_LINK_MAX_AGE` in hours, and `EMAIL_VERIFICATION_RESEND_THROTTLE`.
const LINK_HOURS: u64 = 24;
const RESEND_THROTTLE_MINUTES: i64 = 5;
const PROFILE_URL: &str = "/crowd/profile/";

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

struct ConfirmMail {
    subject: String,
    body: String,
}

impl Mailable for ConfirmMail {
    fn build(&self) -> laravel::Result<Message> {
        Ok(Message::new().subject(self.subject.clone()).text(self.body.clone()))
    }
}

fn locale_of(language: &str) -> Locale {
    if language == "en" { Locale::En } else { Locale::Pl }
}

/// Django's `_send_confirm_link`: the signed link, the bell, then the mail to the address
/// being proven. The caller owns the send stamp.
pub(crate) async fn send_confirm_link(
    context: &Context,
    user_id: i64,
    address: &str,
    language: &str,
) -> laravel::Result<()> {
    let payload = serde_json::json!({ "act": "confirm", "uid": user_id, "addr": address }).to_string();
    let secret = laravel::config().section::<Django>().secret_key.clone();
    let token = django_session::dumps(&payload, SALT, &secret, context.now.as_second());
    let root = context.root_sphere.domain.clone();
    let scheme = if root.contains("localhost") { "http" } else { "https" };
    let url = format!("{scheme}://{root}/crowd/email/link/{token}/");
    let locale = locale_of(language);
    let title = locale.t("Confirm your email address");
    let body = locale
        .n(
            "Use the link below to confirm this address for your account. The link is valid for %(hours)d hour.",
            "Use the link below to confirm this address for your account. The link is valid for %(hours)d hours.",
            LINK_HOURS,
        )
        .replace("%(hours)d", &LINK_HOURS.to_string());
    let (now, empty) = (context.now_stored(), "{}");
    db::query!(
        "INSERT INTO notification (kind, title, body, url, payload, creation_time, read_at, recipient_id)
         VALUES ('email_verification', {title}, {body}, {url}, {empty}, {now}, NULL, {user_id})"
    )
    .insert()
    .await?;
    let mail = ConfirmMail {
        subject: title,
        body: format!("{body}\n\n{url}"),
    };
    if let Err(error) = mail::to(address).send(mail).await {
        tracing::error!(%error, user_id, "verification mail failed");
    }
    Ok(())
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
        let now = context.now_stored();
        let cutoff = crate::http::context::stored(
            context
                .now
                .checked_sub(laravel::time::SignedDuration::from_mins(RESEND_THROTTLE_MINUTES))
                .unwrap_or(context.now),
        );
        let claimed = db::query!(
            "UPDATE user SET email_verification_sent_at = {now}
              WHERE id = {user_id} AND (email_verification_sent_at IS NULL OR email_verification_sent_at <= {cutoff})"
        )
        .update()
        .await?
            == 1;
        if claimed {
            send_confirm_link(&context, user_id, row.target(), &row.language).await?;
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
