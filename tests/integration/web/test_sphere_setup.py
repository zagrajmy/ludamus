from http import HTTPStatus
from unittest.mock import ANY

import pytest
from django.contrib import messages
from django.contrib.sites.models import Site
from django.test import Client
from django.urls import reverse

from ludamus.links.db.django.models import Event, Sphere, SphereMembership
from ludamus.pacts.sphere import SphereRole, SphereVisibility
from tests.integration.utils import assert_response

_FORM = {"name": "Dice Club", "subdomain": "dice-club"}
_HOST = "dice-club.testserver"
_SETUP_URL = reverse("sphere-setup")
_EDITOR_URL = reverse("panel:event-create")


def _assert_form(response):
    assert_response(
        response,
        HTTPStatus.OK,
        template_name="sphere/setup.html",
        context_data={"form": ANY, "root_domain": "testserver"},
    )


def _assert_handoff(response, url):
    assert_response(
        response,
        HTTPStatus.OK,
        template_name="components/continue_page.html",
        context_data={"redirect_to": url, "heading": "Your sphere is ready."},
    )


@pytest.fixture(name="setup_enabled")
def setup_enabled_fixture(settings):
    settings.SELF_SERVE_SPHERES_ENABLED = True


@pytest.mark.usefixtures("setup_enabled")
def test_setup_requires_login(client):
    url = f"/crowd/login-required/?next={_SETUP_URL}"
    assert_response(client.get(_SETUP_URL), HTTPStatus.FOUND, url=url)
    assert_response(client.post(_SETUP_URL, _FORM), HTTPStatus.FOUND, url=url)
    assert not Site.objects.filter(domain=_HOST).exists()


def test_setup_is_unavailable_when_disabled(client, settings, user):
    settings.SELF_SERVE_SPHERES_ENABLED = False
    client.force_login(user)
    assert client.post(_SETUP_URL, _FORM).status_code == HTTPStatus.NOT_FOUND
    assert not Site.objects.filter(domain=_HOST).exists()


@pytest.mark.usefixtures("setup_enabled")
def test_setup_requires_csrf_for_creation(user):
    client = Client(enforce_csrf_checks=True)
    client.force_login(user)
    assert client.post(_SETUP_URL, _FORM).status_code == HTTPStatus.FORBIDDEN
    assert not Site.objects.filter(domain=_HOST).exists()


@pytest.mark.usefixtures("setup_enabled")
def test_setup_creates_one_sphere_and_opens_its_event_panel(client, user):
    client.force_login(user)
    _assert_form(client.get(_SETUP_URL))
    assert not Site.objects.filter(domain=_HOST).exists()

    panel_url = f"http://{_HOST}{_EDITOR_URL}"
    _assert_handoff(client.post(_SETUP_URL, _FORM), panel_url)
    sphere = Sphere.objects.get(site__domain=_HOST)
    assert sphere.name == "Dice Club"
    assert sphere.visibility == SphereVisibility.UNLISTED
    assert list(
        SphereMembership.objects.filter(user=user).values_list("sphere_id", "role")
    ) == [(sphere.pk, SphereRole.MANAGER)]

    assert_response(client.get(_SETUP_URL), HTTPStatus.FOUND, url=panel_url)
    _assert_handoff(
        client.post(_SETUP_URL, _FORM | {"subdomain": "second-sphere"}), panel_url
    )
    assert not Site.objects.filter(domain="second-sphere.testserver").exists()

    response = client.post(
        _EDITOR_URL,
        {
            "name": "Dice Day",
            "slug": "dice-day",
            "start_time": "2027-11-05T17:00",
            "end_time": "2027-11-05T22:00",
        },
        HTTP_HOST=_HOST,
    )
    assert_response(
        response,
        HTTPStatus.FOUND,
        messages=[(
            messages.SUCCESS,
            "Created Dice Day. It stays hidden until you publish it.",
        )],
        url=reverse("panel:event-index", kwargs={"slug": "dice-day"}),
    )
    assert Event.objects.get(sphere=sphere, slug="dice-day").publication_time is None


@pytest.mark.usefixtures("setup_enabled")
@pytest.mark.parametrize("subdomain", ("www", "two.labels", "-oops", "another"))
def test_setup_does_not_claim_invalid_or_existing_domains(client, user, subdomain):
    client.force_login(user)
    Site.objects.create(domain="ANOTHER.testserver", name="Existing site")
    response = client.post(_SETUP_URL, _FORM | {"subdomain": subdomain})
    _assert_form(response)
    assert "subdomain" in response.context_data["form"].errors
    assert not SphereMembership.objects.filter(user=user).exists()


@pytest.mark.usefixtures("setup_enabled")
def test_setup_cannot_claim_a_new_address_after_manager_role_is_removed(client, user):
    client.force_login(user)
    _assert_handoff(client.post(_SETUP_URL, _FORM), f"http://{_HOST}{_EDITOR_URL}")
    SphereMembership.objects.filter(user=user).delete()

    for response in (
        client.get(_SETUP_URL),
        client.post(_SETUP_URL, _FORM | {"subdomain": "second-sphere"}),
    ):
        assert_response(
            response,
            HTTPStatus.OK,
            template_name="sphere/setup.html",
            context_data={"form": None},
        )
    assert not Site.objects.filter(domain="second-sphere.testserver").exists()
    assert not SphereMembership.objects.filter(user=user).exists()


@pytest.mark.usefixtures("setup_enabled")
def test_setup_cannot_be_submitted_on_another_sphere(client, user, settings):
    client.force_login(user)
    site = Site.objects.create(
        domain=f"other-sphere.{settings.ROOT_DOMAIN}", name="Other sphere"
    )
    Sphere.objects.create(site=site, name="Other sphere")
    response = client.post(_SETUP_URL, _FORM, HTTP_HOST=site.domain)
    assert response.status_code == HTTPStatus.NOT_FOUND
    assert not SphereMembership.objects.filter(user=user).exists()
