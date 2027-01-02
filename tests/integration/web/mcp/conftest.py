import pytest

from ludamus.gates.web.django.mcp.tokens import (
    mint_organizer_token,
    mint_sphere_organizer_token,
)
from tests.integration.conftest import UserFactory


@pytest.fixture(name="manager")
def manager_fixture(sphere):
    user = UserFactory(username="orgmanager")
    sphere.managers.add(user)
    return user


@pytest.fixture(name="org_token")
def org_token_fixture(manager, sphere, event):
    return mint_organizer_token(
        user_id=manager.pk, sphere_id=sphere.pk, event_id=event.pk
    )


@pytest.fixture(name="sphere_token")
def sphere_token_fixture(manager, sphere):
    return mint_sphere_organizer_token(user_id=manager.pk, sphere_id=sphere.pk)
