"""What a request to place, move or accept a session does to the timetable."""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING

from ludamus.pacts.sessions import SessionStatus
from ludamus.pacts.timetable import PlacementRejection

if TYPE_CHECKING:
    from datetime import datetime

    from ludamus.pacts.timetable import SessionPlacement


@dataclass(frozen=True, slots=True)
class EventSpan:
    """An event's dates, read from the locked row."""

    start: datetime
    end: datetime
    publication: datetime | None


@dataclass(frozen=True, slots=True)
class Grown:
    """The edges the event moves to; None where an edge stays."""

    start: datetime | None = None
    end: datetime | None = None


@dataclass(frozen=True, slots=True)
class BeforePublication:
    """The window starts the event before it is public: nothing moves."""


type Widening = Grown | BeforePublication


def widen(span: EventSpan, *, start: datetime, end: datetime) -> Widening:
    """Grow the event's dates until the window fits.

    Programme placed past the event's edges is the organizer's decision, so
    the edges follow it rather than refusing. Publication is the one edge
    that cannot move on its own: an event cannot start before it is public.
    """
    new_start = start if start < span.start else None
    if (
        new_start is not None
        and span.publication is not None
        and start < span.publication
    ):
        return BeforePublication()
    return Grown(start=new_start, end=end if end > span.end else None)


@dataclass(frozen=True, slots=True)
class SessionState:
    """A session's status and where it is placed now, read under its lock."""

    status: SessionStatus
    placement: SessionPlacement | None


@dataclass(frozen=True, slots=True)
class EventRules:
    """The event's dates and the settings a placement answers to."""

    span: EventSpan
    space_required: bool
    auto_confirm: bool


@dataclass(frozen=True, slots=True)
class Unchanged:
    """The session already has this placement: nothing is written."""


@dataclass(frozen=True, slots=True)
class Refused:
    """The placement is not allowed: nothing is written."""

    reason: PlacementRejection


@dataclass(frozen=True, slots=True)
class Placed:
    """An accepted session gets its first placement."""

    confirmed: bool
    grown: Grown


@dataclass(frozen=True, slots=True)
class Moved:
    """An accepted session leaves its placement for a new one."""

    grown: Grown

    @property
    def confirmed(self) -> bool:
        # A move needs the facilitator's fresh agreement to the new time.
        return False


@dataclass(frozen=True, slots=True)
class Accepted:
    """A pending session is accepted and placed: its people are told."""

    confirmed: bool
    grown: Grown


type PlacementDecision = Unchanged | Refused | Placed | Moved | Accepted


def window_refusal(start: datetime, end: datetime) -> PlacementRejection | None:
    """Say why a window cannot hold a session, or None where it can."""
    if start.utcoffset() is None or end.utcoffset() is None:
        return PlacementRejection.NAIVE_DATETIME
    if end <= start:
        return PlacementRejection.END_NOT_AFTER_START
    return None


def decide_placement(
    session: SessionState,
    requested: SessionPlacement,
    event: EventRules,
    *,
    accepting: bool,
) -> PlacementDecision:
    """Decide what placing `session` at `requested` does.

    `accepting` says the request may also accept a pending session; the
    timetable places only what is accepted already. A room another session
    holds is no refusal: conflicts are reported, not prevented.
    """
    if (reason := _refusal(session, requested, event, accepting=accepting)) is not None:
        return Refused(reason)
    if session.status is SessionStatus.ACCEPTED and session.placement == requested:
        return Unchanged()
    grown = widen(event.span, start=requested.start_time, end=requested.end_time)
    if isinstance(grown, BeforePublication):
        return Refused(PlacementRejection.BEFORE_PUBLICATION)
    first = session.placement is None
    # The event decides whether a first placement counts as agreed.
    confirmed = event.auto_confirm and first
    if session.status is SessionStatus.PENDING:
        return Accepted(confirmed=confirmed, grown=grown)
    if first:
        return Placed(confirmed=confirmed, grown=grown)
    return Moved(grown=grown)


def _refusal(
    session: SessionState,
    requested: SessionPlacement,
    event: EventRules,
    *,
    accepting: bool,
) -> PlacementRejection | None:
    if (window := window_refusal(requested.start_time, requested.end_time)) is not None:
        return window
    if requested.space_pk is None and event.space_required:
        return PlacementRejection.SPACE_REQUIRED
    placeable = session.status is SessionStatus.ACCEPTED or (
        accepting and session.status is SessionStatus.PENDING
    )
    return None if placeable else PlacementRejection.SESSION_NOT_ACCEPTED
