//! Deleting an account as Django's admin deletes a `User`: the ORM's `Collector` walks every
//! foreign key that reaches the account, deletes the rows whose key cascades (and theirs in
//! turn), and clears the keys set to `SET_NULL`. `LINKS` is that graph, read from Django's
//! models (`scripts/parity.mjs` lists any key Django has and this table lacks). Two keys are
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

use laravel::db::{self, sqlx::AssertSqlSafe};

use crate::cascade::Deletion;
use crate::django_session;
use crate::parley_owned::{self, Owner};

#[derive(Clone, Copy, PartialEq, Eq)]
enum OnDelete {
    Cascade,
    SetNull,
}

/// `table.column` points at `parent.id`.
struct Link {
    table: &'static str,
    column: &'static str,
    parent: &'static str,
    on_delete: OnDelete,
}

const fn link(table: &'static str, column: &'static str, parent: &'static str, on_delete: OnDelete) -> Link {
    Link {
        table,
        column,
        parent,
        on_delete,
    }
}

const LINKS: &[Link] = &[
    link("case_email", "sent_by_id", "user", OnDelete::SetNull),
    link("content_change_log", "user_id", "user", OnDelete::SetNull),
    link("content_notice", "reporter_id", "user", OnDelete::SetNull),
    link("django_admin_log", "user_id", "user", OnDelete::Cascade),
    link("encounter", "creator_id", "user", OnDelete::Cascade),
    link("encounter_invite_mailing", "creator_id", "user", OnDelete::Cascade),
    link("encounter_invitee", "creator_id", "user", OnDelete::Cascade),
    link("encounter_rsvp", "user_id", "user", OnDelete::Cascade),
    link("event_ban", "user_id", "user", OnDelete::Cascade),
    link("event_deletion_approval", "user_id", "user", OnDelete::Cascade),
    link("facilitator", "organizer_id", "user", OnDelete::SetNull),
    link("facilitator", "user_id", "user", OnDelete::Cascade),
    link("facilitator_change_log", "user_id", "user", OnDelete::SetNull),
    link("guild_membership", "member_id", "user", OnDelete::Cascade),
    link("listing", "author_id", "user", OnDelete::Cascade),
    link("listing_response", "user_id", "user", OnDelete::Cascade),
    link("moderation_case", "assignee_id", "user", OnDelete::SetNull),
    link("moderation_case", "decided_by_id", "user", OnDelete::SetNull),
    link("notification", "recipient_id", "user", OnDelete::Cascade),
    link("notification_subscription", "user_id", "user", OnDelete::Cascade),
    link("parley_block", "blocked_id", "user", OnDelete::Cascade),
    link("parley_block", "blocker_id", "user", OnDelete::Cascade),
    link("parley_conversation", "created_by_id", "user", OnDelete::SetNull),
    link("parley_conversation_member", "user_id", "user", OnDelete::Cascade),
    link("parley_mention_mail", "user_id", "user", OnDelete::Cascade),
    link("parley_report", "reported_user_id", "user", OnDelete::SetNull),
    link("parley_report", "reporter_id", "user", OnDelete::Cascade),
    link("party", "leader_id", "user", OnDelete::Cascade),
    link("party_membership", "member_id", "user", OnDelete::Cascade),
    link("schedule_change_log", "acknowledged_by_id", "user", OnDelete::SetNull),
    link("schedule_change_log", "user_id", "user", OnDelete::SetNull),
    link("session", "presenter_id", "user", OnDelete::Cascade),
    link("session_bookmark", "user_id", "user", OnDelete::Cascade),
    link("session_participant", "enrolled_by_id", "user", OnDelete::SetNull),
    link("session_participant", "user_id", "user", OnDelete::Cascade),
    link("shadowban", "owner_id", "user", OnDelete::Cascade),
    link("shadowban", "target_id", "user", OnDelete::Cascade),
    link("sphere_invitation", "accepted_by_id", "user", OnDelete::SetNull),
    link("sphere_invitation", "created_by_id", "user", OnDelete::SetNull),
    link("sphere_managers", "user_id", "user", OnDelete::Cascade),
    link("sphere_subscription", "user_id", "user", OnDelete::Cascade),
    link("statement_of_reasons", "user_id", "user", OnDelete::SetNull),
    link("ticket", "holder_id", "user", OnDelete::SetNull),
    link("ticket_order", "buyer_id", "user", OnDelete::SetNull),
    link("track_managers", "user_id", "user", OnDelete::Cascade),
    link("user", "manager_id", "user", OnDelete::Cascade),
    link("user_groups", "user_id", "user", OnDelete::Cascade),
    link("user_user_permissions", "user_id", "user", OnDelete::Cascade),
    link("encounter_invitee", "encounter_id", "encounter", OnDelete::SetNull),
    link("encounter_rsvp", "encounter_id", "encounter", OnDelete::Cascade),
    link("discount", "facilitator_id", "facilitator", OnDelete::Cascade),
    link(
        "facilitator_change_log",
        "facilitator_id",
        "facilitator",
        OnDelete::Cascade,
    ),
    link(
        "personal_data_field_value",
        "facilitator_id",
        "facilitator",
        OnDelete::Cascade,
    ),
    link(
        "session_facilitators",
        "facilitator_id",
        "facilitator",
        OnDelete::Cascade,
    ),
    link("listing_picked_tags", "listing_id", "listing", OnDelete::Cascade),
    link("listing_response", "listing_id", "listing", OnDelete::Cascade),
    link("listing", "party_id", "party", OnDelete::SetNull),
    link("listing_response", "party_id", "party", OnDelete::SetNull),
    link("party_membership", "party_id", "party", OnDelete::Cascade),
    link("session_participant", "party_id", "party", OnDelete::SetNull),
    link(
        "schedule_change_log",
        "moved_from_id",
        "schedule_change_log",
        OnDelete::SetNull,
    ),
    link("agenda_item", "session_id", "session", OnDelete::Cascade),
    link("content_change_log", "session_id", "session", OnDelete::Cascade),
    link("import_log_entry", "session_id", "session", OnDelete::SetNull),
    link("schedule_change_log", "session_id", "session", OnDelete::Cascade),
    link("session_availability", "session_id", "session", OnDelete::Cascade),
    link("session_bookmark", "session_id", "session", OnDelete::Cascade),
    link("session_facilitators", "session_id", "session", OnDelete::Cascade),
    link("session_field_value", "session_id", "session", OnDelete::Cascade),
    link("session_participant", "session_id", "session", OnDelete::Cascade),
    link("session_time_slots", "session_id", "session", OnDelete::Cascade),
    link("session_tracks", "session_id", "session", OnDelete::Cascade),
];

/// The primary key of a table the walk reaches; Django's one-to-one primary keys differ.
fn primary_key(table: &str) -> &'static str {
    if table == "parley_mention_mail" {
        "user_id"
    } else {
        "id"
    }
}

fn quoted(table: &str) -> String {
    format!("\"{table}\"")
}

fn id_list(ids: &BTreeSet<i64>) -> String {
    ids.iter().map(i64::to_string).collect::<Vec<_>>().join(", ")
}

/// How far below the account a table sits on its longest cascading path, so that a table is
/// emptied only after every table whose rows point at it.
fn depth(table: &str) -> usize {
    if table == "user" {
        return 0;
    }
    LINKS
        .iter()
        .filter(|link| link.on_delete == OnDelete::Cascade && link.table == table && link.parent != table)
        .map(|link| depth(link.parent).saturating_add(1))
        .max()
        .unwrap_or(0)
}

async fn ids_in(sql: String) -> laravel::Result<BTreeSet<i64>> {
    let rows = db::default_connection()?
        .query(AssertSqlSafe(sql))
        .select_as::<(i64,)>()
        .await?;
    Ok(rows.into_iter().map(|(id,)| id).collect())
}

async fn run(sql: String) -> laravel::Result<u64> {
    db::default_connection()?.query(AssertSqlSafe(sql)).update().await
}

/// Django's `Collector.collect`: every row the cascade reaches, by table.
async fn collect(user_id: i64) -> laravel::Result<BTreeMap<&'static str, BTreeSet<i64>>> {
    let mut found: BTreeMap<&'static str, BTreeSet<i64>> = BTreeMap::new();
    let mut pending: Vec<(&'static str, BTreeSet<i64>)> = vec![("user", BTreeSet::from([user_id]))];
    while let Some((parent, ids)) = pending.pop() {
        let known = found.entry(parent).or_default();
        let fresh: BTreeSet<i64> = ids.difference(known).copied().collect();
        if fresh.is_empty() {
            continue;
        }
        known.extend(fresh.iter().copied());
        for link in LINKS
            .iter()
            .filter(|link| link.parent == parent && link.on_delete == OnDelete::Cascade)
        {
            let children = ids_in(format!(
                "SELECT {} FROM {} WHERE {} IN ({})",
                primary_key(link.table),
                quoted(link.table),
                link.column,
                id_list(&fresh)
            ))
            .await?;
            if !children.is_empty() {
                pending.push((link.table, children));
            }
        }
    }
    Ok(found)
}

/// What a deletion took away.
pub(crate) struct Deleted {
    /// The accounts deleted: the one named, then those it managed.
    pub(crate) user_ids: Vec<i64>,
    /// Rows deleted, by table.
    pub(crate) rows: BTreeMap<&'static str, u64>,
    /// What was queued for removal outside the database.
    pub(crate) leftovers: crate::cascade::Leftovers,
}

/// What deleting the account `user_id`, which exists, would take: rows by table, and what
/// they keep outside the database.
pub(crate) async fn preview(
    user_id: i64,
) -> laravel::Result<(BTreeMap<&'static str, usize>, crate::cascade::Leftovers)> {
    let found = collect(user_id).await?;
    let mut leftovers = crate::cascade::leftovers(&found).await?;
    let (taken, _) = crate::cascade::orphaned_chats(&found).await?;
    for chat in taken {
        let plan = crate::cascade::plan("parley_conversation", chat).await?;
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
    let found = collect(user_id).await?;
    // NOTE: read while the rows still say which files and rooms are theirs.
    let mut leftovers = crate::cascade::leftovers(&found).await?;
    // NOTE: Django keeps the chat of a party or an encounter past its owner. Here a hard delete
    // leaves no chat room behind, so these go as `cascade::delete` takes them.
    let (taken, emptied) = crate::cascade::orphaned_chats(&found).await?;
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
    for link in LINKS.iter().filter(|link| link.on_delete == OnDelete::SetNull) {
        if let Some(ids) = found.get(link.parent) {
            run(format!(
                "UPDATE {} SET {} = NULL WHERE {} IN ({})",
                quoted(link.table),
                link.column,
                link.column,
                id_list(ids)
            ))
            .await?;
        }
    }
    let mut tables: Vec<&'static str> = found.keys().copied().collect();
    tables.sort_by_key(|table| std::cmp::Reverse(depth(table)));
    let mut rows = BTreeMap::new();
    for table in tables {
        let ids = found.get(table).cloned().unwrap_or_default();
        let deleted = run(format!(
            "DELETE FROM {} WHERE {} IN ({})",
            quoted(table),
            primary_key(table),
            id_list(&ids)
        ))
        .await?;
        rows.insert(table, deleted);
    }
    rows.insert("django_session", ended);
    for (kind, owner_id) in owners {
        let owner = if kind == 0 { Owner::Party } else { Owner::Encounter };
        parley_owned::sync(owner, owner_id).await?;
    }
    let mut user_ids = vec![user_id];
    user_ids.extend(users.iter().copied().filter(|&id| id != user_id));
    leftovers.enqueue().await?;
    crate::cascade::empty_chats(emptied).await?;
    for chat in taken {
        match crate::cascade::delete("parley_conversation", chat).await? {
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
