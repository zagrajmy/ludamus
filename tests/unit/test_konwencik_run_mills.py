from datetime import UTC, datetime, timedelta
from unittest.mock import call

import pytest
from freezegun import freeze_time
from pydantic import ValidationError

from ludamus.mills.konwencik import EXPORT_LOCK_TIMEOUT
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.integrations import IntegrationImplementationId, IntegrationKind
from ludamus.pacts.konwencik import (
    ExportInProgressError,
    KonwencikExportOutcome,
    KonwencikExportSettings,
    KonwencikLastRun,
    KonwencikNamedItemDTO,
    KonwencikSettingsContext,
)
from ludamus.pacts.sheets import SheetExportError
from tests.unit.factories import category, organizer_field_dto
from tests.unit.konwencik_helpers import (
    CATEGORY_PK,
    EVENT_PK,
    INTEGRATION_PK,
    NOW,
    PRIVATE_TRACK_PK,
    SPHERE_PK,
    TRACK_PK,
    agenda_item,
    event_track,
    export_env,
    export_integration,
    run_export,
    venue_space,
)

OTHER_SPHERE_PK = 8


class TestKonwencikUpdateStyles:
    def test_patches_fresh_settings_without_clearing_lock(self):
        env = export_env(tracks=[event_track()], categories=[category(pk=CATEGORY_PK)])
        env.integrations.get.return_value = export_integration()
        fresh = KonwencikExportSettings(
            track_colors={20: "#203b50", 21: "#02897e"},
            category_icons={CATEGORY_PK: "fa.gamepad"},
            sync_enabled=True,
            icon_field_pk=31,
            photo_url_field_pk=32,
            export_lock_time=NOW,
        )
        env.integrations.get_for_update.side_effect = None
        env.integrations.get_for_update.return_value = export_integration(
            settings_json=fresh.model_dump_json()
        )

        result = env.service.update_styles(
            sphere_id=SPHERE_PK,
            event_pk=EVENT_PK,
            pk=INTEGRATION_PK,
            track_colors={20: "#2c4d9b"},
            category_icons={CATEGORY_PK: ""},
        )

        fresh.track_colors[20] = "#2c4d9b"
        fresh.category_icons = {}
        assert result == fresh
        env.integrations.get.assert_called_once_with(EVENT_PK, INTEGRATION_PK)
        env.integrations.get_for_update.assert_called_once_with(
            EVENT_PK, INTEGRATION_PK
        )
        env.integrations.update_settings.assert_called_once_with(
            event_id=EVENT_PK, pk=INTEGRATION_PK, settings_json=fresh.model_dump_json()
        )

    def test_a_blank_blob_takes_the_patch_and_ignores_a_removal(self):
        env = export_env(tracks=[event_track()], categories=[category(pk=CATEGORY_PK)])
        env.integrations.get.return_value = export_integration()
        env.integrations.get_for_update.side_effect = None
        env.integrations.get_for_update.return_value = export_integration(
            settings_json=""
        )

        result = env.service.update_styles(
            sphere_id=SPHERE_PK,
            event_pk=EVENT_PK,
            pk=INTEGRATION_PK,
            track_colors={20: "#2c4d9b"},
            category_icons={CATEGORY_PK: ""},
        )

        assert result == KonwencikExportSettings(track_colors={20: "#2c4d9b"})

    @pytest.mark.parametrize(
        ("colors", "icons"), (({999: "#203b50"}, {}), ({}, {999: "fa.gamepad"}))
    )
    def test_foreign_ids_reject_whole_patch(self, colors, icons):
        env = export_env(tracks=[event_track()])
        env.integrations.get.return_value = export_integration()

        with pytest.raises(NotFoundError):
            env.service.update_styles(
                sphere_id=SPHERE_PK,
                event_pk=EVENT_PK,
                pk=INTEGRATION_PK,
                track_colors={20: "#203b50", **colors},
                category_icons=icons,
            )

        env.integrations.update_settings.assert_not_called()


class TestKonwencikSettingsContext:
    def test_collects_the_choices_the_settings_page_offers(self):
        public, private = event_track(), event_track(
            pk=21, name="Hidden", is_public=False
        )
        item = agenda_item()
        env = export_env(
            items=[item],
            tracks=[public, private],
            tracks_by_session={item.session_id: {public.pk: public.name}},
            session_fields=[organizer_field_dto(pk=31, name="Photo")],
            categories=[category(pk=CATEGORY_PK, name="RPG")],
        )
        last_run = KonwencikLastRun(time=NOW, ok=True, rows_written=3)
        integration = export_integration(
            settings_json='{"sync_enabled": true}',
            last_run_json=last_run.model_dump_json(),
        )
        env.integrations.get.return_value = integration

        context = env.service.get_settings_context(
            sphere_id=SPHERE_PK, event_pk=EVENT_PK, pk=INTEGRATION_PK
        )

        assert context == KonwencikSettingsContext(
            categories=[KonwencikNamedItemDTO(pk=CATEGORY_PK, name="RPG")],
            tracks=[KonwencikNamedItemDTO(pk=public.pk, name=public.name)],
            session_fields=[KonwencikNamedItemDTO(pk=31, name="Photo")],
            settings=KonwencikExportSettings(sync_enabled=True),
            last_run=last_run,
            programme_combinations=[(CATEGORY_PK, public.pk)],
        )
        env.repos.events.read.assert_called_once_with(EVENT_PK)
        env.integrations.get.assert_called_once_with(EVENT_PK, INTEGRATION_PK)
        env.repos.categories.list_by_event.assert_called_once_with(EVENT_PK)
        env.repos.session_fields.list_by_event.assert_called_once_with(EVENT_PK)
        env.repos.sessions.list_alive_pks_by_event.assert_called_once_with(EVENT_PK)
        env.repos.agenda_items.list_by_event.assert_called_once_with(EVENT_PK)
        env.repos.sessions.list_track_names_by_session.assert_called_once_with(
            [item.session_id]
        )

    def test_a_row_never_saved_or_run_has_defaults_and_no_last_run(self):
        env = export_env()
        integration = export_integration(settings_json="", last_run_json="")
        env.integrations.get.return_value = integration

        context = env.service.get_settings_context(
            sphere_id=SPHERE_PK, event_pk=EVENT_PK, pk=INTEGRATION_PK
        )

        assert context.settings == KonwencikExportSettings()
        assert context.last_run is None
        assert context.programme_combinations == []


class TestKonwencikExportNow:
    def test_runs_the_integration_the_panel_names(self):
        env = export_env(items=[agenda_item()], spaces=[venue_space()])
        env.integrations.get.return_value = export_integration()

        outcome = env.service.export_now(
            sphere_id=SPHERE_PK, event_pk=EVENT_PK, pk=INTEGRATION_PK
        )

        assert outcome == KonwencikExportOutcome(rows_written=1, skipped={})
        env.integrations.get.assert_called_once_with(EVENT_PK, INTEGRATION_PK)

    def test_another_implementation_in_the_same_event_is_not_found(self):
        # Panel access proves the sphere, not that this pk is the export's.
        # An importer's row must not be run against a sheet, nor have its
        # settings replaced by the Konwencik page's.
        env = export_env(items=[], spaces=[])
        importer = export_integration(
            implementation=IntegrationImplementationId.GOOGLE_PROPOSAL_PULLER
        )
        env.integrations.get.return_value = importer

        with pytest.raises(NotFoundError):
            env.service.export_now(
                sphere_id=SPHERE_PK, event_pk=EVENT_PK, pk=INTEGRATION_PK
            )

        env.writer.write_rows.assert_not_called()
        env.integrations.update_settings.assert_not_called()

    def test_a_foreign_sphere_raises_without_writing(self):
        env = export_env(items=[], spaces=[])

        with pytest.raises(NotFoundError):
            env.service.export_now(
                sphere_id=OTHER_SPHERE_PK, event_pk=EVENT_PK, pk=INTEGRATION_PK
            )

        env.integrations.get.assert_not_called()
        env.writer.write_rows.assert_not_called()


def _locked_integration(*, held_ago):
    lock = (datetime.now(UTC) - held_ago).isoformat()
    return export_integration(settings_json=f'{{"export_lock_time": "{lock}"}}')


class TestKonwencikLock:
    def test_a_run_takes_the_lock_and_releases_it(self):
        env = export_env(items=[], spaces=[])

        run_export(env)

        saved = [
            KonwencikExportSettings.model_validate_json(call.kwargs["settings_json"])
            for call in env.integrations.update_settings.call_args_list
        ]
        assert saved[0].export_lock_time is not None
        assert saved[-1].export_lock_time is None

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

    def test_a_stale_lock_is_taken_over(self):
        env = export_env(items=[], spaces=[])
        env.integrations.get_for_update.side_effect = lambda _event_pk, _pk: (
            _locked_integration(held_ago=timedelta(hours=2))
        )

        env.service.run(export_integration())

        env.writer.write_rows.assert_called_once()

    @freeze_time(NOW)
    def test_a_lock_held_for_exactly_the_timeout_is_taken_over(self):
        env = export_env(items=[], spaces=[])
        env.integrations.get_for_update.side_effect = lambda _event_pk, _pk: (
            _locked_integration(held_ago=EXPORT_LOCK_TIMEOUT)
        )

        env.service.run(export_integration())

        env.writer.write_rows.assert_called_once()

    def test_a_failure_that_is_not_a_sheet_error_still_releases_the_lock(self):
        # An unparsable config blob raises before the writer is reached. The
        # lock has to come off anyway, or the integration wedges until it ages
        # out with no last_run explaining why.
        env = export_env(items=[], spaces=[])

        with pytest.raises(ValidationError):
            env.service.run(export_integration(config_json="not json"))

        saved = [
            KonwencikExportSettings.model_validate_json(call.kwargs["settings_json"])
            for call in env.integrations.update_settings.call_args_list
        ]
        assert saved[-1].export_lock_time is None
        assert (
            KonwencikLastRun.model_validate_json(
                env.integrations.update_last_run.call_args.kwargs["last_run_json"]
            ).ok
            is False
        )


def _sync_integration(**overrides):
    return export_integration(
        **({"settings_json": '{"sync_enabled": true}'} | overrides)
    )


class TestKonwencikSweep:
    def test_keeps_going_past_an_unreadable_settings_blob(self):
        # The blob is parsed inside the per-integration guard, so one bad row
        # costs its own export and not the rest of the sweep.
        env = export_env(items=[], spaces=[])
        env.integrations.list_by_kind.return_value = [
            _sync_integration(pk=1, settings_json='{"sync_enabled": "maybe"}'),
            _sync_integration(pk=2),
        ]

        assert env.service.run_sweep(now=NOW) == 1

    def test_keeps_going_after_one_integration_fails(self, caplog):
        env = export_env(items=[], spaces=[])
        healthy = [_sync_integration(pk=2), _sync_integration(pk=3)]
        env.integrations.list_by_kind.return_value = [_sync_integration(pk=1), *healthy]
        env.writer.write_rows.side_effect = [SheetExportError("denied"), None, None]

        assert env.service.run_sweep(now=NOW) == len(healthy)
        assert caplog.messages == ["Konwencik sweep skipped integration 1: denied"]

    def test_asks_only_for_events_that_have_not_long_finished(self):
        env = export_env(items=[], spaces=[])
        env.integrations.list_by_kind.return_value = []

        env.service.run_sweep(now=NOW)

        env.integrations.list_by_kind.assert_called_once_with(
            IntegrationKind.EXPORT, event_ended_after=NOW - timedelta(days=1)
        )

    def test_skips_other_implementations_and_disabled_syncs(self, caplog):
        env = export_env(items=[], spaces=[])
        env.integrations.list_by_kind.return_value = [
            _sync_integration(
                pk=1, implementation=IntegrationImplementationId.GOOGLE_PROPOSAL_PULLER
            ),
            export_integration(settings_json=""),
            _sync_integration(pk=3),
        ]

        assert env.service.run_sweep(now=NOW) == 1
        env.writer.write_rows.assert_called_once()
        assert caplog.records == []


class TestKonwencikLockHeld:
    def test_a_fresh_lock_refuses_a_second_run_without_writing(self):
        env = export_env(items=[], spaces=[])
        env.integrations.get_for_update.side_effect = lambda _event_pk, _pk: (
            _locked_integration(held_ago=timedelta(minutes=1))
        )

        with pytest.raises(ExportInProgressError):
            env.service.run(export_integration())

        env.writer.write_rows.assert_not_called()
        env.integrations.update_last_run.assert_not_called()


FIELD_PK = 77
OTHER_CATEGORY_PK = 10


def _settings_env(**kwargs):
    return export_env(
        categories=[category(pk=CATEGORY_PK, name="RPG")],
        session_fields=[organizer_field_dto(pk=FIELD_PK, name="Icon", slug="icon")],
        **kwargs,
    )


def _saved_settings(env):
    return KonwencikExportSettings.model_validate_json(
        env.integrations.update_settings.call_args.kwargs["settings_json"]
    )


class TestKonwencikProgrammeCombinations:
    def test_programme_combinations_follow_the_export_rules(self):
        # One pair per (category, public block) that would reach the sheet:
        # dead sessions, uncategorised items, day-long items and internal-only
        # blocks are left out, and duplicates collapse.
        env = _settings_env(
            items=[
                agenda_item(pk=4, session_id=104, category_id=None),
                agenda_item(pk=1, session_id=101),
                agenda_item(pk=2, session_id=102),
                agenda_item(pk=3, session_id=103),
                agenda_item(pk=5, session_id=105),
                agenda_item(
                    pk=6,
                    session_id=106,
                    category_id=OTHER_CATEGORY_PK,
                    end_time=datetime(2026, 8, 16, 8, 0, tzinfo=UTC),
                ),
                agenda_item(pk=7, session_id=107, category_id=OTHER_CATEGORY_PK),
                agenda_item(pk=8, session_id=108, category_id=OTHER_CATEGORY_PK),
            ],
            tracks=[
                event_track(),
                event_track(pk=PRIVATE_TRACK_PK, name="Crew", is_public=False),
            ],
            tracks_by_session={
                101: {TRACK_PK: "Main block"},
                102: {TRACK_PK: "Main block"},
                105: {PRIVATE_TRACK_PK: "Crew"},
                108: {TRACK_PK: "Main block"},
            },
            alive=[101, 102, 103, 104, 105, 106, 107],
        )
        env.integrations.get.return_value = export_integration()

        context = env.service.get_settings_context(
            sphere_id=SPHERE_PK, event_pk=EVENT_PK, pk=INTEGRATION_PK
        )

        assert context.programme_combinations == [
            (CATEGORY_PK, TRACK_PK),
            (CATEGORY_PK, None),
            (OTHER_CATEGORY_PK, None),
        ]


class TestKonwencikSaveSettings:
    def test_keeps_only_ids_the_page_offered_and_clears_the_lock(self):
        env = _settings_env(tracks=[event_track()])
        env.integrations.get.return_value = export_integration()

        env.service.save_settings(
            sphere_id=SPHERE_PK,
            event_pk=EVENT_PK,
            pk=INTEGRATION_PK,
            settings=KonwencikExportSettings(
                category_icons={CATEGORY_PK: "fa.gamepad", OTHER_CATEGORY_PK: "fa.x"},
                track_colors={TRACK_PK: "#abc", PRIVATE_TRACK_PK: "#def"},
                photo_url_field_pk=FIELD_PK + 1,
                icon_field_pk=FIELD_PK,
                sync_enabled=True,
                export_lock_time=NOW,
            ),
        )

        env.integrations.get.assert_called_once_with(EVENT_PK, INTEGRATION_PK)
        env.integrations.update_settings.assert_called_once_with(
            event_id=EVENT_PK,
            pk=INTEGRATION_PK,
            settings_json=KonwencikExportSettings(
                category_icons={CATEGORY_PK: "fa.gamepad"},
                track_colors={TRACK_PK: "#abc"},
                icon_field_pk=FIELD_PK,
                sync_enabled=True,
            ).model_dump_json(),
        )

    def test_a_foreign_icon_field_is_dropped_while_the_offered_photo_field_stays(self):
        env = _settings_env()
        env.integrations.get.return_value = export_integration()

        env.service.save_settings(
            sphere_id=SPHERE_PK,
            event_pk=EVENT_PK,
            pk=INTEGRATION_PK,
            settings=KonwencikExportSettings(
                photo_url_field_pk=FIELD_PK, icon_field_pk=FIELD_PK + 1
            ),
        )

        saved = _saved_settings(env)
        assert (saved.photo_url_field_pk, saved.icon_field_pk) == (FIELD_PK, None)

    def test_an_empty_value_removes_the_style(self):
        env = _settings_env(tracks=[event_track()])
        env.integrations.get.return_value = export_integration()

        env.service.save_settings(
            sphere_id=SPHERE_PK,
            event_pk=EVENT_PK,
            pk=INTEGRATION_PK,
            settings=KonwencikExportSettings(
                category_icons={CATEGORY_PK: ""}, track_colors={TRACK_PK: ""}
            ),
        )

        saved = _saved_settings(env)
        assert saved.category_icons == {}
        assert saved.track_colors == {}
