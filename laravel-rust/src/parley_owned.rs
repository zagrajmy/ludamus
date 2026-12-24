//! Django's `ParleyOwnedChatService`: each owner's chat kept in step with who the owner names.
//!
//! The repositories are `links/db/django/parley_owned_chats.py`. A party's chat takes its active members; an encounter's its creator and everyone
//! signed up, and nobody while its sphere has chat off.

use laravel::db;
use laravel::time::Timestamp;

use crate::http::context::stored;
use crate::stamp::Stamp;

/// Django's `PARLEY_PAIR`.
const PAIR: usize = 2;

/// Whose chat it is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Owner {
    Party,
    Encounter,
}

impl Owner {
    const fn kind(self) -> &'static str {
        match self {
            Self::Party => "party",
            Self::Encounter => "encounter",
        }
    }
}

/// Django's `list_candidates`: people who may sign in, by id.
async fn candidates(owner: Owner, owner_id: i64) -> laravel::Result<Vec<(i64, String)>> {
    let rows = match owner {
        Owner::Party => {
            db::query!(
                "SELECT u.id, u.age_band FROM \"user\" u
                  WHERE u.is_active AND u.user_type = 'active'
                    AND u.id IN (SELECT member_id FROM party_membership
                                  WHERE party_id = {owner_id} AND status = 'active')
                  ORDER BY u.id"
            )
            .select_as::<(i64, String)>()
            .await?
        }
        Owner::Encounter => {
            db::query!(
                "SELECT u.id, u.age_band FROM \"user\" u
                  WHERE u.is_active AND u.user_type = 'active'
                    AND EXISTS (SELECT 1 FROM encounter e JOIN sphere s ON s.id = e.sphere_id
                                 WHERE e.id = {owner_id} AND s.parley_enabled)
                    AND (u.id = (SELECT creator_id FROM encounter WHERE id = {owner_id})
                         OR u.id IN (SELECT user_id FROM encounter_rsvp WHERE encounter_id = {owner_id}))
                  ORDER BY u.id"
            )
            .select_as::<(i64, String)>()
            .await?
        }
    };
    Ok(rows)
}

/// Django's `chat_members`: every candidate, of any age; nobody where fewer than two are left,
/// or a pair that could not message each other directly, since theirs would be a direct chat.
fn chat_members(candidates: &[(i64, String)]) -> Vec<i64> {
    let short_pair = candidates.len() == PAIR && candidates.iter().any(|(_, band)| band != "16_plus");
    if candidates.len() < PAIR || short_pair {
        return Vec::new();
    }
    candidates.iter().map(|(user_id, _)| *user_id).collect()
}

/// The owner's chat, made where people are to be in it and the owner still exists.
async fn chat_for(owner: Owner, owner_id: i64, wanted: &[i64], now: &Stamp) -> laravel::Result<Option<i64>> {
    let found = match owner {
        Owner::Party => {
            db::query!("SELECT id FROM parley_conversation WHERE party_id = {owner_id}")
                .scalar::<i64>()
                .await?
        }
        Owner::Encounter => {
            db::query!("SELECT id FROM parley_conversation WHERE encounter_id = {owner_id}")
                .scalar::<i64>()
                .await?
        }
    };
    if found.is_some() || wanted.is_empty() {
        return Ok(found);
    }
    let kind = owner.kind();
    let (party_id, encounter_id) = match owner {
        Owner::Party => (Some(owner_id), None),
        Owner::Encounter => (None, Some(owner_id)),
    };
    let exists = db::query!(
        "SELECT EXISTS (SELECT 1 FROM party WHERE id = {party_id})
             OR EXISTS (SELECT 1 FROM encounter WHERE id = {encounter_id})"
    )
    .scalar::<bool>()
    .await?
    .unwrap_or(false);
    if !exists {
        return Ok(None);
    }
    db::query!(
        "INSERT INTO parley_conversation (kind, title, created_at, pair_key, created_by_id, party_id, encounter_id)
         VALUES ({kind}, '', {now}, NULL, NULL, {party_id}, {encounter_id}) RETURNING id"
    )
    .insert_returning_id()
    .await
}

/// Django's `_replace_members`: the chat's id when who is in it changed.
async fn replace_members(conversation_id: i64, wanted: &[i64], now: &Stamp) -> laravel::Result<bool> {
    let present: Vec<i64> = db::query!(
        "SELECT user_id FROM parley_conversation_member
          WHERE conversation_id = {conversation_id} AND state IN ('active', 'request') ORDER BY user_id"
    )
    .select_as::<(i64,)>()
    .await?
    .into_iter()
    .map(|(user_id,)| user_id)
    .collect();
    let mut sorted = wanted.to_vec();
    sorted.sort_unstable();
    if present == sorted {
        return Ok(false);
    }
    for gone in present.iter().filter(|user_id| !sorted.contains(user_id)) {
        db::query!(
            "UPDATE parley_conversation_member SET state = 'left', updated_at = {now}
              WHERE conversation_id = {conversation_id} AND user_id = {gone}"
        )
        .update()
        .await?;
    }
    for joined in sorted.iter().filter(|user_id| !present.contains(user_id)) {
        db::query!(
            "INSERT INTO parley_conversation_member (state, is_admin, joined_at, updated_at, conversation_id, user_id)
             VALUES ('active', FALSE, {now}, {now}, {conversation_id}, {joined})
             ON CONFLICT (conversation_id, user_id)
             DO UPDATE SET state = 'active', is_admin = FALSE, updated_at = excluded.updated_at"
        )
        .update()
        .await?;
    }
    Ok(true)
}

/// Django's `ParleyOwnedChatService.sync`, in the caller's transaction: the chat's people set,
/// and its member list queued for the Worker where it changed.
///
/// # Errors
///
/// Returns the database's error.
pub async fn sync(owner: Owner, owner_id: i64) -> laravel::Result<()> {
    let now = stored(Timestamp::now());
    // SAFETY: a join and a leave synced at once would each write the list they read, the older
    // one last.
    crate::write::lock_row(owner.kind(), owner_id).await?;
    let members = chat_members(&candidates(owner, owner_id).await?);
    let Some(conversation_id) = chat_for(owner, owner_id, &members, &now).await? else {
        return Ok(());
    };
    if replace_members(conversation_id, &members, &now).await? {
        crate::note!(
            kind = owner.kind(),
            owner_id,
            conversation_id,
            members = members.len(),
            "parley owned chat synced"
        );
        crate::parley_push::sync_conversations(&[conversation_id]).await?;
    }
    Ok(())
}

/// Django's `owner_ids_of`: the parties or encounters whose chats hang on this person.
async fn owners_of(owner: Owner, user_id: i64) -> laravel::Result<Vec<i64>> {
    let rows = match owner {
        Owner::Party => {
            db::query!(
                "SELECT party_id FROM party_membership WHERE member_id = {user_id}
                 UNION
                 SELECT c.party_id FROM parley_conversation_member m
                   JOIN parley_conversation c ON c.id = m.conversation_id
                  WHERE m.user_id = {user_id} AND c.party_id IS NOT NULL
                 ORDER BY 1"
            )
            .select_as::<(i64,)>()
            .await?
        }
        Owner::Encounter => {
            db::query!(
                "SELECT id FROM encounter WHERE creator_id = {user_id}
                 UNION
                 SELECT encounter_id FROM encounter_rsvp WHERE user_id = {user_id}
                 UNION
                 SELECT c.encounter_id FROM parley_conversation_member m
                   JOIN parley_conversation c ON c.id = m.conversation_id
                  WHERE m.user_id = {user_id} AND c.encounter_id IS NOT NULL
                 ORDER BY 1"
            )
            .select_as::<(i64,)>()
            .await?
        }
    };
    Ok(rows.into_iter().map(|(owner_id,)| owner_id).collect())
}

/// Django's `_chats_held_by`: the parties' and encounters' chats that hang on this person, read
/// before deleting them takes their memberships and signups.
///
/// # Errors
///
/// Returns the database's error.
pub(crate) async fn chats_held_by(user_id: i64) -> laravel::Result<Vec<(Owner, i64)>> {
    let mut held = Vec::new();
    for owner in [Owner::Party, Owner::Encounter] {
        held.extend(
            owners_of(owner, user_id)
                .await?
                .into_iter()
                .map(|owner_id| (owner, owner_id)),
        );
    }
    Ok(held)
}

/// Django's `sync_owners_of` for parties, then encounters.
///
/// # Errors
///
/// Returns the database's error.
pub async fn sync_owners_of(user_id: i64) -> laravel::Result<()> {
    for owner in [Owner::Party, Owner::Encounter] {
        for owner_id in owners_of(owner, user_id).await? {
            sync(owner, owner_id).await?;
        }
    }
    Ok(())
}

/// Django's `ParleyRevocationService.sphere_chat_switched`: an encounter's chat holds nobody
/// while its sphere's chat is off, so each encounter with people hears its list again.
///
/// # Errors
///
/// Returns the database's error.
pub async fn sphere_chat_switched(sphere_id: i64) -> laravel::Result<()> {
    let encounters = db::query!(
        "SELECT e.id FROM encounter e
          WHERE e.sphere_id = {sphere_id}
            AND (EXISTS (SELECT 1 FROM encounter_rsvp r WHERE r.encounter_id = e.id)
                 OR EXISTS (SELECT 1 FROM parley_conversation c WHERE c.encounter_id = e.id))
          ORDER BY e.id"
    )
    .select_as::<(i64,)>()
    .await?;
    for (encounter_id,) in encounters {
        sync(Owner::Encounter, encounter_id).await?;
    }
    Ok(())
}
