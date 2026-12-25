from unittest.mock import create_autospec

import pytest

from ludamus.mills.sphere import SphereProvisioningService
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.sphere import (
    SphereAlreadyProvisionedError,
    SphereDomainUnavailableError,
    SphereProvisioningRepositoryProtocol,
    SphereRole,
)
from ludamus.pacts.team import SphereTeamRepositoryProtocol
from tests.unit.factories import FakeTransaction


@pytest.fixture
def repository():
    return create_autospec(SphereProvisioningRepositoryProtocol, instance=True)


@pytest.fixture
def team():
    return create_autospec(SphereTeamRepositoryProtocol, instance=True)


@pytest.fixture
def service(repository, team):
    return SphereProvisioningService(
        transaction=FakeTransaction(), spheres=repository, team=team
    )


def test_provisioned_domain(service, repository):
    repository.provisioned_domain.return_value = "dice-club.example.test"
    assert service.provisioned_domain(user_id=8) == "dice-club.example.test"
    repository.provisioned_domain.assert_called_once_with(user_id=8)


def test_provision_grants_only_membership_of_new_sphere(service, repository, team):
    repository.create_for_org.return_value = 22
    assert (
        service.provision(
            name="Dice Club",
            subdomain="dice-club",
            root_domain="example.test",
            user_id=8,
        )
        == "dice-club.example.test"
    )
    repository.create_for_org.assert_called_once_with(
        name="Dice Club", domain="dice-club.example.test", user_id=8
    )
    team.add_member.assert_called_once_with(
        sphere_id=22, user_id=8, role=SphereRole.MANAGER
    )


@pytest.mark.parametrize(
    "subdomain", ("WWW", "www", "two.labels", "xn--lookalike", "a" * 64)
)
def test_provision_rejects_reserved_or_invalid_labels(service, repository, subdomain):
    with pytest.raises(SphereDomainUnavailableError):
        service.provision(
            name="Club", subdomain=subdomain, root_domain="example.test", user_id=8
        )
    repository.create_for_org.assert_not_called()


def test_provision_rejects_too_long_domains(service, repository):
    with pytest.raises(SphereDomainUnavailableError):
        service.provision(
            name="Club", subdomain="a" * 63, root_domain="b" * 40 + ".test", user_id=8
        )
    repository.create_for_org.assert_not_called()


def test_concurrent_replay_resumes_existing_sphere(service, repository):
    repository.create_for_org.side_effect = SphereAlreadyProvisionedError
    repository.provisioned_domain.return_value = "dice-club.example.test"
    assert (
        service.provision(
            name="Club", subdomain="other-club", root_domain="example.test", user_id=8
        )
        == "dice-club.example.test"
    )


def test_replay_does_not_restore_removed_manager_rights(service, repository, team):
    repository.create_for_org.side_effect = SphereAlreadyProvisionedError
    repository.provisioned_domain.return_value = None
    with pytest.raises(NotFoundError):
        service.provision(
            name="Club", subdomain="other-club", root_domain="example.test", user_id=8
        )
    team.add_member.assert_not_called()
