from datetime import timedelta
from unittest.mock import MagicMock

import pytest

from ludamus.mills.proposal_acceptance import ProposalAcceptanceService
from ludamus.pacts.availability import AvailabilityDTO, DayPart
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.event import EventPublicationInvalidError
from ludamus.pacts.fields import SessionFieldValueDTO
from ludamus.pacts.session_cards import (
    PlacementAvailabilityDTO,
    ProposalAcceptContextDTO,
)
from ludamus.pacts.sessions import ProposalAcceptDeniedError, ProposalScheduledError
from ludamus.pacts.sphere import SphereRole
from ludamus.pacts.timetable import (
    AgendaItemDTO,
    PlacementRejectedError,
    PlacementRejection,
    SessionPlacement,
    SessionPlacementServiceProtocol,
)
from ludamus.pacts.venues import SpaceOptionDTO
from tests.unit.factories import FakeUsers, sphere_dto, user_dto
from tests.unit.sessions_fakes import (
    NOW,
    SESSION_PK,
    FakeAgendaItems,
    FakeSessions,
    con_event,
    pending_session,
)

_DEFAULT_DURATION_MINUTES = 60
_END = NOW + timedelta(minutes=_DEFAULT_DURATION_MINUTES)


def _user_dto(**overrides):
    return user_dto(**{"date_joined": NOW, **overrides})


_HALL = SpaceOptionDTO(pk=7, name="Hall", group="")


class TestProposalAcceptanceService:
    @pytest.fixture
    def sessions(self):
        sessions = MagicMock()
        sessions.read_event.return_value = con_event()
        sessions.read_space_options.return_value = [_HALL]
        return sessions

    @pytest.fixture
    def active_users(self):
        return MagicMock()

    @pytest.fixture
    def spheres(self):
        return MagicMock()

    @pytest.fixture
    def placement(self):
        return MagicMock(spec=SessionPlacementServiceProtocol)

    @pytest.fixture
    def service(self, sessions, active_users, spheres, placement):
        return ProposalAcceptanceService(
            sessions=sessions,
            agenda_items=MagicMock(),
            active_users=active_users,
            spheres=spheres,
            placement=placement,
        )

    @staticmethod
    def _arrange_reads(sessions, active_users):
        sessions.read.return_value = pending_session()
        sessions.read_event.return_value = con_event()
        sessions.read_presenter.return_value = None
        sessions.read_space_options.return_value = []
        sessions.read_availability.return_value = [
            AvailabilityDTO(day=NOW.date(), offer=DayPart.MORNING)
        ]
        sessions.read_field_values.return_value = []
        active_users.read.return_value = _user_dto()

    def test_can_accept_true_for_superuser_without_a_role(
        self, service, sessions, active_users, spheres
    ):
        self._arrange_reads(sessions, active_users)
        active_users.read.return_value = _user_dto(is_superuser=True)
        spheres.manager_role.return_value = None

        context = service.get_accept_context(
            session_id=5, user_slug="root", sphere_id=3
        )

        assert context is not None
        assert context.can_accept is True

    def test_can_accept_false_for_non_manager_staff(
        self, service, sessions, active_users, spheres
    ):
        self._arrange_reads(sessions, active_users)
        active_users.read.return_value = _user_dto(is_staff=True)
        spheres.manager_role.return_value = None

        context = service.get_accept_context(
            session_id=5, user_slug="staff", sphere_id=3
        )

        assert context is not None
        assert context.can_accept is False
        spheres.manager_role.assert_called_once_with(3, "staff")

    def test_can_accept_falls_back_to_sphere_manager(
        self, service, sessions, active_users, spheres
    ):
        self._arrange_reads(sessions, active_users)
        spheres.manager_role.return_value = None

        context = service.get_accept_context(
            session_id=5, user_slug="member", sphere_id=3
        )

        assert context is not None
        assert context.can_accept is False
        spheres.manager_role.assert_called_once_with(3, "member")

    def test_accept_session_allowed_for_superuser(
        self, service, sessions, active_users, spheres, placement
    ):
        sessions.read.return_value = pending_session(pk=5)
        active_users.read.return_value = _user_dto(pk=4, is_superuser=True)
        spheres.manager_role.return_value = None

        service.accept_session(
            session_id=5, space_id=7, start_time=NOW, user_slug="root", sphere_id=3
        )

        placement.accept_session.assert_called_once_with(
            session_pk=5,
            placement=SessionPlacement(space_pk=7, start_time=NOW, end_time=_END),
            event_pk=con_event().pk,
            user_pk=4,
        )

    @pytest.mark.parametrize(
        "role", (SphereRole.COMMS, None), ids=["comms-member", "non-manager"]
    )
    def test_accept_session_denied_without_the_right_to_write_programme(
        self, service, active_users, spheres, placement, role
    ):
        active_users.read.return_value = _user_dto()
        spheres.manager_role.return_value = role

        with pytest.raises(ProposalAcceptDeniedError):
            service.accept_session(
                session_id=5, space_id=7, start_time=NOW, user_slug="press", sphere_id=3
            )

        placement.accept_session.assert_not_called()

    @pytest.mark.parametrize(
        ("reason", "error"),
        (
            (PlacementRejection.SPACE_REQUIRED, NotFoundError),
            (PlacementRejection.SESSION_NOT_ACCEPTED, ProposalScheduledError),
            (PlacementRejection.BEFORE_PUBLICATION, EventPublicationInvalidError),
            (PlacementRejection.NAIVE_DATETIME, PlacementRejectedError),
        ),
    )
    def test_a_refused_placement_is_told_in_the_accept_pages_terms(
        self, service, sessions, active_users, spheres, placement, reason, error
    ):
        sessions.read.return_value = pending_session(pk=5)
        active_users.read.return_value = _user_dto(is_superuser=True)
        spheres.manager_role.return_value = None
        placement.accept_session.side_effect = PlacementRejectedError(reason, "no")

        with pytest.raises(error):
            service.accept_session(
                session_id=5,
                space_id=None,
                start_time=NOW,
                user_slug="root",
                sphere_id=3,
            )

    def test_missing_session_has_no_accept_context(self, service, sessions):
        sessions.read.side_effect = NotFoundError

        assert (
            service.get_accept_context(session_id=5, user_slug="root", sphere_id=3)
            is None
        )


class _FakeSpheres:
    def __init__(self, *, managers=(), require_session_space=True):
        self.managers = set(managers)
        self.require_session_space = require_session_space

    def read(self, _sphere_id):
        return sphere_dto(require_session_space=self.require_session_space)

    def manager_role(self, sphere_id, user_slug):
        return SphereRole.MANAGER if (sphere_id, user_slug) in self.managers else None


class TestProposalAcceptanceWithFakes:
    _EVENING = AvailabilityDTO(day=NOW.date(), offer=DayPart.EVENING)

    @staticmethod
    def _sessions():
        sessions = FakeSessions(
            pending_session(facilitator_name="Alice"),
            event=con_event(auto_confirm_sessions=True),
        )
        sessions.form["space_options"] = [_HALL]
        return sessions

    @staticmethod
    def _service(sessions, agenda_items, placement=None):
        return ProposalAcceptanceService(
            sessions=sessions,
            agenda_items=agenda_items,
            active_users=FakeUsers(_user_dto(slug="manager")),
            spheres=_FakeSpheres(managers=[(3, "manager")]),
            placement=placement or MagicMock(spec=SessionPlacementServiceProtocol),
        )

    def test_accept_context_reads_everything_about_the_session(self):
        sessions = self._sessions()
        sessions.form["presenter"] = _user_dto(pk=2, slug="speaker")
        sessions.related_ids["availability"] = [self._EVENING]
        sessions.form["field_values"] = [
            SessionFieldValueDTO(
                field_id=4, field_name="System", field_question="", value="D&D"
            )
        ]

        context = self._service(sessions, FakeAgendaItems()).get_accept_context(
            session_id=SESSION_PK, user_slug="manager", sphere_id=3
        )

        assert context == ProposalAcceptContextDTO(
            session=sessions.rows[SESSION_PK],
            event=sessions.event,
            presenter=sessions.form["presenter"],
            space_options=[_HALL],
            availability=[self._EVENING],
            duration_minutes=_DEFAULT_DURATION_MINUTES,
            field_values=sessions.form["field_values"],
            can_accept=True,
            space_required=True,
            placements=PlacementAvailabilityDTO(busy_by_space={_HALL.pk: []}),
        )

    @pytest.mark.parametrize(
        ("space_pk", "taken"),
        (
            pytest.param(7, True, id="overlapping-another-session"),
            pytest.param(8, False, id="ending-as-the-placement-starts"),
            pytest.param(9, False, id="the-session-own-placement"),
        ),
    )
    def test_the_context_marks_a_room_another_session_holds(self, space_pk, taken):
        def placed(pk, space_id, session_id, start):
            return AgendaItemDTO(
                pk=pk,
                space_id=space_id,
                session_id=session_id,
                start_time=start,
                end_time=start + timedelta(hours=1),
                schedule_confirmed=True,
            )

        sessions = self._sessions()
        sessions.form["space_options"] = [
            _HALL,
            SpaceOptionDTO(pk=8, name="Attic", group=""),
            SpaceOptionDTO(pk=9, name="Cellar", group=""),
        ]
        agenda_items = FakeAgendaItems(
            placed(1, 7, 90, NOW + timedelta(minutes=30)),
            placed(2, 8, 91, NOW - timedelta(hours=1)),
            placed(3, 9, SESSION_PK, NOW),
        )

        context = self._service(sessions, agenda_items).get_accept_context(
            session_id=SESSION_PK, user_slug="manager", sphere_id=3
        )

        assert context is not None
        busy_then = [
            window
            for window in context.placements.busy_by_space[space_pk]
            if window.start < _END and window.end > NOW
        ]
        assert bool(busy_then) is taken

    def test_accepting_without_a_space_asks_for_a_placement_with_none(self):
        placement = MagicMock(spec=SessionPlacementServiceProtocol)
        sessions = self._sessions()

        self._service(sessions, FakeAgendaItems(), placement).accept_session(
            session_id=SESSION_PK,
            space_id=None,
            start_time=NOW,
            user_slug="manager",
            sphere_id=3,
        )

        placement.accept_session.assert_called_once_with(
            session_pk=SESSION_PK,
            placement=SessionPlacement(space_pk=None, start_time=NOW, end_time=_END),
            event_pk=sessions.event.pk,
            user_pk=1,
        )

    def test_another_spheres_session_has_no_accept_context(self):
        sessions = self._sessions()
        sessions.event = con_event(sphere_id=4)

        context = self._service(sessions, FakeAgendaItems()).get_accept_context(
            session_id=SESSION_PK, user_slug="manager", sphere_id=3
        )

        assert context is None

    @pytest.mark.parametrize(
        ("event_sphere_id", "space_id"), ((4, 7), (3, 8)), ids=["sphere", "space"]
    )
    def test_accept_session_refuses_ids_outside_the_event(
        self, event_sphere_id, space_id
    ):
        sessions = self._sessions()
        sessions.event = con_event(sphere_id=event_sphere_id)
        placement = MagicMock(spec=SessionPlacementServiceProtocol)

        with pytest.raises(NotFoundError):
            self._service(sessions, FakeAgendaItems(), placement).accept_session(
                session_id=SESSION_PK,
                space_id=space_id,
                start_time=NOW,
                user_slug="manager",
                sphere_id=3,
            )

        placement.accept_session.assert_not_called()
