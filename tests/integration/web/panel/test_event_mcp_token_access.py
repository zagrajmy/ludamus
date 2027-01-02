from http import HTTPStatus

import pytest
from django.contrib import messages
from django.core import signing
from django.urls import reverse

from ludamus.gates.web.django.mcp.tokens import SIGNING_SALT
from ludamus.gates.web.django.panel import settings_tab_urls
from ludamus.links.db.django.models import SphereMembership
from ludamus.pacts.sphere import SphereRole
from tests.integration.conftest import EventFactory, SphereFactory
from tests.integration.utils import assert_login_required, assert_response
from tests.integration.web.panel.helpers import (
    READ_ONLY_ROLE_ERROR,
    assert_event_not_found,
    assert_not_a_manager,
    panel_context,
)


def _url(event):
    return reverse("panel:event-mcp-token", kwargs={"slug": event.slug})


def _expected_context(event, *, token=None, sphere_token=False, can_generate=True):
    return {
        **panel_context(event, active_nav="settings"),
        "active_tab": "mcp",
        "tab_urls": settings_tab_urls(event.slug),
        "token": token,
        "sphere_token": sphere_token,
        "can_generate": can_generate,
        "endpoint_url": "http://testserver/mcp/organizer/",
        "token_max_age_days": 30,
    }


def _assert_reveal(response, event, *, sphere_token):
    token = response.context["token"]
    assert_response(
        response,
        HTTPStatus.OK,
        template_name="panel/mcp-token.html",
        context_data=_expected_context(event, token=token, sphere_token=sphere_token),
        cache_control={
            "max-age=0",
            "no-cache",
            "no-store",
            "must-revalidate",
            "private",
        },
    )
    return signing.loads(token, salt=SIGNING_SALT)


class TestEventMcpTokenAccess:
    def test_redirects_anonymous_user_to_login(self, client, event):
        url = _url(event)

        response = client.get(url)

        assert_login_required(response, url)

    def test_rejects_authenticated_non_manager(self, authenticated_client, event):
        response = authenticated_client.get(_url(event))

        assert_not_a_manager(response)

    def test_rejects_event_from_another_sphere(self, panel_client):
        foreign = EventFactory(sphere=SphereFactory(), slug="foreign-event")

        response = panel_client.get(_url(foreign))

        assert_event_not_found(response)

    @pytest.mark.parametrize("data", ({}, {"scope": "sphere_organizer"}))
    def test_refuses_to_mint_for_an_event_from_another_sphere(
        self, panel_client, data, monkeypatch
    ):
        foreign = EventFactory(sphere=SphereFactory(), slug="foreign-event")
        view = "ludamus.gates.web.django.event.panel.views.mcp_token"
        minted = []
        for name in ("mint_organizer_token", "mint_sphere_organizer_token"):
            monkeypatch.setattr(
                f"{view}.{name}", lambda **kwargs: minted.append(kwargs)
            )

        response = panel_client.post(_url(foreign), data)

        assert_event_not_found(response)
        assert not minted

    def test_query_string_cannot_mint_a_sphere_token(self, panel_client, event):
        response = panel_client.get(_url(event), {"scope": "sphere_organizer"})

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/mcp-token.html",
            context_data=_expected_context(event),
        )

    def test_read_only_role_cannot_generate_tokens(
        self, authenticated_client, active_user, sphere, event
    ):
        SphereMembership.objects.create(
            sphere=sphere, user=active_user, role=SphereRole.COMMS
        )

        response = authenticated_client.get(_url(event))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/mcp-token.html",
            context_data=_expected_context(event, can_generate=False),
        )

        response = authenticated_client.post(_url(event), {"scope": "sphere_organizer"})

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.ERROR, READ_ONLY_ROLE_ERROR)],
            url="/",
        )

    @pytest.mark.parametrize("scope", ("maintainer", ["organizer", "sphere_organizer"]))
    def test_rejects_unknown_or_ambiguous_scope(self, panel_client, event, scope):
        response = panel_client.post(_url(event), {"scope": scope})

        assert_response(response, HTTPStatus.BAD_REQUEST)

    def test_default_mints_exact_event_scoped_token(
        self, authenticated_client, event, panel_access_user
    ):
        response = authenticated_client.post(_url(event))

        assert _assert_reveal(response, event, sphere_token=False) == {
            "user_id": panel_access_user.pk,
            "scope": "organizer",
            "sphere_id": event.sphere_id,
            "event_id": event.pk,
        }

    def test_sphere_token_uses_current_sphere(
        self, authenticated_client, event, panel_access_user
    ):
        response = authenticated_client.post(
            _url(event), {"scope": "sphere_organizer", "sphere_id": SphereFactory().pk}
        )

        assert _assert_reveal(response, event, sphere_token=True) == {
            "user_id": panel_access_user.pk,
            "scope": "sphere_organizer",
            "sphere_id": event.sphere_id,
        }
