//! Deleting a row for good. The rows go as Django's admin deletes them: the ORM's `Collector`
//! walks every foreign key that reaches the row, deletes the rows whose key cascades (and
//! theirs in turn), clears the keys set to `SET_NULL`, and refuses while a `PROTECT` key still
//! points at something it would take. `LINKS` is every key of Django's models with its
//! `on_delete`.
//!
//! Beyond Django, which leaves them behind, what the removed rows kept outside the database
//! goes too ([`Leftovers`]): every stored file no surviving row names, and every chat room of
//! a removed sphere, event, session or conversation. That work is a [`Job::Purge`] queued in
//! the delete's own transaction, so a crash after the commit cannot lose it.
//!
//! A chat names its party or encounter with `DO_NOTHING` and no constraint, so Django keeps it
//! past its owner. Here a removed owner's chat is removed with it, unless a report made in it
//! outlives the delete: then the chat stays for the report and only its members go.
//!
//! Every constraint is `DEFERRABLE INITIALLY DEFERRED` on both databases, as Django makes
//! them, so the order of the deletes within the transaction does not matter.

use std::collections::{BTreeMap, BTreeSet};

use laravel::db::{self, sqlx::AssertSqlSafe};
use serde::{Deserialize, Serialize};

use crate::jobs::{self, Job};

#[derive(Clone, Copy, PartialEq, Eq)]
enum OnDelete {
    Cascade,
    SetNull,
    Protect,
}

/// `table.column` points at `parent`'s primary key.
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
    link("agenda_item", "session_id", "session", OnDelete::Cascade),
    link("agenda_item", "space_id", "space", OnDelete::Cascade),
    link("announcement", "sphere_id", "sphere", OnDelete::Cascade),
    link("auth_group_permissions", "group_id", "auth_group", OnDelete::Cascade),
    link(
        "auth_group_permissions",
        "permission_id",
        "auth_permission",
        OnDelete::Cascade,
    ),
    link(
        "auth_permission",
        "content_type_id",
        "django_content_type",
        OnDelete::Cascade,
    ),
    link("case_email", "case_id", "moderation_case", OnDelete::Cascade),
    link("case_email", "sent_by_id", "user", OnDelete::SetNull),
    link("connection", "sphere_id", "sphere", OnDelete::Cascade),
    link("content_change_log", "event_id", "event", OnDelete::Cascade),
    link("content_change_log", "session_id", "session", OnDelete::Cascade),
    link("content_change_log", "user_id", "user", OnDelete::SetNull),
    link("content_notice", "case_id", "moderation_case", OnDelete::SetNull),
    link("content_notice", "reporter_id", "user", OnDelete::SetNull),
    link("content_notice", "sphere_id", "sphere", OnDelete::SetNull),
    link("cover_design", "event_id", "event", OnDelete::Cascade),
    link("cover_design_asset", "design_id", "cover_design", OnDelete::Cascade),
    link("discount", "event_id", "event", OnDelete::Cascade),
    link("discount", "facilitator_id", "facilitator", OnDelete::Cascade),
    link("discount_rule", "event_id", "event", OnDelete::Cascade),
    link(
        "django_admin_log",
        "content_type_id",
        "django_content_type",
        OnDelete::SetNull,
    ),
    link("django_admin_log", "user_id", "user", OnDelete::Cascade),
    link(
        "domain_enrollment_config",
        "enrollment_config_id",
        "enrollment_config",
        OnDelete::Cascade,
    ),
    link("encounter", "creator_id", "user", OnDelete::Cascade),
    link("encounter", "sphere_id", "sphere", OnDelete::Cascade),
    link("encounter_invite_mailing", "creator_id", "user", OnDelete::Cascade),
    link("encounter_invitee", "creator_id", "user", OnDelete::Cascade),
    link("encounter_invitee", "encounter_id", "encounter", OnDelete::SetNull),
    link("encounter_rsvp", "encounter_id", "encounter", OnDelete::Cascade),
    link("encounter_rsvp", "user_id", "user", OnDelete::Cascade),
    link("enrollment_config", "event_id", "event", OnDelete::Cascade),
    link("event", "sphere_id", "sphere", OnDelete::Cascade),
    link("event_ban", "event_id", "event", OnDelete::Cascade),
    link("event_ban", "user_id", "user", OnDelete::Cascade),
    link("event_deletion_approval", "event_id", "event", OnDelete::Cascade),
    link("event_deletion_approval", "user_id", "user", OnDelete::Cascade),
    link("event_integration", "connection_id", "connection", OnDelete::Protect),
    link("event_integration", "event_id", "event", OnDelete::Cascade),
    link("event_map", "event_id", "event", OnDelete::Cascade),
    link("event_map_page", "event_map_id", "event_map", OnDelete::Cascade),
    link("event_map_spaces", "eventmap_id", "event_map", OnDelete::Cascade),
    link("event_map_spaces", "space_id", "space", OnDelete::Cascade),
    link("event_panel_settings", "event_id", "event", OnDelete::Cascade),
    link("event_proposal_settings", "event_id", "event", OnDelete::Cascade),
    link("facilitator", "event_id", "event", OnDelete::Cascade),
    link("facilitator", "guild_id", "guild", OnDelete::SetNull),
    link("facilitator", "organizer_id", "user", OnDelete::SetNull),
    link("facilitator", "user_id", "user", OnDelete::Cascade),
    link("facilitator_change_log", "event_id", "event", OnDelete::Cascade),
    link(
        "facilitator_change_log",
        "facilitator_id",
        "facilitator",
        OnDelete::Cascade,
    ),
    link("facilitator_change_log", "user_id", "user", OnDelete::SetNull),
    link("guild", "sphere_id", "sphere", OnDelete::Cascade),
    link("guild_membership", "guild_id", "guild", OnDelete::Cascade),
    link("guild_membership", "member_id", "user", OnDelete::Cascade),
    link("guild_membership", "sphere_id", "sphere", OnDelete::Cascade),
    link(
        "import_log_entry",
        "integration_id",
        "event_integration",
        OnDelete::Cascade,
    ),
    link("import_log_entry", "session_id", "session", OnDelete::SetNull),
    link("listing", "author_id", "user", OnDelete::Cascade),
    link("listing", "party_id", "party", OnDelete::SetNull),
    link("listing", "sphere_id", "sphere", OnDelete::Cascade),
    link("listing_picked_tags", "listing_id", "listing", OnDelete::Cascade),
    link("listing_picked_tags", "tag_id", "tag", OnDelete::Cascade),
    link("listing_response", "listing_id", "listing", OnDelete::Cascade),
    link("listing_response", "party_id", "party", OnDelete::SetNull),
    link("listing_response", "user_id", "user", OnDelete::Cascade),
    link("moderation_case", "assignee_id", "user", OnDelete::SetNull),
    link("moderation_case", "decided_by_id", "user", OnDelete::SetNull),
    link("moderation_case", "thread_id", "parley_conversation", OnDelete::SetNull),
    link("notification", "recipient_id", "user", OnDelete::Cascade),
    link("notification_subscription", "sphere_id", "sphere", OnDelete::Cascade),
    link("notification_subscription", "user_id", "user", OnDelete::Cascade),
    link("parley_block", "blocked_id", "user", OnDelete::Cascade),
    link("parley_block", "blocker_id", "user", OnDelete::Cascade),
    link("parley_conversation", "created_by_id", "user", OnDelete::SetNull),
    link(
        "parley_conversation_member",
        "conversation_id",
        "parley_conversation",
        OnDelete::Cascade,
    ),
    link("parley_conversation_member", "user_id", "user", OnDelete::Cascade),
    link("parley_mention_mail", "user_id", "user", OnDelete::Cascade),
    link("parley_report", "case_id", "moderation_case", OnDelete::SetNull),
    link(
        "parley_report",
        "conversation_id",
        "parley_conversation",
        OnDelete::Cascade,
    ),
    link("parley_report", "reported_user_id", "user", OnDelete::SetNull),
    link("parley_report", "reporter_id", "user", OnDelete::Cascade),
    link("parley_report", "sphere_id", "sphere", OnDelete::Cascade),
    link("party", "leader_id", "user", OnDelete::Cascade),
    link("party_membership", "member_id", "user", OnDelete::Cascade),
    link("party_membership", "party_id", "party", OnDelete::Cascade),
    link("payout_account", "sphere_id", "sphere", OnDelete::Cascade),
    link("personal_data_field", "event_id", "event", OnDelete::Cascade),
    link(
        "personal_data_field_option",
        "field_id",
        "personal_data_field",
        OnDelete::Cascade,
    ),
    link("personal_data_field_value", "event_id", "event", OnDelete::Cascade),
    link(
        "personal_data_field_value",
        "facilitator_id",
        "facilitator",
        OnDelete::Cascade,
    ),
    link(
        "personal_data_field_value",
        "field_id",
        "personal_data_field",
        OnDelete::Cascade,
    ),
    link("proposal_category", "event_id", "event", OnDelete::Cascade),
    link("schedule_change_log", "acknowledged_by_id", "user", OnDelete::SetNull),
    link("schedule_change_log", "event_id", "event", OnDelete::Cascade),
    link(
        "schedule_change_log",
        "moved_from_id",
        "schedule_change_log",
        OnDelete::SetNull,
    ),
    link("schedule_change_log", "new_space_id", "space", OnDelete::SetNull),
    link("schedule_change_log", "old_space_id", "space", OnDelete::SetNull),
    link("schedule_change_log", "session_id", "session", OnDelete::Cascade),
    link("schedule_change_log", "user_id", "user", OnDelete::SetNull),
    link("session", "category_id", "proposal_category", OnDelete::Cascade),
    link("session", "event_id", "event", OnDelete::Cascade),
    link("session", "presenter_id", "user", OnDelete::Cascade),
    link("session_availability", "session_id", "session", OnDelete::Cascade),
    link("session_bookmark", "session_id", "session", OnDelete::Cascade),
    link("session_bookmark", "user_id", "user", OnDelete::Cascade),
    link(
        "session_facilitators",
        "facilitator_id",
        "facilitator",
        OnDelete::Cascade,
    ),
    link("session_facilitators", "session_id", "session", OnDelete::Cascade),
    link("session_field", "event_id", "event", OnDelete::Cascade),
    link("session_field_option", "field_id", "session_field", OnDelete::Cascade),
    link(
        "session_field_requirement",
        "category_id",
        "proposal_category",
        OnDelete::Cascade,
    ),
    link(
        "session_field_requirement",
        "field_id",
        "session_field",
        OnDelete::Cascade,
    ),
    link("session_field_value", "field_id", "session_field", OnDelete::Cascade),
    link("session_field_value", "session_id", "session", OnDelete::Cascade),
    link("session_participant", "enrolled_by_id", "user", OnDelete::SetNull),
    link("session_participant", "party_id", "party", OnDelete::SetNull),
    link("session_participant", "session_id", "session", OnDelete::Cascade),
    link("session_participant", "user_id", "user", OnDelete::Cascade),
    link("session_time_slots", "session_id", "session", OnDelete::Cascade),
    link("session_time_slots", "timeslot_id", "time_slot", OnDelete::Cascade),
    link("session_tracks", "session_id", "session", OnDelete::Cascade),
    link("session_tracks", "track_id", "track", OnDelete::Cascade),
    link("shadowban", "owner_id", "user", OnDelete::Cascade),
    link("shadowban", "target_id", "user", OnDelete::Cascade),
    link("space", "event_id", "event", OnDelete::Cascade),
    link("space", "parent_id", "space", OnDelete::Cascade),
    link("sphere", "provisioned_by_id", "user", OnDelete::SetNull),
    link("sphere", "site_id", "django_site", OnDelete::Protect),
    link("sphere_invitation", "accepted_by_id", "user", OnDelete::SetNull),
    link("sphere_invitation", "created_by_id", "user", OnDelete::SetNull),
    link("sphere_invitation", "sphere_id", "sphere", OnDelete::Cascade),
    link("sphere_managers", "sphere_id", "sphere", OnDelete::Cascade),
    link("sphere_managers", "user_id", "user", OnDelete::Cascade),
    link("sphere_plan", "sphere_id", "sphere", OnDelete::Cascade),
    link("sphere_subscription", "sphere_id", "sphere", OnDelete::Cascade),
    link("sphere_subscription", "user_id", "user", OnDelete::Cascade),
    link("statement_of_reasons", "case_id", "moderation_case", OnDelete::SetNull),
    link("statement_of_reasons", "user_id", "user", OnDelete::SetNull),
    link("tag", "category_id", "tag_category", OnDelete::Protect),
    link("tag", "parent_id", "tag", OnDelete::Protect),
    link("ticket", "holder_id", "user", OnDelete::SetNull),
    link("ticket", "order_id", "ticket_order", OnDelete::Cascade),
    link("ticket", "ticket_type_id", "ticket_type", OnDelete::Protect),
    link("ticket_order", "buyer_id", "user", OnDelete::SetNull),
    link("ticket_order", "event_id", "event", OnDelete::Protect),
    link("ticket_order_line", "order_id", "ticket_order", OnDelete::Cascade),
    link("ticket_order_line", "ticket_type_id", "ticket_type", OnDelete::Protect),
    link("ticket_type", "event_id", "event", OnDelete::Cascade),
    link("time_slot", "event_id", "event", OnDelete::Cascade),
    link("track", "event_id", "event", OnDelete::Cascade),
    link("track_managers", "track_id", "track", OnDelete::Cascade),
    link("track_managers", "user_id", "user", OnDelete::Cascade),
    link("track_spaces", "space_id", "space", OnDelete::Cascade),
    link("track_spaces", "track_id", "track", OnDelete::Cascade),
    link("user", "manager_id", "user", OnDelete::Cascade),
    link(
        "user_enrollment_config",
        "enrollment_config_id",
        "enrollment_config",
        OnDelete::Cascade,
    ),
    link("user_groups", "group_id", "auth_group", OnDelete::Cascade),
    link("user_groups", "user_id", "user", OnDelete::Cascade),
    link(
        "user_user_permissions",
        "permission_id",
        "auth_permission",
        OnDelete::Cascade,
    ),
    link("user_user_permissions", "user_id", "user", OnDelete::Cascade),
];

/// Django's one-to-one primary keys differ from `id`.
fn primary_key(table: &str) -> &'static str {
    if table == "parley_mention_mail" {
        "user_id"
    } else {
        "id"
    }
}

fn quoted(name: &str) -> String {
    format!("\"{name}\"")
}

fn id_list(ids: &BTreeSet<i64>) -> String {
    ids.iter().map(i64::to_string).collect::<Vec<_>>().join(", ")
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

async fn children(link: &Link, parents: &BTreeSet<i64>) -> laravel::Result<BTreeSet<i64>> {
    ids_in(format!(
        "SELECT {} FROM {} WHERE {} IN ({})",
        quoted(primary_key(link.table)),
        quoted(link.table),
        quoted(link.column),
        id_list(parents)
    ))
    .await
}

pub(crate) type Found = BTreeMap<&'static str, BTreeSet<i64>>;

/// Every column that names a stored file: Django's `FileField`s and `ImageField`s.
const MEDIA: &[(&str, &str)] = &[
    ("cover_design", "preview"),
    ("cover_design_asset", "image"),
    ("encounter", "header_image"),
    ("event", "cover_image"),
    ("event", "logo"),
    ("event_map_page", "image"),
    ("guild", "logo"),
    ("listing", "header_image"),
    ("session", "cover_image"),
    ("sphere", "logo"),
    ("user", "uploaded_avatar"),
];

/// The columns through which a chat names the owner it may outlive.
const CHAT_OWNERS: &[(&str, &str)] = &[("party", "party_id"), ("encounter", "encounter_id")];

/// What removed rows leave outside the database.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Leftovers {
    /// Stored names no surviving row uses.
    pub files: Vec<String>,
    /// Rooms on the chat Worker, by the ids it knows them by.
    pub rooms: Vec<String>,
    /// Spheres whose passes are taken back first, so nobody walks back into a deleted room.
    pub spheres: Vec<i64>,
}

impl Leftovers {
    const fn is_empty(&self) -> bool {
        self.files.is_empty() && self.rooms.is_empty() && self.spheres.is_empty()
    }

    /// Queues the cleanup in the caller's transaction.
    ///
    /// # Errors
    ///
    /// Returns the database's error, which rolls the delete back.
    pub(crate) async fn enqueue(&self) -> laravel::Result<()> {
        if self.is_empty() {
            return Ok(());
        }
        jobs::dispatch(&Job::Purge(self.clone())).await
    }

    /// Removes the files and the rooms. Every step repeats harmlessly, so a failed run is
    /// simply run again.
    ///
    /// # Errors
    ///
    /// Returns why the storage or the Worker did not do its part, so the job runner retries.
    pub(crate) async fn purge(&self, now: laravel::time::Timestamp) -> laravel::Result<()> {
        if !self.files.is_empty() {
            // SAFETY: asked again here, after the commit: a row saved since the delete may name one
            // of these files, and a file a row still names is never removed.
            let named = stored_names(&Found::new()).await?;
            for file in self.files.iter().filter(|file| !named.contains(*file)) {
                crate::uploads::remove(file).await?;
            }
        }
        for sphere_id in &self.spheres {
            crate::parley_push::revoke(*sphere_id, crate::parley_push::REVOKE_EVERYONE, now).await?;
        }
        crate::parley_push::delete_rooms(&self.rooms, now).await?;
        crate::note!(
            files = self.files.len(),
            rooms = self.rooms.len(),
            "deleted rows cleaned up"
        );
        Ok(())
    }
}

async fn texts_in(sql: String) -> laravel::Result<BTreeSet<String>> {
    let rows = db::default_connection()?
        .query(AssertSqlSafe(sql))
        .select_as::<(String,)>()
        .await?;
    Ok(rows.into_iter().map(|(text,)| text).collect())
}

async fn pairs_in(sql: String) -> laravel::Result<Vec<(i64, i64)>> {
    db::default_connection()?
        .query(AssertSqlSafe(sql))
        .select_as::<(i64, i64)>()
        .await
}

/// Every stored name a row outside `removed` uses.
async fn stored_names(removed: &Found) -> laravel::Result<BTreeSet<String>> {
    let mut names = BTreeSet::new();
    for (table, column) in MEDIA {
        let spared = removed.get(table).map_or_else(String::new, |ids| {
            format!(" AND {} NOT IN ({})", quoted(primary_key(table)), id_list(ids))
        });
        names.extend(
            texts_in(format!(
                "SELECT DISTINCT {column} FROM {table} WHERE {column} <> ''{spared}",
                column = quoted(column),
                table = quoted(table)
            ))
            .await?,
        );
    }
    Ok(names)
}

/// What the rows of `found`, still in the database, would leave behind once deleted.
pub(crate) async fn leftovers(found: &Found) -> laravel::Result<Leftovers> {
    let mut files = BTreeSet::new();
    for (table, column) in MEDIA {
        if let Some(ids) = found.get(table) {
            files.extend(
                texts_in(format!(
                    "SELECT DISTINCT {column} FROM {table} WHERE {column} <> '' AND {key} IN ({ids})",
                    column = quoted(column),
                    table = quoted(table),
                    key = quoted(primary_key(table)),
                    ids = id_list(ids)
                ))
                .await?,
            );
        }
    }
    if !files.is_empty() {
        let kept = stored_names(found).await?;
        files.retain(|file| !kept.contains(file));
    }
    let mut rooms = BTreeSet::new();
    let mut spheres: BTreeSet<i64> = found.get("sphere").cloned().unwrap_or_default();
    rooms.extend(spheres.iter().map(|sphere| format!("organizers:{sphere}")));
    if let Some(events) = found.get("event") {
        let placed = pairs_in(format!(
            "SELECT id, sphere_id FROM event WHERE id IN ({})",
            id_list(events)
        ))
        .await?;
        for (event, sphere) in placed {
            rooms.insert(format!("event:{sphere}:{event}"));
            spheres.insert(sphere);
        }
    }
    if let Some(sessions) = found.get("session") {
        let placed = pairs_in(format!(
            "SELECT s.id, e.sphere_id FROM session s JOIN event e ON e.id = s.event_id WHERE s.id IN ({})",
            id_list(sessions)
        ))
        .await?;
        for (session, sphere) in placed {
            rooms.insert(format!("session:{sphere}:{session}"));
            spheres.insert(sphere);
        }
    }
    if let Some(chats) = found.get("parley_conversation") {
        rooms.extend(chats.iter().map(|chat| format!("conversation:{chat}")));
    }
    Ok(Leftovers {
        files: files.into_iter().collect(),
        rooms: rooms.into_iter().collect(),
        spheres: spheres.into_iter().collect(),
    })
}

/// Django's `Collector.collect` from `pending`: every row the cascade reaches, by table.
async fn walk(found: &mut Found, mut pending: Vec<(&'static str, BTreeSet<i64>)>) -> laravel::Result<()> {
    while let Some((parent, ids)) = pending.pop() {
        if ids.is_empty() {
            continue;
        }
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
            let rows = children(link, &fresh).await?;
            if !rows.is_empty() {
                pending.push((link.table, rows));
            }
        }
    }
    Ok(())
}

/// Every row the delete of the row `id` of `table` takes, by table.
pub(crate) async fn collect(table: &'static str, id: i64) -> laravel::Result<Found> {
    let mut found = Found::new();
    walk(&mut found, vec![(table, BTreeSet::from([id]))]).await?;
    Ok(found)
}

/// Clears every `SET_NULL` key that points at a row of `found`.
pub(crate) async fn unlink(found: &Found) -> laravel::Result<()> {
    for link in LINKS.iter().filter(|link| link.on_delete == OnDelete::SetNull) {
        if let Some(ids) = found.get(link.parent) {
            run(format!(
                "UPDATE {} SET {} = NULL WHERE {} IN ({})",
                quoted(link.table),
                quoted(link.column),
                quoted(link.column),
                id_list(ids)
            ))
            .await?;
        }
    }
    Ok(())
}

/// Deletes the rows of `found`; returns how many went, by table.
pub(crate) async fn remove(found: &Found) -> laravel::Result<BTreeMap<&'static str, u64>> {
    let mut rows = BTreeMap::new();
    for (reached, ids) in found {
        if ids.is_empty() {
            continue;
        }
        let deleted = run(format!(
            "DELETE FROM {} WHERE {} IN ({})",
            quoted(reached),
            quoted(primary_key(reached)),
            id_list(ids)
        ))
        .await?;
        rows.insert(*reached, deleted);
    }
    Ok(rows)
}

/// The chats of the owners in `found`, which Django leaves behind: first those no surviving
/// report was made in, to be deleted, then the rest, to be emptied and kept for their reports.
pub(crate) async fn orphaned_chats(found: &Found) -> laravel::Result<(BTreeSet<i64>, BTreeSet<i64>)> {
    let mut chats = BTreeSet::new();
    for (owner, column) in CHAT_OWNERS {
        if let Some(owners) = found.get(owner).filter(|owners| !owners.is_empty()) {
            chats.extend(
                ids_in(format!(
                    "SELECT id FROM parley_conversation WHERE {column} IN ({})",
                    id_list(owners)
                ))
                .await?,
            );
        }
    }
    let (mut taken, mut emptied) = (BTreeSet::new(), BTreeSet::new());
    for chat in chats {
        let reports = ids_in(format!("SELECT id FROM parley_report WHERE conversation_id = {chat}")).await?;
        let going = found.get("parley_report");
        if reports
            .iter()
            .all(|report| going.is_some_and(|going| going.contains(report)))
        {
            taken.insert(chat);
        } else {
            emptied.insert(chat);
        }
    }
    Ok((taken, emptied))
}

/// The orphaned chats to delete join the walk; those to empty are returned.
async fn take_chats(found: &mut Found) -> laravel::Result<BTreeSet<i64>> {
    let (taken, emptied) = orphaned_chats(found).await?;
    walk(found, vec![("parley_conversation", taken)]).await?;
    Ok(emptied)
}

/// Takes everyone out of chats that are kept for the reports made in them.
pub(crate) async fn empty_chats(chats: BTreeSet<i64>) -> laravel::Result<()> {
    if chats.is_empty() {
        return Ok(());
    }
    run(format!(
        "DELETE FROM parley_conversation_member WHERE conversation_id IN ({})",
        id_list(&chats)
    ))
    .await?;
    let kept: Vec<i64> = chats.into_iter().collect();
    crate::parley_push::sync_conversations(&kept).await
}

/// The first table that holds a `PROTECT`ed row the delete would orphan: Django's
/// `ProtectedError`, which stands unless the cascade takes that row too.
async fn protector(found: &Found) -> laravel::Result<Option<&'static str>> {
    for link in LINKS.iter().filter(|link| link.on_delete == OnDelete::Protect) {
        let Some(parents) = found.get(link.parent) else {
            continue;
        };
        let holding = children(link, parents).await?;
        let taken = found.get(link.table);
        if holding.iter().any(|id| taken.is_none_or(|taken| !taken.contains(id))) {
            return Ok(Some(link.table));
        }
    }
    Ok(None)
}

/// What deleting one row would do, read without changing anything.
pub(crate) struct Plan {
    found: Found,
    /// Chats kept for the reports made in them; their members go.
    emptied: BTreeSet<i64>,
    /// The table whose rows refuse the delete, when any does.
    pub(crate) protected_by: Option<&'static str>,
    pub(crate) leftovers: Leftovers,
}

impl Plan {
    /// Rows the delete would take, by table.
    pub(crate) fn rows(&self) -> BTreeMap<&'static str, usize> {
        self.found
            .iter()
            .filter(|(_, ids)| !ids.is_empty())
            .map(|(table, ids)| (*table, ids.len()))
            .collect()
    }
}

/// Plans the delete of the row `id` of `table`, which exists.
pub(crate) async fn plan(table: &'static str, id: i64) -> laravel::Result<Plan> {
    let mut found = collect(table, id).await?;
    let emptied = take_chats(&mut found).await?;
    Ok(Plan {
        protected_by: protector(&found).await?,
        leftovers: leftovers(&found).await?,
        found,
        emptied,
    })
}

/// What a delete did.
pub(crate) enum Deletion {
    /// Rows deleted, by table, and what was queued for removal outside the database.
    Deleted(BTreeMap<&'static str, u64>, Leftovers),
    /// Nothing was deleted: rows of this table are protected from it.
    Protected(&'static str),
}

/// Deletes the row `id` of `table`, which exists, everything Django's cascade takes with it
/// and the chats of the owners it takes, in the caller's transaction, and queues the removal
/// of what they leave outside the database.
pub(crate) async fn delete(table: &'static str, id: i64) -> laravel::Result<Deletion> {
    let Plan {
        found,
        emptied,
        protected_by,
        leftovers,
    } = plan(table, id).await?;
    if let Some(protecting) = protected_by {
        return Ok(Deletion::Protected(protecting));
    }
    unlink(&found).await?;
    empty_chats(emptied).await?;
    let rows = remove(&found).await?;
    leftovers.enqueue().await?;
    Ok(Deletion::Deleted(rows, leftovers))
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use super::LINKS;

    const SCHEMA: &str = include_str!("../database/schema/django-baseline.sqlite.sql");

    /// Every `(table, column, parent)` the schema declares as a foreign key.
    fn foreign_keys() -> BTreeSet<(&'static str, &'static str, &'static str)> {
        let mut keys = BTreeSet::new();
        for (declaration, _) in SCHEMA
            .split("CREATE TABLE \"")
            .skip(1)
            .filter_map(|rest| rest.split_once(");"))
        {
            let Some((table, columns)) = declaration.split_once('"') else {
                continue;
            };
            for column in columns.split(", ") {
                if let Some((column, reference)) = column.split_once("REFERENCES \"")
                    && let Some(name) = column.split('"').nth(1)
                    && let Some((parent, _)) = reference.split_once('"')
                {
                    keys.insert((table, name, parent));
                }
            }
        }
        keys
    }

    #[test]
    fn every_foreign_key_of_the_schema_is_followed() {
        let followed: BTreeSet<_> = LINKS
            .iter()
            .map(|link| (link.table, link.column, link.parent))
            .collect();
        let keys = foreign_keys();
        assert_eq!(
            keys.symmetric_difference(&followed).collect::<Vec<_>>(),
            Vec::<&_>::new()
        );
    }
}
