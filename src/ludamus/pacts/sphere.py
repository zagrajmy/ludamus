"""Multiverse subdomain DTOs and protocols.

Sphere-scoped concerns. First bounded context: Panel (sphere-scoped
backoffice). Split per `plans/hex_refactor.md` if the file grows past
~12 top-level members or 1000 lines.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum, auto
from typing import TYPE_CHECKING, Protocol, TypedDict

from pydantic import BaseModel, ConfigDict, Field

from ludamus.pacts.encounter import EncountersPolicy
from ludamus.pacts.ids import SiteId, SphereId

if TYPE_CHECKING:
    from ludamus.pacts.event import EventDTO
    from ludamus.pacts.images import UploadedFileProtocol
    from ludamus.pacts.user import UserDTO


class SphereDomainUnavailableError(Exception):
    """The requested host cannot be used for a new sphere."""


class SphereManagementLostError(Exception):
    """The account has already provisioned a sphere but no longer manages it."""


@dataclass(frozen=True)
class ProvisionedSphere:
    domain: str
    can_manage: bool


class SphereProvisioningRepositoryProtocol(Protocol):
    @staticmethod
    def lock_provisioner(*, user_id: int) -> None: ...
    @staticmethod
    def provisioned_sphere(*, user_id: int) -> ProvisionedSphere | None: ...
    @staticmethod
    def create_for_org(*, name: str, domain: str, user_id: int) -> SphereId: ...


class SphereProvisioningServiceProtocol(Protocol):
    def managed_domain(self, *, user_id: int) -> str | None: ...
    def provision(
        self, *, name: str, subdomain: str, root_domain: str, user_id: int
    ) -> str: ...


class SphereVisibility(StrEnum):
    PUBLIC = "public"
    UNLISTED = "unlisted"
    PRIVATE = "private"


class SphereRole(StrEnum):
    # Who someone is in a sphere. MANAGER is the historical "sphere manager";
    # COMMS is the read-mostly one. What each may do is
    # `specs.permissions.sphere_access` — never spelled out at a call site.
    MANAGER = "manager"
    COMMS = "comms"


class Capability(StrEnum):
    # An operation a role may be granted. A page names the capability its
    # buttons stand for; the specs table names who holds it. Only operations
    # where roles actually differ earn a member — everything else in the panel
    # is PANEL_WRITE.
    PANEL_WRITE = "panel_write"
    ERRATUM_ACK = "erratum_ack"
    # Deleting messages and muting people in every chat room of the sphere.
    CHAT_MODERATE = "chat_moderate"


class SphereAccessDTO(BaseModel):
    # Who someone is in a sphere and what that lets them do, answered in one
    # trip: the panel needs both on every request and the role lookup is a
    # query.
    role: SphereRole | None
    capabilities: frozenset[Capability]

    def allows(self, capability: Capability) -> bool:
        return capability in self.capabilities


class DuplicateConnectionDisplayNameError(Exception):
    pass


class ConnectionInUseError(Exception):
    pass


class SphereSettingsOutcome(StrEnum):
    """What a sphere-settings save did."""

    SAVED = auto()
    NEEDS_CONFIRMATION = auto()


class AnnouncementDTO(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    pk: int
    sphere_id: int
    title: str
    content: str
    is_published: bool
    notified_at: datetime | None
    creation_time: datetime
    modification_time: datetime


class AnnouncementData(BaseModel):
    title: str = Field(max_length=255)
    content: str = Field(max_length=50000)
    is_published: bool


class AnnouncementsRepositoryProtocol(Protocol):
    @staticmethod
    def list_for_sphere(sphere_id: int) -> list[AnnouncementDTO]: ...
    @staticmethod
    def list_published(sphere_id: int) -> list[AnnouncementDTO]: ...
    @staticmethod
    def get(sphere_id: int, pk: int) -> AnnouncementDTO: ...
    @staticmethod
    def create(sphere_id: int, data: AnnouncementData) -> AnnouncementDTO: ...
    @staticmethod
    def update(sphere_id: int, pk: int, data: AnnouncementData) -> AnnouncementDTO: ...
    @staticmethod
    def delete(sphere_id: int, pk: int) -> None: ...


class AnnouncementsServiceProtocol(Protocol):
    def list_for_sphere(self, sphere_id: int) -> list[AnnouncementDTO]: ...
    def list_published(self, sphere_id: int) -> list[AnnouncementDTO]: ...
    def get(self, sphere_id: int, pk: int) -> AnnouncementDTO: ...
    def create(self, sphere_id: int, data: AnnouncementData) -> AnnouncementDTO: ...
    def update(
        self, sphere_id: int, pk: int, data: AnnouncementData
    ) -> AnnouncementDTO: ...
    def delete(self, sphere_id: int, pk: int) -> None: ...


class ConnectionDTO(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    pk: int
    sphere_id: int
    display_name: str
    has_secret: bool


class ConnectionsRepositoryProtocol(Protocol):
    @staticmethod
    def list_for_sphere(sphere_id: int) -> list[ConnectionDTO]: ...
    @staticmethod
    def get(sphere_id: int, pk: int) -> ConnectionDTO: ...
    @staticmethod
    def create(sphere_id: int, display_name: str) -> ConnectionDTO: ...
    @staticmethod
    def update(sphere_id: int, pk: int, display_name: str) -> ConnectionDTO: ...
    @staticmethod
    def update_secret(sphere_id: int, pk: int, blob: bytes) -> None: ...
    @staticmethod
    def read_secret(sphere_id: int, pk: int) -> bytes: ...
    @staticmethod
    def delete(sphere_id: int, pk: int) -> None: ...


class EncryptorProtocol(Protocol):
    def encrypt(self, plaintext: bytes) -> bytes: ...


class DecryptionError(Exception):
    """The stored blob does not decrypt: corrupt, or written under another key."""


class DecryptorProtocol(Protocol):
    def decrypt(self, blob: bytes) -> bytes: ...


class ConnectionsServiceProtocol(Protocol):
    def list_for_sphere(self, sphere_id: int) -> list[ConnectionDTO]: ...
    def get(self, sphere_id: int, pk: int) -> ConnectionDTO: ...
    def create(
        self, sphere_id: int, display_name: str, secret_plaintext: bytes | None = None
    ) -> ConnectionDTO: ...
    def update(
        self,
        sphere_id: int,
        pk: int,
        display_name: str,
        secret_plaintext: bytes | None = None,
    ) -> ConnectionDTO: ...
    def delete(self, sphere_id: int, pk: int) -> None: ...


class SphereListItemDTO(BaseModel):
    pk: int
    name: str
    domain: str


class SphereDirectoryRepositoryProtocol(Protocol):
    @staticmethod
    def list_all() -> list[SphereListItemDTO]: ...


class SphereSettingsPatch(TypedDict, total=False):
    allow_facilitator_session_edit: bool
    require_session_space: bool
    parley_enabled: bool
    parley_organizers_enabled: bool
    parley_events_enabled: bool
    event_cover_buttons_at_bottom: bool
    visibility: SphereVisibility
    encounters_policy: EncountersPolicy


class SphereChatSettings(TypedDict):
    # The sphere's chat at all; its managers' own room; and whether its
    # events have a chat unless an event says otherwise.
    parley_enabled: bool
    parley_organizers_enabled: bool
    parley_events_enabled: bool


class SpherePanelServiceProtocol(Protocol):
    def manager_role(self, sphere_id: int, user_slug: str) -> SphereRole | None: ...
    def can_write_programme(self, sphere_id: int, user_slug: str) -> bool: ...
    def access(
        self, sphere_id: int, user_slug: str, *, is_superuser: bool
    ) -> SphereAccessDTO: ...
    def list_events(self, sphere_id: int) -> list[EventDTO]: ...
    def read(self, sphere_id: int) -> SphereDTO: ...
    def update_settings(
        self,
        sphere_id: int,
        *,
        allow_facilitator_session_edit: bool,
        chat: SphereChatSettings,
        event_cover_buttons_at_bottom: bool,
        encounters_policy: EncountersPolicy,
        require_session_space: bool | None = None,
        logo: UploadedFileProtocol | str | None = None,
        confirmed_encounters_disable: bool = False,
    ) -> SphereSettingsOutcome: ...
    def event_chat_on(self, *, sphere_id: int, event: EventDTO) -> bool: ...
    def patch_settings(
        self,
        sphere_id: int,
        *,
        changes: SphereSettingsPatch,
        confirmed_encounters_disable: bool = False,
    ) -> SphereSettingsOutcome: ...
    def update_logo(self, sphere_id: int, logo: UploadedFileProtocol | str) -> None: ...


class SitesServiceProtocol(Protocol):
    def read(self, sphere_id: int) -> SphereDTO: ...
    def read_by_domain(self, domain: str) -> SphereDTO: ...
    def list_spheres(self) -> list[SphereListItemDTO]: ...


class SiteDTO(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    domain: str
    name: str
    pk: SiteId


class SphereDTO(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    allow_facilitator_session_edit: bool = True
    require_session_space: bool = False
    parley_enabled: bool = True
    parley_organizers_enabled: bool = True
    parley_events_enabled: bool = False
    event_cover_buttons_at_bottom: bool = False
    visibility: SphereVisibility = SphereVisibility.PUBLIC
    encounters_policy: EncountersPolicy = EncountersPolicy.NONE
    name: str
    pk: SphereId
    site: SiteDTO
    logo_url: str = ""
    logo_original_name: str = ""


class SphereUpdateData(TypedDict, total=False):
    allow_facilitator_session_edit: bool
    require_session_space: bool
    parley_enabled: bool
    parley_organizers_enabled: bool
    parley_events_enabled: bool
    event_cover_buttons_at_bottom: bool
    visibility: SphereVisibility
    encounters_policy: str
    logo: UploadedFileProtocol | str


class SphereRepositoryProtocol(Protocol):
    @staticmethod
    def read_by_domain(domain: str) -> SphereDTO: ...
    @staticmethod
    def read(pk: int) -> SphereDTO: ...
    @staticmethod
    def manager_role(sphere_id: int, user_slug: str) -> SphereRole | None: ...
    @staticmethod
    def list_managers(sphere_id: int) -> list[UserDTO]: ...
    @staticmethod
    def update(sphere_id: int, data: SphereUpdateData) -> None: ...

    # Holds the sphere until the transaction ends, so its settings change one
    # save at a time.
    @staticmethod
    def lock(sphere_id: int) -> None: ...
