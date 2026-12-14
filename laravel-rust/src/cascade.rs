//! Deleting a row as Django's admin deletes one: the ORM's `Collector` walks every foreign key
//! that reaches the row, deletes the rows whose key cascades (and theirs in turn), clears the
//! keys set to `SET_NULL`, and refuses while a `PROTECT` key still points at something it would
//! take. `LINKS` is every key of Django's models with its `on_delete`; the two `DO_NOTHING`
//! keys (a chat's party and encounter, kept without a constraint) are left out, as Django
//! leaves them.
//!
//! Every constraint is `DEFERRABLE INITIALLY DEFERRED` on both databases, as Django makes
//! them, so the order of the deletes within the transaction does not matter.

use std::collections::{BTreeMap, BTreeSet};

use laravel::db::{self, sqlx::AssertSqlSafe};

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

type Found = BTreeMap<&'static str, BTreeSet<i64>>;

/// Django's `Collector.collect`: every row the cascade reaches, by table.
async fn collect(table: &'static str, id: i64) -> laravel::Result<Found> {
    let mut found = Found::new();
    let mut pending: Vec<(&'static str, BTreeSet<i64>)> = vec![(table, BTreeSet::from([id]))];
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
            let rows = children(link, &fresh).await?;
            if !rows.is_empty() {
                pending.push((link.table, rows));
            }
        }
    }
    Ok(found)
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

/// What a delete did.
pub(crate) enum Deletion {
    /// Rows deleted, by table.
    Deleted(BTreeMap<&'static str, u64>),
    /// Nothing was deleted: rows of this table are protected from it.
    Protected(&'static str),
}

/// Deletes the row `id` of `table`, which exists, and everything Django's cascade takes with
/// it, in the caller's transaction.
pub(crate) async fn delete(table: &'static str, id: i64) -> laravel::Result<Deletion> {
    let found = collect(table, id).await?;
    if let Some(protecting) = protector(&found).await? {
        return Ok(Deletion::Protected(protecting));
    }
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
    let mut rows = BTreeMap::new();
    for (reached, ids) in &found {
        let deleted = run(format!(
            "DELETE FROM {} WHERE {} IN ({})",
            quoted(reached),
            quoted(primary_key(reached)),
            id_list(ids)
        ))
        .await?;
        rows.insert(*reached, deleted);
    }
    Ok(Deletion::Deleted(rows))
}
