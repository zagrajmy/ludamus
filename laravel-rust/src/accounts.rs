//! Django's `CrowdAuthService` (`mills/user_auth.py`) on the `user` table: a `WorkOS` identity
//! finds its account (adopting the Auth0-era one the `WorkOS` import points at), takes over a
//! claimed profile, or gets a new account; an under-13 answer leaves a disabled one; each later
//! sign-in copies what the provider proves.
//!
//! A disabled account's chat passes are revoked (`ParleyRevocationService.revoke_user`), and
//! its conversations hear their member lists again, by jobs queued with the write.

use crate::write;
use laravel::db;

use crate::http::handlers::panel_facilitators::slugify;
use crate::workos::{Identity, LEGACY_USERNAME_PREFIX, looks_like_email};

/// Django's `AgeBand.SIXTEEN_PLUS`, the only range that allows optional features.
const SIXTEEN_PLUS: &str = "16_plus";
/// Django's `AgeBand.UNKNOWN`.
pub(crate) const UNKNOWN: &str = "unknown";
/// Django's `EMAIL_LINK_MAX_AGE`: a pending address is reserved while its link is provable.
const EMAIL_LINK_MAX_AGE_SECONDS: i64 = 24 * 3600;
const SLUG_MAX_LENGTH: usize = 50;
const SLUG_ATTEMPTS: usize = 8;
const SLUG_SUFFIX_LENGTH: usize = 5;
/// How often a write that lost SQLite's lock to another writer is run again from the start.
const WRITE_ATTEMPTS: u32 = 3;

/// The account row a sign-in needs.
#[derive(Debug, Clone, db::FromRow)]
pub(crate) struct Account {
    pub(crate) id: i64,
    pub(crate) slug: String,
    pub(crate) password: String,
    pub(crate) is_active: bool,
    pub(crate) name: String,
    pub(crate) email: String,
    pub(crate) email_verified: bool,
    pub(crate) avatar_url: String,
}

/// Django's `ClaimOutcome`, for the message the sign-in shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Claim {
    Converted,
    AlreadyAuthenticated,
    Invalid,
}

/// Django's `AuthProvisionDTO`.
#[derive(Debug)]
pub(crate) struct Provisioned {
    pub(crate) account: Account,
    pub(crate) claim: Option<Claim>,
    pub(crate) email_conflict: bool,
}

/// Django's `has_account`: an active-type row with the identity's username, or the Auth0-era
/// account it would adopt.
pub(crate) async fn has_account(identity: &Identity) -> laravel::Result<bool> {
    if by_username(&identity.username()).await?.is_some() {
        return Ok(true);
    }
    write::transaction(async |tx| Ok(find_legacy(tx, identity).await?.is_some())).await
}

/// Django's `find_legacy_account`: the account the `WorkOS` import's `external_id` names, else,
/// with no `external_id`, the Auth0-era account holding the identity's verified address.
///
/// TODO: <https://github.com/zagrajmy/ludamus/issues/1402> — delete this and [`adopt_legacy`]
/// once no active account is left on an `auth0|` username.
async fn find_legacy(tx: &mut db::AnyTransaction<'_>, identity: &Identity) -> laravel::Result<Option<Account>> {
    // NOTE: the import's external_id is authoritative: when it is set but its account is gone,
    // an email match would land on someone else's row.
    if !identity.legacy_id.is_empty() {
        let legacy = format!("{LEGACY_USERNAME_PREFIX}{}", identity.legacy_id);
        return by_username_in(tx, &legacy).await;
    }
    if !identity.email_verified || identity.email.is_empty() {
        return Ok(None);
    }
    let email = identity.email.as_str();
    let found: Option<LegacyRow> = db::query!(
        tx,
        "SELECT username, slug FROM \"user\" WHERE lower(email) = lower({email}) AND user_type = 'active'
          ORDER BY id LIMIT 1"
    )
    .select_one_as()
    .await?;
    let Some(found) = found.filter(|row| row.username.starts_with(LEGACY_USERNAME_PREFIX)) else {
        return Ok(None);
    };
    // SAFETY: Auth0 never verified the stored address, so this match is weaker than
    // external_id; keep it visible.
    tracing::warn!(slug = %found.slug, "linking legacy account by verified email");
    by_username_in(tx, &found.username).await
}

#[derive(Debug, db::FromRow)]
struct LegacyRow {
    username: String,
    slug: String,
}

/// Django's `adopt_legacy_account`: the Auth0-era account behind a first `WorkOS` sign-in takes
/// the identity's username, so every later sign-in finds it directly.
async fn adopt_legacy(
    tx: &mut db::AnyTransaction<'_>,
    identity: &Identity,
    username: &str,
) -> laravel::Result<Option<Account>> {
    let Some(legacy) = find_legacy(tx, identity).await? else {
        return Ok(None);
    };
    let id = legacy.id;
    db::query!(tx, "UPDATE \"user\" SET username = {username} WHERE id = {id}")
        .update()
        .await?;
    crate::note!(user_id = id, "legacy account linked to its WorkOS identity");
    by_username_in(tx, username).await
}

async fn by_username(username: &str) -> laravel::Result<Option<Account>> {
    db::query!("SELECT id, slug, password, is_active, name, email, email_verified, avatar_url FROM \"user\" WHERE username = {username} AND user_type = 'active'")
        .select_one_as()
        .await
}

async fn by_username_in(tx: &mut db::AnyTransaction<'_>, username: &str) -> laravel::Result<Option<Account>> {
    db::query!(tx, "SELECT id, slug, password, is_active, name, email, email_verified, avatar_url FROM \"user\" WHERE username = {username} AND user_type = 'active'")
        .select_one_as()
        .await
}

/// Django's `lock_username`: on Postgres the same advisory lock, since a row lock cannot hold an
/// identity whose row the first sign-in has yet to make. On SQLite the transaction already holds
/// the write lock (`crate::write`), so two callbacks for one identity run one after the other.
async fn lock_identity(tx: &mut db::AnyTransaction<'_>, username: &str) -> laravel::Result<()> {
    if tx.driver() == db::Driver::Postgres {
        db::query!(
            tx,
            "SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext('ludamus.signup-identity'), hashtext({username})))
               AS locked"
        )
        .scalar::<i64>()
        .await?;
    }
    Ok(())
}

/// Django's `make_password(None)`: a hash no password matches.
pub(crate) fn unusable_password() -> String {
    format!("!{}", laravel::str::random(40))
}

/// Django's `email_unavailable`: the address is another account's, or reserved by a pending
/// change whose link still works.
async fn email_unavailable(
    tx: &mut db::AnyTransaction<'_>,
    email: &str,
    now: i64,
    exclude: Option<&str>,
) -> laravel::Result<bool> {
    if email.is_empty() {
        return Ok(false);
    }
    let provable = crate::http::context::stored(
        laravel::time::Timestamp::from_second(now.saturating_sub(EMAIL_LINK_MAX_AGE_SECONDS))
            .unwrap_or(laravel::time::Timestamp::MIN),
    );
    let exclude = exclude.unwrap_or_default();
    let found = db::query!(
        tx,
        "SELECT COUNT(*) FROM \"user\"
          WHERE (lower(email) = lower({email})
                 OR (lower(pending_email) = lower({email}) AND email_verification_sent_at >= {provable}))
            AND slug <> {exclude}"
    )
    .scalar::<i64>()
    .await?
    .unwrap_or(0);
    Ok(found > 0)
}

/// Django's `unique_slug` over the whole user table, falling back to `user`.
async fn unique_slug(tx: &mut db::AnyTransaction<'_>, text: &str) -> laravel::Result<String> {
    let base = Some(slugify(text))
        .filter(|slug| !slug.is_empty())
        .unwrap_or_else(|| "user".to_owned());
    let mut slug = base.clone();
    for _ in 0..SLUG_ATTEMPTS {
        let taken = db::query!(tx, "SELECT COUNT(*) FROM \"user\" WHERE slug = {slug}")
            .scalar::<i64>()
            .await?
            .unwrap_or(0);
        if taken == 0 {
            return Ok(slug);
        }
        let suffix = laravel::str::random(SLUG_SUFFIX_LENGTH).to_lowercase();
        let room = SLUG_MAX_LENGTH.saturating_sub(SLUG_SUFFIX_LENGTH).saturating_sub(1);
        slug = format!(
            "{}-{suffix}",
            base.chars().take(room).collect::<String>().trim_end_matches('-')
        );
    }
    tracing::error!(base, "no unique user slug within the retry budget");
    Err(laravel::abort(500))
}

/// Django's `_set_age_band`: a changed range gets a new privacy revision, and a subscription
/// made under one range is no consent under another, so only 16+ kept as 16+ keeps them.
async fn set_age_band(tx: &mut db::AnyTransaction<'_>, user_id: i64, band: &str) -> laravel::Result<()> {
    let previous = db::query!(tx, "SELECT age_band FROM \"user\" WHERE id = {user_id}")
        .scalar::<String>()
        .await?
        .unwrap_or_default();
    if previous != band {
        let revision = crate::dialect::DjangoUuid::random();
        db::query!(
            tx,
            "UPDATE \"user\" SET age_band = {band}, privacy_revision = {revision} WHERE id = {user_id}"
        )
        .update()
        .await?;
    }
    if !(previous == SIXTEEN_PLUS && band == SIXTEEN_PLUS) {
        db::query!(tx, "DELETE FROM sphere_subscription WHERE user_id = {user_id}")
            .delete()
            .await?;
    }
    Ok(())
}

/// Django's `ClaimService.redeem` and `ClaimRepository.convert`: a managed profile's single-use
/// token turns it into this identity's account, unless the identity already has one.
async fn redeem(
    tx: &mut db::AnyTransaction<'_>,
    token: &str,
    username: &str,
    band: &str,
) -> laravel::Result<(Claim, Option<Account>)> {
    let existing = db::query!(tx, "SELECT COUNT(*) FROM \"user\" WHERE username = {username}")
        .scalar::<i64>()
        .await?
        .unwrap_or(0);
    if existing > 0 {
        return Ok((Claim::AlreadyAuthenticated, None));
    }
    let password = unusable_password();
    let converted = db::query!(
        tx,
        "UPDATE \"user\" SET username = {username}, user_type = 'active', manager_id = NULL,
                password = {password}, claim_token = ''
          WHERE claim_token = {token} AND user_type = 'connected' AND {token} <> ''"
    )
    .update()
    .await?;
    if converted == 0 {
        return Ok((Claim::Invalid, None));
    }
    let Some(account) = by_username_in(tx, username).await? else {
        return Ok((Claim::Invalid, None));
    };
    let member = account.id;
    db::query!(
        tx,
        "UPDATE party_membership SET consent_mode = 'accept_invites' WHERE member_id = {member}"
    )
    .update()
    .await?;
    set_age_band(tx, account.id, band).await?;
    crate::note!(user_id = account.id, "managed profile claimed at sign-in");
    Ok((Claim::Converted, Some(account)))
}

/// An account made for someone who has yet to sign in, and the link's token that hands it over.
pub(crate) struct Invited {
    pub(crate) id: i64,
    pub(crate) slug: String,
    pub(crate) token: String,
}

/// Who an account is made for.
pub(crate) struct Invitation<'a> {
    pub(crate) email: &'a str,
    pub(crate) name: &'a str,
    pub(crate) language: &'a str,
}

/// An account nobody can sign in to until its claim link is opened: sign-in finds an account by
/// the provider's subject alone, so only [`redeem`] can tie this row to a person. `None` when
/// the address is another account's, or reserved by a pending change, in any letter case.
pub(crate) async fn invite(invitation: &Invitation<'_>, now: i64) -> laravel::Result<Option<Invited>> {
    let token = laravel::str::random(crate::http::handlers::offers::TOKEN_LENGTH);
    let username = format!("connected|{}", laravel::str::random(67));
    write::transaction(async |tx| {
        let (email, name, language) = (invitation.email, invitation.name, invitation.language);
        if tx.driver() == db::Driver::Postgres {
            let address = email.to_lowercase();
            db::query!(
                tx,
                "SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext('ludamus.invited-address'), hashtext({address})))
                   AS locked"
            )
            .scalar::<i64>()
            .await?;
        }
        if email_unavailable(tx, email, now, None).await? {
            return Ok(None);
        }
        let slug = unique_slug(tx, name).await?;
        let password = unusable_password();
        let joined = crate::http::context::stored(
            laravel::time::Timestamp::from_second(now).unwrap_or(laravel::time::Timestamp::MIN),
        );
        let revision = crate::dialect::DjangoUuid::random();
        db::query!(
            tx,
            "INSERT INTO \"user\" (password, last_login, is_superuser, date_joined, email, is_active, is_staff, name,
                 slug, user_type, username, discord_username, avatar_url, claim_token, email_verified,
                 email_verification_sent_at, pending_email, age_band, privacy_revision, language, avatar_source,
                 uploaded_avatar, manager_id)
             VALUES ({password}, NULL, FALSE, {joined}, {email}, TRUE, FALSE, {name}, {slug}, 'connected', {username}, '',
                 '', {token}, FALSE, NULL, '', {UNKNOWN}, {revision}, {language}, 'provider', '', NULL)"
        )
        .update()
        .await?;
        let id = db::query!(tx, "SELECT id FROM \"user\" WHERE username = {username}")
            .scalar::<i64>()
            .await?
            .ok_or_else(|| laravel::abort(500))?;
        crate::note!(user_id = id, "account made by staff; it waits for its claim link");
        Ok(Some(Invited {
            id,
            slug,
            token: token.clone(),
        }))
    })
    .await
}

/// What a new account starts with.
#[derive(Debug)]
pub(crate) struct NewAccount<'a> {
    pub(crate) identity: &'a Identity,
    pub(crate) age_band: &'a str,
    /// False only for [`reject`]: the disabled account keeps none of the identity's personal
    /// data, though the identity still finds an existing account by it.
    pub(crate) active: bool,
}

/// Django's `complete_login` (and, with `active` false, the first half of `reject_signup`):
/// the identity's account is found (an Auth0-era one adopted); a claim token is redeemed; else
/// a new account is made.
pub(crate) async fn provision(new: &NewAccount<'_>, claim_token: &str, now: i64) -> laravel::Result<Provisioned> {
    let identity = new.identity;
    let username = identity.username();
    write::transaction_with_attempts(WRITE_ATTEMPTS, async |tx| {
        lock_identity(tx, &username).await?;
        let found = match by_username_in(tx, &username).await? {
            Some(account) => Some(account),
            None => adopt_legacy(tx, identity, &username).await?,
        };
        let mut claim = None;
        if !claim_token.is_empty() {
            let (outcome, account) = redeem(tx, claim_token, &username, new.age_band).await?;
            claim = Some(outcome);
            if let Some(account) = account {
                return Ok(Provisioned {
                    account,
                    claim,
                    email_conflict: false,
                });
            }
        }
        if let Some(account) = found {
            return Ok(Provisioned {
                account,
                claim,
                email_conflict: false,
            });
        }
        let blank = Identity::default();
        let data = if new.active { identity } else { &blank };
        let email_conflict = email_unavailable(tx, &data.email, now, None).await?;
        let (email, verified) = if email_conflict {
            ("", false)
        } else {
            (data.email.as_str(), !data.email.is_empty() && data.email_verified)
        };
        // NOTE: the slug is unique table-wide, so a connected or anonymous row can own the one
        // the provider id slugifies to; uniquifying also caps it to the column width.
        let slug = unique_slug(tx, &identity.provider_user_id).await?;
        let password = unusable_password();
        let joined = crate::http::context::stored(
            laravel::time::Timestamp::from_second(now).unwrap_or(laravel::time::Timestamp::MIN),
        );
        let name = data.display_name();
        let picture = data.avatar_url();
        let band = new.age_band;
        let active = new.active;
        let revision = crate::dialect::DjangoUuid::random();
        // NOTE: a concurrent callback for the same identity may insert first; adopt its row.
        db::query!(
            tx,
            "INSERT INTO \"user\" (password, last_login, is_superuser, date_joined, email, is_active, is_staff, name,
                 slug, user_type, username, discord_username, avatar_url, claim_token, email_verified,
                 email_verification_sent_at, pending_email, age_band, privacy_revision, language, avatar_source,
                 uploaded_avatar, manager_id)
             VALUES ({password}, NULL, FALSE, {joined}, {email}, {active}, FALSE, {name}, {slug}, 'active', {username}, '',
                 {picture}, '', {verified}, NULL, '', {band}, {revision}, '', 'provider', '', NULL)
             ON CONFLICT (username) DO NOTHING"
        )
        .update()
        .await?;
        let account = by_username_in(tx, &username)
            .await?
            .ok_or_else(|| laravel::abort(500))?;
        crate::note!(user_id = account.id, active, "account created at first sign-in");
        Ok(Provisioned {
            account,
            claim,
            email_conflict,
        })
    })
    .await
}

/// Django's `reject_signup`: an under-13 answer leaves the identity a disabled account, so a
/// later sign-in cannot skip the question.
pub(crate) async fn reject(identity: &Identity, now: i64) -> laravel::Result<()> {
    let new = NewAccount {
        identity,
        age_band: UNKNOWN,
        active: false,
    };
    let provisioned = provision(&new, "", now).await?;
    let user_id = provisioned.account.id;
    write::transaction_with_attempts(WRITE_ATTEMPTS, async |tx| {
        set_age_band(tx, user_id, UNKNOWN).await?;
        db::query!(tx, "UPDATE \"user\" SET is_active = FALSE WHERE id = {user_id}")
            .update()
            .await?;
        crate::parley_push::revoke_user(user_id).await
    })
    .await?;
    crate::note!(user_id, "account disabled: declared below minimum age");
    Ok(())
}

/// Django's `sync_identity` with `to_update_data`: what the provider proves on each sign-in.
/// An email-shaped stored name gives way to the claim; a chosen one stays. A verified stored
/// address is the person's choice and stays; a claim for an address another account holds is
/// dropped; a new address clears a pending change.
pub(crate) async fn sync_identity(account: &Account, identity: &Identity, now: i64) -> laravel::Result<()> {
    let user_id = account.id;
    let slug = account.slug.as_str();
    write::transaction_with_attempts(WRITE_ATTEMPTS, async |tx| {
        lock_identity(tx, &identity.username()).await?;
        let picture = identity.avatar_url();
        if !picture.is_empty() && picture != account.avatar_url {
            db::query!(tx, "UPDATE \"user\" SET avatar_url = {picture} WHERE id = {user_id}")
                .update()
                .await?;
        }
        let stored_name = account.name.trim();
        let name = identity.display_name();
        if !name.is_empty() && (stored_name.is_empty() || looks_like_email(stored_name)) {
            db::query!(tx, "UPDATE \"user\" SET name = {name} WHERE id = {user_id}")
                .update()
                .await?;
        }
        let claim = identity.email.as_str();
        if claim.is_empty() {
            return Ok(());
        }
        if claim == account.email {
            if identity.email_verified && !account.email_verified {
                db::query!(tx, "UPDATE \"user\" SET email_verified = TRUE WHERE id = {user_id}")
                    .update()
                    .await?;
            }
            return Ok(());
        }
        let keep_stored = !account.email.is_empty() && account.email_verified;
        if keep_stored || email_unavailable(tx, claim, now, Some(slug)).await? {
            return Ok(());
        }
        let verified = identity.email_verified;
        db::query!(
            tx,
            "UPDATE \"user\" SET email = {claim}, email_verified = {verified}, pending_email = '' WHERE id = {user_id}"
        )
        .update()
        .await?;
        Ok(())
    })
    .await
}

/// The account's name after `sync_identity`, which decides whether the profile asks for one.
pub(crate) async fn name(user_id: i64) -> laravel::Result<String> {
    Ok(db::query!("SELECT name FROM \"user\" WHERE id = {user_id}")
        .scalar::<String>()
        .await?
        .unwrap_or_default())
}
