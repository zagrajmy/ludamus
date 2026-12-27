import json
from datetime import UTC, datetime, timedelta
from http import HTTPStatus

import pytest
from django.urls import reverse

from ludamus.links.db.django.models import (
    AgendaItem,
    Notification,
    ScheduleChangeLog,
    SessionParticipation,
    SessionParticipationStatus,
)
from ludamus.pacts.notifications import NotificationKind
from tests.integration.conftest import (
    AgendaItemFactory,
    EventFactory,
    ProposalCategoryFactory,
    SessionFactory,
    SpaceFactory,
    UserFactory,
)
from tests.integration.utils import assert_login_required, assert_response
from tests.integration.web.panel.helpers import (
    assert_event_not_found,
    assert_not_a_manager,
    assign_payload,
    event_day_start,
    grid_with,
    make_timetable_session,
)

OPEN_MINUTES = 8 * 60


@pytest.fixture(name="event")
def open_hours_event_fixture(sphere):
    # The shared fixture runs from UTC midnight to a second short of the next
    # one, which leaves its local clock window at a ragged 01:00-02:00. The
    # grid is drawn from those hours, so pin them to whole local ones. NOTE:
    # the date stays in the future because waitlist promotion skips sessions
    # that have already started.
    start = datetime(2037, 8, 6, 8, 0, tzinfo=UTC)  # 10:00 in Warsaw
    # NOTE: these grids are a convention's, every session in a room, so no
    # "No space" column; test_timetable_without_space covers the other kind.
    return EventFactory(
        sphere=sphere,
        start_time=start,
        end_time=start + timedelta(minutes=OPEN_MINUTES),
        require_session_space=True,
    )


def _event_grid(event, *, spaces, **overrides):
    # Every day of the event, over the clock window the event itself opens --
    # which leaves hours on both sides for the show-more controls.
    return grid_with(
        spaces=spaces,
        day_start=event_day_start(event),
        total_minutes=OPEN_MINUTES,
        **overrides,
    ).model_copy(update={"can_extend_before": True, "can_extend_after": True})


class TestTimetableGridPartView:
    """Tests for /panel/event/<slug>/timetable/parts/grid/ partial."""

    @staticmethod
    def get_url(event):
        return reverse("panel:timetable-grid-part", kwargs={"slug": event.slug})

    def test_redirects_anonymous_user_to_login(self, client, event):
        url = self.get_url(event)

        response = client.get(url)

        assert_login_required(response, url)

    def test_redirects_on_invalid_event_slug(self, panel_client):
        url = reverse("panel:timetable-grid-part", kwargs={"slug": "nonexistent"})

        response = panel_client.get(url)

        assert_event_not_found(response)

    def test_room_page_invalid_value_defaults_to_one(self, panel_client, event):
        response = panel_client.get(self.get_url(event), {"room_page": "not-a-number"})

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/parts/timetable-grid.html",
            context_data={
                "grid": _event_grid(event, spaces=[]),
                "filter_track_pk": None,
                "date_selection": "all",
                "slug": event.slug,
            },
        )

    def test_ok_returns_grid_partial(self, panel_client, event):
        response = panel_client.get(self.get_url(event))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/parts/timetable-grid.html",
            context_data={
                "grid": _event_grid(event, spaces=[]),
                "filter_track_pk": None,
                "date_selection": "all",
                "slug": event.slug,
            },
        )

    def test_all_days_returns_each_day_grid(self, panel_client, event, space):
        event.end_time += timedelta(days=1)
        event.save()

        response = panel_client.get(self.get_url(event), {"date": "all"})

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/parts/timetable-grid.html",
            context_data={
                "grid": _event_grid(event, spaces=[space], extra_days=1),
                "filter_track_pk": None,
                "date_selection": "all",
                "slug": event.slug,
            },
        )
        content = response.content.decode()
        expected_day_count = 2
        assert content.count('class="timetable-calendar ') == 1
        assert content.count('class="timetable-day-grid ') == expected_day_count


class TestTimetableAssignView:
    """Tests for /panel/event/<slug>/timetable/do/assign/ POST endpoint."""

    @staticmethod
    def get_url(event):
        return reverse("panel:timetable-assign", kwargs={"slug": event.slug})

    def test_redirects_anonymous_user_to_login(self, client, event):
        url = self.get_url(event)

        response = client.post(url, {})

        assert_login_required(response, url)

    def test_redirects_non_manager_user(self, authenticated_client, event):
        response = authenticated_client.post(self.get_url(event), {})

        assert_not_a_manager(response)

    def test_redirects_on_invalid_event_slug(self, panel_client):
        url = reverse("panel:timetable-assign", kwargs={"slug": "nonexistent"})

        response = panel_client.post(url, {})

        assert_event_not_found(response)

    def test_returns_422_on_missing_params(self, panel_client, event):
        response = panel_client.post(self.get_url(event), {})

        assert_response(response, HTTPStatus.UNPROCESSABLE_ENTITY)

    def test_assigns_session_and_returns_204(
        self, panel_client, event, proposal_category
    ):
        event.auto_confirm_sessions = True
        event.save()
        space = SpaceFactory(event=event)
        session = make_timetable_session(
            proposal_category, status="accepted", participants_limit=10
        )
        start_time = event.start_time
        end_time = start_time + timedelta(hours=1)

        response = panel_client.post(
            self.get_url(event),
            assign_payload(
                session=session, space=space, start=start_time, end=end_time
            ),
        )

        assert_response(response, HTTPStatus.NO_CONTENT)
        assert json.loads(response["HX-Trigger"]) == {"timetableChanged": {}}
        session.refresh_from_db()
        assert session.status == "accepted"
        assert session.schedule_confirmed is True

    def test_assign_past_the_event_end_stretches_the_event(
        self, panel_client, event, proposal_category
    ):
        space = SpaceFactory(event=event)
        session = make_timetable_session(
            proposal_category, status="accepted", participants_limit=10
        )
        start_time = event.end_time + timedelta(hours=1)
        end_time = start_time + timedelta(hours=1)

        response = panel_client.post(
            self.get_url(event),
            assign_payload(
                session=session, space=space, start=start_time, end=end_time
            ),
        )

        assert_response(response, HTTPStatus.NO_CONTENT)
        event.refresh_from_db()
        assert event.end_time == end_time
        assert AgendaItem.objects.get(session=session).start_time == start_time

    def test_assign_before_publication_is_refused_with_a_reason(
        self, panel_client, event, proposal_category
    ):
        space = SpaceFactory(event=event)
        session = make_timetable_session(
            proposal_category, status="accepted", participants_limit=10
        )
        start_time = event.publication_time - timedelta(hours=2)
        end_time = start_time + timedelta(hours=1)

        response = panel_client.post(
            self.get_url(event),
            assign_payload(
                session=session, space=space, start=start_time, end=end_time
            ),
        )

        assert_response(
            response,
            HTTPStatus.UNPROCESSABLE_ENTITY,
            content=(
                b"This is before the event is published. "
                b"Move the publication time in the event settings first."
            ),
        )
        assert not AgendaItem.objects.filter(session=session).exists()

    def test_assign_leaves_unconfirmed_when_auto_confirm_off(
        self, panel_client, sphere
    ):
        event = EventFactory(sphere=sphere, auto_confirm_sessions=False)
        space = SpaceFactory(event=event)
        session = SessionFactory(
            category=ProposalCategoryFactory(event=event),
            status="accepted",
            participants_limit=10,
            min_age=0,
        )
        start_time = event.start_time
        end_time = start_time + timedelta(hours=1)

        response = panel_client.post(
            self.get_url(event),
            assign_payload(
                session=session, space=space, start=start_time, end=end_time
            ),
        )

        assert_response(response, HTTPStatus.NO_CONTENT)
        session.refresh_from_db()
        assert session.schedule_confirmed is False

    @pytest.mark.usefixtures("enrollment_config")
    def test_assign_promotes_waiter(self, panel_client, event, proposal_category):
        space = SpaceFactory(event=event)
        session = make_timetable_session(
            proposal_category, status="accepted", participants_limit=10
        )
        waiter = UserFactory(username="t3waiter", email="t3@example.com")
        participation = SessionParticipation.objects.create(
            session=session, user=waiter, status=SessionParticipationStatus.WAITING
        )
        start_time = event.start_time

        panel_client.post(
            self.get_url(event),
            {
                "session_pk": session.pk,
                "space_pk": space.pk,
                "start_time": start_time.isoformat(),
                "end_time": (start_time + timedelta(hours=1)).isoformat(),
            },
        )

        participation.refresh_from_db()
        assert participation.status == SessionParticipationStatus.CONFIRMED.value
        assert Notification.objects.filter(
            recipient=waiter, kind=NotificationKind.WAITLIST_PROMOTED.value
        ).exists()

    def test_returns_422_for_rejected_session(
        self, panel_client, event, proposal_category
    ):
        space = SpaceFactory(event=event)
        session = make_timetable_session(
            proposal_category, status="rejected", participants_limit=10
        )
        start_time = event.start_time
        end_time = start_time + timedelta(hours=1)

        response = panel_client.post(
            self.get_url(event),
            assign_payload(
                session=session, space=space, start=start_time, end=end_time
            ),
        )

        assert_response(response, HTTPStatus.UNPROCESSABLE_ENTITY)

    def test_reassigns_already_scheduled_session_to_new_slot(
        self, panel_client, event, proposal_category
    ):
        old_space = SpaceFactory(event=event)
        new_space = SpaceFactory(event=event)
        session = make_timetable_session(
            proposal_category, status="accepted", participants_limit=10
        )
        old_start = event.start_time
        old_end = old_start + timedelta(hours=1)
        AgendaItemFactory(
            session=session, space=old_space, start_time=old_start, end_time=old_end
        )
        new_start = old_start + timedelta(hours=2)
        new_end = new_start + timedelta(hours=1)

        response = panel_client.post(
            self.get_url(event),
            {
                "session_pk": session.pk,
                "space_pk": new_space.pk,
                "start_time": new_start.isoformat(),
                "end_time": new_end.isoformat(),
            },
        )

        assert_response(response, HTTPStatus.NO_CONTENT)
        session.refresh_from_db()
        assert session.status == "accepted"
        agenda_item = session.agenda_item
        assert agenda_item.space_id == new_space.pk
        assert agenda_item.start_time == new_start
        assert agenda_item.end_time == new_end

    def test_a_move_needs_a_new_confirmation_and_logs_the_slot_it_left(
        self, panel_client, event, proposal_category
    ):
        event.auto_confirm_sessions = True
        event.save()
        space = SpaceFactory(event=event)
        session = make_timetable_session(proposal_category, status="accepted")
        session.schedule_confirmed = True
        session.save()
        start = event.start_time
        AgendaItemFactory(
            session=session,
            space=space,
            start_time=start,
            end_time=start + timedelta(hours=1),
        )

        response = panel_client.post(
            self.get_url(event),
            assign_payload(
                session=session,
                space=space,
                start=start + timedelta(hours=2),
                end=start + timedelta(hours=3),
            ),
        )

        assert_response(
            response,
            HTTPStatus.NO_CONTENT,
            headers={"HX-Trigger": json.dumps({"timetableChanged": {}})},
        )
        session.refresh_from_db()
        assert session.schedule_confirmed is False
        left, placed = ScheduleChangeLog.objects.filter(session=session).order_by("pk")
        assert (left.action, left.old_start_time) == ("unassign", start)
        assert (placed.action, placed.moved_from_id) == ("assign", left.pk)

    def test_the_placement_a_session_already_has_changes_nothing(
        self, panel_client, event, proposal_category
    ):
        space = SpaceFactory(event=event)
        session = make_timetable_session(proposal_category, status="accepted")
        session.schedule_confirmed = True
        session.save()
        start = event.start_time
        end = start + timedelta(hours=1)
        placed = AgendaItemFactory(
            session=session, space=space, start_time=start, end_time=end
        )

        response = panel_client.post(
            self.get_url(event),
            assign_payload(session=session, space=space, start=start, end=end),
        )

        assert_response(
            response,
            HTTPStatus.NO_CONTENT,
            headers={"HX-Trigger": json.dumps({"timetableChanged": {}})},
        )
        session.refresh_from_db()
        assert session.schedule_confirmed is True
        assert AgendaItem.objects.get(session=session).pk == placed.pk
        assert not ScheduleChangeLog.objects.filter(session=session).exists()

    def test_returns_422_for_session_from_another_event(
        self, panel_client, sphere, event
    ):
        space = SpaceFactory(event=event)
        other_event = EventFactory(sphere=sphere)
        other_session = SessionFactory(
            category=ProposalCategoryFactory(event=other_event),
            status="pending",
            participants_limit=10,
            min_age=0,
        )
        start_time = event.start_time
        end_time = start_time + timedelta(hours=1)

        response = panel_client.post(
            self.get_url(event),
            {
                "session_pk": other_session.pk,
                "space_pk": space.pk,
                "start_time": start_time.isoformat(),
                "end_time": end_time.isoformat(),
            },
        )

        assert_response(response, HTTPStatus.UNPROCESSABLE_ENTITY)
        other_session.refresh_from_db()
        assert other_session.status == "pending"
        assert not AgendaItem.objects.filter(session=other_session).exists()

    def test_returns_422_for_space_from_another_event(
        self, panel_client, sphere, event, proposal_category
    ):
        foreign_space = SpaceFactory(event=EventFactory(sphere=sphere))
        session = make_timetable_session(proposal_category, participants_limit=10)
        start_time = event.start_time
        end_time = start_time + timedelta(hours=1)

        response = panel_client.post(
            self.get_url(event),
            {
                "session_pk": session.pk,
                "space_pk": foreign_space.pk,
                "start_time": start_time.isoformat(),
                "end_time": end_time.isoformat(),
            },
        )

        assert_response(response, HTTPStatus.UNPROCESSABLE_ENTITY)
        session.refresh_from_db()
        assert session.status == "pending"
        assert not AgendaItem.objects.filter(session=session).exists()


class TestTimetableUnassignView:
    """Tests for /panel/event/<slug>/timetable/do/unassign/ POST endpoint."""

    @staticmethod
    def get_url(event):
        return reverse("panel:timetable-unassign", kwargs={"slug": event.slug})

    def test_redirects_anonymous_user_to_login(self, client, event):
        url = self.get_url(event)

        response = client.post(url, {})

        assert_login_required(response, url)

    def test_redirects_on_invalid_event_slug(self, panel_client):
        url = reverse("panel:timetable-unassign", kwargs={"slug": "nonexistent"})

        response = panel_client.post(url, {})

        assert_event_not_found(response)

    def test_returns_422_on_missing_params(self, panel_client, event):
        response = panel_client.post(self.get_url(event), {})

        assert_response(response, HTTPStatus.UNPROCESSABLE_ENTITY)

    def test_unassigns_session_and_returns_204(
        self, panel_client, event, proposal_category
    ):
        space = SpaceFactory(event=event)
        session = make_timetable_session(
            proposal_category, status="accepted", participants_limit=10
        )
        start_time = event.start_time
        end_time = start_time + timedelta(hours=1)
        AgendaItemFactory(
            session=session, space=space, start_time=start_time, end_time=end_time
        )

        response = panel_client.post(self.get_url(event), {"session_pk": session.pk})

        assert_response(response, HTTPStatus.NO_CONTENT)
        assert response.get("HX-Trigger") is not None
        session.refresh_from_db()
        assert session.status == "accepted"
        assert not AgendaItem.objects.filter(session=session).exists()

    def test_returns_422_for_unscheduled_session(
        self, panel_client, event, proposal_category
    ):
        session = make_timetable_session(
            proposal_category, status="accepted", participants_limit=10
        )

        response = panel_client.post(self.get_url(event), {"session_pk": session.pk})

        assert_response(response, HTTPStatus.UNPROCESSABLE_ENTITY)

    def test_returns_422_for_session_from_another_event(
        self, panel_client, sphere, event
    ):
        other_event = EventFactory(sphere=sphere)
        other_space = SpaceFactory(event=other_event)
        other_session = SessionFactory(
            category=ProposalCategoryFactory(event=other_event),
            status="accepted",
            participants_limit=10,
            min_age=0,
        )
        start_time = other_event.start_time
        end_time = start_time + timedelta(hours=1)
        AgendaItemFactory(
            session=other_session,
            space=other_space,
            start_time=start_time,
            end_time=end_time,
        )

        response = panel_client.post(
            self.get_url(event), {"session_pk": other_session.pk}
        )

        assert_response(response, HTTPStatus.UNPROCESSABLE_ENTITY)
        other_session.refresh_from_db()
        assert other_session.status == "accepted"
        assert AgendaItem.objects.filter(session=other_session).exists()
