//! What a job ended with, for the request that queued it and waits a short while to say so.
//!
//! A job that leaves the database runs on the worker, not in the request; the page that asked
//! still answers as Django's does once the call has come back, so the job records its outcome
//! under the ticket it was queued with and the request collects it.

use std::sync::Mutex;

/// How long a page waits for its job before saying it is still running.
const WAIT_MILLISECONDS: u64 = 25_000;
const POLL_MILLISECONDS: u64 = 100;
/// Outcomes nobody collected are dropped past this many.
const KEPT_OUTCOMES: usize = 64;

/// The outcomes of one kind of job, by ticket.
#[derive(Debug)]
pub(crate) struct Outcomes<T>(Mutex<Vec<(String, T)>>);

impl<T> Outcomes<T> {
    pub(crate) const fn new() -> Self {
        Self(Mutex::new(Vec::new()))
    }

    pub(crate) fn ticket() -> String {
        laravel::str::random(32)
    }

    pub(crate) fn record(&self, ticket: &str, outcome: T) {
        if let Ok(mut outcomes) = self.0.lock() {
            if outcomes.len() >= KEPT_OUTCOMES {
                outcomes.remove(0);
            }
            outcomes.push((ticket.to_owned(), outcome));
        }
    }

    fn collect(&self, ticket: &str) -> Option<T> {
        let mut outcomes = self.0.lock().ok()?;
        let index = outcomes.iter().position(|(held, _)| held == ticket)?;
        Some(outcomes.remove(index).1)
    }

    /// The ticket's outcome, in a serving process whose worker runs the job at once; `None`
    /// once the wait is over or where no worker runs.
    pub(crate) async fn wait(&self, ticket: &str) -> Option<T> {
        if !laravel::foundation::host().is_some_and(|host| host.is_server()) {
            return None;
        }
        let mut waited = 0;
        while waited < WAIT_MILLISECONDS {
            if let Some(outcome) = self.collect(ticket) {
                return Some(outcome);
            }
            tokio::time::sleep(std::time::Duration::from_millis(POLL_MILLISECONDS)).await;
            waited = waited.saturating_add(POLL_MILLISECONDS);
        }
        None
    }
}
