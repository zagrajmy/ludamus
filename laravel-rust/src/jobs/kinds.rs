//! What a job can be: one-off work, mails, and the periodic sweeps.

use laravel::mail::{self, Mailable, Message};
use laravel::time::Timestamp;
use serde::{Deserialize, Serialize};

use crate::stamp::Stamp;

pub(super) const HOUR_MINUTES: i64 = 60;

pub(super) const DAY_MINUTES: i64 = 24 * 60;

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
    /// Django's `_SphereSubscriptionMail`: a promotional mail that goes only while the consent
    /// it was queued under (`consented_at`) stands and its account is still 16 or older.
    PromotionalMail {
        subscription_id: i64,
        user_id: i64,
        consented_at: Stamp,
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

    pub(super) const fn name(self) -> &'static str {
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

    pub(super) fn dedupe_key(self) -> String {
        format!("sweep:{}", self.name())
    }

    /// Whether the sweep's work is calls to another service: it runs with no transaction open
    /// and commits what it writes as it goes.
    pub(super) const fn leaves_the_database(self) -> bool {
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
    pub(super) const fn kind(&self) -> &'static str {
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
    pub(super) const fn leaves_the_database(&self) -> bool {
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
    pub(super) const fn under_cron(&self) -> UnderCron {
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

    pub(super) const fn periodic(&self) -> Option<Sweep> {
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
pub(super) enum UnderCron {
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
