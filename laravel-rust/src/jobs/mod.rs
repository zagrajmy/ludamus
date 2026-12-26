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

mod kinds;
mod sweeps;

use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, Ordering};

use laravel::time::{SignedDuration, Timestamp};
use laravel::{db, mail};

use crate::http::context::stored;
use crate::jobs::kinds::UnderCron;
use crate::jobs::sweeps::{fanout, run_sweep};
use crate::stamp::Stamp;
use crate::write;

pub use kinds::{Calendar, Exception, Job, Mail, Sweep};
pub(crate) use sweeps::dismiss_waiting_responders;

/// Attempts before a job is `dead`: doubling from [`FIRST_BACKOFF_SECONDS`], about an hour.
pub const MAX_ATTEMPTS: i64 = 12;

const FIRST_BACKOFF_SECONDS: i64 = 2;

const MAX_BACKOFF_SECONDS: i64 = 3600;

/// How long a claim holds a job before another worker may take it again.
pub const LEASE: SignedDuration = SignedDuration::from_mins(5);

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
        "SELECT id FROM rust_job
          WHERE (state = 'pending' AND run_at <= {at}) OR (state = 'running' AND locked_until <= {at})
          LIMIT 1"
    )
    .scalar::<i64>()
    .await?;
    if due.is_none() {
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
    // SQLite can merge two ordered scans of rust_job_due and stop at the first job.
    // A single OR makes it sort the whole backlog again for each claim.
    db::query!(
        "UPDATE rust_job SET state = 'running', attempts = attempts + 1, locked_by = {worker}, locked_until = {until}
          WHERE id = (SELECT id FROM (
                          SELECT id, run_at FROM rust_job WHERE state = 'pending' AND run_at <= {at}
                          UNION ALL
                          SELECT id, run_at FROM rust_job WHERE state = 'running' AND locked_until <= {at}
                          ORDER BY run_at, id LIMIT 1
                      ) AS due)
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
            consented_at,
            mail: message,
        } => {
            if crate::http::handlers::sphere_mail::still_authorized((*subscription_id, *user_id), consented_at).await? {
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
