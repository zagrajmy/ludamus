//! A maintainer's own choice of backend on one host: a cookie signed with `SECRET_KEY`, as
//! Django's `signing.dumps` signs, set through `/rollout/` and read before the flag.

use serde_json::{Value, json};

use super::Backend;

pub const NAME: &str = "rollout";
/// A week: long enough to look a sphere over, short enough to be forgotten safely.
pub const MAX_AGE: i64 = 7 * 24 * 60 * 60;
const SALT: &str = "zagrajmy.rollout";

/// The cookie's value for `backend`, signed at `now`.
#[must_use]
pub fn signed(backend: Backend, secret: &str, now: i64) -> String {
    let payload = json!({ "backend": backend.name() }).to_string();
    crate::django_session::dumps(&payload, SALT, secret, now)
}

/// The backend a cookie value names, when this server signed it within the last week.
#[must_use]
pub fn read(value: &str, secret: &str, now: i64) -> Option<Backend> {
    let payload = crate::django_session::loads(value, SALT, secret, now, MAX_AGE)?;
    Backend::named(payload.get("backend").and_then(Value::as_str)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_800_000_000;

    #[test]
    fn a_signed_choice_reads_back_for_a_week() {
        let value = signed(Backend::Rust, "secret", NOW);
        assert_eq!(read(&value, "secret", NOW), Some(Backend::Rust));
        assert_eq!(read(&value, "secret", NOW.saturating_add(MAX_AGE)), Some(Backend::Rust));
        assert_eq!(
            read(&value, "secret", NOW.saturating_add(MAX_AGE).saturating_add(1)),
            None
        );
    }

    #[test]
    fn a_choice_signed_with_another_key_or_changed_by_hand_is_no_choice() {
        let value = signed(Backend::Django, "secret", NOW);
        assert_eq!(read(&value, "another", NOW), None);
        assert_eq!(read(&value.replacen("ey", "eY", 1), "secret", NOW), None);
        assert_eq!(read("rust", "secret", NOW), None);
    }
}
