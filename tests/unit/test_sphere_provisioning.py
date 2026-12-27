from unittest.mock import create_autospec

import pytest

from ludamus.mills.sphere import SphereProvisioningService
from ludamus.pacts.sphere import (
    ProvisionedSphere,
    SphereDomainUnavailableError,
    SphereManagementLostError,
    SphereProvisioningRepositoryProtocol,
    SphereRole,
)
from ludamus.pacts.team import SphereTeamRepositoryProtocol
from tests.unit.factories import FakeTransaction


@pytest.fixture(name="repository")
def repository_fixture():
    repo = create_autospec(SphereProvisioningRepositoryProtocol, instance=True)
    repo.provisioned_sphere.return_value = None
    return repo


@pytest.fixture(name="team")
def team_fixture():
    return create_autospec(SphereTeamRepositoryProtocol, instance=True)


@pytest.fixture(name="service")
def service_fixture(repository, team):
    return SphereProvisioningService(
        transaction=FakeTransaction(), spheres=repository, team=team
    )


def test_managed_domain(service, repository):
    assert service.managed_domain(user_id=8) is None
    repository.provisioned_sphere.return_value = ProvisionedSphere(
        domain="dice-club.example.test", can_manage=True
    )
    assert service.managed_domain(user_id=8) == "dice-club.example.test"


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


def test_replay_resumes_existing_sphere_without_claiming_an_address(
    service, repository
):
    repository.provisioned_sphere.return_value = ProvisionedSphere(
        domain="dice-club.example.test", can_manage=True
    )
    assert (
        service.provision(
            name="Club", subdomain="other-club", root_domain="example.test", user_id=8
        )
        == "dice-club.example.test"
    )


def test_replay_does_not_restore_removed_manager_rights(service, repository, team):
    repository.provisioned_sphere.return_value = ProvisionedSphere(
        domain="dice-club.example.test", can_manage=False
    )
    with pytest.raises(SphereManagementLostError):
        service.provision(
            name="Club", subdomain="other-club", root_domain="example.test", user_id=8
        )
    repository.create_for_org.assert_not_called()
    team.add_member.assert_not_called()
