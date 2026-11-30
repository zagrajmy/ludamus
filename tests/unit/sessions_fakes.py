from datetime import UTC, datetime

from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.facilitators import FacilitatorDTO
from ludamus.pacts.sessions import SessionStatus
from tests.unit.factories import event_dto, session_dto

NOW = datetime(2024, 6, 1, 12, 0, tzinfo=UTC)
SESSION_PK = 5
EVENT_PK = 9


def pending_session(**overrides):
    return session_dto(
        **{
            "creation_time": NOW,
            "facilitator_name": "Alice",
            "modification_time": NOW,
            "pk": SESSION_PK,
            "status": SessionStatus.PENDING,
            "title": "My Session",
            **overrides,
        }
    )


def con_event(**overrides):
    return event_dto(
        **{
            "end_time": NOW,
            "name": "Con",
            "pk": 9,
            "slug": "con",
            "sphere_id": 3,
            "start_time": NOW,
            **overrides,
        }
    )


class FakeSessions:
    def __init__(self, *sessions, event=None):
        self.rows = {session.pk: session for session in sessions}
        self.event = event or con_event()
        self.form: dict = {"presenter": None, "space_options": [], "field_values": []}
        self.updates: dict[int, dict] = {}
        self.related: dict[str, dict] = {"facilitators": {}, "tracks": {}}
        self.related_ids: dict[str, list[int]] = {
            "facilitators": [],
            "tracks": [],
            "availability": [],
        }
        self.calls: dict[str, list] = {
            "locked": [],
            "deleted": [],
            "restored": [],
            "deleted_field_ids": [],
        }

    def read(self, pk):
        try:
            return self.rows[pk]
        except KeyError:
            raise NotFoundError from None

    def read_event(self, session_id):
        self.read(session_id)
        return self.event

    def lock(self, pk):
        self.read(pk)
        self.calls["locked"].append(pk)

    def update(self, pk, data):
        self.updates.setdefault(pk, {}).update(data)

    def soft_delete(self, pk):
        self.calls["deleted"].append(pk)

    def restore(self, pk, event_pk):
        self.calls["restored"].append((pk, event_pk))

    def read_field_values(self, session_id):
        self.read(session_id)
        return list(self.form["field_values"])

    def read_presenter(self, session_id):
        self.read(session_id)
        return self.form["presenter"]

    def read_space_options(self, session_id):
        self.read(session_id)
        return list(self.form["space_options"])

    def delete_field_values_for_fields(self, session_id, field_ids):
        self.calls["deleted_field_ids"].append((session_id, field_ids))

    def read_facilitators(self, session_id):
        return self._related("facilitators")

    def set_facilitators(self, session_id, facilitator_ids):
        self.related_ids["facilitators"] = facilitator_ids

    def read_tracks(self, session_id):
        return self._related("tracks")

    def set_session_tracks(self, session_pk, track_pks):
        self.related_ids["tracks"] = track_pks

    def read_availability(self, session_id):
        return list(self.related_ids["availability"])

    def set_availability(self, session_id, offered):
        self.related_ids["availability"] = list(offered)

    def _related(self, kind):
        return [self.related[kind][pk] for pk in self.related_ids[kind]]


class FakeAgendaItems:
    def __init__(self, *items):
        self.rows = {item.pk: item for item in items}
        self.updates: dict[int, dict] = {}
        self.created: list = []

    def create(self, data):
        self.created.append(data)

    def read_by_session(self, session_pk):
        return next(
            (item for item in self.rows.values() if item.session_id == session_pk), None
        )

    def list_by_event(self, _event_pk):
        return list(self.rows.values())

    def update(self, pk, data):
        self.updates.setdefault(pk, {}).update(data)

    def delete(self, pk):
        del self.rows[pk]


class FakeScheduleChangeLogs:
    def __init__(self):
        self.rows: list = []

    def create(self, data):
        self.rows.append(data)
        return len(self.rows)


class RecordingNotifier:
    def __init__(self):
        self.sent = []

    def notify_proposal_accepted(self, notification):
        self.sent.append(notification)

    def notify_anonymous_proposal_accepted(self, notification):
        self.sent.append(notification)


def numbered_facilitator(pk, display_name):
    return FacilitatorDTO(
        accreditation_type="",
        display_name=display_name,
        event_id=EVENT_PK,
        pk=pk,
        slug=f"f-{pk}",
        user_id=None,
    )
