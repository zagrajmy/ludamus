"""Accept a proposal onto the timetable."""

import logging
from datetime import datetime, timedelta
from typing import TYPE_CHECKING

from ludamus.mills.event import require_session_in_sphere
from ludamus.mills.sphere import can_write_programme
from ludamus.pacts.durations import DEFAULT_DURATION_MINUTES, duration_minutes
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.event import EventPublicationInvalidError
from ludamus.pacts.session_cards import (
    BusyWindowDTO,
    PlacementAvailabilityDTO,
    ProposalAcceptContextDTO,
)
from ludamus.pacts.sessions import (
    AnonymousProposalAcceptedNotification,
    ProposalAcceptDeniedError,
    ProposalAcceptedNotification,
    ProposalScheduledError,
    SessionDTO,
)
from ludamus.pacts.timetable import (
    AgendaItemDTO,
    PlacementRejectedError,
    PlacementRejection,
    SessionPlacement,
)
from ludamus.specs.sessions import resolve_event_toggle

logger = logging.getLogger(__name__)

if TYPE_CHECKING:
    from collections.abc import Sequence

    from ludamus.pacts.event import EventDTO
    from ludamus.pacts.sessions import (
        ProposalAcceptedNotifierProtocol,
        SessionRepositoryProtocol,
    )
    from ludamus.pacts.sphere import SphereRepositoryProtocol
    from ludamus.pacts.timetable import (
        AgendaItemRepositoryProtocol,
        SessionPlacementServiceProtocol,
    )
    from ludamus.pacts.user import UserRepositoryProtocol


def announce_acceptance(
    *,
    sessions: SessionRepositoryProtocol,
    notifier: ProposalAcceptedNotifierProtocol,
    session: SessionDTO,
    event: EventDTO,
    placed: bool,
) -> None:
    # Everyone who runs the session hears about it: the account that proposed
    # it and any facilitator profile linked to an account. A proposal sent
    # without an account is answered at the address it was sent from.
    facilitators = sessions.read_facilitators(session.pk)
    candidate_ids = (session.presenter_id, *(f.user_id for f in facilitators))
    recipient_ids = {user_id for user_id in candidate_ids if user_id is not None}
    if not recipient_ids:
        _announce_to_contact(
            notifier=notifier, session=session, event=event, placed=placed
        )
        return
    for recipient_id in sorted(recipient_ids):
        notifier.notify_proposal_accepted(
            ProposalAcceptedNotification(
                recipient_user_id=recipient_id,
                session_id=session.pk,
                session_title=session.title,
                event_name=event.name,
                event_slug=event.slug,
                placed=placed,
            )
        )


def _announce_to_contact(
    *,
    notifier: ProposalAcceptedNotifierProtocol,
    session: SessionDTO,
    event: EventDTO,
    placed: bool,
) -> None:
    # NOTE: only the propose form records a language, and only its copy
    # promises an answer at the address given; an imported or hand-entered
    # contact never asked to be mailed.
    if not (session.contact_email and session.contact_language):
        logger.info("Accepted session %s has no one to notify", session.pk)
        return
    notifier.notify_anonymous_proposal_accepted(
        AnonymousProposalAcceptedNotification(
            contact_email=session.contact_email,
            language=session.contact_language,
            session_id=session.pk,
            session_title=session.title,
            event_name=event.name,
            event_slug=event.slug,
            placed=placed,
        )
    )


# What a refused placement means on the accept page.
_ACCEPT_ERRORS: dict[PlacementRejection, type[Exception]] = {
    PlacementRejection.SPACE_REQUIRED: NotFoundError,
    PlacementRejection.SESSION_NOT_ACCEPTED: ProposalScheduledError,
    PlacementRejection.BEFORE_PUBLICATION: EventPublicationInvalidError,
}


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
        space_required = self._requires_space(event)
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

    def _requires_space(self, event: EventDTO) -> bool:
        return resolve_event_toggle(
            event_override=event.require_session_space,
            sphere_default=self._spheres.read(event.sphere_id).require_session_space,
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
        """
        if not self._can_accept(user_slug=user_slug, sphere_id=sphere_id):
            raise ProposalAcceptDeniedError
        session = self._sessions.read(session_id)
        event = require_session_in_sphere(
            sessions=self._sessions, session_pk=session_id, sphere_id=sphere_id
        )
        if space_id is not None and space_id not in {
            option.pk for option in self._sessions.read_space_options(session_id)
        }:
            raise NotFoundError
        try:
            self._placement.accept_session(
                session_pk=session_id,
                placement=SessionPlacement(
                    space_pk=space_id,
                    start_time=start_time,
                    end_time=start_time
                    + timedelta(minutes=_placement_minutes(session)),
                ),
                event_pk=event.pk,
                user_pk=self._active_users.read(user_slug).pk,
            )
        except PlacementRejectedError as error:
            if error.reason in _ACCEPT_ERRORS:
                raise _ACCEPT_ERRORS[error.reason] from error
            raise
