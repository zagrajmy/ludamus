"""Crowd subdomain contracts.

User identity (DTOs, data, repository protocols) and account lifecycle.
First lifecycle feature: claiming a managed companion profile — turning a
login-less companion row into the intended person's own self-login account,
on the same row, so enrollment history is preserved.
"""

import hashlib
from datetime import datetime, timedelta
from enum import StrEnum
from typing import TYPE_CHECKING, Protocol, TypedDict
from urllib.parse import urlencode
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from ludamus.pacts.ids import UserId

if TYPE_CHECKING:
    from ludamus.pacts.images import UploadedFileProtocol

MAX_CONNECTED_USERS = 6  # Maximum number of connected users per manager
MAX_AVATAR_URL_LENGTH = 500  # Column width; a longer provider URL is dropped
# Column width; a longer proposal answer stays on the proposal only.
PROFILE_DISCORD_USERNAME_MAX_LENGTH = 150
MIN_ACCOUNT_AGE = 13

# Signed verification links live this long. Shared contract: the token codec
# enforces it on read, and the repository's pending-address reservation
# (`email_unavailable`) expires with it, so nothing needs a cleanup job.
EMAIL_LINK_MAX_AGE = timedelta(hours=24)


class AgeBand(StrEnum):
    UNKNOWN = "unknown"
    THIRTEEN_TO_FIFTEEN = "13_15"
    SIXTEEN_PLUS = "16_plus"

    @property
    def is_confirmed(self) -> bool:
        return self is not AgeBand.UNKNOWN

    @property
    def allows_optional_features(self) -> bool:
        """Analytics, session recordings and promotional email: 16+ only."""
        return self is AgeBand.SIXTEEN_PLUS


class AgeBandRequiredError(ValueError):
    """An age range was confirmed as UNKNOWN, which is no answer at all."""


class AvatarSource(StrEnum):
    UPLOADED = "uploaded"
    PROVIDER = "provider"
    GRAVATAR = "gravatar"


class UserType(StrEnum):
    ACTIVE = "active"
    CONNECTED = "connected"
    ANONYMOUS = "anonymous"


class UserDTO(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    age_band: AgeBand
    privacy_revision: UUID
    avatar_url: str
    date_joined: datetime
    discord_username: str
    email: str
    email_verified: bool = False
    email_verification_sent_at: datetime | None = None
    pending_email: str = ""
    full_name: str
    is_active: bool
    is_authenticated: bool
    is_staff: bool
    is_superuser: bool
    name: str
    pk: UserId
    slug: str
    uploaded_avatar_url: str
    avatar_source: AvatarSource
    user_type: UserType
    username: str

    @property
    def deliverable_email(self) -> str:
        # The notifier resolves the proven address for every other mail; the
        # email-lifecycle notices need it up front, because they decide
        # whether to raise a notification at all from it.
        return self.email if self.email_verified else ""

    @property
    def needs_email_verification(self) -> bool:
        return bool(self.pending_email or (self.email and not self.email_verified))


class CompanionDTO(UserDTO):
    # The claim token is a bearer credential for taking over the profile, so
    # it lives only on the manager-facing companion read model — never on
    # the app-wide UserDTO.
    claim_token: str = ""


class UserData(TypedDict, total=False):
    age_band: AgeBand
    privacy_revision: UUID
    avatar_url: str
    discord_username: str
    email: str
    email_verified: bool
    email_verification_sent_at: datetime | None
    pending_email: str
    is_active: bool
    language: str
    name: str
    password: str
    slug: str
    avatar_source: AvatarSource
    user_type: UserType
    username: str


class UserRepositoryProtocol(Protocol):
    @staticmethod
    def create(user_data: UserData) -> None: ...
    def read(self, slug: str) -> UserDTO: ...
    def read_by_id(self, pk: int) -> UserDTO: ...
    def read_by_ids(self, pks: list[int]) -> list[UserDTO]: ...
    def read_by_username(self, username: str) -> UserDTO: ...
    @staticmethod
    def lock_username(username: str) -> None: ...
    def read_by_email(self, email: str) -> UserDTO: ...
    @staticmethod
    def update(user_slug: str, user_data: UserData) -> None: ...
    @staticmethod
    def set_uploaded_avatar(
        user_slug: str, avatar: UploadedFileProtocol | str
    ) -> None: ...
    @staticmethod
    def set_age_band(user_slug: str, age_band: AgeBand) -> AgeBand: ...
    @staticmethod
    def email_unavailable(
        *, email: str, now: datetime, exclude_slug: str | None = None
    ) -> bool: ...
    @staticmethod
    def claim_verification_send(
        *, user_slug: str, now: datetime, throttle: timedelta
    ) -> bool: ...
    @staticmethod
    def fill_discord_username(user_slug: str, discord_username: str) -> bool: ...
    @staticmethod
    def slug_exists(slug: str) -> bool: ...


class CompanionRepositoryProtocol(Protocol):
    @staticmethod
    def create(manager_slug: str, user_data: UserData) -> None: ...
    @staticmethod
    def read_all(manager_slug: str) -> list[CompanionDTO]: ...
    @staticmethod
    def read(manager_slug: str, user_slug: str) -> CompanionDTO: ...
    @staticmethod
    def delete(manager_slug: str, user_slug: str) -> None: ...
    @staticmethod
    def update(manager_slug: str, user_slug: str, user_data: UserData) -> None: ...


class ClaimableProfileDTO(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    name: str
    slug: str
    manager_name: str


class ClaimOutcome(StrEnum):
    CONVERTED = "converted"
    ALREADY_AUTHENTICATED = "already_authenticated"
    INVALID = "invalid"


class ClaimResultDTO(BaseModel):
    outcome: ClaimOutcome
    user_slug: str = ""


class ClaimRepositoryProtocol(Protocol):
    @staticmethod
    def issue_token(*, manager_slug: str, user_slug: str, token: str) -> bool: ...
    @staticmethod
    def read_claimable(token: str) -> ClaimableProfileDTO | None: ...
    @staticmethod
    def username_exists(username: str) -> bool: ...
    @staticmethod
    def convert(*, token: str, username: str) -> str | None: ...


class ClaimServiceProtocol(Protocol):
    def issue(self, *, manager_slug: str, user_slug: str) -> str | None: ...
    def read_claimable(self, token: str) -> ClaimableProfileDTO | None: ...
    def redeem(self, *, token: str, username: str) -> ClaimResultDTO: ...


class SphereDomainRepositoryProtocol(Protocol):
    @staticmethod
    def domain_exists(domain: str) -> bool: ...


class IdentityDTO(BaseModel):
    """A signed-in person as the identity provider (WorkOS) reports them."""

    provider_user_id: str
    email: str
    email_verified: bool
    name: str
    avatar_url: str
    # The Auth0 user_id the WorkOS import carried over as external_id; empty
    # for anyone who signed up after the move.
    legacy_id: str


class AuthenticationDTO(BaseModel):
    identity: IdentityDTO
    # The AuthKit session behind this login, needed to end it at logout.
    session_id: str


class LoginDTO(BaseModel):
    user: UserDTO
    claim_outcome: ClaimOutcome | None = None
    session_id: str
    # The provider's address collided with another account's, so the new
    # account was created without one; the login callback tells the user.
    email_conflict: bool = False


class IdentityRejectedError(Exception):
    """The identity provider refused the authorization code."""


class IdentityProviderProtocol(Protocol):
    def authorization_url(
        self, *, redirect_uri: str, state: str, sign_up: bool
    ) -> str: ...
    def authenticate(self, code: str) -> AuthenticationDTO: ...
    def logout_url(self, *, session_id: str, return_to: str) -> str: ...


class CrowdAuthServiceProtocol(Protocol):
    def login_url(self, *, redirect_uri: str, state: str, sign_up: bool) -> str: ...
    def authenticate(self, code: str) -> AuthenticationDTO: ...
    def has_account(self, identity: IdentityDTO) -> bool: ...
    def complete_login(
        self,
        *,
        authentication: AuthenticationDTO,
        claim_token: str = "",
        age_band: AgeBand = AgeBand.UNKNOWN,
    ) -> LoginDTO: ...
    def logout_url(self, *, session_id: str, return_to: str) -> str: ...
    def confirm_age(self, *, user_slug: str, age_band: AgeBand) -> bool: ...
    def disable_underage_account(self, user_slug: str) -> None: ...
    def reject_signup(self, identity: IdentityDTO) -> None: ...
    def is_known_sphere_domain(self, domain: str) -> bool: ...


class AvatarUrlProviderProtocol(Protocol):
    def __call__(self, email: str, /) -> str | None: ...


def looks_like_email(value: str) -> bool:
    """Return whether `value` is shaped like an email address, not a person name."""
    text = value.strip()
    if text.count("@") != 1 or " " in text:
        return False
    local, _, domain = text.partition("@")
    return bool(local) and "." in domain


def email_local_part(email: str) -> str:
    """Return the part before `@`, or empty when `email` has no usable local part."""
    local, sep, _domain = email.strip().partition("@")
    return local.strip() if sep else ""


def public_display_name(*, name: str, email: str = "") -> str:
    """Return a name safe to show publicly — never a raw email address.

    Prefers a non-email `name`. When the stored name *is* an email (Auth0
    often copies the address into `name` on password signup), falls back to
    the local-part of `email` or of that name. Callers that need a non-empty
    label layer their own default on top.
    """
    candidate = (name or "").strip()
    if candidate and not looks_like_email(candidate):
        return candidate
    for source in (email, candidate):
        if local := email_local_part(source):
            return local
    return ""


def gravatar_url(email: str) -> str | None:
    if not email:
        return None
    email = email.strip().lower()
    digest = hashlib.sha256(email.encode("utf-8")).hexdigest()
    params = urlencode({"s": "64", "d": "blank"})
    return f"https://www.gravatar.com/avatar/{digest}?{params}"


def no_gravatar(_email: str) -> None:
    # NOTE: the chat draws initials where a picture is missing, and a Gravatar
    # URL is never missing (d=blank serves a transparent square), so the chat
    # asks for avatars without one.
    return None


def avatar_pictures(
    *,
    email: str,
    avatar_url: str,
    uploaded_avatar_url: str,
    gravatar: AvatarUrlProviderProtocol = gravatar_url,
) -> dict[AvatarSource, str]:
    """Map each source that has a picture to its URL; leave out the others."""
    pictures = {
        AvatarSource.UPLOADED: uploaded_avatar_url,
        AvatarSource.PROVIDER: avatar_url,
        AvatarSource.GRAVATAR: gravatar(email) or "",
    }
    return {source: url for source, url in pictures.items() if url}


def shown_avatar_source(
    chosen: AvatarSource, pictures: dict[AvatarSource, str]
) -> AvatarSource | None:
    # The one avatar rule: the member's choice, unless it has no picture;
    # then the provider picture, then Gravatar.
    fallbacks = (chosen, AvatarSource.PROVIDER, AvatarSource.GRAVATAR)
    return next((source for source in fallbacks if source in pictures), None)


def display_avatar_url(
    *,
    email: str,
    avatar_url: str,
    uploaded_avatar_url: str,
    avatar_source: AvatarSource,
    gravatar: AvatarUrlProviderProtocol = gravatar_url,
) -> str:
    pictures = avatar_pictures(
        email=email,
        avatar_url=avatar_url,
        uploaded_avatar_url=uploaded_avatar_url,
        gravatar=gravatar,
    )
    shown = shown_avatar_source(avatar_source, pictures)
    return pictures[shown] if shown else ""


class AvatarSourceUnavailableError(ValueError):
    """The chosen avatar source has no picture behind it for this member."""


class AvatarPageDTO(BaseModel):
    user: UserDTO
    # Only sources with a picture, in the order the page offers them.
    pictures: dict[AvatarSource, str]
    shown_source: AvatarSource | None


class ProfileServiceProtocol(Protocol):
    def read(self, user_slug: str) -> UserDTO: ...
    def update(self, user_slug: str, data: UserData) -> None: ...
    def read_avatar(self, user_slug: str) -> AvatarPageDTO: ...
    def set_avatar_source(self, user_slug: str, source: AvatarSource) -> None: ...
    def upload_avatar_photo(
        self, user_slug: str, photo: UploadedFileProtocol
    ) -> None: ...
    def remove_avatar_photo(self, user_slug: str) -> None: ...


class EmailVerificationAction(StrEnum):
    CONFIRM = "confirm"
    CANCEL = "cancel"


class EmailTokenPayload(BaseModel):
    # `action` and `address` are signed in, so a link only performs the action
    # it was minted for and only against the address it was mailed to. The
    # aliases are the wire keys and keep the link short.
    model_config = ConfigDict(populate_by_name=True)

    action: EmailVerificationAction = Field(alias="act")
    user_id: int = Field(alias="uid")
    address: str = Field(alias="addr")


class EmailTokenCodecProtocol(Protocol):
    def dumps(self, payload: EmailTokenPayload) -> str: ...
    def loads(self, token: str) -> EmailTokenPayload | None: ...


class RedeemOutcome(StrEnum):
    VERIFIED = "verified"
    CHANGE_APPLIED = "change_applied"
    CANCELLED = "cancelled"
    EXPIRED = "expired"
    ALREADY_USED = "already_used"
    ADDRESS_TAKEN = "address_taken"


class VerificationRequestOutcome(StrEnum):
    SENT = "sent"
    THROTTLED = "throttled"
    NOT_NEEDED = "not_needed"


class ChangeRequestOutcome(StrEnum):
    REQUESTED = "requested"
    UNCHANGED = "unchanged"
    CLEARED = "cleared"
    TAKEN = "taken"


class EmailLinkDTO(BaseModel):
    action: EmailVerificationAction
    address: str


class EmailVerificationNotification(BaseModel):
    recipient_user_id: int
    recipient_email: str
    token: str


class EmailChangeRequestedNotification(BaseModel):
    recipient_user_id: int
    recipient_email: str  # the pre-change address
    new_address: str
    cancel_token: str


class EmailChangeCompletedNotification(BaseModel):
    recipient_user_id: int
    recipient_email: str  # the pre-change address
    new_address: str


class EmailVerificationNotifierProtocol(Protocol):
    def notify_email_verification(
        self, notification: EmailVerificationNotification
    ) -> None: ...
    def notify_email_change_requested(
        self, notification: EmailChangeRequestedNotification
    ) -> None: ...
    def notify_email_change_completed(
        self, notification: EmailChangeCompletedNotification
    ) -> None: ...


class EmailVerificationServiceProtocol(Protocol):
    def request_verification(self, user_slug: str) -> VerificationRequestOutcome: ...
    def count_due(self, *, now: datetime) -> int: ...
    def send_due_reminders(self, *, now: datetime) -> int: ...
    def request_change(
        self, *, user_slug: str, new_address: str
    ) -> ChangeRequestOutcome: ...
    def describe(self, token: str) -> EmailLinkDTO | None: ...
    def redeem(self, token: str) -> RedeemOutcome: ...


class EmailVerificationReminderRepositoryProtocol(Protocol):
    @staticmethod
    def count_due(*, now: datetime, interval: timedelta) -> int: ...
    @staticmethod
    def list_due(*, now: datetime, interval: timedelta) -> list[UserDTO]: ...


class CompanionsServiceProtocol(Protocol):
    def list_companions(self, manager_slug: str) -> list[CompanionDTO]: ...
    def read(self, *, manager_slug: str, user_slug: str) -> CompanionDTO: ...
    def create(self, *, manager_slug: str, user_data: UserData) -> None: ...
    def update(
        self, *, manager_slug: str, user_slug: str, user_data: UserData
    ) -> None: ...
    def delete(self, *, manager_slug: str, user_slug: str) -> None: ...
