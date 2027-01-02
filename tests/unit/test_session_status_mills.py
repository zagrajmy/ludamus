import pytest

from ludamus.mills.sessions import (
    ProposalStatusService,
    SessionConfirmationService,
    SessionDeletionService,
)
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.sessions import (
    AnonymousProposalAcceptedNotification,
    ProposalAcceptedNotification,
    ProposalScheduledError,
    SessionStatus,
)
from ludamus.pacts.timetable import ScheduleChangeAction
from tests.unit.factories import FakeTransaction, agenda_item_dto, facilitator_dto
from tests.unit.sessions_fakes import (
    EVENT_PK,
    SESSION_PK,
    FakeAgendaItems,
    FakeScheduleChangeLogs,
    FakeSessions,
    RecordingNotifier,
    pending_session,
)


class _FakeConfirmableSessions:
    def __init__(self, *placed):
        self.placed = set(placed)
        self.confirmed: dict[tuple[int, int], bool] = {}
        self.locked: list[int] = []

    def lock(self, pk):
        self.locked.append(pk)

    def set_schedule_confirmed(self, *, event_pk, session_pk, confirmed):
        matched = {
            key
            for key in self.placed & {(event_pk, session_pk)}
            if session_pk in self.locked
        }
        self.confirmed.update(dict.fromkeys(matched, confirmed))
        return len(matched)


class TestSessionConfirmation:
    def test_confirms_a_placed_session_of_the_event(self):
        sessions = _FakeConfirmableSessions((EVENT_PK, SESSION_PK))
        service = SessionConfirmationService(FakeTransaction(), sessions)

        service.set_session_confirmed(
            event_pk=EVENT_PK, session_pk=SESSION_PK, confirmed=True
        )

        assert sessions.confirmed == {(EVENT_PK, SESSION_PK): True}

    def test_raises_not_found_when_no_session_matches(self):
        sessions = _FakeConfirmableSessions()
        service = SessionConfirmationService(FakeTransaction(), sessions)

        with pytest.raises(NotFoundError):
            service.set_session_confirmed(
                event_pk=EVENT_PK, session_pk=SESSION_PK, confirmed=True
            )

        assert not sessions.confirmed


class TestSessionDeletion:
    @staticmethod
    def _service(sessions, agenda_items, logs):
        return SessionDeletionService(FakeTransaction(), sessions, agenda_items, logs)

    def test_soft_delete_frees_the_slot_and_logs_the_unassignment(self):
        item = agenda_item_dto(pk=7, session_id=SESSION_PK, space_id=4)
        sessions = FakeSessions(pending_session(status=SessionStatus.ACCEPTED))
        agenda_items = FakeAgendaItems(item)
        logs = FakeScheduleChangeLogs()

        self._service(sessions, agenda_items, logs).soft_delete(
            EVENT_PK, SESSION_PK, user_pk=3
        )

        assert agenda_items.rows == {}
        assert sessions.updates == {
            SESSION_PK: {"status": SessionStatus.PENDING, "schedule_confirmed": False}
        }
        assert sessions.calls["deleted"] == [SESSION_PK]
        assert logs.rows == [{
            "event_id": EVENT_PK,
            "session_id": SESSION_PK,
            "user_id": 3,
            "action": ScheduleChangeAction.UNASSIGN,
            "old_space_id": 4,
            "old_start_time": item.start_time,
            "old_end_time": item.end_time,
        }]

    def test_soft_delete_of_an_unscheduled_session_writes_no_log(self):
        sessions = FakeSessions(pending_session())
        logs = FakeScheduleChangeLogs()

        self._service(sessions, FakeAgendaItems(), logs).soft_delete(
            EVENT_PK, SESSION_PK
        )

        assert sessions.calls["deleted"] == [SESSION_PK]
        assert not sessions.updates
        assert not logs.rows

    def test_soft_delete_rejects_a_session_from_another_event(self):
        sessions = FakeSessions(pending_session())
        agenda_items = FakeAgendaItems(agenda_item_dto(pk=7, session_id=SESSION_PK))

        with pytest.raises(NotFoundError):
            self._service(sessions, agenda_items, FakeScheduleChangeLogs()).soft_delete(
                EVENT_PK + 1, SESSION_PK
            )

        assert not sessions.calls["deleted"]
        assert agenda_items.read_by_session(SESSION_PK) is not None

    def test_soft_delete_of_a_missing_session_is_not_found(self):
        sessions = FakeSessions()

        with pytest.raises(NotFoundError):
            self._service(
                sessions, FakeAgendaItems(), FakeScheduleChangeLogs()
            ).soft_delete(EVENT_PK, SESSION_PK)

    def test_restore_scopes_the_session_to_the_event(self):
        sessions = FakeSessions()

        self._service(sessions, FakeAgendaItems(), FakeScheduleChangeLogs()).restore(
            EVENT_PK, SESSION_PK
        )

        assert sessions.calls["restored"] == [(SESSION_PK, EVENT_PK)]


class TestProposalStatus:
    @staticmethod
    def _service(sessions, agenda_items, notifier=None):
        return ProposalStatusService(
            transaction=FakeTransaction(),
            sessions=sessions,
            agenda_items=agenda_items,
            notifier=notifier or RecordingNotifier(),
        )

    def test_accepting_tells_the_presenter_and_facilitators_with_accounts(self):
        sessions = FakeSessions(pending_session(presenter_id=7, title="Dungeon Night"))
        sessions.related["facilitators"] = {
            1: facilitator_dto(pk=1, display_name="Presenter", user_id=7),
            2: facilitator_dto(pk=2, display_name="Co-host", user_id=8),
            3: facilitator_dto(pk=3, display_name="Guest"),
        }
        sessions.related_ids["facilitators"] = [1, 2, 3]
        notifier = RecordingNotifier()

        self._service(sessions, FakeAgendaItems(), notifier).mark_accepted(
            event_pk=EVENT_PK, session_pk=SESSION_PK
        )

        assert notifier.sent == [
            ProposalAcceptedNotification(
                recipient_user_id=recipient,
                session_id=SESSION_PK,
                session_title="Dungeon Night",
                event_name="Con",
                event_slug="con",
                placed=False,
            )
            for recipient in (7, 8)
        ]

    def test_a_proposal_sent_without_an_account_is_answered_at_its_address(self):
        sessions = FakeSessions(
            pending_session(
                title="Dungeon Night",
                contact_email="guest@example.com",
                contact_language="pl",
            )
        )
        sessions.related["facilitators"] = {
            3: facilitator_dto(pk=3, display_name="Guest")
        }
        sessions.related_ids["facilitators"] = [3]
        notifier = RecordingNotifier()

        self._service(sessions, FakeAgendaItems(), notifier).mark_accepted(
            event_pk=EVENT_PK, session_pk=SESSION_PK
        )

        assert notifier.sent == [
            AnonymousProposalAcceptedNotification(
                contact_email="guest@example.com",
                language="pl",
                session_id=SESSION_PK,
                session_title="Dungeon Night",
                event_name="Con",
                event_slug="con",
                placed=False,
            )
        ]

    @pytest.mark.parametrize(
        ("contact_email", "contact_language"),
        (("guest@example.com", ""), ("", "pl")),
        ids=("not-sent-through-the-form", "no-address"),
    )
    def test_an_accountless_proposal_without_both_tells_no_one(
        self, contact_email, contact_language
    ):
        sessions = FakeSessions(
            pending_session(
                contact_email=contact_email, contact_language=contact_language
            )
        )
        notifier = RecordingNotifier()

        self._service(sessions, FakeAgendaItems(), notifier).mark_accepted(
            event_pk=EVENT_PK, session_pk=SESSION_PK
        )

        assert not notifier.sent

    @pytest.mark.parametrize(
        ("method", "status"),
        (
            ("mark_accepted", SessionStatus.ACCEPTED),
            ("mark_on_hold", SessionStatus.PENDING),
            ("mark_rejected", SessionStatus.PENDING),
        ),
    )
    def test_only_a_new_acceptance_tells_anyone(self, method, status):
        sessions = FakeSessions(pending_session(presenter_id=7, status=status))
        notifier = RecordingNotifier()

        getattr(self._service(sessions, FakeAgendaItems(), notifier), method)(
            event_pk=EVENT_PK, session_pk=SESSION_PK
        )

        assert not notifier.sent

    @pytest.mark.parametrize(
        ("method", "status"),
        (
            ("mark_pending", SessionStatus.PENDING),
            ("mark_accepted", SessionStatus.ACCEPTED),
            ("mark_on_hold", SessionStatus.ON_HOLD),
            ("mark_rejected", SessionStatus.REJECTED),
        ),
    )
    def test_marks_an_unscheduled_session(self, method, status):
        sessions = FakeSessions(pending_session())

        getattr(self._service(sessions, FakeAgendaItems()), method)(
            event_pk=EVENT_PK, session_pk=SESSION_PK
        )

        assert sessions.updates == {SESSION_PK: {"status": status}}
        assert sessions.calls["locked"] == [SESSION_PK]

    def test_a_scheduled_session_cannot_leave_accepted(self):
        sessions = FakeSessions(pending_session(status=SessionStatus.ACCEPTED))
        agenda_items = FakeAgendaItems(agenda_item_dto(session_id=SESSION_PK))

        with pytest.raises(ProposalScheduledError):
            self._service(sessions, agenda_items).mark_rejected(
                event_pk=EVENT_PK, session_pk=SESSION_PK
            )

        assert not sessions.updates

    def test_a_scheduled_session_can_be_re_accepted(self):
        sessions = FakeSessions(pending_session(status=SessionStatus.ACCEPTED))
        agenda_items = FakeAgendaItems(agenda_item_dto(session_id=SESSION_PK))

        self._service(sessions, agenda_items).mark_accepted(
            event_pk=EVENT_PK, session_pk=SESSION_PK
        )

        assert sessions.updates == {SESSION_PK: {"status": SessionStatus.ACCEPTED}}

    def test_rejects_a_session_from_another_event(self):
        sessions = FakeSessions(pending_session())

        with pytest.raises(NotFoundError):
            self._service(sessions, FakeAgendaItems()).mark_on_hold(
                event_pk=EVENT_PK + 1, session_pk=SESSION_PK
            )

        assert not sessions.updates
