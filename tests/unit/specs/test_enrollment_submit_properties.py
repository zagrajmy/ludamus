"""Rules of a member's enrollment submit, decided under the seat locks.

Each property states one rule `decide_submit` or `guest_change` keeps for
every set of requests, every session and every row already held.
`HYPOTHESIS_PROFILE=crosshair` solves for a counterexample instead of drawing
random ones.
"""

from hypothesis import example, given
from hypothesis import strategies as st

from ludamus.pacts.enrollment import (
    OCCUPYING_PARTICIPATION_STATUSES,
    SessionParticipationStatus,
)
from ludamus.pacts.enrollment_member import (
    AllowanceRefusal,
    EnrollmentChoice,
    EnrollRequest,
    SkipReason,
)
from ludamus.specs.enrollment_submit import (
    Cancelled,
    GuestChange,
    Held,
    NothingToChange,
    PassesSpent,
    Seated,
    SeatLimits,
    SeatsShort,
    Skipped,
    SubmitState,
    Taken,
    Waitlisted,
    decide_submit,
    guest_change,
)
from tests.unit.factories import user_dto

Status = SessionParticipationStatus
_USERS = {pk: user_dto(pk=pk, full_name=f"user-{pk}") for pk in range(1, 6)}
_REFUSAL = AllowanceRefusal(user_id=1, name="user-1", used=2, allowed=2, available=0)
_ROOMY = SeatLimits(enrolled=0, member_limit=20, session_limit=20)
_NO_GUESTS = GuestChange()

_people = st.frozensets(st.sampled_from(sorted(_USERS)), max_size=3)
_statuses = st.dictionaries(st.sampled_from(sorted(_USERS)), st.sampled_from(Status))
_limits = st.builds(
    SeatLimits,
    enrolled=st.integers(min_value=0, max_value=6),
    member_limit=st.integers(min_value=0, max_value=6),
    session_limit=st.none() | st.integers(min_value=0, max_value=6),
)
_guests = st.builds(GuestChange, arriving=st.integers(0, 3)) | st.builds(
    GuestChange, leaving=st.integers(0, 3)
)


@st.composite
def requests(draw: st.DrawFn) -> list[EnrollRequest]:
    pks = draw(st.lists(st.sampled_from(sorted(_USERS)), unique=True, max_size=5))
    return [
        EnrollRequest(
            user=_USERS[pk],
            choice=draw(st.sampled_from(EnrollmentChoice)),
            is_party_member=draw(st.booleans()),
            needs_accept=draw(st.booleans()),
        )
        for pk in pks
    ]


def _state(
    *,
    statuses: dict[int, str] | None = None,
    limits: SeatLimits = _ROOMY,
    host_ids: frozenset[int] = frozenset(),
    shadowbanned: frozenset[int] = frozenset(),
    conflicted: frozenset[int] = frozenset(),
    refusal: AllowanceRefusal | None = None,
) -> SubmitState:
    return SubmitState(
        statuses=statuses or {},
        limits=limits,
        host_ids=host_ids,
        shadowbanned=shadowbanned,
        conflicted=conflicted,
        refusal=refusal,
    )


_states = st.builds(
    _state,
    statuses=_statuses,
    limits=_limits,
    host_ids=_people,
    shadowbanned=_people,
    conflicted=_people,
)
# Seats for everyone: a decision here is never a shortage.
_roomy_states = st.builds(
    _state,
    statuses=_statuses,
    host_ids=_people,
    shadowbanned=_people,
    conflicted=_people,
)


def _ask(
    pk: int,
    choice: EnrollmentChoice = EnrollmentChoice.ENROLL,
    *,
    needs_accept: bool = False,
    is_party_member: bool = False,
) -> EnrollRequest:
    return EnrollRequest(
        user=_USERS[pk],
        choice=choice,
        is_party_member=is_party_member,
        needs_accept=needs_accept,
    )


def _taken(
    asked: list[EnrollRequest], state: SubmitState, guests: GuestChange = _NO_GUESTS
) -> Taken:
    decision = decide_submit(asked, guests, state)
    assert isinstance(decision, Taken)
    return decision


def _already_so(request: EnrollRequest, statuses: dict[int, str]) -> bool:
    wanted = {
        EnrollmentChoice.ENROLL: Status.CONFIRMED,
        EnrollmentChoice.WAITLIST: Status.WAITING,
    }.get(request.choice)
    return (
        not request.needs_accept
        and wanted is not None
        and statuses.get(request.user.pk) == wanted
    )


class TestGuestChange:
    @given(target=st.integers(0, 9), current=st.integers(0, 9))
    @example(target=3, current=3)
    @example(target=4, current=1)
    @example(target=1, current=4)
    def test_the_change_closes_the_gap_to_the_target_one_way(
        self, target: int, current: int
    ) -> None:
        change = guest_change(target=target, current=current)

        assert change.arriving - change.leaving == target - current
        assert change.arriving >= 0
        assert change.leaving >= 0
        assert not (change.arriving and change.leaving)
        assert bool(change) is (target != current)

    @given(current=st.integers(0, 9))
    @example(current=2)
    def test_no_target_changes_no_guest(self, current: int) -> None:
        assert guest_change(target=None, current=current) == GuestChange()


class TestRefusals:
    @given(asked=requests(), guests=_guests, state=_states)
    @example(asked=[], guests=_NO_GUESTS, state=_state())
    def test_spent_passes_refuse_before_anything_else(
        self, asked: list[EnrollRequest], guests: GuestChange, state: SubmitState
    ) -> None:
        state = SubmitState(
            statuses=state.statuses,
            limits=state.limits,
            host_ids=state.host_ids,
            shadowbanned=state.shadowbanned,
            conflicted=state.conflicted,
            refusal=_REFUSAL,
        )

        assert decide_submit(asked, guests, state) == PassesSpent(_REFUSAL)

    @given(pks=st.lists(st.sampled_from(sorted(_USERS)), unique=True, min_size=1))
    @example(pks=[1])
    def test_asking_only_for_what_is_already_so_changes_nothing(
        self, pks: list[int]
    ) -> None:
        # A second click on a seat the first one took: no shortage, no write.
        full = SeatLimits(enrolled=len(pks), member_limit=len(pks), session_limit=0)
        seated = [pk for pk in pks if pk % 2]
        asked = [
            _ask(
                pk,
                EnrollmentChoice.ENROLL if pk in seated else EnrollmentChoice.WAITLIST,
            )
            for pk in pks
        ]
        statuses = {
            pk: Status.CONFIRMED if pk in seated else Status.WAITING for pk in pks
        }

        decision = decide_submit(
            asked, _NO_GUESTS, _state(statuses=statuses, limits=full)
        )

        assert decision == NothingToChange()

    def test_a_guest_change_beside_a_repeated_request_is_still_taken(self) -> None:
        decision = _taken(
            [_ask(1)], _state(statuses={1: Status.CONFIRMED}), GuestChange(leaving=1)
        )

        assert decision == Taken(
            people=(), guests=GuestChange(leaving=1), freed_seat=True
        )

    def test_nobody_asked_and_no_guest_moving_takes_nothing(self) -> None:
        # The guests box replayed its own headcount under the lock.
        assert decide_submit([], _NO_GUESTS, _state()) == Taken(
            people=(), guests=_NO_GUESTS, freed_seat=False
        )

    @given(asked=requests(), guests=_guests, state=_states)
    @example(
        asked=[_ask(1), _ask(2)],
        guests=_NO_GUESTS,
        state=_state(limits=SeatLimits(enrolled=1, member_limit=3, session_limit=3)),
    )
    @example(
        asked=[_ask(1), _ask(2, EnrollmentChoice.CANCEL)],
        guests=_NO_GUESTS,
        state=_state(
            statuses={2: Status.CONFIRMED},
            limits=SeatLimits(enrolled=2, member_limit=2, session_limit=2),
        ),
    )
    def test_a_taken_submit_never_seats_past_the_limits(
        self, asked: list[EnrollRequest], guests: GuestChange, state: SubmitState
    ) -> None:
        decision = decide_submit(asked, guests, state)
        live = [req for req in asked if not _already_so(req, dict(state.statuses))]
        members = sum(req.choice == EnrollmentChoice.ENROLL for req in live)
        freed = guests.leaving + sum(
            req.choice == EnrollmentChoice.CANCEL
            and state.statuses.get(req.user.pk) in OCCUPYING_PARTICIPATION_STATUSES
            for req in live
        )
        held_after = state.limits.enrolled - freed

        if isinstance(decision, Taken) and members + guests.arriving:
            assert members <= max(0, state.limits.member_limit - held_after)
            if state.limits.session_limit is None:
                assert members + guests.arriving <= freed
            else:
                assert members + guests.arriving <= max(
                    0, state.limits.session_limit - held_after
                )
        if isinstance(decision, SeatsShort):
            assert decision.requested > decision.available

    def test_more_account_holders_than_their_windows_seat(self) -> None:
        limits = SeatLimits(enrolled=3, member_limit=4, session_limit=6)

        decision = decide_submit(
            [_ask(1), _ask(2)], GuestChange(arriving=1), _state(limits=limits)
        )

        assert decision == SeatsShort(requested=2, available=1, blame_guests=False)

    def test_exactly_the_seats_left_are_taken(self) -> None:
        limits = SeatLimits(enrolled=2, member_limit=4, session_limit=5)

        decision = decide_submit(
            [_ask(1), _ask(2)], GuestChange(arriving=1), _state(limits=limits)
        )

        assert isinstance(decision, Taken)

    def test_guests_beyond_the_seats_the_session_has(self) -> None:
        limits = SeatLimits(enrolled=3, member_limit=4, session_limit=4)

        decision = decide_submit(
            [_ask(1)], GuestChange(arriving=1), _state(limits=limits)
        )

        assert decision == SeatsShort(requested=2, available=1, blame_guests=True)

    def test_a_seat_cancelled_in_the_same_submit_counts_as_room(self) -> None:
        limits = SeatLimits(enrolled=4, member_limit=4, session_limit=4)
        asked = [_ask(1), _ask(2, EnrollmentChoice.CANCEL)]

        assert isinstance(
            decide_submit(
                asked, _NO_GUESTS, _state(statuses={2: Status.OFFERED}, limits=limits)
            ),
            Taken,
        )
        assert decide_submit(
            asked, _NO_GUESTS, _state(statuses={2: Status.WAITING}, limits=limits)
        ) == SeatsShort(requested=1, available=0, blame_guests=False)

    def test_with_no_window_seating_the_session_only_freed_seats_are_left(self) -> None:
        limits = SeatLimits(enrolled=1, member_limit=9, session_limit=None)

        assert decide_submit(
            [], GuestChange(arriving=1), _state(limits=limits)
        ) == SeatsShort(requested=1, available=0, blame_guests=True)
        assert isinstance(
            decide_submit(
                [_ask(1), _ask(2, EnrollmentChoice.CANCEL)],
                _NO_GUESTS,
                _state(statuses={2: Status.CONFIRMED}, limits=limits),
            ),
            Taken,
        )

    def test_people_on_the_waiting_list_need_no_seat(self) -> None:
        full = SeatLimits(enrolled=4, member_limit=4, session_limit=4)

        decision = _taken([_ask(1, EnrollmentChoice.WAITLIST)], _state(limits=full))

        assert decision.people == (Waitlisted(_USERS[1], fresh=True),)


class TestPeople:
    @given(asked=requests(), state=_roomy_states)
    @example(asked=[_ask(1), _ask(2, EnrollmentChoice.CANCEL)], state=_state())
    def test_everyone_asked_about_gets_one_outcome_cancellations_first(
        self, asked: list[EnrollRequest], state: SubmitState
    ) -> None:
        live = [req for req in asked if not _already_so(req, dict(state.statuses))]
        decision = decide_submit(asked, _NO_GUESTS, state)

        if not live and asked:
            assert decision == NothingToChange()
            return
        assert isinstance(decision, Taken)
        cancels = [req.user.pk for req in live if req.choice == EnrollmentChoice.CANCEL]
        others = [req.user.pk for req in live if req.choice != EnrollmentChoice.CANCEL]
        # A seat freed in this batch is there for a companion in the same one.
        assert [person.user.pk for person in decision.people] == cancels + others

    @given(
        pk=st.sampled_from(sorted(_USERS)), status=st.none() | st.sampled_from(Status)
    )
    @example(pk=1, status=None)
    @example(pk=1, status=Status.WAITING)
    @example(pk=1, status=Status.OFFERED)
    def test_a_cancel_releases_the_row_held_or_is_skipped(
        self, pk: int, status: Status | None
    ) -> None:
        statuses = {} if status is None else {pk: status}

        decision = _taken(
            [_ask(pk, EnrollmentChoice.CANCEL)], _state(statuses=statuses)
        )

        if status is None:
            assert decision.people == (
                Skipped(_USERS[pk], SkipReason.NO_ENROLLMENT_TO_CANCEL),
            )
        else:
            assert decision.people == (Cancelled(_USERS[pk]),)
        assert decision.freed_seat is (status in OCCUPYING_PARTICIPATION_STATUSES)

    @given(leaving=st.integers(0, 3))
    @example(leaving=0)
    @example(leaving=1)
    def test_a_guest_leaving_frees_a_seat(self, leaving: int) -> None:
        decision = _taken([], _state(), GuestChange(leaving=leaving))

        assert decision.freed_seat is bool(leaving)

    def test_a_guest_arriving_frees_no_seat(self) -> None:
        assert not _taken([], _state(), GuestChange(arriving=2)).freed_seat

    @given(
        choice=st.sampled_from([EnrollmentChoice.ENROLL, EnrollmentChoice.WAITLIST]),
        needs_accept=st.booleans(),
        state=_roomy_states,
    )
    @example(
        choice=EnrollmentChoice.WAITLIST,
        needs_accept=True,
        state=_state(shadowbanned=frozenset({1}), conflicted=frozenset({1})),
    )
    def test_a_host_is_never_seated_at_their_own_table(
        self, choice: EnrollmentChoice, *, needs_accept: bool, state: SubmitState
    ) -> None:
        state = SubmitState(
            statuses={},
            limits=state.limits,
            host_ids=state.host_ids | {1},
            shadowbanned=state.shadowbanned,
            conflicted=state.conflicted,
            refusal=None,
        )

        decision = _taken([_ask(1, choice, needs_accept=needs_accept)], state)

        assert decision.people == (Skipped(_USERS[1], SkipReason.SESSION_HOST),)

    @given(
        choice=st.sampled_from([EnrollmentChoice.ENROLL, EnrollmentChoice.WAITLIST]),
        needs_accept=st.booleans(),
    )
    @example(choice=EnrollmentChoice.ENROLL, needs_accept=False)
    def test_a_shadowbanned_person_is_skipped_without_saying_why(
        self, choice: EnrollmentChoice, *, needs_accept: bool
    ) -> None:
        state = _state(
            statuses={1: Status.OFFERED},
            shadowbanned=frozenset({1}),
            conflicted=frozenset({1}),
        )

        decision = _taken([_ask(1, choice, needs_accept=needs_accept)], state)

        assert decision.people == (Skipped(_USERS[1], SkipReason.NOT_AVAILABLE),)

    @given(needs_accept=st.booleans())
    @example(needs_accept=True)
    def test_a_clash_keeps_someone_out_of_a_seat_but_not_off_the_waiting_list(
        self, *, needs_accept: bool
    ) -> None:
        state = _state(statuses={1: Status.WAITING}, conflicted=frozenset({1, 2}))

        decision = _taken(
            [_ask(1, needs_accept=needs_accept), _ask(2, EnrollmentChoice.WAITLIST)],
            state,
        )

        assert decision.people == (
            Skipped(_USERS[1], SkipReason.TIME_CONFLICT),
            Waitlisted(_USERS[2], fresh=True),
        )

    @given(
        choice=st.sampled_from([EnrollmentChoice.ENROLL, EnrollmentChoice.WAITLIST]),
        status=st.none() | st.sampled_from(Status),
    )
    @example(choice=EnrollmentChoice.ENROLL, status=None)
    @example(choice=EnrollmentChoice.WAITLIST, status=Status.CONFIRMED)
    def test_someone_who_must_accept_is_held_a_seat_unless_they_hold_a_row(
        self, choice: EnrollmentChoice, status: Status | None
    ) -> None:
        statuses = {} if status is None else {1: status}

        decision = _taken(
            [_ask(1, choice, needs_accept=True)], _state(statuses=statuses)
        )

        if status is None:
            assert decision.people == (Held(_USERS[1]),)
        else:
            assert decision.people == (Skipped(_USERS[1], SkipReason.MANAGES_OWN),)

    @given(status=st.none() | st.sampled_from([Status.WAITING, Status.OFFERED]))
    @example(status=None)
    @example(status=Status.WAITING)
    def test_an_enroll_seats_and_a_new_row_is_fresh(
        self, status: Status | None
    ) -> None:
        statuses = {} if status is None else {1: status}

        decision = _taken([_ask(1)], _state(statuses=statuses))

        assert decision.people == (Seated(_USERS[1], fresh=status is None),)

    @given(status=st.none() | st.sampled_from([Status.CONFIRMED, Status.OFFERED]))
    @example(status=None)
    @example(status=Status.CONFIRMED)
    def test_a_waitlist_request_waits_and_a_new_row_is_fresh(
        self, status: Status | None
    ) -> None:
        statuses = {} if status is None else {1: status}

        decision = _taken(
            [_ask(1, EnrollmentChoice.WAITLIST)], _state(statuses=statuses)
        )

        assert decision.people == (Waitlisted(_USERS[1], fresh=status is None),)


class TestWhoIsTold:
    def test_the_presenter_hears_of_new_rows_and_held_seats_only(self) -> None:
        decision = _taken(
            [
                _ask(1),
                _ask(2, EnrollmentChoice.WAITLIST),
                _ask(3, needs_accept=True),
                _ask(4),
                _ask(5, EnrollmentChoice.CANCEL),
            ],
            _state(statuses={4: Status.WAITING, 5: Status.CONFIRMED}),
        )

        assert decision.signed_up == ((1, "user-1"), (2, "user-2"), (3, "user-3"))

    def test_a_party_member_newly_seated_or_waiting_is_told_which(self) -> None:
        decision = _taken(
            [
                _ask(1, is_party_member=True),
                _ask(2, EnrollmentChoice.WAITLIST, is_party_member=True),
                _ask(3, is_party_member=True, needs_accept=True),
                _ask(4, is_party_member=True),
                _ask(5),
            ],
            _state(statuses={4: Status.WAITING}),
        )

        assert decision.announced == ((_USERS[1], False), (_USERS[2], True))

    @given(asked=requests(), state=_roomy_states)
    @example(asked=[_ask(1, needs_accept=True)], state=_state())
    def test_the_held_are_exactly_the_people_held_a_seat(
        self, asked: list[EnrollRequest], state: SubmitState
    ) -> None:
        decision = decide_submit(asked, _NO_GUESTS, state)

        if isinstance(decision, Taken):
            assert decision.held == tuple(
                person.user for person in decision.people if isinstance(person, Held)
            )
