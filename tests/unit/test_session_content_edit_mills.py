from datetime import UTC, date, datetime
from types import SimpleNamespace
from unittest.mock import MagicMock, call

import pytest

from ludamus.mills.sessions import SessionContentEditService
from ludamus.pacts.availability import AvailabilityDTO, DayPart
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.fields import SessionFieldValueData
from ludamus.pacts.sessions import (
    ContentChangeLogDTO,
    ContentChangeNotLatestError,
    ContentChangeNotRevertibleError,
    SessionContentEditData,
)
from tests.unit.factories import (
    FakeSessionFields,
    FakeTransaction,
    agenda_item_dto,
    event_dto,
    facilitator_dto,
    organizer_field_dto,
    session_field_value_dto,
    track_dto,
)
from tests.unit.sessions_fakes import (
    EVENT_PK,
    NOW,
    SESSION_PK,
    FakeAgendaItems,
    FakeSessions,
    numbered_facilitator,
    pending_session,
)


class TestContentEditRevert:
    @pytest.fixture
    def repos(self):
        repos = SimpleNamespace(
            transaction=FakeTransaction(),
            sessions=MagicMock(),
            session_fields=MagicMock(),
            content_change_logs=MagicMock(),
        )
        # By default the log under test (pk 1, session 5) is the latest change.
        repos.content_change_logs.latest_pk_for_session.return_value = 1
        return repos

    @pytest.fixture
    def service(self, repos):
        service = SessionContentEditService(
            transaction=repos.transaction,
            sessions=repos.sessions,
            session_fields=repos.session_fields,
            content_change_logs=repos.content_change_logs,
            agenda_items=MagicMock(),
            waitlist_promotion=MagicMock(),
        )
        service.apply = MagicMock()
        return service

    @staticmethod
    def _log(*, changes, pk=1, event_id=1, session_id=5):
        log = MagicMock()
        log.pk = pk
        log.event_id = event_id
        log.session_id = session_id
        log.changes = changes
        return log

    def test_revert_builds_inverse_from_core_and_field_changes(self, service, repos):
        changes = [
            {"field": "title", "field_id": None, "old": "Old title", "new": "New"},
            {
                "field": "facilitator_name",
                "field_id": None,
                "old": "Old host",
                "new": "H",
            },
            {"field": "description", "field_id": None, "old": "Old desc", "new": "D"},
            {"field": "contact_email", "field_id": None, "old": "a@b.co", "new": "x@y"},
            {"field": "duration", "field_id": None, "old": "01:00", "new": "02:00"},
            {"field": "category", "field_id": None, "old": 3, "new": 4},
            {"field": "participants_limit", "field_id": None, "old": 6, "new": 10},
            {"field": "min_age", "field_id": None, "old": 12, "new": 16},
            {"field": "", "field_id": 7, "old": "Pathfinder", "new": "DnD"},
            {"field": "", "field_id": 8, "old": None, "new": "Vegan"},
            {"field": "", "field_id": 9, "old": ["a", "b"], "new": ["a"]},
            {"field": "", "field_id": 10, "old": True, "new": False},
        ]
        repos.content_change_logs.read.return_value = self._log(changes=changes)

        service.revert(event_pk=1, log_pk=1, user_pk=9)

        repos.sessions.lock.assert_called_once_with(5)
        service.apply.assert_called_once_with(
            session_id=5,
            event_id=1,
            user_id=9,
            data=SessionContentEditData(
                update={
                    "title": "Old title",
                    "facilitator_name": "Old host",
                    "description": "Old desc",
                    "contact_email": "a@b.co",
                    "duration": "01:00",
                    "category_id": 3,
                    "participants_limit": 6,
                    "min_age": 12,
                },
                field_values=[
                    SessionFieldValueData(session_id=5, field_id=7, value="Pathfinder"),
                    SessionFieldValueData(session_id=5, field_id=8, value=""),
                    SessionFieldValueData(session_id=5, field_id=9, value=["a", "b"]),
                    SessionFieldValueData(session_id=5, field_id=10, value=True),
                ],
            ),
        )

    def test_revert_drops_a_non_string_scalar_field_answer(self, service, repos):
        # ContentFieldValue admits int, but dynamic answers are str/list/bool;
        # a stray int answer is dropped rather than written back as one.
        changes = [
            {"field": "title", "field_id": None, "old": "Old title", "new": "New"},
            {"field": "", "field_id": 7, "old": 42, "new": "x"},
        ]
        repos.content_change_logs.read.return_value = self._log(changes=changes)

        service.revert(event_pk=1, log_pk=1, user_pk=9)

        service.apply.assert_called_once_with(
            session_id=5,
            event_id=1,
            user_id=9,
            data=SessionContentEditData(
                update={"title": "Old title"}, field_values=None
            ),
        )

    def test_session_history_rejects_cross_event_session(self, service, repos):
        repos.sessions.read_event.return_value = event_dto(pk=2)

        with pytest.raises(NotFoundError):
            service.session_history(event_id=1, session_id=5)

    def test_revert_raises_not_found_for_log_from_another_event(self, service, repos):
        changes = [
            {"field": "title", "field_id": None, "old": "Old title", "new": "New"}
        ]
        repos.content_change_logs.read.return_value = self._log(
            changes=changes, event_id=2
        )

        with pytest.raises(NotFoundError):
            service.revert(event_pk=1, log_pk=1, user_pk=9)

        repos.sessions.lock.assert_not_called()
        service.apply.assert_not_called()


class TestContentEditStoresAnswers:
    @pytest.fixture
    def repos(self):
        repos = SimpleNamespace(
            transaction=FakeTransaction(),
            sessions=MagicMock(),
            session_fields=MagicMock(),
            content_change_logs=MagicMock(),
            agenda_items=MagicMock(),
            waitlist_promotion=MagicMock(),
        )
        repos.sessions.read_field_values.return_value = []
        repos.session_fields.list_by_event.return_value = []
        return repos

    @pytest.fixture
    def service(self, repos):
        return SessionContentEditService(
            transaction=repos.transaction,
            sessions=repos.sessions,
            session_fields=repos.session_fields,
            content_change_logs=repos.content_change_logs,
            agenda_items=repos.agenda_items,
            waitlist_promotion=repos.waitlist_promotion,
        )

    def test_blank_answer_clears_a_field_that_has_one(self, service, repos):
        repos.sessions.read_field_values.return_value = [
            MagicMock(field_id=7, value="Pathfinder")
        ]

        service.apply(
            session_id=5,
            event_id=1,
            user_id=9,
            data=SessionContentEditData(
                update={},
                field_values=[
                    SessionFieldValueData(session_id=5, field_id=7, value=""),
                    SessionFieldValueData(session_id=5, field_id=8, value=""),
                ],
            ),
        )

        repos.sessions.save_field_values.assert_called_once_with(
            5, [SessionFieldValueData(session_id=5, field_id=7, value="")]
        )

    def test_every_kind_of_change_is_written_and_logged_once(self, service, repos):
        repos.sessions.read.return_value = pending_session(pk=5, title="Old")
        repos.sessions.read_field_values.return_value = [
            session_field_value_dto(field_id=7, value="Pathfinder"),
            session_field_value_dto(field_id=8, value="gone"),
        ]
        repos.sessions.read_facilitators.side_effect = [
            [facilitator_dto(display_name="Bob")],
            [facilitator_dto(display_name="Ann")],
        ]
        repos.sessions.read_tracks.side_effect = [
            [track_dto(name="RPG")],
            [track_dto(name="LARP")],
        ]
        evening = AvailabilityDTO(day=date(2026, 1, 1), offer=DayPart.EVENING)
        repos.sessions.read_availability.side_effect = [[], [evening]]

        service.apply(
            session_id=5,
            event_id=1,
            user_id=9,
            data=SessionContentEditData(
                update={"title": "New"},
                field_values=[
                    SessionFieldValueData(session_id=5, field_id=7, value="D&D")
                ],
                facilitator_ids=[1],
                track_ids=[2],
                availability=[evening],
                remove_field_ids=[8, 99],
            ),
        )

        repos.sessions.read.assert_called_once_with(5)
        repos.sessions.read_field_values.assert_called_once_with(5)
        repos.sessions.update.assert_called_once_with(5, {"title": "New"})
        repos.sessions.save_field_values.assert_called_once_with(
            5, [SessionFieldValueData(session_id=5, field_id=7, value="D&D")]
        )
        repos.sessions.delete_field_values_for_fields.assert_called_once_with(5, [8])
        assert repos.sessions.read_facilitators.call_args_list == [call(5), call(5)]
        repos.sessions.set_facilitators.assert_called_once_with(5, [1])
        assert repos.sessions.read_tracks.call_args_list == [call(5), call(5)]
        repos.sessions.set_session_tracks.assert_called_once_with(5, [2])
        assert repos.sessions.read_availability.call_args_list == [call(5), call(5)]
        repos.sessions.set_availability.assert_called_once_with(5, [evening])
        repos.content_change_logs.create.assert_called_once_with(
            {
                "event_id": 1,
                "session_id": 5,
                "user_id": 9,
                "changes": [
                    {"field": "title", "field_id": None, "old": "Old", "new": "New"},
                    {"field": "", "field_id": 7, "old": "Pathfinder", "new": "D&D"},
                    {"field": "", "field_id": 8, "old": "gone", "new": None},
                    {
                        "field": "facilitators",
                        "field_id": None,
                        "old": "Bob",
                        "new": "Ann",
                    },
                    {"field": "tracks", "field_id": None, "old": "RPG", "new": "LARP"},
                    {
                        "field": "availability",
                        "field_id": None,
                        "old": "",
                        "new": "2026-01-01 evening",
                    },
                ],
            }
        )

    def test_an_edit_that_changes_nothing_writes_no_log(self, service, repos):
        repos.sessions.read.return_value = pending_session(pk=5, title="Same")
        repos.sessions.read_facilitators.return_value = [
            facilitator_dto(display_name="Bob")
        ]

        service.apply(
            session_id=5,
            event_id=1,
            user_id=9,
            data=SessionContentEditData(
                update={"title": "Same"}, facilitator_ids=[1], remove_field_ids=[8]
            ),
        )

        repos.sessions.set_facilitators.assert_called_once_with(5, [1])
        repos.sessions.delete_field_values_for_fields.assert_not_called()
        repos.content_change_logs.create.assert_not_called()

    def test_an_unchecked_checkbox_is_stored_as_an_answer(self, service, repos):
        service.apply(
            session_id=5,
            event_id=1,
            user_id=9,
            data=SessionContentEditData(
                update={},
                field_values=[
                    SessionFieldValueData(session_id=5, field_id=7, value=False)
                ],
            ),
        )

        repos.sessions.save_field_values.assert_called_once_with(
            5, [SessionFieldValueData(session_id=5, field_id=7, value=False)]
        )


class TestContentEditResizesAgendaItem:
    @pytest.fixture
    def repos(self):
        repos = SimpleNamespace(
            transaction=FakeTransaction(),
            sessions=MagicMock(),
            session_fields=MagicMock(),
            content_change_logs=MagicMock(),
            agenda_items=FakeAgendaItems(agenda_item_dto()),
            waitlist_promotion=MagicMock(),
        )
        repos.sessions.read.return_value = pending_session(duration="PT1H")
        repos.sessions.read_field_values.return_value = []
        return repos

    @pytest.fixture
    def service(self, repos):
        return SessionContentEditService(
            transaction=repos.transaction,
            sessions=repos.sessions,
            session_fields=repos.session_fields,
            content_change_logs=repos.content_change_logs,
            agenda_items=repos.agenda_items,
            waitlist_promotion=repos.waitlist_promotion,
        )

    @staticmethod
    def _apply(service, duration):
        service.apply(
            session_id=1,
            event_id=1,
            user_id=9,
            data=SessionContentEditData(update={"duration": duration}),
        )

    def test_a_longer_duration_moves_the_end_time(self, service, repos):
        self._apply(service, "PT2H30M")

        assert repos.agenda_items.updates == {
            1: {"end_time": datetime(2026, 1, 1, 12, 30, tzinfo=UTC)}
        }

    def test_an_unchanged_duration_leaves_the_block_alone(self, service, repos):
        self._apply(service, "PT1H")

        assert not repos.agenda_items.updates

    # "PT2Hjunk" and "P1DT2H" are the ones a lenient parser gets wrong: the
    # first would resize a real block to two hours, the second to zero.
    @pytest.mark.parametrize("duration", ("PT2Hjunk", "P1DT2H"))
    def test_a_duration_that_is_not_a_length_writes_nothing(
        self, service, repos, duration
    ):
        self._apply(service, duration)

        assert not repos.agenda_items.updates


class TestContentEditPromotesWaiters:
    # Both the organizer's edit and the presenter's own go through apply(), so
    # a raised limit seats waiters whoever raised it.
    @pytest.fixture
    def promotion(self):
        return MagicMock()

    @pytest.fixture
    def service(self, promotion):
        sessions = MagicMock()
        sessions.read.return_value = pending_session(participants_limit=4)
        sessions.read_field_values.return_value = []
        return SessionContentEditService(
            transaction=FakeTransaction(),
            sessions=sessions,
            session_fields=MagicMock(),
            content_change_logs=MagicMock(),
            agenda_items=MagicMock(),
            waitlist_promotion=promotion,
        )

    @staticmethod
    def _apply(service, update):
        service.apply(
            session_id=SESSION_PK,
            event_id=1,
            user_id=9,
            data=SessionContentEditData(update=update),
        )

    @pytest.mark.parametrize("limit", (5, 0))
    def test_a_limit_that_may_free_seats_promotes_waiters(
        self, service, promotion, limit
    ):
        self._apply(service, {"participants_limit": limit})

        promotion.fill_freed_seats.assert_called_once_with(session_id=SESSION_PK)

    @pytest.mark.parametrize(
        "update", ({"participants_limit": 4}, {"participants_limit": 3}, {"title": "T"})
    )
    def test_a_limit_that_frees_nothing_promotes_nobody(
        self, service, promotion, update
    ):
        self._apply(service, update)

        promotion.fill_freed_seats.assert_not_called()


class _FakeContentChangeLogs:
    def __init__(self, *logs):
        self.rows = list(logs)
        self.created: list = []

    def create(self, data):
        self.created.append(data)

    def read(self, pk):
        return next(log for log in self.rows if log.pk == pk)

    def list_by_event(self, event_pk):
        return [log for log in self.rows if log.event_id == event_pk]

    def latest_pks_by_session(self, event_pk):
        latest: dict[int, int] = {}
        for log in self.list_by_event(event_pk):
            latest[log.session_id] = max(latest.get(log.session_id, 0), log.pk)
        return latest

    def latest_pk_for_session(self, event_pk, session_id):
        return self.latest_pks_by_session(event_pk).get(session_id)


def _content_log(*, changes, pk=1, event_id=EVENT_PK, session_id=SESSION_PK):
    return ContentChangeLogDTO(
        pk=pk,
        event_id=event_id,
        session_id=session_id,
        session_title="My Session",
        user_id=None,
        user_name="",
        changes=changes,
        creation_time=NOW,
    )


def _track_dto(pk, name):
    return track_dto(
        creation_time=NOW,
        event_id=EVENT_PK,
        modification_time=NOW,
        name=name,
        pk=pk,
        slug=f"t-{pk}",
    )


class TestContentEditWithFakes:
    @staticmethod
    def _service(sessions, logs, *, agenda_items=None, session_fields=None):
        return SessionContentEditService(
            transaction=FakeTransaction(),
            sessions=sessions,
            session_fields=session_fields or MagicMock(),
            content_change_logs=logs,
            agenda_items=agenda_items or FakeAgendaItems(),
            waitlist_promotion=MagicMock(),
        )

    def test_dropping_answers_of_removed_fields_logs_them_for_revert(self):
        sessions = FakeSessions(pending_session())
        sessions.form["field_values"] = [
            session_field_value_dto(field_id=7, value="Pathfinder")
        ]
        logs = _FakeContentChangeLogs()

        self._service(sessions, logs).apply(
            session_id=SESSION_PK,
            event_id=EVENT_PK,
            user_id=3,
            data=SessionContentEditData(update={}, remove_field_ids=[7, 99]),
        )

        assert sessions.calls["deleted_field_ids"] == [(SESSION_PK, [7])]
        assert logs.created == [
            {
                "event_id": EVENT_PK,
                "session_id": SESSION_PK,
                "user_id": 3,
                "changes": [
                    {"field": "", "field_id": 7, "old": "Pathfinder", "new": None}
                ],
            }
        ]

    def test_removing_only_unanswered_fields_changes_nothing(self):
        sessions = FakeSessions(pending_session())
        logs = _FakeContentChangeLogs()

        self._service(sessions, logs).apply(
            session_id=SESSION_PK,
            event_id=EVENT_PK,
            user_id=3,
            data=SessionContentEditData(update={}, remove_field_ids=[99]),
        )

        assert not sessions.calls["deleted_field_ids"]
        assert not logs.created

    def test_replacing_assignments_logs_names_not_ids(self):
        sessions = FakeSessions(pending_session())
        sessions.related["facilitators"] = {
            1: numbered_facilitator(1, "Bob"),
            2: numbered_facilitator(2, "Alice"),
        }
        sessions.related_ids["facilitators"] = [1]
        sessions.related["tracks"] = {4: _track_dto(4, "RPG"), 5: _track_dto(5, "LARP")}
        sessions.related_ids["tracks"] = [5, 4]
        evening = AvailabilityDTO(day=date(2024, 6, 1), offer=DayPart.EVENING)
        logs = _FakeContentChangeLogs()

        self._service(sessions, logs).apply(
            session_id=SESSION_PK,
            event_id=EVENT_PK,
            user_id=3,
            data=SessionContentEditData(
                update={}, facilitator_ids=[2, 1], track_ids=[4], availability=[evening]
            ),
        )

        assert sessions.related_ids == {
            "facilitators": [2, 1],
            "tracks": [4],
            "availability": [evening],
        }
        assert logs.created[0]["changes"] == [
            {
                "field": "facilitators",
                "field_id": None,
                "old": "Bob",
                "new": "Alice, Bob",
            },
            {"field": "tracks", "field_id": None, "old": "LARP, RPG", "new": "RPG"},
            {
                "field": "availability",
                "field_id": None,
                "old": "",
                "new": "2024-06-01 evening",
            },
        ]

    def test_a_duration_change_on_an_unscheduled_session_touches_no_block(self):
        sessions = FakeSessions(pending_session(duration="PT1H"))
        agenda_items = FakeAgendaItems()

        self._service(
            sessions, _FakeContentChangeLogs(), agenda_items=agenda_items
        ).apply(
            session_id=SESSION_PK,
            event_id=EVENT_PK,
            user_id=3,
            data=SessionContentEditData(update={"duration": "PT2H"}),
        )

        assert sessions.updates == {SESSION_PK: {"duration": "PT2H"}}
        assert not agenda_items.updates

    def test_revert_refuses_a_change_that_is_no_longer_the_latest(self):
        stale = _content_log(
            pk=1, changes=[{"field": "title", "field_id": None, "old": "A", "new": "B"}]
        )
        newest = _content_log(
            pk=2, changes=[{"field": "title", "field_id": None, "old": "B", "new": "C"}]
        )
        sessions = FakeSessions(pending_session())
        logs = _FakeContentChangeLogs(stale, newest)

        with pytest.raises(ContentChangeNotLatestError):
            self._service(sessions, logs).revert(
                event_pk=EVENT_PK, log_pk=1, user_pk=None
            )

        assert not sessions.updates
        assert not logs.created

    def test_revert_refuses_a_change_with_nothing_restorable(self):
        # A cover upload's old binary is gone and m2m entries are logged as
        # names, so neither can be written back.
        log = _content_log(
            changes=[
                {
                    "field": "cover_image",
                    "field_id": None,
                    "old": "http://img/old.png",
                    "new": "(updated)",
                },
                {"field": "facilitators", "field_id": None, "old": "Bob", "new": "Al"},
                {"field": "category", "field_id": None, "old": "RPG", "new": "Talk"},
            ]
        )
        sessions = FakeSessions(pending_session())

        with pytest.raises(ContentChangeNotRevertibleError):
            self._service(sessions, _FakeContentChangeLogs(log)).revert(
                event_pk=EVENT_PK, log_pk=1, user_pk=None
            )

        assert not sessions.updates

    def test_revert_writes_the_inverse_edit_as_the_newest_change(self):
        log = _content_log(
            changes=[{"field": "title", "field_id": None, "old": "Old", "new": "New"}]
        )
        sessions = FakeSessions(pending_session(title="New"))
        logs = _FakeContentChangeLogs(log)

        self._service(sessions, logs).revert(event_pk=EVENT_PK, log_pk=1, user_pk=3)

        assert sessions.updates == {SESSION_PK: {"title": "Old"}}
        assert [change["changes"] for change in logs.created] == [
            [{"field": "title", "field_id": None, "old": "New", "new": "Old"}]
        ]

    def test_session_history_lists_only_that_sessions_changes(self):
        mine = _content_log(pk=1, changes=[])
        other = _content_log(pk=2, session_id=SESSION_PK + 1, changes=[])
        sessions = FakeSessions(pending_session())
        service = self._service(sessions, _FakeContentChangeLogs(mine, other))

        title, logs = service.session_history(event_id=EVENT_PK, session_id=SESSION_PK)

        assert title == "My Session"
        assert logs == [mine]

    def test_list_log_returns_the_events_changes(self):
        mine = _content_log(pk=1, changes=[])
        foreign = _content_log(pk=2, event_id=EVENT_PK + 1, changes=[])
        service = self._service(FakeSessions(), _FakeContentChangeLogs(mine, foreign))

        assert service.list_log(EVENT_PK) == [mine]

    def test_list_field_names_maps_pk_to_current_name(self):
        session_fields = FakeSessionFields(
            {
                EVENT_PK: [
                    organizer_field_dto(pk=7, name="System"),
                    organizer_field_dto(pk=8, name="Diet"),
                ],
                EVENT_PK + 1: [organizer_field_dto(pk=9, name="Other")],
            }
        )
        service = self._service(
            FakeSessions(), _FakeContentChangeLogs(), session_fields=session_fields
        )

        assert service.list_field_names(EVENT_PK) == {7: "System", 8: "Diet"}

    def test_revertible_pks_are_the_latest_restorable_change_per_session(self):
        title_change = [{"field": "title", "field_id": None, "old": "A", "new": "B"}]
        cover_change = [
            {"field": "cover_image", "field_id": None, "old": "", "new": "(updated)"}
        ]
        superseded = _content_log(pk=1, changes=title_change)
        latest = _content_log(pk=2, changes=title_change)
        latest_but_stuck = _content_log(
            pk=3, session_id=SESSION_PK + 1, changes=cover_change
        )
        logs = [superseded, latest, latest_but_stuck]
        service = self._service(FakeSessions(), _FakeContentChangeLogs(*logs))

        assert service.revertible_log_pks(EVENT_PK, logs) == {2}
