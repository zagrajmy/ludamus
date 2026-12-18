"""Crowd subdomain business logic.

Profiles and account lifecycle. Django-free; receives specific repo protocols
plus a transaction. First feature: claiming a managed profile.
"""

from __future__ import annotations

import logging
import secrets
from contextlib import suppress
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Literal, assert_never
from uuid import uuid4

from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.services import DatabaseConstraintError
from ludamus.pacts.slugs import unique_slug
from ludamus.pacts.user import (
    MAX_AVATAR_URL_LENGTH,
    AgeBand,
    AgeBandRequiredError,
    AvatarPageDTO,
    AvatarSource,
    AvatarSourceUnavailableError,
    ChangeRequestOutcome,
    ClaimOutcome,
    ClaimResultDTO,
    ClaimServiceProtocol,
    CompanionsServiceProtocol,
    CrowdAuthServiceProtocol,
    EmailChangeCompletedNotification,
    EmailChangeRequestedNotification,
    EmailLinkDTO,
    EmailTokenPayload,
    EmailVerificationAction,
    EmailVerificationNotification,
    EmailVerificationServiceProtocol,
    LoginDTO,
    ProfileServiceProtocol,
    RedeemOutcome,
    UserData,
    UserType,
    VerificationRequestOutcome,
    avatar_pictures,
    looks_like_email,
    public_display_name,
    shown_avatar_source,
)
from ludamus.specs.email_verification import (
    EMAIL_VERIFICATION_REMINDER_INTERVAL,
    EMAIL_VERIFICATION_RESEND_THROTTLE,
)

if TYPE_CHECKING:
    from ludamus.pacts.dashboard import SphereSubscriptionRepositoryProtocol
    from ludamus.pacts.images import UploadedFileProtocol
    from ludamus.pacts.parley import ParleyRevocationServiceProtocol
    from ludamus.pacts.services import TransactionProtocol
    from ludamus.pacts.user import (
        AuthenticationDTO,
        AvatarUrlProviderProtocol,
        ClaimableProfileDTO,
        ClaimRepositoryProtocol,
        CompanionDTO,
        CompanionRepositoryProtocol,
        EmailTokenCodecProtocol,
        EmailVerificationNotifierProtocol,
        EmailVerificationReminderRepositoryProtocol,
        IdentityDTO,
        IdentityProviderProtocol,
        SphereDomainRepositoryProtocol,
        UserDTO,
        UserRepositoryProtocol,
    )

type _Effect = Literal["cancel", "promote", "verify"]


logger = logging.getLogger(__name__)

AUTH0_USERNAME_PREFIX = "auth0|"
WORKOS_USERNAME_PREFIX = "workos|"


def mint_claim_token() -> str:
    # The single-use bearer token every claim link carries: a profile claim,
    # an offered seat, a held seat.
    return secrets.token_urlsafe(48)


def build_anonymous_user(slug: str, name: str = "") -> UserData:
    # The single recipe for throwaway ANONYMOUS accounts (code-based
    # self-enrollment, +N headcount guests); only the slug/name vary.
    return UserData(
        username=f"anon_{secrets.token_urlsafe(8).lower()}",
        slug=slug,
        name=name,
        user_type=UserType.ANONYMOUS,
        is_active=False,
    )


class ClaimService(ClaimServiceProtocol):
    """Issue and redeem links that turn a managed profile into a real account."""

    def __init__(
        self, transaction: TransactionProtocol, claims: ClaimRepositoryProtocol
    ) -> None:
        self._transaction = transaction
        self._claims = claims

    def issue(self, *, manager_slug: str, user_slug: str) -> str | None:
        token = mint_claim_token()
        with self._transaction.atomic():
            if not self._claims.issue_token(
                manager_slug=manager_slug, user_slug=user_slug, token=token
            ):
                return None
        return token

    def read_claimable(self, token: str) -> ClaimableProfileDTO | None:
        return self._claims.read_claimable(token)

    def redeem(self, *, token: str, username: str) -> ClaimResultDTO:
        with self._transaction.atomic():
            # The recipient already authenticates as someone else; converting
            # this row would collide on the unique username. Refusing keeps the
            # same-row conversion clean — merging into an existing account is a
            # deliberate non-goal for now.
            if self._claims.username_exists(username):
                return ClaimResultDTO(outcome=ClaimOutcome.ALREADY_AUTHENTICATED)
            # convert returns None for an unknown/spent token, so it is the sole
            # authority on validity — no separate read-back probe.
            if (slug := self._claims.convert(token=token, username=username)) is None:
                return ClaimResultDTO(outcome=ClaimOutcome.INVALID)
            return ClaimResultDTO(outcome=ClaimOutcome.CONVERTED, user_slug=slug)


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
        if (previous := self._users.set_age_band(user_slug, age_band)) != age_band:
            self._users.update(user_slug, UserData(privacy_revision=uuid4()))
            self._chat.age_changed(user_id=self._users.read(user_slug).pk)
        # A subscription made under one age range is no consent under another:
        # only an account that was and stays 16+ keeps its subscriptions.
        if previous.allows_optional_features and age_band.allows_optional_features:
            return False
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
        updates = UserData()
        if avatar_url and user.avatar_url != avatar_url:
            updates["avatar_url"] = avatar_url
        # NOTE: an email stored as `name` would show publicly, so a later
        # sign-in may replace it; a real chosen name is left alone.
        stored_name = user.name.strip()
        name = public_display_name(name=identity.name, email=identity.email)
        replaceable = not stored_name or looks_like_email(stored_name)
        if name and name != stored_name and replaceable:
            updates["name"] = name
        updates.update(
            self._email_updates(
                user=user,
                claim_email=identity.email,
                claim_verified=identity.email_verified,
            )
        )
        if not updates:
            return user
        self._users.update(user.slug, updates)
        return self._users.read(user.slug)

    def _email_updates(
        self, *, user: UserDTO, claim_email: str, claim_verified: bool
    ) -> UserData:
        if not claim_email:
            return UserData()
        if claim_email == user.email:
            proves_stored = claim_verified and not user.email_verified
            return UserData(email_verified=True) if proves_stored else UserData()
        # A verified stored address is the user's deliberate choice; the
        # provider's claim must not revert it on the next login.
        keep_stored = bool(user.email and user.email_verified)
        taken = self._users.email_unavailable(
            email=claim_email, now=datetime.now(UTC), exclude_slug=user.slug
        )
        if keep_stored or taken:
            return UserData()
        # The claim replaces the address, so a confirm link still out for a
        # pending one is stale — drop the reservation before redeeming it
        # could overwrite what the provider just proved.
        return UserData(
            email=claim_email, email_verified=claim_verified, pending_email=""
        )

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


class EmailVerificationService(EmailVerificationServiceProtocol):
    """Prove control of an email address via signed, single-use links.

    The link is a signed payload (action, user, address) — no token column.
    Single-use falls out of the state check redemption runs anyway: a spent
    link no longer matches `email` / `pending_email` and lands on the same
    page as an expired one.
    """

    def __init__(
        self,
        *,
        transaction: TransactionProtocol,
        users: UserRepositoryProtocol,
        reminders: EmailVerificationReminderRepositoryProtocol,
        tokens: EmailTokenCodecProtocol,
        notifier: EmailVerificationNotifierProtocol,
    ) -> None:
        self._transaction = transaction
        self._users = users
        self._reminders = reminders
        self._tokens = tokens
        self._notifier = notifier

    def request_verification(self, user_slug: str) -> VerificationRequestOutcome:
        return self._request(self._users.read(user_slug), now=datetime.now(UTC))

    def count_due(self, *, now: datetime) -> int:
        return self._reminders.count_due(
            now=now, interval=EMAIL_VERIFICATION_REMINDER_INTERVAL
        )

    def send_due_reminders(self, *, now: datetime) -> int:
        # The sweep re-runs the request rather than re-mailing the link already
        # on the row: links live 24 hours and the re-nag interval is longer, so
        # the stored one is dead, and stamping the column here would race the
        # resend throttle.
        return sum(
            self._request(user, now=now) is VerificationRequestOutcome.SENT
            for user in self._reminders.list_due(
                now=now, interval=EMAIL_VERIFICATION_REMINDER_INTERVAL
            )
        )

    def _request(self, user: UserDTO, *, now: datetime) -> VerificationRequestOutcome:
        if not user.needs_email_verification:
            return VerificationRequestOutcome.NOT_NEEDED
        target = user.pending_email or user.email
        with self._transaction.atomic():
            # The throttle is claimed, not read: `user` is a snapshot the sweep
            # may have taken before a resend stamped the row, so checking it
            # here would let both send.
            if not self._users.claim_verification_send(
                user_slug=user.slug,
                now=now,
                throttle=EMAIL_VERIFICATION_RESEND_THROTTLE,
            ):
                return VerificationRequestOutcome.THROTTLED
            self._send_confirm_link(user=user, address=target)
        return VerificationRequestOutcome.SENT

    def request_change(
        self, *, user_slug: str, new_address: str
    ) -> ChangeRequestOutcome:
        user = self._users.read(user_slug)
        address = new_address.strip()
        if address and address in {user.email, user.pending_email}:
            return ChangeRequestOutcome.UNCHANGED
        if not address:
            if not user.email and not user.pending_email:
                return ChangeRequestOutcome.UNCHANGED
            with self._transaction.atomic():
                self._users.update(
                    user_slug,
                    UserData(
                        email="",
                        email_verified=False,
                        pending_email="",
                        email_verification_sent_at=None,
                    ),
                )
            return ChangeRequestOutcome.CLEARED
        if self._users.email_unavailable(
            email=address, now=datetime.now(UTC), exclude_slug=user_slug
        ):
            return ChangeRequestOutcome.TAKEN
        # A fresh change is deliberate intent, so it skips the resend
        # throttle — otherwise correcting a typo'd address would be blocked
        # by the mail just sent to the typo.
        with self._transaction.atomic():
            self._users.update(
                user_slug,
                UserData(
                    pending_email=address, email_verification_sent_at=datetime.now(UTC)
                ),
            )
            self._send_confirm_link(user=user, address=address)
            # The cancel link is the whole point of this notice, so it goes
            # only to an address someone proved they control.
            if user.deliverable_email:
                cancel_token = self._tokens.dumps(
                    EmailTokenPayload(
                        action=EmailVerificationAction.CANCEL,
                        user_id=user.pk,
                        address=address,
                    )
                )
                self._notifier.notify_email_change_requested(
                    EmailChangeRequestedNotification(
                        recipient_user_id=user.pk,
                        recipient_email=user.deliverable_email,
                        new_address=address,
                        cancel_token=cancel_token,
                    )
                )
        return ChangeRequestOutcome.REQUESTED

    def describe(self, token: str) -> EmailLinkDTO | None:
        if (resolved := self._resolve(token)) is None:
            return None
        user, payload = resolved
        if self._effect(user, payload) is None:
            return None
        return EmailLinkDTO(action=payload.action, address=payload.address)

    def redeem(self, token: str) -> RedeemOutcome:
        if (resolved := self._resolve(token)) is None:
            return RedeemOutcome.EXPIRED
        user, payload = resolved
        match effect := self._effect(user, payload):
            case None:
                return RedeemOutcome.ALREADY_USED
            case "cancel":
                with self._transaction.atomic():
                    self._users.update(user.slug, UserData(pending_email=""))
                return RedeemOutcome.CANCELLED
            case "promote":
                return self._promote_pending(user)
            case "verify":
                with self._transaction.atomic():
                    self._users.update(user.slug, UserData(email_verified=True))
                return RedeemOutcome.VERIFIED
            case _:
                assert_never(effect)

    def _resolve(self, token: str) -> tuple[UserDTO, EmailTokenPayload] | None:
        if (payload := self._tokens.loads(token)) is None:
            return None
        try:
            user = self._users.read_by_id(payload.user_id)
        except NotFoundError:
            return None
        return user, payload

    @staticmethod
    def _effect(user: UserDTO, payload: EmailTokenPayload) -> _Effect | None:
        if not payload.address:
            return None
        if payload.address == user.pending_email:
            if payload.action is EmailVerificationAction.CANCEL:
                return "cancel"
            return "promote"
        if (
            payload.action is EmailVerificationAction.CONFIRM
            and payload.address == user.email
            and not user.email_verified
        ):
            return "verify"
        return None

    def _promote_pending(self, user: UserDTO) -> RedeemOutcome:
        address = user.pending_email
        try:
            with self._transaction.savepoint():
                self._users.update(
                    user.slug,
                    UserData(email=address, email_verified=True, pending_email=""),
                )
                if user.deliverable_email:
                    self._notifier.notify_email_change_completed(
                        EmailChangeCompletedNotification(
                            recipient_user_id=user.pk,
                            recipient_email=user.deliverable_email,
                            new_address=address,
                        )
                    )
        except DatabaseConstraintError:
            # Two accounts reserved the same address and the other one
            # promoted first; the reservation is dead, so drop it.
            with self._transaction.atomic():
                self._users.update(user.slug, UserData(pending_email=""))
            return RedeemOutcome.ADDRESS_TAKEN
        return RedeemOutcome.CHANGE_APPLIED if user.email else RedeemOutcome.VERIFIED

    def _send_confirm_link(self, *, user: UserDTO, address: str) -> None:
        # The caller owns the send stamp: `_request` claims it as its throttle,
        # a change writes it alongside the pending address.
        token = self._tokens.dumps(
            EmailTokenPayload(
                action=EmailVerificationAction.CONFIRM, user_id=user.pk, address=address
            )
        )
        self._notifier.notify_email_verification(
            EmailVerificationNotification(
                recipient_user_id=user.pk, recipient_email=address, token=token
            )
        )


class ProfileService(ProfileServiceProtocol):
    def __init__(
        self,
        *,
        transaction: TransactionProtocol,
        users: UserRepositoryProtocol,
        avatar_url: AvatarUrlProviderProtocol,
    ) -> None:
        self._transaction = transaction
        self._users = users
        self._avatar_url = avatar_url

    def read(self, user_slug: str) -> UserDTO:
        return self._users.read(user_slug)

    def update(self, user_slug: str, data: UserData) -> None:
        with self._transaction.atomic():
            self._users.update(user_slug, data)

    def read_avatar(self, user_slug: str) -> AvatarPageDTO:
        user = self._users.read(user_slug)
        pictures = self._pictures(user)
        return AvatarPageDTO(
            user=user,
            pictures=pictures,
            shown_source=shown_avatar_source(user.avatar_source, pictures),
        )

    def _pictures(self, user: UserDTO) -> dict[AvatarSource, str]:
        return avatar_pictures(
            email=user.email,
            avatar_url=user.avatar_url,
            uploaded_avatar_url=user.uploaded_avatar_url,
            gravatar=self._avatar_url,
        )

    def set_avatar_source(self, user_slug: str, source: AvatarSource) -> None:
        if source not in self._pictures(self._users.read(user_slug)):
            raise AvatarSourceUnavailableError(source)
        with self._transaction.atomic():
            self._users.update(user_slug, UserData(avatar_source=source))

    def upload_avatar_photo(self, user_slug: str, photo: UploadedFileProtocol) -> None:
        # A new photo is picked to be seen, so it becomes the avatar at once.
        with self._transaction.atomic():
            self._users.set_uploaded_avatar(user_slug, photo)
            self._users.update(user_slug, UserData(avatar_source=AvatarSource.UPLOADED))

    def remove_avatar_photo(self, user_slug: str) -> None:
        # The choice stays; shown_avatar_source falls back past the missing photo.
        with self._transaction.atomic():
            self._users.set_uploaded_avatar(user_slug, "")


class CompanionsService(CompanionsServiceProtocol):
    def __init__(
        self, transaction: TransactionProtocol, companions: CompanionRepositoryProtocol
    ) -> None:
        self._transaction = transaction
        self._companions = companions

    def list_companions(self, manager_slug: str) -> list[CompanionDTO]:
        return self._companions.read_all(manager_slug)

    def read(self, *, manager_slug: str, user_slug: str) -> CompanionDTO:
        return self._companions.read(manager_slug, user_slug)

    def create(self, *, manager_slug: str, user_data: UserData) -> None:
        with self._transaction.atomic():
            self._companions.create(manager_slug, user_data=user_data)

    def update(self, *, manager_slug: str, user_slug: str, user_data: UserData) -> None:
        with self._transaction.atomic():
            self._companions.update(manager_slug, user_slug, user_data)

    def delete(self, *, manager_slug: str, user_slug: str) -> None:
        with self._transaction.atomic():
            self._companions.delete(manager_slug, user_slug)
