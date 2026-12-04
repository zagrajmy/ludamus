from datetime import UTC, datetime, timedelta, timezone
from unittest.mock import call
from zoneinfo import ZoneInfo

import pytest

from ludamus.mills.konwencik import ADULT_MIN_AGE, KONWENCIK_COLUMNS
from ludamus.pacts.konwencik import (
    KonwencikExportOutcome,
    KonwencikExportSettings,
    KonwencikLastRun,
    KonwencikSkipReason,
)
from ludamus.pacts.sheets import SheetExportError
from tests.unit.factories import organizer_field_dto
from tests.unit.konwencik_helpers import (
    CONNECTION_PK,
    EVENT_PK,
    INTEGRATION_PK,
    SESSION_PK,
    SPHERE_PK,
    agenda_item,
    event_track,
    export_env,
    export_integration,
    run_export,
    venue_space,
)

NEW_YORK = ZoneInfo("America/New_York")
_HEADER_ROWS = 2
KEYS = [key for key, _label in KONWENCIK_COLUMNS]
LABELS = [label for _key, label in KONWENCIK_COLUMNS]


def _written(env):
    return env.writer.write_rows.call_args.kwargs["rows"]


def _cells(env, index=0):
    # One data row as {column key: value}, so assertions name columns.
    return dict(zip(KEYS, _written(env)[_HEADER_ROWS + index], strict=True))


def _recorded_last_run(env):
    return KonwencikLastRun.model_validate_json(
        env.integrations.update_last_run.call_args.kwargs["last_run_json"]
    )


class TestKonwencikMatrix:
    def test_writes_the_configured_tab_with_the_decrypted_secret(self):
        env = export_env(items=[agenda_item()], spaces=[venue_space()])

        run_export(env)

        env.repos.events.read.assert_called_once_with(EVENT_PK)
        env.connections.read_secret.assert_called_once_with(SPHERE_PK, CONNECTION_PK)
        env.decryptor.decrypt.assert_called_once_with(b"blob")
        env.writer.write_rows.assert_called_once_with(
            secret=b"secret",
            spreadsheet_id="sheet-1",
            rows=_written(env),
            tab="harmonogram",
        )

    def test_a_connection_without_a_secret_writes_with_an_empty_one(self):
        env = export_env(items=[agenda_item()], spaces=[venue_space()])
        env.connections.read_secret.return_value = None

        run_export(env)

        env.decryptor.decrypt.assert_not_called()
        assert env.writer.write_rows.call_args.kwargs["secret"] == b""

    def test_a_run_takes_the_lock_writes_and_records_the_outcome(self):
        env = export_env(items=[agenda_item()], spaces=[venue_space()])

        outcome = run_export(env)

        assert outcome == KonwencikExportOutcome(rows_written=1, skipped={})
        assert (
            env.integrations.get_for_update.call_args_list == [
                call(EVENT_PK, INTEGRATION_PK)
            ] * 2
        )
        locked, released = env.integrations.update_settings.call_args_list
        assert locked.kwargs["event_id"] == EVENT_PK
        assert locked.kwargs["pk"] == INTEGRATION_PK
        lock_time = KonwencikExportSettings.model_validate_json(
            locked.kwargs["settings_json"]
        ).export_lock_time
        assert lock_time is not None
        assert released.kwargs["event_id"] == EVENT_PK
        assert released.kwargs["pk"] == INTEGRATION_PK
        assert (
            KonwencikExportSettings.model_validate_json(
                released.kwargs["settings_json"]
            ).export_lock_time
            is None
        )
        env.integrations.update_last_run.assert_called_once()
        last_run = env.integrations.update_last_run.call_args.kwargs
        assert last_run["event_id"] == EVENT_PK
        assert last_run["pk"] == INTEGRATION_PK
        recorded = KonwencikLastRun.model_validate_json(last_run["last_run_json"])
        assert recorded.ok is True
        assert recorded.rows_written == 1
        assert recorded.skipped == {}
        assert not recorded.error_hint
        assert recorded.time >= lock_time

    def test_a_failed_write_releases_the_lock_and_records_the_error(self):
        env = export_env(items=[agenda_item()], spaces=[venue_space()])
        env.writer.write_rows.side_effect = SheetExportError("x" * 600)

        with pytest.raises(SheetExportError):
            run_export(env)

        released = env.integrations.update_settings.call_args_list[-1]
        assert (
            KonwencikExportSettings.model_validate_json(
                released.kwargs["settings_json"]
            ).export_lock_time
            is None
        )
        recorded = KonwencikLastRun.model_validate_json(
            env.integrations.update_last_run.call_args.kwargs["last_run_json"]
        )
        assert recorded.ok is False
        assert recorded.rows_written == 0
        assert recorded.error_hint == "x" * 500

    def test_a_blank_settings_blob_reads_as_defaults(self):
        env = export_env(items=[agenda_item()], spaces=[venue_space()])

        outcome = run_export(env, "")

        assert outcome == KonwencikExportOutcome(rows_written=1, skipped={})

    def test_rows_are_ordered_by_start_then_space_then_session(self):
        env = export_env(
            items=[
                agenda_item(pk=2, session_id=102, space_name="RPG 2"),
                agenda_item(pk=3, session_id=103),
                agenda_item(pk=1, session_id=101),
                agenda_item(
                    pk=4,
                    session_id=104,
                    space_name="RPG 9",
                    start_time=datetime(2026, 8, 15, 7, 0, tzinfo=UTC),
                ),
            ],
            spaces=[venue_space()],
        )

        run_export(env)

        assert [row[0] for row in _written(env)[_HEADER_ROWS:]] == [
            "104",
            "101",
            "103",
            "102",
        ]


class TestKonwencikRowBuilder:
    def test_a_row_carries_every_column_in_the_configured_zone(self):
        # 08:00 UTC is 10:00 in Warsaw during summer time.
        env = export_env(items=[agenda_item()], spaces=[venue_space()])

        run_export(env)

        assert _cells(env) == {
            "id": str(SESSION_PK),
            "day": "15.08.2026",
            "start": "10:00",
            "end": "12:00",
            "title": "Dracula",
            "description": "A long night",
            "speaker": "Alice",
            "room": "RPG 1",
            "room_position": "",
            "block": "",
            "type": "RPG session",
            "photo_url": "",
            "icon": "",
            "icon_background_color": "",
        }

    def test_times_follow_the_service_zone_not_the_hosts(self):
        env = export_env(
            items=[agenda_item()],
            spaces=[venue_space()],
            zone=timezone(timedelta(hours=-3)),
        )

        run_export(env)

        cells = _cells(env)
        assert (cells["start"], cells["end"]) == ("05:00", "07:00")

    def test_an_adults_only_session_carries_the_tag_in_its_title(self):
        # Konwencik has no minimum-age column, so the title is the only place
        # the restriction can be stated.
        env = export_env(
            items=[agenda_item(session_min_age=ADULT_MIN_AGE)], spaces=[venue_space()]
        )

        run_export(env)

        assert _cells(env)["title"] == "[18+] Dracula"

    def test_a_child_space_names_its_immediate_parent(self):
        env = export_env(
            items=[agenda_item()],
            spaces=[venue_space(parent_id=40), venue_space(pk=40, name="Floor 1")],
        )

        run_export(env)

        assert _cells(env)["room"] == "RPG 1 (Floor 1)"

    def test_a_space_missing_from_the_list_keeps_the_item_name(self):
        env = export_env(items=[agenda_item()], spaces=[])

        run_export(env)

        assert _cells(env)["room"] == "RPG 1"

    def test_an_uncategorised_session_has_an_empty_type_and_icon(self):
        env = export_env(
            items=[agenda_item(category_id=None, category_name=None)],
            spaces=[venue_space()],
        )

        run_export(env, '{"category_icons": {"9": "fa.gamepad"}}')

        cells = _cells(env)
        assert (cells["type"], cells["icon"]) == ("", "")

    def test_a_session_field_beats_the_category_icon_default(self):
        env = export_env(
            items=[agenda_item()],
            spaces=[venue_space()],
            session_fields=[organizer_field_dto(pk=77, slug="icon-field")],
            field_values={SESSION_PK: {"icon-field": "fa.trophy"}},
        )

        run_export(env, '{"category_icons": {"9": "fa.gamepad"}, "icon_field_pk": 77}')

        assert _cells(env)["icon"] == "fa.trophy"
        env.repos.sessions.list_field_values_for_sessions.assert_called_once_with(
            [SESSION_PK], [77]
        )

    def test_a_non_text_answer_falls_back_to_the_category_icon(self):
        env = export_env(
            items=[agenda_item()],
            spaces=[venue_space()],
            session_fields=[organizer_field_dto(pk=77, slug="icon-field")],
            field_values={SESSION_PK: {"icon-field": ["fa.trophy", "fa.dice"]}},
        )

        run_export(env, '{"category_icons": {"9": "fa.gamepad"}, "icon_field_pk": 77}')

        assert _cells(env)["icon"] == "fa.gamepad"

    def test_a_photo_field_answer_fills_the_photo_column(self):
        env = export_env(
            items=[agenda_item()],
            spaces=[venue_space()],
            session_fields=[organizer_field_dto(pk=78, slug="photo")],
            field_values={SESSION_PK: {"photo": "https://img.example/dracula.jpg"}},
        )

        run_export(env, '{"photo_url_field_pk": 78}')

        assert _cells(env)["photo_url"] == "https://img.example/dracula.jpg"

    def test_no_configured_field_leaves_the_value_store_alone(self):
        env = export_env(items=[agenda_item()], spaces=[venue_space()])

        run_export(env)

        env.repos.sessions.list_field_values_for_sessions.assert_not_called()


class TestKonwencikExclusions:
    def test_a_soft_deleted_session_produces_no_row(self):
        env = export_env(items=[agenda_item()], spaces=[venue_space()], alive=[])

        outcome = run_export(env)

        assert outcome.rows_written == 0
        assert _written(env) == [KEYS, LABELS]

    def test_sessions_whose_every_track_is_private_produce_no_rows(self, caplog):
        env = export_env(
            items=[
                agenda_item(),
                agenda_item(pk=2, session_id=101, session_title="Nosferatu"),
                agenda_item(
                    pk=3,
                    session_id=102,
                    start_time=datetime(2026, 8, 15, 11, 0, tzinfo=UTC),
                    end_time=datetime(2026, 8, 15, 12, 0, tzinfo=UTC),
                ),
            ],
            spaces=[venue_space()],
            tracks=[event_track(pk=21, name="Internal", is_public=False)],
            tracks_by_session={SESSION_PK: {21: "Internal"}, 101: {21: "Internal"}},
        )

        outcome = run_export(env)

        # Counted under its own reason: marking a track internal takes its
        # whole programme out of Konwencik, which the panel has to say.
        assert outcome == KonwencikExportOutcome(
            rows_written=1, skipped={KonwencikSkipReason.INTERNAL_TRACKS: 2}
        )
        assert _cells(env)["id"] == "102"
        assert caplog.messages == [
            "Konwencik export skipped session 100 (Dracula): every block internal",
            "Konwencik export skipped session 101 (Nosferatu): every block internal",
        ]

    def test_a_session_with_no_tracks_is_exported_with_an_empty_block(self):
        env = export_env(
            items=[agenda_item()],
            spaces=[venue_space()],
            tracks=[event_track()],
            tracks_by_session={},
        )

        outcome = run_export(env)

        assert outcome.rows_written == 1
        assert not _cells(env)["block"]
        assert not _cells(env)["icon_background_color"]


class TestKonwencikTrackChoice:
    def test_two_public_tracks_take_the_alphabetically_first(self):
        env = export_env(
            items=[agenda_item()],
            spaces=[venue_space()],
            # Repository order is Track.Meta.ordering, i.e. by name.
            tracks=[event_track(pk=21, name="Alpha"), event_track(pk=20, name="Beta")],
            tracks_by_session={SESSION_PK: {20: "Beta", 21: "Alpha"}},
        )

        run_export(env, '{"track_colors": {"20": "#00ff00", "21": "#0000ff"}}')

        cells = _cells(env)
        assert cells["block"] == "Alpha"
        assert cells["icon_background_color"] == "#0000ff"

    def test_a_public_and_a_private_track_take_the_public_one(self):
        env = export_env(
            items=[agenda_item()],
            spaces=[venue_space()],
            tracks=[
                event_track(pk=21, name="Alpha", is_public=False),
                event_track(pk=20, name="Beta"),
            ],
            tracks_by_session={SESSION_PK: {20: "Beta", 21: "Alpha"}},
        )

        run_export(env)

        cells = _cells(env)
        assert cells["block"] == "Beta"
        assert not cells["icon_background_color"]


class TestKonwencikMidnight:
    def test_a_session_across_midnight_is_one_row_ending_before_it_starts(self):
        env = export_env(
            items=[
                agenda_item(
                    start_time=datetime(2026, 8, 15, 20, 0, tzinfo=UTC),
                    end_time=datetime(2026, 8, 16, 3, 0, tzinfo=UTC),
                )
            ],
            spaces=[venue_space()],
        )

        outcome = run_export(env)

        cells = _cells(env)
        assert outcome.rows_written == 1
        assert cells["day"] == "15.08.2026"
        assert cells["start"] == "22:00"
        assert cells["end"] == "05:00"

    def test_full_day_sessions_are_skipped_logged_and_counted(self, caplog):
        day_long = {
            "start_time": datetime(2026, 8, 15, 8, 0, tzinfo=UTC),
            "end_time": datetime(2026, 8, 16, 8, 0, tzinfo=UTC),
        }
        env = export_env(
            items=[
                agenda_item(**day_long),
                agenda_item(
                    pk=2, session_id=101, session_title="Nosferatu", **day_long
                ),
                agenda_item(
                    pk=3,
                    session_id=102,
                    start_time=datetime(2026, 8, 15, 11, 0, tzinfo=UTC),
                    end_time=datetime(2026, 8, 15, 12, 0, tzinfo=UTC),
                ),
            ],
            spaces=[venue_space()],
        )

        outcome = run_export(env)

        assert outcome == KonwencikExportOutcome(
            rows_written=1, skipped={KonwencikSkipReason.TOO_LONG: 2}
        )
        assert _cells(env)["id"] == "102"
        assert caplog.messages == [
            "Konwencik export skipped session 100 (Dracula): longer than a day",
            "Konwencik export skipped session 101 (Nosferatu): longer than a day",
        ]
        assert _recorded_last_run(env).skipped == {KonwencikSkipReason.TOO_LONG: 2}

    def test_the_day_limit_reads_the_wall_clock_of_the_configured_zone(self):
        # 23.5 hours of UTC, but New York's clocks skip an hour that night, so
        # the sheet would show an end later than the start on the next day,
        # which Konwencik cannot express.
        env = export_env(
            items=[
                agenda_item(
                    start_time=datetime(2026, 3, 8, 5, 30, tzinfo=UTC),
                    end_time=datetime(2026, 3, 9, 5, 0, tzinfo=UTC),
                )
            ],
            spaces=[venue_space()],
            zone=NEW_YORK,
        )
        env.integrations.get.return_value = export_integration()

        context = env.service.get_settings_context(
            sphere_id=SPHERE_PK, event_pk=EVENT_PK, pk=INTEGRATION_PK
        )
        outcome = run_export(env)

        assert context.programme_combinations == []
        assert outcome.skipped == {KonwencikSkipReason.TOO_LONG: 1}
