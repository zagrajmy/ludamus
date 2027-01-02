"""Listings on the looking-for-group board: who is sought, to do what, when."""

from datetime import datetime, timedelta
from enum import StrEnum
from typing import TYPE_CHECKING, NotRequired, Protocol, TypedDict

from pydantic import BaseModel

if TYPE_CHECKING:
    from ludamus.pacts.images import UploadedFileProtocol

LISTING_TITLE_MAX_LENGTH = 255
LISTING_TEXT_MAX_LENGTH = 255
LISTING_MESSAGE_MAX_LENGTH = 1000


class ListingSeeking(StrEnum):
    PLAYERS = "players"
    GM = "gm"


class ListingStatus(StrEnum):
    DRAFT = "draft"
    OPEN = "open"
    CLOSED = "closed"


class ListingContact(StrEnum):
    DISCORD = "discord"
    EMAIL = "email"


class ListingResponseStatus(StrEnum):
    WAITING = "waiting"
    INVITED = "invited"
    DECLINED = "declined"
    NOT_CHOSEN = "not_chosen"


class ListingResponseStage(StrEnum):
    # NOTE: read, not stored. Joined comes from the party, where accepting,
    # joining by link, leaving and removal happen, and wins over the stored
    # status. Invited reads as waiting once the membership behind it is gone.
    WAITING = "waiting"
    INVITED = "invited"
    JOINED = "joined"
    DECLINED = "declined"
    NOT_CHOSEN = "not_chosen"


class ListingResponseTab(StrEnum):
    WAITING = "waiting"
    INVITED = "invited"
    JOINED = "joined"
    DECLINED = "declined"


class ListingTagDTO(BaseModel):
    pk: int
    name: str


class ListingDTO(BaseModel):
    pk: int
    sphere_id: int
    author_id: int
    author_name: str
    author_slug: str
    seeking: ListingSeeking
    title: str
    what: str
    description: str
    tags: list[ListingTagDTO]
    seats: int | None
    medium: str
    place: str
    starts_at: datetime | None
    when_text: str
    contact: ListingContact
    status: ListingStatus
    opened_at: datetime | None
    header_image_url: str
    header_image_original_name: str
    party_id: int | None
    party_formed: bool


class ListingBoardRowDTO(BaseModel):
    pk: int
    status: ListingStatus
    title: str
    what: str
    tag_ids: list[int]


class BoardFiltersDict(TypedDict):
    seeking: ListingSeeking | None
    search: str
    tag_ids: list[int]
    show_closed: bool


class BoardTagFacetDTO(BaseModel):
    pk: int
    name: str
    count: int
    selected: bool
    expanded: bool
    children: list[BoardTagFacetDTO]


class BoardCategoryFacetDTO(BaseModel):
    slug: str
    name: str
    tags: list[BoardTagFacetDTO]


class BoardSearchDTO(BaseModel):
    listing_ids: list[int]
    facets: list[BoardCategoryFacetDTO]


class ListingWriteDict(TypedDict):
    seeking: ListingSeeking
    title: str
    what: str
    description: str
    seats: int | None
    medium: str
    place: str
    starts_at: datetime | None
    when_text: str
    contact: ListingContact
    party_id: int | None
    header_image: NotRequired[UploadedFileProtocol | str]


class ListingCreateDict(ListingWriteDict):
    sphere_id: int
    author_id: int


class ListingPartyContactDTO(BaseModel):
    contact: ListingContact
    address: str


class ListingResponseDTO(BaseModel):
    pk: int
    listing_id: int
    user_id: int
    user_name: str
    user_slug: str
    avatar_url: str
    # NOTE: true when the listing's author shadowbanned this person.
    is_shadowbanned: bool = False
    message: str
    stage: ListingResponseStage
    decline_message: str
    creation_time: datetime
    party_name: str
    # NOTE: both contacts are shared only once the responder joined.
    contact: ListingPartyContactDTO | None
    author_contact: ListingPartyContactDTO | None

    @property
    def name(self) -> str:
        return self.user_name


class ListingResponseCreateDict(TypedDict):
    listing_id: int
    user_id: int
    message: str
    contact: ListingContact


class ListingNotification(BaseModel):
    recipient_user_id: int
    listing_id: int
    listing_title: str


class ListingDeclinedNotification(ListingNotification):
    message: str


class ListingInterestedNotification(ListingNotification):
    responder_name: str
    message: str


class ListingPartyInviteNotification(ListingNotification):
    party_name: str
    author_name: str


class ListingDetailDTO(BaseModel):
    listing: ListingDTO
    is_author: bool
    own_response: ListingResponseDTO | None
    can_respond: bool
    can_hide_author: bool
    waiting_count: int | None
    open_for_days: int
    party_members: list[str]


class ListingPartyChoiceDTO(BaseModel):
    pk: int
    name: str


class ListingPartyDTO(BaseModel):
    listings: list[ListingDTO]
    # NOTE: keyed by user id; holds only the contacts the viewer may see.
    contacts: dict[int, ListingPartyContactDTO]


class ListingResponsesDTO(BaseModel):
    listing: ListingDTO
    responses: list[ListingResponseDTO]
    counts: dict[ListingResponseTab, int]
    parties: list[ListingPartyChoiceDTO]


class ListingContactMissingError(Exception):
    """The contact the listing names is not on the author's profile."""

    def __init__(self, contact: ListingContact) -> None:
        super().__init__(contact)
        self.contact = contact


class ListingStatusError(Exception):
    """The listing or response has moved past the state the action starts from."""


class ListingLimit(StrEnum):
    PUBLISH = "listings published"
    CREATE = "listings created"
    RESPOND = "listing responses"


class ListingThrottledError(Exception):
    """The user is over a board limit; the action works again after `retry_in`."""

    def __init__(self, *, limit: ListingLimit, retry_in: timedelta) -> None:
        super().__init__(limit, retry_in)
        self.limit = limit
        self.retry_in = retry_in


class ListingRepositoryProtocol(Protocol):
    @staticmethod
    def create(data: ListingCreateDict) -> int: ...
    @staticmethod
    def update(pk: int, data: ListingWriteDict) -> None: ...
    @staticmethod
    def set_tags(*, pk: int, tag_ids: list[int]) -> None: ...
    @staticmethod
    def read(*, pk: int, sphere_id: int) -> ListingDTO: ...
    @staticmethod
    def read_authored(*, pk: int, sphere_id: int, author_id: int) -> ListingDTO: ...
    @staticmethod
    def lock(*, pk: int, sphere_id: int) -> ListingDTO: ...
    @staticmethod
    def lock_authored(*, pk: int, sphere_id: int, author_id: int) -> ListingDTO: ...
    @staticmethod
    def board_rows(
        *,
        sphere_id: int,
        seeking: ListingSeeking | None,
        statuses: list[ListingStatus],
        hidden_author_ids: set[int],
    ) -> list[ListingBoardRowDTO]: ...
    @staticmethod
    def created_since(*, author_id: int, since: datetime) -> list[datetime]: ...
    @staticmethod
    def read_many(pks: list[int]) -> list[ListingDTO]: ...
    @staticmethod
    def list_authored(*, sphere_id: int, author_id: int) -> list[ListingDTO]: ...
    @staticmethod
    def open(*, pk: int, at: datetime) -> None: ...
    @staticmethod
    def close(pk: int) -> None: ...
    @staticmethod
    def close_opened_before(cutoff: datetime) -> list[int]: ...
    @staticmethod
    def party_member_names(party_id: int) -> list[str]: ...
    @staticmethod
    def list_for_party(party_id: int) -> list[ListingDTO]: ...
    @staticmethod
    def led_parties(leader_id: int) -> list[ListingPartyChoiceDTO]: ...


class ListingResponseRepositoryProtocol(Protocol):
    @staticmethod
    def create(data: ListingResponseCreateDict) -> int: ...
    @staticmethod
    def read(*, pk: int, listing_id: int) -> ListingResponseDTO: ...
    @staticmethod
    def read_own(*, listing_id: int, user_id: int) -> ListingResponseDTO | None: ...
    @staticmethod
    def list_in_tab(
        *, listing_id: int, tab: ListingResponseTab
    ) -> list[ListingResponseDTO]: ...
    @staticmethod
    def count_by_tab(listing_id: int) -> dict[ListingResponseTab, int]: ...
    @staticmethod
    def waiting_user_ids(listing_id: int) -> list[int]: ...
    @staticmethod
    def decline(*, pk: int, message: str) -> None: ...
    @staticmethod
    def invite(*, pk: int, party_id: int) -> None: ...
    @staticmethod
    def dismiss_waiting(listing_ids: list[int]) -> list[ListingNotification]: ...
    @staticmethod
    def delete(pk: int) -> None: ...


class ListingNotifierProtocol(Protocol):
    def notify_listing_interested(
        self, notification: ListingInterestedNotification
    ) -> None: ...
    def notify_listing_declined(
        self, notification: ListingDeclinedNotification
    ) -> None: ...
    def notify_listing_not_chosen(self, notification: ListingNotification) -> None: ...
    def notify_listing_changed(self, notification: ListingNotification) -> None: ...
    def notify_listing_party_invited(
        self, notification: ListingPartyInviteNotification
    ) -> None: ...


class ListingServiceProtocol(Protocol):
    def create(
        self,
        data: ListingCreateDict,
        *,
        tag_ids: list[int],
        now: datetime,
        publish: bool,
    ) -> int: ...
    def update(
        self,
        *,
        pk: int,
        sphere_id: int,
        author_id: int,
        data: ListingWriteDict,
        tag_ids: list[int],
    ) -> None: ...
    def detail(
        self, *, pk: int, sphere_id: int, viewer_id: int | None
    ) -> ListingDetailDTO: ...
    def read_authored(
        self, *, pk: int, sphere_id: int, author_id: int
    ) -> ListingDTO: ...
    def search_board(
        self, *, sphere_id: int, filters: BoardFiltersDict, viewer_id: int | None
    ) -> BoardSearchDTO: ...
    def read_many(self, pks: list[int]) -> list[ListingDTO]: ...
    def contact_channels(self, user_id: int) -> list[ListingContact]: ...
    def authored(self, *, sphere_id: int, author_id: int) -> list[ListingDTO]: ...
    def publish(
        self, *, pk: int, sphere_id: int, author_id: int, now: datetime
    ) -> None: ...
    def close(self, *, pk: int, sphere_id: int, author_id: int) -> None: ...
    def reopen(
        self, *, pk: int, sphere_id: int, author_id: int, now: datetime
    ) -> None: ...
    def close_stale(self, now: datetime) -> int: ...
    def respond(
        self,
        *,
        pk: int,
        sphere_id: int,
        user_id: int,
        message: str,
        contact: ListingContact,
    ) -> None: ...
    def withdraw(self, *, pk: int, sphere_id: int, user_id: int) -> None: ...
    def decline(
        self, *, pk: int, sphere_id: int, author_id: int, response_id: int, message: str
    ) -> None: ...
    def add_to_party(
        self,
        *,
        pk: int,
        sphere_id: int,
        author_id: int,
        response_id: int,
        party_id: int | None,
    ) -> None: ...
    def responses(
        self, *, pk: int, sphere_id: int, author_id: int, tab: ListingResponseTab
    ) -> ListingResponsesDTO: ...
    def led_parties(self, author_id: int) -> list[ListingPartyChoiceDTO]: ...
    def party_listings(self, *, party_id: int, viewer_id: int) -> ListingPartyDTO: ...
    @staticmethod
    def open_for_days() -> int: ...
