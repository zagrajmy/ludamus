from datetime import timedelta

import pytest

from ludamus.mills.enrollment import EnrollmentSettingsService
from ludamus.mills.enrollment_windows import viewer_access
from ludamus.pacts.enrollment import (
    EnrollmentAccessDTO,
    EnrollmentWindowData,
    EnrollmentWindowDTO,
    InvalidEnrollmentWindowError,
)
from tests.unit.enrollment_fakes import EVENT_ID, NOW, FakeWindows, enrollment_config
from tests.unit.factories import FakeTransaction


def _window_open_at_now(pk=5, *, restrict_to_configured_users=True):
    return enrollment_config(
        pk,
        start_time=NOW - timedelta(days=1),
        end_time=NOW + timedelta(days=1),
        restrict_to_configured_users=restrict_to_configured_users,
    )


class TestEnrollmentAccess:
    def test_a_restricted_window_is_shut_for_a_viewer_without_passes(self):
        access = viewer_access(
            windows=[_window_open_at_now()], configured_window_ids=frozenset(), now=NOW
        )

        assert access == EnrollmentAccessDTO(open_window_ids=frozenset(), opens_at=None)

    def test_a_restricted_window_is_open_for_a_pass_holder(self):
        access = viewer_access(
            windows=[_window_open_at_now()],
            configured_window_ids=frozenset({5}),
            now=NOW,
        )

        assert access == EnrollmentAccessDTO(
            open_window_ids=frozenset({5}), opens_at=None
        )

    def test_the_earliest_window_the_viewer_may_use_is_the_one_named(self):
        general = NOW + timedelta(days=2)
        access = viewer_access(
            windows=[
                enrollment_config(
                    pk=6,
                    start_time=NOW + timedelta(days=1),
                    end_time=NOW + timedelta(days=4),
                ),
                enrollment_config(
                    pk=7,
                    start_time=general,
                    end_time=NOW + timedelta(days=5),
                    restrict_to_configured_users=False,
                ),
            ],
            configured_window_ids=frozenset(),
            now=NOW,
        )

        assert access == EnrollmentAccessDTO(
            open_window_ids=frozenset(), opens_at=general
        )

    def test_a_window_that_has_ended_is_not_something_to_wait_for(self):
        access = viewer_access(
            windows=[
                enrollment_config(
                    start_time=NOW - timedelta(days=3),
                    end_time=NOW - timedelta(days=2),
                    restrict_to_configured_users=False,
                )
            ],
            configured_window_ids=frozenset(),
            now=NOW,
        )

        assert access == EnrollmentAccessDTO(open_window_ids=frozenset(), opens_at=None)

    def test_a_window_is_open_from_its_start_until_its_end(self):
        access = viewer_access(
            windows=[
                enrollment_config(
                    start_time=NOW,
                    end_time=NOW + timedelta(days=1),
                    restrict_to_configured_users=False,
                ),
                enrollment_config(
                    pk=6,
                    start_time=NOW - timedelta(days=1),
                    end_time=NOW,
                    restrict_to_configured_users=False,
                ),
            ],
            configured_window_ids=frozenset(),
            now=NOW,
        )

        assert access == EnrollmentAccessDTO(
            open_window_ids=frozenset({5}), opens_at=None
        )

    def test_an_open_window_is_named_by_id_so_a_session_can_be_asked_about(self):
        access = viewer_access(
            windows=[
                _window_open_at_now(),
                _window_open_at_now(pk=6, restrict_to_configured_users=False),
            ],
            configured_window_ids=frozenset(),
            now=NOW,
        )

        assert access == EnrollmentAccessDTO(
            open_window_ids=frozenset({6}), opens_at=None
        )


def _window_data(**overrides):
    values = {
        "start_time": NOW,
        "end_time": NOW + timedelta(days=1),
        "percentage_slots": 100,
        "limit_to_end_time": False,
        "banner_text": "",
        "max_waitlist_sessions": 3,
        "restrict_to_configured_users": False,
        "allow_anonymous_enrollment": False,
    }
    values.update(overrides)
    return EnrollmentWindowData(**values)


def _settings(windows=()):
    repo = FakeWindows(windows)
    return EnrollmentSettingsService(FakeTransaction(), repo), repo


class TestEnrollmentSettingsService:
    def test_lists_the_event_windows(self):
        window = enrollment_config()
        service, _ = _settings([window])

        assert service.list_windows(EVENT_ID) == [window]

    def test_reads_one_window_of_the_event_only(self):
        window = enrollment_config()
        service, _ = _settings([window])

        assert service.read_window(EVENT_ID, 5) == window
        assert service.read_window(EVENT_ID + 1, 5) is None

    def test_rejects_a_window_that_ends_before_it_starts(self):
        service, repo = _settings()

        with pytest.raises(InvalidEnrollmentWindowError):
            service.create_window(
                EVENT_ID, _window_data(end_time=NOW - timedelta(hours=1))
            )

        assert not repo.list_for_event(EVENT_ID)

    def test_creates_a_window_for_the_event(self):
        service, repo = _settings()
        data = _window_data()

        window = service.create_window(EVENT_ID, data)

        assert window == EnrollmentWindowDTO(pk=1, event_id=EVENT_ID, **dict(data))
        assert repo.list_for_event(EVENT_ID) == [window]

    def test_rejects_an_update_to_an_empty_period(self):
        window = enrollment_config()
        service, repo = _settings([window])

        with pytest.raises(InvalidEnrollmentWindowError):
            service.update_window(
                event_id=EVENT_ID, pk=5, data=_window_data(end_time=NOW)
            )

        assert repo.read(EVENT_ID, 5) == window

    def test_updates_a_window_of_the_event(self):
        service, repo = _settings([enrollment_config()])
        data = _window_data(percentage_slots=50)

        window = service.update_window(event_id=EVENT_ID, pk=5, data=data)

        assert window == EnrollmentWindowDTO(pk=5, event_id=EVENT_ID, **dict(data))
        assert repo.read(EVENT_ID, 5) == window

    def test_updating_a_foreign_window_changes_nothing(self):
        window = enrollment_config()
        service, repo = _settings([window])

        updated = service.update_window(
            event_id=EVENT_ID + 1, pk=5, data=_window_data()
        )

        assert updated is None
        assert repo.read(EVENT_ID, 5) == window

    def test_deletes_a_window_of_the_event(self):
        service, repo = _settings([enrollment_config()])

        assert service.delete_window(EVENT_ID, 5) is True
        assert not repo.list_for_event(EVENT_ID)

    def test_deleting_a_foreign_window_changes_nothing(self):
        window = enrollment_config()
        service, repo = _settings([window])

        assert service.delete_window(EVENT_ID + 1, 5) is False
        assert repo.list_for_event(EVENT_ID) == [window]
