//! Pushes to the chat Worker: Django's `ParleyWorkerClient` (`links/parley_worker.py`) with the
//! `JwtSigner` (`links/encryption.py`) that signs what it sends.
//!
//! Revocations are pushed: a sphere's chat switched off, or an account disabled, takes back the
//! passes already issued. A conversation's member list goes when it changes. The same key signs
//! the pass `/parley/bootstrap/` hands out.

use base64::Engine;
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use laravel::config::Section;
use laravel::db;
use laravel::http::client;
use laravel::time::{Timestamp, ToSpan};
use ring::rand::{SecureRandom, SystemRandom};
use ring::signature::{RSA_PKCS1_SHA256, RsaKeyPair};
use serde::Serialize;

use crate::jobs::{self, Job};

/// Django's `REVOKE_EVERYONE`: the revocation's subject when every pass on the sphere goes.
pub const REVOKE_EVERYONE: &str = "*";
/// Django's `PARLEY_TOKEN_LIFETIME`: a pass lives this long, so a revocation need not outlive it.
const TOKEN_LIFETIME_SECONDS: i64 = 12 * 60 * 60;
/// Django's `_TIMEOUT_SECONDS`.
const TIMEOUT_SECONDS: i64 = 10;
/// Django's `token_urlsafe(18)`.
const JTI_BYTES: usize = 18;

/// Django's `PARLEY_AGENT_HOST` and `PARLEY_SIGNING_PRIVATE_KEY`.
#[derive(Clone, Section)]
pub(crate) struct ParleyWorker {
    #[env("PARLEY_AGENT_HOST")]
    pub(crate) agent_host: String,
    #[env("PARLEY_SIGNING_PRIVATE_KEY")]
    pub(crate) signing_private_key: String,
    // Django's `PARLEY_MENTIONS_SECRET`: the Worker signs unread mentions with it.
    #[env("PARLEY_MENTIONS_SECRET")]
    pub(crate) mentions_secret: String,
}

/// Django's `ParleyRevocationClaims`, in its field order and by its aliases.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RevocationClaims<'a> {
    iss: &'a str,
    aud: &'a str,
    sphere: String,
    sub: &'a str,
    revoked_before: i64,
    iat: i64,
    exp: i64,
    jti: String,
}

/// Why a push was not sent, for the log line Django writes as "parley not configured".
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Unconfigured {
    NoAgentHost,
    NoSigningKey,
}

impl Unconfigured {
    const fn reason(self) -> &'static str {
        match self {
            Self::NoAgentHost => "PARLEY_AGENT_HOST is not set",
            Self::NoSigningKey => "PARLEY_SIGNING_PRIVATE_KEY is not set",
        }
    }
}

/// Django's `is_local`: the Worker on this machine speaks plain HTTP.
fn is_local(agent_host: &str) -> bool {
    let hostname = agent_host.strip_prefix('[').map_or_else(
        || agent_host.split(':').next().unwrap_or_default(),
        |bracketed| bracketed.split(']').next().unwrap_or_default(),
    );
    matches!(hostname, "localhost" | "127.0.0.1" | "::1") || hostname.ends_with(".localhost")
}

fn base_url(agent_host: &str) -> String {
    let scheme = if is_local(agent_host) { "http" } else { "https" };
    format!("{scheme}://{agent_host}")
}

/// `JwtSigner.__init__`: the setting may carry its line breaks escaped. Django's
/// `load_pem_private_key` takes a PKCS#8 key and a PKCS#1 one, whose PEM label names RSA.
pub(crate) fn load_key(pem: &str) -> laravel::Result<RsaKeyPair> {
    let pem = pem.replace("\\n", "\n");
    let pkcs1 = pem.lines().next().is_some_and(|label| label.contains("RSA"));
    let body: String = pem
        .lines()
        .filter(|line| !line.starts_with("-----"))
        .flat_map(|line| line.trim().chars())
        .collect();
    let der = STANDARD
        .decode(body)
        .map_err(|error| laravel::Error::msg(format!("Parley signing key is not PEM: {error}")))?;
    let loaded = if pkcs1 {
        RsaKeyPair::from_der(&der)
    } else {
        RsaKeyPair::from_pkcs8(&der)
    };
    loaded.map_err(|error| laravel::Error::msg(format!("Parley signing key must be an RSA private key: {error}")))
}

/// `JwtSigner.sign`: RS256 over Django's own header bytes.
fn sign(key: &RsaKeyPair, claims: &impl Serialize) -> laravel::Result<String> {
    let header = URL_SAFE_NO_PAD.encode(br#"{"alg": "RS256", "typ": "JWT"}"#);
    let payload =
        URL_SAFE_NO_PAD.encode(serde_json::to_vec(claims).map_err(|error| laravel::Error::msg(error.to_string()))?);
    let unsigned = format!("{header}.{payload}");
    let mut signature = vec![0; key.public().modulus_len()];
    key.sign(
        &RSA_PKCS1_SHA256,
        &SystemRandom::new(),
        unsigned.as_bytes(),
        &mut signature,
    )
    .map_err(|error| laravel::Error::msg(format!("RSA signing failed: {error}")))?;
    Ok(format!("{unsigned}.{}", URL_SAFE_NO_PAD.encode(signature)))
}

/// Django's `JwtSigner` with the Worker's address: what signs a pass, where the chat is set up.
pub(crate) struct Signer {
    key: RsaKeyPair,
    pub(crate) agent_host: String,
}

impl Signer {
    /// Django's `JwtSigner(settings.PARLEY_SIGNING_PRIVATE_KEY)` beside `PARLEY_AGENT_HOST`. No
    /// Worker is an empty host, as Django hands it out.
    ///
    /// # Errors
    ///
    /// Returns why the key does not load, a missing one included, as Django's signer raises.
    pub(crate) fn load() -> laravel::Result<Self> {
        let settings = laravel::config().section::<ParleyWorker>().clone();
        Ok(Self {
            key: load_key(&settings.signing_private_key)?,
            // NOTE: Django's settings name a deployment's Worker `parley.<ROOT_DOMAIN>` when unset.
            agent_host: crate::deployment::parley_agent_host(&crate::deployment::settings())
                .unwrap_or_default()
                .trim()
                .to_owned(),
        })
    }

    /// # Errors
    ///
    /// Returns why the claims could not be signed.
    pub(crate) fn sign(&self, claims: &impl Serialize) -> laravel::Result<String> {
        sign(&self.key, claims)
    }
}

/// Django's `token_urlsafe(18)`, a token's own id.
///
/// # Errors
///
/// Returns why no randomness was had.
pub(crate) fn jti() -> laravel::Result<String> {
    let mut bytes = [0; JTI_BYTES];
    SystemRandom::new()
        .fill(&mut bytes)
        .map_err(|error| laravel::Error::msg(format!("no randomness for the token id: {error}")))?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

/// The Worker's address and the key, or why there is none.
fn configured() -> Result<ParleyWorker, Unconfigured> {
    let mut settings = laravel::config().section::<ParleyWorker>().clone();
    settings.agent_host =
        crate::deployment::parley_agent_host(&crate::deployment::settings()).ok_or(Unconfigured::NoAgentHost)?;
    if settings.signing_private_key.trim().is_empty() {
        return Err(Unconfigured::NoSigningKey);
    }
    Ok(settings)
}

/// Django's `deliver_revocations` for one sphere: a signed revocation posted to `/revoke`.
/// Unconfigured, it is skipped with the reason logged, as Django's
/// `DisabledParleyRevocationOutbox` drops it.
///
/// # Errors
///
/// Returns why the Worker could not be told, so the job runner retries.
pub async fn revoke(sphere_id: i64, subject: &str, now: Timestamp) -> laravel::Result<bool> {
    let settings = match configured() {
        Ok(settings) => settings,
        Err(missing) => {
            crate::note!(
                sphere_id,
                subject,
                reason = missing.reason(),
                "parley revocation skipped"
            );
            return Ok(false);
        }
    };
    let key = load_key(&settings.signing_private_key)?;
    let cutoff = now.as_second();
    let claims = RevocationClaims {
        iss: "ludamus",
        aud: "parley-revocation",
        sphere: sphere_id.to_string(),
        sub: subject,
        revoked_before: cutoff,
        iat: cutoff,
        exp: cutoff.saturating_add(TOKEN_LIFETIME_SECONDS),
        jti: jti()?,
    };
    let token = sign(&key, &claims)?;
    let answer = client::post(format!("{}/revoke", base_url(settings.agent_host.trim())))
        .timeout(TIMEOUT_SECONDS.seconds())
        .json(serde_json::json!({ "token": token }))
        .await?;
    if !answer.successful() {
        return Err(laravel::Error::msg(format!(
            "the chat Worker refused the revocation: {}",
            answer.status().as_u16()
        )));
    }
    Ok(true)
}

/// Django's `ParleyService.revoke_sphere`, queued in the caller's transaction.
///
/// # Errors
///
/// Returns the database's error.
pub(crate) async fn revoke_sphere(sphere_id: i64) -> laravel::Result<()> {
    crate::note!(sphere_id, "parley sphere chat closed: revocation queued");
    jobs::dispatch(&Job::ParleyRevocation {
        sphere_id,
        subject: REVOKE_EVERYONE.to_owned(),
    })
    .await
}

/// Django's `ParleyRevocationService.revoke_event_user`: a person banned from an event takes
/// back their pass on the event's sphere, when the sphere has a chat.
///
/// # Errors
///
/// Returns the database's error.
pub(crate) async fn revoke_event_user(event_id: i64, user_id: i64) -> laravel::Result<()> {
    let sphere = db::query!(
        "SELECT s.id FROM event e JOIN sphere s ON s.id = e.sphere_id
          WHERE e.id = {event_id} AND s.parley_enabled"
    )
    .scalar::<i64>()
    .await?;
    let Some(sphere_id) = sphere else {
        return Ok(());
    };
    crate::note!(sphere_id, event_id, user_id, "parley event ban: revocation queued");
    jobs::dispatch(&Job::ParleyRevocation {
        sphere_id,
        subject: user_id.to_string(),
    })
    .await
}

#[derive(db::FromRow)]
struct SphereId {
    id: i64,
}

/// Django's `ParleyService.revoke_user`: every sphere with a chat takes back this person's pass.
///
/// # Errors
///
/// Returns the database's error.
pub(crate) async fn revoke_user(user_id: i64) -> laravel::Result<()> {
    let spheres = db::query!("SELECT id FROM sphere WHERE parley_enabled ORDER BY id")
        .select_as::<SphereId>()
        .await?;
    for SphereId { id: sphere_id } in spheres {
        jobs::dispatch(&Job::ParleyRevocation {
            sphere_id,
            subject: user_id.to_string(),
        })
        .await?;
    }
    age_changed(user_id).await
}

/// Django's `_MEMBERSHIP_TTL_SECONDS`.
const MEMBERSHIP_TTL_SECONDS: i64 = 600;
/// Django's `PARLEY_MESSAGE_LIFETIME`, and `PARLEY_KEPT_LONGER` for a staff case's thread.
const MESSAGE_LIFETIME_SECONDS: i64 = 365 * 24 * 60 * 60;
const STAFF_LIFETIME_SECONDS: i64 = 3 * MESSAGE_LIFETIME_SECONDS;

/// Django's `ParleyMembershipClaims`, in its field order.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MembershipClaims<'a> {
    iss: &'a str,
    aud: &'a str,
    conversation: String,
    kind: &'a str,
    needs_direct: bool,
    retain_for: i64,
    members: Vec<serde_json::Value>,
    iat: i64,
    exp: i64,
    jti: String,
}

#[derive(db::FromRow)]
struct SnapshotRow {
    kind: String,
    member_id: i64,
    user_id: i64,
    state: String,
    age_band: String,
    signs_in: bool,
    is_staff: bool,
}

/// Django's `_writable` for one member, given everyone else in the conversation (departed
/// included) and the pairs blocked between them.
fn writable(kind: &str, own: &SnapshotRow, everyone: &[SnapshotRow], blocks: &[(i64, i64)]) -> bool {
    let blocked = |other: i64| {
        blocks
            .iter()
            .any(|&(left, right)| (left, right) == (own.user_id, other) || (right, left) == (own.user_id, other))
    };
    if own.state != "active" {
        return false;
    }
    let others = everyone.iter().filter(|other| other.member_id != own.member_id);
    if kind == "direct" {
        return others
            .clone()
            .all(|other| other.state != "left" && !blocked(other.user_id));
    }
    let present: Vec<&SnapshotRow> = others.filter(|other| other.state != "left").collect();
    match present.as_slice() {
        [only] if matches!(kind, "party" | "encounter") => !blocked(only.user_id),
        _ => true,
    }
}

/// Django's `sign_membership` claims: the members the Worker may let in. A conversation open
/// only from 16 keeps out the younger, a staff thread everyone but staff, and two people in a
/// party's or encounter's chat talk only when both could message each other directly.
async fn membership(conversation_id: i64, now: Timestamp) -> laravel::Result<Option<MembershipClaims<'static>>> {
    let everyone: Vec<SnapshotRow> = db::query!(
        "SELECT c.kind, m.id AS member_id, m.user_id, m.state, u.age_band, u.is_staff,
                u.is_active AND u.user_type = 'active' AS signs_in
           FROM parley_conversation c
           JOIN parley_conversation_member m ON m.conversation_id = c.id
           JOIN \"user\" u ON u.id = m.user_id
          WHERE c.id = {conversation_id}
          ORDER BY m.id"
    )
    .select_as()
    .await?;
    let Some(kind) = everyone.first().map(|row| row.kind.clone()) else {
        return Ok(None);
    };
    let blocks: Vec<(i64, i64)> = db::query!(
        "SELECT blocker_id, blocked_id FROM parley_block
          WHERE blocker_id IN (SELECT user_id FROM parley_conversation_member WHERE conversation_id = {conversation_id})
            AND blocked_id IN (SELECT user_id FROM parley_conversation_member WHERE conversation_id = {conversation_id})"
    )
    .select_as()
    .await?;
    let needs_direct = matches!(kind.as_str(), "direct" | "group");
    let mut members: Vec<&SnapshotRow> = everyone
        .iter()
        .filter(|member| matches!(member.state.as_str(), "active" | "request"))
        .filter(|member| member.signs_in)
        .filter(|member| !needs_direct || member.age_band == "16_plus")
        .filter(|member| kind != "staff" || member.is_staff)
        .collect();
    if matches!(kind.as_str(), "party" | "encounter")
        && members.len() == 2
        && members.iter().any(|member| member.age_band != "16_plus")
    {
        members.clear();
    }
    let issued = now.as_second();
    let static_kind: &'static str = match kind.as_str() {
        "direct" => "direct",
        "group" => "group",
        "party" => "party",
        "encounter" => "encounter",
        _ => "staff",
    };
    Ok(Some(MembershipClaims {
        iss: "ludamus",
        aud: "parley-membership",
        conversation: conversation_id.to_string(),
        kind: static_kind,
        needs_direct,
        retain_for: if static_kind == "staff" {
            STAFF_LIFETIME_SECONDS
        } else {
            MESSAGE_LIFETIME_SECONDS
        },
        members: members
            .iter()
            .map(|member| {
                serde_json::json!({
                    "user": member.user_id.to_string(),
                    "state": member.state,
                    "writable": writable(static_kind, member, &everyone, &blocks),
                })
            })
            .collect(),
        iat: issued,
        exp: issued.saturating_add(MEMBERSHIP_TTL_SECONDS),
        jti: jti()?,
    }))
}

/// Django's `deliver_membership`: who is in the conversation now, posted to `/conversations`.
/// Unconfigured, it is skipped, as Django's `DisabledParleyMembershipOutbox` drops it.
///
/// # Errors
///
/// Returns why the Worker could not be told, so the job runner retries.
pub async fn sync_conversation(conversation_id: i64, now: Timestamp) -> laravel::Result<bool> {
    let settings = match configured() {
        Ok(settings) => settings,
        Err(missing) => {
            crate::note!(
                conversation_id,
                reason = missing.reason(),
                "parley membership sync skipped"
            );
            return Ok(false);
        }
    };
    let Some(claims) = membership(conversation_id, now).await? else {
        return Ok(false);
    };
    let token = sign(&load_key(&settings.signing_private_key)?, &claims)?;
    let answer = client::post(format!("{}/conversations", base_url(settings.agent_host.trim())))
        .timeout(TIMEOUT_SECONDS.seconds())
        .json(serde_json::json!({ "token": token }))
        .await?;
    if !answer.successful() {
        return Err(laravel::Error::msg(format!(
            "the chat Worker refused the member list: {}",
            answer.status().as_u16()
        )));
    }
    Ok(true)
}

/// Django's `ParleyRevocationService.age_changed`, queued in the caller's transaction.
///
/// Who may be in someone's conversations, and their parties' and encounters' chats, can hang on
/// their age, so each hears its member list again.
///
/// # Errors
///
/// Returns the database's error.
pub async fn age_changed(user_id: i64) -> laravel::Result<()> {
    let conversation_ids: Vec<i64> = db::query!(
        "SELECT conversation_id FROM parley_conversation_member
          WHERE user_id = {user_id} AND state IN ('active', 'request') ORDER BY conversation_id"
    )
    .select_as::<(i64,)>()
    .await?
    .into_iter()
    .map(|(conversation_id,)| conversation_id)
    .collect();
    crate::note!(
        user_id,
        conversations = conversation_ids.len(),
        "parley age change: membership queued"
    );
    sync_conversations(&conversation_ids).await?;
    // Their parties' and encounters' chats can hang on their age too.
    crate::parley_owned::sync_owners_of(user_id).await
}

/// Django's `ParleyMembershipOutbox.schedule`, queued in the caller's transaction.
///
/// # Errors
///
/// Returns the database's error.
pub(crate) async fn sync_conversations(conversation_ids: &[i64]) -> laravel::Result<()> {
    for &conversation_id in conversation_ids {
        jobs::dispatch(&Job::ParleyMembership { conversation_id }).await?;
    }
    Ok(())
}

/// Django's `_LOOKUP_LIFETIME_SECONDS`: a lookup is signed for the one call that carries it.
const LOOKUP_LIFETIME_SECONDS: i64 = 60;

/// Django's `ParleyMessageLookupClaims`.
#[derive(Serialize)]
struct LookupClaims<'a> {
    iss: &'a str,
    aud: &'a str,
    room: &'a str,
    message: i64,
    iat: i64,
    exp: i64,
    jti: String,
}

/// Django's `ParleyService._lookup`. Django's `JwtSigner` signs before anyone asks whether a
/// Worker is set up, so a missing key fails the request there as it does here.
///
/// # Errors
///
/// Returns why the key did not load or the claims could not be signed.
fn lookup(room: &str, message: i64, audience: &str, now: Timestamp) -> laravel::Result<Option<String>> {
    let settings = laravel::config().section::<ParleyWorker>().clone();
    // NOTE: Django's `ParleySigningKeyMissingError`: with no key nothing the Worker would trust
    // can be signed, so it cannot be asked.
    if settings.signing_private_key.trim().is_empty() {
        crate::note!(room, message, "parley lookup skipped: no signing key");
        return Ok(None);
    }
    let issued_at = now.as_second();
    sign(
        &load_key(&settings.signing_private_key)?,
        &LookupClaims {
            iss: "ludamus",
            aud: audience,
            room,
            message,
            iat: issued_at,
            exp: issued_at.saturating_add(LOOKUP_LIFETIME_SECONDS),
            jti: jti()?,
        },
    )
    .map(Some)
}

/// Django's `_Found`: a message as the Worker's lookup answers, times in milliseconds.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ReportedMessage {
    pub(crate) author_id: String,
    pub(crate) author_name: String,
    pub(crate) body: String,
    pub(crate) created_at: i64,
    pub(crate) deleted_at: Option<i64>,
}

/// What the room said of a reported message.
pub(crate) enum Lookup {
    Found(ReportedMessage),
    /// The room has no such message.
    Missing,
    /// Django's `ParleyWorkerUnavailableError`: no Worker, or none that answered.
    Unavailable,
}

/// Django's `ParleyWorkerClient.read_message`, through `UnconfiguredParleyMessages` where no
/// Worker is set up.
///
/// # Errors
///
/// Returns why the lookup could not be signed.
pub(crate) async fn read_message(room: &str, message: i64, now: Timestamp) -> laravel::Result<Lookup> {
    let Some(token) = lookup(room, message, "parley-message", now)? else {
        return Ok(Lookup::Unavailable);
    };
    let agent_host = laravel::config().section::<ParleyWorker>().agent_host.trim().to_owned();
    if agent_host.is_empty() {
        return Ok(Lookup::Unavailable);
    }
    let Ok(answer) = client::post(format!("{}/messages", base_url(&agent_host)))
        .timeout(TIMEOUT_SECONDS.seconds())
        .json(serde_json::json!({ "token": token }))
        .await
    else {
        return Ok(Lookup::Unavailable);
    };
    if answer.status().as_u16() == 404 {
        return Ok(Lookup::Missing);
    }
    if !answer.successful() {
        return Ok(Lookup::Unavailable);
    }
    Ok(answer
        .json::<ReportedMessage>()
        .map_or(Lookup::Unavailable, Lookup::Found))
}

/// Django's `ParleyWorkerClient.moderate`: the message deleted for everyone, as staff. A message
/// the room no longer has is as deleted as it gets; `false` is Django's
/// `ParleyWorkerUnavailableError`.
///
/// # Errors
///
/// Returns why the lookup could not be signed.
pub(crate) async fn moderate(room: &str, message: i64, now: Timestamp) -> laravel::Result<bool> {
    let Some(token) = lookup(room, message, "parley-moderation", now)? else {
        return Ok(false);
    };
    let agent_host = laravel::config().section::<ParleyWorker>().agent_host.trim().to_owned();
    if agent_host.is_empty() {
        return Ok(false);
    }
    let Ok(answer) = client::post(format!("{}/moderation", base_url(&agent_host)))
        .timeout(TIMEOUT_SECONDS.seconds())
        .json(serde_json::json!({ "token": token }))
        .await
    else {
        return Ok(false);
    };
    Ok(answer.successful() || answer.status().as_u16() == 404)
}

/// How many rooms one deletion names: the Worker deletes them one after another within a request.
const ROOMS_PER_DELETION: usize = 50;

/// A room deletion: the rooms the Worker is to delete whole, by its own ids for them.
#[derive(Serialize)]
struct RoomDeletionClaims<'a> {
    iss: &'a str,
    aud: &'a str,
    rooms: &'a [String],
    iat: i64,
    exp: i64,
    jti: String,
}

/// Deletes rooms on the Worker for good: their messages, member lists and schedules, and what
/// their sphere's feed kept about them. Not Django's: it leaves a deleted row's rooms to the
/// Worker's own retention. A room the Worker never had is already gone, so repeating a
/// deletion is harmless. Unconfigured, it is skipped with the reason logged.
///
/// # Errors
///
/// Returns why the Worker could not be told, so the job runner retries.
pub(crate) async fn delete_rooms(rooms: &[String], now: Timestamp) -> laravel::Result<bool> {
    if rooms.is_empty() {
        return Ok(false);
    }
    let settings = match configured() {
        Ok(settings) => settings,
        Err(missing) => {
            crate::note!(
                rooms = rooms.len(),
                reason = missing.reason(),
                "parley room deletion skipped"
            );
            return Ok(false);
        }
    };
    let key = load_key(&settings.signing_private_key)?;
    let issued_at = now.as_second();
    for batch in rooms.chunks(ROOMS_PER_DELETION) {
        let token = sign(
            &key,
            &RoomDeletionClaims {
                iss: "ludamus",
                aud: "parley-room-deletion",
                rooms: batch,
                iat: issued_at,
                exp: issued_at.saturating_add(LOOKUP_LIFETIME_SECONDS),
                jti: jti()?,
            },
        )?;
        let answer = client::post(format!("{}/rooms/delete", base_url(settings.agent_host.trim())))
            .timeout(TIMEOUT_SECONDS.seconds())
            .json(serde_json::json!({ "token": token }))
            .await?;
        if !answer.successful() {
            return Err(laravel::Error::msg(format!(
                "the chat Worker refused the room deletion: {}",
                answer.status().as_u16()
            )));
        }
    }
    Ok(true)
}

/// Django's `ParleyWorkerClient.post_to_conversation`: a server-written message, signed when it
/// is sent. Unconfigured, it is skipped as Django's `DisabledStaffThread` drops it.
///
/// # Errors
///
/// Returns why the Worker could not be told, so the job runner retries.
pub(crate) async fn post_to_conversation(
    conversation_id: i64,
    claims: &(impl Serialize + Sync),
) -> laravel::Result<bool> {
    let settings = match configured() {
        Ok(settings) => settings,
        Err(missing) => {
            crate::note!(conversation_id, reason = missing.reason(), "staff thread post skipped");
            return Ok(false);
        }
    };
    let token = sign(&load_key(&settings.signing_private_key)?, claims)?;
    let answer = client::post(format!(
        "{}/conversations/messages",
        base_url(settings.agent_host.trim())
    ))
    .timeout(TIMEOUT_SECONDS.seconds())
    .json(serde_json::json!({ "token": token }))
    .await?;
    if !answer.successful() {
        return Err(laravel::Error::msg(format!(
            "the chat Worker refused the staff thread post: {}",
            answer.status().as_u16()
        )));
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::{base_url, is_local};

    #[test]
    fn a_local_worker_is_reached_over_plain_http() {
        assert_eq!(base_url("localhost:8787"), "http://localhost:8787");
        assert_eq!(base_url("chat.localhost"), "http://chat.localhost");
        assert_eq!(base_url("[::1]:8787"), "http://[::1]:8787");
        assert_eq!(
            base_url("parley.example.workers.dev"),
            "https://parley.example.workers.dev"
        );
        assert!(!is_local("localhost.example.com"));
    }
}
