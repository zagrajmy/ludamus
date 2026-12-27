from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest
from django.contrib.sites.models import Site
from django.db import connection

from ludamus.inits.services import Services
from ludamus.links.db.django.models import SphereMembership
from ludamus.pacts.sphere import SphereDomainUnavailableError
from tests.integration.conftest import UserFactory

_ROOT = "testserver"


def _provision(*, user_id, subdomain, barrier):
    try:
        barrier.wait(timeout=10)
        return Services().sphere_provisioning.provision(
            user_id=user_id, name="Dice Club", subdomain=subdomain, root_domain=_ROOT
        )
    except SphereDomainUnavailableError:
        return None
    finally:
        connection.close()


def _contend(requests):
    barrier = Barrier(len(requests))
    with ThreadPoolExecutor(max_workers=len(requests)) as pool:
        futures = [
            pool.submit(_provision, user_id=user_id, subdomain=label, barrier=barrier)
            for user_id, label in requests
        ]
        return [future.result(timeout=15) for future in futures]


@pytest.mark.postgres
@pytest.mark.usefixtures("transactional_db")
@pytest.mark.parametrize("second_label", ("dice-club", "another-club"))
def test_two_requests_by_one_organizer_resume_the_same_sphere(second_label):
    organizer = UserFactory()
    first, second = _contend(
        ((organizer.pk, "dice-club"), (organizer.pk, second_label))
    )

    assert first == second
    assert first in {f"dice-club.{_ROOT}", f"{second_label}.{_ROOT}"}
    assert list(
        Site.objects.filter(
            domain__in=[f"dice-club.{_ROOT}", f"{second_label}.{_ROOT}"]
        ).values_list("domain", flat=True)
    ) == [first]
    assert list(
        SphereMembership.objects.filter(user=organizer).values_list(
            "sphere__site__domain", flat=True
        )
    ) == [first]


@pytest.mark.postgres
@pytest.mark.usefixtures("transactional_db")
def test_two_organizers_cannot_claim_the_same_address():
    first = UserFactory()
    second = UserFactory()
    results = _contend(((first.pk, "dice-club"), (second.pk, "dice-club")))
    domain = f"dice-club.{_ROOT}"

    assert set(results) == {domain, None}
    winner = first if results[0] == domain else second
    assert list(
        SphereMembership.objects.filter(sphere__site__domain=domain).values_list(
            "user_id", flat=True
        )
    ) == [winner.pk]
