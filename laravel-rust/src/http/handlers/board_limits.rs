//! The board's per-user limits (Django's `_Limits` in `mills/listing.py`): how often one author
//! publishes or reopens a listing, how many they write in a day, and how fast one person
//! responds. A refused action writes nothing and says when it works again.

use laravel::db;
use laravel::prelude::*;
use laravel::rate_limit::Limit;
use laravel::time::{SignedDuration, Timestamp};
use laravel::validation::InvalidInput;

use crate::http::context::{Context, stored};
use crate::stamp::Stamp;

const MINUTE: i64 = 60_000;
const HOUR: i64 = 3_600_000;
const DAY: i64 = 86_400_000;

/// Django's `LISTING_OPEN_LIMITS`: a window in milliseconds and the openings it holds.
const OPEN_LIMITS: [(i64, usize); 3] = [(MINUTE, 1), (HOUR, 6), (DAY, 24)];
/// Django's `LISTING_CREATE_LIMIT`: far past what a person writes by hand.
const CREATED_A_DAY: usize = 100;
/// Django's `LISTING_RESPOND_LIMIT`: this only stops a script.
const RESPONSES_A_MINUTE: Limit = Limit::per_minute(10);

/// Django's `ListingLimit`.
#[derive(Clone, Copy)]
enum Action {
    Publish,
    Create,
    Respond,
}

/// Django's `ListingThrottledError`: the action works again after `retry_in` milliseconds.
pub(crate) struct Throttled {
    action: Action,
    retry_in: i64,
}

impl Throttled {
    /// Whole minutes, rounded up, in the reader's words.
    pub(crate) fn message(&self, context: &Context) -> String {
        let minutes = self
            .retry_in
            .saturating_add(MINUTE.saturating_sub(1))
            .div_euclid(MINUTE)
            .max(1);
        let until = after(context.now, minutes.saturating_mul(MINUTE));
        let locale = context.locale;
        match self.action {
            Action::Publish => locale.t("You can publish again in %(wait)s."),
            Action::Create => locale.t("You can add another listing in %(wait)s."),
            Action::Respond => locale.t("You can respond again in %(wait)s."),
        }
        .replace("%(wait)s", &crate::dates::timesince(locale, context.now, until))
    }

    /// The message as an error of the form as a whole.
    pub(crate) fn refusal(&self, context: &Context) -> laravel::Error {
        let mut errors = InvalidInput::new();
        errors.add("form", self.message(context));
        errors.into()
    }
}

fn after(at: Timestamp, milliseconds: i64) -> Timestamp {
    at.saturating_add(SignedDuration::from_millis(milliseconds))
        .unwrap_or(at)
}

/// Django's `BOARD_LIMITS_ENFORCED`: off only for the e2e server, whose specs publish many
/// listings a minute as one user.
fn enforced() -> bool {
    let setting = crate::deployment::settings().board_limits_enforced;
    !matches!(
        setting.trim().to_ascii_lowercase().as_str(),
        "false" | "off" | "no" | "n" | "0"
    )
}

/// How long until `times`, oldest first, leave room in the window for one more; `None` if they
/// have it.
fn wait(times: &[i64], (window, limit): (i64, usize), now: i64) -> Option<i64> {
    let filled_by = times.iter().rev().nth(limit.checked_sub(1)?)?;
    let left = filled_by.saturating_add(window).saturating_sub(now);
    (left > 0).then_some(left)
}

/// Counts one publishing or reopening by the author, or refuses it uncounted.
///
/// SAFETY: the check and the count hold one lock per author, so two requests at once cannot both
/// take the last place.
// NOTE: the count is in the cache, as Django's is, so clearing the cache forgets it.
pub(crate) async fn take_opening(author_id: i64, now: Timestamp) -> laravel::Result<Result<(), Throttled>> {
    if !enforced() {
        return Ok(Ok(()));
    }
    let key = format!("listing-openings:{author_id}");
    let now = now.as_millisecond();
    let refused = laravel::cache::lock(&key, 10.seconds())?
        .block(5.seconds())
        .get(|| async {
            let mut openings: Vec<i64> = laravel::cache::get(&key).await?.unwrap_or_default();
            let longest = OPEN_LIMITS
                .into_iter()
                .filter_map(|limit| wait(&openings, limit, now))
                .max();
            if longest.is_none() {
                openings.retain(|at| at.saturating_add(DAY) > now);
                openings.push(now);
                laravel::cache::put(&key, &openings, 24.hours()).await?;
            }
            Ok(longest)
        })
        .await?;
    Ok(refused.map_or(Ok(()), |retry_in| {
        crate::note!(author = author_id, retry_in, "listing publishing throttled");
        Err(Throttled {
            action: Action::Publish,
            retry_in,
        })
    }))
}

/// Refuses an author who wrote a day's worth of listings, drafts too.
pub(crate) async fn check_create(author_id: i64, now: Timestamp) -> laravel::Result<Result<(), Throttled>> {
    if !enforced() {
        return Ok(Ok(()));
    }
    let since = stored(after(now, DAY.saturating_neg()));
    let created: Vec<(Stamp,)> = db::query!(
        "SELECT creation_time FROM listing WHERE author_id = {author_id} AND creation_time > {since}
          ORDER BY creation_time"
    )
    .select_as()
    .await?;
    let times: Vec<i64> = created
        .iter()
        .filter_map(|(at,)| at.timestamp().map(Timestamp::as_millisecond))
        .collect();
    Ok(
        wait(&times, (DAY, CREATED_A_DAY), now.as_millisecond()).map_or(Ok(()), |retry_in| {
            tracing::warn!(author_id, retry_in, "listing creation throttled");
            Err(Throttled {
                action: Action::Create,
                retry_in,
            })
        }),
    )
}

/// Counts one "I'm interested" by the viewer, or refuses it.
pub(crate) async fn take_response(user_id: i64) -> laravel::Result<Result<(), Throttled>> {
    if !enforced() {
        return Ok(Ok(()));
    }
    let key = format!("listing-respond:{user_id}");
    if laravel::rate_limit::attempt(&key, RESPONSES_A_MINUTE).await?.is_ok() {
        return Ok(Ok(()));
    }
    tracing::warn!(user_id, "listing responses throttled");
    Ok(Err(Throttled {
        action: Action::Respond,
        retry_in: MINUTE,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_window_waits_for_the_opening_that_filled_it() {
        assert_eq!(wait(&[], (MINUTE, 1), 1_000), None);
        assert_eq!(wait(&[1_000], (MINUTE, 1), 31_000), Some(30_000));
        assert_eq!(wait(&[1_000], (MINUTE, 1), 61_000), None);
        assert_eq!(wait(&[0, 1_000, 2_000], (HOUR, 2), 3_000), Some(HOUR - 2_000));
    }
}
