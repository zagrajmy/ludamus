//! What happens after a write, durably: Django's DBOS workflows and `on_commit` hooks.
//!
//! A write that causes follow-up work inserts a [`Job`] row into `rust_job` inside its own
//! transaction (plain queries join the ambient transaction), so a rolled-back write leaves no
//! job and a committed one cannot lose it. Each server process claims due rows with one atomic
//! `UPDATE … RETURNING` (two processes never take the same row), runs them, and deletes them;
//! a failure goes back to `pending` with a doubling backoff and its error kept, and after
//! [`MAX_ATTEMPTS`] the row is `dead`. A claim is a lease: a process that dies mid-job leaves a
//! `running` row that any worker takes again once [`LEASE`] has passed, so a job runs at least
//! once (a mail can go twice after a crash between the send and the delete; database effects
//! commit with the delete and run once). A mail or a call to the chat Worker runs with no
//! transaction open, so a slow provider never holds the write lock. Periodic sweeps are rows keyed by `dedupe_key` that
//! reschedule themselves after each run.
//!
//! The clock is a parameter everywhere, so tests run delayed and periodic jobs without sleeping.

use crate::stamp::Stamp;
use crate::write;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, Ordering};

use laravel::db;
use laravel::mail::{self, Mailable, Message};
use laravel::time::{SignedDuration, Timestamp};
use serde::{Deserialize, Serialize};

use crate::http::context::{Locale, stored};

/// Attempts before a job is `dead`: doubling from [`FIRST_BACKOFF_SECONDS`], about an hour.
pub const MAX_ATTEMPTS: i64 = 12;
const FIRST_BACKOFF_SECONDS: i64 = 2;
const MAX_BACKOFF_SECONDS: i64 = 3600;
/// How long a claim holds a job before another worker may take it again.
pub const LEASE: SignedDuration = SignedDuration::from_mins(5);
/// Django's `LISTING_OPEN_FOR`.
const LISTING_OPEN_DAYS: i64 = 30;
/// Django's `INVITEE_WINDOW` and `INVITEE_RETENTION_AFTER_END`.
const INVITEE_WINDOW_HOURS: i64 = 24;
const INVITEE_RETENTION_DAYS: i64 = 30;
/// Django's `PARLEY_MESSAGE_LIFETIME`.
const PARLEY_MESSAGE_LIFETIME_DAYS: i64 = 365;
/// Django's `STAFF_CASE_RETENTION`.
const STAFF_CASE_RETENTION_DAYS: i64 = 3 * 365;
/// Django's `PRINTABLES_REMINDER_LEAD_TIME`: two days.
const PRINTABLES_REMINDER_LEAD_HOURS: i64 = 2 * 24;
pub(crate) const NOTIFICATION_TITLE_MAX_LENGTH: usize = 255;
const HOUR_MINUTES: i64 = 60;
const DAY_MINUTES: i64 = 24 * 60;

/// One kind of follow-up work, serialised whole into the row's `payload`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Job {
    /// A composed email, sent once the write that wrote it has committed.
    Mail(Mail),
    /// Django's `AnnouncementFanoutService.fanout`: a published announcement rings every
    /// unmuted subscriber of its sphere, once.
    AnnouncementFanout { announcement_id: i64 },
    /// Django's `_expire_offer_workflow`: at an offer's deadline, a party that has not claimed
    /// its seat loses it and the seat rolls on.
    ExpireOffer { participation_id: i64 },
    /// Django's `deliver_revocations` for one sphere: the chat Worker takes back the passes of
    /// `subject` (a user id, or `*` for everyone) issued before now.
    ParleyRevocation { sphere_id: i64, subject: String },
    /// Django's `deliver_membership`: the chat Worker hears who is in a conversation now,
    /// signed when it is sent.
    ParleyMembership { conversation_id: i64 },
    /// Django's `deliver_thread_post`: a line the server writes into a staff case's thread,
    /// signed when it is sent.
    StaffThreadPost {
        thread_id: i64,
        name: String,
        body: String,
        nonce: String,
    },
    /// Django's `_refund_late`: a payment Stripe took for an order already given up on goes
    /// back in full.
    StripeRefund {
        account_id: String,
        payment_intent_id: String,
    },
    /// Django's `_SphereSubscriptionMail`: a promotional mail that goes only while the
    /// subscription that asked for it stands and its account is still 16 or older.
    PromotionalMail {
        subscription_id: i64,
        user_id: i64,
        mail: Mail,
    },
    /// Django's `reporting.report_exception`: a server error reported to `PostHog`.
    FaultReport {
        distinct_id: String,
        path: String,
        status: u16,
        #[serde(default)]
        exceptions: Vec<Exception>,
    },
    /// A Google Docs import action (Django's import views): Google is read with no transaction
    /// open, then the writes commit in their own.
    Import {
        ticket: String,
        sphere_id: i64,
        event_id: i64,
        integration_id: i64,
        action: crate::import::ImportAction,
    },
    /// The panel's "Export now" (Django's `KonwencikExportService.export_now`): the tab is
    /// written with no transaction open.
    KonwencikExport {
        ticket: String,
        event_id: i64,
        integration_id: i64,
    },
    /// What hard-deleted rows left outside the database (`cascade.rs`): their stored files
    /// and their chat rooms.
    Purge(crate::cascade::Leftovers),
    /// One of Django's periodic sweeps (`inits/sweeps.py`).
    Sweep { sweep: Sweep },
}

/// A plain-text email, composed (in the recipient's language) inside the write's transaction.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Mail {
    pub to: String,
    pub subject: String,
    pub body: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reply_to: Option<String>,
    // Extra headers, such as RFC 8058's one-click `List-Unsubscribe`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub headers: Vec<(String, String)>,
    // An iTIP calendar part beside the text (Django's `compose_calendar_mail`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub calendar: Option<Calendar>,
}

/// A `text/calendar` alternative: the iTIP method and the iCalendar text.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Calendar {
    pub method: String,
    pub ics: String,
}

impl mail::TransportOption for Calendar {
    const NAME: &'static str = "zagrajmy.calendar";
}

impl Mail {
    #[must_use]
    pub const fn new(to: String, subject: String, body: String) -> Self {
        Self {
            to,
            subject,
            body,
            from: None,
            reply_to: None,
            headers: Vec::new(),
            calendar: None,
        }
    }
}

impl Mailable for Mail {
    fn build(&self) -> laravel::Result<Message> {
        // Django's `_subject_line`: a title carries user text, and a header takes no line break.
        let subject = self.subject.split_whitespace().collect::<Vec<_>>().join(" ");
        let mut message = Message::new().subject(subject).text(self.body.clone());
        if let Some(reply_to) = &self.reply_to {
            message = message.reply_to(reply_to.as_str());
        }
        if let Some(from) = &self.from {
            message = message.from(from.as_str());
        }
        for (name, value) in &self.headers {
            message = message.header(name.as_str(), value.as_str());
        }
        if let Some(calendar) = &self.calendar {
            message = message.with(calendar.clone());
        }
        Ok(message)
    }
}

/// Django's periodic sweeps that this crate runs, each a self-rescheduling row.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Sweep {
    /// `expire_offers_sweep`, every five minutes: the floor under lost offer deadlines.
    ExpireOffers,
    /// `announcement_fanout_sweep`, every five minutes: the floor under lost fanout jobs.
    AnnouncementFanout,
    /// `listing_close_tick`, daily at 03:50 UTC.
    CloseStaleListings,
    /// `encounter_invitee_purge_tick`, daily at 03:40 UTC.
    PurgeEncounterInvitees,
    /// `parley_report_copy_forget_tick`, daily at 03:45 UTC.
    ForgetParleyReportCopies,
    /// `case_mail_forget_tick`, daily at 03:47 UTC.
    ForgetCaseMail,
    /// `printables_reminders_tick`, daily at 07:00 UTC.
    PrintablesReminders,
    /// `verification_reminders_tick`, daily at 07:30 UTC.
    VerificationReminders,
    /// `sphere_announcements_tick`, hourly at ten past.
    SphereAnnouncements,
    /// `konwencik_export_tick`, every fifteen minutes.
    KonwencikExport,
}

impl Sweep {
    pub const ALL: [Self; 10] = [
        Self::ExpireOffers,
        Self::AnnouncementFanout,
        Self::CloseStaleListings,
        Self::PurgeEncounterInvitees,
        Self::ForgetParleyReportCopies,
        Self::ForgetCaseMail,
        Self::PrintablesReminders,
        Self::VerificationReminders,
        Self::SphereAnnouncements,
        Self::KonwencikExport,
    ];

    const fn name(self) -> &'static str {
        match self {
            Self::ExpireOffers => "expire_offers_sweep",
            Self::AnnouncementFanout => "announcement_fanout_sweep",
            Self::CloseStaleListings => "listing_close_tick",
            Self::PurgeEncounterInvitees => "encounter_invitee_purge_tick",
            Self::ForgetParleyReportCopies => "parley_report_copy_forget_tick",
            Self::ForgetCaseMail => "case_mail_forget_tick",
            Self::PrintablesReminders => "printables_reminders_tick",
            Self::VerificationReminders => "verification_reminders_tick",
            Self::SphereAnnouncements => "sphere_announcements_tick",
            Self::KonwencikExport => "konwencik_export_tick",
        }
    }

    /// Django's cron line for the sweep, as (period, offset) in minutes: due whenever the minutes
    /// since the Unix epoch, less the offset, are a multiple of the period.
    const fn cadence(self) -> (i64, i64) {
        match self {
            Self::ExpireOffers | Self::AnnouncementFanout => (5, 0),
            Self::CloseStaleListings => (DAY_MINUTES, 3 * HOUR_MINUTES + 50),
            Self::PurgeEncounterInvitees => (DAY_MINUTES, 3 * HOUR_MINUTES + 40),
            Self::ForgetParleyReportCopies => (DAY_MINUTES, 3 * HOUR_MINUTES + 45),
            Self::ForgetCaseMail => (DAY_MINUTES, 3 * HOUR_MINUTES + 47),
            Self::PrintablesReminders => (DAY_MINUTES, 7 * HOUR_MINUTES),
            Self::VerificationReminders => (DAY_MINUTES, 7 * HOUR_MINUTES + 30),
            Self::SphereAnnouncements => (HOUR_MINUTES, 10),
            Self::KonwencikExport => (15, 0),
        }
    }

    /// The first tick strictly after `after`.
    #[must_use]
    pub fn next_after(self, after: Timestamp) -> Timestamp {
        let (period, offset) = self.cadence();
        let minute = after.as_second().div_euclid(60);
        let since = minute.saturating_sub(offset).rem_euclid(period);
        let next = minute.saturating_add(period.saturating_sub(since));
        Timestamp::from_second(next.saturating_mul(60)).unwrap_or(after)
    }

    fn dedupe_key(self) -> String {
        format!("sweep:{}", self.name())
    }

    /// Whether the sweep's work is calls to another service: it runs with no transaction open
    /// and commits what it writes as it goes.
    const fn leaves_the_database(self) -> bool {
        matches!(self, Self::KonwencikExport)
    }

    /// Django's management command for the sweep, the one an external cron runs under
    /// `SCHEDULER_MODE=cron`.
    #[must_use]
    pub const fn command(self) -> &'static str {
        match self {
            Self::ExpireOffers => "expire_offers",
            Self::AnnouncementFanout => "fanout_announcements",
            Self::CloseStaleListings => "close_stale_listings",
            Self::PurgeEncounterInvitees => "purge_encounter_invitees",
            Self::ForgetParleyReportCopies => "forget_parley_report_copies",
            Self::ForgetCaseMail => "forget_case_mail",
            Self::PrintablesReminders => "send_printables_reminders",
            Self::VerificationReminders => "send_verification_reminders",
            Self::SphereAnnouncements => "announce_published_events",
            Self::KonwencikExport => "export_konwencik",
        }
    }

    /// The sentence Django's command prints and its schedule logs, for `handled` rows.
    #[must_use]
    pub fn summary(self, handled: u64) -> String {
        match self {
            Self::ExpireOffers => format!("Processed {handled} lapsed offer(s)."),
            Self::AnnouncementFanout => format!("Notified {handled} subscriber(s) of announcements."),
            Self::CloseStaleListings => format!("Closed {handled} stale listing(s)."),
            Self::PurgeEncounterInvitees => format!("Purged {handled} stale encounter invitee(s)."),
            Self::ForgetParleyReportCopies => {
                format!("Cleared the copied words of {handled} reported chat message(s).")
            }
            Self::ForgetCaseMail => format!("Forgot {handled} case email(s) past their retention."),
            Self::PrintablesReminders => format!("Sent printables reminders for {handled} event(s)."),
            Self::VerificationReminders => format!("Sent verification reminders to {handled} user(s)."),
            Self::SphereAnnouncements => format!("Announced {handled} event(s) to subscribers."),
            Self::KonwencikExport => format!("Exported {handled} integration(s) to Konwencik."),
        }
    }
}

impl Job {
    /// The row's `kind` column, for reading the table; dispatch goes through the payload.
    const fn kind(&self) -> &'static str {
        match self {
            Self::Mail(_) => "mail",
            Self::AnnouncementFanout { .. } => "announcement_fanout",
            Self::ExpireOffer { .. } => "expire_offer",
            Self::ParleyRevocation { .. } => "parley_revocation",
            Self::ParleyMembership { .. } => "parley_membership",
            Self::StaffThreadPost { .. } => "staff_thread_post",
            Self::StripeRefund { .. } => "stripe_refund",
            Self::PromotionalMail { .. } => "promotional_mail",
            Self::FaultReport { .. } => "fault_report",
            Self::Import { .. } => "import",
            Self::KonwencikExport { .. } => "konwencik_export",
            Self::Purge(_) => "purge",
            Self::Sweep { sweep } => sweep.name(),
        }
    }

    /// Whether the job's work is a call to another service and writes nothing here: it runs with
    /// no transaction open, and only its own row changes once the call has answered.
    const fn leaves_the_database(&self) -> bool {
        match self {
            Self::Mail(_)
            | Self::ParleyRevocation { .. }
            | Self::ParleyMembership { .. }
            | Self::StaffThreadPost { .. }
            | Self::StripeRefund { .. }
            | Self::PromotionalMail { .. }
            | Self::FaultReport { .. }
            | Self::Import { .. }
            | Self::KonwencikExport { .. }
            | Self::Purge(_) => true,
            Self::Sweep { sweep } => sweep.leaves_the_database(),
            Self::AnnouncementFanout { .. } | Self::ExpireOffer { .. } => false,
        }
    }

    /// What Django's `SCHEDULER_MODE=cron` does with the job, where it has no durable queue.
    const fn under_cron(&self) -> UnderCron {
        match self {
            Self::AnnouncementFanout { .. } | Self::ExpireOffer { .. } => UnderCron::LeftToItsSweep,
            Self::ParleyRevocation { .. } | Self::ParleyMembership { .. } | Self::StaffThreadPost { .. } => {
                UnderCron::TriedOnce
            }
            Self::Mail(_)
            | Self::StripeRefund { .. }
            | Self::PromotionalMail { .. }
            | Self::FaultReport { .. }
            | Self::Import { .. }
            | Self::KonwencikExport { .. }
            | Self::Purge(_)
            | Self::Sweep { .. } => UnderCron::Queued,
        }
    }

    const fn periodic(&self) -> Option<Sweep> {
        match self {
            Self::Sweep { sweep } => Some(*sweep),
            Self::Mail(_)
            | Self::AnnouncementFanout { .. }
            | Self::ExpireOffer { .. }
            | Self::ParleyRevocation { .. }
            | Self::ParleyMembership { .. }
            | Self::StaffThreadPost { .. }
            | Self::StripeRefund { .. }
            | Self::PromotionalMail { .. }
            | Self::FaultReport { .. }
            | Self::Import { .. }
            | Self::KonwencikExport { .. }
            | Self::Purge(_) => None,
        }
    }
}

/// How a job runs under Django's `SCHEDULER_MODE=cron`.
#[derive(Clone, Copy, PartialEq, Eq)]
enum UnderCron {
    /// As in any mode: queued, and retried until it goes through.
    Queued,
    /// Django's `CronSweepOfferScheduler` and `CronSweepAnnouncementFanout`: nothing is
    /// scheduled, and the next `expire_offers` or `fanout_announcements` run does the work.
    LeftToItsSweep,
    /// Django's inline chat outboxes: delivered once after the commit; a failure is logged and
    /// the pass or the member list waits for the next change.
    TriedOnce,
}

/// One error of a fault, as posthog-python's `$exception_list` names it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Exception {
    pub module: String,
    pub kind: String,
    pub value: String,
    pub file: Option<String>,
    pub line: Option<u32>,
}

/// Adds a job, due now, to the transaction this runs in.
///
/// # Errors
///
/// Returns the database's error, which rolls the surrounding write back.
pub async fn enqueue(job: &Job, now: Timestamp) -> laravel::Result<()> {
    enqueue_at(job, now, now).await
}

/// Adds a job, due at `run_at`, to the transaction this runs in, and wakes this process's worker
/// once that transaction commits.
///
/// # Errors
///
/// Returns the database's error, which rolls the surrounding write back.
pub async fn enqueue_at(job: &Job, run_at: Timestamp, now: Timestamp) -> laravel::Result<()> {
    let (kind, payload) = (job.kind(), serde_json::to_string(job)?);
    if crate::deployment::sweeps_run_by_cron() && job.under_cron() == UnderCron::LeftToItsSweep {
        crate::note!(kind, "left to the cron sweep");
        return Ok(());
    }
    let (run_at, created_at) = (stored(run_at), stored(now));
    db::query!(
        "INSERT INTO rust_job (kind, payload, state, attempts, run_at, created_at)
         VALUES ({kind}, {payload}, 'pending', 0, {run_at}, {created_at})"
    )
    .insert()
    .await?;
    crate::note!(kind, run_at = %run_at, "job enqueued");
    db::after_commit(async move || {
        wake();
        Ok(())
    })
    .await
}

/// Adds a job due now, at the application's clock; see [`enqueue`].
///
/// # Errors
///
/// Returns the database's error.
pub async fn dispatch(job: &Job) -> laravel::Result<()> {
    enqueue(job, laravel::now().timestamp()).await
}

/// Adds a mail for each, due now, at the application's clock; see [`enqueue`].
///
/// # Errors
///
/// Returns the database's error.
pub async fn dispatch_mails(mails: Vec<Mail>) -> laravel::Result<()> {
    enqueue_mails(mails, laravel::now().timestamp()).await
}

/// Django's `_deliver` after the bell: the account's mail goes to its proven address only, in
/// the surrounding transaction; an unproven or missing address costs the mail, not the bell.
///
/// # Errors
///
/// Returns the database's error.
pub(crate) async fn mail_account(recipient_id: i64, title: &str, body: &str, url: &str) -> laravel::Result<()> {
    #[derive(db::FromRow)]
    struct Address {
        email: String,
        email_verified: bool,
    }
    let address: Option<Address> = db::query!("SELECT email, email_verified FROM \"user\" WHERE id = {recipient_id}")
        .select_one_as()
        .await?;
    match address {
        Some(address) if address.email_verified && !address.email.is_empty() => {
            let mail = Mail::new(address.email, title.to_owned(), format!("{body}\n\n{url}"));
            dispatch(&Job::Mail(mail)).await
        }
        _ => {
            crate::note!(recipient_id, "No deliverable address for notification");
            Ok(())
        }
    }
}

/// Enqueues each mail; see [`enqueue`].
///
/// # Errors
///
/// Returns the database's error.
pub async fn enqueue_mails(mails: Vec<Mail>, now: Timestamp) -> laravel::Result<()> {
    for mail in mails {
        enqueue(&Job::Mail(mail), now).await?;
    }
    Ok(())
}

/// Runs one sweep now, in one transaction, as Django's sweep command does, and returns the
/// sentence that reports it.
///
/// # Errors
///
/// Returns the sweep's database error; nothing it wrote is kept.
pub async fn run_sweep_now(sweep: Sweep, now: Timestamp) -> laravel::Result<String> {
    let handled = if sweep.leaves_the_database() {
        Box::pin(run_sweep(sweep, now)).await?
    } else {
        write::transaction(async |_| Box::pin(run_sweep(sweep, now)).await).await?
    };
    let summary = sweep.summary(handled);
    tracing::info!(sweep = sweep.name(), handled, "{summary}");
    Ok(summary)
}

/// What a serving process does with the sweeps when it starts.
///
/// Under `SCHEDULER_MODE=cron` they are an external cron's to run, and during the rollout they
/// are Django's until `ROLLOUT_SWEEPS=rust` (`crate::rollout`): either way their pending rows go
/// and no serving process runs one too. Otherwise each is put in place, and switching back
/// restores them. Jobs that requests enqueue are not sweeps: they always run here.
///
/// # Errors
///
/// Returns the database's error.
pub async fn place_sweeps(now: Timestamp) -> laravel::Result<()> {
    if crate::deployment::sweeps_run_by_cron() || !crate::rollout::sweeps_run_here() {
        db::query!("DELETE FROM rust_job WHERE dedupe_key LIKE 'sweep:%' AND state = 'pending'")
            .update()
            .await?;
        return Ok(());
    }
    schedule_sweeps(now).await
}

/// Puts each sweep's row in place once (a restart keeps the row and its schedule).
///
/// # Errors
///
/// Returns the database's error.
pub async fn schedule_sweeps(now: Timestamp) -> laravel::Result<()> {
    for sweep in Sweep::ALL {
        let job = Job::Sweep { sweep };
        let (kind, payload, key) = (job.kind(), serde_json::to_string(&job)?, sweep.dedupe_key());
        let (run_at, created_at) = (stored(sweep.next_after(now)), stored(now));
        db::query!(
            "INSERT INTO rust_job (kind, payload, state, attempts, run_at, created_at, dedupe_key)
             VALUES ({kind}, {payload}, 'pending', 0, {run_at}, {created_at}, {key})
             ON CONFLICT (dedupe_key) DO NOTHING"
        )
        .insert()
        .await?;
    }
    Ok(())
}

#[derive(db::FromRow)]
struct Claimed {
    id: i64,
    payload: String,
    attempts: i64,
}

/// Takes the next due job for `worker`: a pending one whose time has come, or a running one
/// whose lease has lapsed. The `WHERE` re-checks the row's state, so of two workers racing for
/// it, one updates and the other gets nothing.
async fn claim(worker: &str, now: Timestamp) -> laravel::Result<Option<Claimed>> {
    let at = stored(now);
    // A read first, so an idle worker never takes SQLite's write lock.
    let due = db::query!(
        "SELECT COUNT(*) FROM rust_job
          WHERE (state = 'pending' AND run_at <= {at}) OR (state = 'running' AND locked_until <= {at})"
    )
    .scalar::<i64>()
    .await?
    .unwrap_or(0);
    if due == 0 {
        return Ok(None);
    }
    bury_spent(&at).await?;
    let until = stored(now.checked_add(LEASE).unwrap_or(now));
    if db::default_connection()?.driver() == db::Driver::Postgres {
        // NOTE: a row another worker is claiming is passed over, not waited on and then lost.
        return db::query!(
            "UPDATE rust_job SET state = 'running', attempts = attempts + 1, locked_by = {worker}, locked_until = {until}
              WHERE id = (SELECT id FROM rust_job
                           WHERE (state = 'pending' AND run_at <= {at}) OR (state = 'running' AND locked_until <= {at})
                           ORDER BY run_at, id LIMIT 1 FOR UPDATE SKIP LOCKED)
              RETURNING id, payload, attempts"
        )
        .update_returning_as::<Claimed>()
        .await;
    }
    db::query!(
        "UPDATE rust_job SET state = 'running', attempts = attempts + 1, locked_by = {worker}, locked_until = {until}
          WHERE id = (SELECT id FROM rust_job
                       WHERE (state = 'pending' AND run_at <= {at}) OR (state = 'running' AND locked_until <= {at})
                       ORDER BY run_at, id LIMIT 1)
            AND ((state = 'pending' AND run_at <= {at}) OR (state = 'running' AND locked_until <= {at}))
          RETURNING id, payload, attempts"
    )
    .update_returning_as::<Claimed>()
    .await
}

/// Runs every job due at `start`, one at a time, and returns how many it finished.
///
/// # Errors
///
/// Returns a database error from claiming or settling a job; a job's own failure is recorded on
/// its row instead.
pub async fn run_due(worker: &str, start: Timestamp) -> laravel::Result<usize> {
    let mut finished: usize = 0;
    let began = std::time::Instant::now();
    loop {
        // SAFETY: the drain's clock moves with the work. A lease counted from the moment the
        // drain began is already over for every job claimed five minutes in, and another tick
        // would run each of them a second time while this one still does.
        let now = SignedDuration::try_from(began.elapsed())
            .ok()
            .and_then(|spent| start.checked_add(spent).ok())
            .unwrap_or(start);
        let Some(claimed) = claim(worker, now).await? else {
            break;
        };
        let id = claimed.id;
        let job: Job = match serde_json::from_str(&claimed.payload) {
            Ok(job) => job,
            Err(error) => {
                bury(id, worker, &format!("unreadable payload: {error}")).await?;
                continue;
            }
        };
        let kind = job.kind();
        let started = std::time::Instant::now();
        let work = crate::wide_event::scoped(async {
            if job.leaves_the_database() {
                // SAFETY: no transaction is open while the provider or the Worker answers, or
                // every other writer would wait on the network for the write lock.
                match Box::pin(perform(&job, now)).await {
                    Ok(()) => settle(id, worker, job.periodic(), now).await,
                    Err(error) => Err(error),
                }
            } else {
                write::transaction(async |_| {
                    Box::pin(perform(&job, now)).await?;
                    settle(id, worker, job.periodic(), now).await
                })
                .await
            }
        });
        let (outcome, meter) = tokio::select! {
            done = work => done,
            never = keep_lease(id, worker, start, began) => match never {},
        };
        let error = outcome.as_ref().err().map(ToString::to_string);
        crate::wide_event::job(
            &crate::wide_event::JobRun {
                id,
                kind,
                attempts: claimed.attempts,
                elapsed: started.elapsed(),
                error: error.as_deref(),
            },
            meter,
        );
        match error {
            None => finished = finished.saturating_add(1),
            Some(error) => retry(&claimed, worker, &job, &error, now).await?,
        }
    }
    Ok(finished)
}

/// How often a running job's lease is moved forward: well inside [`LEASE`], so one missed
/// renewal does not hand the job to another worker.
const RENEW_EVERY: std::time::Duration = std::time::Duration::from_secs(60);

/// Moves the lease of `worker`'s running job to [`LEASE`] after `now`. Whether the row is still
/// this worker's.
///
/// # Errors
///
/// Returns the database's error.
pub async fn renew_lease(id: i64, worker: &str, now: Timestamp) -> laravel::Result<bool> {
    let until = stored(now.checked_add(LEASE).unwrap_or(now));
    let renewed = db::query!(
        "UPDATE rust_job SET locked_until = {until} WHERE id = {id} AND locked_by = {worker} AND state = 'running'"
    )
    .update()
    .await?;
    Ok(renewed > 0)
}

/// Renews the lease for as long as the job runs, so a job longer than [`LEASE`] (an import, an
/// export) is not claimed a second time while it still runs. It never returns: the job's own
/// end drops it.
async fn keep_lease(id: i64, worker: &str, start: Timestamp, began: std::time::Instant) -> ! {
    loop {
        tokio::time::sleep(RENEW_EVERY).await;
        let now = SignedDuration::try_from(began.elapsed())
            .ok()
            .and_then(|spent| start.checked_add(spent).ok())
            .unwrap_or(start);
        match renew_lease(id, worker, now).await {
            Ok(true) => {}
            Ok(false) => tracing::warn!(
                job = id,
                "the lease was not renewed: the row is no longer this worker's"
            ),
            Err(error) => tracing::warn!(job = id, %error, "the lease was not renewed"),
        }
    }
}

/// A finished one-off job goes; a sweep waits for its next tick.
async fn settle(id: i64, worker: &str, periodic: Option<Sweep>, now: Timestamp) -> laravel::Result<()> {
    match periodic {
        Some(sweep) => {
            let next = stored(sweep.next_after(now));
            db::query!(
                "UPDATE rust_job SET state = 'pending', attempts = 0, run_at = {next}, locked_by = NULL,
                        locked_until = NULL, last_error = NULL
                  WHERE id = {id} AND locked_by = {worker}"
            )
            .update()
            .await?;
        }
        None => {
            db::query!("DELETE FROM rust_job WHERE id = {id} AND locked_by = {worker}")
                .update()
                .await?;
        }
    }
    Ok(())
}

/// Seconds before the next attempt: doubling from two, at most an hour.
#[must_use]
pub fn backoff_seconds(attempts: i64) -> i64 {
    let exponent = u32::try_from(attempts.saturating_sub(1).clamp(0, 20)).unwrap_or(0);
    FIRST_BACKOFF_SECONDS
        .saturating_mul(2_i64.saturating_pow(exponent))
        .min(MAX_BACKOFF_SECONDS)
}

async fn retry(claimed: &Claimed, worker: &str, job: &Job, error: &str, now: Timestamp) -> laravel::Result<()> {
    let (id, attempts) = (claimed.id, claimed.attempts);
    if let Some(sweep) = job.periodic() {
        // A sweep is never buried: it waits for its next tick with the error kept.
        let next = stored(sweep.next_after(now));
        db::query!(
            "UPDATE rust_job SET state = 'pending', run_at = {next}, locked_by = NULL, locked_until = NULL,
                    last_error = {error}
              WHERE id = {id} AND locked_by = {worker}"
        )
        .update()
        .await?;
        return Ok(());
    }
    if crate::deployment::sweeps_run_by_cron() && job.under_cron() == UnderCron::TriedOnce {
        tracing::error!(
            job = id,
            kind = job.kind(),
            error,
            "delivery failed; cron mode tries once"
        );
        db::query!("DELETE FROM rust_job WHERE id = {id} AND locked_by = {worker}")
            .update()
            .await?;
        return Ok(());
    }
    if attempts >= MAX_ATTEMPTS {
        tracing::error!(job = id, kind = job.kind(), attempts, error, "job is dead");
        return bury(id, worker, error).await;
    }
    let delay = SignedDuration::from_secs(backoff_seconds(attempts));
    let next = stored(now.checked_add(delay).unwrap_or(now));
    db::query!(
        "UPDATE rust_job SET state = 'pending', run_at = {next}, locked_by = NULL, locked_until = NULL,
                last_error = {error}
          WHERE id = {id} AND locked_by = {worker}"
    )
    .update()
    .await?;
    Ok(())
}

/// A job whose lease lapsed on its last attempt took its process down each time, or outran the
/// lease each time: it is buried, not handed to one more worker. Sweeps are never buried.
async fn bury_spent(at: &Stamp) -> laravel::Result<()> {
    let buried = db::query!(
        "UPDATE rust_job SET state = 'dead', locked_by = NULL, locked_until = NULL,
                last_error = 'the lease lapsed on the last attempt'
          WHERE state = 'running' AND locked_until <= {at} AND attempts >= {MAX_ATTEMPTS}
            AND (dedupe_key IS NULL OR dedupe_key NOT LIKE 'sweep:%')"
    )
    .update()
    .await?;
    if buried > 0 {
        tracing::error!(buried, "jobs are dead: the lease lapsed on the last attempt");
    }
    Ok(())
}

async fn bury(id: i64, worker: &str, error: &str) -> laravel::Result<()> {
    db::query!(
        "UPDATE rust_job SET state = 'dead', locked_by = NULL, locked_until = NULL, last_error = {error}
          WHERE id = {id} AND locked_by = {worker}"
    )
    .update()
    .await?;
    Ok(())
}

async fn perform(job: &Job, now: Timestamp) -> laravel::Result<()> {
    match job {
        Job::Mail(message) => {
            mail::to(message.to.as_str()).send(message.clone()).await?;
            crate::note!(subject = %message.subject, "mail sent");
        }
        Job::AnnouncementFanout { announcement_id } => {
            let notified = fanout(*announcement_id, now).await?;
            crate::note!(announcement_id, notified, "announcement fanout");
        }
        Job::ExpireOffer { participation_id } => {
            let dropped = crate::http::handlers::offers::expire_offer(*participation_id, now).await?;
            crate::note!(participation_id, dropped, "offer deadline");
        }
        Job::ParleyRevocation { sphere_id, subject } => {
            if crate::parley_push::revoke(*sphere_id, subject, now).await? {
                crate::note!(sphere_id, subject, "parley revocation sent");
            }
        }
        Job::ParleyMembership { conversation_id } => {
            if crate::parley_push::sync_conversation(*conversation_id, now).await? {
                crate::note!(conversation_id, "parley membership sent");
            }
        }
        Job::StaffThreadPost {
            thread_id,
            name,
            body,
            nonce,
        } => {
            if crate::http::handlers::staff_thread::deliver(*thread_id, (name, body, nonce), now).await? {
                crate::note!(thread_id, "staff thread post sent");
            }
        }
        Job::StripeRefund {
            account_id,
            payment_intent_id,
        } => {
            crate::stripe::refund_once(account_id, payment_intent_id).await?;
            crate::note!(payment_intent_id, "late payment refunded");
        }
        Job::PromotionalMail {
            subscription_id,
            user_id,
            mail: message,
        } => {
            if crate::http::handlers::sphere_mail::still_authorized(*subscription_id, *user_id).await? {
                mail::to(message.to.as_str()).send(message.clone()).await?;
                crate::note!(subject = %message.subject, "promotional mail sent");
            } else {
                crate::note!(user_id, "Queued promotional email skipped: consent is no longer valid");
            }
        }
        Job::FaultReport {
            distinct_id,
            path,
            status,
            exceptions,
        } => {
            if crate::analytics::capture_fault(distinct_id, path, *status, exceptions).await? {
                crate::note!(path, status, "fault reported to PostHog");
            }
        }
        Job::Import { .. } | Job::KonwencikExport { .. } => perform_asked(job).await?,
        Job::Purge(leftovers) => leftovers.purge(now).await?,
        Job::Sweep { sweep } => {
            let handled = run_sweep(*sweep, now).await?;
            crate::note!(sweep = sweep.name(), handled, "sweep ran");
        }
    }
    Ok(())
}

/// The jobs a page queued and waits on: each records what it ended with under its ticket.
async fn perform_asked(job: &Job) -> laravel::Result<()> {
    match job {
        Job::Import {
            ticket,
            sphere_id,
            event_id,
            integration_id,
            action,
        } => crate::import::perform(ticket, (*sphere_id, *event_id, *integration_id), action).await,
        Job::KonwencikExport {
            ticket,
            event_id,
            integration_id,
        } => crate::konwencik::perform(ticket, *event_id, *integration_id).await,
        Job::Mail(_)
        | Job::AnnouncementFanout { .. }
        | Job::ExpireOffer { .. }
        | Job::ParleyRevocation { .. }
        | Job::ParleyMembership { .. }
        | Job::StaffThreadPost { .. }
        | Job::StripeRefund { .. }
        | Job::PromotionalMail { .. }
        | Job::FaultReport { .. }
        | Job::Purge(_)
        | Job::Sweep { .. } => Ok(()),
    }
}

/// Django's `AnnouncementFanoutService.fanout`: the `notified_at` stamp is the
/// notify-at-most-once gate, and it commits with the bells.
async fn fanout(announcement_id: i64, now: Timestamp) -> laravel::Result<u64> {
    #[derive(db::FromRow)]
    struct Claimed {
        sphere_id: i64,
        title: String,
        content: String,
    }
    let at = stored(now);
    let Some(claimed) = db::query!(
        "UPDATE announcement SET notified_at = {at}
          WHERE id = {announcement_id} AND is_published AND notified_at IS NULL
          RETURNING sphere_id, title, content"
    )
    .update_returning_as::<Claimed>()
    .await?
    else {
        return Ok(0);
    };
    let sphere_id = claimed.sphere_id;
    let title: String = claimed.title.chars().take(NOTIFICATION_TITLE_MAX_LENGTH).collect();
    let payload = serde_json::json!({ "announcement_id": announcement_id }).to_string();
    let body = claimed.content;
    // An empty url opens the bell's overlay: an announcement is read where you are.
    let payload = crate::dialect::JsonText(&payload);
    let rung = db::query!(
        "INSERT INTO notification (kind, title, body, url, payload, creation_time, read_at, recipient_id)
         SELECT 'announcement', {title}, {body}, '', {payload}, {at}, NULL, user_id
           FROM notification_subscription WHERE sphere_id = {sphere_id} AND NOT muted"
    )
    .insert()
    .await?;
    Ok(rung.rows_affected())
}

fn days_before(now: Timestamp, days: i64) -> Stamp {
    stored(
        now.saturating_sub(SignedDuration::from_hours(days.saturating_mul(24)))
            .unwrap_or(now),
    )
}

async fn run_sweep(sweep: Sweep, now: Timestamp) -> laravel::Result<u64> {
    match sweep {
        Sweep::ExpireOffers => crate::http::handlers::offers::expire_lapsed(now).await,
        Sweep::AnnouncementFanout => {
            let due: Vec<i64> =
                db::query!("SELECT id FROM announcement WHERE is_published AND notified_at IS NULL ORDER BY id")
                    .select_as::<Id>()
                    .await?
                    .into_iter()
                    .map(|row| row.id)
                    .collect();
            let mut notified: u64 = 0;
            for announcement_id in due {
                notified = notified.saturating_add(fanout(announcement_id, now).await?);
            }
            Ok(notified)
        }
        Sweep::CloseStaleListings => close_stale_listings(now).await,
        Sweep::PurgeEncounterInvitees => {
            let created_before = stored(
                now.saturating_sub(SignedDuration::from_hours(INVITEE_WINDOW_HOURS))
                    .unwrap_or(now),
            );
            let ended_before = days_before(now, INVITEE_RETENTION_DAYS);
            let invitees = db::query!(
                "DELETE FROM encounter_invitee
                  WHERE (creation_time < {created_before} AND (encounter_id IS NULL OR status = 'removed'))
                     OR encounter_id IN (SELECT id FROM encounter WHERE COALESCE(end_time, start_time) < {ended_before})"
            )
            .update()
            .await?;
            let mailings = db::query!("DELETE FROM encounter_invite_mailing WHERE creation_time < {created_before}")
                .update()
                .await?;
            Ok(invitees.saturating_add(mailings))
        }
        Sweep::ForgetParleyReportCopies => {
            let cutoff = days_before(now, PARLEY_MESSAGE_LIFETIME_DAYS);
            db::query!(
                "UPDATE parley_report SET body = '', author_name = ''
                  WHERE written_at <= {cutoff} AND NOT (body = '' AND author_name = '')"
            )
            .update()
            .await
        }
        Sweep::ForgetCaseMail => {
            let cutoff = days_before(now, STAFF_CASE_RETENTION_DAYS);
            db::query!("DELETE FROM case_email WHERE created_at < {cutoff}")
                .update()
                .await
        }
        Sweep::PrintablesReminders => printables_reminders(now).await,
        Sweep::VerificationReminders => crate::http::handlers::crowd_email::send_due_reminders(now).await,
        Sweep::SphereAnnouncements => crate::http::handlers::sphere_mail::announce_published_events(now).await,
        Sweep::KonwencikExport => crate::konwencik::run_sweep(now).await,
    }
}

#[derive(db::FromRow)]
struct PrintablesDue {
    id: i64,
    name: String,
    slug: String,
    domain: String,
}

#[derive(db::FromRow)]
struct Manager {
    user_id: i64,
    language: String,
}

/// Django's `PrintablesReminderService.send_due_reminders`: each event starting within two
/// days that nobody printed for and nobody was reminded about rings its sphere's managers (not
/// its comms members), with a mail; the event is marked in the same transaction as its bells.
async fn printables_reminders(now: Timestamp) -> laravel::Result<u64> {
    let (at, until) = (
        stored(now),
        stored(
            now.checked_add(SignedDuration::from_hours(PRINTABLES_REMINDER_LEAD_HOURS))
                .unwrap_or(now),
        ),
    );
    let due: Vec<PrintablesDue> = db::query!(
        "SELECT e.id AS id, e.name AS name, e.slug AS slug, d.domain AS domain
           FROM event e JOIN sphere s ON s.id = e.sphere_id JOIN django_site d ON d.id = s.site_id
          WHERE e.start_time > {at} AND e.start_time <= {until} AND e.deleted_at IS NULL
            AND e.printables_last_printed_at IS NULL AND e.printables_reminder_sent_at IS NULL
            AND EXISTS (SELECT 1 FROM sphere_managers m WHERE m.sphere_id = e.sphere_id AND m.role = 'manager')
          ORDER BY e.id"
    )
    .select_as()
    .await?;
    let mut reminded: u64 = 0;
    for event in due {
        let url = format!(
            "{}/event/{}/print/",
            crate::deployment::link_origin(&event.domain),
            event.slug
        );
        let payload = serde_json::json!({ "event_slug": event.slug }).to_string();
        write::transaction(async |_| {
            let event_id = event.id;
            let marked = db::query!(
                "UPDATE event SET printables_reminder_sent_at = {at}
                  WHERE id = {event_id} AND printables_reminder_sent_at IS NULL"
            )
            .update()
            .await?;
            if marked == 0 {
                return Ok(());
            }
            let managers: Vec<Manager> = db::query!(
                "SELECT u.id AS user_id, u.language AS language
                   FROM sphere_managers m JOIN \"user\" u ON u.id = m.user_id
                  WHERE m.role = 'manager' AND m.sphere_id = (SELECT sphere_id FROM event WHERE id = {event_id})
                  ORDER BY u.id"
            )
            .select_as()
            .await?;
            for manager in managers {
                let locale = if manager.language == "en" { Locale::En } else { Locale::Pl };
                let title: String = locale
                    .t("Print your materials for %(event)s")
                    .replace("%(event)s", &event.name)
                    .chars()
                    .take(NOTIFICATION_TITLE_MAX_LENGTH)
                    .collect();
                let body = locale
                    .t("%(event)s starts in two days. Print the timetable and door cards for your event using the link below before it begins.")
                    .replace("%(event)s", &event.name);
                let user_id = manager.user_id;
                let payload = crate::dialect::JsonText(&payload);
                db::query!(
                    "INSERT INTO notification (kind, title, body, url, payload, creation_time, read_at, recipient_id)
                     VALUES ('printables_ready', {title}, {body}, {url}, {payload}, {at}, NULL, {user_id})"
                )
                .insert()
                .await?;
                mail_account(user_id, &title, &body, &url).await?;
            }
            crate::note!(event_id, "printables reminder sent");
            Ok(())
        })
        .await?;
        reminded = reminded.saturating_add(1);
    }
    Ok(reminded)
}

#[derive(db::FromRow)]
struct Id {
    id: i64,
}

#[derive(db::FromRow)]
struct Waiting {
    user_id: i64,
    listing_id: i64,
    title: String,
    language: String,
}

/// Django's `ListingService.close_stale`: open listings past their 30 days close, and everyone
/// still waiting on one hears they weren't chosen.
async fn close_stale_listings(now: Timestamp) -> laravel::Result<u64> {
    let cutoff = days_before(now, LISTING_OPEN_DAYS);
    let at = stored(now);
    let closed: Vec<i64> =
        db::query!("SELECT id FROM listing WHERE status = 'open' AND opened_at < {cutoff} ORDER BY id")
            .select_as::<Id>()
            .await?
            .into_iter()
            .map(|row| row.id)
            .collect();
    if closed.is_empty() {
        return Ok(0);
    }
    let ids = &closed;
    db::query!("UPDATE listing SET status = 'closed' WHERE id IN ({...ids})")
        .update()
        .await?;
    dismiss_waiting_responders(ids, &at).await?;
    Ok(u64::try_from(closed.len()).unwrap_or(u64::MAX))
}

/// Django's `_dismiss_waiting`: everyone still waiting on these closed listings is marked not
/// chosen and hears so (in the bell only, as Django's `_ring_board`).
pub(crate) async fn dismiss_waiting_responders(ids: &[i64], at: &Stamp) -> laravel::Result<()> {
    let waiting: Vec<Waiting> = db::query!(
        "SELECT r.user_id AS user_id, r.listing_id AS listing_id, l.title AS title, u.language AS language
           FROM listing_response r JOIN listing l ON l.id = r.listing_id JOIN \"user\" u ON u.id = r.user_id
          WHERE r.listing_id IN ({...ids}) AND r.status = 'waiting'
          ORDER BY r.listing_id, r.id"
    )
    .select_as()
    .await?;
    db::query!(
        "UPDATE listing_response SET status = 'not_chosen'
          WHERE listing_id IN ({...ids}) AND status = 'waiting'"
    )
    .update()
    .await?;
    let root = root_origin().await?;
    for row in waiting {
        let locale = if row.language == "en" { Locale::En } else { Locale::Pl };
        let title: String = locale
            .t("%(listing)s has closed")
            .replace("%(listing)s", &row.title)
            .chars()
            .take(NOTIFICATION_TITLE_MAX_LENGTH)
            .collect();
        let body = locale.t("You weren't chosen this time. Thanks for responding.");
        let (listing_id, user_id) = (row.listing_id, row.user_id);
        let url = format!("{root}/board/{listing_id}/");
        let payload = serde_json::json!({ "listing_id": listing_id }).to_string();
        let payload = crate::dialect::JsonText(&payload);
        db::query!(
            "INSERT INTO notification (kind, title, body, url, payload, creation_time, read_at, recipient_id)
             VALUES ('listing_not_chosen', {title}, {body}, {url}, {payload}, {at}, NULL, {user_id})"
        )
        .insert()
        .await?;
    }
    Ok(())
}

/// Django's `absolute_url(…, domain=ROOT_DOMAIN)`: the first site's domain.
pub(crate) async fn root_origin() -> laravel::Result<String> {
    let domain = db::query!("SELECT domain FROM django_site WHERE id = 1")
        .scalar::<String>()
        .await?
        .unwrap_or_default();
    Ok(crate::deployment::link_origin(&domain))
}

/// This process's name on the rows it claims.
fn worker_name() -> &'static str {
    static NAME: OnceLock<String> = OnceLock::new();
    NAME.get_or_init(|| format!("{}-{}", std::process::id(), Timestamp::now().as_microsecond()))
}

/// The worker loop's body, run by a server tick and after each commit that enqueued work.
///
/// # Errors
///
/// Returns a database error from claiming or settling a job.
pub async fn tick() -> laravel::Result<()> {
    static SWEEPS_PLACED: AtomicBool = AtomicBool::new(false);
    let now = Timestamp::now();
    if !SWEEPS_PLACED.load(Ordering::Relaxed) {
        place_sweeps(now).await?;
        SWEEPS_PLACED.store(true, Ordering::Relaxed);
    }
    run_due(worker_name(), now).await?;
    Ok(())
}

/// After a commit that enqueued work, runs it now rather than at the next tick; only in a
/// serving process, so tests and console commands drive the worker themselves.
fn wake() {
    if !laravel::foundation::host().is_some_and(|host| host.is_server()) {
        return;
    }
    if let Err(error) = laravel::task::background(tick()) {
        tracing::warn!(%error, "job worker not woken");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::http::context::parse_stored;

    fn at(text: &str) -> Timestamp {
        parse_stored(text).unwrap_or_default()
    }

    #[test]
    fn backoff_doubles_from_two_seconds_to_an_hour() {
        assert_eq!(
            (1..=4).map(backoff_seconds).collect::<Vec<_>>(),
            [2, 4, 8, 16],
            "the first retries come quickly"
        );
        assert_eq!(backoff_seconds(MAX_ATTEMPTS), MAX_BACKOFF_SECONDS, "the wait is capped");
    }

    #[test]
    fn a_five_minute_sweep_runs_on_the_next_multiple_of_five() {
        let next = Sweep::AnnouncementFanout.next_after(at("2026-12-13 10:02:30"));
        assert_eq!(stored(next), "2026-12-13 10:05:00", "the next five-minute mark");
        let on_the_mark = Sweep::AnnouncementFanout.next_after(at("2026-12-13 10:05:00"));
        assert_eq!(stored(on_the_mark), "2026-12-13 10:10:00", "strictly after");
    }

    #[test]
    fn a_daily_sweep_runs_at_its_minute_of_the_day() {
        let before = Sweep::CloseStaleListings.next_after(at("2026-12-13 01:00:00"));
        assert_eq!(stored(before), "2026-12-13 03:50:00", "later the same day");
        let after = Sweep::CloseStaleListings.next_after(at("2026-12-13 04:00:00"));
        assert_eq!(stored(after), "2026-12-14 03:50:00", "the next day");
    }

    #[test]
    fn a_job_survives_its_row() {
        let job = Job::Mail(Mail::new(
            "a@example.com".to_owned(),
            "Hi".to_owned(),
            "Body".to_owned(),
        ));
        let row = serde_json::to_string(&job).unwrap_or_default();
        assert_eq!(
            serde_json::from_str::<Job>(&row).ok(),
            Some(job),
            "the payload round-trips"
        );
    }
}
