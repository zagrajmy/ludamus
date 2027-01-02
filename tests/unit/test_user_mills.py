from typing import TYPE_CHECKING

import pytest

from ludamus.mills.user import CompanionsService, ProfileService
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.user import AvatarSource, AvatarSourceUnavailableError, CompanionDTO
from tests.unit.factories import FakeTransaction, FakeUsers, user_dto

if TYPE_CHECKING:
    from ludamus.pacts.user import UserDTO


def _user_dto(**overrides) -> UserDTO:
    return user_dto(**{"slug": "auth0user", **overrides})


class FakeCompanions:
    def __init__(self):
        self.rows = {}

    def create(self, manager_slug, user_data):
        self.rows[manager_slug, user_data["slug"]] = CompanionDTO(
            **dict(_user_dto(slug=user_data["slug"], name=user_data.get("name", "")))
        )

    def read_all(self, manager_slug):
        return [
            dto for (manager, _), dto in self.rows.items() if manager == manager_slug
        ]

    def read(self, manager_slug, user_slug):
        try:
            return self.rows[manager_slug, user_slug]
        except KeyError:
            raise NotFoundError from None

    def delete(self, manager_slug, user_slug):
        del self.rows[manager_slug, user_slug]

    def update(self, manager_slug, user_slug, user_data):
        row = self.rows[manager_slug, user_slug]
        self.rows[manager_slug, user_slug] = row.model_copy(update=dict(user_data))


def _profile_service(users, avatar_url=None):
    return ProfileService(
        transaction=FakeTransaction(),
        users=users,
        avatar_url=avatar_url or (lambda email: f"https://gravatar/{email}"),
    )


class TestProfileService:
    def test_read_returns_the_user(self):
        users = FakeUsers(_user_dto())

        assert _profile_service(users).read("auth0user").slug == "auth0user"

    def test_read_unknown_user_raises(self):
        with pytest.raises(NotFoundError):
            _profile_service(FakeUsers()).read("nobody")

    def test_update_writes_the_data(self):
        users = FakeUsers(_user_dto())

        _profile_service(users).update("auth0user", {"name": "Renamed"})

        assert users.read("auth0user").name == "Renamed"

    def test_read_avatar_offers_the_sources_with_a_picture(self):
        users = FakeUsers(
            _user_dto(email="me@example.com", avatar_url="https://cdn/pic")
        )

        page = _profile_service(users).read_avatar("auth0user")

        assert (page.pictures, page.shown_source) == (
            {
                AvatarSource.PROVIDER: "https://cdn/pic",
                AvatarSource.GRAVATAR: "https://gravatar/me@example.com",
            },
            AvatarSource.PROVIDER,
        )

    def test_read_avatar_without_provider_picture_or_gravatar(self):
        users = FakeUsers(_user_dto())

        page = _profile_service(users, avatar_url=lambda _email: None).read_avatar(
            "auth0user"
        )

        assert (page.pictures, page.shown_source) == ({}, None)

    def test_set_avatar_source(self):
        users = FakeUsers(_user_dto(email="me@example.com"))

        _profile_service(users).set_avatar_source("auth0user", AvatarSource.GRAVATAR)

        assert users.read("auth0user").avatar_source is AvatarSource.GRAVATAR

    def test_set_avatar_source_refuses_a_photo_that_was_never_uploaded(self):
        users = FakeUsers(_user_dto(email="me@example.com"))

        with pytest.raises(AvatarSourceUnavailableError) as refused:
            _profile_service(users).set_avatar_source(
                "auth0user", AvatarSource.UPLOADED
            )

        assert refused.value.args == (AvatarSource.UPLOADED,)
        assert users.read("auth0user").avatar_source is AvatarSource.PROVIDER


class _Photo:
    name = "me.png"

    @staticmethod
    def read(size: int = -1) -> bytes:
        return b""[:size]


class TestProfileServicePhoto:
    def test_an_uploaded_photo_becomes_the_shown_avatar(self):
        users = FakeUsers(
            _user_dto(email="me@example.com", avatar_url="https://cdn/pic")
        )
        service = _profile_service(users)

        service.upload_avatar_photo("auth0user", _Photo())

        page = service.read_avatar("auth0user")
        assert (
            (page.shown_source, page.pictures[AvatarSource.UPLOADED])
            == (AvatarSource.UPLOADED, "/media/users/me.png")
        )

    def test_removing_the_photo_falls_back_and_keeps_the_choice(self):
        users = FakeUsers(
            _user_dto(email="me@example.com", avatar_url="https://cdn/pic")
        )
        service = _profile_service(users)
        service.upload_avatar_photo("auth0user", _Photo())

        service.remove_avatar_photo("auth0user")

        page = service.read_avatar("auth0user")
        assert (
            page.user.avatar_source,
            AvatarSource.UPLOADED in page.pictures,
            page.shown_source,
        ) == (AvatarSource.UPLOADED, False, AvatarSource.PROVIDER)


class TestCompanionsService:
    @staticmethod
    def _service():
        companions = FakeCompanions()
        return CompanionsService(FakeTransaction(), companions), companions

    def test_create_then_list_scoped_to_manager(self):
        service, _ = self._service()
        service.create(manager_slug="parent", user_data={"slug": "kid", "name": "Kid"})
        service.create(manager_slug="other", user_data={"slug": "stranger"})

        listed = service.list_companions("parent")

        assert [dto.slug for dto in listed] == ["kid"]
        assert listed[0].name == "Kid"

    def test_read_is_scoped_to_manager(self):
        service, _ = self._service()
        service.create(manager_slug="parent", user_data={"slug": "kid"})

        assert service.read(manager_slug="parent", user_slug="kid").slug == "kid"
        with pytest.raises(NotFoundError):
            service.read(manager_slug="other", user_slug="kid")

    def test_update_changes_the_row(self):
        service, _ = self._service()
        service.create(manager_slug="parent", user_data={"slug": "kid"})

        service.update(
            manager_slug="parent", user_slug="kid", user_data={"name": "Renamed"}
        )

        assert service.read(manager_slug="parent", user_slug="kid").name == "Renamed"

    def test_delete_removes_the_row(self):
        service, companions = self._service()
        service.create(manager_slug="parent", user_data={"slug": "kid"})

        service.delete(manager_slug="parent", user_slug="kid")

        assert not companions.rows
