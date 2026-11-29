from datetime import UTC, datetime, timedelta

from ludamus.pacts.enrollment import EnrollmentConfigDTO, EnrollmentWindowDTO

NOW = datetime(2026, 6, 4, 12, 0, tzinfo=UTC)
EVENT_ID = 11


def enrollment_config(
    pk=5, *, start_time=None, end_time=None, restrict_to_configured_users=True
):
    # Open now unless the caller says otherwise: virtual_config asks the repo
    # for the windows open at the real clock, not at NOW.
    now = datetime.now(tz=UTC)
    start_time = now - timedelta(days=1) if start_time is None else start_time
    end_time = now + timedelta(days=1) if end_time is None else end_time
    return EnrollmentConfigDTO(
        allow_anonymous_enrollment=False,
        banner_text="",
        end_time=end_time,
        event_id=EVENT_ID,
        limit_to_end_time=False,
        max_waitlist_sessions=3,
        percentage_slots=100,
        pk=pk,
        restrict_to_configured_users=restrict_to_configured_users,
        start_time=start_time,
    )


class FakeWindows:
    def __init__(self, windows=()):
        self._windows = {window.pk: window for window in windows}

    def list_for_event(self, event_id):
        return [
            window for window in self._windows.values() if window.event_id == event_id
        ]

    def read(self, event_id, pk):
        window = self._windows.get(pk)
        return window if window and window.event_id == event_id else None

    def create(self, event_id, data):
        window = EnrollmentWindowDTO(
            pk=max(self._windows, default=0) + 1, event_id=event_id, **dict(data)
        )
        self._windows[window.pk] = window
        return window

    def update(self, *, event_id, pk, data):
        if self.read(event_id, pk) is None:
            return None
        self._windows[pk] = EnrollmentWindowDTO(pk=pk, event_id=event_id, **dict(data))
        return self._windows[pk]

    def delete(self, event_id, pk):
        if self.read(event_id, pk) is None:
            return False
        del self._windows[pk]
        return True
