"""Signing in: provisioning an account, its age range and its identity claims.

`complete_login` and the age range write ask `specs.user_auth` what to do and
write what the answer names.
"""

from __future__ import annotations

import logging
from contextlib import suppress
from datetime import UTC, datetime
from typing import TYPE_CHECKING, assert_never
from uuid import uuid4

from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.services import DatabaseConstraintError
from ludamus.pacts.slugs import unique_slug
from ludamus.pacts.user import (
    MAX_AVATAR_URL_LENGTH,
    AgeBand,
    AgeBandRequiredError,
    ClaimOutcome,
    CrowdAuthServiceProtocol,
    LoginDTO,
    UserData,
    public_display_name,
)
from ludamus.specs.user_auth import (
    ConsentKept,
    ConsentReset,
    SubscriptionsDropped,
    decide_age_change,
    plan_identity_sync,
)

if TYPE_CHECKING:
    from ludamus.pacts.dashboard import SphereSubscriptionRepositoryProtocol
    from ludamus.pacts.parley import ParleyRevocationServiceProtocol
    from ludamus.pacts.services import TransactionProtocol
    from ludamus.pacts.user import (
        AuthenticationDTO,
        ClaimServiceProtocol,
        IdentityDTO,
        IdentityProviderProtocol,
        SphereDomainRepositoryProtocol,
        UserDTO,
        UserRepositoryProtocol,
    )


logger = logging.getLogger(__name__)

AUTH0_USERNAME_PREFIX = "auth0|"
WORKOS_USERNAME_PREFIX = "workos|"


def adopt_legacy_account(
    *, users: UserRepositoryProtocol, identity: IdentityDTO, username: str
) -> UserDTO | None:
    """Claims the Auth0-era account behind a first WorkOS login.

    TODO: https://github.com/zagrajmy/ludamus/issues/1402 — delete this and
    find_legacy_account once no active account is left on an auth0| username.
    """
    if (legacy := find_legacy_account(users, identity)) is None:
        return None
    users.update(legacy.slug, {"username": username})
    logger.info("Linked legacy account %s to %s", legacy.slug, username)
    return users.read(legacy.slug)


def find_legacy_account(
    users: UserRepositoryProtocol, identity: IdentityDTO
) -> UserDTO | None:
    # The import's external_id is authoritative: when it is set but its
    # account is gone, an email match would land on someone else's row.
    if identity.legacy_id:
        with suppress(NotFoundError):
            return users.read_by_username(
                f"{AUTH0_USERNAME_PREFIX}{identity.legacy_id}"
            )
        return None
    if not identity.email_verified or not identity.email:
        return None
    with suppress(NotFoundError):
        user = users.read_by_email(identity.email)
        if user.username.startswith(AUTH0_USERNAME_PREFIX):
            # SAFETY: Auth0 never verified the stored address, so this
            # match is weaker than external_id; keep it visible.
            logger.warning("Linking legacy account %s by verified email", user.slug)
            return user
    return None


class CrowdAuthService(CrowdAuthServiceProtocol):
    def __init__(
        self,
        *,
        transaction: TransactionProtocol,
        users: UserRepositoryProtocol,
        spheres: SphereDomainRepositoryProtocol,
        claims: ClaimServiceProtocol,
        identity: IdentityProviderProtocol,
        subscriptions: SphereSubscriptionRepositoryProtocol,
        chat: ParleyRevocationServiceProtocol,
    ) -> None:
        self._transaction = transaction
        self._users = users
        self._spheres = spheres
        self._claims = claims
        self._identity = identity
        self._subscriptions = subscriptions
        self._chat = chat

    def login_url(self, *, redirect_uri: str, state: str, sign_up: bool) -> str:
        return self._identity.authorization_url(
            redirect_uri=redirect_uri, state=state, sign_up=sign_up
        )

    def logout_url(self, *, session_id: str, return_to: str) -> str:
        return self._identity.logout_url(session_id=session_id, return_to=return_to)

    def authenticate(self, code: str) -> AuthenticationDTO:
        return self._identity.authenticate(code)

    def has_account(self, identity: IdentityDTO) -> bool:
        existing = self._read_by_username(_workos_username(identity))
        return existing is not None or (
            find_legacy_account(self._users, identity) is not None
        )

    def complete_login(
        self,
        *,
        authentication: AuthenticationDTO,
        claim_token: str = "",
        age_band: AgeBand = AgeBand.UNKNOWN,
    ) -> LoginDTO:
        """Log in, creating the account if need be.

        `age_band` only reaches an account created or claimed here.
        """
        identity = authentication.identity
        username = _workos_username(identity)
        avatar_url = _avatar_url(identity)
        with self._transaction.atomic():
            self._users.lock_username(username)
            user = self._find_account(identity, username=username)
            claim_outcome: ClaimOutcome | None = None
            if claim_token:
                result = self._claims.redeem(token=claim_token, username=username)
                claim_outcome = result.outcome
                if result.outcome == ClaimOutcome.CONVERTED:
                    # The converted row keeps its own fields, so the age range
                    # the new owner declared is written onto it here.
                    self._set_age_band(result.user_slug, age_band)
                    user = self._users.read(result.user_slug)
            email_conflict = False
            if user is None:
                email_conflict = self._users.email_unavailable(
                    email=identity.email, now=datetime.now(UTC)
                )
                email = "" if email_conflict else identity.email
                user = self._create_user(
                    username=username,
                    identity=identity,
                    data=UserData(
                        age_band=age_band,
                        email=email,
                        email_verified=bool(email and identity.email_verified),
                        avatar_url=avatar_url,
                        name=public_display_name(
                            name=identity.name, email=identity.email
                        ),
                    ),
                )
            # NOTE: a disabled account (one an underage answer rejected) must
            # not collect the identity's personal data on a later sign-in.
            if user.is_active:
                user = self._sync_identity(
                    user, identity=identity, avatar_url=avatar_url
                )
        return LoginDTO(
            user=user,
            claim_outcome=claim_outcome,
            session_id=authentication.session_id,
            email_conflict=email_conflict,
        )

    def _find_account(self, identity: IdentityDTO, *, username: str) -> UserDTO | None:
        return self._read_by_username(username) or adopt_legacy_account(
            users=self._users, identity=identity, username=username
        )

    def _read_by_username(self, username: str) -> UserDTO | None:
        with suppress(NotFoundError):
            return self._users.read_by_username(username)
        return None

    def reject_signup(self, identity: IdentityDTO) -> None:
        """Keep a disabled account so the identity cannot sign up again."""
        username = _workos_username(identity)
        with self._transaction.atomic():
            self._users.lock_username(username)
            user = self._find_account(identity, username=username) or self._create_user(
                username=username, identity=identity, data=UserData()
            )
            self.disable_underage_account(user.slug)

    def disable_underage_account(self, user_slug: str) -> None:
        with self._transaction.atomic():
            self._set_age_band(user_slug, AgeBand.UNKNOWN)
            self._users.update(user_slug, UserData(is_active=False))
            self._chat.revoke_user(user_id=self._users.read(user_slug).pk)

    def confirm_age(self, *, user_slug: str, age_band: AgeBand) -> bool:
        """Return whether the change dropped promotional subscriptions."""
        if not age_band.is_confirmed:
            raise AgeBandRequiredError
        with self._transaction.atomic():
            return self._set_age_band(user_slug, age_band)

    def _set_age_band(self, user_slug: str, age_band: AgeBand) -> bool:
        # NOTE: the write locks the row and hands back the range it replaced,
        # so two declarations racing each other are each decided once.
        previous = self._users.set_age_band(user_slug, age_band)
        decision = decide_age_change(previous, age_band)
        match decision:
            case ConsentKept():
                return False
            case SubscriptionsDropped():
                return self._drop_subscriptions(user_slug)
            case ConsentReset():
                self._users.update(user_slug, UserData(privacy_revision=uuid4()))
                self._chat.age_changed(user_id=self._users.read(user_slug).pk)
                return self._drop_subscriptions(user_slug)
            case _:
                assert_never(decision)

    def _drop_subscriptions(self, user_slug: str) -> bool:
        user_id = self._users.read(user_slug).pk
        return self._subscriptions.unsubscribe_everywhere(user_id) > 0

    def _create_user(
        self, *, username: str, identity: IdentityDTO, data: UserData
    ) -> UserDTO:
        # NOTE: the slug is unique table-wide, so a CONNECTED or ANONYMOUS
        # row can own the one the provider id slugifies to; uniquifying also
        # caps it to the SlugField width, which an over-long id would blow.
        slug = unique_slug(
            identity.provider_user_id, exists=self._users.slug_exists, fallback="user"
        )
        try:
            with self._transaction.savepoint():
                self._users.create(data | UserData(slug=slug, username=username))
        except DatabaseConstraintError:
            # NOTE: a concurrent callback for the same identity may have
            # inserted the row between our read_by_username miss and this
            # insert; adopt it. With no such row the insert failed for a real
            # reason, so let the database error surface, not a NotFoundError.
            with suppress(NotFoundError):
                return self._users.read_by_username(username)
            raise
        return self._users.read_by_username(username)

    def _sync_identity(
        self, user: UserDTO, *, identity: IdentityDTO, avatar_url: str
    ) -> UserDTO:
        claim = UserData(email=identity.email, email_verified=identity.email_verified)
        if avatar_url:
            claim["avatar_url"] = avatar_url
        if name := public_display_name(name=identity.name, email=identity.email):
            claim["name"] = name
        claim_email_taken = self._users.email_unavailable(
            email=identity.email, now=datetime.now(UTC), exclude_slug=user.slug
        )
        updates = plan_identity_sync(
            user=user, claim=claim, claim_email_taken=claim_email_taken
        )
        if not updates:
            return user
        self._users.update(user.slug, updates)
        return self._users.read(user.slug)

    def is_known_sphere_domain(self, domain: str) -> bool:
        return self._spheres.domain_exists(domain)


def _workos_username(identity: IdentityDTO) -> str:
    return f"{WORKOS_USERNAME_PREFIX}{identity.provider_user_id}"


def _avatar_url(identity: IdentityDTO) -> str:
    # A URL truncated to the column width would be broken; better no avatar.
    if len(identity.avatar_url) > MAX_AVATAR_URL_LENGTH:
        logger.warning(
            "Identity avatar dropped: %s chars exceeds %s",
            len(identity.avatar_url),
            MAX_AVATAR_URL_LENGTH,
        )
        return ""
    return identity.avatar_url
