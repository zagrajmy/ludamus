from http import HTTPStatus

from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.urls import reverse

from ludamus.gates.web.django.entities import UserInfo
from ludamus.gates.web.django.markdown import render_markdown
from ludamus.gates.web.django.meta import encounter_description
from ludamus.links.db.django.models import EncounterRSVP
from ludamus.mills.encounter_calendar import encounter_calendar_links
from ludamus.pacts.encounter import EncounterDTO, EncounterInviteeDTO, InviteeStatus
from ludamus.pacts.user import gravatar_url
from tests.integration.conftest import (
    PNG_BYTES,
    EncounterFactory,
    EncounterInviteeFactory,
    EncounterRSVPFactory,
    UserFactory,
)
from tests.integration.utils import assert_response, assert_response_404

RSVP_COUNT = 2


def _creator_info(creator):
    return UserInfo(
        avatar_url=gravatar_url(creator.email),
        discord_username=creator.discord_username,
        full_name=creator.full_name,
        name=creator.name,
        pk=creator.pk,
        slug=creator.slug,
        username=creator.username,
    )


def _detail_context(
    encounter,
    *,
    is_creator=False,
    user_has_rsvpd=False,
    attendees=None,
    rsvp_count=0,
    invitees=(),
    accepted_guests=0,
    chat_id=None,
):
    encounter_dto = EncounterDTO.model_validate(encounter)
    description_html = (
        render_markdown(encounter.description) if encounter.description else ""
    )
    share_url = "http://testserver" + reverse(
        "web:notice-board:encounter-detail", kwargs={"share_code": encounter.share_code}
    )
    spots = encounter.max_participants - rsvp_count - accepted_guests
    remaining = max(0, spots) if encounter.max_participants > 0 else None
    return {
        "encounter": encounter_dto,
        "creator": _creator_info(encounter.creator),
        "attendees": attendees if attendees is not None else [],
        "rsvp_count": rsvp_count,
        "is_full": remaining == 0,
        "spots_remaining": remaining,
        "is_creator": is_creator,
        "description_html": description_html,
        "encounter_meta_description": encounter_description(
            encounter_dto, description_html
        ),
        "share_url": share_url,
        "user_has_rsvpd": user_has_rsvpd,
        "invitees": list(invitees),
        "google_calendar_url": (
            encounter_calendar_links(encounter_dto, share_url).google
        ),
        "outlook_calendar_url": (
            encounter_calendar_links(encounter_dto, share_url).outlook
        ),
        "chat_id": chat_id,
    }


class TestEncounterDetailPageView:
    def test_ok_anonymous(self, client, encounter):
        url = reverse(
            "web:notice-board:encounter-detail",
            kwargs={"share_code": encounter.share_code},
        )

        response = client.get(url)

        assert_response(
            response,
            HTTPStatus.OK,
            context_data=_detail_context(encounter),
            template_name="encounter/detail.html",
        )

    def test_ok_with_header_image(self, client, encounter):
        encounter.header_image = SimpleUploadedFile(
            "header.png", PNG_BYTES, content_type="image/png"
        )
        encounter.save()
        url = reverse(
            "web:notice-board:encounter-detail",
            kwargs={"share_code": encounter.share_code},
        )

        response = client.get(url)

        assert_response(
            response,
            HTTPStatus.OK,
            context_data=_detail_context(encounter),
            template_name="encounter/detail.html",
        )
        assert encounter.header_image_url.encode() in response.content

    def test_ok_public(self, client, encounter):
        encounter.is_public = True
        encounter.save()
        url = reverse(
            "web:notice-board:encounter-detail",
            kwargs={"share_code": encounter.share_code},
        )

        response = client.get(url)

        assert_response(
            response,
            HTTPStatus.OK,
            context_data=_detail_context(encounter),
            template_name="encounter/detail.html",
        )

    def test_ok_public_with_header_image(self, client, encounter):
        encounter.is_public = True
        encounter.header_image = SimpleUploadedFile(
            "header.png", PNG_BYTES, content_type="image/png"
        )
        encounter.save()
        url = reverse(
            "web:notice-board:encounter-detail",
            kwargs={"share_code": encounter.share_code},
        )

        response = client.get(url)

        assert_response(
            response,
            HTTPStatus.OK,
            context_data=_detail_context(encounter),
            template_name="encounter/detail.html",
        )

    def test_shows_creator_discord_handle(self, client, encounter):
        encounter.creator.discord_username = "coolgm"
        encounter.creator.save()
        url = reverse(
            "web:notice-board:encounter-detail",
            kwargs={"share_code": encounter.share_code},
        )

        response = client.get(url)

        assert response.status_code == HTTPStatus.OK
        assert "@coolgm" in response.content.decode()

    def test_ok_authenticated(self, authenticated_client, encounter):
        url = reverse(
            "web:notice-board:encounter-detail",
            kwargs={"share_code": encounter.share_code},
        )

        response = authenticated_client.get(url)

        assert_response(
            response,
            HTTPStatus.OK,
            context_data=_detail_context(encounter),
            template_name="encounter/detail.html",
        )

    def test_creator_flag(self, authenticated_client, user, sphere):
        encounter = EncounterFactory(creator=user, sphere=sphere)
        url = reverse(
            "web:notice-board:encounter-detail",
            kwargs={"share_code": encounter.share_code},
        )

        response = authenticated_client.get(url)

        assert_response(
            response,
            HTTPStatus.OK,
            context_data=_detail_context(encounter, is_creator=True),
            template_name="encounter/detail.html",
        )

    def test_only_the_creator_sees_invitees(self, client, user, sphere):
        encounter = EncounterFactory(creator=user, sphere=sphere, max_participants=3)
        EncounterInviteeFactory(encounter=encounter, email="ala@example.com")
        url = reverse(
            "web:notice-board:encounter-detail",
            kwargs={"share_code": encounter.share_code},
        )

        response = client.get(url)

        assert_response(
            response,
            HTTPStatus.OK,
            context_data=_detail_context(encounter),
            template_name="encounter/detail.html",
        )

    def test_creator_sees_invitees_and_their_answers(
        self, authenticated_client, user, sphere
    ):
        encounter = EncounterFactory(creator=user, sphere=sphere, max_participants=3)
        EncounterInviteeFactory(encounter=encounter, email="ala@example.com")
        EncounterInviteeFactory(
            encounter=encounter, email="bob@example.com", status=InviteeStatus.ACCEPTED
        )
        member = UserFactory(email="cyd@example.com")
        EncounterInviteeFactory(
            encounter=encounter, email=member.email, status=InviteeStatus.DECLINED
        )
        url = reverse(
            "web:notice-board:encounter-detail",
            kwargs={"share_code": encounter.share_code},
        )

        response = authenticated_client.get(url)

        assert_response(
            response,
            HTTPStatus.OK,
            context_data=_detail_context(
                encounter,
                is_creator=True,
                accepted_guests=1,
                invitees=[
                    EncounterInviteeDTO(
                        email="ala@example.com", status=InviteeStatus.INVITED
                    ),
                    EncounterInviteeDTO(
                        email="bob@example.com", status=InviteeStatus.ACCEPTED
                    ),
                    EncounterInviteeDTO(
                        email=member.email,
                        status=InviteeStatus.DECLINED,
                        user_id=member.pk,
                    ),
                ],
            ),
            template_name="encounter/detail.html",
        )

    def test_not_found(self, client):
        url = reverse(
            "web:notice-board:encounter-detail", kwargs={"share_code": "XXXXXX"}
        )

        response = client.get(url)

        assert_response_404(response)

    def test_spots_remaining(self, client, encounter_with_rsvps):
        encounter = encounter_with_rsvps
        url = reverse(
            "web:notice-board:encounter-detail",
            kwargs={"share_code": encounter.share_code},
        )

        response = client.get(url)

        rsvps = (
            EncounterRSVP.objects.filter(encounter=encounter)
            .select_related("user")
            .order_by("creation_time")
        )
        attendees = [
            UserInfo(
                avatar_url=gravatar_url(r.user.email),
                discord_username=r.user.discord_username,
                full_name=r.user.full_name,
                name=r.user.name,
                pk=r.user.pk,
                slug=r.user.slug,
                username=r.user.username,
            )
            for r in rsvps
        ]
        assert_response(
            response,
            HTTPStatus.OK,
            context_data=_detail_context(
                encounter, rsvp_count=RSVP_COUNT, attendees=attendees
            ),
            template_name="encounter/detail.html",
        )

    def test_description_markdown(self, client, sphere):
        encounter = EncounterFactory(sphere=sphere, description="**bold** and *italic*")
        url = reverse(
            "web:notice-board:encounter-detail",
            kwargs={"share_code": encounter.share_code},
        )

        response = client.get(url)

        assert_response(
            response,
            HTTPStatus.OK,
            context_data=_detail_context(encounter),
            template_name="encounter/detail.html",
        )

    def test_og_meta(self, client, encounter):
        url = reverse(
            "web:notice-board:encounter-detail",
            kwargs={"share_code": encounter.share_code},
        )

        response = client.get(url)

        assert_response(
            response,
            HTTPStatus.OK,
            context_data=_detail_context(encounter),
            template_name="encounter/detail.html",
        )
        content = response.content.decode()
        assert encounter.title in content

    def test_full_encounter_shows_no_spots_left(self, client, sphere):
        encounter = EncounterFactory(sphere=sphere, max_participants=2)
        EncounterRSVPFactory(encounter=encounter)
        EncounterRSVPFactory(encounter=encounter)
        url = reverse(
            "web:notice-board:encounter-detail",
            kwargs={"share_code": encounter.share_code},
        )

        response = client.get(url)

        assert response.status_code == HTTPStatus.OK
        assert "No spots left" in response.content.decode()

    def test_authenticated_rsvpd_user_sees_signed_up_state(
        self, authenticated_client, active_user, sphere
    ):
        encounter = EncounterFactory(sphere=sphere, max_participants=6)
        EncounterRSVPFactory(encounter=encounter, user=active_user)
        url = reverse(
            "web:notice-board:encounter-detail",
            kwargs={"share_code": encounter.share_code},
        )

        response = authenticated_client.get(url)

        assert response.status_code == HTTPStatus.OK
        html = response.content.decode()
        assert "You&#x27;re signed up!" in html or "You're signed up!" in html
        assert "Cancel signup" in html
        cancel_url = reverse(
            "web:notice-board:encounter-cancel-rsvp",
            kwargs={"share_code": encounter.share_code},
        )
        assert cancel_url in html

    def test_attendees_with_user_rsvps(self, client, sphere):
        rsvp_user = UserFactory(
            username="rsvpuser", email="rsvp@example.com", name="RSVP User"
        )
        encounter = EncounterFactory(sphere=sphere, max_participants=6)
        EncounterRSVPFactory(encounter=encounter, user=rsvp_user)
        url = reverse(
            "web:notice-board:encounter-detail",
            kwargs={"share_code": encounter.share_code},
        )

        response = client.get(url)

        attendees = [
            UserInfo(
                avatar_url=gravatar_url(rsvp_user.email),
                discord_username=rsvp_user.discord_username,
                full_name=rsvp_user.full_name,
                name=rsvp_user.name,
                pk=rsvp_user.pk,
                slug=rsvp_user.slug,
                username=rsvp_user.username,
            )
        ]
        assert_response(
            response,
            HTTPStatus.OK,
            context_data=_detail_context(encounter, rsvp_count=1, attendees=attendees),
            template_name="encounter/detail.html",
        )


def test_the_query_count_does_not_grow_with_signups(client, sphere):
    encounter = EncounterFactory(sphere=sphere)
    url = reverse(
        "web:notice-board:encounter-detail", kwargs={"share_code": encounter.share_code}
    )

    def queries_with_another_signup():
        EncounterRSVPFactory(encounter=encounter)
        with CaptureQueriesContext(connection) as queries:
            client.get(url)
        return len(queries)

    # The first visit also fills caches, so it is not part of the comparison.
    queries_with_another_signup()
    before = queries_with_another_signup()

    assert queries_with_another_signup() == before
