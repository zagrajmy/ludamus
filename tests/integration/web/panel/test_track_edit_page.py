"""Integration tests for /panel/event/<slug>/tracks/<track_slug>/edit/ page."""

from http import HTTPStatus
from unittest.mock import ANY

from django.contrib import messages
from django.urls import reverse

from ludamus.links.db.django.models import Track
from ludamus.pacts.tracks import TrackDTO, TrackHidingDTO
from ludamus.pacts.user import UserDTO
from tests.integration.conftest import (
    AgendaItemFactory,
    EventFactory,
    SessionFactory,
    SessionParticipationFactory,
    SpaceFactory,
    UserFactory,
)
from tests.integration.utils import assert_login_required, assert_response
from tests.integration.web.panel.helpers import (
    assert_event_not_found,
    assert_not_a_manager,
    panel_context,
)


class TestTrackEditPageView:
    """Tests for /panel/event/<slug>/tracks/<track_slug>/edit/ page."""

    @staticmethod
    def get_url(event, track):
        return reverse(
            "panel:track-edit", kwargs={"slug": event.slug, "track_slug": track.slug}
        )

    @staticmethod
    def make_track(event):
        return Track.objects.create(
            event=event, name="Alpha Track", slug="alpha-track", is_public=True
        )

    @staticmethod
    def make_foreign_track(sphere):
        return Track.objects.create(
            event=EventFactory(sphere=sphere),
            name="Foreign Track",
            slug="foreign",
            is_public=False,
        )

    # GET tests

    def test_get_redirects_anonymous_user_to_login(self, client, event):
        track = self.make_track(event)
        url = self.get_url(event, track)

        response = client.get(url)

        assert_login_required(response, url)

    def test_get_redirects_non_manager_user(self, authenticated_client, event):
        track = self.make_track(event)

        response = authenticated_client.get(self.get_url(event, track))

        assert_not_a_manager(response)

    def test_get_redirects_on_invalid_event_slug(self, panel_client, event):
        track = self.make_track(event)
        url = reverse(
            "panel:track-edit", kwargs={"slug": "nonexistent", "track_slug": track.slug}
        )

        response = panel_client.get(url)

        assert_event_not_found(response)

    def test_get_redirects_on_invalid_track_slug(self, panel_client, event):
        url = reverse(
            "panel:track-edit", kwargs={"slug": event.slug, "track_slug": "nonexistent"}
        )

        response = panel_client.get(url)

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.ERROR, "Track not found.")],
            url=f"/panel/event/{event.slug}/tracks/",
        )

    def test_get_redirects_on_track_slug_from_another_event(
        self, panel_client, sphere, event
    ):
        foreign_track = self.make_foreign_track(sphere)
        url = reverse(
            "panel:track-edit",
            kwargs={"slug": event.slug, "track_slug": foreign_track.slug},
        )

        response = panel_client.get(url)

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.ERROR, "Track not found.")],
            url=f"/panel/event/{event.slug}/tracks/",
        )

    def test_get_ok_for_sphere_manager(self, panel_client, active_user, event):
        track = self.make_track(event)

        response = panel_client.get(self.get_url(event, track))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/track-edit.html",
            context_data={
                **panel_context(event, active_nav="tracks"),
                "track": TrackDTO.model_validate(track),
                "form": ANY,
                "spaces": [],
                "managers": [UserDTO.model_validate(active_user)],
                "selected_space_pks": [],
                "selected_manager_pks": [],
                "hiding": None,
            },
        )

    # POST tests

    def test_post_redirects_anonymous_user_to_login(self, client, event):
        track = self.make_track(event)
        url = self.get_url(event, track)

        response = client.post(url, data={"name": "Updated Track"})

        assert_login_required(response, url)

    def test_post_redirects_non_manager_user(self, authenticated_client, event):
        track = self.make_track(event)

        response = authenticated_client.post(
            self.get_url(event, track), data={"name": "Updated Track"}
        )

        assert_not_a_manager(response)

    def test_post_updates_track_and_redirects(self, panel_client, event):
        track = self.make_track(event)

        response = panel_client.post(
            self.get_url(event, track),
            data={"name": "Updated Track", "is_public": "on"},
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.SUCCESS, "Track updated successfully.")],
            url=f"/panel/event/{event.slug}/tracks/",
        )
        track.refresh_from_db()
        assert track.name == "Updated Track"

    @staticmethod
    def sign_up_for_a_scheduled_session(event, track):
        session = SessionFactory(category=None, event=event)
        session.tracks.set([track])
        AgendaItemFactory(session=session)
        SessionParticipationFactory(session=session)

    def test_post_asks_before_hiding_scheduled_sessions(
        self, panel_client, active_user, event
    ):
        track = self.make_track(event)
        self.sign_up_for_a_scheduled_session(event, track)

        response = panel_client.post(
            self.get_url(event, track), data={"name": "Updated Track"}
        )

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/track-edit.html",
            context_data={
                **panel_context(
                    event,
                    active_nav="tracks",
                    hosts_count=1,
                    pending_proposals=1,
                    scheduled_sessions=1,
                    total_proposals=1,
                    total_sessions=2,
                ),
                "track": TrackDTO.model_validate(track),
                "form": ANY,
                "spaces": [],
                "managers": [UserDTO.model_validate(active_user)],
                "selected_space_pks": [],
                "selected_manager_pks": [],
                "hiding": TrackHidingDTO(sessions=1, sign_ups=1),
            },
        )
        track.refresh_from_db()
        assert track.name == "Alpha Track"
        assert track.is_public

    def test_post_hides_scheduled_sessions_once_confirmed(self, panel_client, event):
        track = self.make_track(event)
        self.sign_up_for_a_scheduled_session(event, track)

        response = panel_client.post(
            self.get_url(event, track),
            data={"name": "Updated Track", "confirmed_hiding": "1"},
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.SUCCESS, "Track updated successfully.")],
            url=f"/panel/event/{event.slug}/tracks/",
        )
        track.refresh_from_db()
        assert track.name == "Updated Track"
        assert not track.is_public

    def test_post_makes_a_track_private_unasked_when_it_hides_nothing(
        self, panel_client, event
    ):
        track = self.make_track(event)

        response = panel_client.post(
            self.get_url(event, track), data={"name": "Alpha Track"}
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.SUCCESS, "Track updated successfully.")],
            url=f"/panel/event/{event.slug}/tracks/",
        )
        track.refresh_from_db()
        assert not track.is_public

    def test_post_rejects_foreign_event_space_and_foreign_manager(
        self, authenticated_client, active_user, sphere, event
    ):
        sphere.managers.add(active_user)
        track = self.make_track(event)
        foreign_space = SpaceFactory()  # belongs to a different event
        foreign_user = UserFactory()  # not a manager of this sphere

        response = authenticated_client.post(
            self.get_url(event, track),
            data={
                "name": "Updated Track",
                "is_public": "on",
                "space_pks": [str(foreign_space.pk)],
                "manager_pks": [str(foreign_user.pk)],
            },
        )

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/track-edit.html",
            context_data={
                **panel_context(event, active_nav="tracks"),
                "track": TrackDTO.model_validate(track),
                "form": ANY,
                "spaces": [],
                "managers": [UserDTO.model_validate(active_user)],
                "selected_space_pks": [foreign_space.pk],
                "selected_manager_pks": [foreign_user.pk],
                "hiding": None,
            },
        )
        track.refresh_from_db()
        assert track.name == "Alpha Track"
        assert not track.spaces.exists()
        assert not track.managers.exists()

    def test_post_shows_error_when_renaming_onto_another_track(
        self, panel_client, active_user, event
    ):
        track = self.make_track(event)
        Track.objects.create(event=event, name="Beta Track", slug="beta-track")

        response = panel_client.post(
            self.get_url(event, track), data={"name": "beta TRACK", "is_public": "on"}
        )

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/track-edit.html",
            context_data={
                **panel_context(event, active_nav="tracks"),
                "track": TrackDTO.model_validate(track),
                "form": ANY,
                "spaces": [],
                "managers": [UserDTO.model_validate(active_user)],
                "selected_space_pks": [],
                "selected_manager_pks": [],
                "hiding": None,
            },
        )
        track.refresh_from_db()
        assert track.name == "Alpha Track"

    def test_post_keeps_its_own_name(self, panel_client, event):
        track = self.make_track(event)

        response = panel_client.post(
            self.get_url(event, track), data={"name": "Alpha Track", "is_public": "on"}
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.SUCCESS, "Track updated successfully.")],
            url=f"/panel/event/{event.slug}/tracks/",
        )
        track.refresh_from_db()
        assert track.name == "Alpha Track"

    def test_post_shows_error_for_empty_name(self, panel_client, active_user, event):
        track = self.make_track(event)

        response = panel_client.post(self.get_url(event, track), data={"name": ""})

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/track-edit.html",
            context_data={
                **panel_context(event, active_nav="tracks"),
                "track": TrackDTO.model_validate(track),
                "form": ANY,
                "spaces": [],
                "managers": [UserDTO.model_validate(active_user)],
                "selected_space_pks": [],
                "selected_manager_pks": [],
                "hiding": None,
            },
        )
        track.refresh_from_db()
        assert track.name == "Alpha Track"

    def test_post_redirects_on_invalid_track_slug(self, panel_client, event):
        url = reverse(
            "panel:track-edit", kwargs={"slug": event.slug, "track_slug": "nonexistent"}
        )

        response = panel_client.post(url, data={"name": "Updated Track"})

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.ERROR, "Track not found.")],
            url=f"/panel/event/{event.slug}/tracks/",
        )

    def test_post_redirects_on_track_slug_from_another_event(
        self, panel_client, sphere, event
    ):
        foreign_track = self.make_foreign_track(sphere)
        url = reverse(
            "panel:track-edit",
            kwargs={"slug": event.slug, "track_slug": foreign_track.slug},
        )

        response = panel_client.post(url, data={"name": "Hijacked", "is_public": "on"})

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.ERROR, "Track not found.")],
            url=f"/panel/event/{event.slug}/tracks/",
        )
        foreign_track.refresh_from_db()
        assert foreign_track.name == "Foreign Track"
        assert not foreign_track.is_public

    def test_post_redirects_on_invalid_track_slug_with_a_rejected_form(
        self, panel_client, event
    ):
        url = reverse(
            "panel:track-edit", kwargs={"slug": event.slug, "track_slug": "nonexistent"}
        )

        response = panel_client.post(url, data={"name": ""})

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.ERROR, "Track not found.")],
            url=f"/panel/event/{event.slug}/tracks/",
        )

    def test_post_redirects_on_invalid_event_slug(self, panel_client, event):
        track = self.make_track(event)
        url = reverse(
            "panel:track-edit", kwargs={"slug": "nonexistent", "track_slug": track.slug}
        )

        response = panel_client.post(url, data={"name": "Updated Track"})

        assert_event_not_found(response)
