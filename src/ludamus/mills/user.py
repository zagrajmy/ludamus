"""Crowd subdomain business logic.

Profiles and account lifecycle. Django-free; receives specific repo protocols
plus a transaction. First feature: claiming a managed profile.
"""

from __future__ import annotations

import secrets
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Literal, assert_never

from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.services import DatabaseConstraintError
from ludamus.pacts.user import (
    AvatarPageDTO,
    AvatarSource,
    AvatarSourceUnavailableError,
    ChangeRequestOutcome,
    ClaimOutcome,
    ClaimResultDTO,
    ClaimServiceProtocol,
    CompanionsServiceProtocol,
    EmailChangeCompletedNotification,
    EmailChangeRequestedNotification,
    EmailLinkDTO,
    EmailTokenPayload,
    EmailVerificationAction,
    EmailVerificationNotification,
    EmailVerificationServiceProtocol,
    ProfileServiceProtocol,
    RedeemOutcome,
    UserData,
    UserType,
    VerificationRequestOutcome,
    avatar_pictures,
    shown_avatar_source,
)
from ludamus.specs.email_verification import (
    EMAIL_VERIFICATION_REMINDER_INTERVAL,
    EMAIL_VERIFICATION_RESEND_THROTTLE,
)

if TYPE_CHECKING:
    from ludamus.pacts.images import UploadedFileProtocol
    from ludamus.pacts.services import TransactionProtocol
    from ludamus.pacts.user import (
        AvatarUrlProviderProtocol,
        ClaimableProfileDTO,
        ClaimRepositoryProtocol,
        CompanionDTO,
        CompanionRepositoryProtocol,
        EmailTokenCodecProtocol,
        EmailVerificationNotifierProtocol,
        EmailVerificationReminderRepositoryProtocol,
        UserDTO,
        UserRepositoryProtocol,
    )

type _Effect = Literal["cancel", "promote", "verify"]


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
