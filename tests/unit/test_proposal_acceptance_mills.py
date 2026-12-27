from datetime import timedelta
from unittest.mock import MagicMock

import pytest

from ludamus.mills.proposal_acceptance import ProposalAcceptanceService
from ludamus.mills.session_placement import SessionPlacementService
from ludamus.pacts.availability import AvailabilityDTO, DayPart
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.fields import SessionFieldValueDTO
from ludamus.pacts.session_cards import (
    PlacementAvailabilityDTO,
    ProposalAcceptContextDTO,
)
from ludamus.pacts.sessions import ProposalAcceptDeniedError, SessionStatus
from ludamus.pacts.sphere import SphereRole
from ludamus.pacts.timetable import (
    AgendaItemDTO,
    ScheduleChangeAction,
    SessionPlacementServiceProtocol,
    TimetableRepos,
)
from ludamus.pacts.venues import SpaceOptionDTO
from tests.unit.factories import FakeTransaction, FakeUsers, sphere_dto, user_dto
from tests.unit.sessions_fakes import (
    NOW,
    SESSION_PK,
    FakeAgendaItems,
    FakeScheduleChangeLogs,
    FakeSessions,
    RecordingNotifier,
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


class _FakeEvents:
    def __init__(self, event):
        self.event = event
        self.updates: dict[int, dict] = {}

    def lock(self, pk):
        pass

    def read(self, pk):
        return self.event

    def update(self, pk, data):
        self.updates[pk] = data


class _FakeSpaces:
    def lock(self, pk):
        pass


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

    def test_another_spheres_session_has_no_accept_context(self):
        sessions = self._sessions()
        sessions.event = con_event(sphere_id=4)

        context = self._service(sessions, FakeAgendaItems()).get_accept_context(
            session_id=SESSION_PK, user_slug="manager", sphere_id=3
        )

        assert context is None

    def test_accept_session_refuses_a_session_of_another_sphere(self):
        sessions = self._sessions()
        sessions.event = con_event(sphere_id=4)
        placement = MagicMock(spec=SessionPlacementServiceProtocol)

        with pytest.raises(NotFoundError):
            self._service(sessions, FakeAgendaItems(), placement).accept_session(
                session_id=SESSION_PK,
                space_id=7,
                start_time=NOW,
                user_slug="manager",
                sphere_id=3,
            )

        placement.accept_session.assert_not_called()

    def test_accepting_puts_the_session_on_the_agenda_and_tells_its_people(self):
        sessions = self._sessions()
        sessions.rows[SESSION_PK] = pending_session(presenter_id=2)
        agenda_items = FakeAgendaItems()
        events = _FakeEvents(sessions.event)
        logs = FakeScheduleChangeLogs()
        notifier = RecordingNotifier()
        placement = SessionPlacementService(
            FakeTransaction(),
            TimetableRepos(
                events=events,
                sessions=sessions,
                agenda_items=agenda_items,
                spaces=_FakeSpaces(),
                tracks=MagicMock(),
                schedule_change_logs=logs,
            ),
            spheres=_FakeSpheres(),
            notifier=notifier,
        )

        self._service(sessions, agenda_items, placement).accept_session(
            session_id=SESSION_PK,
            space_id=_HALL.pk,
            start_time=NOW,
            user_slug="manager",
            sphere_id=3,
        )

        assert sessions.updates[SESSION_PK]["status"] is SessionStatus.ACCEPTED
        assert agenda_items.created == [{
            "session_id": SESSION_PK,
            "space_id": _HALL.pk,
            "start_time": NOW,
            "end_time": _END,
        }]
        assert events.updates == {sessions.event.pk: {"end_time": _END}}
        assert [log["action"] for log in logs.rows] == [ScheduleChangeAction.ASSIGN]
        assert [sent.recipient_user_id for sent in notifier.sent] == [2]
