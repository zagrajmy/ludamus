"""Signing in: provisioning an account, its age range and its identity claims.

`sync_identity` and the age range write ask `specs.user_auth` what to do and
write what the answer names.
"""

from __future__ import annotations

from contextlib import suppress
from datetime import UTC, datetime
from typing import TYPE_CHECKING, assert_never
from uuid import uuid4

from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.services import DatabaseConstraintError
from ludamus.pacts.slugs import unique_slug
from ludamus.pacts.user import (
    AgeBand,
    AgeBandRequiredError,
    AuthProvisionDTO,
    ClaimOutcome,
    CrowdAuthServiceProtocol,
    UserData,
    UserType,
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
        ClaimServiceProtocol,
        SphereDomainRepositoryProtocol,
        UserDTO,
        UserRepositoryProtocol,
    )


class CrowdAuthService(CrowdAuthServiceProtocol):
    def __init__(
        self,
        *,
        transaction: TransactionProtocol,
        users: UserRepositoryProtocol,
        spheres: SphereDomainRepositoryProtocol,
        claims: ClaimServiceProtocol,
        subscriptions: SphereSubscriptionRepositoryProtocol,
        chat: ParleyRevocationServiceProtocol,
    ) -> None:
        self._transaction = transaction
        self._users = users
        self._spheres = spheres
        self._claims = claims
        self._subscriptions = subscriptions
        self._chat = chat

    def provision_user(
        self, *, username: str, create_data: UserData, claim_token: str = ""
    ) -> AuthProvisionDTO:
        with self._transaction.atomic():
            self._users.lock_username(username)
            return self._provision_locked(
                username=username, create_data=create_data, claim_token=claim_token
            )

    def _provision_locked(
        self, *, username: str, create_data: UserData, claim_token: str = ""
    ) -> AuthProvisionDTO:
        claim_outcome: ClaimOutcome | None = None
        if claim_token:
            with self._transaction.atomic():
                result = self._claims.redeem(token=claim_token, username=username)
                claim_outcome = result.outcome
                if result.outcome == ClaimOutcome.CONVERTED:
                    # The converted row keeps its own fields, so the age range
                    # the new owner declared is written onto it here.
                    self._set_age_band(
                        result.user_slug, create_data.get("age_band", AgeBand.UNKNOWN)
                    )
                    return AuthProvisionDTO(
                        user=self._users.read(result.user_slug),
                        claim_outcome=claim_outcome,
                    )
        with suppress(NotFoundError):
            return AuthProvisionDTO(
                user=self._users.read_by_username(username), claim_outcome=claim_outcome
            )
        email_conflict = self._users.email_unavailable(
            email=create_data.get("email", ""), now=datetime.now(UTC)
        )
        data = create_data
        if email_conflict:
            data = create_data | UserData(email="", email_verified=False)
        return AuthProvisionDTO(
            user=self._create_user(username=username, create_data=data),
            claim_outcome=claim_outcome,
            email_conflict=email_conflict,
        )

    def reject_signup(self, *, username: str, slug: str, password: str) -> None:
        with self._transaction.atomic():
            self._users.lock_username(username)
            result = self._provision_locked(
                username=username,
                create_data=UserData(
                    username=username,
                    slug=slug,
                    password=password,
                    user_type=UserType.ACTIVE,
                    age_band=AgeBand.UNKNOWN,
                    is_active=False,
                ),
            )
            self.disable_underage_account(result.user.slug)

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

    def has_account(self, username: str) -> bool:
        try:
            self._users.read_by_username(username)
        except NotFoundError:
            return False
        return True

    def _create_user(self, *, username: str, create_data: UserData) -> UserDTO:
        data = create_data.copy()
        # NOTE: the slug is unique table-wide, so a CONNECTED or ANONYMOUS
        # row can own the one the provider sub slugifies to; uniquifying also
        # caps it to the SlugField width, which an over-long sub would blow.
        data["slug"] = unique_slug(
            data.get("slug", ""), exists=self._users.slug_exists, fallback="user"
        )
        try:
            with self._transaction.savepoint():
                self._users.create(data)
        except DatabaseConstraintError:
            # NOTE: a concurrent callback for the same identity may have
            # inserted the row between our read_by_username miss and this
            # insert; adopt it. With no such row the insert failed for a real
            # reason, so let the database error surface, not a NotFoundError.
            with suppress(NotFoundError):
                return self._users.read_by_username(username)
            raise
        return self._users.read_by_username(username)

    def sync_identity(self, *, user_slug: str, data: UserData) -> UserDTO:
        user = self._users.read(user_slug)
        claim_email_taken = self._users.email_unavailable(
            email=data.get("email", ""), now=datetime.now(UTC), exclude_slug=user.slug
        )
        updates = plan_identity_sync(
            user=user, claim=data, claim_email_taken=claim_email_taken
        )
        if not updates:
            return user
        with self._transaction.atomic():
            self._users.update(user_slug, updates)
        return self._users.read(user_slug)

    def is_known_sphere_domain(self, domain: str) -> bool:
        return self._spheres.domain_exists(domain)
