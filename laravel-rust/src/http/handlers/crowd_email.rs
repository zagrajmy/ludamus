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
use crate::stamp::Stamp;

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
    email_verification_sent_at: Option<Stamp>,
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
           FROM \"user\" WHERE id = {user_id}"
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
        let empty = crate::dialect::JsonText(&empty);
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
        "UPDATE \"user\" SET email_verification_sent_at = {at}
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
        "SELECT id, email, pending_email, language FROM \"user\"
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
            crate::note!(user_id = user.id, "verification reminder sent");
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
    crate::note!(user_id, outcome, "verification resend requested");
    inertia::flash(level, locale.t(message))?;
    Ok(Redirect::to(PROFILE_URL.to_owned()).into_response())
}

/// Django's `EmailTokenPayload`: what a mailed link does, for whom, to which address.
struct EmailLink {
    act: String,
    user_id: i64,
    address: String,
}

fn link_token(act: &str, user_id: i64, address: &str, now: Timestamp) -> String {
    let payload = serde_json::json!({ "act": act, "uid": user_id, "addr": address }).to_string();
    let secret = laravel::config().section::<Django>().secret_key.clone();
    django_session::dumps(&payload, SALT, &secret, now.as_second())
}

/// Django's `DjangoEmailTokenCodec.loads`: a sound token no older than the link's lifetime.
fn read_link(token: &str, now: Timestamp) -> Option<EmailLink> {
    let secret = laravel::config().section::<Django>().secret_key.clone();
    let max_age = i64::try_from(LINK_HOURS).unwrap_or(0).saturating_mul(3600);
    let payload = django_session::loads(token, SALT, &secret, now.as_second(), max_age)?;
    Some(EmailLink {
        act: payload.get("act")?.as_str()?.to_owned(),
        user_id: payload.get("uid")?.as_i64()?,
        address: payload.get("addr")?.as_str()?.to_owned(),
    })
}

/// A bell for the account and, where `mail_to` is given, the same words by mail, in the
/// surrounding transaction (Django's `_deliver` with `speaking_to(…, mail_to=…)`).
async fn notify(
    user_id: i64,
    (kind, title, body, url, payload): (&str, &str, &str, &str, &str),
    mail_to: Option<String>,
    now: Timestamp,
) -> laravel::Result<()> {
    let (at, payload) = (stored(now), crate::dialect::JsonText(payload));
    db::query!(
        "INSERT INTO notification (kind, title, body, url, payload, creation_time, read_at, recipient_id)
         VALUES ({kind}, {title}, {body}, {url}, {payload}, {at}, NULL, {user_id})"
    )
    .insert()
    .await?;
    if let Some(to) = mail_to {
        let mail = Mail::new(to, title.to_owned(), format!("{body}\n\n{url}"));
        jobs::dispatch(&Job::Mail(mail)).await?;
    }
    Ok(())
}

/// Django's `notify_email_change_requested`: the address that is being replaced, if anyone
/// proved it, hears about the change with a link that cancels it.
pub(crate) async fn notify_change_requested(
    root_domain: &str,
    now: Timestamp,
    user_id: i64,
    new_address: &str,
) -> laravel::Result<()> {
    let Some(row) = email_row(user_id).await? else {
        return Ok(());
    };
    if !row.email_verified || row.email.is_empty() {
        return Ok(());
    }
    let token = link_token("cancel", user_id, new_address, now);
    let url = format!(
        "{}/crowd/email/link/{token}/",
        crate::deployment::link_origin(root_domain)
    );
    let locale = locale_of(&row.language);
    let title = locale.t("Your email address is being changed");
    let body = locale
        .n(
            "Someone asked to change your account's email address to %(new_address)s. If that was not you, cancel the change with the link below within %(hours)d hour.",
            "Someone asked to change your account's email address to %(new_address)s. If that was not you, cancel the change with the link below within %(hours)d hours.",
            LINK_HOURS,
        )
        .replace("%(new_address)s", new_address)
        .replace("%(hours)d", &LINK_HOURS.to_string());
    notify(
        user_id,
        ("email_change_requested", &title, &body, &url, "{}"),
        Some(row.email),
        now,
    )
    .await
}

/// What the mailed link's page shows (Django's `user/email/*.html`).
#[derive(Serialize, TS, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub(crate) enum EmailLinkPage {
    Confirm,
    Cancel,
    Invalid,
    AddressTaken,
}

async fn link_page(context: &Context, page: EmailLinkPage, address: &str) -> laravel::Result<Response> {
    let title = match page {
        EmailLinkPage::Confirm => "Confirm email address",
        EmailLinkPage::Cancel => "Cancel email change",
        EmailLinkPage::Invalid | EmailLinkPage::AddressTaken => "This link no longer works",
    };
    crate::http::shell::set_title(context, &context.locale.t(title), false);
    let shell = crate::http::shell::shell(context).await?;
    Ok(inertia::render(
        "Profile/EmailLink",
        inertia::props! { shell, page, address => address.to_owned() },
    )
    .into_response())
}

/// Django's `EmailLinkPageView.get`: shows what the link would do and changes nothing, since
/// mail scanners prefetch links; a link the account has moved past is shown as spent.
pub(crate) async fn link(Params(token): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let Some(link) = read_link(&token, context.now) else {
        return link_page(&context, EmailLinkPage::Invalid, "").await;
    };
    let effect = email_row(link.user_id).await?.and_then(|row| Effect::of(&link, &row));
    match effect {
        Some(Effect::Cancel) => link_page(&context, EmailLinkPage::Cancel, &link.address).await,
        Some(Effect::Promote | Effect::Verify) => link_page(&context, EmailLinkPage::Confirm, &link.address).await,
        None => link_page(&context, EmailLinkPage::Invalid, "").await,
    }
}

/// Django's `EmailVerificationService._effect`: what a link does to the account as it is now.
enum Effect {
    Cancel,
    Promote,
    Verify,
}

impl Effect {
    fn of(link: &EmailLink, row: &EmailRow) -> Option<Self> {
        if link.address.is_empty() {
            return None;
        }
        if link.address == row.pending_email {
            return Some(if link.act == "cancel" {
                Self::Cancel
            } else {
                Self::Promote
            });
        }
        (link.act == "confirm" && link.address == row.email && !row.email_verified).then_some(Self::Verify)
    }
}

enum Redeemed {
    Expired,
    AlreadyUsed,
    Cancelled,
    Verified,
    ChangeApplied,
    AddressTaken,
}

/// Django's `EmailVerificationService.redeem`: the token's action against the account as it is
/// now, so a spent link lands where an expired one does.
async fn redeem(link: &EmailLink, root_domain: &str, now: Timestamp) -> laravel::Result<Redeemed> {
    let user_id = link.user_id;
    let Some(row) = email_row(user_id).await? else {
        return Ok(Redeemed::Expired);
    };
    let Some(effect) = Effect::of(link, &row) else {
        return Ok(Redeemed::AlreadyUsed);
    };
    if matches!(effect, Effect::Cancel) {
        write::transaction(async |tx| {
            db::query!(tx, "UPDATE \"user\" SET pending_email = '' WHERE id = {user_id}")
                .update()
                .await
        })
        .await?;
        return Ok(Redeemed::Cancelled);
    }
    if matches!(effect, Effect::Promote) {
        let address = row.pending_email.clone();
        let promoted = write::transaction(async |_| {
            db::query!("UPDATE \"user\" SET email = {address}, email_verified = TRUE, pending_email = '' WHERE id = {user_id}")
                .update()
                .await?;
            if row.email_verified && !row.email.is_empty() {
                let locale = locale_of(&row.language);
                let title = locale.t("Your email address was changed");
                let body = locale
                    .t("Your account's email address is now %(new_address)s. Sign-in and notifications use the new address from now on.")
                    .replace("%(new_address)s", &address);
                let url = format!("{}{PROFILE_URL}", crate::deployment::link_origin(root_domain));
                let payload = serde_json::json!({ "new_address": address }).to_string();
                notify(
                    user_id,
                    ("email_change_completed", &title, &body, &url, &payload),
                    Some(row.email.clone()),
                    now,
                )
                .await?;
            }
            Ok(())
        })
        .await;
        if let Err(error) = promoted {
            if !db::is_unique_violation(&error) {
                return Err(error);
            }
            // NOTE: two accounts reserved the same address and the other promoted first; the
            // unique index refuses this one, and the reservation is dead.
            write::transaction(async |tx| {
                db::query!(tx, "UPDATE \"user\" SET pending_email = '' WHERE id = {user_id}")
                    .update()
                    .await
            })
            .await?;
            return Ok(Redeemed::AddressTaken);
        }
        return Ok(if row.email.is_empty() {
            Redeemed::Verified
        } else {
            Redeemed::ChangeApplied
        });
    }
    write::transaction(async |tx| {
        db::query!(tx, "UPDATE \"user\" SET email_verified = TRUE WHERE id = {user_id}")
            .update()
            .await
    })
    .await?;
    Ok(Redeemed::Verified)
}

/// Django's `EmailLinkPageView.post`: redeems the link, then home with what happened.
pub(crate) async fn redeem_link(Params(token): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = Context::load(&request).await?;
    let outcome = match read_link(&token, context.now) {
        Some(link) => redeem(&link, &context.root_sphere.domain, context.now).await?,
        None => Redeemed::Expired,
    };
    let message = match outcome {
        Redeemed::Expired | Redeemed::AlreadyUsed => {
            crate::note!(outcome = "expired_or_used", "Email link redeemed");
            return link_page(&context, EmailLinkPage::Invalid, "").await;
        }
        Redeemed::AddressTaken => {
            crate::note!(outcome = "address_taken", "Email link redeemed");
            return link_page(&context, EmailLinkPage::AddressTaken, "").await;
        }
        Redeemed::Verified => "Your email address is verified.",
        Redeemed::ChangeApplied => "Your new email address is now active.",
        Redeemed::Cancelled => "The email change has been cancelled.",
    };
    crate::note!(message, "Email link redeemed");
    inertia::flash("success", context.locale.t(message))?;
    Ok(Redirect::to("/".to_owned()).into_response())
}
