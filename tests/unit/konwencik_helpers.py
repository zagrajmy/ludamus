from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import MagicMock
from zoneinfo import ZoneInfo

from ludamus.mills.konwencik import KonwencikExportService
from ludamus.pacts.integrations import IntegrationImplementationId, IntegrationKind
from ludamus.pacts.konwencik import KonwencikScheduleRepos
from ludamus.pacts.timetable import AgendaItemDTO
from ludamus.pacts.venues import SpaceDTO
from tests.unit.factories import event_dto, event_integration_dto, track_dto

WARSAW = ZoneInfo("Europe/Warsaw")
NOW = datetime(2026, 6, 1, 12, 0, tzinfo=UTC)
SPHERE_PK = 7
EVENT_PK = 3
CONNECTION_PK = 11
INTEGRATION_PK = 5
SESSION_PK = 100
CATEGORY_PK = 9
TRACK_PK = 20
PRIVATE_TRACK_PK = 21


def agenda_item(**overrides):
    defaults = {
        "pk": 1,
        "session_id": SESSION_PK,
        "schedule_confirmed": True,
        "start_time": datetime(2026, 8, 15, 8, 0, tzinfo=UTC),
        "end_time": datetime(2026, 8, 15, 10, 0, tzinfo=UTC),
        "space_id": 50,
        "space_name": "RPG 1",
        "session_title": "Dracula",
        "session_description": "A long night",
        "presenter_name": "Alice",
        "category_name": "RPG session",
        "category_id": CATEGORY_PK,
    }
    return AgendaItemDTO(**(defaults | overrides))


def venue_space(**overrides):
    defaults = {
        "pk": 50,
        "name": "RPG 1",
        "parent_id": None,
        "capacity": None,
        "creation_time": NOW,
        "modification_time": NOW,
        "order": 0,
        "slug": "rpg-1",
    }
    return SpaceDTO(**(defaults | overrides))


def event_track(**overrides):
    return track_dto(
        **{
            "creation_time": NOW,
            "event_id": EVENT_PK,
            "modification_time": NOW,
            "name": "Main block",
            "pk": TRACK_PK,
            "slug": "main-block",
            **overrides,
        }
    )


def _by_event(rows):
    return lambda event_pk: {EVENT_PK: list(rows)}.get(event_pk, [])


def export_env(
    *,
    items=(),
    spaces=(),
    tracks=(),
    tracks_by_session=None,
    alive=None,
    field_values=None,
    session_fields=(),
    categories=(),
    zone=WARSAW,
):
    repos = SimpleNamespace(
        agenda_items=MagicMock(),
        spaces=MagicMock(),
        tracks=MagicMock(),
        sessions=MagicMock(),
        session_fields=MagicMock(),
        categories=MagicMock(),
        events=MagicMock(),
    )
    memberships = tracks_by_session or {}
    repos.agenda_items.list_by_event.side_effect = _by_event(items)
    repos.spaces.list_by_event.side_effect = _by_event(spaces)
    repos.tracks.list_by_event.side_effect = _by_event(tracks)
    repos.sessions.list_track_names_by_session.side_effect = lambda session_pks: {
        pk: names for pk, names in memberships.items() if pk in session_pks
    }
    repos.sessions.list_alive_pks_by_event.side_effect = _by_event(
        [item.session_id for item in items] if alive is None else alive
    )
    repos.sessions.list_field_values_for_sessions.return_value = field_values or {}
    repos.session_fields.list_by_event.side_effect = _by_event(session_fields)
    repos.categories.list_by_event.side_effect = _by_event(categories)
    repos.events.read.side_effect = {
        EVENT_PK: event_dto(pk=EVENT_PK, sphere_id=SPHERE_PK)
    }.__getitem__

    transaction = MagicMock()
    integrations = MagicMock()
    integrations.get_for_update.side_effect = (
        lambda _event_pk, _pk: export_integration()
    )
    connections = MagicMock()
    connections.read_secret.return_value = b"blob"
    decryptor = MagicMock()
    decryptor.decrypt.return_value = b"secret"
    writer = MagicMock()
    service = KonwencikExportService(
        repos=KonwencikScheduleRepos(**vars(repos)),
        integrations=integrations,
        connections=connections,
        decryptor=decryptor,
        sheet_writer=writer,
        zone=zone,
        transaction=transaction,
    )
    return SimpleNamespace(
        service=service,
        repos=repos,
        integrations=integrations,
        connections=connections,
        decryptor=decryptor,
        writer=writer,
        transaction=transaction,
    )


def export_integration(**overrides):
    defaults = {
        "pk": INTEGRATION_PK,
        "event_id": EVENT_PK,
        "connection_id": CONNECTION_PK,
        "kind": IntegrationKind.EXPORT,
        "implementation": IntegrationImplementationId.KONWENCIK_SHEET_PUSHER,
        "config_json": '{"spreadsheet_id": "sheet-1", "tab": "harmonogram"}',
    }
    return event_integration_dto(**(defaults | overrides))


def run_export(env, settings_json="{}"):
    # `run` re-reads the row it locks, so the fresh copy is the one whose
    # settings drive the export.
    integration = export_integration(settings_json=settings_json)
    env.integrations.get_for_update.side_effect = None
    env.integrations.get_for_update.return_value = integration
    return env.service.run(integration)
