from datetime import timedelta
from unittest.mock import MagicMock

import pytest

from ludamus.mills.proposal_acceptance import ProposalAcceptanceService
from ludamus.pacts.availability import AvailabilityDTO, DayPart
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.fields import SessionFieldValueDTO
from ludamus.pacts.session_cards import (
    PlacementAvailabilityDTO,
    ProposalAcceptContextDTO,
)
from ludamus.pacts.sessions import (
    ProposalAcceptDeniedError,
    ProposalScheduledError,
    SessionStatus,
)
from ludamus.pacts.sphere import SphereRole
from ludamus.pacts.timetable import AgendaItemDTO, ScheduleChangeAction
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
    def agenda_items(self):
        agenda_items = MagicMock()
        agenda_items.read_by_session.return_value = None
        return agenda_items

    @pytest.fixture
    def active_users(self):
        return MagicMock()

    @pytest.fixture
    def spheres(self):
        return MagicMock()

    @pytest.fixture
    def events(self, sessions):
        events = MagicMock()
        # Widening re-reads the event under its lock; that row is the session's.
        events.read.side_effect = lambda _pk: sessions.read_event.return_value
        return events

    @pytest.fixture
    def transaction(self):
        transaction = MagicMock()
        transaction.atomic.return_value.__enter__.return_value = None
        return transaction

    @pytest.fixture
    def service(
        self, transaction, sessions, agenda_items, active_users, spheres, events
    ):
        return ProposalAcceptanceService(
            transaction=transaction,
            sessions=sessions,
            agenda_items=agenda_items,
            schedule_change_logs=MagicMock(),
            active_users=active_users,
            spheres=spheres,
            events=events,
            notifier=MagicMock(),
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

    @staticmethod
    def _arrange_accept(sessions, *, auto_confirm_sessions=False):
        sessions.read.return_value = pending_session(pk=5, facilitator_name="Alice")
        sessions.read_event.return_value = con_event(
            start_time=NOW - timedelta(days=1),
            end_time=NOW + timedelta(days=1),
            auto_confirm_sessions=auto_confirm_sessions,
        )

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

    def test_accept_session_past_the_event_end_widens_the_event(
        self, service, sessions, agenda_items, active_users, spheres, events
    ):
        sessions.read.return_value = pending_session(pk=5, facilitator_name="Alice")
        sessions.read_event.return_value = con_event(
            start_time=NOW - timedelta(days=1), end_time=NOW
        )
        active_users.read.return_value = _user_dto()
        spheres.manager_role.return_value = SphereRole.MANAGER

        service.accept_session(
            session_id=5, space_id=7, start_time=NOW, user_slug="manager", sphere_id=3
        )

        events.lock.assert_called_once_with(9)
        events.update.assert_called_once_with(9, {"end_time": _END})

    def test_accept_session_allowed_for_superuser(
        self, service, sessions, agenda_items, active_users, spheres
    ):
        self._arrange_accept(sessions, auto_confirm_sessions=True)
        active_users.read.return_value = _user_dto(is_superuser=True)
        spheres.manager_role.return_value = None

        service.accept_session(
            session_id=5, space_id=7, start_time=NOW, user_slug="root", sphere_id=3
        )

        sessions.update.assert_called_once_with(
            5,
            {
                "status": SessionStatus.ACCEPTED,
                "facilitator_name": "Alice",
                "schedule_confirmed": True,
            },
        )

    def test_accept_session_denied_for_comms_member(
        self, service, sessions, agenda_items, active_users, spheres
    ):
        active_users.read.return_value = _user_dto()
        spheres.manager_role.return_value = SphereRole.COMMS

        with pytest.raises(ProposalAcceptDeniedError):
            service.accept_session(
                session_id=5, space_id=7, start_time=NOW, user_slug="press", sphere_id=3
            )

        sessions.update.assert_not_called()
        agenda_items.create.assert_not_called()

    def test_accept_session_denied_for_non_manager(
        self, service, sessions, agenda_items, active_users, spheres
    ):
        active_users.read.return_value = _user_dto()
        spheres.manager_role.return_value = None

        with pytest.raises(ProposalAcceptDeniedError):
            service.accept_session(
                session_id=5,
                space_id=7,
                start_time=NOW,
                user_slug="member",
                sphere_id=3,
            )

        sessions.update.assert_not_called()
        agenda_items.create.assert_not_called()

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
        self.locked: list[int] = []
        self.updates: dict[int, dict] = {}

    def lock(self, pk):
        self.locked.append(pk)

    def read(self, pk):
        return self.event

    def update(self, pk, data):
        self.updates[pk] = data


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
    def _service(
        sessions, agenda_items, events=None, notifier=None, schedule_change_logs=None
    ):
        return ProposalAcceptanceService(
            transaction=FakeTransaction(),
            sessions=sessions,
            agenda_items=agenda_items,
            schedule_change_logs=schedule_change_logs or MagicMock(),
            active_users=FakeUsers(_user_dto(slug="manager")),
            spheres=_FakeSpheres(managers=[(3, "manager")]),
            events=events or _FakeEvents(sessions.event),
            notifier=notifier or RecordingNotifier(),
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
    def test_the_context_marks_a_room_another_session_holds_and_accepting_places(
        self, space_pk, taken
    ):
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
        service = self._service(sessions, agenda_items)

        context = service.get_accept_context(
            session_id=SESSION_PK, user_slug="manager", sphere_id=3
        )
        assert context is not None
        busy_then = [
            window
            for window in context.placements.busy_by_space[space_pk]
            if window.start < _END and window.end > NOW
        ]
        assert bool(busy_then) is taken

        service.accept_session(
            session_id=SESSION_PK,
            space_id=space_pk,
            start_time=NOW,
            user_slug="manager",
            sphere_id=3,
        )

        assert [item["space_id"] for item in agenda_items.created] == [space_pk]

    def test_accepting_without_a_space_is_refused_where_one_is_required(self):
        agenda_items = FakeAgendaItems()

        with pytest.raises(NotFoundError):
            self._service(self._sessions(), agenda_items).accept_session(
                session_id=SESSION_PK,
                space_id=None,
                start_time=NOW,
                user_slug="manager",
                sphere_id=3,
            )

        assert not agenda_items.created

    def test_accepting_without_a_space_places_it_where_none_is_required(self):
        sessions = self._sessions()
        agenda_items = FakeAgendaItems()
        service = ProposalAcceptanceService(
            transaction=FakeTransaction(),
            sessions=sessions,
            agenda_items=agenda_items,
            schedule_change_logs=MagicMock(),
            active_users=FakeUsers(_user_dto(slug="manager")),
            spheres=_FakeSpheres(
                managers=[(3, "manager")], require_session_space=False
            ),
            events=_FakeEvents(sessions.event),
            notifier=RecordingNotifier(),
        )

        service.accept_session(
            session_id=SESSION_PK,
            space_id=None,
            start_time=NOW,
            user_slug="manager",
            sphere_id=3,
        )

        assert [item["space_id"] for item in agenda_items.created] == [None]

    def test_accept_session_places_the_session_at_the_chosen_start(self):
        sessions = self._sessions()
        agenda_items = FakeAgendaItems()
        events = _FakeEvents(sessions.event)

        self._service(sessions, agenda_items, events).accept_session(
            session_id=SESSION_PK,
            space_id=7,
            start_time=NOW,
            user_slug="manager",
            sphere_id=3,
        )

        assert sessions.calls["locked"] == [SESSION_PK]
        assert events.updates == {sessions.event.pk: {"end_time": _END}}
        assert sessions.updates == {
            SESSION_PK: {
                "status": SessionStatus.ACCEPTED,
                "facilitator_name": "Alice",
                "schedule_confirmed": True,
            }
        }
        assert agenda_items.created == [
            {
                "space_id": 7,
                "session_id": SESSION_PK,
                "start_time": NOW,
                "end_time": _END,
            }
        ]

    def test_a_repeat_accept_with_the_same_placement_does_nothing(self):
        sessions = self._sessions()
        sessions.rows[SESSION_PK] = pending_session(
            pk=SESSION_PK, status=SessionStatus.ACCEPTED, facilitator_name="Alice"
        )
        placed = AgendaItemDTO(
            pk=1,
            space_id=7,
            session_id=SESSION_PK,
            start_time=NOW,
            end_time=_END,
            schedule_confirmed=True,
        )
        agenda_items = FakeAgendaItems(placed)
        logs = FakeScheduleChangeLogs()
        notifier = RecordingNotifier()

        self._service(
            sessions, agenda_items, notifier=notifier, schedule_change_logs=logs
        ).accept_session(
            session_id=SESSION_PK,
            space_id=7,
            start_time=NOW,
            user_slug="manager",
            sphere_id=3,
        )

        assert not agenda_items.created
        assert not sessions.updates
        assert not logs.rows
        assert not notifier.sent

    def test_accept_session_tells_the_presenter_once(self):
        sessions = self._sessions()
        sessions.rows[SESSION_PK] = pending_session(presenter_id=7)
        notifier = RecordingNotifier()

        self._service(sessions, FakeAgendaItems(), notifier=notifier).accept_session(
            session_id=SESSION_PK,
            space_id=7,
            start_time=NOW,
            user_slug="manager",
            sphere_id=3,
        )

        assert [sent.placed for sent in notifier.sent] == [True]

    def test_an_accepted_session_with_no_slot_is_placed_without_telling_anyone(self):
        sessions = self._sessions()
        sessions.rows[SESSION_PK] = pending_session(
            pk=SESSION_PK, status=SessionStatus.ACCEPTED, facilitator_name="Alice"
        )
        agenda_items = FakeAgendaItems()
        logs = FakeScheduleChangeLogs()
        notifier = RecordingNotifier()

        self._service(
            sessions, agenda_items, notifier=notifier, schedule_change_logs=logs
        ).accept_session(
            session_id=SESSION_PK,
            space_id=7,
            start_time=NOW,
            user_slug="manager",
            sphere_id=3,
        )

        assert sessions.updates == {SESSION_PK: {"schedule_confirmed": True}}
        assert agenda_items.created == [
            {
                "space_id": 7,
                "session_id": SESSION_PK,
                "start_time": NOW,
                "end_time": _END,
            }
        ]
        assert logs.rows == [
            {
                "event_id": sessions.event.pk,
                "session_id": SESSION_PK,
                "user_id": 1,
                "action": ScheduleChangeAction.ASSIGN,
                "new_space_id": 7,
                "new_start_time": NOW,
                "new_end_time": _END,
                "moved_from_id": None,
            }
        ]
        assert not notifier.sent

    def test_an_accepted_session_placed_elsewhere_moves_without_telling_anyone(self):
        sessions = self._sessions()
        sessions.rows[SESSION_PK] = pending_session(
            pk=SESSION_PK, status=SessionStatus.ACCEPTED, facilitator_name="Alice"
        )
        earlier = NOW - timedelta(hours=2)
        placed = AgendaItemDTO(
            pk=4,
            space_id=7,
            session_id=SESSION_PK,
            start_time=earlier,
            end_time=earlier + timedelta(hours=1),
            schedule_confirmed=True,
        )
        agenda_items = FakeAgendaItems(placed)
        logs = FakeScheduleChangeLogs()
        notifier = RecordingNotifier()

        self._service(
            sessions, agenda_items, notifier=notifier, schedule_change_logs=logs
        ).accept_session(
            session_id=SESSION_PK,
            space_id=7,
            start_time=NOW,
            user_slug="manager",
            sphere_id=3,
        )

        assert placed.pk not in agenda_items.rows
        assert sessions.updates == {SESSION_PK: {"schedule_confirmed": False}}
        assert agenda_items.created == [
            {
                "space_id": 7,
                "session_id": SESSION_PK,
                "start_time": NOW,
                "end_time": _END,
            }
        ]
        assert logs.rows == [
            {
                "event_id": sessions.event.pk,
                "session_id": SESSION_PK,
                "user_id": 1,
                "action": ScheduleChangeAction.UNASSIGN,
                "old_space_id": 7,
                "old_start_time": earlier,
                "old_end_time": earlier + timedelta(hours=1),
            },
            {
                "event_id": sessions.event.pk,
                "session_id": SESSION_PK,
                "user_id": 1,
                "action": ScheduleChangeAction.ASSIGN,
                "new_space_id": 7,
                "new_start_time": NOW,
                "new_end_time": _END,
                "moved_from_id": 1,
            },
        ]
        assert not notifier.sent

    @pytest.mark.parametrize("status", (SessionStatus.REJECTED, SessionStatus.ON_HOLD))
    def test_a_session_that_is_neither_pending_nor_accepted_is_refused(self, status):
        sessions = self._sessions()
        sessions.rows[SESSION_PK] = pending_session(status=status)
        agenda_items = FakeAgendaItems()
        logs = FakeScheduleChangeLogs()

        with pytest.raises(ProposalScheduledError):
            self._service(
                sessions, agenda_items, schedule_change_logs=logs
            ).accept_session(
                session_id=SESSION_PK,
                space_id=7,
                start_time=NOW,
                user_slug="manager",
                sphere_id=3,
            )

        assert not sessions.updates
        assert not agenda_items.created
        assert not logs.rows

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
        agenda_items = FakeAgendaItems()

        with pytest.raises(NotFoundError):
            self._service(sessions, agenda_items).accept_session(
                session_id=SESSION_PK,
                space_id=space_id,
                start_time=NOW,
                user_slug="manager",
                sphere_id=3,
            )

        assert not sessions.updates
        assert not agenda_items.created
