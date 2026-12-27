from datetime import timedelta

import pytest

from ludamus.inits.services import Services
from ludamus.links.db.django.models import AgendaItem, ScheduleChangeLog
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.timetable import SessionPlacement
from tests.integration.conftest import EventFactory, SpaceFactory
from tests.integration.web.panel.helpers import make_timetable_session


@pytest.mark.django_db
def test_an_acceptance_naming_another_event_places_nothing(
    sphere, event, proposal_category, active_user
):
    session = make_timetable_session(proposal_category)
    other_event = EventFactory(sphere=sphere)

    with pytest.raises(NotFoundError):
        Services().session_placement.accept_session(
            session_pk=session.pk,
            placement=SessionPlacement(
                space_pk=None,
                start_time=event.start_time,
                end_time=event.start_time + timedelta(hours=1),
            ),
            event_pk=other_event.pk,
            user_pk=active_user.pk,
        )

    session.refresh_from_db()
    assert session.status == "pending"
    assert not AgendaItem.objects.filter(session=session).exists()
    assert not ScheduleChangeLog.objects.filter(session=session).exists()


@pytest.mark.django_db
def test_an_acceptance_naming_another_events_room_places_nothing(
    sphere, event, proposal_category, active_user
):
    session = make_timetable_session(proposal_category)
    foreign_room = SpaceFactory(event=EventFactory(sphere=sphere))

    with pytest.raises(NotFoundError):
        Services().session_placement.accept_session(
            session_pk=session.pk,
            placement=SessionPlacement(
                space_pk=foreign_room.pk,
                start_time=event.start_time,
                end_time=event.start_time + timedelta(hours=1),
            ),
            event_pk=event.pk,
            user_pk=active_user.pk,
        )

    session.refresh_from_db()
    assert session.status == "pending"
    assert not AgendaItem.objects.filter(session=session).exists()
    assert not ScheduleChangeLog.objects.filter(session=session).exists()
