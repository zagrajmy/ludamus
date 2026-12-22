//! What each sweep does when its turn comes.

use laravel::db;
use laravel::time::{SignedDuration, Timestamp};

use crate::http::context::{Locale, stored};
use crate::jobs::kinds::Sweep;
use crate::jobs::{NOTIFICATION_TITLE_MAX_LENGTH, mail_account, root_origin};
use crate::stamp::Stamp;
use crate::write;

/// Django's `LISTING_OPEN_FOR`.
pub(super) const LISTING_OPEN_DAYS: i64 = 30;

/// Django's `INVITEE_WINDOW` and `INVITEE_RETENTION_AFTER_END`.
pub(super) const INVITEE_WINDOW_HOURS: i64 = 24;

pub(super) const INVITEE_RETENTION_DAYS: i64 = 30;

/// Django's `PARLEY_MESSAGE_LIFETIME`.
pub(super) const PARLEY_MESSAGE_LIFETIME_DAYS: i64 = 365;

/// Django's `STAFF_CASE_RETENTION`.
pub(super) const STAFF_CASE_RETENTION_DAYS: i64 = 3 * 365;

/// Django's `PRINTABLES_REMINDER_LEAD_TIME`: two days.
pub(super) const PRINTABLES_REMINDER_LEAD_HOURS: i64 = 2 * 24;

/// Django's `AnnouncementFanoutService.fanout`: the `notified_at` stamp is the
/// notify-at-most-once gate, and it commits with the bells.
pub(super) async fn fanout(announcement_id: i64, now: Timestamp) -> laravel::Result<u64> {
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

pub(super) fn days_before(now: Timestamp, days: i64) -> Stamp {
    stored(
        now.saturating_sub(SignedDuration::from_hours(days.saturating_mul(24)))
            .unwrap_or(now),
    )
}

pub(super) async fn run_sweep(sweep: Sweep, now: Timestamp) -> laravel::Result<u64> {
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
pub(super) struct PrintablesDue {
    pub(super) id: i64,
    pub(super) name: String,
    slug: String,
    pub(super) domain: String,
}

#[derive(db::FromRow)]
pub(super) struct Manager {
    pub(super) user_id: i64,
    language: String,
}

/// Django's `PrintablesReminderService.send_due_reminders`: each event starting within two
/// days that nobody printed for and nobody was reminded about rings its sphere's managers (not
/// its comms members), with a mail; the event is marked in the same transaction as its bells.
pub(super) async fn printables_reminders(now: Timestamp) -> laravel::Result<u64> {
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
pub(super) struct Id {
    pub(super) id: i64,
}

#[derive(db::FromRow)]
pub(super) struct Waiting {
    pub(super) user_id: i64,
    listing_id: i64,
    pub(super) title: String,
    language: String,
}

/// Django's `ListingService.close_stale`: open listings past their 30 days close, and everyone
/// still waiting on one hears they weren't chosen.
pub(super) async fn close_stale_listings(now: Timestamp) -> laravel::Result<u64> {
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
