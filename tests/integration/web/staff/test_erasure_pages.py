"""Staff erasing an account on a person's request (GDPR Art. 17).

What could go wrong, and so what the tests below check:
- anyone off staff, or signed out, finds an account or erases one;
- staff erase their own account by mistake;
- the preview names a different account than the one staff typed, or hides
  what else goes with it (companions);
- an outside service keeps the person's data: the chat, PostHog or Auth0 is
  not asked, or is asked about someone else;
- one service fails and the account row goes anyway, leaving nothing to find
  the leftover data by; the account must stay, deactivated, so staff can retry;
- a service that is not set up passes silently where it should fail: PostHog
  or Auth0 is on, but the keys erasure needs are missing.
"""

import json
from http import HTTPStatus
from unittest.mock import ANY
from urllib.parse import quote

import pytest
import responses
from django.contrib import messages
from django.urls import reverse

from ludamus.links.analytics.identity import distinct_id
from ludamus.links.db.django.models import User
from ludamus.pacts.erasure import ErasureImpactDTO, ErasureTargetDTO
from tests.integration.conftest import SphereFactory, UserFactory
from tests.integration.utils import (
    FormErrorsMatcher,
    assert_response,
    assert_response_404,
)
from tests.integration.web.parley.helpers import configure_parley, decode_segment

ERASURE = reverse("web:staff:erasure")
WORKER = "https://parley.example.com"
POSTHOG_DELETE = "https://eu.posthog.com/api/projects/123/persons/bulk_delete/"
AUTH0 = "https://tenant.example.com"
SIGN_IN_ID = "google-oauth2|42"
CHAT_TOKEN_LIFETIME_SECONDS = 300


@pytest.fixture(name="person")
def person_fixture():
    return UserFactory(
        username=f"auth0|{SIGN_IN_ID}", slug="ola", email="ola@example.com", name="Ola"
    )


@pytest.fixture(name="services_on")
def services_on_fixture(settings):
    configure_parley(settings)
    settings.POSTHOG_API_KEY = "phc_project"
    settings.POSTHOG_PERSONAL_API_KEY = "phx_personal"
    settings.POSTHOG_PROJECT_ID = "123"
    settings.POSTHOG_APP_HOST = "https://eu.posthog.com"
    settings.AUTH0_DOMAIN = "tenant.example.com"
    settings.AUTH0_MANAGEMENT_CLIENT_ID = "m2m-client"
    settings.AUTH0_MANAGEMENT_CLIENT_SECRET = "m2m-secret"
    return settings


@pytest.fixture(name="services_off")
def services_off_fixture(settings):
    settings.PARLEY_AGENT_HOST = ""
    settings.POSTHOG_API_KEY = ""
    settings.AUTH0_DOMAIN = ""
    return settings


def _erase_url(user):
    return reverse("web:staff:erase", kwargs={"slug": user.slug})


def _target(user, *, impact=()):
    return ErasureTargetDTO(
        user_id=user.pk,
        slug=user.slug,
        name=user.name,
        email=user.email,
        date_joined=user.date_joined,
        is_active=user.is_active,
        sign_in_id=SIGN_IN_ID,
        impact=list(impact),
    )


def _mock_all_services(mock, *, posthog_status=HTTPStatus.ACCEPTED):
    mock.post(f"{WORKER}/erasure", status=HTTPStatus.NO_CONTENT)
    mock.post(POSTHOG_DELETE, status=posthog_status)
    mock.post(f"{AUTH0}/oauth/token", json={"access_token": "m2m-token"})
    mock.delete(
        f"{AUTH0}/api/v2/users/{quote(SIGN_IN_ID, safe='')}",
        status=HTTPStatus.NO_CONTENT,
    )


def _calls_to(calls, url):
    return [call.request for call in calls if call.request.url == url]


class TestAccess:
    def test_signed_out_gets_a_404(self, client, person):
        assert_response_404(client.get(ERASURE, {"account": person.email}))
        assert_response_404(client.post(_erase_url(person)))

        assert User.objects.filter(pk=person.pk).exists()

    def test_someone_off_staff_gets_a_404_and_erases_nothing(
        self, authenticated_client, person
    ):
        assert_response_404(
            authenticated_client.get(ERASURE, {"account": person.email})
        )
        assert_response_404(authenticated_client.post(_erase_url(person)))

        assert User.objects.filter(pk=person.pk).exists()


class TestFindAccount:
    def test_without_a_query_staff_see_the_search(self, staff_client):
        response = staff_client.get(ERASURE)

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="staff/erasure.html",
            context_data={"form": ANY, "target": None},
        )

    def test_staff_see_the_account_and_what_goes_with_it(self, staff_client, person):
        UserFactory(manager=person, user_type="connected")

        response = staff_client.get(ERASURE, {"account": "OLA@example.com"})

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="staff/erasure.html",
            context_data={
                "form": ANY,
                "target": _target(
                    person, impact=[ErasureImpactDTO(label="user", count=1)]
                ),
            },
        )

    def test_an_unknown_account_is_a_field_error(self, staff_client):
        response = staff_client.get(ERASURE, {"account": "nobody@example.com"})

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="staff/erasure.html",
            context_data={
                "form": FormErrorsMatcher(
                    account=[
                        "No single account matches. Give its username, slug or email."
                    ]
                ),
                "target": None,
            },
        )

    def test_staff_cannot_pick_their_own_account(self, staff_client, staff_user):
        response = staff_client.get(ERASURE, {"account": staff_user.slug})

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="staff/erasure.html",
            context_data={
                "form": FormErrorsMatcher(
                    account=["This is your own account. Ask someone else on staff."]
                ),
                "target": None,
            },
        )


class TestErase:
    @pytest.mark.usefixtures("services_on")
    def test_every_service_forgets_the_person_and_the_account_goes(
        self, staff_client, person
    ):
        sphere = SphereFactory()
        companion = UserFactory(manager=person, user_type="connected")

        with responses.RequestsMock(assert_all_requests_are_fired=True) as mock:
            _mock_all_services(mock)
            response = staff_client.post(_erase_url(person))
            calls = list(mock.calls)

        assert_response(
            response,
            HTTPStatus.FOUND,
            url=ERASURE,
            messages=[
                (messages.SUCCESS, "Chat: messages, reactions and read marks erased."),
                (
                    messages.SUCCESS,
                    (
                        "Analytics: PostHog queued the person, events and"
                        " recordings for deletion."
                    ),
                ),
                (messages.SUCCESS, "Sign-in: the Auth0 user is deleted."),
                (messages.SUCCESS, "Account: Ola and everything tied to it deleted."),
            ],
        )
        assert not User.objects.filter(pk__in=[person.pk, companion.pk]).exists()
        (chat,) = _calls_to(calls, f"{WORKER}/erasure")
        claims = decode_segment(json.loads(chat.body)["token"].split(".")[1])
        issued_at, expires_at = claims.pop("iat"), claims.pop("exp")
        assert expires_at - issued_at == CHAT_TOKEN_LIFETIME_SECONDS
        assert str(sphere.pk) in claims.pop("spheres")
        assert claims.pop("jti")
        assert claims == {
            "iss": "ludamus",
            "aud": "parley-erasure",
            "sub": str(person.pk),
            "conversations": [],
        }
        (posthog,) = _calls_to(calls, POSTHOG_DELETE)
        assert posthog.headers["Authorization"] == "Bearer phx_personal"
        assert json.loads(posthog.body) == {
            "distinct_ids": [distinct_id(person.pk)],
            "delete_events": True,
            "delete_recordings": True,
        }
        (token,) = _calls_to(calls, f"{AUTH0}/oauth/token")
        assert json.loads(token.body) == {
            "grant_type": "client_credentials",
            "client_id": "m2m-client",
            "client_secret": "m2m-secret",
            "audience": f"{AUTH0}/api/v2/",
        }

    @pytest.mark.usefixtures("services_on")
    def test_a_failed_service_keeps_the_account_deactivated_for_a_retry(
        self, staff_client, person
    ):
        with responses.RequestsMock(assert_all_requests_are_fired=True) as mock:
            _mock_all_services(mock, posthog_status=HTTPStatus.FORBIDDEN)
            response = staff_client.post(_erase_url(person))

        assert_response(
            response,
            HTTPStatus.FOUND,
            url=f"{ERASURE}?account={person.slug}",
            messages=[
                (messages.SUCCESS, "Chat: messages, reactions and read marks erased."),
                (
                    messages.ERROR,
                    (
                        "Analytics: PostHog refused the deletion (HTTP 403)."
                        " Check its key, then erase again."
                    ),
                ),
                (messages.SUCCESS, "Sign-in: the Auth0 user is deleted."),
                (
                    messages.WARNING,
                    (
                        "Account: kept, but deactivated, until every service above"
                        " is erased. Erase it again."
                    ),
                ),
            ],
        )
        person.refresh_from_db()
        assert person.is_active is False

    @pytest.mark.usefixtures("services_off")
    def test_services_not_in_use_here_are_skipped(self, staff_client, person):
        with responses.RequestsMock(assert_all_requests_are_fired=True):
            response = staff_client.post(_erase_url(person))

        assert_response(
            response,
            HTTPStatus.FOUND,
            url=ERASURE,
            messages=[
                (messages.INFO, "Chat: not in use here, nothing to erase."),
                (messages.INFO, "Analytics: not in use here, nothing to erase."),
                (messages.INFO, "Sign-in: not in use here, nothing to erase."),
                (messages.SUCCESS, "Account: Ola and everything tied to it deleted."),
            ],
        )
        assert not User.objects.filter(pk=person.pk).exists()

    @pytest.mark.usefixtures("services_off")
    def test_auth0_on_without_management_keys_fails_loudly(
        self, staff_client, person, settings
    ):
        settings.AUTH0_DOMAIN = "tenant.example.com"
        settings.AUTH0_MANAGEMENT_CLIENT_ID = ""
        settings.AUTH0_MANAGEMENT_CLIENT_SECRET = ""

        with responses.RequestsMock(assert_all_requests_are_fired=True):
            response = staff_client.post(_erase_url(person))

        assert_response(
            response,
            HTTPStatus.FOUND,
            url=f"{ERASURE}?account={person.slug}",
            messages=[
                (messages.INFO, "Chat: not in use here, nothing to erase."),
                (messages.INFO, "Analytics: not in use here, nothing to erase."),
                (
                    messages.ERROR,
                    (
                        "Sign-in: erasure is not set up. Add the Auth0 management"
                        " keys to the settings, then erase again."
                    ),
                ),
                (
                    messages.WARNING,
                    (
                        "Account: kept, but deactivated, until every service above"
                        " is erased. Erase it again."
                    ),
                ),
            ],
        )
        assert User.objects.filter(pk=person.pk, is_active=False).exists()

    @pytest.mark.usefixtures("services_off")
    def test_a_companion_has_no_sign_in_to_delete(self, staff_client, settings):
        settings.AUTH0_DOMAIN = "tenant.example.com"
        companion = UserFactory(
            name="Kuba", user_type="connected", manager=UserFactory()
        )

        with responses.RequestsMock(assert_all_requests_are_fired=True):
            response = staff_client.post(_erase_url(companion))

        assert_response(
            response,
            HTTPStatus.FOUND,
            url=ERASURE,
            messages=[
                (messages.INFO, "Chat: not in use here, nothing to erase."),
                (messages.INFO, "Analytics: not in use here, nothing to erase."),
                (messages.INFO, "Sign-in: this account never signed in."),
                (messages.SUCCESS, "Account: Kuba and everything tied to it deleted."),
            ],
        )

    def test_staff_cannot_erase_their_own_account(self, staff_client, staff_user):
        response = staff_client.post(_erase_url(staff_user))

        assert_response(
            response,
            HTTPStatus.FOUND,
            url=ERASURE,
            messages=[
                (messages.ERROR, "This is your own account. Ask someone else on staff.")
            ],
        )
        assert User.objects.filter(pk=staff_user.pk, is_active=True).exists()

    def test_an_unknown_account_is_a_404(self, staff_client):
        assert_response_404(
            staff_client.post(reverse("web:staff:erase", kwargs={"slug": "nobody"}))
        )
