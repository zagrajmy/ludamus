"""What a member's enrollment submit does, decided under the seat locks.

`decide_submit` takes the requests planned from the page and everything read
under the locks, and names the refusal or what each person gets. Consumed
only by the `MemberSubmitService` mill.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING

from ludamus.pacts.enrollment import (
    OCCUPYING_PARTICIPATION_STATUSES,
    SessionParticipationStatus,
)
from ludamus.pacts.enrollment_member import EnrollmentChoice, SkipReason

if TYPE_CHECKING:
    from collections.abc import Mapping, Sequence

    from ludamus.pacts.enrollment_member import AllowanceRefusal, EnrollRequest
    from ludamus.pacts.user import UserDTO

_STATUS_BY_CHOICE = {
    EnrollmentChoice.ENROLL: SessionParticipationStatus.CONFIRMED,
    EnrollmentChoice.WAITLIST: SessionParticipationStatus.WAITING,
}


@dataclass(frozen=True, slots=True)
class GuestChange:
    """How many +N guests a submit adds or sends away; never both."""

    arriving: int = 0
    leaving: int = 0

    def __bool__(self) -> bool:
        return bool(self.arriving or self.leaving)


def guest_change(*, target: int | None, current: int) -> GuestChange:
    """Turn the headcount the form posted into guests arriving or leaving.

    The form posts an absolute target, so a replayed submit is a no-op
    instead of more guests. No target leaves the headcount as it is.
    """
    if target is None:
        return GuestChange()
    return GuestChange(
        arriving=max(target - current, 0), leaving=max(current - target, 0)
    )


@dataclass(frozen=True, slots=True)
class SeatLimits:
    """The seats the session holds and the limits its open windows set."""

    # CONFIRMED and OFFERED rows: both hold a seat.
    enrolled: int
    # Under the windows that admit the actor; 0 when none does.
    member_limit: int
    # Under any window that can seat the session; None when none can.
    session_limit: int | None

    def member_room(self, *, freed: int) -> int:
        return max(0, self.member_limit - (self.enrolled - freed))

    def session_room(self, *, freed: int) -> int:
        # With no window seating the session, only a seat this submit frees
        # can be taken again.
        if self.session_limit is None:
            return freed
        return max(0, self.session_limit - (self.enrolled - freed))


@dataclass(frozen=True, slots=True)
class SubmitState:
    """Everything a submit reads under the session and people locks."""

    # Each asked person's row on the session, by user id; nobody without one.
    statuses: Mapping[int, str]
    limits: SeatLimits
    host_ids: frozenset[int]
    # The presenter's shadowbanned players.
    shadowbanned: frozenset[int]
    # Who holds a seat overlapping this session.
    conflicted: frozenset[int]
    # Why the passes no longer cover the newcomers; None when they do.
    refusal: AllowanceRefusal | None


@dataclass(frozen=True, slots=True)
class NothingToChange:
    """Everyone asked about is where the submit wants them: nothing is written."""


@dataclass(frozen=True, slots=True)
class PassesSpent:
    """The passes ran out between the form's check and the locks."""

    refusal: AllowanceRefusal


@dataclass(frozen=True, slots=True)
class SeatsShort:
    """The session has fewer seats than the submit needs: nothing is written."""

    requested: int
    available: int
    # False when the account holders alone do not fit their windows.
    blame_guests: bool


@dataclass(frozen=True, slots=True)
class Cancelled:
    """The person's row is released."""

    user: UserDTO


@dataclass(frozen=True, slots=True)
class Skipped:
    """The person stays where they are, and the submit says why."""

    user: UserDTO
    reason: SkipReason


@dataclass(frozen=True, slots=True)
class Seated:
    """The person takes a seat."""

    user: UserDTO
    # No row before this submit.
    fresh: bool
    party_member: bool = False


@dataclass(frozen=True, slots=True)
class Waitlisted:
    """The person takes a place on the waiting list."""

    user: UserDTO
    fresh: bool
    party_member: bool = False


@dataclass(frozen=True, slots=True)
class Held:
    """A seat is held until the person accepts it; they are never seated directly."""

    user: UserDTO


type PersonOutcome = Cancelled | Skipped | Seated | Waitlisted | Held


@dataclass(frozen=True, slots=True)
class Taken:
    """The submit is written: each person's outcome, in write order."""

    people: tuple[PersonOutcome, ...]
    guests: GuestChange
    # A confirmed or held seat was given up: the next waiter is promoted.
    freed_seat: bool

    @property
    def held(self) -> tuple[UserDTO, ...]:
        return tuple(person.user for person in self.people if isinstance(person, Held))

    @property
    def signed_up(self) -> tuple[tuple[int, str], ...]:
        # Only a brand-new row or a held seat is a sign-up worth warning a
        # presenter about.
        return tuple(
            (person.user.pk, person.user.full_name)
            for person in self.people
            if isinstance(person, Held)
            or (isinstance(person, Seated | Waitlisted) and person.fresh)
        )

    @property
    def announced(self) -> tuple[tuple[UserDTO, bool], ...]:
        # Party members newly seated for them, with whether they only wait.
        return tuple(
            (person.user, isinstance(person, Waitlisted))
            for person in self.people
            if isinstance(person, Seated | Waitlisted)
            and person.fresh
            and person.party_member
        )


type SubmitDecision = NothingToChange | PassesSpent | SeatsShort | Taken


def skip_reason(
    *,
    user_id: int,
    host_ids: frozenset[int],
    shadowbanned: bool,
    conflicted: bool,
    choice: EnrollmentChoice,
    holds_row: bool,
    needs_accept: bool,
) -> SkipReason | None:
    """Name why a submit leaves this person where they are, if it does.

    Returns:
        The reason the person is skipped, or None when they are seated.
    """
    if user_id in host_ids:
        return SkipReason.SESSION_HOST
    # Shadowbanned: skipped with a neutral reason that reveals nothing.
    if shadowbanned:
        return SkipReason.NOT_AVAILABLE
    if choice == EnrollmentChoice.ENROLL and conflicted:
        return SkipReason.TIME_CONFLICT
    if needs_accept and holds_row:
        return SkipReason.MANAGES_OWN
    return None


def _already_so(request: EnrollRequest, statuses: Mapping[int, str]) -> bool:
    # A held seat is never "already so": skip_reason says why it is skipped.
    if request.needs_accept:
        return False
    status = _STATUS_BY_CHOICE.get(request.choice)
    return status is not None and statuses.get(request.user.pk) == status


def _cancels_first(request: EnrollRequest) -> bool:
    return request.choice != EnrollmentChoice.CANCEL


def _frees_seat(request: EnrollRequest, statuses: Mapping[int, str]) -> bool:
    return (
        request.choice == EnrollmentChoice.CANCEL
        and statuses.get(request.user.pk) in OCCUPYING_PARTICIPATION_STATUSES
    )


def _shortage(
    requests: Sequence[EnrollRequest],
    guests: GuestChange,
    limits: SeatLimits,
    *,
    freed: int,
) -> SeatsShort | None:
    members = sum(request.choice == EnrollmentChoice.ENROLL for request in requests)
    if not (wanted := members + guests.arriving):
        return None
    # Account holders take seats under their own windows; guests under any
    # window that can seat the session at all.
    if members > (member_room := limits.member_room(freed=freed)):
        return SeatsShort(requested=members, available=member_room, blame_guests=False)
    if wanted > (available := limits.session_room(freed=freed)):
        return SeatsShort(requested=wanted, available=available, blame_guests=True)
    return None


def _person(request: EnrollRequest, state: SubmitState) -> PersonOutcome:
    user = request.user
    holds_row = user.pk in state.statuses
    if request.choice == EnrollmentChoice.CANCEL:
        if holds_row:
            return Cancelled(user)
        return Skipped(user, SkipReason.NO_ENROLLMENT_TO_CANCEL)
    reason = skip_reason(
        user_id=user.pk,
        host_ids=state.host_ids,
        shadowbanned=user.pk in state.shadowbanned,
        conflicted=user.pk in state.conflicted,
        choice=request.choice,
        holds_row=holds_row,
        needs_accept=request.needs_accept,
    )
    if reason is not None:
        return Skipped(user, reason)
    if request.needs_accept:
        return Held(user)
    if request.choice == EnrollmentChoice.ENROLL:
        return Seated(user, fresh=not holds_row, party_member=request.is_party_member)
    return Waitlisted(user, fresh=not holds_row, party_member=request.is_party_member)


def decide_submit(
    requests: Sequence[EnrollRequest], guests: GuestChange, state: SubmitState
) -> SubmitDecision:
    """Decide what a submit does to each person it asks about.

    `state` is read under the session lock and the locks of everyone asked
    about, so each person's row is as the submit will find it. Cancellations
    come first: a seat freed in this batch is there for a companion enrolling
    in the same submit.
    """
    if state.refusal is not None:
        return PassesSpent(state.refusal)
    # A request read before an earlier submit seated the same person asks for
    # what is already true. Counting them again would refuse the second click
    # for the seat the first one took.
    live = [request for request in requests if not _already_so(request, state.statuses)]
    if requests and not live and not guests:
        return NothingToChange()
    freed_rows = sum(_frees_seat(request, state.statuses) for request in live)
    if (
        short := _shortage(
            live, guests, state.limits, freed=guests.leaving + freed_rows
        )
    ) is not None:
        return short
    return Taken(
        people=tuple(
            _person(request, state) for request in sorted(live, key=_cancels_first)
        ),
        guests=guests,
        freed_seat=bool(guests.leaving or freed_rows),
    )
