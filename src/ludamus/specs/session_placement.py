"""What a request to place, move or accept a session does to the timetable."""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING

from ludamus.pacts.event import BeforePublication, EventSpan, Grown, widen
from ludamus.pacts.sessions import SessionStatus
from ludamus.pacts.timetable import PlacementRejection

if TYPE_CHECKING:
    from datetime import datetime

    from ludamus.pacts.timetable import SessionPlacement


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
    """An accepted session gets its first placement or moves to a new one."""

    confirmed: bool
    grown: Grown


@dataclass(frozen=True, slots=True)
class Accepted:
    """A pending session is accepted and placed: its people are told."""

    confirmed: bool
    grown: Grown


type PlacementDecision = Unchanged | Refused | Placed | Accepted


def window_refusal(start: datetime, end: datetime) -> PlacementRejection | None:
    """Say why a window cannot hold a session, or None where it can."""
    if start.utcoffset() is None or end.utcoffset() is None:
        return PlacementRejection.NAIVE_DATETIME
    if end <= start:
        return PlacementRejection.END_NOT_AFTER_START
    return None


def decide_placement(
    *,
    session: SessionState,
    requested: SessionPlacement,
    event: EventRules,
    accepting: bool,
) -> PlacementDecision:
    """Decide what placing `session` at `requested` does.

    `accepting` says the request may also accept a pending session; the
    timetable places only what is accepted already. A room another session
    holds is no refusal: conflicts are reported, not prevented.
    """
    if (
        reason := _refusal(
            session.status,
            requested,
            space_required=event.space_required,
            accepting=accepting,
        )
    ) is not None:
        return Refused(reason)
    if session.status is SessionStatus.ACCEPTED and session.placement == requested:
        return Unchanged()
    grown = widen(event.span, start=requested.start_time, end=requested.end_time)
    if isinstance(grown, BeforePublication):
        return Refused(PlacementRejection.BEFORE_PUBLICATION)
    # The event decides whether a first placement counts as agreed. A move
    # needs the facilitator's fresh agreement to the new time.
    confirmed = event.auto_confirm and session.placement is None
    if session.status is SessionStatus.PENDING:
        return Accepted(confirmed=confirmed, grown=grown)
    return Placed(confirmed=confirmed, grown=grown)


def restore_refusal(
    status: SessionStatus, restored: SessionPlacement, *, space_required: bool
) -> PlacementRejection | None:
    """Say why an undo cannot put a session back, or None where it can.

    An undo restores a placement that was legitimate when it was made, so the
    event's dates are not checked: dates edited afterwards must not strand the
    change log. A space deleted since then leaves no space, which an event
    that requires one refuses.
    """
    return _refusal(status, restored, space_required=space_required, accepting=False)


def _refusal(
    status: SessionStatus,
    requested: SessionPlacement,
    *,
    space_required: bool,
    accepting: bool,
) -> PlacementRejection | None:
    if (window := window_refusal(requested.start_time, requested.end_time)) is not None:
        return window
    if requested.space_pk is None and space_required:
        return PlacementRejection.SPACE_REQUIRED
    placeable = status is SessionStatus.ACCEPTED or (
        accepting and status is SessionStatus.PENDING
    )
    return None if placeable else PlacementRejection.SESSION_NOT_ACCEPTED
