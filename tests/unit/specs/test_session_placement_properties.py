"""Rules of placing, moving and accepting a session on the timetable.

Each property states one rule `decide_placement`, `restore_refusal` or
`widen` keeps for every session, every requested placement and every event.
`HYPOTHESIS_PROFILE=crosshair` solves for a counterexample instead of drawing
random ones.
"""

from datetime import UTC, datetime, timedelta

from hypothesis import assume, example, given
from hypothesis import strategies as st

from ludamus.pacts.event import BeforePublication, EventSpan, Grown, widen
from ludamus.pacts.sessions import SessionStatus
from ludamus.pacts.timetable import PlacementRejection, SessionPlacement
from ludamus.specs.session_placement import (
    Accepted,
    EventRules,
    Placed,
    Refused,
    SessionState,
    Unchanged,
    decide_placement,
    restore_refusal,
)

_ROOM = 7
_OPENS = datetime(2026, 8, 1, 8, tzinfo=UTC)
_CLOSES = datetime(2026, 8, 3, 20, tzinfo=UTC)
_NOON = datetime(2026, 8, 2, 12, tzinfo=UTC)

# NOTE: hours around one weekend, so a window often touches an event edge, the
# publication time or the placement the session already has.
_times = st.integers(min_value=-72, max_value=72).map(
    lambda hours: _NOON + timedelta(hours=hours)
)
_spaces = st.sampled_from([None, _ROOM, _ROOM + 1])
_statuses = st.sampled_from(SessionStatus)


@st.composite
def placements(draw: st.DrawFn) -> SessionPlacement:
    start = draw(_times)
    hours = draw(st.integers(min_value=1, max_value=6))
    return SessionPlacement(
        space_pk=draw(_spaces),
        start_time=start,
        end_time=start + timedelta(hours=hours),
    )


@st.composite
def spans(draw: st.DrawFn) -> EventSpan:
    start = draw(_times)
    days = draw(st.integers(min_value=1, max_value=3))
    return EventSpan(
        start=start,
        end=start + timedelta(days=days),
        publication=draw(st.none() | _times),
    )


_events = st.builds(
    EventRules, span=spans(), space_required=st.booleans(), auto_confirm=st.booleans()
)
_sessions = st.builds(
    SessionState, status=_statuses, placement=st.none() | placements()
)


def _slot(
    start: datetime = _NOON, *, hours: int = 2, space_pk: int | None = _ROOM
) -> SessionPlacement:
    return SessionPlacement(
        space_pk=space_pk, start_time=start, end_time=start + timedelta(hours=hours)
    )


def _event(
    *,
    publication: datetime | None = None,
    space_required: bool = True,
    auto_confirm: bool = False,
) -> EventRules:
    return EventRules(
        span=EventSpan(start=_OPENS, end=_CLOSES, publication=publication),
        space_required=space_required,
        auto_confirm=auto_confirm,
    )


def _accepted(placement: SessionPlacement | None = None) -> SessionState:
    return SessionState(status=SessionStatus.ACCEPTED, placement=placement)


def _pending(placement: SessionPlacement | None = None) -> SessionState:
    return SessionState(status=SessionStatus.PENDING, placement=placement)


def _is_valid(requested: SessionPlacement, event: EventRules) -> bool:
    return not (requested.space_pk is None and event.space_required)


def _before_publication(requested: SessionPlacement, span: EventSpan) -> bool:
    return (
        requested.start_time < span.start
        and span.publication is not None
        and requested.start_time < span.publication
    )


@given(_sessions, placements(), _events, st.booleans(), st.booleans())
@example(
    session=_accepted(), requested=_slot(), event=_event(), accepting=False, on_end=True
)
@example(
    session=_pending(), requested=_slot(), event=_event(), accepting=True, on_end=False
)
def test_a_window_without_a_timezone_is_refused(
    session, requested, event, accepting, on_end
):
    naive = SessionPlacement(
        space_pk=requested.space_pk,
        start_time=(
            requested.start_time
            if on_end
            else requested.start_time.replace(tzinfo=None)
        ),
        end_time=(
            requested.end_time.replace(tzinfo=None) if on_end else requested.end_time
        ),
    )

    decision = decide_placement(
        session=session, requested=naive, event=event, accepting=accepting
    )

    assert decision == Refused(PlacementRejection.NAIVE_DATETIME)


@given(
    _sessions,
    placements(),
    _events,
    st.booleans(),
    st.integers(min_value=0, max_value=6),
)
@example(
    session=_accepted(), requested=_slot(), event=_event(), accepting=False, back=0
)
@example(session=_accepted(), requested=_slot(), event=_event(), accepting=True, back=3)
def test_a_window_that_does_not_move_forward_is_refused(
    session, requested, event, accepting, back
):
    backwards = SessionPlacement(
        space_pk=requested.space_pk,
        start_time=requested.start_time,
        end_time=requested.start_time - timedelta(hours=back),
    )

    decision = decide_placement(
        session=session, requested=backwards, event=event, accepting=accepting
    )

    assert decision == Refused(PlacementRejection.END_NOT_AFTER_START)


@given(_sessions, placements(), _events, st.booleans())
@example(
    session=_accepted(),
    requested=_slot(space_pk=None),
    event=_event(space_required=True),
    accepting=False,
)
@example(
    session=_accepted(),
    requested=_slot(space_pk=None),
    event=_event(space_required=False),
    accepting=False,
)
@example(
    session=_accepted(_slot(space_pk=None)),
    requested=_slot(space_pk=None),
    event=_event(space_required=True),
    accepting=True,
)
def test_no_space_is_refused_exactly_where_the_event_requires_one(
    session, requested, event, accepting
):
    decision = decide_placement(
        session=session, requested=requested, event=event, accepting=accepting
    )

    missing = requested.space_pk is None and event.space_required
    assert (decision == Refused(PlacementRejection.SPACE_REQUIRED)) == missing


@given(_sessions, placements(), _events)
@example(session=_pending(), requested=_slot(), event=_event())
@example(
    session=SessionState(status=SessionStatus.REJECTED, placement=_slot()),
    requested=_slot(),
    event=_event(),
)
@example(session=_accepted(), requested=_slot(), event=_event())
def test_the_timetable_places_only_an_accepted_session(session, requested, event):
    assume(_is_valid(requested, event))

    decision = decide_placement(
        session=session, requested=requested, event=event, accepting=False
    )

    not_accepted = session.status is not SessionStatus.ACCEPTED
    assert (
        decision == Refused(PlacementRejection.SESSION_NOT_ACCEPTED)
    ) == not_accepted


@given(_sessions, placements(), _events)
@example(
    session=SessionState(status=SessionStatus.ON_HOLD, placement=None),
    requested=_slot(),
    event=_event(),
)
@example(
    session=SessionState(status=SessionStatus.REJECTED, placement=None),
    requested=_slot(),
    event=_event(),
)
@example(session=_pending(), requested=_slot(), event=_event())
def test_an_acceptance_takes_a_pending_or_an_accepted_session(
    session, requested, event
):
    assume(_is_valid(requested, event))

    decision = decide_placement(
        session=session, requested=requested, event=event, accepting=True
    )

    closed = session.status not in {SessionStatus.PENDING, SessionStatus.ACCEPTED}
    assert (decision == Refused(PlacementRejection.SESSION_NOT_ACCEPTED)) == closed


@given(placements(), _events, st.booleans())
@example(requested=_slot(), event=_event(), accepting=False)
@example(requested=_slot(), event=_event(auto_confirm=True), accepting=True)
@example(
    requested=_slot(_OPENS - timedelta(days=1)),
    event=_event(publication=_OPENS),
    accepting=False,
)
def test_the_placement_an_accepted_session_already_has_changes_nothing(
    requested, event, accepting
):
    assume(_is_valid(requested, event))

    decision = decide_placement(
        session=_accepted(requested),
        requested=requested,
        event=event,
        accepting=accepting,
    )

    assert decision == Unchanged()


@given(_sessions, placements(), _events, st.booleans())
@example(session=_accepted(), requested=_slot(_NOON), event=_event(), accepting=False)
@example(
    session=_accepted(_slot(_NOON)),
    requested=_slot(_NOON, hours=3),
    event=_event(),
    accepting=False,
)
@example(
    session=_accepted(_slot(_NOON)),
    requested=_slot(_NOON, space_pk=_ROOM + 1),
    event=_event(),
    accepting=True,
)
@example(
    session=_accepted(_slot(_NOON)),
    requested=_slot(_NOON + timedelta(hours=1)),
    event=_event(),
    accepting=False,
)
@example(
    session=_accepted(_slot(_NOON)),
    requested=_slot(_NOON),
    event=_event(),
    accepting=False,
)
def test_only_the_same_space_and_window_change_nothing(
    session, requested, event, accepting
):
    decision = decide_placement(
        session=session, requested=requested, event=event, accepting=accepting
    )

    if decision == Unchanged():
        assert session.placement == requested
    if session.placement != requested:
        assert decision != Unchanged()


@given(_sessions, placements(), _events, st.booleans())
@example(
    session=_accepted(),
    requested=_slot(_OPENS - timedelta(hours=2)),
    event=_event(publication=_OPENS - timedelta(hours=1)),
    accepting=False,
)
@example(
    session=_pending(),
    requested=_slot(_OPENS - timedelta(hours=2)),
    event=_event(publication=_OPENS - timedelta(hours=1)),
    accepting=True,
)
@example(
    session=_accepted(),
    requested=_slot(_OPENS - timedelta(hours=2)),
    event=_event(publication=_OPENS - timedelta(hours=2)),
    accepting=False,
)
@example(
    session=_accepted(),
    requested=_slot(_OPENS - timedelta(hours=2)),
    event=_event(publication=None),
    accepting=False,
)
def test_a_new_placement_never_starts_the_event_before_it_is_public(
    session, requested, event, accepting
):
    decision = decide_placement(
        session=session, requested=requested, event=event, accepting=accepting
    )

    if decision == Refused(PlacementRejection.BEFORE_PUBLICATION):
        assert _before_publication(requested, event.span)
    if isinstance(decision, Placed | Accepted):
        assert not _before_publication(requested, event.span)


@given(placements() | st.none(), placements(), _events, st.booleans())
@example(current=None, requested=_slot(), event=_event(), accepting=False)
@example(current=_slot(), requested=_slot(hours=3), event=_event(), accepting=False)
@example(
    current=None,
    requested=_slot(_OPENS - timedelta(days=1)),
    event=_event(publication=_OPENS),
    accepting=True,
)
def test_a_valid_request_for_an_accepted_session_fails_only_on_publication(
    current, requested, event, accepting
):
    assume(_is_valid(requested, event))
    assume(current != requested)

    decision = decide_placement(
        session=_accepted(current),
        requested=requested,
        event=event,
        accepting=accepting,
    )

    if _before_publication(requested, event.span):
        assert decision == Refused(PlacementRejection.BEFORE_PUBLICATION)
    else:
        assert isinstance(decision, Placed)


@given(placements() | st.none(), placements(), _events)
@example(current=None, requested=_slot(), event=_event())
@example(current=_slot(), requested=_slot(), event=_event())
@example(current=_slot(), requested=_slot(hours=3), event=_event())
def test_accepting_a_pending_session_is_a_first_acceptance(current, requested, event):
    assume(_is_valid(requested, event))
    assume(not _before_publication(requested, event.span))

    decision = decide_placement(
        session=_pending(current), requested=requested, event=event, accepting=True
    )

    assert isinstance(decision, Accepted)


@given(_sessions, placements(), _events, st.booleans())
@example(
    session=_accepted(),
    requested=_slot(),
    event=_event(auto_confirm=True),
    accepting=False,
)
@example(
    session=_accepted(),
    requested=_slot(),
    event=_event(auto_confirm=False),
    accepting=False,
)
@example(
    session=_accepted(_slot()),
    requested=_slot(hours=3),
    event=_event(auto_confirm=True),
    accepting=True,
)
@example(
    session=_pending(),
    requested=_slot(),
    event=_event(auto_confirm=True),
    accepting=True,
)
@example(
    session=_pending(_slot()),
    requested=_slot(hours=3),
    event=_event(auto_confirm=True),
    accepting=True,
)
def test_only_a_first_placement_is_confirmed_and_only_where_the_event_says_so(
    session, requested, event, accepting
):
    decision = decide_placement(
        session=session, requested=requested, event=event, accepting=accepting
    )

    assume(isinstance(decision, Placed | Accepted))
    first = session.placement is None
    assert decision.confirmed == (event.auto_confirm and first)


@given(placements() | st.none(), placements(), _events)
@example(current=None, requested=_slot(), event=_event())
@example(current=_slot(), requested=_slot(), event=_event())
@example(current=_slot(), requested=_slot(hours=3), event=_event(auto_confirm=True))
def test_the_timetable_and_an_acceptance_agree_on_an_accepted_session(
    current, requested, event
):
    session = _accepted(current)

    assert decide_placement(
        session=session, requested=requested, event=event, accepting=False
    ) == decide_placement(
        session=session, requested=requested, event=event, accepting=True
    )


@given(_sessions, placements(), _events, st.booleans())
@example(
    session=_accepted(),
    requested=_slot(_CLOSES - timedelta(hours=1)),
    event=_event(),
    accepting=False,
)
@example(
    session=_pending(),
    requested=_slot(_OPENS - timedelta(hours=1)),
    event=_event(),
    accepting=True,
)
@example(
    session=_accepted(_slot()), requested=_slot(_OPENS), event=_event(), accepting=False
)
def test_a_placement_grows_the_event_exactly_as_widening_its_dates_would(
    session, requested, event, accepting
):
    decision = decide_placement(
        session=session, requested=requested, event=event, accepting=accepting
    )

    assume(isinstance(decision, Placed | Accepted))
    assert decision.grown == widen(
        event.span, start=requested.start_time, end=requested.end_time
    )


@given(_statuses, placements(), _events)
@example(
    status=SessionStatus.ACCEPTED,
    restored=_slot(_OPENS - timedelta(days=1)),
    event=_event(publication=_OPENS),
)
@example(
    status=SessionStatus.ACCEPTED,
    restored=_slot(_CLOSES + timedelta(days=1)),
    event=_event(),
)
def test_an_undo_refuses_what_the_timetable_refuses_except_the_event_dates(
    status, restored, event
):
    refusal = restore_refusal(status, restored, space_required=event.space_required)

    decision = decide_placement(
        session=SessionState(status=status, placement=None),
        requested=restored,
        event=event,
        accepting=False,
    )
    if isinstance(decision, Refused) and (
        decision.reason is not PlacementRejection.BEFORE_PUBLICATION
    ):
        assert refusal == decision.reason
    else:
        assert refusal is None


@given(_statuses, placements(), st.booleans())
@example(
    status=SessionStatus.ACCEPTED, restored=_slot(space_pk=None), space_required=True
)
@example(
    status=SessionStatus.ACCEPTED, restored=_slot(space_pk=None), space_required=False
)
@example(status=SessionStatus.PENDING, restored=_slot(), space_required=False)
def test_an_undo_puts_back_only_an_accepted_session_with_a_space_it_needs(
    status, restored, space_required
):
    refusal = restore_refusal(status, restored, space_required=space_required)

    if restored.space_pk is None and space_required:
        assert refusal is PlacementRejection.SPACE_REQUIRED
    elif status is not SessionStatus.ACCEPTED:
        assert refusal is PlacementRejection.SESSION_NOT_ACCEPTED
    else:
        assert refusal is None


@given(spans(), placements())
@example(
    span=EventSpan(start=_OPENS, end=_CLOSES, publication=None),
    window=_slot(_OPENS - timedelta(hours=1)),
)
@example(
    span=EventSpan(start=_OPENS, end=_CLOSES, publication=None),
    window=_slot(_CLOSES - timedelta(hours=1)),
)
@example(
    span=EventSpan(start=_OPENS, end=_CLOSES, publication=None),
    window=_slot(_OPENS, hours=1),
)
@example(
    span=EventSpan(start=_OPENS, end=_CLOSES, publication=None),
    window=_slot(_CLOSES - timedelta(hours=2)),
)
def test_widened_dates_cover_the_window_and_never_shrink(span, window):
    grown = widen(span, start=window.start_time, end=window.end_time)

    assume(isinstance(grown, Grown))
    start = grown.start or span.start
    end = grown.end or span.end
    assert start == min(span.start, window.start_time)
    assert end == max(span.end, window.end_time)
    # An edge the window does not pass is left out, so it is not written.
    assert (grown.start is None) == (window.start_time >= span.start)
    assert (grown.end is None) == (window.end_time <= span.end)


@given(spans(), placements())
@example(
    span=EventSpan(start=_OPENS, end=_CLOSES, publication=_OPENS),
    window=_slot(_OPENS - timedelta(hours=1)),
)
@example(
    span=EventSpan(start=_OPENS, end=_CLOSES, publication=_OPENS - timedelta(hours=1)),
    window=_slot(_OPENS - timedelta(hours=1)),
)
@example(
    span=EventSpan(start=_OPENS, end=_CLOSES, publication=_OPENS + timedelta(hours=4)),
    window=_slot(_OPENS + timedelta(hours=1)),
)
@example(
    span=EventSpan(start=_OPENS, end=_CLOSES, publication=None),
    window=_slot(_OPENS - timedelta(hours=1)),
)
def test_dates_widen_unless_the_event_would_start_before_it_is_public(span, window):
    grown = widen(span, start=window.start_time, end=window.end_time)

    assert (grown == BeforePublication()) == _before_publication(window, span)
