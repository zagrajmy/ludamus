from datetime import UTC, datetime, timedelta

import pytest

from ludamus.links.db.django.agenda_item import AgendaItemRepository
from ludamus.links.db.django.models import AgendaItem, Facilitator, Track
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.sessions import SessionStatus
from ludamus.pacts.timetable import AgendaItemData, AgendaItemUpdateData
from tests.integration.conftest import (
    AgendaItemFactory,
    EventFactory,
    SessionFactory,
    SpaceFactory,
)


class TestAgendaItemRepositoryCreate:
    def test_creates_agenda_item(self, session, space):
        now = datetime.now(UTC)
        data = AgendaItemData(
            end_time=now + timedelta(hours=2),
            session_id=session.pk,
            space_id=space.pk,
            start_time=now,
        )

        AgendaItemRepository.create(data)

        assert AgendaItem.objects.filter(session_id=session.pk).exists()


class TestAgendaItemRepositoryRead:
    def test_read_returns_dto(self, agenda_item, session, space):
        dto = AgendaItemRepository.read(agenda_item.pk)

        assert dto.pk == agenda_item.pk
        assert dto.session_id == session.pk
        assert dto.space_id == space.pk
        assert dto.schedule_confirmed == session.schedule_confirmed
        assert dto.start_time == agenda_item.start_time
        assert dto.end_time == agenda_item.end_time
        assert dto.session_title == session.title
        assert dto.presenter_name == session.facilitator_name
        assert dto.session_status == SessionStatus(session.status)

    def test_read_populates_duration_minutes(self, agenda_item):
        dto = AgendaItemRepository.read(agenda_item.pk)

        expected_minutes = int(
            (agenda_item.end_time - agenda_item.start_time).total_seconds() / 60
        )
        assert dto.session_duration_minutes == expected_minutes

    def test_read_populates_category_name(
        self, agenda_item, proposal_category, session
    ):
        session.category = proposal_category
        session.save()

        dto = AgendaItemRepository.read(agenda_item.pk)

        assert dto.category_name == proposal_category.name

    def test_read_category_name_none_when_no_category(self, session, space):
        session.category = None
        session.save()
        item = AgendaItemFactory(session=session, space=space)

        dto = AgendaItemRepository.read(item.pk)

        assert dto.category_name is None

    def test_read_raises_not_found_for_missing_pk(self):
        with pytest.raises(NotFoundError):
            AgendaItemRepository.read(99999)


class TestAgendaItemRepositoryListByEvent:
    def test_list_by_event_returns_items_for_event(self, agenda_item, event):
        result = AgendaItemRepository.list_by_event(event.pk)

        assert len(result) == 1
        assert result[0].pk == agenda_item.pk

    def test_list_by_event_excludes_other_events(self, agenda_item, sphere):
        other_event = EventFactory(sphere=sphere)
        other_space = SpaceFactory(event=other_event)
        other_session = SessionFactory(event=other_event)
        AgendaItemFactory(session=other_session, space=other_space)

        result = AgendaItemRepository.list_by_event(other_event.pk)

        assert len(result) == 1
        pks = [dto.pk for dto in result]
        assert agenda_item.pk not in pks

    def test_list_by_event_returns_items_in_time_order(self, agenda_item, event, space):
        # NOTE: created after `agenda_item` but placed an hour before it, so
        # creation order and time order disagree.
        earlier = AgendaItemFactory(
            session=SessionFactory(event=event),
            space=space,
            start_time=agenda_item.start_time - timedelta(hours=1),
            end_time=agenda_item.start_time,
        )

        result = AgendaItemRepository.list_by_event(event.pk)

        assert [dto.pk for dto in result] == [earlier.pk, agenda_item.pk]

    def test_list_by_event_empty_when_no_items(self, event):
        result = AgendaItemRepository.list_by_event(event.pk)

        assert result == []

    def test_list_by_event_public_only_excludes_private_track_sessions(
        self, agenda_item, event
    ):
        private_track = Track.objects.create(
            event=event, name="Backstage", slug="backstage", is_public=False
        )
        agenda_item.session.tracks.add(private_track)

        result = AgendaItemRepository.list_by_event(event.pk, public_only=True)

        assert result == []

    def test_list_by_event_public_only_keeps_publicly_tracked_sessions(
        self, agenda_item, event
    ):
        public_track = Track.objects.create(
            event=event, name="Main Hall", slug="main", is_public=True
        )
        agenda_item.session.tracks.add(public_track)

        result = AgendaItemRepository.list_by_event(event.pk, public_only=True)

        assert [dto.pk for dto in result] == [agenda_item.pk]


class TestAgendaItemRepositoryListByTrack:
    def test_list_by_track_returns_items_for_track(self, agenda_item, event, session):
        track = Track.objects.create(
            event=event, name="Test Track", slug="test-track", is_public=True
        )
        session.tracks.add(track)

        result = AgendaItemRepository.list_by_track(track.pk)

        assert len(result) == 1
        assert result[0].pk == agenda_item.pk

    def test_list_by_track_returns_items_in_time_order(self, agenda_item, event, space):
        track = Track.objects.create(
            event=event, name="Test Track", slug="test-track", is_public=True
        )
        agenda_item.session.tracks.add(track)
        earlier = AgendaItemFactory(
            session=SessionFactory(event=event),
            space=space,
            start_time=agenda_item.start_time - timedelta(hours=1),
            end_time=agenda_item.start_time,
        )
        earlier.session.tracks.add(track)

        result = AgendaItemRepository.list_by_track(track.pk)

        assert [dto.pk for dto in result] == [earlier.pk, agenda_item.pk]

    def test_list_by_track_excludes_other_tracks(self, agenda_item, event):
        other_track = Track.objects.create(
            event=event, name="Other Track", slug="other-track", is_public=True
        )

        result = AgendaItemRepository.list_by_track(other_track.pk)

        result_pks = [dto.pk for dto in result]
        assert agenda_item.pk not in result_pks

    def test_list_by_track_public_only_excludes_session_also_in_private_track(
        self, agenda_item, event
    ):
        public_track = Track.objects.create(
            event=event, name="Main Hall", slug="main", is_public=True
        )
        private_track = Track.objects.create(
            event=event, name="Backstage", slug="backstage", is_public=False
        )
        agenda_item.session.tracks.add(public_track, private_track)

        result = AgendaItemRepository.list_by_track(public_track.pk, public_only=True)

        assert result == []

    def test_list_by_track_public_only_returns_empty_for_unknown_track(self):
        result = AgendaItemRepository.list_by_track(999_999, public_only=True)

        assert result == []


class TestAgendaItemRepositoryUpdate:
    def test_update_changes_space(self, agenda_item):
        new_space = SpaceFactory(event=agenda_item.space.event)
        data = AgendaItemUpdateData(space_id=new_space.pk)

        AgendaItemRepository.update(agenda_item.pk, data)

        agenda_item.refresh_from_db()
        assert agenda_item.space_id == new_space.pk

    def test_update_changes_times(self, agenda_item):
        now = datetime.now(UTC)
        new_start = now + timedelta(hours=5)
        new_end = now + timedelta(hours=7)
        data = AgendaItemUpdateData(start_time=new_start, end_time=new_end)

        AgendaItemRepository.update(agenda_item.pk, data)

        agenda_item.refresh_from_db()
        assert agenda_item.start_time == new_start
        assert agenda_item.end_time == new_end


class TestAgendaItemRepositoryDelete:
    def test_delete_removes_item(self, agenda_item):
        pk = agenda_item.pk

        AgendaItemRepository.delete(pk)

        assert not AgendaItem.objects.filter(pk=pk).exists()

    def test_delete_nonexistent_does_not_raise(self):
        AgendaItemRepository.delete(99999)


def _facilitator(event, display_name):
    return Facilitator.objects.create(
        event=event,
        display_name=display_name,
        slug=display_name.lower(),
        accreditation_type="none",
    )


class TestAgendaItemRepositoryFacilitatorSchedule:
    def test_sole_facilitator_gets_the_whole_session(self, event, session, space):
        alice = _facilitator(event, "Alice")
        session.facilitators.add(alice)
        start = datetime(2026, 6, 19, 10, tzinfo=UTC)
        AgendaItemFactory(
            session=session,
            space=space,
            start_time=start,
            end_time=start + timedelta(hours=2),
        )

        rows = AgendaItemRepository.list_facilitator_schedule(event.pk)

        assert (
            [(row.facilitator_id, row.session_count, row.minutes) for row in rows]
            == [(alice.pk, 1, 120)]
        )

    def test_co_run_session_splits_its_minutes(self, event, session, space):
        alice = _facilitator(event, "Alice")
        bob = _facilitator(event, "Bob")
        session.facilitators.add(alice, bob)
        start = datetime(2026, 6, 19, 10, tzinfo=UTC)
        AgendaItemFactory(
            session=session,
            space=space,
            start_time=start,
            end_time=start + timedelta(hours=2),
        )

        rows = AgendaItemRepository.list_facilitator_schedule(event.pk)

        assert sorted(
            (row.facilitator_id, row.session_count, row.minutes) for row in rows
        ) == sorted([(alice.pk, 1, 60), (bob.pk, 1, 60)])
