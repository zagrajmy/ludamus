from django.contrib.sites.models import Site
from django.db import IntegrityError
from django.db.models import ProtectedError

from ludamus.links.db.django.models import (
    Announcement,
    Connection,
    Sphere,
    SphereMembership,
)
from ludamus.links.db.django.repositories.constraints import violates_constraint
from ludamus.links.db.django.repositories.storage import save_replacing_files
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.ids import SphereId
from ludamus.pacts.sphere import (
    AnnouncementData,
    AnnouncementDTO,
    AnnouncementsRepositoryProtocol,
    ConnectionDTO,
    ConnectionInUseError,
    ConnectionsRepositoryProtocol,
    DuplicateConnectionDisplayNameError,
    SphereAlreadyProvisionedError,
    SphereDirectoryRepositoryProtocol,
    SphereDomainUnavailableError,
    SphereDTO,
    SphereListItemDTO,
    SphereProvisioningRepositoryProtocol,
    SphereRepositoryProtocol,
    SphereRole,
    SphereUpdateData,
    SphereVisibility,
)
from ludamus.pacts.user import SphereDomainRepositoryProtocol, UserDTO


class SphereRepository(
    SphereRepositoryProtocol,
    SphereDirectoryRepositoryProtocol,
    SphereDomainRepositoryProtocol,
    SphereProvisioningRepositoryProtocol,
):
    @staticmethod
    def provisioned_domain(*, user_id: int) -> str | None:
        domain: str | None = (
            SphereMembership.objects.filter(
                user_id=user_id,
                role=SphereRole.MANAGER,
                sphere__provisioned_by_id=user_id,
            )
            .values_list("sphere__site__domain", flat=True)
            .first()
        )
        return domain

    @staticmethod
    def create_for_org(*, name: str, domain: str, user_id: int) -> SphereId:
        if Site.objects.filter(domain__iexact=domain).exists():
            raise SphereDomainUnavailableError
        try:
            site = Site.objects.create(domain=domain, name=name[:50])
        except IntegrityError as exc:
            if violates_constraint(
                exc,
                "django_site_domain_a2e37b91_uniq",
                "UNIQUE constraint failed: django_site.domain",
            ):
                raise SphereDomainUnavailableError from exc
            raise
        try:
            sphere = Sphere.objects.create(
                name=name,
                site=site,
                provisioned_by_id=user_id,
                visibility=SphereVisibility.UNLISTED,
            )
        except IntegrityError as exc:
            if violates_constraint(
                exc,
                "sphere_one_self_serve_per_account",
                "UNIQUE constraint failed: sphere.provisioned_by_id",
            ):
                raise SphereAlreadyProvisionedError from exc
            raise
        return SphereId(sphere.pk)

    @staticmethod
    def domain_exists(domain: str) -> bool:
        return Sphere.objects.filter(site__domain=domain).exists()

    @staticmethod
    def list_all() -> list[SphereListItemDTO]:
        return [
            SphereListItemDTO(pk=sphere.pk, name=sphere.name, domain=sphere.site.domain)
            for sphere in Sphere.objects.select_related("site").order_by("name")
        ]

    @staticmethod
    def read_by_domain(domain: str) -> SphereDTO:
        try:
            sphere = Sphere.objects.select_related("site").get(site__domain=domain)
        except Sphere.DoesNotExist as exception:
            raise NotFoundError from exception

        return SphereDTO.model_validate(sphere)

    @staticmethod
    def read(pk: int) -> SphereDTO:
        try:
            sphere = Sphere.objects.select_related("site").get(id=pk)
        except Sphere.DoesNotExist as exception:
            raise NotFoundError from exception

        return SphereDTO.model_validate(sphere)

    @staticmethod
    def lock(sphere_id: int) -> None:
        list(Sphere.objects.select_for_update().filter(pk=sphere_id).values_list("pk"))

    @staticmethod
    def manager_role(sphere_id: int, user_slug: str) -> SphereRole | None:
        role = (
            SphereMembership.objects.filter(sphere_id=sphere_id, user__slug=user_slug)
            .values_list("role", flat=True)
            .first()
        )
        return SphereRole(role) if role else None

    @staticmethod
    def list_managers(sphere_id: int) -> list[UserDTO]:
        # Only managers: this list is who a track can be handed to, and a
        # comms member has no business owning one.
        memberships = list(
            SphereMembership.objects.filter(
                sphere_id=sphere_id, role=SphereRole.MANAGER
            )
            .select_related("user")
            .order_by("user__name")
        )
        # An empty result is the only case a missing sphere can hide behind, so
        # the existence probe runs there and nowhere else.
        if not memberships and not Sphere.objects.filter(pk=sphere_id).exists():
            raise NotFoundError
        return [UserDTO.model_validate(m.user) for m in memberships]

    @staticmethod
    def update(sphere_id: int, data: SphereUpdateData) -> None:
        try:
            sphere = Sphere.objects.get(id=sphere_id)
        except Sphere.DoesNotExist as exception:
            raise NotFoundError from exception

        save_replacing_files(sphere, data)


# A plain unique constraint: SQLite names the columns rather than the index.
_CONNECTION_UNIQUE_DISPLAY_NAME_MARKERS = (
    "connection_unique_display_name_per_sphere",
    "UNIQUE constraint failed: connection.sphere_id, connection.display_name",
)


def is_connection_display_name_conflict(exc: IntegrityError) -> bool:
    return violates_constraint(exc, *_CONNECTION_UNIQUE_DISPLAY_NAME_MARKERS)


class AnnouncementsRepository(AnnouncementsRepositoryProtocol):
    @staticmethod
    def list_for_sphere(sphere_id: int) -> list[AnnouncementDTO]:
        return [
            AnnouncementDTO.model_validate(a)
            for a in Announcement.objects.filter(sphere_id=sphere_id)
        ]

    @staticmethod
    def list_published(sphere_id: int) -> list[AnnouncementDTO]:
        return [
            AnnouncementDTO.model_validate(a)
            for a in Announcement.objects.filter(sphere_id=sphere_id, is_published=True)
        ]

    @staticmethod
    def get(sphere_id: int, pk: int) -> AnnouncementDTO:
        try:
            announcement = Announcement.objects.get(pk=pk, sphere_id=sphere_id)
        except Announcement.DoesNotExist as exc:
            raise NotFoundError from exc
        return AnnouncementDTO.model_validate(announcement)

    @staticmethod
    def create(sphere_id: int, data: AnnouncementData) -> AnnouncementDTO:
        announcement = Announcement.objects.create(
            sphere_id=sphere_id,
            title=data.title,
            content=data.content,
            is_published=data.is_published,
        )
        return AnnouncementDTO.model_validate(announcement)

    @staticmethod
    def update(sphere_id: int, pk: int, data: AnnouncementData) -> AnnouncementDTO:
        try:
            announcement = Announcement.objects.get(pk=pk, sphere_id=sphere_id)
        except Announcement.DoesNotExist as exc:
            raise NotFoundError from exc
        announcement.title = data.title
        announcement.content = data.content
        announcement.is_published = data.is_published
        announcement.save(
            update_fields=["title", "content", "is_published", "modification_time"]
        )
        return AnnouncementDTO.model_validate(announcement)

    @staticmethod
    def delete(sphere_id: int, pk: int) -> None:
        deleted, _ = Announcement.objects.filter(pk=pk, sphere_id=sphere_id).delete()
        if not deleted:
            raise NotFoundError


class ConnectionsRepository(ConnectionsRepositoryProtocol):
    @staticmethod
    def list_for_sphere(sphere_id: int) -> list[ConnectionDTO]:
        return [
            ConnectionDTO.model_validate(c)
            for c in Connection.objects.filter(sphere_id=sphere_id).order_by(
                "display_name"
            )
        ]

    @staticmethod
    def get(sphere_id: int, pk: int) -> ConnectionDTO:
        try:
            connection = Connection.objects.get(pk=pk, sphere_id=sphere_id)
        except Connection.DoesNotExist as exc:
            raise NotFoundError from exc
        return ConnectionDTO.model_validate(connection)

    @staticmethod
    def create(sphere_id: int, display_name: str) -> ConnectionDTO:
        try:
            connection = Connection.objects.create(
                sphere_id=sphere_id, display_name=display_name
            )
        except IntegrityError as exc:
            if is_connection_display_name_conflict(exc):
                raise DuplicateConnectionDisplayNameError from exc
            raise
        return ConnectionDTO.model_validate(connection)

    @staticmethod
    def update(sphere_id: int, pk: int, display_name: str) -> ConnectionDTO:
        try:
            connection = Connection.objects.get(pk=pk, sphere_id=sphere_id)
        except Connection.DoesNotExist as exc:
            raise NotFoundError from exc
        connection.display_name = display_name
        try:
            connection.save(update_fields=["display_name"])
        except IntegrityError as exc:
            if is_connection_display_name_conflict(exc):
                raise DuplicateConnectionDisplayNameError from exc
            raise
        return ConnectionDTO.model_validate(connection)

    @staticmethod
    def update_secret(sphere_id: int, pk: int, blob: bytes) -> None:
        updated = Connection.objects.filter(pk=pk, sphere_id=sphere_id).update(
            secret=blob
        )
        if not updated:
            raise NotFoundError

    @staticmethod
    def read_secret(sphere_id: int, pk: int) -> bytes:
        try:
            connection = Connection.objects.only("secret").get(
                pk=pk, sphere_id=sphere_id
            )
        except Connection.DoesNotExist as exc:
            raise NotFoundError from exc
        return bytes(connection.secret)

    @staticmethod
    def delete(sphere_id: int, pk: int) -> None:
        try:
            deleted, _ = Connection.objects.filter(pk=pk, sphere_id=sphere_id).delete()
        except ProtectedError as exc:
            raise ConnectionInUseError from exc
        if not deleted:
            raise NotFoundError
