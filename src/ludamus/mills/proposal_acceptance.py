"""Accept a proposal onto the timetable."""

from datetime import datetime, timedelta
from typing import TYPE_CHECKING

from ludamus.mills.event import require_session_in_sphere, requires_session_space
from ludamus.mills.sphere import can_write_programme
from ludamus.pacts.durations import DEFAULT_DURATION_MINUTES, duration_minutes
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.session_cards import (
    BusyWindowDTO,
    PlacementAvailabilityDTO,
    ProposalAcceptContextDTO,
)
from ludamus.pacts.sessions import ProposalAcceptDeniedError, SessionDTO
from ludamus.pacts.timetable import AgendaItemDTO, SessionPlacement

if TYPE_CHECKING:
    from collections.abc import Sequence

    from ludamus.pacts.sessions import SessionRepositoryProtocol
    from ludamus.pacts.sphere import SphereRepositoryProtocol
    from ludamus.pacts.timetable import (
        AgendaItemRepositoryProtocol,
        SessionPlacementServiceProtocol,
    )
    from ludamus.pacts.user import UserRepositoryProtocol


def _placement_minutes(session: SessionDTO) -> int:
    return duration_minutes(session.duration) or DEFAULT_DURATION_MINUTES


def _placement_availability(
    *, space_ids: set[int], placed: Sequence[AgendaItemDTO]
) -> PlacementAvailabilityDTO:
    return PlacementAvailabilityDTO(
        busy_by_space={
            pk: [
                BusyWindowDTO(start=start, end=end)
                for start, end in sorted(
                    (item.start_time, item.end_time)
                    for item in placed
                    if item.space_id == pk
                )
            ]
            for pk in sorted(space_ids)
        }
    )


class ProposalAcceptanceService:
    def __init__(
        self,
        *,
        sessions: SessionRepositoryProtocol,
        agenda_items: AgendaItemRepositoryProtocol,
        active_users: UserRepositoryProtocol,
        spheres: SphereRepositoryProtocol,
        placement: SessionPlacementServiceProtocol,
    ) -> None:
        self._sessions = sessions
        self._agenda_items = agenda_items
        self._active_users = active_users
        self._spheres = spheres
        self._placement = placement

    def get_accept_context(
        self, *, session_id: int, user_slug: str, sphere_id: int
    ) -> ProposalAcceptContextDTO | None:
        try:
            session = self._sessions.read(session_id)
            event = require_session_in_sphere(
                sessions=self._sessions, session_pk=session.pk, sphere_id=sphere_id
            )
        except NotFoundError:
            return None
        space_options = self._sessions.read_space_options(session.pk)
        space_required = requires_session_space(spheres=self._spheres, event=event)
        return ProposalAcceptContextDTO(
            session=session,
            event=event,
            presenter=self._sessions.read_presenter(session.pk),
            space_options=space_options,
            availability=self._sessions.read_availability(session.pk),
            duration_minutes=_placement_minutes(session),
            space_required=space_required,
            placements=_placement_availability(
                space_ids={option.pk for option in space_options},
                placed=[
                    item
                    for item in self._agenda_items.list_by_event(event.pk)
                    if item.session_id != session.pk
                ],
            ),
            field_values=self._sessions.read_field_values(session.pk),
            can_accept=self._can_accept(user_slug=user_slug, sphere_id=sphere_id),
        )

    def _can_accept(self, *, user_slug: str, sphere_id: int) -> bool:
        return can_write_programme(
            users=self._active_users,
            spheres=self._spheres,
            sphere_id=sphere_id,
            user_slug=user_slug,
        )

    def accept_session(
        self,
        *,
        session_id: int,
        space_id: int | None,
        start_time: datetime,
        user_slug: str,
        sphere_id: int,
    ) -> None:
        """Accept a proposal onto the timetable.

        A room another session already holds is a ``RoomBookingConflict``
        (supported, not advised). The session is still placed.

        Raises:
            ProposalAcceptDeniedError: the user may not write programme.
            PlacementRejectedError: the placement rule refuses the placement.
        """
        if not self._can_accept(user_slug=user_slug, sphere_id=sphere_id):
            raise ProposalAcceptDeniedError
        session = self._sessions.read(session_id)
        event = require_session_in_sphere(
            sessions=self._sessions, session_pk=session_id, sphere_id=sphere_id
        )
        self._placement.accept_session(
            session_pk=session_id,
            placement=SessionPlacement(
                space_pk=space_id,
                start_time=start_time,
                end_time=start_time + timedelta(minutes=_placement_minutes(session)),
            ),
            event_pk=event.pk,
            user_pk=self._active_users.read(user_slug).pk,
        )
