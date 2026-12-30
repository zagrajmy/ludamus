"""Protocols and DTOs for enrollment: waitlist promotion and anonymous flows.

Bottom-layer contracts consumed by the enrollment mills
(`WaitlistPromotionService`, `AnonymousEnrollmentService`). The services depend
on these ports (repositories, notifier, scheduler) so their decisions stay
unit-testable with fakes.
"""

import math
from dataclasses import dataclass
from datetime import datetime, timedelta
from enum import StrEnum, auto
from typing import TYPE_CHECKING, Literal, Protocol, Self, TypedDict

from pydantic import BaseModel, ConfigDict

if TYPE_CHECKING:
    from collections.abc import Iterable

    from ludamus.pacts.event import EventDTO
    from ludamus.pacts.ids import HasPk
    from ludamus.pacts.party import HeldSeatNotification
    from ludamus.pacts.user import UserDTO, UserRepositoryProtocol

# Sentinel for "no membership limit" so the whole-party fit check is a plain
# integer comparison in the pure selection invariant.
UNLIMITED_SLOTS = 1_000_000_000


class DatedWindow(Protocol):
    pk: int
    start_time: datetime
    end_time: datetime


def window_is_open(*, start_time: datetime, end_time: datetime, now: datetime) -> bool:
    # A window opens at its start and has closed by its end: the panel states
    # both as the moments enrollment begins and stops.
    return start_time <= now < end_time


def open_windows[W: DatedWindow](windows: Iterable[W], *, now: datetime) -> list[W]:
    return [
        window
        for window in windows
        if window_is_open(
            start_time=window.start_time, end_time=window.end_time, now=now
        )
    ]


def allowance_windows[W: DatedWindow](
    windows: Iterable[W], *, now: datetime
) -> list[W]:
    """Name the windows whose passes a waiting-list promotion spends.

    Returns:
        The windows open now; once every one has closed, the latest to end,
        so a waiter keeps the allowance they joined under.
    """
    listed = list(windows)
    if opened := open_windows(listed, now=now):
        return opened
    if not (ended := [window for window in listed if window.end_time <= now]):
        return []
    return [max(ended, key=_last_to_end)]


def _last_to_end(window: DatedWindow) -> tuple[datetime, int]:
    return (window.end_time, window.pk)


def email_domain(email: str) -> str:
    return email.split("@")[1] if "@" in email else ""


def seat_cap(*, participants_limit: int, percentage_slots: int) -> int:
    """Scale a session's limit by the share of it a window offers.

    Returns:
        The seats on offer, rounded up so a share never rounds a seat away.
    """
    return math.ceil(participants_limit * percentage_slots / 100)


class SessionSeatsDTO(BaseModel):
    """A session's seats as stored, and the cap the open windows put on them."""

    participants_limit: int
    # The most liberal share among the windows open now that can seat the
    # session; None when none can.
    seating_percentage: int | None
    # CONFIRMED and OFFERED rows both hold a seat: an offered seat must not be
    # handed out twice.
    enrolled_count: int

    @property
    def effective_participants_limit(self) -> int:
        # With no window seating the session its own limit stands: a waiting
        # list keeps moving after enrollment closes. A seat for one actor is a
        # different question, answered by EnrollmentPolicy.
        # NOTE: percentage_slots releases seats in stages while windows are
        # open; it does not reserve the remainder. Once every window has
        # closed the room's full limit applies again. #846 tried the opposite
        # reading and was reverted.
        return seat_cap(
            participants_limit=self.participants_limit,
            percentage_slots=(
                100 if self.seating_percentage is None else self.seating_percentage
            ),
        )

    @property
    def seats_left(self) -> int:
        return max(0, self.effective_participants_limit - self.enrolled_count)

    @property
    def is_full(self) -> bool:
        # "Full" means there was a seat and it is taken. A session that takes no
        # enrollment never had one, and calling it full would offer its viewers
        # a waiting list to join and warn a leaver that their seat passes to the
        # next person waiting.
        return (
            self.participants_limit != 0
            and self.enrolled_count >= self.effective_participants_limit
        )


class WaitingParticipantDTO(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    participation_id: int
    user_id: int
    # Party this seat was enrolled through; None for solo/legacy rows.
    party_id: int | None = None
    # Party leader sponsoring a login-less companion; None for a self-owned
    # account (a real user always spends their own allowance).
    sponsor_id: int | None
    full_name: str
    email: str
    creation_time: datetime
    # Re-validated against the session's current placement by the repo.
    has_conflict: bool
    # Remaining distinct-user membership slots for this participant's slot
    # owner in the event; UNLIMITED_SLOTS when no limit applies. Negative when
    # the household already holds more seats than passes.
    owner_slots_remaining: int
    # Already holds a seat elsewhere in the event, so the owner's allowance
    # counts them and promoting them spends no further slot.
    holds_event_seat: bool
    # Who is told about the seat — the sponsoring leader for a login-less
    # companion, otherwise the participant themselves. Shared across a party.
    recipient_user_id: int

    @property
    def effective_slot_owner(self) -> int:
        return self.sponsor_id if self.sponsor_id is not None else self.user_id

    @property
    def promotion_group_key(self) -> tuple[str, int]:
        # Seats enrolled through a party promote as that party; everything else
        # falls back to grouping by slot owner (a leader plus the companions
        # they enrolled without choosing a party still move together).
        if self.party_id is not None:
            return ("party", self.party_id)
        return ("owner", self.effective_slot_owner)


class PromotionStateDTO(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    session_id: int
    session_title: str
    event_slug: str
    start_time: datetime
    promotion_mode: PromotionMode
    offer_claim_window: timedelta
    host_ids: frozenset[int]
    seats: SessionSeatsDTO
    # WAITING participations, ordered FIFO by creation_time.
    waiting: list[WaitingParticipantDTO]
    # Players the presenter shadowbanned — ineligible for promotion.
    shadowbanned_user_ids: frozenset[int] = frozenset()


def distinct_recipients(candidates: Iterable[int]) -> list[int]:
    # One message per person, first mention wins: a party of real co-members
    # hears about its seats individually, while a leader sponsoring several
    # login-less companions still gets a single message.
    unique: dict[int, None] = dict.fromkeys(candidates)
    return list(unique)


class OfferDTO(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    session_id: int
    session_title: str
    event_slug: str
    # All participations sharing this offer (whole party).
    participant_ids: list[int]
    # Whose seats they are, in participant_ids order.
    user_ids: list[int]
    # Everyone who should hear about this offer: each real member for
    # themselves, the sponsoring leader for login-less companions. Distinct.
    recipients: list[int]
    offer_expires_at: datetime
    # On the claim path this is read under the session lock: someone linked
    # as a facilitator after the offer was made must not claim a seat at
    # their own table.
    host_ids: frozenset[int]


class PromotionResult(BaseModel):
    # participation ids moved straight to CONFIRMED (AUTO mode)
    promoted: list[int] = []
    # participation ids put on hold as OFFERED (OFFER_CLAIM mode)
    offered: list[int] = []


# "conflict": the offered seat overlaps one the member already holds, so it
# was released rather than claimed. "host": someone in the offer runs the
# session, so it was released the same way.
type ClaimFailure = Literal["not_found", "expired", "conflict", "host"]


class ClaimResult(BaseModel):
    success: bool
    session_id: int | None = None
    event_slug: str | None = None
    reason: ClaimFailure | None = None


class SeatHoldRequest(BaseModel):
    # A leader holding a seat for an ACCEPT_INVITES party member (RFC 0001
    # O-9): the member confirms via the claim link before the seat is theirs.
    session_id: int
    session_title: str
    user_id: int
    party_id: int | None
    actor_name: str


class HeldSeatData(BaseModel):
    # The OFFERED row a held seat materialises as.
    session_id: int
    user_id: int
    party_id: int | None
    offered_at: datetime
    offer_expires_at: datetime
    claim_token: str


class PromotionNotification(BaseModel):
    recipient_user_id: int
    session_id: int
    session_title: str
    event_slug: str


class OfferNotification(BaseModel):
    recipient_user_id: int
    session_id: int
    session_title: str
    event_slug: str
    claim_token: str
    offer_expires_at: datetime


class EnrollmentWindowData(BaseModel):
    start_time: datetime
    end_time: datetime
    percentage_slots: int
    limit_to_end_time: bool
    banner_text: str
    max_waitlist_sessions: int
    restrict_to_configured_users: bool
    allow_anonymous_enrollment: bool


class EnrollmentWindowDTO(EnrollmentWindowData):
    model_config = ConfigDict(from_attributes=True)

    pk: int
    event_id: int


class EnrollmentWindowRepositoryProtocol(Protocol):
    def list_for_event(self, event_id: int) -> list[EnrollmentWindowDTO]: ...
    def read(self, event_id: int, pk: int) -> EnrollmentWindowDTO | None: ...
    def create(
        self, event_id: int, data: EnrollmentWindowData
    ) -> EnrollmentWindowDTO: ...
    def update(
        self, *, event_id: int, pk: int, data: EnrollmentWindowData
    ) -> EnrollmentWindowDTO | None: ...
    def delete(self, event_id: int, pk: int) -> bool: ...


class InvalidEnrollmentWindowError(Exception):
    """Raised when a window's period is not a forward range."""


class EnrollmentSettingsServiceProtocol(Protocol):
    def list_windows(self, event_id: int) -> list[EnrollmentWindowDTO]: ...
    def read_window(self, event_id: int, pk: int) -> EnrollmentWindowDTO | None: ...
    def create_window(
        self, event_id: int, data: EnrollmentWindowData
    ) -> EnrollmentWindowDTO: ...
    def update_window(
        self, *, event_id: int, pk: int, data: EnrollmentWindowData
    ) -> EnrollmentWindowDTO | None: ...
    def delete_window(self, event_id: int, pk: int) -> bool: ...


class SeatHolderLockProtocol(Protocol):
    def lock_seat_holders(
        self, *, user_ids: Iterable[int], waiters_of: int | None = None
    ) -> None:
        """Lock the User rows of everyone whose seat the caller decides.

        Takes the people in `user_ids`, the waiters of session `waiters_of`
        when given, and the pass owner of each (the sponsoring manager of a
        login-less companion), in one statement ordered by primary key. The
        caller already holds the Session row lock and has read nothing it
        decides on yet; a caller that may refill the session in the same
        transaction passes `waiters_of`, so the refill asks for no new row.
        """


class ParticipationPromotionRepositoryProtocol(Protocol):
    def lock_and_read_state(self, session_id: int) -> PromotionStateDTO | None:
        """Lock the session row and its waiters, then read what promotion needs.

        Returns None when the session cannot accept promotions (gone / no
        agenda item). Counts CONFIRMED + OFFERED as occupying seats. An
        enrollment window is not required — freed seats still roll to the
        waitlist after sign-ups close.
        """

    def confirm(self, participation_ids: list[int]) -> None: ...

    def offer(
        self,
        participation_ids: list[int],
        *,
        offered_at: datetime,
        offer_expires_at: datetime,
        claim_token: str,
    ) -> None: ...

    def create_offered(self, seat: HeldSeatData) -> int: ...

    def read_offer_claim_window(self, session_id: int) -> timedelta: ...

    # The offer for the claim page to show; takes no lock.
    def peek_offer_by_token(self, token: str) -> OfferDTO | None: ...

    # The three offer reads take the seat locks for the caller's transaction:
    # the offer's Session row, the User rows of its party and of the session's
    # waiters, then the party's still-OFFERED rows.
    def read_offer_by_token(self, token: str) -> OfferDTO | None: ...

    def read_offer_by_participation(self, participation_id: int) -> OfferDTO | None: ...

    def read_offer_for_member(
        self, *, user_id: int, session_id: int
    ) -> OfferDTO | None: ...

    # One representative participation id per lapsed offered party (the caller
    # expands to the whole party from the shared claim token).
    def list_lapsed_offers(self, now: datetime) -> list[int]: ...

    def mark_claimed(
        self, participation_ids: list[int], *, claimed_at: datetime
    ) -> None: ...

    def drop(self, participation_ids: list[int]) -> None: ...

    def conflicted_user_ids(self, *, session_id: int, user_ids: list[int]) -> set[int]:
        """Who of `user_ids` holds an occupying seat overlapping the session."""


class UserNotifierProtocol(Protocol):
    def notify_promoted(self, notification: PromotionNotification) -> None: ...
    def notify_offered(self, notification: OfferNotification) -> None: ...
    def notify_offer_expired(self, notification: PromotionNotification) -> None: ...
    def notify_seat_held(self, notification: HeldSeatNotification) -> None: ...


class OfferExpirySchedulerProtocol(Protocol):
    def schedule_expiry(self, *, participation_id: int, run_at: datetime) -> None: ...


class GuestSeatData(BaseModel):
    # The CONFIRMED row a +N headcount guest materialises as.
    session_id: int
    user_id: int
    party_id: int | None
    enrolled_by_id: int


class EnrollmentParticipationRepositoryProtocol(Protocol):
    @staticmethod
    def occupying_user_ids(*, user_ids: list[int], event_id: int) -> set[int]: ...

    @staticmethod
    def create_confirmed(seat: GuestSeatData) -> None: ...


class TicketApiResolverProtocol(Protocol):
    """Finds the ticketing API an event is configured to use.

    An event with no ticketing integration (or an unusable one: bad config,
    missing connection, empty or undecryptable secret) gets a client that
    raises `MembershipAPIError`, so callers have one way to read "no answer
    available" instead of two.
    """

    def resolve(self, *, event_id: int, sphere_id: int) -> TicketAPIProtocol: ...


@dataclass(frozen=True)
class EnrollmentRepos:
    # The repos the enrollment service reads rosters and writes guest seats
    # through; `ticket_api_resolver` rides along because membership lookups
    # always accompany the config reads. Mirrors the `ImportRepos` bundle the
    # submissions services use to keep a many-repo constructor within the
    # argument-count limit.
    users: UserRepositoryProtocol
    anonymous_users: UserRepositoryProtocol
    enrollment_configs: EnrollmentConfigRepositoryProtocol
    participations: EnrollmentParticipationRepositoryProtocol
    ticket_api_resolver: TicketApiResolverProtocol
    windows: EnrollmentWindowRepositoryProtocol


class EnrollmentAccessDTO(BaseModel):
    """When the viewer may enroll, across the windows that apply to them.

    A restricted window is open for its configured users only, so the same
    event answers this differently per viewer. The open windows are named by
    id rather than counted, so a caller holding the windows that can seat one
    session asks about that session by intersecting the two sets.
    """

    open_window_ids: frozenset[int]
    # Start of the next window the viewer may use; None when none is coming.
    opens_at: datetime | None

    @property
    def can_enroll_now(self) -> bool:
        return bool(self.open_window_ids)

    def seats(self, window_ids: frozenset[int]) -> bool:
        """Answer whether one of those windows can seat this viewer now.

        Returns:
            True when a window that can seat the session is also open to them.
        """
        return bool(self.open_window_ids & window_ids)


# What a page with no enrollment window to offer reports: a proposal nobody
# can sign up for yet, a party's history read outside any event's windows.
NO_ENROLLMENT_ACCESS = EnrollmentAccessDTO(open_window_ids=frozenset(), opens_at=None)


class EnrollmentServiceProtocol(Protocol):
    def read_viewer(self, slug: str) -> UserDTO: ...

    def read_users(self, pks: list[int]) -> list[UserDTO]: ...

    def virtual_config(
        self, *, event: EventDTO, user_email: str
    ) -> VirtualEnrollmentConfig | None: ...

    def has_slot_access(self, *, event: EventDTO, user_email: str) -> bool: ...

    def access(
        self, *, event: EventDTO, viewer_slug: str | None
    ) -> EnrollmentAccessDTO: ...

    def can_enroll_users(
        self,
        *,
        users: list[UserDTO],
        event: EventDTO,
        virtual_config: VirtualEnrollmentConfig,
        users_to_enroll: list[UserDTO],
    ) -> bool: ...

    def get_used_slots(self, *, users: list[UserDTO], event: EventDTO) -> int: ...

    def get_vc_available_slots(
        self,
        *,
        users: list[UserDTO],
        event: EventDTO,
        virtual_config: VirtualEnrollmentConfig,
    ) -> int: ...

    def create_guests(
        self,
        *,
        session_id: int,
        count: int,
        party_id: int | None,
        enrolled_by_id: int,
        viewer_name: str,
    ) -> None: ...


class WaitlistPromotionServiceProtocol(Protocol):
    def fill_freed_seats(self, *, session_id: int) -> PromotionResult: ...
    def hold_seat(self, *, hold: SeatHoldRequest) -> None: ...
    def peek_offer(self, *, token: str) -> OfferDTO | None: ...
    def claim_offer(self, *, token: str) -> ClaimResult: ...
    def claim_member_offer(self, *, user_id: int, session_id: int) -> ClaimResult: ...
    def decline_offer(self, *, token: str) -> ClaimResult: ...
    def expire_offer(self, *, participation_id: int) -> PromotionResult: ...


class AnonymousEnrollmentErrorCode(StrEnum):
    EVENT_NOT_FOUND = "event_not_found"
    NOT_AVAILABLE_FOR_EVENT = "not_available_for_event"
    SESSION_NOT_FOUND = "session_not_found"
    # The session belongs to a different event than the visitor's anonymous
    # session was activated for.
    NOT_FOR_THIS_SESSION = "not_for_this_session"
    # The session has no agenda item, so there is nothing to enroll into.
    NO_ENROLLMENT_CONFIG = "no_enrollment_config"
    # Anonymous enrollment for this session is no longer (or not yet) open.
    ENROLLMENT_CLOSED = "enrollment_closed"
    # No code in the visitor's anonymous session state.
    SESSION_EXPIRED = "session_expired"
    USER_NOT_FOUND = "user_not_found"
    NAME_REQUIRED = "name_required"
    NO_ENROLLMENTS = "no_enrollments"


class AnonymousEnrollmentError(Exception):
    def __init__(
        self, code: AnonymousEnrollmentErrorCode, *, event_slug: str | None = None
    ) -> None:
        super().__init__(code.value)
        self.code = code
        # Where the visitor should be sent back to, when an event page is a
        # better landing spot than the index.
        self.event_slug = event_slug


class EnrollmentWindowSnapshot(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    percentage_slots: int
    max_waitlist_sessions: int = 0
    restrict_to_configured_users: bool = False
    allow_anonymous_enrollment: bool = False


class AnonymousEventDTO(BaseModel):
    event_id: int
    slug: str
    active_windows: list[EnrollmentWindowSnapshot]


class AnonymousSessionDTO(BaseModel):
    session_id: int
    event_id: int
    event_slug: str
    has_agenda_item: bool
    # True for a scheduled session on a track the public programme leaves out;
    # always False for a session with no agenda item.
    is_hidden: bool
    participants_limit: int
    eligible_windows: list[EnrollmentWindowSnapshot]
    title: str
    facilitator_name: str
    description: str
    min_age: int
    enrolled_count: int
    waiting_count: int
    # None when the session has no agenda item (nowhere assigned yet).
    space_name: str | None
    start_time: datetime | None
    end_time: datetime | None


class AnonymousSessionContextDTO(AnonymousSessionDTO):
    allows_anonymous_enrollment: bool
    effective_participants_limit: int

    @classmethod
    def from_session(
        cls,
        *,
        session: AnonymousSessionDTO,
        allows_anonymous_enrollment: bool,
        effective_participants_limit: int,
    ) -> Self:
        return cls(
            session_id=session.session_id,
            event_id=session.event_id,
            event_slug=session.event_slug,
            title=session.title,
            facilitator_name=session.facilitator_name,
            description=session.description,
            min_age=session.min_age,
            participants_limit=session.participants_limit,
            eligible_windows=session.eligible_windows,
            enrolled_count=session.enrolled_count,
            waiting_count=session.waiting_count,
            allows_anonymous_enrollment=allows_anonymous_enrollment,
            effective_participants_limit=effective_participants_limit,
            has_agenda_item=session.has_agenda_item,
            is_hidden=session.is_hidden,
            space_name=session.space_name,
            start_time=session.start_time,
            end_time=session.end_time,
        )


class SessionSeatingDTO(BaseModel):
    """A session's seats as read under its row lock, for the decision that holds it."""

    title: str
    participants_limit: int
    presenter_id: int | None = None
    host_ids: frozenset[int]
    # CONFIRMED and OFFERED rows: both hold a seat.
    enrolled_count: int
    eligible_windows: list[EnrollmentWindowSnapshot]


class AnonymousActivationDTO(BaseModel):
    code: str
    event_id: int
    event_slug: str


class AnonymousEnrollPageDTO(BaseModel):
    session: AnonymousSessionContextDTO
    user_name: str
    anonymous_code: str
    needs_user_data: bool
    enrollment_status: SessionParticipationStatus | None

    @property
    def is_enrolled(self) -> bool:
        return self.enrollment_status is not None


class AnonymousEnrollOutcome(StrEnum):
    ENROLLED = "enrolled"
    WAITLISTED = "waitlisted"
    CONFLICT = "conflict"


class AnonymousEnrollResultDTO(BaseModel):
    outcome: AnonymousEnrollOutcome
    session_title: str
    event_slug: str


class AnonymousCancelResultDTO(BaseModel):
    cancelled: bool
    session_title: str
    event_slug: str


class AnonymousLoadDTO(BaseModel):
    event_id: int
    event_slug: str
    site_id: int


class AnonymousEnrollmentRequestDTO(BaseModel):
    # Everything identifying "this visitor acting on this session": URL parts
    # plus the anonymous state the view read from the Django session.
    event_slug: str
    session_id: int
    site_id: int
    anonymous_event_id: int | None
    code: str | None


class SeatRepositoryProtocol(SeatHolderLockProtocol, Protocol):
    """The reads and writes every seat decision on the enroll paths makes.

    `lock_seating` takes the Session row lock and `lock_seat_holders` the
    people's; every other method is called after both, in the caller's
    transaction, so what it reads is what the decision holds.
    """

    @staticmethod
    def lock_seating(session_id: int) -> SessionSeatingDTO: ...

    @staticmethod
    def conflicted_user_ids(*, session_id: int, user_ids: list[int]) -> set[int]: ...

    # Each person's row on the session, by user id; nobody without one. The
    # status as stored: a legacy value SessionParticipationStatus no longer
    # names still marks a row.
    @staticmethod
    def read_statuses(*, session_id: int, user_ids: list[int]) -> dict[int, str]: ...

    # Creates the person's row, or rewrites the status and party of theirs.
    @staticmethod
    def seat(
        *,
        session_id: int,
        user_id: int,
        status: SessionParticipationStatus,
        party_id: int | None,
    ) -> None: ...

    # Deletes the person's row, returning its status (None if absent).
    @staticmethod
    def release(
        *, session_id: int, user_id: int
    ) -> SessionParticipationStatus | None: ...


class AnonymousEnrollmentRepositoryProtocol(SeatRepositoryProtocol, Protocol):
    # Raises NotFoundError when no event matches the slug.
    @staticmethod
    def read_event(event_slug: str) -> AnonymousEventDTO: ...

    @staticmethod
    def event_slug_by_id(event_id: int) -> str | None: ...

    # Raises NotFoundError when no session matches within the site.
    @staticmethod
    def read_session(
        *, session_id: int, event_slug: str, site_id: int
    ) -> AnonymousSessionDTO: ...

    @staticmethod
    def read_participation_status(
        *, session_id: int, user_id: int
    ) -> SessionParticipationStatus | None: ...

    @staticmethod
    def first_enrollment_event(user_id: int) -> AnonymousLoadDTO | None: ...


class AnonymousEnrollmentServiceProtocol(Protocol):
    def get_user_by_code(self, code: str) -> UserDTO: ...

    def activate(self, *, event_slug: str) -> AnonymousActivationDTO: ...

    def get_enroll_page(
        self, enrollment_request: AnonymousEnrollmentRequestDTO
    ) -> AnonymousEnrollPageDTO: ...

    def enroll(
        self, enrollment_request: AnonymousEnrollmentRequestDTO, name: str
    ) -> AnonymousEnrollResultDTO: ...

    def cancel(
        self, enrollment_request: AnonymousEnrollmentRequestDTO, name: str
    ) -> AnonymousCancelResultDTO: ...

    def load_by_code(self, *, code: str) -> AnonymousLoadDTO: ...

    def event_slug_by_id(self, event_id: int) -> str | None: ...


class PromotionMode(StrEnum):
    AUTO = auto()
    OFFER_CLAIM = auto()


class SessionParticipationStatus(StrEnum):
    CONFIRMED = auto()
    WAITING = auto()
    OFFERED = auto()


# Statuses that occupy (hold) a seat against a session's capacity. An OFFERED
# seat is held so the same seat is never offered to two waiters at once.
OCCUPYING_PARTICIPATION_STATUSES = (
    SessionParticipationStatus.CONFIRMED,
    SessionParticipationStatus.OFFERED,
)


class EnrollmentConfigDTO(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    allow_anonymous_enrollment: bool
    banner_text: str
    end_time: datetime
    event_id: int
    limit_to_end_time: bool
    max_waitlist_sessions: int
    percentage_slots: int
    pk: int
    restrict_to_configured_users: bool
    start_time: datetime


class UserEnrollmentConfigDTO(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    allowed_slots: int
    enrollment_config_id: int
    fetched_from_api: bool
    last_check: datetime | None
    pk: int
    user_email: str


class DomainEnrollmentConfigDTO(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    pk: int
    enrollment_config_id: int
    domain: str
    allowed_slots_per_user: int


class EnrollmentConfigRepositoryProtocol(Protocol):
    @staticmethod
    def read_list(event_id: int) -> list[EnrollmentConfigDTO]: ...
    @staticmethod
    def create_user_config(
        user_enrollment_config: UserEnrollmentConfigData,
    ) -> UserEnrollmentConfigDTO: ...
    @staticmethod
    def read_user_config(
        config: HasPk, user_email: str
    ) -> UserEnrollmentConfigDTO | None: ...
    @staticmethod
    def update_user_config(user_enrollment_config: UserEnrollmentConfigDTO) -> None: ...
    @staticmethod
    def read_domain_config(
        enrollment_config: HasPk, domain: str
    ) -> DomainEnrollmentConfigDTO | None: ...


class TicketAPIProtocol(Protocol):
    def fetch_membership_count(self, user_email: str, /) -> int: ...


@dataclass
class VirtualEnrollmentConfig:
    user_slots: int = 0
    domain_slots: int = 0
    domain: str = ""

    @property
    def allowed_slots(self) -> int:
        return self.user_slots + self.domain_slots


class MembershipAPIError(Exception):
    pass


class UserEnrollmentConfigData(TypedDict):
    allowed_slots: int
    enrollment_config_id: int
    fetched_from_api: bool
    last_check: datetime | None
    user_email: str
