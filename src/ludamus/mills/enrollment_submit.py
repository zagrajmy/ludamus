"""A member's enrollment submit, from the seat locks to the notifications.

The rule is `decide_submit` in specs. A submit here locks the session and the
people it asks about, reads what the rule needs, asks for the decision and
writes what it says in one transaction. Notifications and the refill of freed
seats follow the commit.
"""

from __future__ import annotations

import logging
from typing import TYPE_CHECKING, assert_never

from ludamus.mills.enrollment_member import allowance_refusal
from ludamus.mills.enrollment_seats import SeatDesk
from ludamus.pacts.enrollment import SeatHoldRequest, SessionParticipationStatus
from ludamus.pacts.enrollment_member import (
    AllowanceSpentError,
    EnrollmentChoice,
    MemberEnrollOutcome,
    MemberSubmitProtocol,
    NothingToChangeError,
    SeatsShortError,
    SkippedPerson,
)
from ludamus.pacts.ids import SessionId, UserId
from ludamus.pacts.party import PartyEnrolledNotification
from ludamus.specs.enrollment_submit import (
    Cancelled,
    Held,
    NothingToChange,
    PassesSpent,
    Seated,
    SeatsShort,
    Skipped,
    SubmitState,
    Taken,
    Waitlisted,
    decide_submit,
    guest_change,
)

if TYPE_CHECKING:
    from ludamus.mills.enrollment_member import MemberEnrollmentPeers
    from ludamus.pacts.enrollment import SessionSeatingDTO
    from ludamus.pacts.enrollment_member import (
        EnrollRequest,
        MemberEnrollmentRepositoryProtocol,
        MemberEnrollPageDTO,
        MemberEnrollSubmission,
    )
    from ludamus.pacts.services import TransactionProtocol
    from ludamus.specs.enrollment_submit import PersonOutcome, SubmitDecision

logger = logging.getLogger(__name__)


class MemberSubmitService(MemberSubmitProtocol):
    def __init__(
        self,
        *,
        transaction: TransactionProtocol,
        repository: MemberEnrollmentRepositoryProtocol,
        peers: MemberEnrollmentPeers,
    ) -> None:
        self._transaction = transaction
        self._repository = repository
        self._seats = SeatDesk(repository)
        self._peers = peers

    def take(
        self,
        *,
        page: MemberEnrollPageDTO,
        submission: MemberEnrollSubmission,
        requests: list[EnrollRequest],
        guests_target: int | None,
    ) -> MemberEnrollOutcome:
        with self._transaction.atomic():
            seating = self._seats.lock_session(page.session.pk)
            taken = self._taken(
                page, self._decide(page, submission, requests, guests_target, seating)
            )
            outcome = MemberEnrollOutcome()
            for person in taken.people:
                self._write_person(page, seating, person, outcome)
            self._write_guests(page, taken, outcome)
        self._after_commit(page, taken)
        return outcome

    def _decide(
        self,
        page: MemberEnrollPageDTO,
        submission: MemberEnrollSubmission,
        requests: list[EnrollRequest],
        guests_target: int | None,
        seating: SessionSeatingDTO,
    ) -> SubmitDecision:
        session_id = page.session.pk
        # Read under the session lock, so a replayed submit is a no-op
        # instead of more guests. No guests box: nothing to read.
        guests = guest_change(
            target=guests_target,
            current=(
                0
                if guests_target is None
                else self._repository.guest_count(
                    session_id=session_id, host_id=page.viewer.pk
                )
            ),
        )
        user_ids: list[int] = [request.user.pk for request in requests]
        # The viewer always: they host the guests and own the passes spent.
        self._seats.lock_people(
            session_id=session_id,
            user_ids=[page.viewer.pk, *user_ids],
            refills=bool(guests.leaving)
            or any(request.choice == EnrollmentChoice.CANCEL for request in requests),
        )
        state = SubmitState(
            statuses=self._repository.read_statuses(
                session_id=session_id, user_ids=user_ids
            ),
            limits=SeatDesk.limits(seating, actor_configured=page.actor_configured),
            host_ids=seating.host_ids,
            # The presenter's shadowbanned players are never seated, even by
            # an unbanned manager enrolling a banned companion.
            shadowbanned=frozenset(
                self._peers.shadowban.banned_user_ids(UserId(seating.presenter_id))
                if seating.presenter_id
                else ()
            ),
            conflicted=frozenset(
                self._repository.conflicted_user_ids(
                    session_id=session_id,
                    user_ids=[
                        request.user.pk
                        for request in requests
                        if request.choice == EnrollmentChoice.ENROLL
                    ],
                )
            ),
            # The form asked before any lock; this answer counts, read after
            # every other request on these passes committed.
            refusal=allowance_refusal(
                self._peers.enrollment, page=page, choices=submission.choices
            ),
        )
        return decide_submit(requests, guests, state)

    @staticmethod
    def _taken(page: MemberEnrollPageDTO, decision: SubmitDecision) -> Taken:
        match decision:
            case NothingToChange():
                raise NothingToChangeError(quiet=True)
            case PassesSpent(refusal=refusal):
                logger.info(
                    "Enroll into session %s refused under the lock: passes spent",
                    page.session.pk,
                )
                raise AllowanceSpentError(refusal)
            case SeatsShort(
                requested=requested, available=available, blame_guests=blame_guests
            ):
                raise SeatsShortError(
                    requested=requested, available=available, blame_guests=blame_guests
                )
            case Taken():
                return decision
            case _:
                assert_never(decision)

    def _write_person(
        self,
        page: MemberEnrollPageDTO,
        seating: SessionSeatingDTO,
        person: PersonOutcome,
        outcome: MemberEnrollOutcome,
    ) -> None:
        session_id = page.session.pk
        match person:
            case Cancelled(user=user):
                self._repository.release(session_id=session_id, user_id=user.pk)
                outcome.cancelled.append(user.full_name)
            case Skipped(user=user, reason=reason):
                outcome.skipped.append(SkippedPerson(user.full_name, reason))
            case Seated(user=user):
                # The latest submit's grouping wins: the seat promotes with
                # the party it was (re-)enrolled through.
                self._repository.seat(
                    session_id=session_id,
                    user_id=user.pk,
                    status=SessionParticipationStatus.CONFIRMED,
                    party_id=page.party_id,
                )
                outcome.enrolled.append(user.full_name)
            case Waitlisted(user=user):
                self._repository.seat(
                    session_id=session_id,
                    user_id=user.pk,
                    status=SessionParticipationStatus.WAITING,
                    party_id=page.party_id,
                )
                outcome.waitlisted.append(user.full_name)
            case Held(user=user):
                # The promotion service owns a hold (OFFERED row, claim token,
                # expiry, notification); this transaction wraps it, so the
                # seats agree with the decision.
                self._peers.waitlist_promotion.hold_seat(
                    hold=SeatHoldRequest(
                        session_id=session_id,
                        session_title=seating.title,
                        user_id=user.pk,
                        party_id=page.party_id,
                        actor_name=page.viewer.full_name,
                    )
                )
                outcome.held.append(user.full_name)
            case _:
                assert_never(person)

    def _write_guests(
        self, page: MemberEnrollPageDTO, taken: Taken, outcome: MemberEnrollOutcome
    ) -> None:
        session_id = page.session.pk
        if taken.guests.arriving:
            self._peers.enrollment.create_guests(
                session_id=session_id,
                count=taken.guests.arriving,
                party_id=page.party_id,
                enrolled_by_id=page.viewer.pk,
                viewer_name=page.viewer.full_name,
            )
        if taken.guests.leaving:
            # The most recent guests go, their throwaway users with them.
            self._repository.release_guests(
                session_id=session_id,
                host_id=page.viewer.pk,
                count=taken.guests.leaving,
            )
        if taken.guests:
            outcome.guest_total = self._repository.guest_count(
                session_id=session_id, host_id=page.viewer.pk
            )

    def _after_commit(self, page: MemberEnrollPageDTO, taken: Taken) -> None:
        session = page.session
        # A freed seat offers or promotes the next waiter, who is told directly.
        if taken.freed_seat:
            self._peers.waitlist_promotion.fill_freed_seats(session_id=session.pk)
        self._peers.shadowban.notify_signups(
            session_id=SessionId(session.pk),
            signed_up=[(UserId(pk), name) for pk, name in taken.signed_up],
        )
        for member, waitlisted in taken.announced:
            self._peers.parties.announce_member_enrolled(
                PartyEnrolledNotification(
                    recipient_user_id=member.pk,
                    actor_name=page.viewer.full_name,
                    session_id=session.pk,
                    session_title=session.title,
                    event_slug=session.event.slug,
                    waitlisted=waitlisted,
                )
            )
