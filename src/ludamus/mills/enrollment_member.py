"""A member enrolling themselves, their companions and their party's members.

Reads the enroll page (who the viewer acts for and the moves each person
has), answers the pass-allowance question the form asks before any lock, and
plans a submit: who is cancelled, seated, put on the waiting list or held a
seat, and how many +N guests there should be. `MemberSubmitService` decides
and writes the plan under the seat locks.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import TYPE_CHECKING

from ludamus.mills.enrollment_member_options import can_join_waitlist, person_field
from ludamus.mills.enrollment_seats import SeatDesk
from ludamus.mills.enrollment_windows import EnrollmentPolicy, restricts_everyone
from ludamus.pacts.enrollment import (
    OCCUPYING_PARTICIPATION_STATUSES,
    SessionParticipationStatus,
    SessionSeatingDTO,
)
from ludamus.pacts.enrollment_member import (
    INCLUDE_VALUE,
    AccessProblem,
    AllowanceRefusal,
    EnrollFooterDTO,
    EnrollmentChoice,
    EnrollRefusal,
    EnrollRequest,
    MemberEnrollError,
    MemberEnrollErrorCode,
    MemberEnrollmentServiceProtocol,
    MemberEnrollOutcome,
    MemberEnrollPageDTO,
    NothingToChangeError,
    PartyMemberFlags,
    RosterMember,
    SessionUserParticipationData,
)
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.ids import EventId, UserId
from ludamus.pacts.party import ENROLL_WITHOUT_PARTY, PartyConsentMode
from ludamus.pacts.party import PartyMembershipStatus as MembershipStatus

if TYPE_CHECKING:
    from ludamus.pacts.enrollment import (
        EnrollmentServiceProtocol,
        EnrollmentWindowSnapshot,
        VirtualEnrollmentConfig,
        WaitlistPromotionServiceProtocol,
    )
    from ludamus.pacts.enrollment_member import (
        EnrollSessionDTO,
        MemberEnrollmentRepositoryProtocol,
        MemberEnrollQuery,
        MemberEnrollSubmission,
        MemberSubmitProtocol,
    )
    from ludamus.pacts.party import (
        EnrollmentPartiesDTO,
        PartyServiceProtocol,
        SelectedEnrollmentPartyDTO,
    )
    from ludamus.pacts.safety import EventBanServiceProtocol, ShadowbanServiceProtocol
    from ludamus.pacts.user import CompanionDTO, UserDTO

logger = logging.getLogger(__name__)

# Someone holding one of these is in already: a ticked box leaves them be.
_CURRENTLY_IN = frozenset({
    SessionParticipationStatus.CONFIRMED,
    SessionParticipationStatus.WAITING,
    SessionParticipationStatus.OFFERED,
})


@dataclass(frozen=True)
class MemberEnrollmentPeers:
    # The services a submit reaches past its own seats: the pass accounting,
    # the held-seat and refill machinery, and who must be told or kept out.
    enrollment: EnrollmentServiceProtocol
    waitlist_promotion: WaitlistPromotionServiceProtocol
    shadowban: ShadowbanServiceProtocol
    parties: PartyServiceProtocol
    event_bans: EventBanServiceProtocol


class MemberEnrollmentService(MemberEnrollmentServiceProtocol):
    def __init__(
        self,
        *,
        repository: MemberEnrollmentRepositoryProtocol,
        peers: MemberEnrollmentPeers,
        submit: MemberSubmitProtocol,
    ) -> None:
        self._repository = repository
        self._peers = peers
        self._submit = submit

    def read_page(self, query: MemberEnrollQuery) -> MemberEnrollPageDTO:
        session = self._read_session(query)
        parties = self._with_placed_companions(
            session,
            self._peers.parties.enrollment_selection(
                viewer_pk=query.viewer_id, requested_party=query.requested_party
            ),
            viewer_id=query.viewer_id,
        )
        enrollment = self._peers.enrollment
        viewer = enrollment.read_viewer(query.viewer_slug)
        members = self._party_members(session, parties.selected)
        member_pks = frozenset(member.user.pk for member in members)
        household = (
            RosterMember(user=viewer),
            *(RosterMember(user=user) for user in parties.companions),
            *members,
        )
        user_ids: list[int] = [member.user.pk for member in household]
        statuses = self._repository.read_statuses(
            session_id=session.pk, user_ids=user_ids
        )
        # Not found and the ban come before the party refusal, so a bad party
        # value never tells a stranger a hidden session exists. An invalid
        # party leaves the household as the viewer alone. Only the viewer's own
        # seat and a companion's open a hidden session: a party member booked
        # it for themselves.
        own_ids = {viewer.pk, *(companion.pk for companion in parties.companions)}
        if session.is_hidden and own_ids.isdisjoint(statuses):
            raise MemberEnrollError(MemberEnrollErrorCode.SESSION_NOT_FOUND)
        self._refuse_banned(session, query)
        if parties.requested_invalid:
            raise MemberEnrollError(MemberEnrollErrorCode.INVALID_PARTY)
        conflicted = frozenset(
            self._repository.conflicted_user_ids(
                session_id=session.pk, user_ids=user_ids
            )
        )
        viewer_config = enrollment.virtual_config(
            event=session.event, user_email=viewer.email
        )
        # A config row with no slots left is not "configured": the predicate
        # has_slot_access applies, so every message agrees with the policy.
        is_configured = bool(viewer_config and viewer_config.allowed_slots)
        policy = EnrollmentPolicy.for_actor(
            session.eligible_windows, is_configured_user=is_configured
        )
        waitlisted = self._repository.waitlist_counts(
            event_id=session.event.pk, user_ids=user_ids
        )
        restricted_out = bool(session.eligible_windows) and not policy.can_enroll
        return MemberEnrollPageDTO(
            session=session,
            viewer=viewer,
            parties=parties,
            household=household,
            fields=tuple(
                person_field(
                    member,
                    is_host=member.user.pk in session.host_ids,
                    is_member=member.user.pk in member_pks,
                    status=statuses.get(member.user.pk),
                    has_conflict=member.user.pk in conflicted,
                    can_enroll=policy.can_enroll,
                    can_join_wl=can_join_waitlist(
                        policy, waiting=waitlisted.get(member.user.pk, 0)
                    ),
                    restricted_out=restricted_out,
                )
                for member in household
            ),
            user_data=self._user_data(session, household, statuses, member_pks),
            guest_count=self._guest_count(session, viewer),
            statuses=statuses,
            conflicted_ids=conflicted,
            slot_allowance=(viewer_config if policy.requires_slot_allowance else None),
            actor_configured=bool(viewer.email) and is_configured,
            enroll_refusal=_enroll_refusal(
                restricted_out=restricted_out,
                can_enroll=policy.can_enroll,
                has_email=bool(viewer.email),
            ),
            access_problem=_access_problem(
                session, has_email=bool(viewer.email), has_config=bool(viewer_config)
            ),
        )

    def _read_session(self, query: MemberEnrollQuery) -> EnrollSessionDTO:
        try:
            session = self._repository.read_session(
                session_id=query.session_id,
                event_slug=query.event_slug,
                sphere_id=query.sphere_id,
            )
        except NotFoundError:
            raise MemberEnrollError(MemberEnrollErrorCode.SESSION_NOT_FOUND) from None
        if session.is_hidden:
            # A place taken before the session left the public programme can
            # still be given back, so the page opens as it does with every
            # window deleted: nobody new gets in.
            closed: dict[str, list[EnrollmentWindowSnapshot]] = {"eligible_windows": []}
            return session.model_copy(update=closed)
        if session.agenda_item is None and not self._repository.read_statuses(
            session_id=session.pk, user_ids=[query.viewer_id]
        ):
            raise MemberEnrollError(MemberEnrollErrorCode.NO_ENROLLMENT_CONFIG)
        return session

    def _with_placed_companions(
        self,
        session: EnrollSessionDTO,
        parties: EnrollmentPartiesDTO,
        *,
        viewer_id: int,
    ) -> EnrollmentPartiesDTO:
        # Inside a party someone else leads the roster drops the viewer's own
        # companions. On a hidden session the viewer still reaches the ones
        # who hold a place there, to give it back; nobody new gets in.
        if not session.is_hidden or parties.requested_invalid or parties.companions:
            return parties
        own = self._peers.parties.enrollment_selection(
            viewer_pk=viewer_id, requested_party=ENROLL_WITHOUT_PARTY
        ).companions
        placed = self._repository.read_statuses(
            session_id=session.pk, user_ids=[companion.pk for companion in own]
        )
        update: dict[str, list[CompanionDTO]] = {
            "companions": [companion for companion in own if companion.pk in placed]
        }
        return parties.model_copy(update=update)

    def _refuse_banned(
        self, session: EnrollSessionDTO, query: MemberEnrollQuery
    ) -> None:
        # Hard event ban: bounce back to the (fake-full) event page without
        # revealing the ban.
        if self._peers.event_bans.is_banned(
            event_id=EventId(session.event.pk), user_id=UserId(query.viewer_id)
        ):
            raise MemberEnrollError(MemberEnrollErrorCode.BANNED)

    def _party_members(
        self, session: EnrollSessionDTO, selected: SelectedEnrollmentPartyDTO | None
    ) -> list[RosterMember]:
        # Real ACTIVE co-members of the viewer's own led party. Whether one
        # can be seated directly follows their consent (O-9): only
        # ACCEPT_INVITES members need the held-seat accept round-trip.
        if selected is None or not selected.is_own_led:
            return []
        eligible = [
            member
            for member in selected.members
            if not member.is_leader
            and not member.is_login_less
            and member.status == MembershipStatus.ACTIVE
        ]
        if not eligible:
            return []
        enrollment = self._peers.enrollment
        users = {
            user.pk: user
            for user in enrollment.read_users([member.user_pk for member in eligible])
        }
        restricted = restricts_everyone(session.eligible_windows)
        return [
            RosterMember(
                user=users[member.user_pk],
                needs_accept=member.consent_mode == PartyConsentMode.ACCEPT_INVITES,
                can_enroll=not restricted
                or enrollment.has_slot_access(
                    event=session.event, user_email=users[member.user_pk].email
                ),
            )
            for member in eligible
            if member.user_pk in users
        ]

    def _user_data(
        self,
        session: EnrollSessionDTO,
        household: tuple[RosterMember, ...],
        statuses: dict[int, str],
        member_pks: frozenset[int],
    ) -> tuple[SessionUserParticipationData, ...]:
        overlapping = self._repository.overlapping_user_ids(
            session_id=session.pk, user_ids=[member.user.pk for member in household]
        )
        rows = []
        for member in household:
            pk = member.user.pk
            flags = (
                PartyMemberFlags(
                    is_member=True,
                    needs_accept=member.needs_accept,
                    blocked=not member.can_enroll,
                )
                if pk in member_pks
                else PartyMemberFlags()
            )
            offered = statuses.get(pk) == SessionParticipationStatus.OFFERED
            rows.append(
                SessionUserParticipationData(
                    user=member.user,
                    user_enrolled=statuses.get(pk)
                    == SessionParticipationStatus.CONFIRMED,
                    user_waiting=statuses.get(pk) == SessionParticipationStatus.WAITING,
                    # An OFFERED row on a needs-accept member is a seat held for
                    # them; any other keeps the generic pending-offer treatment.
                    seat_held=offered and flags.needs_accept,
                    offer_pending=offered and not flags.needs_accept,
                    has_time_conflict=pk in overlapping,
                    membership=flags,
                )
            )
        return tuple(rows)

    def _guest_count(self, session: EnrollSessionDTO, viewer: UserDTO) -> int | None:
        # None when no open window takes anonymous seats here: the stepper
        # then never renders.
        if not any(
            window.allow_anonymous_enrollment for window in session.eligible_windows
        ):
            return None
        return self._repository.guest_count(session_id=session.pk, host_id=viewer.pk)

    def allowance_refusal(
        self, *, page: MemberEnrollPageDTO, choices: dict[int, str]
    ) -> AllowanceRefusal | None:
        return allowance_refusal(self._peers.enrollment, page=page, choices=choices)

    def submit(
        self, *, page: MemberEnrollPageDTO, submission: MemberEnrollSubmission
    ) -> MemberEnrollOutcome:
        requests = (
            self._desired_requests(page, submission)
            if submission.desired
            else _explicit_requests(page, submission)
        )
        if (
            not (
                requests
                and all(req.choice == EnrollmentChoice.CANCEL for req in requests)
            )
            and not page.session.eligible_windows
        ):
            # Cancels release seats and must work with every window deleted.
            raise MemberEnrollError(MemberEnrollErrorCode.NO_ELIGIBLE_WINDOW)
        # An empty guests box leaves the headcount as it is (it is prefilled,
        # so it is only empty when cleared on purpose).
        guests_target = submission.guests if page.guest_count is not None else None
        if not requests and guests_target in {None, page.guest_count}:
            raise NothingToChangeError(
                quiet=guests_target is not None or submission.desired
            )
        return self._submit.take(
            page=page,
            submission=submission,
            requests=requests,
            guests_target=guests_target,
        )

    def _desired_requests(
        self, page: MemberEnrollPageDTO, submission: MemberEnrollSubmission
    ) -> list[EnrollRequest]:
        # The full page posts one "include" box per person and lets the
        # system decide seat or waiting list.
        cancels: list[EnrollRequest] = []
        wants_in: list[RosterMember] = []
        freed = 0
        fields = {item.user.pk: item for item in page.fields}
        member_pks = _member_pks(page)
        for member in page.household:
            if not member.user.is_active:
                continue
            pk = member.user.pk
            choices = fields[pk].choices
            status = page.statuses.get(pk)
            if submission.choices.get(pk) == INCLUDE_VALUE:
                # Someone already in, or who would only be skipped for a
                # conflict, is left untouched.
                if status in _CURRENTLY_IN or pk in page.conflicted_ids:
                    continue
                if choices & {EnrollmentChoice.ENROLL, EnrollmentChoice.WAITLIST}:
                    wants_in.append(member)
            elif status in _CURRENTLY_IN and EnrollmentChoice.CANCEL in choices:
                cancels.append(_request(member, EnrollmentChoice.CANCEL, member_pks))
                freed += status in OCCUPYING_PARTICIPATION_STATUSES
        return cancels + self._route(page, wants_in, freed)

    def _route(
        self, page: MemberEnrollPageDTO, wants_in: list[RosterMember], freed: int
    ) -> list[EnrollRequest]:
        # Fill seats first in household order, overflow to the waiting list.
        session = page.session
        available = SeatDesk.room(
            self._actor_policy(page, session.eligible_windows),
            SessionSeatingDTO(
                title=session.title,
                participants_limit=session.participants_limit,
                host_ids=session.host_ids,
                enrolled_count=session.seats.enrolled_count,
                eligible_windows=session.eligible_windows,
            ),
            freed=freed,
        )
        fields = {item.user.pk: item for item in page.fields}
        member_pks = _member_pks(page)
        routed: list[EnrollRequest] = []
        for member in wants_in:
            choices = fields[member.user.pk].choices
            if member.needs_accept:
                # A held seat always takes a seat; there is no waiting-list
                # form of it.
                if available <= 0:
                    continue
                choice = EnrollmentChoice.ENROLL
            elif available > 0 and EnrollmentChoice.ENROLL in choices:
                choice = EnrollmentChoice.ENROLL
            elif EnrollmentChoice.WAITLIST in choices:
                choice = EnrollmentChoice.WAITLIST
            else:
                continue
            available -= choice == EnrollmentChoice.ENROLL
            routed.append(_request(member, choice, member_pks))
        return routed

    @staticmethod
    def _actor_policy(
        page: MemberEnrollPageDTO, windows: list[EnrollmentWindowSnapshot]
    ) -> EnrollmentPolicy:
        return EnrollmentPolicy.for_actor(
            windows, is_configured_user=page.actor_configured
        )

    def read_footer(self, *, session_id: int, viewer_id: int) -> EnrollFooterDTO:
        session_statuses = self._repository.read_statuses(
            session_id=session_id, user_ids=[viewer_id]
        )
        return EnrollFooterDTO(
            seats=self._repository.read_seats(session_id),
            viewer_status=session_statuses.get(viewer_id),
        )


@dataclass(frozen=True)
class _Spending:
    passes: VirtualEnrollmentConfig
    payers: list[UserDTO]
    newcomers: list[UserDTO]


def _allowance(page: MemberEnrollPageDTO, choices: dict[int, str]) -> _Spending | None:
    # The passes cover the viewer and the companions they sponsor; a real
    # member's seat spends that member's own. +N guests are walk-ins without
    # passes, gated by the session's capacity alone.
    if page.slot_allowance is None:
        return None
    payers = [page.viewer, *page.parties.companions]
    by_pk: dict[int, UserDTO] = {user.pk: user for user in payers}
    newcomers = [
        by_pk[pk]
        for pk, value in choices.items()
        if pk in by_pk and _is_new_seat(value, seated=pk in page.statuses)
    ]
    if not newcomers:
        return None
    return _Spending(passes=page.slot_allowance, payers=payers, newcomers=newcomers)


def _is_new_seat(value: str, *, seated: bool) -> bool:
    # An explicit "enroll" always spends a pass; a ticked box only when it
    # brings in someone holding nothing on the session yet.
    return value == EnrollmentChoice.ENROLL or (value == INCLUDE_VALUE and not seated)


def allowance_refusal(
    enrollment: EnrollmentServiceProtocol,
    *,
    page: MemberEnrollPageDTO,
    choices: dict[int, str],
) -> AllowanceRefusal | None:
    """Say why the passes do not cover the people a submit brings in.

    The form asks before any lock; the submit asks again under the locks.

    Returns:
        The refusal naming the first newcomer, or None when the passes cover
        everyone or the session spends none.
    """
    if (spending := _allowance(page, choices)) is None:
        return None
    if enrollment.can_enroll_users(
        users=spending.payers,
        event=page.session.event,
        virtual_config=spending.passes,
        users_to_enroll=spending.newcomers,
    ):
        return None
    first = spending.newcomers[0]
    return AllowanceRefusal(
        user_id=first.pk,
        name=first.full_name,
        used=enrollment.get_used_slots(users=spending.payers, event=page.session.event),
        allowed=spending.passes.allowed_slots,
        available=enrollment.get_vc_available_slots(
            users=spending.payers,
            event=page.session.event,
            virtual_config=spending.passes,
        ),
    )


def _member_pks(page: MemberEnrollPageDTO) -> frozenset[int]:
    companions = len(page.parties.companions)
    return frozenset(member.user.pk for member in page.household[1 + companions :])


def _request(
    member: RosterMember, choice: EnrollmentChoice, member_pks: frozenset[int]
) -> EnrollRequest:
    return EnrollRequest(
        user=member.user,
        choice=choice,
        is_party_member=member.user.pk in member_pks,
        needs_accept=member.needs_accept,
    )


def _explicit_requests(
    page: MemberEnrollPageDTO, submission: MemberEnrollSubmission
) -> list[EnrollRequest]:
    # The one-click fragment posts an explicit action per person.
    member_pks = _member_pks(page)
    return [
        _request(member, EnrollmentChoice(choice), member_pks)
        for member in page.household
        if member.user.is_active
        and (choice := submission.choices.get(member.user.pk))
        and choice != INCLUDE_VALUE
    ]


def _enroll_refusal(
    *, restricted_out: bool, can_enroll: bool, has_email: bool
) -> EnrollRefusal | None:
    if restricted_out:
        return (
            EnrollRefusal.ACCESS_REQUIRED if has_email else EnrollRefusal.EMAIL_REQUIRED
        )
    return None if can_enroll else EnrollRefusal.NOT_AVAILABLE


def _access_problem(
    session: EnrollSessionDTO, *, has_email: bool, has_config: bool
) -> AccessProblem | None:
    if not restricts_everyone(session.eligible_windows):
        return None
    if not has_email:
        return AccessProblem.EMAIL
    return None if has_config else AccessProblem.ACCESS
