from hypothesis import example, given
from hypothesis import strategies as st

from ludamus.mills.enrollment_seats import SeatDesk
from ludamus.mills.enrollment_windows import EnrollmentPolicy
from ludamus.pacts.enrollment import EnrollmentWindowSnapshot, SessionSeatingDTO
from ludamus.specs.enrollment_submit import SeatLimits

_windows = st.lists(
    st.builds(
        EnrollmentWindowSnapshot,
        percentage_slots=st.sampled_from([0, 50, 100]),
        restrict_to_configured_users=st.booleans(),
    ),
    max_size=3,
)


def _seating(
    windows: list[EnrollmentWindowSnapshot], *, limit: int = 4, enrolled: int = 0
) -> SessionSeatingDTO:
    return SessionSeatingDTO(
        title="Smoki",
        participants_limit=limit,
        host_ids=frozenset(),
        enrolled_count=enrolled,
        eligible_windows=windows,
    )


class TestSeatLimits:
    def test_an_actor_no_window_admits_has_no_seat_on_offer(self):
        seating = _seating(
            [
                EnrollmentWindowSnapshot(
                    percentage_slots=50, restrict_to_configured_users=True
                )
            ],
            enrolled=1,
        )

        assert SeatDesk.limits(seating, actor_configured=False) == SeatLimits(
            enrolled=1, member_limit=0, session_limit=2
        )

    def test_a_session_no_window_seats_has_no_limit_of_its_own(self):
        assert SeatDesk.limits(
            _seating([], enrolled=3), actor_configured=True
        ) == SeatLimits(enrolled=3, member_limit=0, session_limit=None)

    @given(
        windows=_windows,
        limit=st.integers(0, 6),
        enrolled=st.integers(0, 6),
        freed=st.integers(0, 3),
        configured=st.booleans(),
    )
    @example(
        windows=[EnrollmentWindowSnapshot(percentage_slots=100)],
        limit=4,
        enrolled=5,
        freed=1,
        configured=False,
    )
    def test_the_limits_leave_the_room_the_desk_counts(
        self, windows, limit, enrolled, freed, configured
    ):
        seating = _seating(windows, limit=limit, enrolled=enrolled)
        actor = EnrollmentPolicy.for_actor(windows, is_configured_user=configured)
        anyone = EnrollmentPolicy.for_actor(windows, is_configured_user=True)

        limits = SeatDesk.limits(seating, actor_configured=configured)

        assert limits.member_room(freed=freed) == SeatDesk.room(
            actor, seating, freed=freed
        )
        assert limits.session_room(freed=freed) == (
            SeatDesk.room(anyone, seating, freed=freed) if anyone.can_enroll else freed
        )
