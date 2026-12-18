//! What a job ended with, for the request that queued it and waits a short while to say so.
//!
//! A job that leaves the database runs on the worker, not in the request; the page that asked
//! still answers as Django's does once the call has come back, so the job records its outcome
//! under the ticket it was queued with and the request collects it.

use std::sync::Mutex;
use std::time::Duration;

use tokio::sync::Notify;

/// How long a page waits for its job before saying it is still running.
const WAIT: Duration = Duration::from_secs(25);
/// Outcomes nobody collected are dropped past this many.
const KEPT_OUTCOMES: usize = 64;

/// The outcomes of one kind of job, by ticket.
#[derive(Debug)]
pub(crate) struct Outcomes<T> {
    held: Mutex<Vec<(String, T)>>,
    recorded: Notify,
}

impl<T> Outcomes<T> {
    pub(crate) const fn new() -> Self {
        Self {
            held: Mutex::new(Vec::new()),
            recorded: Notify::const_new(),
        }
    }

    pub(crate) fn ticket() -> String {
        laravel::str::random(32)
    }

    pub(crate) fn record(&self, ticket: &str, outcome: T) {
        if let Ok(mut outcomes) = self.held.lock() {
            if outcomes.len() >= KEPT_OUTCOMES {
                outcomes.remove(0);
            }
            outcomes.push((ticket.to_owned(), outcome));
        }
        self.recorded.notify_waiters();
    }

    fn collect(&self, ticket: &str) -> Option<T> {
        let mut outcomes = self.held.lock().ok()?;
        let index = outcomes.iter().position(|(held, _)| held == ticket)?;
        Some(outcomes.remove(index).1)
    }

    /// The outcome, as soon as the job records it; `None` when the page should stop waiting,
    /// or when no worker runs in this process (tests and console commands drive it themselves).
    pub(crate) async fn wait(&self, ticket: &str) -> Option<T> {
        if !laravel::foundation::host().is_some_and(|host| host.is_server()) {
            return None;
        }
        self.wait_for(ticket, WAIT).await
    }

    async fn wait_for(&self, ticket: &str, limit: Duration) -> Option<T> {
        let deadline = tokio::time::Instant::now().checked_add(limit)?;
        loop {
            let recorded = self.recorded.notified();
            let mut recorded = std::pin::pin!(recorded);
            // SAFETY: the waiter is registered before the look, so an outcome recorded between
            // the look and the wait still wakes it.
            recorded.as_mut().enable();
            if let Some(outcome) = self.collect(ticket) {
                return Some(outcome);
            }
            if tokio::time::timeout_at(deadline, recorded).await.is_err() {
                return self.collect(ticket);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn block_on<T>(work: impl Future<Output = T>) -> Option<T> {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build()
            .ok()?;
        Some(runtime.block_on(work))
    }

    #[test]
    fn a_waiter_gets_its_own_outcome_when_it_is_recorded_and_gives_up_at_the_limit() {
        static OUTCOMES: Outcomes<u8> = Outcomes::new();
        let waited = block_on(async {
            let started = std::time::Instant::now();
            tokio::spawn(async {
                tokio::time::sleep(Duration::from_millis(20)).await;
                OUTCOMES.record("other", 1);
                tokio::time::sleep(Duration::from_millis(20)).await;
                OUTCOMES.record("mine", 2);
            });
            let outcome = OUTCOMES.wait_for("mine", Duration::from_secs(5)).await;
            (outcome, started.elapsed())
        });
        let (outcome, elapsed) = waited.unwrap_or_default();
        assert_eq!(outcome, Some(2));
        assert!(
            elapsed < Duration::from_secs(1),
            "woken by the record, not the limit: {elapsed:?}"
        );
        let none = block_on(OUTCOMES.wait_for("nobody", Duration::from_millis(10)));
        assert_eq!(
            none,
            Some(None),
            "an outcome nobody recorded is not waited for past the limit"
        );
    }
}
