//! Invitations by mail, and the daily limit on them.

use laravel::db;
use laravel::time::SignedDuration;
use laravel::validation::InvalidInput;

use crate::encounter_mail;
use crate::http::context::{Context, stored};
use crate::http::handlers::encounters::calendar::calendar_encounter;
use crate::http::handlers::encounters::encounter;
use crate::stamp::Stamp;

/// Django's `INVITEES_PER_CREATOR_PER_DAY` and `INVITEES_PER_NEW_CREATOR_PER_DAY`.
pub(super) const INVITEES_PER_CREATOR_PER_DAY: usize = 100;

pub(super) const INVITEES_PER_NEW_CREATOR_PER_DAY: usize = 10;

/// Django's `NEW_CREATOR_AGE`: an account younger than this gets the smaller allowance.
pub(super) const NEW_CREATOR_AGE_HOURS: i64 = 7 * 24;

#[derive(db::FromRow)]
pub(super) struct EmailRow {
    pub(super) email: String,
}

/// Django's `create`: the creator's own copy, then each invitee's invite (which counts against
/// the creator's day), in the creating transaction.
pub(super) async fn invite_all(context: &Context, code: &str, creator_email: &str) -> laravel::Result<()> {
    let Some(row) = encounter(context, code).await? else {
        return Err(laravel::abort(500));
    };
    let calendar = calendar_encounter(&row, context.sphere.id);
    let sender = encounter_mail::sender(&calendar, context.sphere_origin()).await?;
    let (members, invited): (Vec<_>, Vec<_>) = encounter_mail::guests(&calendar)
        .await?
        .into_iter()
        .partition(|guest| !guest.invited_only);
    let creator: Vec<_> = members
        .into_iter()
        .filter(|guest| guest.email == creator_email)
        .collect();
    let mailed = (
        encounter_mail::send(
            (&calendar, encounter_mail::Reason::Created, &creator),
            &sender,
            context.now,
        )
        .await?,
        encounter_mail::send(
            (&calendar, encounter_mail::Reason::Invited, &invited),
            &sender,
            context.now,
        )
        .await?,
    );
    match mailed {
        (Ok(()), Ok(())) => Ok(()),
        _ => Err(limit_error(context)),
    }
}

/// Refuses the form when the new addresses would pass the creator's daily allowance.
pub(crate) async fn check_invite_limit(context: &Context, creator_id: i64, wanted: &[&String]) -> laravel::Result<()> {
    if wanted.is_empty() || !over_invite_limit(context, creator_id, wanted).await? {
        return Ok(());
    }
    tracing::warn!(creator_id, "encounter creator hit the daily invite limit");
    Err(limit_error(context))
}

/// Django's `InviteLimitError` on the form: the invitees, or the mails they cost, would take
/// the creator past the day's allowance.
pub(crate) fn limit_error(context: &Context) -> laravel::Error {
    let mut errors = InvalidInput::new();
    errors.add(
        "invitees",
        context.locale.t(
            "You have sent as many calendar invites as one day allows. Try again tomorrow, or share the encounter link instead.",
        ),
    );
    errors.into()
}

/// Django's `replace_invitees` cap: addresses new to the creator's last day of invites may
/// not take them past the day's allowance, smaller for an account under a week old.
pub(super) async fn over_invite_limit(context: &Context, creator_id: i64, wanted: &[&String]) -> laravel::Result<bool> {
    let day_ago = stored(
        context
            .now
            .saturating_sub(SignedDuration::from_hours(24))
            .unwrap_or(context.now),
    );
    let counted: Vec<EmailRow> = db::query!(
        "SELECT DISTINCT email FROM encounter_invitee WHERE creator_id = {creator_id} AND creation_time >= {day_ago}"
    )
    .select_as()
    .await?;
    let new = wanted
        .iter()
        .filter(|email| !counted.iter().any(|row| row.email == ***email))
        .count();
    let week_ago = stored(
        context
            .now
            .saturating_sub(SignedDuration::from_hours(NEW_CREATOR_AGE_HOURS))
            .unwrap_or(context.now),
    );
    let joined: Option<Stamp> = db::query!("SELECT date_joined FROM \"user\" WHERE id = {creator_id}")
        .scalar()
        .await?;
    let limit = if joined.is_some_and(|joined| joined >= week_ago) {
        INVITEES_PER_NEW_CREATOR_PER_DAY
    } else {
        INVITEES_PER_CREATOR_PER_DAY
    };
    Ok(new > 0 && counted.len().saturating_add(new) > limit)
}
