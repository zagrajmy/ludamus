from concurrent.futures import ThreadPoolExecutor

import pytest
from django.contrib.auth.hashers import make_password
from django.db import connection
from django.test import Client
from django.urls import reverse

from ludamus.links.db.django.models import EncounterRSVP
from ludamus.links.db.django.repositories.encounter import EncounterRSVPRepository
from tests.integration.conftest import EncounterFactory, UserFactory
from tests.integration.rendezvous import Rendezvous


def _hold_signups(monkeypatch, rendezvous):
    # Every signup waits at the rendezvous first, after its room check has run.
    create = EncounterRSVPRepository.create

    def held_create(encounter_id, user_id):
        rendezvous()
        return create(encounter_id, user_id)

    monkeypatch.setattr(EncounterRSVPRepository, "create", staticmethod(held_create))


def _player(username):
    return UserFactory(
        username=username, email=f"{username}@example.com", password=make_password(None)
    )


def _sign_up_at_once(encounter, players):
    url = reverse(
        "web:notice-board:encounter-rsvp", kwargs={"share_code": encounter.share_code}
    )

    def post(player, address):
        client = Client()
        client.force_login(player)
        try:
            # NOTE: one address may sign up once per throttle window.
            return client.post(url, headers={"CF-Connecting-IP": address})
        finally:
            connection.close()

    with ThreadPoolExecutor(max_workers=len(players)) as pool:
        futures = [
            pool.submit(post, player, f"203.0.113.{number}")
            for number, player in enumerate(players, start=1)
        ]
        return [future.result() for future in futures]


@pytest.mark.postgres
@pytest.mark.usefixtures("transactional_db")
class TestSignupsSerialisePerEncounter:
    def test_two_signups_for_the_last_spot_take_it_once(self, monkeypatch, sphere):
        encounter = EncounterFactory(sphere=sphere, max_participants=1)
        players = [_player("first"), _player("second")]
        _hold_signups(monkeypatch, Rendezvous())

        _sign_up_at_once(encounter, players)

        assert EncounterRSVP.objects.filter(encounter=encounter).count() == 1
