"""Business invariants for waiting-list promotion.

Pure, IO-free rules consumed only by the `WaitlistPromotionService` mill.
`select_promotable_parties` picks which waiting parties get a freed seat,
honouring strict FIFO and the whole-party rule (a party is promoted only when
all its still-eligible members fit at once). `decide_freed_seat` says what the
picked parties get, and `decide_claim` what a claim on an offered seat does.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, ClassVar, Literal

from ludamus.pacts.enrollment import PromotionMode

if TYPE_CHECKING:
    from datetime import datetime

    from ludamus.pacts.enrollment import (
        ClaimFailure,
        OfferDTO,
        PromotionStateDTO,
        WaitingParticipantDTO,
    )

# How long a "no membership" answer stands before the ticketing API is asked
# again. Someone who buys a membership mid-event waits at most this long for
# their slots to appear.
MEMBERSHIP_CHECK_INTERVAL_MINUTES = 15


def _is_eligible(
    participant: WaitingParticipantDTO,
    *,
    host_ids: frozenset[int],
    shadowbanned_user_ids: frozenset[int],
) -> bool:
    return (
        participant.user_id not in host_ids
        and not participant.has_conflict
        and participant.user_id not in shadowbanned_user_ids
    )


def _group_into_parties(
    waiting: list[WaitingParticipantDTO],
) -> list[list[WaitingParticipantDTO]]:
    # Party order follows each party's earliest member, which — because
    # `waiting` is already FIFO by creation_time — is the order groups first
    # appear.
    parties: list[list[WaitingParticipantDTO]] = []
    index_by_group: dict[tuple[str, int], int] = {}
    for participant in waiting:
        if (group := participant.promotion_group_key) not in index_by_group:
            index_by_group[group] = len(parties)
            parties.append([])
        parties[index_by_group[group]].append(participant)
    return parties


def _initial_slots_by_owner(waiting: list[WaitingParticipantDTO]) -> dict[int, int]:
    slots_by_owner: dict[int, int] = {}
    for participant in waiting:
        if participant.recipient_user_id not in slots_by_owner:
            slots_by_owner[participant.recipient_user_id] = (
                participant.owner_slots_remaining
            )
    return slots_by_owner


def _slots_needed(members: list[WaitingParticipantDTO]) -> dict[int, int]:
    # A pass covers one distinct person per event, so a member already seated
    # elsewhere in it is counted in the owner's allowance and costs nothing.
    # Every owner keeps an entry, zero included: an overdrawn owner fits nobody.
    needed = dict.fromkeys((p.recipient_user_id for p in members), 0)
    for member in members:
        if not member.holds_event_seat:
            needed[member.recipient_user_id] += 1
    return needed


def _membership_slot_action(
    slots_needed: dict[int, int], slots_by_owner: dict[int, int]
) -> Literal["skip", "stop"] | None:
    # None when every member fits their owner's remaining membership slots.
    shortfall = [
        owner
        for owner, needed in slots_needed.items()
        if needed > slots_by_owner[owner]
    ]
    if not shortfall:
        return None
    if all(slots_by_owner[owner] <= 0 for owner in shortfall):
        return "skip"
    return "stop"


def select_promotable_parties(
    state: PromotionStateDTO,
) -> list[list[WaitingParticipantDTO]]:
    # Walks parties front-to-back filling the seats left. A party with no
    # still-eligible members (conflict / presenter / shadowban) or no remaining
    # membership slots is skipped — it can never be promoted now, so it does not
    # hold the line. Otherwise the party is promoted only if all its eligible
    # members fit the remaining seats *and* membership allowance at once; the
    # first eligible party that does not fit stops the walk (no leapfrogging).
    seats_remaining = state.seats.seats_left
    selected: list[list[WaitingParticipantDTO]] = []
    slots_by_owner = _initial_slots_by_owner(state.waiting)

    for party in _group_into_parties(state.waiting):
        eligible = [
            p
            for p in party
            if _is_eligible(
                p,
                host_ids=state.host_ids,
                shadowbanned_user_ids=state.shadowbanned_user_ids,
            )
        ]
        if not eligible:
            continue
        slots_needed = _slots_needed(eligible)
        match _membership_slot_action(slots_needed, slots_by_owner):
            case "skip":
                continue
            case "stop":
                break
        if len(eligible) > seats_remaining:
            break
        selected.append(eligible)
        seats_remaining -= len(eligible)
        for owner, count in slots_needed.items():
            slots_by_owner[owner] -= count

    return selected


@dataclass(frozen=True, slots=True)
class SessionStarted:
    """The session has begun: a seat freed now stays empty."""


@dataclass(frozen=True, slots=True)
class NobodyFits:
    """No waiting party fits the seats and passes left: nothing is written."""


@dataclass(frozen=True, slots=True)
class SeatsConfirmed:
    """The parties are seated at once."""

    parties: list[list[WaitingParticipantDTO]]


@dataclass(frozen=True, slots=True)
class SeatsOffered:
    """The parties' seats are held until each claims its offer or it lapses."""

    parties: list[list[WaitingParticipantDTO]]
    expires_at: datetime


type FreedSeatDecision = SessionStarted | NobodyFits | SeatsConfirmed | SeatsOffered


def decide_freed_seat(state: PromotionStateDTO, *, now: datetime) -> FreedSeatDecision:
    """Decide who gets the seats a session has free, and how.

    `state` is read under the session lock. An offer that could outlive the
    start would hold the seat empty through the session, so the party is
    seated instead.
    """
    if now >= state.start_time:
        return SessionStarted()
    if not (parties := select_promotable_parties(state)):
        return NobodyFits()
    expires_at = now + state.offer_claim_window
    if state.promotion_mode is PromotionMode.AUTO or expires_at > state.start_time:
        return SeatsConfirmed(parties)
    return SeatsOffered(parties, expires_at)


def offer_lapsed(expires_at: datetime, *, now: datetime) -> bool:
    """Say whether an offer is past its deadline; the deadline itself counts."""
    return now > expires_at


@dataclass(frozen=True, slots=True)
class ClaimExpired:
    """The claim came after the deadline: the sweep drops the offer."""

    reason: ClassVar[ClaimFailure | None] = "expired"
    refill: ClassVar[bool] = False


@dataclass(frozen=True, slots=True)
class HostReleased:
    """Someone in the offer now hosts the session: the whole offer is dropped."""

    hosting: frozenset[int]
    reason: ClassVar[ClaimFailure | None] = "host"
    refill: ClassVar[bool] = True


@dataclass(frozen=True, slots=True)
class ClashReleased:
    """Someone in the offer holds an overlapping seat: the offer is dropped."""

    clashing: frozenset[int]
    reason: ClassVar[ClaimFailure | None] = "conflict"
    refill: ClassVar[bool] = True


@dataclass(frozen=True, slots=True)
class Claimed:
    """The whole party takes its seats."""

    reason: ClassVar[ClaimFailure | None] = None
    refill: ClassVar[bool] = False


type ClaimDecision = ClaimExpired | HostReleased | ClashReleased | Claimed


def decide_claim(
    offer: OfferDTO, *, clashing: frozenset[int], now: datetime
) -> ClaimDecision:
    """Decide what a claim on `offer` does.

    `clashing` holds the people in the offer who have a seat that overlaps
    it, read under the same locks as the offer. A party moves as one, as it
    was promoted and as it declines: one host or one clash releases the whole
    offer, and `refill` says the seats go to the next party.
    """
    if offer_lapsed(offer.offer_expires_at, now=now):
        return ClaimExpired()
    if hosting := offer.host_ids.intersection(offer.user_ids):
        return HostReleased(hosting)
    if clashing:
        return ClashReleased(clashing)
    return Claimed()


def is_valid_window_period(*, start_time: datetime, end_time: datetime) -> bool:
    return start_time < end_time
