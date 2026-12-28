"""Read models that compose a session with its seats, slot and people."""

from datetime import datetime
from typing import TYPE_CHECKING, Protocol

from pydantic import BaseModel

from ludamus.pacts.availability import AvailabilityDTO
from ludamus.pacts.enrollment import SessionParticipationStatus, SessionSeatsDTO
from ludamus.pacts.event import EventDTO
from ludamus.pacts.fields import SessionFieldValueDTO
from ludamus.pacts.ids import EventId
from ludamus.pacts.party import PartyDTO
from ludamus.pacts.sessions import SessionDTO
from ludamus.pacts.timetable import AgendaItemDTO
from ludamus.pacts.user import UserDTO
from ludamus.pacts.venues import LocationData, SpaceOptionDTO

if TYPE_CHECKING:
    from ludamus.pacts.ids import SessionId, UserId


class BusyWindowDTO(BaseModel):
    start: datetime
    end: datetime


class PlacementAvailabilityDTO(BaseModel):
    """When each space the proposal could go to is already held.

    Accepting refuses a space another session holds at any moment of the new
    placement, so a space whose windows miss the start time picked plus the
    session's length is one accepting will not refuse.
    """

    busy_by_space: dict[int, list[BusyWindowDTO]]


class ProposalAcceptContextDTO(BaseModel):
    session: SessionDTO
    event: EventDTO
    presenter: UserDTO | None
    space_options: list[SpaceOptionDTO]
    # When the facilitator said they could run it, so the picker can suggest
    # a time instead of making the reviewer look it up on the proposal.
    availability: list[AvailabilityDTO]
    duration_minutes: int
    field_values: list[SessionFieldValueDTO]
    can_accept: bool
    # False where the event lets a session be placed without a space.
    space_required: bool
    placements: PlacementAvailabilityDTO


class SessionSeatDTO(BaseModel):
    # One held seat, as every card-shaped read lists them: the party's
    # history, the detail modal and the event page's cards.
    user: UserDTO
    status: SessionParticipationStatus
    creation_time: datetime


class SessionCardStatsDTO(SessionSeatsDTO):
    waiting_count: int
    # The windows that can seat this session, by id — not whether enrollment
    # is available, which is a question about a viewer. Intersecting these
    # with the viewer's own open windows is the only way to that answer, so
    # every reader has to state whose windows it means.
    enrollment_window_ids: frozenset[int]


class PartySessionHistoryDTO(SessionCardStatsDTO):
    session: SessionDTO
    agenda_item: AgendaItemDTO
    presenter: UserDTO | None
    participations: list[SessionSeatDTO]
    location: LocationData
    viewer_enrolled: bool


class PartyEventHistoryDTO(BaseModel):
    event_pk: EventId
    event_name: str
    event_slug: str
    sessions: list[PartySessionHistoryDTO]


class PartyDetailDTO(BaseModel):
    party: PartyDTO
    history: list[PartyEventHistoryDTO]


class PartySessionHistoryRepositoryProtocol(Protocol):
    @staticmethod
    def list_for_party(
        *, party_pk: int, viewer_pk: int
    ) -> list[PartyEventHistoryDTO]: ...


class PartySessionHistoryServiceProtocol(Protocol):
    def read_detail(
        self, *, party_pk: int, viewer_pk: int
    ) -> PartyDetailDTO | None: ...


class SessionModalDTO(SessionCardStatsDTO):
    session: SessionDTO
    agenda_item: AgendaItemDTO
    presenter: UserDTO | None
    participations: list[SessionSeatDTO]
    location: LocationData
    field_values: list[SessionFieldValueDTO]
    viewer_enrolled: bool
    viewer_waiting: bool
    # A companion the viewer manages holds a place; the viewer's own is not
    # counted here.
    viewer_holds_for_others: bool
    viewer_is_host: bool = False
    can_edit: bool
    is_ongoing: bool
    is_ended: bool


class SessionCardDTO(SessionCardStatsDTO):
    """One session as the event page's card, ledger row or room tile reads it."""

    session: SessionDTO
    # None while a proposal waits for a slot; every other field is filled
    # either way, so one card shape serves the schedule and the review queue.
    agenda_item: AgendaItemDTO | None
    presenter: UserDTO | None
    location: LocationData
    # Public fields only, in the organizer's field order.
    field_values: list[SessionFieldValueDTO]
    track_names: list[str]
    category_name: str
    # Empty when the reader asked for no roster: the card grid draws the first
    # seat holders, the compact ledger draws none and a big event has many.
    participations: list[SessionSeatDTO]
    # The parts of days a proposal's host can run it, earliest first. A
    # scheduled session states its time through agenda_item and carries none.
    offered_times: list[AvailabilityDTO]


class SessionModalRepositoryProtocol(Protocol):
    @staticmethod
    def read_modal(
        *,
        event_id: EventId,
        session_id: SessionId,
        viewer_user_id: UserId | None,
        viewer_user_ids: list[UserId],
        editor_user_id: UserId | None,
    ) -> SessionModalDTO | None: ...


class SessionModalServiceProtocol(Protocol):
    def read(
        self,
        *,
        event_id: EventId,
        session_id: SessionId,
        viewer_user_id: UserId | None,
        viewer_user_ids: list[UserId],
        editor_user_id: UserId | None,
    ) -> SessionModalDTO | None: ...
