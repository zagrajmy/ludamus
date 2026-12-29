//! A sphere subscription's two mediums, named once: the bell (`muted`) and the email
//! (`email_consent_time`). Django's `FOLLOWED` and `withdraw_email_consent` are the same rules.

use laravel::db;

/// Django's `AgeBand.SIXTEEN_PLUS`, the only range that allows optional features.
pub(crate) const SIXTEEN_PLUS: &str = "16_plus";

/// A sphere is followed while either medium is on.
pub(crate) const fn follows(muted: bool, emailing: bool) -> bool {
    !muted || emailing
}

/// Consent to email given under one age range is no consent under another, so only 16+ kept as
/// 16+ keeps it.
pub(crate) fn keeps_email(previous_band: &str, band: &str) -> bool {
    previous_band == SIXTEEN_PLUS && band == SIXTEEN_PLUS
}

/// Stops the email of every sphere the account follows, and leaves each bell as it was. Returns
/// how many spheres stopped.
///
/// # Errors
///
/// Returns the database's error.
pub(crate) async fn withdraw_email(tx: &mut db::AnyTransaction<'_>, user_id: i64) -> laravel::Result<u64> {
    db::query!(
        tx,
        "UPDATE notification_subscription SET email_consent_time = NULL
          WHERE user_id = {user_id} AND email_consent_time IS NOT NULL"
    )
    .update()
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_sphere_is_followed_while_either_medium_is_on() {
        assert!(follows(false, false));
        assert!(follows(true, true));
        assert!(!follows(true, false));
    }

    #[test]
    fn only_sixteen_plus_kept_as_sixteen_plus_keeps_email() {
        assert!(keeps_email(SIXTEEN_PLUS, SIXTEEN_PLUS));
        assert!(!keeps_email("13_15", SIXTEEN_PLUS));
        assert!(!keeps_email(SIXTEEN_PLUS, "unknown"));
    }
}
