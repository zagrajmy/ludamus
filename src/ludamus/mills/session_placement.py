"""Place, move, accept and take down a session on the timetable."""

from __future__ import annotations

from typing import TYPE_CHECKING, NamedTuple, assert_never

from ludamus.mills.event import event_span, require_session_in_event, write_grown_dates
from ludamus.mills.proposal_acceptance import announce_acceptance
from ludamus.mills.timetable import leaf_space_pks
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.sessions import SessionStatus
from ludamus.pacts.timetable import (
    PlacementRejectedError,
    PlacementRejection,
    ScheduleChangeAction,
    ScheduleChangeLogData,
    SessionPlacement,
    SessionPlacementServiceProtocol,
)
from ludamus.specs.session_placement import (
    Accepted,
    EventRules,
    Grown,
    Moved,
    Placed,
    Refused,
    SessionState,
    Unchanged,
    decide_placement,
    window_refusal,
)
from ludamus.specs.sessions import resolve_event_toggle

if TYPE_CHECKING:
    from datetime import datetime

    from ludamus.pacts.event import EventDTO
    from ludamus.pacts.services import TransactionProtocol
    from ludamus.pacts.sessions import ProposalAcceptedNotifierProtocol
    from ludamus.pacts.sphere import SphereRepositoryProtocol
    from ludamus.pacts.timetable import AgendaItemDTO, TimetableRepos

_REJECTIONS = {
    PlacementRejection.NAIVE_DATETIME: "placement datetimes must include a timezone",
    PlacementRejection.END_NOT_AFTER_START: "end_time must be after start_time",
    PlacementRejection.SPACE_REQUIRED: "This event places every session in a space.",
    PlacementRejection.SESSION_NOT_ACCEPTED: (
        "Session {session_pk} is not in ACCEPTED status"
    ),
    PlacementRejection.BEFORE_PUBLICATION: (
        "start_time is before the event's publication_time; move the "
        "publication first (update_event)"
    ),
}


def _rejected(reason: PlacementRejection, session_pk: int) -> PlacementRejectedError:
    return PlacementRejectedError(
        reason, _REJECTIONS[reason].format(session_pk=session_pk)
    )


def _placement_of(item: AgendaItemDTO | None) -> SessionPlacement | None:
    if item is None:
        return None
    return SessionPlacement(
        space_pk=item.space_id, start_time=item.start_time, end_time=item.end_time
    )


class _Request(NamedTuple):
    session_pk: int
    event_pk: int
    user_pk: int | None
    placement: SessionPlacement


class SessionPlacementService(SessionPlacementServiceProtocol):
    """Writes where a session sits on the timetable.

    The rules are `decide_placement` in specs. A placement here locks, reads
    the session and the event, asks for the decision and writes what it says.
    """

    def __init__(
        self,
        transaction: TransactionProtocol,
        repos: TimetableRepos,
        *,
        spheres: SphereRepositoryProtocol,
        notifier: ProposalAcceptedNotifierProtocol,
    ) -> None:
        self._transaction = transaction
        self._repos = repos
        # Only to read whether its events require a space.
        self._spheres = spheres
        self._notifier = notifier

    def _requires_space(self, event: EventDTO) -> bool:
        return resolve_event_toggle(
            event_override=event.require_session_space,
            sphere_default=self._spheres.read(event.sphere_id).require_session_space,
        )

    def assign_session(
        self,
        *,
        session_pk: int,
        placement: SessionPlacement,
        event_pk: int,
        user_pk: int | None = None,
    ) -> None:
        """Place or move an accepted session.

        A room another session already holds is a ``RoomBookingConflict``
        (supported, not advised). The space lock still serialises the write.
        The session is still placed.
        """
        with self._transaction.atomic():
            require_session_in_event(
                sessions=self._repos.sessions, session_pk=session_pk, event_pk=event_pk
            )
            self._repos.sessions.lock(session_pk)
            if placement.space_pk is not None:
                if placement.space_pk not in leaf_space_pks(
                    self._repos.spaces.list_by_event(event_pk)
                ):
                    raise NotFoundError
                self._repos.spaces.lock(placement.space_pk)
            self._place(
                _Request(session_pk, event_pk, user_pk, placement), accepting=False
            )

    def accept_session(
        self,
        *,
        session_pk: int,
        placement: SessionPlacement,
        event_pk: int,
        user_pk: int,
    ) -> None:
        """Place a session and accept it where it is still pending.

        The caller answers for the space: an acceptance offers the session's
        own space options, not every room of the event.
        """
        with self._transaction.atomic():
            require_session_in_event(
                sessions=self._repos.sessions, session_pk=session_pk, event_pk=event_pk
            )
            self._repos.sessions.lock(session_pk)
            self._place(
                _Request(session_pk, event_pk, user_pk, placement), accepting=True
            )

    def _place(self, request: _Request, *, accepting: bool) -> None:
        # SAFETY: the dates the rule compares come from the locked row. Two
        # placements widening at once would otherwise let the later write
        # shrink the dates the earlier one had just grown.
        self._repos.events.lock(request.event_pk)
        event = self._repos.events.read(request.event_pk)
        session = self._repos.sessions.read(request.session_pk)
        placed = self._repos.agenda_items.read_by_session(request.session_pk)
        decision = decide_placement(
            SessionState(status=session.status, placement=_placement_of(placed)),
            request.placement,
            EventRules(
                span=event_span(event),
                space_required=self._requires_space(event),
                auto_confirm=event.auto_confirm_sessions,
            ),
            accepting=accepting,
        )
        match decision:
            case Unchanged():
                return
            case Refused(reason=reason):
                raise _rejected(reason, request.session_pk)
            case Placed() | Moved():
                self._repos.sessions.update(
                    request.session_pk, {"schedule_confirmed": decision.confirmed}
                )
                self._put(request, placed, decision.grown)
            case Accepted():
                # The session already has a unique slug from proposal creation;
                # regenerating it here dropped the uniqueness suffix and collided.
                self._repos.sessions.update(
                    request.session_pk,
                    {
                        "status": SessionStatus.ACCEPTED,
                        "facilitator_name": session.facilitator_name,
                        "schedule_confirmed": decision.confirmed,
                    },
                )
                self._put(request, placed, decision.grown)
                announce_acceptance(
                    sessions=self._repos.sessions,
                    notifier=self._notifier,
                    session=session,
                    event=event,
                    placed=True,
                )
            case _:
                assert_never(decision)

    def _put(
        self, request: _Request, placed: AgendaItemDTO | None, grown: Grown
    ) -> None:
        placement = request.placement
        # Programme placed past the event's edges moves the edges; the
        # grid's hours follow the items, so nothing else has to be told.
        write_grown_dates(
            events=self._repos.events, event_pk=request.event_pk, grown=grown
        )
        moved_from_pk = self._take_down(
            placed,
            event_pk=request.event_pk,
            session_pk=request.session_pk,
            user_pk=request.user_pk,
        )
        self._repos.agenda_items.create({
            "session_id": request.session_pk,
            "space_id": placement.space_pk,
            "start_time": placement.start_time,
            "end_time": placement.end_time,
        })
        # NOTE: errata are read from these logs, so an acceptance must leave
        # the same trace as a placement made on the timetable.
        log_data: ScheduleChangeLogData = {
            "event_id": request.event_pk,
            "session_id": request.session_pk,
            "user_id": request.user_pk,
            "action": ScheduleChangeAction.ASSIGN,
            "new_space_id": placement.space_pk,
            "new_start_time": placement.start_time,
            "new_end_time": placement.end_time,
            # A move is recorded as one here and never guessed at later:
            # the two rows are written together, so only this knows.
            "moved_from_id": moved_from_pk,
        }
        self._repos.schedule_change_logs.create(log_data)

    def _take_down(
        self,
        placed: AgendaItemDTO | None,
        *,
        event_pk: int,
        session_pk: int,
        user_pk: int | None,
    ) -> int | None:
        if placed is None:
            return None
        self._repos.agenda_items.delete(placed.pk)
        log_data: ScheduleChangeLogData = {
            "event_id": event_pk,
            "session_id": session_pk,
            "user_id": user_pk,
            "action": ScheduleChangeAction.UNASSIGN,
            "old_space_id": placed.space_id,
            "old_start_time": placed.start_time,
            "old_end_time": placed.end_time,
        }
        return self._repos.schedule_change_logs.create(log_data)

    def unassign_session(
        self, *, session_pk: int, event_pk: int, user_pk: int | None = None
    ) -> int:
        """Take a session off the timetable; return the log row it wrote."""
        with self._transaction.atomic():
            require_session_in_event(
                sessions=self._repos.sessions, session_pk=session_pk, event_pk=event_pk
            )
            self._repos.sessions.lock(session_pk)
            log_pk = self._take_down(
                self._repos.agenda_items.read_by_session(session_pk),
                event_pk=event_pk,
                session_pk=session_pk,
                user_pk=user_pk,
            )
            if log_pk is None:
                raise NotFoundError
            self._repos.sessions.update(session_pk, {"schedule_confirmed": False})
            return log_pk

    def revert_change(
        self, *, log_pk: int, event_pk: int, user_pk: int | None = None
    ) -> None:
        log = self._repos.schedule_change_logs.read(log_pk)
        if log.event_id != event_pk:
            raise NotFoundError
        with self._transaction.atomic():
            self._repos.sessions.lock(log.session_id)
            latest_pk = self._repos.schedule_change_logs.latest_pk_for_session(
                event_pk, log.session_id
            )
            if latest_pk != log_pk:
                msg = "Only the latest change for a session can be reverted"
                raise ValueError(msg)
            revert_log: ScheduleChangeLogData = {
                "event_id": event_pk,
                "session_id": log.session_id,
                "user_id": user_pk,
                "action": ScheduleChangeAction.REVERT,
            }
            if log.action == ScheduleChangeAction.ASSIGN:
                agenda_item = self._repos.agenda_items.read_by_session(log.session_id)
                if agenda_item is None:
                    raise NotFoundError
                self._repos.agenda_items.delete(agenda_item.pk)
                revert_log["old_space_id"] = log.new_space_id
                revert_log["old_start_time"] = log.new_start_time
                revert_log["old_end_time"] = log.new_end_time
            elif log.action == ScheduleChangeAction.UNASSIGN:
                if log.old_start_time is None or log.old_end_time is None:
                    msg = "Cannot revert UNASSIGN: missing original placement data"
                    raise ValueError(msg)
                self._put_back(
                    log.session_id,
                    space_pk=log.old_space_id,
                    start_time=log.old_start_time,
                    end_time=log.old_end_time,
                )
                revert_log["new_space_id"] = log.old_space_id
                revert_log["new_start_time"] = log.old_start_time
                revert_log["new_end_time"] = log.old_end_time
            else:
                msg = f"Cannot revert action: {log.action}"
                raise ValueError(msg)
            self._repos.sessions.update(log.session_id, {"schedule_confirmed": False})
            self._repos.schedule_change_logs.create(revert_log)

    def _put_back(
        self,
        session_pk: int,
        *,
        space_pk: int | None,
        start_time: datetime,
        end_time: datetime,
    ) -> None:
        # No space is the original placement only where the event
        # allows one; where it requires a space, it was deleted.
        if space_pk is None and self._requires_space(
            self._repos.sessions.read_event(session_pk)
        ):
            msg = "Cannot revert UNASSIGN: its space no longer exists"
            raise ValueError(msg)
        # Undo restores a placement that was legitimate when it was
        # made, so the event's own bounds are not re-checked here:
        # dates edited afterwards must not strand the change log.
        if (reason := window_refusal(start_time, end_time)) is not None:
            raise _rejected(reason, session_pk)
        if self._repos.sessions.read(session_pk).status != SessionStatus.ACCEPTED:
            raise _rejected(PlacementRejection.SESSION_NOT_ACCEPTED, session_pk)
        self._repos.agenda_items.create({
            "session_id": session_pk,
            "space_id": space_pk,
            "start_time": start_time,
            "end_time": end_time,
        })
