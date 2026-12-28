"""Waiting-list promotion: who gets a freed seat, and what a claim does.

The rules are `decide_freed_seat` and `decide_claim` in specs. The service
locks, reads the session or the offer, asks for the decision and writes what
it says. Notifications and expiry timers fire only after the write commits.
"""

from __future__ import annotations

import logging
from datetime import UTC, datetime
from typing import TYPE_CHECKING, assert_never

from ludamus.mills.user import mint_claim_token
from ludamus.pacts.enrollment import (
    ClaimResult,
    HeldSeatData,
    OfferNotification,
    PromotionNotification,
    PromotionResult,
    distinct_recipients,
)
from ludamus.pacts.party import HeldSeatNotification
from ludamus.specs.enrollment import (
    Claimed,
    ClaimExpired,
    ClashReleased,
    HostReleased,
    NobodyFits,
    SeatsConfirmed,
    SeatsOffered,
    SessionStarted,
    decide_claim,
    decide_freed_seat,
    offer_lapsed,
)

if TYPE_CHECKING:
    from collections.abc import Callable

    from ludamus.pacts.enrollment import (
        OfferDTO,
        OfferExpirySchedulerProtocol,
        ParticipationPromotionRepositoryProtocol,
        PromotionStateDTO,
        SeatHoldRequest,
        UserNotifierProtocol,
        WaitingParticipantDTO,
    )
    from ludamus.pacts.services import TransactionProtocol

logger = logging.getLogger(__name__)


def _now() -> datetime:
    return datetime.now(UTC)


def _party_recipients(party: list[WaitingParticipantDTO]) -> list[int]:
    return distinct_recipients(p.recipient_user_id for p in party)


class WaitlistPromotionService:
    def __init__(
        self,
        transaction: TransactionProtocol,
        participations: ParticipationPromotionRepositoryProtocol,
        notifier: UserNotifierProtocol,
        scheduler: OfferExpirySchedulerProtocol,
    ) -> None:
        self._transaction = transaction
        self._participations = participations
        self._notifier = notifier
        self._scheduler = scheduler

    def fill_freed_seats(self, *, session_id: int) -> PromotionResult:
        # Idempotent / re-entrant: lock the session, read it and write what
        # `decide_freed_seat` says. Notifications and expiry timers fire only
        # after the mutation commits.
        promotions: list[PromotionNotification] = []
        offers: list[OfferNotification] = []
        expiries: list[tuple[int, datetime]] = []
        result = PromotionResult()

        with self._transaction.atomic():
            if (state := self._participations.lock_and_read_state(session_id)) is None:
                logger.info(
                    "Session %s promotes nobody: it is gone or unscheduled", session_id
                )
                return result
            now = _now()
            decision = decide_freed_seat(state, now=now)
            match decision:
                case SessionStarted():
                    logger.info(
                        "Session %s promotes nobody: it has already started", session_id
                    )
                case NobodyFits():
                    logger.info(
                        "Session %s promotes nobody: %s seats free, %s waiting, "
                        "mode %s",
                        session_id,
                        state.seats.seats_left,
                        len(state.waiting),
                        state.promotion_mode.value,
                    )
                case SeatsConfirmed(parties=parties):
                    self._confirm(parties, state, result, promotions)
                case SeatsOffered(parties=parties, expires_at=expires_at):
                    self._offer(
                        parties,
                        state,
                        result,
                        offers,
                        expiries,
                        offered_at=now,
                        expires_at=expires_at,
                    )
                case _:
                    assert_never(decision)

        for promotion in promotions:
            self._notifier.notify_promoted(promotion)
        for offer in offers:
            self._notifier.notify_offered(offer)
        for participation_id, run_at in expiries:
            self._scheduler.schedule_expiry(
                participation_id=participation_id, run_at=run_at
            )

        return result

    def _confirm(
        self,
        parties: list[list[WaitingParticipantDTO]],
        state: PromotionStateDTO,
        result: PromotionResult,
        promotions: list[PromotionNotification],
    ) -> None:
        for party in parties:
            ids = [p.participation_id for p in party]
            self._participations.confirm(ids)
            result.promoted.extend(ids)
            promotions.extend(
                PromotionNotification(
                    recipient_user_id=recipient_id,
                    session_id=state.session_id,
                    session_title=state.session_title,
                    event_slug=state.event_slug,
                )
                for recipient_id in _party_recipients(party)
            )

    def _offer(
        self,
        parties: list[list[WaitingParticipantDTO]],
        state: PromotionStateDTO,
        result: PromotionResult,
        offers: list[OfferNotification],
        expiries: list[tuple[int, datetime]],
        *,
        offered_at: datetime,
        expires_at: datetime,
    ) -> None:
        for party in parties:
            ids = [p.participation_id for p in party]
            token = mint_claim_token()
            self._participations.offer(
                ids,
                offered_at=offered_at,
                offer_expires_at=expires_at,
                claim_token=token,
            )
            result.offered.extend(ids)
            offers.extend(
                OfferNotification(
                    recipient_user_id=recipient_id,
                    session_id=state.session_id,
                    session_title=state.session_title,
                    event_slug=state.event_slug,
                    claim_token=token,
                    offer_expires_at=expires_at,
                )
                for recipient_id in _party_recipients(party)
            )
            expiries.append((ids[0], expires_at))

    def hold_seat(self, *, hold: SeatHoldRequest) -> None:
        # A held seat is an OFFERED row with a personal claim token — the same
        # shape a waitlist offer uses — so claiming, declining, and expiry all
        # ride the existing offer machinery and release only this seat. The
        # notification is written with the row (it must roll back together);
        # the expiry timer is armed after, like fill_freed_seats does.
        now = _now()
        with self._transaction.atomic():
            expires_at = now + self._participations.read_offer_claim_window(
                hold.session_id
            )
            token = mint_claim_token()
            participation_id = self._participations.create_offered(
                HeldSeatData(
                    session_id=hold.session_id,
                    user_id=hold.user_id,
                    party_id=hold.party_id,
                    offered_at=now,
                    offer_expires_at=expires_at,
                    claim_token=token,
                )
            )
            self._notifier.notify_seat_held(
                HeldSeatNotification(
                    recipient_user_id=hold.user_id,
                    actor_name=hold.actor_name,
                    session_id=hold.session_id,
                    session_title=hold.session_title,
                    claim_token=token,
                    offer_expires_at=expires_at,
                )
            )
        self._scheduler.schedule_expiry(
            participation_id=participation_id, run_at=expires_at
        )

    def peek_offer(self, *, token: str) -> OfferDTO | None:
        return self._participations.peek_offer_by_token(token)

    def claim_offer(self, *, token: str) -> ClaimResult:
        # Confirm a whole offered party from its single-use claim token. The
        # status + token guard makes claim and expiry race-safe: whichever runs
        # first flips the party out of OFFERED and the other becomes a no-op.
        return self._claim_through(
            lambda: self._participations.read_offer_by_token(token)
        )

    def claim_member_offer(self, *, user_id: int, session_id: int) -> ClaimResult:
        # The signed-in route to the same claim: the offer is looked up among
        # this member's own seats, so a session id alone never reaches anyone
        # else's.
        result = self._claim_through(
            lambda: self._participations.read_offer_for_member(
                user_id=user_id, session_id=session_id
            )
        )
        logger.info(
            "Dashboard offer claim by member %s on session %s: %s",
            user_id,
            session_id,
            "claimed" if result.success else result.reason,
        )
        return result

    def _claim_through(self, read: Callable[[], OfferDTO | None]) -> ClaimResult:
        with self._transaction.atomic():
            if (offer := read()) is None:
                return ClaimResult(success=False, reason="not_found")
            now = _now()
            # The offer was checked when it was made, but a timetable move can
            # put a seat its people already hold on top of it since. Read
            # under the seat locks the offer read took.
            clashing = self._participations.conflicted_user_ids(
                session_id=offer.session_id, user_ids=offer.user_ids
            )
            decision = decide_claim(offer, clashing=frozenset(clashing), now=now)
            match decision:
                case ClaimExpired():
                    logger.info(
                        "Claim on session %s by %s came after the deadline",
                        offer.session_id,
                        offer.user_ids,
                    )
                case HostReleased(hosting=hosting):
                    self._participations.drop(offer.participant_ids)
                    logger.info(
                        "Claim on session %s released the offer of %s: %s host it",
                        offer.session_id,
                        offer.user_ids,
                        sorted(hosting),
                    )
                case ClashReleased(clashing=overlapping):
                    self._participations.drop(offer.participant_ids)
                    logger.info(
                        "Claim on session %s released the offer of %s: %s overlap "
                        "seats already held",
                        offer.session_id,
                        offer.user_ids,
                        sorted(overlapping),
                    )
                case Claimed():
                    self._participations.mark_claimed(
                        offer.participant_ids, claimed_at=now
                    )
                case _:
                    assert_never(decision)
        if decision.refill:
            self.fill_freed_seats(session_id=offer.session_id)
        return ClaimResult(
            success=decision.reason is None,
            reason=decision.reason,
            session_id=offer.session_id,
            event_slug=offer.event_slug,
        )

    def decline_offer(self, *, token: str) -> ClaimResult:
        # Token-authorised way out: a member turning down a held seat or a
        # waiter passing on an offer. Drops the whole offered party (the offer
        # is party-wide, like claiming) and rolls the freed seats on. The
        # status guard in drop() makes a racing claim/expiry a no-op here.
        with self._transaction.atomic():
            if (offer := self._participations.read_offer_by_token(token)) is None:
                return ClaimResult(success=False, reason="not_found")
            self._participations.drop(offer.participant_ids)
            session_id = offer.session_id
            event_slug = offer.event_slug

        self.fill_freed_seats(session_id=session_id)
        return ClaimResult(success=True, session_id=session_id, event_slug=event_slug)

    def expire_offer(self, *, participation_id: int) -> PromotionResult:
        # Drop a lapsed offered party (terminal), notify them, then re-enter
        # fill_freed_seats so the released seats roll on to the next party.
        with self._transaction.atomic():
            offer = self._participations.read_offer_by_participation(participation_id)
            if offer is None:
                return PromotionResult()
            if not offer_lapsed(offer.offer_expires_at, now=_now()):
                return PromotionResult()
            self._participations.drop(offer.participant_ids)
            notifications = [
                PromotionNotification(
                    recipient_user_id=recipient_id,
                    session_id=offer.session_id,
                    session_title=offer.session_title,
                    event_slug=offer.event_slug,
                )
                for recipient_id in offer.recipients
            ]
            session_id = offer.session_id

        for notification in notifications:
            self._notifier.notify_offer_expired(notification)
        return self.fill_freed_seats(session_id=session_id)

    def expire_lapsed_offers(self, *, now: datetime) -> int:
        # The sweep floor under the per-offer timers: find every offer past its
        # deadline and expire it. Safe to run repeatedly; expire_offer re-guards
        # the deadline and no-ops on already resolved parties.
        lapsed = self._participations.list_lapsed_offers(now)
        for participation_id in lapsed:
            self.expire_offer(participation_id=participation_id)
        return len(lapsed)
