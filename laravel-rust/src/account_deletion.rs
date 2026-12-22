//! Deleting an account as Django's admin deletes a `User`: the ORM's `Collector` walks every
//! foreign key that reaches the account, deletes the rows whose key cascades (and theirs in
//! turn), and clears the keys set to `SET_NULL`. `cascade::LINKS` is that graph. Two keys are
//! left out because Django leaves them too: a party's and an encounter's chat name their owner
//! with `DO_NOTHING` and no constraint, and the owner's chat is synced afterwards instead, as
//! `UserAdmin.delete_model` does.
//!
//! Beyond Django, the account's passes to the chat are taken back and its sign-in sessions end,
//! in the same transaction, and what its rows kept outside the database (an avatar, a header
//! or cover image, a session's chat room) is removed by the job `cascade::Leftovers` queues.
//! The chat of a party or an encounter that goes with the account goes too, rows and room, as
//! `cascade::delete` takes the chat of any owner it removes.

use std::collections::{BTreeMap, BTreeSet};

use crate::cascade::{self, Deletion};
use crate::django_session;
use crate::parley_owned::{self, Owner};

/// What a deletion took away.
pub(crate) struct Deleted {
    /// The accounts deleted: the one named, then those it managed.
    pub(crate) user_ids: Vec<i64>,
    /// Rows deleted, by table.
    pub(crate) rows: BTreeMap<&'static str, u64>,
    /// What was queued for removal outside the database.
    pub(crate) leftovers: cascade::Leftovers,
}

/// What deleting the account `user_id`, which exists, would take: rows by table, and what
/// they keep outside the database.
pub(crate) async fn preview(user_id: i64) -> laravel::Result<(BTreeMap<&'static str, usize>, cascade::Leftovers)> {
    let found = cascade::collect("user", user_id).await?;
    let mut leftovers = cascade::leftovers(&found).await?;
    let (taken, _) = cascade::orphaned_chats(&found).await?;
    for chat in taken {
        let plan = cascade::plan("parley_conversation", chat).await?;
        leftovers.rooms.extend(plan.leftovers.rooms);
    }
    Ok((
        found.into_iter().map(|(table, ids)| (table, ids.len())).collect(),
        leftovers,
    ))
}

/// Django's `User.delete()` in the caller's transaction: the account `user_id`, which exists,
/// and every row that cascades from it.
pub(crate) async fn cascade(user_id: i64) -> laravel::Result<Deleted> {
    let found = cascade::collect("user", user_id).await?;
    // NOTE: read while the rows still say which files and rooms are theirs.
    let mut leftovers = cascade::leftovers(&found).await?;
    // NOTE: Django keeps the chat of a party or an encounter past its owner. Here a hard delete
    // leaves no chat room behind, so these go as `cascade::delete` takes them.
    let (taken, emptied) = cascade::orphaned_chats(&found).await?;
    let users = found.get("user").cloned().unwrap_or_default();
    // NOTE: read before the cascade takes their memberships and signups, as Django's
    // `_chats_held_by` does.
    let mut owners: BTreeSet<(u8, i64)> = BTreeSet::new();
    for &user in &users {
        crate::parley_push::revoke_user(user).await?;
        for (owner, owner_id) in parley_owned::chats_held_by(user).await? {
            owners.insert((u8::from(owner == Owner::Encounter), owner_id));
        }
    }
    let ended = django_session::flush_users(&users).await?;
    cascade::unlink(&found).await?;
    let mut rows = cascade::remove(&found).await?;
    rows.insert("django_session", ended);
    for (kind, owner_id) in owners {
        let owner = if kind == 0 { Owner::Party } else { Owner::Encounter };
        parley_owned::sync(owner, owner_id).await?;
    }
    let mut user_ids = vec![user_id];
    user_ids.extend(users.iter().copied().filter(|&id| id != user_id));
    leftovers.enqueue().await?;
    cascade::empty_chats(emptied).await?;
    for chat in taken {
        match cascade::delete("parley_conversation", chat).await? {
            Deletion::Deleted(gone, left) => {
                for (table, count) in gone {
                    let total: &mut u64 = rows.entry(table).or_default();
                    *total = total.saturating_add(count);
                }
                leftovers.rooms.extend(left.rooms);
            }
            Deletion::Protected(table) => {
                return Err(laravel::Error::msg(format!(
                    "chat {chat} of a deleted owner is protected by {table}"
                )));
            }
        }
    }
    tracing::info!(user_id, accounts = user_ids.len(), "account deleted");
    Ok(Deleted {
        user_ids,
        rows,
        leftovers,
    })
}
