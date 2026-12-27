import threading
from concurrent.futures import ThreadPoolExecutor
from http import HTTPStatus

import pytest
from django.contrib import messages
from django.db import connection
from django.test import Client
from django.urls import reverse

from ludamus.links.db.django.models import (
    AgendaItem,
    Notification,
    SessionParticipation,
    SessionParticipationStatus,
    Track,
    User,
)
from ludamus.pacts.enrollment import (
    OCCUPYING_PARTICIPATION_STATUSES,
    AnonymousSessionContextDTO,
    EnrollmentWindowSnapshot,
)
from ludamus.pacts.event import EventDTO
from ludamus.pacts.notifications import NotificationKind
from ludamus.pacts.user import UserDTO
from tests.integration.conftest import AgendaItemFactory, EventFactory, SessionFactory
from tests.integration.utils import assert_response


def _anonymous_user_code(user: User) -> str:
    return user.slug.split("_")[1]


def _activate_anonymous_client(client, *, sphere, event, user_code: str) -> None:
    session = client.session
    session["anonymous_enrollment_active"] = True
    session["anonymous_site_id"] = sphere.site.id
    session["anonymous_event_id"] = event.id
    session["anonymous_user_code"] = user_code
    session.save()


def _prepare_anonymous_enrollable_session(enrollment_config) -> None:
    enrollment_config.allow_anonymous_enrollment = True
    enrollment_config.save()


def _expected_session_dto(agenda_item, enrollment_config) -> AnonymousSessionContextDTO:
    session = agenda_item.session
    eligible_windows = [EnrollmentWindowSnapshot.model_validate(enrollment_config)]
    participants_limit = session.participants_limit
    return AnonymousSessionContextDTO(
        session_id=session.id,
        event_id=session.event.id,
        event_slug=session.event.slug,
        has_agenda_item=True,
        is_publicly_scheduled=True,
        participants_limit=participants_limit,
        eligible_windows=eligible_windows,
        allows_anonymous_enrollment=True,
        title=session.title,
        facilitator_name=session.facilitator_name,
        description=session.description,
        min_age=session.min_age,
        enrolled_count=SessionParticipation.objects.filter(
            session=session, status__in=OCCUPYING_PARTICIPATION_STATUSES
        ).count(),
        waiting_count=SessionParticipation.objects.filter(
            session=session, status=SessionParticipationStatus.WAITING
        ).count(),
        effective_participants_limit=participants_limit,
        space_name=agenda_item.space.name,
        start_time=agenda_item.start_time,
        end_time=agenda_item.end_time,
    )


class TestSessionEnrollmentAnonymousPageView:
    URL = "web:chronology:session-enrollment-anonymous"

    def get_url(self, session_id: int, event_slug: str) -> str:
        return reverse(
            self.URL, kwargs={"event_slug": event_slug, "session_id": session_id}
        )

    @pytest.mark.parametrize("method", ("get", "post"))
    def test_authenticated_user(self, authenticated_client, method, session):
        response = getattr(authenticated_client, method)(
            self.get_url(session.id, session.event.slug)
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            url=reverse(
                "web:chronology:session-enrollment",
                kwargs={"event_slug": session.event.slug, "session_id": session.id},
            ),
        )

    @pytest.mark.parametrize("method", ("get", "post"))
    def test_get_not_active(self, client, method, session):
        response = getattr(client, method)(self.get_url(session.id, session.event.slug))

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.ERROR, "Anonymous enrollment is not active.")],
            url=reverse("web:index"),
        )

    @pytest.mark.parametrize("method", ("get", "post"))
    def test_get_different_site(self, agenda_item, client, method):
        session = client.session
        session["anonymous_enrollment_active"] = True
        session["anonymous_site_id"] = agenda_item.session.event.sphere.site_id + 1000
        session.save()

        response = getattr(client, method)(
            self.get_url(agenda_item.session.id, agenda_item.session.event.slug)
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(
                messages.ERROR,
                "Anonymous enrollment session is not valid for this site.",
            )],
            url=reverse("web:index"),
        )

    @pytest.mark.parametrize("method", ("get", "post"))
    def test_get_session_doesnt_exist(self, client, method, sphere, event):
        session = client.session
        session["anonymous_enrollment_active"] = True
        session["anonymous_site_id"] = sphere.site.id
        session.save()

        response = getattr(client, method)(self.get_url(789, event.slug))

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.ERROR, "Session not found.")],
            url=reverse("web:index"),
        )

    @pytest.mark.parametrize("method", ("get", "post"))
    def test_get_private_track_session_not_found(
        self, agenda_item, client, method, sphere
    ):
        # Anonymous enrollment must fail closed the same way a nonexistent
        # session does: numeric session ids are enumerable, so a private
        # track can't stay backstage if this leaked a different error.
        session = client.session
        session["anonymous_enrollment_active"] = True
        session["anonymous_site_id"] = sphere.site.id
        session.save()
        agenda_item.session.tracks.add(
            Track.objects.create(
                event=agenda_item.session.event,
                name="Backstage",
                slug="backstage",
                is_public=False,
            )
        )

        response = getattr(client, method)(
            self.get_url(agenda_item.session.id, agenda_item.session.event.slug)
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.ERROR, "Session not found.")],
            url=reverse("web:index"),
        )

    @pytest.mark.parametrize("method", ("get", "post"))
    def test_get_no_anonymous_user_id(
        self, agenda_item, client, method, sphere, enrollment_config
    ):
        _prepare_anonymous_enrollable_session(enrollment_config)
        session = client.session
        session["anonymous_enrollment_active"] = True
        session["anonymous_site_id"] = sphere.site.id
        session["anonymous_event_id"] = enrollment_config.event.id
        session.save()

        response = getattr(client, method)(
            self.get_url(agenda_item.session.id, agenda_item.session.event.slug)
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.ERROR, "Anonymous session expired.")],
            url=reverse("web:index"),
        )

    @pytest.mark.parametrize("method", ("get", "post"))
    def test_get_anonymous_user_doesnt_exist(
        self, agenda_item, client, method, sphere, enrollment_config
    ):
        _prepare_anonymous_enrollable_session(enrollment_config)
        session = client.session
        session["anonymous_enrollment_active"] = True
        session["anonymous_site_id"] = sphere.site.id
        session["anonymous_event_id"] = enrollment_config.event.id
        session["anonymous_user_code"] = "789"
        session.save()

        response = getattr(client, method)(
            self.get_url(agenda_item.session.id, agenda_item.session.event.slug)
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.ERROR, "Anonymous user not found.")],
            url=reverse("web:index"),
        )

    def test_get_ok(
        self, agenda_item, anonymous_user_factory, client, sphere, enrollment_config
    ):
        user = anonymous_user_factory()
        _prepare_anonymous_enrollable_session(enrollment_config)
        _activate_anonymous_client(
            client,
            sphere=sphere,
            event=enrollment_config.event,
            user_code=_anonymous_user_code(user),
        )

        response = client.get(
            self.get_url(agenda_item.session.id, agenda_item.session.event.slug)
        )

        assert_response(
            response,
            HTTPStatus.OK,
            context_data={
                "session": _expected_session_dto(agenda_item, enrollment_config),
                "event": EventDTO.model_validate(enrollment_config.event),
                "event_slug": agenda_item.session.event.slug,
                "user_name": UserDTO.model_validate(user).full_name,
                "anonymous_code": user.slug.removeprefix("code_"),
                "needs_user_data": True,
                "enrollment_status": None,
                "is_enrolled": False,
            },
            template_name="event/anonymous_enroll.html",
        )

    def test_get_shows_already_enrolled_waiting(
        self, agenda_item, anonymous_user_factory, client, sphere, enrollment_config
    ):
        user = anonymous_user_factory()
        _prepare_anonymous_enrollable_session(enrollment_config)
        _activate_anonymous_client(
            client,
            sphere=sphere,
            event=enrollment_config.event,
            user_code=_anonymous_user_code(user),
        )
        SessionParticipation.objects.create(
            session=agenda_item.session,
            user=user,
            status=SessionParticipationStatus.WAITING,
        )

        response = client.get(
            self.get_url(agenda_item.session.id, agenda_item.session.event.slug)
        )

        assert_response(
            response,
            HTTPStatus.OK,
            context_data={
                "session": _expected_session_dto(agenda_item, enrollment_config),
                "event": EventDTO.model_validate(enrollment_config.event),
                "event_slug": agenda_item.session.event.slug,
                "user_name": UserDTO.model_validate(user).full_name,
                "anonymous_code": user.slug.removeprefix("code_"),
                "needs_user_data": True,
                "enrollment_status": SessionParticipationStatus.WAITING,
                "is_enrolled": True,
            },
            template_name="event/anonymous_enroll.html",
        )

    @pytest.mark.usefixtures("enrollment_config")
    def test_get_not_enrollable_without_existing_enrollment(
        self, agenda_item, anonymous_user_factory, client, sphere, enrollment_config
    ):
        user = anonymous_user_factory()
        _activate_anonymous_client(
            client,
            sphere=sphere,
            event=enrollment_config.event,
            user_code=_anonymous_user_code(user),
        )

        response = client.get(
            self.get_url(agenda_item.session.id, agenda_item.session.event.slug)
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[
                (messages.ERROR, "Anonymous enrollment for this session is closed.")
            ],
            url=reverse(
                "web:chronology:event", kwargs={"slug": agenda_item.space.event.slug}
            ),
        )

    def test_post_missing_name(
        self, agenda_item, anonymous_user_factory, client, sphere, enrollment_config
    ):
        user = anonymous_user_factory()
        _prepare_anonymous_enrollable_session(enrollment_config)
        _activate_anonymous_client(
            client,
            sphere=sphere,
            event=enrollment_config.event,
            user_code=_anonymous_user_code(user),
        )

        response = client.post(
            self.get_url(agenda_item.session.id, agenda_item.session.event.slug),
            data={},
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.ERROR, "Name is required.")],
            url=reverse(
                "web:chronology:session-enrollment-anonymous",
                kwargs={
                    "event_slug": agenda_item.session.event.slug,
                    "session_id": agenda_item.session.id,
                },
            ),
        )

    def test_post_user_saved(
        self, agenda_item, anonymous_user_factory, client, sphere, enrollment_config
    ):
        session = agenda_item.session
        session.min_age = 12
        session.save()
        user = anonymous_user_factory()
        _prepare_anonymous_enrollable_session(enrollment_config)
        _activate_anonymous_client(
            client,
            sphere=sphere,
            event=enrollment_config.event,
            user_code=_anonymous_user_code(user),
        )
        name = "johny"

        response = client.post(
            self.get_url(agenda_item.session.id, agenda_item.session.event.slug),
            data={"name": name},
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(
                messages.SUCCESS,
                f"Successfully enrolled in session: {agenda_item.session.title}",
            )],
            url=reverse(
                "web:chronology:event", kwargs={"slug": agenda_item.space.event.slug}
            ),
        )
        user = User.objects.get(id=user.id)
        assert user.name == name
        assert SessionParticipation.objects.get(
            session=agenda_item.session,
            user=user,
            status=SessionParticipationStatus.CONFIRMED,
        )

    def test_post_cancel_error(
        self, agenda_item, anonymous_user_factory, client, sphere, enrollment_config
    ):
        session = agenda_item.session
        session.min_age = 12
        session.save()
        user = anonymous_user_factory()
        _prepare_anonymous_enrollable_session(enrollment_config)
        _activate_anonymous_client(
            client,
            sphere=sphere,
            event=enrollment_config.event,
            user_code=_anonymous_user_code(user),
        )
        name = "johny"

        response = client.post(
            self.get_url(agenda_item.session.id, agenda_item.session.event.slug),
            data={"name": name, "action": "cancel"},
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.WARNING, "No enrollment found to cancel.")],
            url=reverse(
                "web:chronology:event", kwargs={"slug": agenda_item.space.event.slug}
            ),
        )
        user = User.objects.get(id=user.id)
        assert user.name == name

    @pytest.mark.usefixtures("enrollment_config")
    def test_post_cancel_promote(
        self, agenda_item, anonymous_user_factory, client, sphere, enrollment_config
    ):
        session = agenda_item.session
        session.min_age = 12
        session.save()
        confirmed_user = anonymous_user_factory()
        waiting_user = anonymous_user_factory()
        _prepare_anonymous_enrollable_session(enrollment_config)
        SessionParticipation.objects.create(
            session=session,
            user=confirmed_user,
            status=SessionParticipationStatus.CONFIRMED,
        )
        SessionParticipation.objects.create(
            session=session,
            user=waiting_user,
            status=SessionParticipationStatus.WAITING,
        )
        _activate_anonymous_client(
            client,
            sphere=sphere,
            event=enrollment_config.event,
            user_code=_anonymous_user_code(confirmed_user),
        )

        response = client.post(
            self.get_url(session.id, session.event.slug),
            data={"name": "confirmed", "action": "cancel"},
        )

        # The promotee is notified directly now; the canceller only sees their
        # own cancellation (no "stolen" promotion message).
        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(
                messages.SUCCESS,
                (f"Successfully cancelled enrollment in session: {session.title}"),
            )],
            url=reverse(
                "web:chronology:event", kwargs={"slug": agenda_item.space.event.slug}
            ),
        )
        assert not SessionParticipation.objects.filter(
            user=confirmed_user, session=session
        ).exists()
        assert SessionParticipation.objects.filter(
            user=waiting_user,
            session=session,
            status=SessionParticipationStatus.CONFIRMED,
        ).exists()
        assert Notification.objects.filter(
            recipient=waiting_user, kind=NotificationKind.WAITLIST_PROMOTED.value
        ).exists()

    @pytest.mark.postgres
    @pytest.mark.django_db(transaction=True)
    def test_concurrent_anonymous_enroll_does_not_overbook_capacity(
        self, agenda_item, anonymous_user_factory, sphere, enrollment_config
    ):
        session = agenda_item.session
        session.min_age = 12
        session.participants_limit = 1
        session.save()
        _prepare_anonymous_enrollable_session(enrollment_config)

        contenders = []
        for index in range(2):
            user = anonymous_user_factory()
            client = Client()
            _activate_anonymous_client(
                client,
                sphere=sphere,
                event=enrollment_config.event,
                user_code=_anonymous_user_code(user),
            )
            contenders.append((client, user, f"contender{index}"))

        url = self.get_url(session.pk, session.event.slug)
        barrier = threading.Barrier(len(contenders))

        def enroll(client, name):
            barrier.wait()
            try:
                return client.post(url, data={"name": name})
            finally:
                connection.close()

        with ThreadPoolExecutor(max_workers=len(contenders)) as pool:
            futures = [
                pool.submit(enroll, client, name) for client, _user, name in contenders
            ]
            for future in futures:
                future.result()

        confirmed = SessionParticipation.objects.filter(
            session_id=session.pk, status=SessionParticipationStatus.CONFIRMED
        ).count()
        assert confirmed == 1

    def test_post_cancel_success(
        self, agenda_item, anonymous_user_factory, client, sphere, enrollment_config
    ):
        session = agenda_item.session
        session.min_age = 12
        session.save()
        user = anonymous_user_factory()
        _prepare_anonymous_enrollable_session(enrollment_config)
        _activate_anonymous_client(
            client,
            sphere=sphere,
            event=enrollment_config.event,
            user_code=_anonymous_user_code(user),
        )
        SessionParticipation.objects.create(
            session=agenda_item.session,
            user=user,
            status=SessionParticipationStatus.CONFIRMED,
        )
        name = "johny"

        response = client.post(
            self.get_url(agenda_item.session.id, agenda_item.session.event.slug),
            data={"name": name, "action": "cancel"},
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(
                messages.SUCCESS,
                (
                    "Successfully cancelled enrollment in session: "
                    f"{agenda_item.session.title}"
                ),
            )],
            url=reverse(
                "web:chronology:event", kwargs={"slug": agenda_item.space.event.slug}
            ),
        )
        user = User.objects.get(id=user.id)
        assert user.name == name
        assert not SessionParticipation.objects.all().exists()

    def test_post_cancel_on_a_track_made_private(
        self, agenda_item, anonymous_user_factory, client, sphere, enrollment_config
    ):
        user = anonymous_user_factory()
        _prepare_anonymous_enrollable_session(enrollment_config)
        _activate_anonymous_client(
            client,
            sphere=sphere,
            event=enrollment_config.event,
            user_code=_anonymous_user_code(user),
        )
        agenda_item.session.tracks.add(
            Track.objects.create(
                event=agenda_item.session.event,
                name="Backstage",
                slug="backstage",
                is_public=False,
            )
        )
        SessionParticipation.objects.create(
            session=agenda_item.session,
            user=user,
            status=SessionParticipationStatus.CONFIRMED,
        )

        response = client.post(
            self.get_url(agenda_item.session.id, agenda_item.session.event.slug),
            data={"name": "johny", "action": "cancel"},
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(
                messages.SUCCESS,
                (
                    "Successfully cancelled enrollment in session: "
                    f"{agenda_item.session.title}"
                ),
            )],
            url=reverse(
                "web:chronology:event", kwargs={"slug": agenda_item.space.event.slug}
            ),
        )
        assert not SessionParticipation.objects.all().exists()

    def test_post_cancel_without_name_preserves_display_name(
        self, agenda_item, anonymous_user_factory, client, sphere, enrollment_config
    ):
        session = agenda_item.session
        session.min_age = 12
        session.save()
        user = anonymous_user_factory(name="johny")
        _prepare_anonymous_enrollable_session(enrollment_config)
        _activate_anonymous_client(
            client,
            sphere=sphere,
            event=enrollment_config.event,
            user_code=_anonymous_user_code(user),
        )
        SessionParticipation.objects.create(
            session=agenda_item.session,
            user=user,
            status=SessionParticipationStatus.CONFIRMED,
        )

        response = client.post(
            self.get_url(agenda_item.session.id, agenda_item.session.event.slug),
            data={"action": "cancel"},
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(
                messages.SUCCESS,
                (
                    "Successfully cancelled enrollment in session: "
                    f"{agenda_item.session.title}"
                ),
            )],
            url=reverse(
                "web:chronology:event", kwargs={"slug": agenda_item.space.event.slug}
            ),
        )
        user = User.objects.get(id=user.id)
        assert user.name == "johny"
        assert not SessionParticipation.objects.all().exists()

    def test_post_cancel_waiting_does_not_free_seat(
        self, agenda_item, anonymous_user_factory, client, sphere, enrollment_config
    ):
        session = agenda_item.session
        user = anonymous_user_factory()
        _prepare_anonymous_enrollable_session(enrollment_config)
        _activate_anonymous_client(
            client,
            sphere=sphere,
            event=enrollment_config.event,
            user_code=_anonymous_user_code(user),
        )
        SessionParticipation.objects.create(
            session=session, user=user, status=SessionParticipationStatus.WAITING
        )

        response = client.post(
            self.get_url(session.id, session.event.slug),
            data={"name": "johny", "action": "cancel"},
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(
                messages.SUCCESS,
                f"Successfully cancelled enrollment in session: {session.title}",
            )],
            url=reverse(
                "web:chronology:event", kwargs={"slug": agenda_item.space.event.slug}
            ),
        )
        assert not SessionParticipation.objects.filter(
            session=session, user=user
        ).exists()

    def test_post_cancel_when_enrollment_inactive(
        self,
        agenda_item,
        anonymous_user_factory,
        client,
        sphere,
        event,
        faker,
        time_zone,
    ):
        enrollment_config = event.enrollment_configs.create(
            start_time=faker.date_time_between("-10d", "-5d", tzinfo=time_zone),
            end_time=faker.date_time_between("-4d", "-1d", tzinfo=time_zone),
            allow_anonymous_enrollment=True,
        )
        session = agenda_item.session
        user = anonymous_user_factory()
        _activate_anonymous_client(
            client,
            sphere=sphere,
            event=enrollment_config.event,
            user_code=_anonymous_user_code(user),
        )
        SessionParticipation.objects.create(
            session=session, user=user, status=SessionParticipationStatus.CONFIRMED
        )
        name = "johny"

        response = client.post(
            self.get_url(session.id, session.event.slug),
            data={"name": name, "action": "cancel"},
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(
                messages.SUCCESS,
                (f"Successfully cancelled enrollment in session: {session.title}"),
            )],
            url=reverse(
                "web:chronology:event", kwargs={"slug": agenda_item.space.event.slug}
            ),
        )
        assert not SessionParticipation.objects.filter(
            session=session, user=user
        ).exists()

    def test_post_conflict(
        self, agenda_item, anonymous_user_factory, client, sphere, enrollment_config
    ):
        session = agenda_item.session
        session.min_age = 12
        session.save()
        user = anonymous_user_factory()
        _prepare_anonymous_enrollable_session(enrollment_config)
        _activate_anonymous_client(
            client,
            sphere=sphere,
            event=enrollment_config.event,
            user_code=_anonymous_user_code(user),
        )
        session2 = SessionFactory(event=agenda_item.session.event)
        AgendaItemFactory(
            session=session2,
            start_time=agenda_item.start_time,
            end_time=agenda_item.end_time,
            space__event=agenda_item.space.event,
        )
        SessionParticipation.objects.create(
            session=session2, user=user, status=SessionParticipationStatus.CONFIRMED
        )
        name = "johny"

        response = client.post(
            self.get_url(agenda_item.session.id, agenda_item.session.event.slug),
            data={"name": name},
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(
                messages.ERROR,
                (
                    "Cannot enroll: You are already enrolled in another session "
                    "that conflicts with this time slot."
                ),
            )],
            url=reverse(
                "web:chronology:session-enrollment-anonymous",
                kwargs={
                    "event_slug": agenda_item.session.event.slug,
                    "session_id": agenda_item.session.id,
                },
            ),
        )
        user = User.objects.get(id=user.id)
        assert user.name == name

    def test_post_session_full(
        self, agenda_item, anonymous_user_factory, client, sphere, enrollment_config
    ):
        session = agenda_item.session
        session.min_age = 12
        session.participants_limit = 1
        session.save()
        filler_user = anonymous_user_factory()
        SessionParticipation.objects.create(
            session=session,
            user=filler_user,
            status=SessionParticipationStatus.CONFIRMED,
        )
        user = anonymous_user_factory()
        _prepare_anonymous_enrollable_session(enrollment_config)
        _activate_anonymous_client(
            client,
            sphere=sphere,
            event=enrollment_config.event,
            user_code=_anonymous_user_code(user),
        )
        name = "johny"

        response = client.post(
            self.get_url(agenda_item.session.id, agenda_item.session.event.slug),
            data={"name": name},
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(
                messages.SUCCESS,
                (
                    "Session is full. You have been added to the waiting list "
                    f"for: {agenda_item.session.title}"
                ),
            )],
            url=reverse(
                "web:chronology:event", kwargs={"slug": agenda_item.space.event.slug}
            ),
        )
        user = User.objects.get(id=user.id)
        assert user.name == name

    def test_post_update_waiting(
        self, agenda_item, anonymous_user_factory, client, sphere, enrollment_config
    ):
        session = agenda_item.session
        session.min_age = 12
        session.save()
        user = anonymous_user_factory()
        _prepare_anonymous_enrollable_session(enrollment_config)
        _activate_anonymous_client(
            client,
            sphere=sphere,
            event=enrollment_config.event,
            user_code=_anonymous_user_code(user),
        )
        SessionParticipation.objects.create(
            session=agenda_item.session,
            user=user,
            status=SessionParticipationStatus.WAITING,
        )
        name = "johny"

        response = client.post(
            self.get_url(agenda_item.session.id, agenda_item.session.event.slug),
            data={"name": name},
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(
                messages.SUCCESS,
                f"Successfully enrolled in session: {agenda_item.session.title}",
            )],
            url=reverse(
                "web:chronology:event", kwargs={"slug": agenda_item.space.event.slug}
            ),
        )
        user = User.objects.get(id=user.id)
        assert user.name == name
        assert SessionParticipation.objects.get(
            session=agenda_item.session,
            user=user,
            status=SessionParticipationStatus.CONFIRMED,
        )

    @pytest.mark.parametrize("method", ("get", "post"))
    def test_rejects_session_from_other_event(
        self,
        agenda_item,
        anonymous_user_factory,
        client,
        method,
        sphere,
        enrollment_config,
    ):
        user = anonymous_user_factory()
        other_event = EventFactory(sphere=sphere)
        _prepare_anonymous_enrollable_session(enrollment_config)
        _activate_anonymous_client(
            client,
            sphere=sphere,
            event=other_event,
            user_code=_anonymous_user_code(user),
        )

        response = getattr(client, method)(
            self.get_url(agenda_item.session.id, agenda_item.session.event.slug)
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(
                messages.ERROR,
                "Anonymous enrollment is not available for this session.",
            )],
            url=reverse("web:chronology:event", kwargs={"slug": other_event.slug}),
        )
        assert not SessionParticipation.objects.filter(
            session=agenda_item.session, user=user
        ).exists()

    @pytest.mark.parametrize("method", ("get", "post"))
    def test_rejects_unscheduled_session(
        self,
        pending_session,
        anonymous_user_factory,
        client,
        method,
        sphere,
        enrollment_config,
    ):
        user = anonymous_user_factory()
        enrollment_config.allow_anonymous_enrollment = True
        enrollment_config.save()
        _activate_anonymous_client(
            client,
            sphere=sphere,
            event=enrollment_config.event,
            user_code=_anonymous_user_code(user),
        )

        response = getattr(client, method)(
            self.get_url(pending_session.id, pending_session.event.slug)
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(
                messages.ERROR,
                "No enrollment configuration is available for this session.",
            )],
            url=reverse(
                "web:chronology:event", kwargs={"slug": enrollment_config.event.slug}
            ),
        )

    @pytest.mark.parametrize("method", ("get", "post"))
    def test_rejects_session_when_event_disallows_anonymous(
        self,
        agenda_item,
        anonymous_user_factory,
        client,
        method,
        sphere,
        enrollment_config,
    ):
        user = anonymous_user_factory()
        _activate_anonymous_client(
            client,
            sphere=sphere,
            event=enrollment_config.event,
            user_code=_anonymous_user_code(user),
        )

        response = getattr(client, method)(
            self.get_url(agenda_item.session.id, agenda_item.session.event.slug)
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[
                (messages.ERROR, "Anonymous enrollment for this session is closed.")
            ],
            url=reverse(
                "web:chronology:event", kwargs={"slug": enrollment_config.event.slug}
            ),
        )
        assert not SessionParticipation.objects.filter(
            session=agenda_item.session, user=user
        ).exists()

    @pytest.mark.parametrize("method", ("get", "post"))
    def test_unscheduled_session_redirects_to_index_when_event_missing(
        self, pending_session, anonymous_user_factory, client, method, sphere
    ):
        user = anonymous_user_factory()
        django_session = client.session
        django_session["anonymous_enrollment_active"] = True
        django_session["anonymous_site_id"] = sphere.site.id
        django_session["anonymous_event_id"] = 9_999_999
        django_session["anonymous_user_code"] = _anonymous_user_code(user)
        django_session.save()

        response = getattr(client, method)(
            self.get_url(pending_session.id, pending_session.event.slug)
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(
                messages.ERROR,
                "Anonymous enrollment is not available for this session.",
            )],
            url="/",
        )

    @pytest.mark.parametrize("method", ("get", "post"))
    def test_redirects_to_index_when_activated_event_unset(
        self, agenda_item, anonymous_user_factory, client, method, sphere
    ):
        user = anonymous_user_factory()
        django_session = client.session
        django_session["anonymous_enrollment_active"] = True
        django_session["anonymous_site_id"] = sphere.site.id
        django_session["anonymous_user_code"] = _anonymous_user_code(user)
        django_session.save()

        response = getattr(client, method)(
            self.get_url(agenda_item.session.id, agenda_item.session.event.slug)
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(
                messages.ERROR,
                "Anonymous enrollment is not available for this session.",
            )],
            url="/",
        )

    @pytest.mark.parametrize("method", ("get", "post"))
    def test_unscheduled_session_with_limit_to_end_time_config(
        self,
        pending_session,
        anonymous_user_factory,
        client,
        method,
        sphere,
        enrollment_config,
    ):
        user = anonymous_user_factory()
        _prepare_anonymous_enrollable_session(enrollment_config)
        enrollment_config.limit_to_end_time = True
        enrollment_config.save()
        _activate_anonymous_client(
            client,
            sphere=sphere,
            event=enrollment_config.event,
            user_code=_anonymous_user_code(user),
        )

        response = getattr(client, method)(
            self.get_url(pending_session.id, pending_session.event.slug)
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(
                messages.ERROR,
                "No enrollment configuration is available for this session.",
            )],
            url=reverse(
                "web:chronology:event", kwargs={"slug": enrollment_config.event.slug}
            ),
        )

    def test_post_cancel_after_agenda_item_removed(
        self, agenda_item, anonymous_user_factory, client, sphere, enrollment_config
    ):
        session = agenda_item.session
        user = anonymous_user_factory()
        _prepare_anonymous_enrollable_session(enrollment_config)
        enrollment_config.limit_to_end_time = True
        enrollment_config.save()
        SessionParticipation.objects.create(
            session=session, user=user, status=SessionParticipationStatus.CONFIRMED
        )
        _activate_anonymous_client(
            client,
            sphere=sphere,
            event=enrollment_config.event,
            user_code=_anonymous_user_code(user),
        )
        AgendaItem.objects.filter(session_id=session.pk).delete()

        response = client.post(
            self.get_url(session.id, session.event.slug),
            data={"name": "johny", "action": "cancel"},
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(
                messages.SUCCESS,
                (f"Successfully cancelled enrollment in session: {session.title}"),
            )],
            url=reverse("web:chronology:event", kwargs={"slug": session.event.slug}),
        )
        assert not SessionParticipation.objects.filter(
            session=session, user=user
        ).exists()
