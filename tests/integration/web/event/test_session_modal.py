from dataclasses import replace
from datetime import UTC, datetime, timedelta
from http import HTTPStatus

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.urls import reverse

from ludamus.gates.web.django.entities import UserInfo
from ludamus.gates.web.django.event.enroll_presentation import EnrollActions, SeatBadge
from ludamus.gates.web.django.event.event_presentation import (
    ParticipationInfo,
    SessionData,
)
from ludamus.inits.services import Services
from ludamus.links.db.django.models import (
    EnrollmentConfig,
    EventMap,
    EventMapPage,
    Facilitator,
    Guild,
    GuildMembership,
    SessionBookmark,
    SessionField,
    SessionFieldValue,
    SessionParticipation,
    SessionParticipationStatus,
    Track,
    UserEnrollmentConfig,
)
from ludamus.links.db.django.repositories.event import location_data
from ludamus.pacts.event import EventDTO
from ludamus.pacts.fields import SessionFieldValueDTO
from ludamus.pacts.guild import GuildMarkDTO
from ludamus.pacts.sessions import SessionDTO
from ludamus.pacts.timetable import AgendaItemDTO
from ludamus.pacts.user import UserDTO
from tests.integration.conftest import (
    PNG_BYTES,
    AgendaItemFactory,
    EventFactory,
    SessionFactory,
    UserFactory,
)
from tests.integration.utils import assert_response, assert_response_404
from tests.integration.web.event.helpers import make_half_full_session

_TEMPLATE = "event/parts/session-modal.html"

# Where "Enroll others…" sends a host with nobody set up to bring yet.
_CREATE_PARTY_URL = "/crowd/profile/parties/?new-party=1"
_ENROLL = EnrollActions(
    submit_value="enroll",
    submit_label="Enroll",
    submit_icon="user-plus",
    group_label="Enroll with others…",
)
_CANCEL = EnrollActions(
    submit_value="cancel",
    submit_label="Cancel",
    submit_icon="x-mark",
    badge=SeatBadge(
        text_class="text-success-text", label="You're enrolled", icon="check-circle"
    ),
    group_label="Enroll with others…",
)
_LEAVE = EnrollActions(
    submit_value="cancel",
    submit_label="Leave",
    submit_icon="x-mark",
    badge=SeatBadge(
        text_class="text-warning-text", label="On the waiting list", icon="clock"
    ),
    group_label="Enroll with others…",
)
_CLOSED_GROUP_LABEL = "Manage the seats you booked for others…"
_CLOSED_GROUP_ONLY = EnrollActions(
    submit_value="", submit_label="", submit_icon="", group_label=_CLOSED_GROUP_LABEL
)
_CLOSED_CANCEL = replace(
    _CANCEL,
    confirm=(
        "Enrollment is closed — once you give up your seat you cannot take it "
        "back. Cancel anyway?"
    ),
    group_label=_CLOSED_GROUP_LABEL,
)
_CLOSED_LEAVE = replace(
    _LEAVE,
    confirm=(
        "Enrollment is closed — once you leave the waiting list you cannot "
        "rejoin it. Leave anyway?"
    ),
    group_label=_CLOSED_GROUP_LABEL,
)


def _url(event, session_id):
    return reverse(
        "web:chronology:session-modal",
        kwargs={"event_slug": event.slug, "session_id": session_id},
    )


def _activate_anonymous(client, *, sphere, event, code, settings, site_id=None):
    session = client.session
    session["anonymous_enrollment_active"] = True
    session["anonymous_site_id"] = sphere.site.id if site_id is None else site_id
    session["anonymous_event_id"] = event.id
    session["anonymous_user_code"] = code
    session.save()
    client.cookies[settings.SESSION_COOKIE_NAME] = session.session_key


def _user_info(user):
    return UserInfo.from_user_dto(UserDTO.model_validate(user))


def _participation(participation, *, is_shadowbanned=False):
    return ParticipationInfo(
        user=_user_info(participation.user),
        status=participation.status,
        creation_time=participation.creation_time,
        is_shadowbanned=is_shadowbanned,
    )


def _expected_session_data(
    *, agenda_item, session, presenter=None, presenter_info=None, **overrides
):
    space = agenda_item.space
    if presenter_info is None:
        presenter_info = _user_info(presenter)
    base = SessionData(
        agenda_item=AgendaItemDTO.model_validate(agenda_item),
        is_enrollment_available=False,
        presenter=presenter_info,
        session=SessionDTO.model_validate(session),
        is_full=False,
        effective_participants_limit=10,
        enrolled_count=0,
        session_participations=[],
        loc=location_data(space),
        can_edit=False,
        user_enrolled=False,
        user_waiting=False,
        field_values=[],
        waiting_count=0,
        is_ongoing=False,
        is_ended=False,
    )
    return replace(base, **overrides)


class TestSessionModalComponentView:
    def test_offered_seats_count_toward_capacity(self, client, sphere):
        event = EventFactory(sphere=sphere)
        session, seats = make_half_full_session(event)

        response = client.get(_url(event, session.pk))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=_TEMPLATE,
            context_data={
                # The offered seat sits in the roster and occupies capacity,
                # so both seats are gone.
                "data": _expected_session_data(
                    agenda_item=session.agenda_item,
                    session=session,
                    presenter=session.presenter,
                    effective_participants_limit=session.participants_limit,
                    enrolled_count=session.participants_limit,
                    is_full=True,
                    session_participations=[_participation(seat) for seat in seats],
                ),
                "event": EventDTO.model_validate(event),
                "event_banned": False,
                "enroll_actions": None,
                "enroll_opens_at": None,
                "hosting": False,
                "host_enroll_url": None,
                "map_pk": None,
            },
        )

    def test_renders_modal_for_scheduled_session(
        self, active_user, agenda_item, client, event
    ):
        session = agenda_item.session

        response = client.get(_url(event, session.pk))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="event/parts/session-modal.html",
            context_data={
                "data": _expected_session_data(
                    agenda_item=agenda_item, session=session, presenter=active_user
                ),
                "event": EventDTO.model_validate(event),
                "event_banned": False,
                "enroll_actions": None,
                "enroll_opens_at": None,
                "hosting": False,
                "host_enroll_url": None,
                "map_pk": None,
            },
            contains=[session.title, f'id="session-{session.pk}"'],
        )

    def test_links_the_map_the_room_is_drawn_on(
        self, active_user, agenda_item, client, event
    ):
        session = agenda_item.session
        event_map = EventMap.objects.create(event=event, name="Ground floor")
        EventMapPage.objects.create(
            event_map=event_map,
            image=SimpleUploadedFile("plan.png", PNG_BYTES, content_type="image/png"),
        )
        event_map.spaces.set([agenda_item.space])

        response = client.get(_url(event, session.pk))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=_TEMPLATE,
            context_data={
                "data": _expected_session_data(
                    agenda_item=agenda_item, session=session, presenter=active_user
                ),
                "event": EventDTO.model_validate(event),
                "event_banned": False,
                "enroll_actions": None,
                "enroll_opens_at": None,
                "hosting": False,
                "host_enroll_url": None,
                "map_pk": event_map.pk,
            },
        )

    def test_unpublished_event_404_for_non_manager(self, agenda_item, client, event):
        event.publication_time = event.start_time
        event.save()

        response = client.get(_url(event, agenda_item.session.pk))

        assert_response_404(response)

    def test_unpublished_event_404_for_authenticated_non_manager(
        self, agenda_item, authenticated_client, event
    ):
        event.publication_time = event.start_time
        event.save()

        response = authenticated_client.get(_url(event, agenda_item.session.pk))

        assert_response_404(response)

    def test_unpublished_event_ok_for_manager_and_superuser(
        self, authenticated_client, panel_access_user, agenda_item, event
    ):
        event.publication_time = event.start_time
        event.save()

        response = authenticated_client.get(_url(event, agenda_item.session.pk))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="event/parts/session-modal.html",
            context_data={
                "data": _expected_session_data(
                    agenda_item=agenda_item,
                    session=agenda_item.session,
                    presenter=panel_access_user,
                    can_edit=True,
                ),
                "event": EventDTO.model_validate(event),
                "event_banned": False,
                "enroll_actions": None,
                "enroll_opens_at": None,
                "hosting": True,
                "host_enroll_url": None,
                "map_pk": None,
            },
            contains=f'id="session-{agenda_item.session.pk}"',
        )

    def test_unscheduled_session_404(self, client, event, session):
        response = client.get(_url(event, session.pk))

        assert_response_404(response)

    @pytest.mark.parametrize("public_too", (True, False))
    def test_private_track_session_404(self, agenda_item, client, event, public_too):
        session = agenda_item.session
        if public_too:
            session.tracks.add(
                Track.objects.create(
                    event=event, name="Main Hall", slug="main", is_public=True
                )
            )
        session.tracks.add(
            Track.objects.create(
                event=event, name="Backstage", slug="backstage", is_public=False
            )
        )

        response = client.get(_url(event, session.pk))

        assert_response_404(response)

    def test_missing_event_404(self, client, agenda_item):
        url = reverse(
            "web:chronology:session-modal",
            kwargs={
                "event_slug": "does-not-exist",
                "session_id": agenda_item.session.pk,
            },
        )

        response = client.get(url)

        assert_response_404(response)

    @pytest.mark.usefixtures("agenda_item")
    def test_wrong_event_404(self, client, event, session, faker):
        other_event = EventFactory(sphere=event.sphere, slug=faker.slug())

        response = client.get(_url(other_event, session.pk))

        assert_response_404(response)

    def test_renders_public_field_values(self, agenda_item, client, event):
        session = agenda_item.session
        select_field = SessionField.objects.create(
            event=event,
            name="Genre",
            question="Genre",
            slug="genre",
            field_type="select",
            is_multiple=True,
            is_public=True,
            icon="puzzle-piece",
        )
        text_field = SessionField.objects.create(
            event=event,
            name="Notes",
            question="Notes",
            slug="notes",
            field_type="text",
            is_public=True,
        )
        SessionFieldValue.objects.create(
            session=session, field=select_field, value=["RPG", "Horror"]
        )
        SessionFieldValue.objects.create(
            session=session, field=text_field, value="Bring dice"
        )

        response = client.get(_url(event, session.pk))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=_TEMPLATE,
            context_data={
                "data": _expected_session_data(
                    agenda_item=agenda_item,
                    session=session,
                    presenter=session.presenter,
                    field_values=[
                        SessionFieldValueDTO(
                            allow_custom=False,
                            field_icon="puzzle-piece",
                            field_id=select_field.pk,
                            field_name="Genre",
                            field_order=0,
                            field_question="Genre",
                            field_slug="genre",
                            field_type="select",
                            is_public=True,
                            value=["RPG", "Horror"],
                        ),
                        SessionFieldValueDTO(
                            allow_custom=False,
                            field_icon="",
                            field_id=text_field.pk,
                            field_name="Notes",
                            field_order=0,
                            field_question="Notes",
                            field_slug="notes",
                            field_type="text",
                            is_public=True,
                            value="Bring dice",
                        ),
                    ],
                ),
                "event": EventDTO.model_validate(event),
                "event_banned": False,
                "enroll_actions": None,
                "enroll_opens_at": None,
                "hosting": False,
                "host_enroll_url": None,
                "map_pk": None,
            },
            contains=["Genre", "RPG", "Horror", "Notes", "Bring dice"],
        )

    def test_lists_participants_and_waiting_list(self, agenda_item, client, event):
        session = agenda_item.session
        presenter = session.presenter
        presenter.discord_username = "gm-handle"
        presenter.save()
        confirmed = UserFactory(
            username="modal-confirmed",
            email="modal-confirmed@example.com",
            discord_username="player-handle",
        )
        confirmed_participation = SessionParticipation.objects.create(
            session=session, user=confirmed, status=SessionParticipationStatus.CONFIRMED
        )
        waiter = UserFactory(username="modal-waiter", email="modal-waiter@example.com")
        waiter_participation = SessionParticipation.objects.create(
            session=session, user=waiter, status=SessionParticipationStatus.WAITING
        )

        response = client.get(_url(event, session.pk))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=_TEMPLATE,
            context_data={
                "data": _expected_session_data(
                    agenda_item=agenda_item,
                    session=session,
                    presenter=presenter,
                    enrolled_count=1,
                    waiting_count=1,
                    session_participations=[
                        _participation(confirmed_participation),
                        _participation(waiter_participation),
                    ],
                ),
                "event": EventDTO.model_validate(event),
                "event_banned": False,
                "enroll_actions": None,
                "enroll_opens_at": None,
                "hosting": False,
                "host_enroll_url": None,
                "map_pk": None,
            },
        )

    def test_renders_session_without_enrollment(
        self, active_user, client, event, space
    ):
        session = SessionFactory(
            event=event,
            category=None,
            presenter=active_user,
            facilitator_name=active_user.full_name,
            participants_limit=0,
            min_age=18,
        )
        agenda_item = AgendaItemFactory(session=session, space=space)
        participation = SessionParticipation.objects.create(
            session=session,
            user=UserFactory(
                username="modal-no-enrollment", email="modal-no-enrollment@example.com"
            ),
            status=SessionParticipationStatus.CONFIRMED,
        )

        response = client.get(_url(event, session.pk))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=_TEMPLATE,
            context_data={
                "data": _expected_session_data(
                    agenda_item=agenda_item,
                    session=session,
                    presenter=active_user,
                    effective_participants_limit=0,
                    enrolled_count=1,
                    session_participations=[_participation(participation)],
                ),
                "event": EventDTO.model_validate(event),
                "event_banned": False,
                "enroll_actions": None,
                "enroll_opens_at": None,
                "hosting": False,
                "host_enroll_url": None,
                "map_pk": None,
            },
        )

    def test_hides_the_roster_of_a_session_nobody_signed_up_for(
        self, active_user, client, event, space
    ):
        session = SessionFactory(
            event=event,
            category=None,
            presenter=active_user,
            facilitator_name=active_user.full_name,
            participants_limit=0,
        )
        agenda_item = AgendaItemFactory(session=session, space=space)

        response = client.get(_url(event, session.pk))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=_TEMPLATE,
            context_data={
                "data": _expected_session_data(
                    agenda_item=agenda_item,
                    session=session,
                    presenter=active_user,
                    effective_participants_limit=0,
                ),
                "event": EventDTO.model_validate(event),
                "event_banned": False,
                "enroll_actions": None,
                "enroll_opens_at": None,
                "hosting": False,
                "host_enroll_url": None,
                "map_pk": None,
            },
        )

    def test_seatless_session_carries_the_viewers_bookmark(
        self, active_user, authenticated_client, event, space
    ):
        presenter = UserFactory()
        session = SessionFactory(
            event=event,
            category=None,
            presenter=presenter,
            facilitator_name=presenter.full_name,
            participants_limit=0,
        )
        agenda_item = AgendaItemFactory(session=session, space=space)
        SessionBookmark.objects.create(user=active_user, session=session)
        SessionBookmark.objects.create(user=UserFactory(), session=session)

        response = authenticated_client.get(_url(event, session.pk))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=_TEMPLATE,
            context_data={
                "data": _expected_session_data(
                    agenda_item=agenda_item,
                    session=session,
                    presenter=presenter,
                    effective_participants_limit=0,
                    user_bookmarked=True,
                    bookmark_count=2,
                ),
                "event": EventDTO.model_validate(event),
                "event_banned": False,
                "enroll_actions": None,
                "enroll_opens_at": None,
                "hosting": False,
                "host_enroll_url": None,
                "map_pk": None,
            },
        )

    def test_seated_session_leaves_bookmarks_to_the_schedule(
        self, active_user, client, event, space
    ):
        session = SessionFactory(
            event=event,
            category=None,
            presenter=active_user,
            facilitator_name=active_user.full_name,
            participants_limit=10,
        )
        agenda_item = AgendaItemFactory(session=session, space=space)
        SessionBookmark.objects.create(user=UserFactory(), session=session)

        response = client.get(_url(event, session.pk))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=_TEMPLATE,
            context_data={
                "data": _expected_session_data(
                    agenda_item=agenda_item, session=session, presenter=active_user
                ),
                "event": EventDTO.model_validate(event),
                "event_banned": False,
                "enroll_actions": None,
                "enroll_opens_at": None,
                "hosting": False,
                "host_enroll_url": None,
                "map_pk": None,
            },
        )

    @pytest.mark.usefixtures("enrollment_config")
    def test_authenticated_viewer_sees_enroll_actions(
        self, authenticated_client, agenda_item, event
    ):
        gm = UserFactory(username="modal-gm", email="modal-gm@example.com")
        session = agenda_item.session
        session.presenter = gm
        session.save(update_fields=["presenter_id"])

        response = authenticated_client.get(_url(event, session.pk))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=_TEMPLATE,
            context_data={
                "data": _expected_session_data(
                    agenda_item=agenda_item,
                    session=session,
                    presenter=gm,
                    is_enrollment_available=True,
                ),
                "event": EventDTO.model_validate(event),
                "event_banned": False,
                "enroll_actions": _ENROLL,
                "enroll_opens_at": None,
                "hosting": False,
                "host_enroll_url": None,
                "map_pk": None,
            },
        )

    @pytest.mark.usefixtures("enrollment_config")
    def test_host_alone_in_their_party_is_sent_to_make_one(
        self, authenticated_client, active_user, agenda_item, event
    ):
        Services().parties.create(leader_pk=active_user.pk, name="Solo")

        response = authenticated_client.get(_url(event, agenda_item.session.pk))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=_TEMPLATE,
            context_data={
                "data": _expected_session_data(
                    agenda_item=agenda_item,
                    session=agenda_item.session,
                    presenter=active_user,
                    is_enrollment_available=True,
                    can_edit=True,
                ),
                "event": EventDTO.model_validate(event),
                "event_banned": False,
                "enroll_actions": _ENROLL,
                "enroll_opens_at": None,
                "hosting": True,
                "host_enroll_url": _CREATE_PARTY_URL,
                "map_pk": None,
            },
        )

    @pytest.mark.usefixtures("enrollment_config", "party_companion")
    def test_host_with_a_companion_can_bring_them(
        self, authenticated_client, active_user, agenda_item, event
    ):
        response = authenticated_client.get(_url(event, agenda_item.session.pk))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=_TEMPLATE,
            context_data={
                "data": _expected_session_data(
                    agenda_item=agenda_item,
                    session=agenda_item.session,
                    presenter=active_user,
                    is_enrollment_available=True,
                    can_edit=True,
                ),
                "event": EventDTO.model_validate(event),
                "event_banned": False,
                "enroll_actions": _ENROLL,
                "enroll_opens_at": None,
                "hosting": True,
                "host_enroll_url": reverse(
                    "web:chronology:session-enrollment",
                    kwargs={
                        "event_slug": event.slug,
                        "session_id": agenda_item.session.pk,
                    },
                ),
                "map_pk": None,
            },
        )

    @pytest.mark.usefixtures("enrollment_config")
    def test_facilitator_linked_gm_is_hosting(
        self, authenticated_client, active_user, agenda_item, event
    ):
        session = agenda_item.session
        session.presenter = None
        session.facilitator_name = "Imported GM"
        session.save()
        session.facilitators.add(
            Facilitator.objects.create(
                event=event, display_name="Imported GM", slug="gm", user=active_user
            )
        )

        response = authenticated_client.get(_url(event, session.pk))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=_TEMPLATE,
            context_data={
                "data": _expected_session_data(
                    agenda_item=agenda_item,
                    session=session,
                    presenter_info=UserInfo(
                        avatar_url=None,
                        discord_username="",
                        full_name="Imported GM",
                        name="Imported GM",
                        pk=0,
                        slug="",
                        username="Imported GM",
                    ),
                    is_enrollment_available=True,
                ),
                "event": EventDTO.model_validate(event),
                "event_banned": False,
                "enroll_actions": _ENROLL,
                "enroll_opens_at": None,
                "hosting": True,
                "host_enroll_url": _CREATE_PARTY_URL,
                "map_pk": None,
            },
        )

    def test_restricted_window_leaves_the_viewer_waiting_for_the_open_one(
        self, authenticated_client, active_user, agenda_item, enrollment_config, event
    ):
        enrollment_config.restrict_to_configured_users = True
        enrollment_config.save()
        general_start = datetime.now(tz=UTC) + timedelta(days=2)
        EnrollmentConfig.objects.create(
            event=event,
            start_time=general_start,
            end_time=general_start + timedelta(days=1),
            percentage_slots=100,
        )

        response = authenticated_client.get(_url(event, agenda_item.session.pk))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=_TEMPLATE,
            context_data={
                "data": _expected_session_data(
                    agenda_item=agenda_item,
                    session=agenda_item.session,
                    presenter=active_user,
                    # No passes, so the open window is not theirs to use: the
                    # session reads as unavailable on the card and in the
                    # modal, and the footer says when the general one starts.
                    is_enrollment_available=False,
                    can_edit=True,
                ),
                "event": EventDTO.model_validate(event),
                "event_banned": False,
                "enroll_actions": None,
                "enroll_opens_at": general_start,
                "hosting": True,
                "host_enroll_url": None,
                "map_pk": None,
            },
        )

    def test_restricted_window_lets_a_pass_holder_in(
        self, authenticated_client, active_user, agenda_item, enrollment_config, event
    ):
        enrollment_config.restrict_to_configured_users = True
        enrollment_config.save()
        UserEnrollmentConfig.objects.create(
            enrollment_config=enrollment_config,
            user_email=active_user.email,
            allowed_slots=2,
        )

        response = authenticated_client.get(_url(event, agenda_item.session.pk))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=_TEMPLATE,
            context_data={
                "data": _expected_session_data(
                    agenda_item=agenda_item,
                    session=agenda_item.session,
                    presenter=active_user,
                    is_enrollment_available=True,
                    can_edit=True,
                ),
                "event": EventDTO.model_validate(event),
                "event_banned": False,
                "enroll_actions": _ENROLL,
                "enroll_opens_at": None,
                "hosting": True,
                "host_enroll_url": _CREATE_PARTY_URL,
                "map_pk": None,
            },
        )

    def test_a_session_nobody_can_sign_up_for_names_no_opening(
        self, authenticated_client, active_user, event, space
    ):
        session = SessionFactory(
            event=event,
            category=None,
            presenter=active_user,
            facilitator_name=active_user.full_name,
            participants_limit=0,
        )
        agenda_item = AgendaItemFactory(session=session, space=space)
        opens_at = datetime.now(tz=UTC) + timedelta(days=2)
        EnrollmentConfig.objects.create(
            event=event,
            start_time=opens_at,
            end_time=opens_at + timedelta(days=1),
            percentage_slots=100,
        )

        response = authenticated_client.get(_url(event, session.pk))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=_TEMPLATE,
            context_data={
                "data": _expected_session_data(
                    agenda_item=agenda_item,
                    session=session,
                    presenter=active_user,
                    effective_participants_limit=0,
                    can_edit=True,
                ),
                "event": EventDTO.model_validate(event),
                "event_banned": False,
                "enroll_actions": None,
                "enroll_opens_at": None,
                "hosting": True,
                "host_enroll_url": None,
                "map_pk": None,
            },
        )

    def test_renders_session_without_presenter(self, client, event, space):
        session = SessionFactory(
            event=event,
            category=None,
            presenter=None,
            facilitator_name="Mystery Host",
            participants_limit=10,
            min_age=0,
        )
        agenda_item = AgendaItemFactory(session=session, space=space)

        response = client.get(_url(event, session.pk))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=_TEMPLATE,
            context_data={
                "data": _expected_session_data(
                    agenda_item=agenda_item,
                    session=session,
                    presenter_info=UserInfo(
                        avatar_url=None,
                        discord_username="",
                        full_name="Mystery Host",
                        name="Mystery Host",
                        pk=0,
                        slug="",
                        username="Mystery Host",
                    ),
                ),
                "event": EventDTO.model_validate(event),
                "event_banned": False,
                "enroll_actions": None,
                "enroll_opens_at": None,
                "hosting": False,
                "host_enroll_url": None,
                "map_pk": None,
            },
            contains=["Mystery Host"],
        )

    def test_viewer_enrolled_reaches_the_context(
        self, authenticated_client, active_user, agenda_item, event
    ):
        participation = SessionParticipation.objects.create(
            session=agenda_item.session,
            user=active_user,
            status=SessionParticipationStatus.CONFIRMED,
        )

        response = authenticated_client.get(_url(event, agenda_item.session.pk))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=_TEMPLATE,
            context_data={
                "data": _expected_session_data(
                    agenda_item=agenda_item,
                    session=agenda_item.session,
                    presenter=active_user,
                    can_edit=True,
                    user_enrolled=True,
                    enrolled_count=1,
                    session_participations=[_participation(participation)],
                ),
                "event": EventDTO.model_validate(event),
                "event_banned": False,
                "enroll_actions": _CLOSED_CANCEL,
                "enroll_opens_at": None,
                "hosting": False,
                "host_enroll_url": None,
                "map_pk": None,
            },
        )

    @pytest.mark.usefixtures("enrollment_config")
    def test_private_track_session_opens_for_a_viewer_holding_a_place(
        self, authenticated_client, active_user, agenda_item, event
    ):
        session = agenda_item.session
        session.tracks.add(
            Track.objects.create(
                event=event, name="Backstage", slug="backstage", is_public=False
            )
        )
        participation = SessionParticipation.objects.create(
            session=session, user=active_user, status=SessionParticipationStatus.WAITING
        )

        response = authenticated_client.get(_url(event, session.pk))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=_TEMPLATE,
            context_data={
                "data": _expected_session_data(
                    agenda_item=agenda_item,
                    session=session,
                    presenter=active_user,
                    can_edit=True,
                    user_waiting=True,
                    waiting_count=1,
                    session_participations=[_participation(participation)],
                ),
                "event": EventDTO.model_validate(event),
                "event_banned": False,
                "enroll_actions": _CLOSED_LEAVE,
                "enroll_opens_at": None,
                "hosting": False,
                "host_enroll_url": None,
                "map_pk": None,
            },
        )

    @pytest.mark.usefixtures("enrollment_config")
    def test_a_companions_seat_is_not_the_viewers_own(
        self, authenticated_client, agenda_item, event, party_companion
    ):
        gm = UserFactory(username="modal-gm", email="modal-gm@example.com")
        session = agenda_item.session
        session.presenter = gm
        session.save(update_fields=["presenter_id"])
        participation = SessionParticipation.objects.create(
            session=session,
            user=party_companion,
            status=SessionParticipationStatus.CONFIRMED,
        )

        response = authenticated_client.get(_url(event, session.pk))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=_TEMPLATE,
            context_data={
                "data": _expected_session_data(
                    agenda_item=agenda_item,
                    session=session,
                    presenter=gm,
                    is_enrollment_available=True,
                    enrolled_count=1,
                    session_participations=[_participation(participation)],
                ),
                "event": EventDTO.model_validate(event),
                "event_banned": False,
                "enroll_actions": _ENROLL,
                "enroll_opens_at": None,
                "hosting": False,
                "host_enroll_url": None,
                "map_pk": None,
            },
        )

    def test_a_companions_seat_stays_reachable_once_enrollment_closes(
        self,
        authenticated_client,
        agenda_item,
        enrollment_config,
        event,
        party_companion,
    ):
        enrollment_config.end_time = datetime.now(UTC) - timedelta(hours=1)
        enrollment_config.save()
        gm = UserFactory(username="modal-gm", email="modal-gm@example.com")
        session = agenda_item.session
        session.presenter = gm
        session.save(update_fields=["presenter_id"])
        participation = SessionParticipation.objects.create(
            session=session,
            user=party_companion,
            status=SessionParticipationStatus.CONFIRMED,
        )

        response = authenticated_client.get(_url(event, session.pk))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=_TEMPLATE,
            context_data={
                "data": _expected_session_data(
                    agenda_item=agenda_item,
                    session=session,
                    presenter=gm,
                    is_enrollment_available=False,
                    enrolled_count=1,
                    session_participations=[_participation(participation)],
                ),
                "event": EventDTO.model_validate(event),
                "event_banned": False,
                "enroll_actions": _CLOSED_GROUP_ONLY,
                "enroll_opens_at": None,
                "hosting": False,
                "host_enroll_url": None,
                "map_pk": None,
            },
        )

    def test_viewer_on_waiting_list_reaches_the_context(
        self, authenticated_client, active_user, agenda_item, event
    ):
        participation = SessionParticipation.objects.create(
            session=agenda_item.session,
            user=active_user,
            status=SessionParticipationStatus.WAITING,
        )

        response = authenticated_client.get(_url(event, agenda_item.session.pk))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=_TEMPLATE,
            context_data={
                "data": _expected_session_data(
                    agenda_item=agenda_item,
                    session=agenda_item.session,
                    presenter=active_user,
                    can_edit=True,
                    user_waiting=True,
                    waiting_count=1,
                    session_participations=[_participation(participation)],
                ),
                "event": EventDTO.model_validate(event),
                "event_banned": False,
                "enroll_actions": _CLOSED_LEAVE,
                "enroll_opens_at": None,
                "hosting": False,
                "host_enroll_url": None,
                "map_pk": None,
            },
        )

    @pytest.mark.usefixtures("enrollment_config")
    def test_anonymous_viewer_sees_enroll_button(
        self, agenda_item, anonymous_user_factory, client, event, settings, sphere
    ):
        user = anonymous_user_factory()
        _activate_anonymous(
            client,
            sphere=sphere,
            event=event,
            code=user.slug.split("_")[1],
            settings=settings,
        )

        response = client.get(_url(event, agenda_item.session.pk))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=_TEMPLATE,
            context_data={
                "data": _expected_session_data(
                    agenda_item=agenda_item,
                    session=agenda_item.session,
                    presenter=agenda_item.session.presenter,
                    is_enrollment_available=True,
                ),
                "event": EventDTO.model_validate(event),
                "event_banned": False,
                "enroll_actions": _ENROLL,
                "enroll_opens_at": None,
                "hosting": False,
                "host_enroll_url": None,
                "map_pk": None,
            },
            contains=["Enroll Anonymously"],
        )

    @pytest.mark.usefixtures("enrollment_config")
    def test_anonymous_enrolled_viewer_sees_manage_link(
        self, agenda_item, anonymous_user_factory, client, event, settings, sphere
    ):
        user = anonymous_user_factory()
        participation = SessionParticipation.objects.create(
            session=agenda_item.session,
            user=user,
            status=SessionParticipationStatus.CONFIRMED,
        )
        _activate_anonymous(
            client,
            sphere=sphere,
            event=event,
            code=user.slug.split("_")[1],
            settings=settings,
        )

        response = client.get(_url(event, agenda_item.session.pk))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=_TEMPLATE,
            context_data={
                "data": _expected_session_data(
                    agenda_item=agenda_item,
                    session=agenda_item.session,
                    presenter=agenda_item.session.presenter,
                    is_enrollment_available=True,
                    user_enrolled=True,
                    enrolled_count=1,
                    session_participations=[_participation(participation)],
                ),
                "event": EventDTO.model_validate(event),
                "event_banned": False,
                "enroll_actions": _CANCEL,
                "enroll_opens_at": None,
                "hosting": False,
                "host_enroll_url": None,
                "map_pk": None,
            },
            contains=["Manage Enrollment"],
        )

    def test_anonymous_viewer_unknown_code_renders(
        self, agenda_item, client, event, settings, sphere
    ):
        _activate_anonymous(
            client, sphere=sphere, event=event, code="9999", settings=settings
        )

        response = client.get(_url(event, agenda_item.session.pk))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=_TEMPLATE,
            context_data={
                "data": _expected_session_data(
                    agenda_item=agenda_item,
                    session=agenda_item.session,
                    presenter=agenda_item.session.presenter,
                ),
                "event": EventDTO.model_validate(event),
                "event_banned": False,
                "enroll_actions": None,
                "enroll_opens_at": None,
                "hosting": False,
                "host_enroll_url": None,
                "map_pk": None,
            },
            contains=f'id="session-{agenda_item.session.pk}"',
        )

    def test_anonymous_viewer_wrong_site_renders(
        self, agenda_item, anonymous_user_factory, client, event, settings, sphere
    ):
        user = anonymous_user_factory()
        _activate_anonymous(
            client,
            sphere=sphere,
            event=event,
            code=user.slug.split("_")[1],
            settings=settings,
            site_id=sphere.site.id + 9999,
        )

        response = client.get(_url(event, agenda_item.session.pk))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=_TEMPLATE,
            context_data={
                "data": _expected_session_data(
                    agenda_item=agenda_item,
                    session=agenda_item.session,
                    presenter=agenda_item.session.presenter,
                ),
                "event": EventDTO.model_validate(event),
                "event_banned": False,
                "enroll_actions": None,
                "enroll_opens_at": None,
                "hosting": False,
                "host_enroll_url": None,
                "map_pk": None,
            },
            contains=f'id="session-{agenda_item.session.pk}"',
        )


class TestGuildMarkInTheModal:
    def test_modal_carries_the_presenters_guild(
        self, active_user, agenda_item, client, event, sphere
    ):
        session = agenda_item.session
        guild = Guild.objects.create(sphere=sphere, name="Topory", slug="topory")
        GuildMembership.objects.create(sphere=sphere, guild=guild, member=active_user)

        response = client.get(_url(event, session.pk))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=_TEMPLATE,
            context_data={
                "data": _expected_session_data(
                    agenda_item=agenda_item,
                    session=session,
                    presenter=active_user,
                    guild=GuildMarkDTO(pk=guild.pk, name="Topory", logo_url=""),
                ),
                "event": EventDTO.model_validate(event),
                "event_banned": False,
                "enroll_actions": None,
                "enroll_opens_at": None,
                "hosting": False,
                "host_enroll_url": None,
                "map_pk": None,
            },
        )

    def test_modal_carries_an_accountless_facilitators_guild(
        self, agenda_item, client, event, sphere
    ):
        session = agenda_item.session
        session.presenter = None
        session.facilitator_name = "Imported"
        session.save()
        guild = Guild.objects.create(sphere=sphere, name="Topory", slug="topory")
        facilitator = Facilitator.objects.create(
            event=event,
            display_name="Imported",
            slug="imported",
            user=None,
            guild=guild,
        )
        session.facilitators.add(facilitator)

        response = client.get(_url(event, session.pk))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=_TEMPLATE,
            context_data={
                "data": _expected_session_data(
                    agenda_item=agenda_item,
                    session=session,
                    presenter_info=UserInfo(
                        avatar_url=None,
                        discord_username="",
                        full_name="Imported",
                        name="Imported",
                        pk=0,
                        slug="",
                        username="Imported",
                    ),
                    guild=GuildMarkDTO(pk=guild.pk, name="Topory", logo_url=""),
                ),
                "event": EventDTO.model_validate(event),
                "event_banned": False,
                "enroll_actions": None,
                "enroll_opens_at": None,
                "hosting": False,
                "host_enroll_url": None,
                "map_pk": None,
            },
        )
