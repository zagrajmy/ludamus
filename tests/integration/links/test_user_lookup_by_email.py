import pytest

from ludamus.links.db.django.party import PartyRepository
from ludamus.links.db.django.users import UserRepository
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.user import UserType
from tests.integration.conftest import UserFactory

_users = UserRepository(UserType.ACTIVE)


def test_an_address_finds_its_account_whatever_the_case():
    user = UserFactory(email="Marek@Example.com")

    assert _users.read_by_email("marek@EXAMPLE.com").pk == user.pk
    assert [
        found.pk for found in PartyRepository.find_invitable_users("marek@EXAMPLE.com")
    ] == [user.pk]


def test_a_blank_address_is_nobodys():
    UserFactory(email="")

    with pytest.raises(NotFoundError):
        _users.read_by_email("")
