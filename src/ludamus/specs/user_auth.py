"""What an age declaration and a sign-in's identity claim change on an account."""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, assert_never

from ludamus.pacts.user import UserData, looks_like_email

if TYPE_CHECKING:
    from ludamus.pacts.user import AgeBand, UserDTO


@dataclass(frozen=True, slots=True)
class ConsentKept:
    """Was 16+ and stays 16+: browser consent and subscriptions stand."""


@dataclass(frozen=True, slots=True)
class SubscriptionsDropped:
    """The same range, below 16+: browser consent stands, subscriptions go."""


@dataclass(frozen=True, slots=True)
class ConsentReset:
    """A different range: the browser is asked again and subscriptions go."""


type AgeDecision = ConsentKept | SubscriptionsDropped | ConsentReset


def decide_age_change(previous: AgeBand, declared: AgeBand) -> AgeDecision:
    """Decide what declaring an age range does to consent given under the old one.

    A subscription made under one age range is no consent under another: only
    an account that was and stays 16+ keeps its subscriptions.
    """
    if previous != declared:
        return ConsentReset()
    if declared.allows_optional_features:
        return ConsentKept()
    return SubscriptionsDropped()


@dataclass(frozen=True, slots=True)
class Email:
    """An address and whether its owner proved control of it."""

    address: str
    verified: bool


@dataclass(frozen=True, slots=True)
class EmailKept:
    """The claim adds nothing to the stored address: nothing is written."""


@dataclass(frozen=True, slots=True)
class EmailConfirmed:
    """The provider proved the stored address: it becomes verified."""


@dataclass(frozen=True, slots=True)
class EmailRefused:
    """Another account holds or reserves the claimed address: nothing is written."""


@dataclass(frozen=True, slots=True)
class EmailReplaced:
    """The claimed address takes the place of the stored one."""

    email: Email


type EmailDecision = EmailKept | EmailConfirmed | EmailRefused | EmailReplaced


def decide_email_claim(*, stored: Email, claim: Email, taken: bool) -> EmailDecision:
    """Decide what the provider's email claim does to the stored address.

    `taken` says whether another account holds or reserves `claim.address`.
    """
    if not claim.address:
        return EmailKept()
    if claim.address == stored.address:
        proves_stored = claim.verified and not stored.verified
        return EmailConfirmed() if proves_stored else EmailKept()
    # A verified stored address is the user's deliberate choice; the
    # provider's claim must not revert it on the next login.
    if stored.address and stored.verified:
        return EmailKept()
    if taken:
        return EmailRefused()
    return EmailReplaced(claim)


def _email_fields(decision: EmailDecision) -> UserData:
    match decision:
        case EmailKept() | EmailRefused():
            return UserData()
        case EmailConfirmed():
            return UserData(email_verified=True)
        case EmailReplaced(email=email):
            # The claim replaces the address, so a confirm link still out for
            # a pending one is stale — drop the reservation before redeeming
            # it could overwrite what the provider just proved.
            return UserData(
                email=email.address, email_verified=email.verified, pending_email=""
            )
        case _:
            assert_never(decision)


def plan_identity_sync(
    *, user: UserDTO, claim: UserData, claim_email_taken: bool
) -> UserData:
    """Name the fields a sign-in writes onto the stored account."""
    updates = claim.copy()
    # NOTE: a None default would read the same as "" in decide_email_claim.
    claim_email = updates.pop("email", "")  # pragma: no mutate
    claim_verified = updates.pop("email_verified", False)
    if "avatar_url" in updates and updates["avatar_url"] == user.avatar_url:
        del updates["avatar_url"]
    # An email stored as `name` is a leak waiting to happen (Auth0
    # password signup). Allow a later claim to replace it; a real
    # chosen name is left alone.
    stored_name = user.name.strip()
    if "name" in updates and stored_name and not looks_like_email(stored_name):
        del updates["name"]
    decision = decide_email_claim(
        stored=Email(address=user.email, verified=user.email_verified),
        claim=Email(address=claim_email, verified=claim_verified),
        taken=claim_email_taken,
    )
    updates.update(_email_fields(decision))
    return updates
