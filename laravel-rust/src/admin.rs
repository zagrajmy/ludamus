//! What staff did in Django's admin and now do through the maintainer MCP endpoint (and, for
//! staff status, the `user:staff` console command): each change here brings along what Django's
//! `UserAdmin.save_model` and the admin actions brought along, in the same transaction.

use laravel::db;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::stored;
use crate::write;

/// A flag on an account that only staff may change.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Flag {
    Staff,
    Superuser,
    Active,
}

impl Flag {
    const fn column(self) -> &'static str {
        match self {
            Self::Staff => "is_staff",
            Self::Superuser => "is_superuser",
            Self::Active => "is_active",
        }
    }
}

/// An account named by username or email, in any case.
pub(crate) async fn find_user(identifier: &str) -> laravel::Result<Option<i64>> {
    let identifier = identifier.trim();
    if identifier.is_empty() {
        return Ok(None);
    }
    db::query!(
        "SELECT id FROM \"user\"
          WHERE LOWER(username) = LOWER({identifier}) OR LOWER(email) = LOWER({identifier})
          ORDER BY id LIMIT 1"
    )
    .scalar::<i64>()
    .await
}

/// Whether an account has this id.
pub(crate) async fn exists(user_id: i64) -> laravel::Result<bool> {
    Ok(db::query!("SELECT id FROM \"user\" WHERE id = {user_id}")
        .scalar::<i64>()
        .await?
        .is_some())
}

/// Sets `flag` on the account `identifier` names, and returns its id, or `None` when nobody
/// answers to it. Staff case threads take in exactly the active staff, and an account switched
/// off loses its chat passes, as Django's `UserAdmin.save_model` does on the same change.
pub(crate) async fn set_flag(identifier: &str, flag: Flag, value: bool) -> laravel::Result<Option<i64>> {
    let now = stored(laravel::now().timestamp());
    let changed = write::transaction(async |_| {
        let Some(user_id) = find_user(identifier).await? else {
            return Ok(None);
        };
        let updated = match flag {
            Flag::Staff => {
                db::query!("UPDATE \"user\" SET is_staff = {value} WHERE id = {user_id} AND is_staff <> {value}")
            }
            Flag::Superuser => {
                db::query!(
                    "UPDATE \"user\" SET is_superuser = {value} WHERE id = {user_id} AND is_superuser <> {value}"
                )
            }
            Flag::Active => {
                db::query!("UPDATE \"user\" SET is_active = {value} WHERE id = {user_id} AND is_active <> {value}")
            }
        }
        .update()
        .await?;
        if updated > 0 && flag == Flag::Active {
            crate::parley_push::revoke_user(user_id).await?;
        }
        if updated > 0 && matches!(flag, Flag::Staff | Flag::Active) {
            crate::http::handlers::staff_thread::sync_staff(None, &now).await?;
        }
        Ok(Some(user_id))
    })
    .await?;
    if let Some(user_id) = changed {
        crate::note!(user_id, flag = flag.column(), value, "account flag set by staff");
    }
    Ok(changed)
}

/// Django's `SphereRole`.
#[derive(Serialize, TS, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
#[ts(export, rename = "TeamRole")]
pub(crate) enum Role {
    Manager,
    Comms,
}

impl Role {
    pub(crate) fn parse(text: &str) -> Option<Self> {
        match text {
            "manager" => Some(Self::Manager),
            "comms" => Some(Self::Comms),
            _ => None,
        }
    }

    pub(crate) const fn as_str(self) -> &'static str {
        match self {
            Self::Manager => "manager",
            Self::Comms => "comms",
        }
    }
}

/// What a membership change found.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Membership {
    NoSphere,
    NoUser,
    Set { user_id: i64 },
}

/// Gives the account `identifier` names `role` in the sphere, or with `None` takes its
/// membership away; one row per person and sphere, as the admin's inline keeps it.
pub(crate) async fn set_sphere_role(
    sphere_id: i64,
    identifier: &str,
    role: Option<Role>,
) -> laravel::Result<Membership> {
    let outcome = write::transaction(async |_| {
        let sphere = db::query!("SELECT COUNT(*) FROM sphere WHERE id = {sphere_id}")
            .scalar::<i64>()
            .await?
            .unwrap_or(0);
        if sphere == 0 {
            return Ok(Membership::NoSphere);
        }
        let Some(user_id) = find_user(identifier).await? else {
            return Ok(Membership::NoUser);
        };
        db::query!("DELETE FROM sphere_managers WHERE sphere_id = {sphere_id} AND user_id = {user_id}")
            .delete()
            .await?;
        if let Some(role) = role {
            let role = role.as_str();
            db::query!(
                "INSERT INTO sphere_managers (sphere_id, user_id, role) VALUES ({sphere_id}, {user_id}, {role})"
            )
            .insert()
            .await?;
        }
        Ok(Membership::Set { user_id })
    })
    .await?;
    if let Membership::Set { user_id } = outcome {
        crate::note!(
            sphere_id,
            user_id,
            role = role.map(Role::as_str),
            "sphere membership set by staff"
        );
    }
    Ok(outcome)
}

/// Django's `EventDeletionRepository.soft_delete_event`, in the caller's transaction: the event
/// is hidden with the sessions still alive, which take its stamp so a restore finds them.
/// Returns whether the sphere has such a live event.
pub(crate) async fn soft_delete_event(
    event_id: i64,
    sphere_id: i64,
    now: &crate::stamp::Stamp,
) -> laravel::Result<bool> {
    let hidden = db::query!(
        "UPDATE event SET deleted_at = {now} WHERE id = {event_id} AND sphere_id = {sphere_id} AND deleted_at IS NULL"
    )
    .update()
    .await?;
    if hidden == 0 {
        return Ok(false);
    }
    db::query!("UPDATE session SET deleted_at = {now} WHERE event_id = {event_id} AND deleted_at IS NULL")
        .update()
        .await?;
    Ok(true)
}

/// Django's `restore_events` admin action over `EventDeletionRepository.restore_event`: a
/// deleted event comes back with the sessions its deletion hid, and its approvals go, so
/// deleting it again takes a fresh vote. Returns whether there was a deleted event to restore.
pub(crate) async fn restore_event(event_id: i64) -> laravel::Result<bool> {
    let restored = write::transaction(async |_| {
        let Some(stamp) = db::query!("SELECT deleted_at FROM event WHERE id = {event_id} AND deleted_at IS NOT NULL")
            .scalar::<crate::stamp::Stamp>()
            .await?
        else {
            return Ok(false);
        };
        db::query!("UPDATE session SET deleted_at = NULL WHERE event_id = {event_id} AND deleted_at = {stamp}")
            .update()
            .await?;
        db::query!("DELETE FROM event_deletion_approval WHERE event_id = {event_id}")
            .delete()
            .await?;
        db::query!("UPDATE event SET deleted_at = NULL WHERE id = {event_id}")
            .update()
            .await?;
        Ok(true)
    })
    .await?;
    if restored {
        crate::note!(event_id, "deleted event restored by staff");
    }
    Ok(restored)
}

/// Django's `NotificationKind` values, any of which the admin's "Send notification" offers.
pub(crate) const NOTIFICATION_KINDS: [&str; 19] = [
    "waitlist_promoted",
    "waitlist_offer",
    "offer_expired",
    "shadowbanned_signup",
    "party_invite",
    "party_enrolled",
    "party_seat_held",
    "printables_ready",
    "email_verification",
    "email_change_requested",
    "email_change_completed",
    "announcement",
    "sphere_event_published",
    "listing_interested",
    "listing_declined",
    "listing_not_chosen",
    "listing_changed",
    "proposal_accepted",
    "event_deletion_requested",
];

/// Django's "Send notification to selected users" over `ring_as_written`: a bell for each named
/// account that exists, with the words as staff wrote them, untranslated. Returns how many rang.
pub(crate) async fn ring_as_written(
    user_ids: &[i64],
    (kind, title, body, url): (&str, &str, &str, &str),
) -> laravel::Result<u64> {
    let ids = crate::dialect::id_list(user_ids);
    let (at, payload) = (stored(laravel::now().timestamp()), crate::dialect::JsonText("{}"));
    let rung = write::transaction(async |_| {
        db::query!(
            "INSERT INTO notification (kind, title, body, url, payload, creation_time, read_at, recipient_id)
             SELECT {kind}, {title}, {body}, {url}, {payload}, {at}, NULL, id
               FROM \"user\" WHERE id IN ({...ids}) ORDER BY id"
        )
        .insert()
        .await
    })
    .await?
    .rows_affected();
    crate::note!(rung, kind, "notification sent by staff");
    Ok(rung)
}
