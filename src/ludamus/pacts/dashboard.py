"""The signed-in home on the root sphere: what you hold, and what is open.

The dashboard reads across every sphere at once, so its DTOs carry absolute
URLs and the sphere each row came from — a relative ``{% url %}`` would point
at whichever domain happens to be rendering.
"""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum, auto
from typing import Protocol

from pydantic import BaseModel

from ludamus.pacts.user import AgeBand

# How much of each section a dashboard holds before it stops being a glance.
# The agenda is never cut, only folded: past this many rows the rest waits
# behind a disclosure on the same page, so a long column does not push the
# row of sections beside it down the screen. A held seat is never folded.
DASHBOARD_AGENDA_GLANCE = 5
DASHBOARD_SPHERE_FEED = 12
DASHBOARD_OPEN_ENCOUNTERS = 8
DASHBOARD_SPHERES_TO_DISCOVER = 6
DASHBOARD_PAST_EVENTS = 12


class DashboardRole(StrEnum):
    """Why a row is on this dashboard — the template's one branch."""

    SIGNED_UP = auto()
    WAITLISTED = auto()
    # A seat is held for this member until ``offer_expires_at``.
    OFFERED = auto()
    ORGANIZING = auto()
    # Presenting or facilitating a programme item.
    RUNNING = auto()
    OPEN = auto()
    # Starred, with no seat held: the card still says how much room is left.
    BOOKMARKED = auto()
    ATTENDED = auto()


class DashboardCardDTO(BaseModel):
    """One dated thing on the dashboard — a programme item or an encounter."""

    title: str
    url: str
    start_time: datetime
    # The event or sphere this came out of — what a reader needs to place it.
    origin_name: str
    role: DashboardRole
    cover_url: str = ""
    place: str = ""
    attending_count: int = 0
    # 0 when the thing takes anyone, like a talk with no seat limit.
    capacity: int = 0
    # Set for OFFERED rows only: when the held seat is released, and the
    # dashboard action that claims it.
    offer_expires_at: datetime | None = None
    claim_url: str = ""

    @property
    def spots_remaining(self) -> int | None:
        return max(0, self.capacity - self.attending_count) if self.capacity else None


class DashboardSphereDTO(BaseModel):
    pk: int
    name: str
    url: str
    logo_url: str = ""
    upcoming_count: int = 0
    # The button is a toggle, so a sphere stays listed once you follow it —
    # otherwise subscribing would hide the only control that undoes it.
    is_subscribed: bool = False
    emails: bool = False


class DashboardDTO(BaseModel):
    # What this member holds or starred, soonest first: the rows in view,
    # then the folded rest.
    agenda: list[DashboardCardDTO]
    agenda_more: list[DashboardCardDTO]
    # Open encounters anyone may join, across every sphere.
    open_encounters: list[DashboardCardDTO]
    # What is coming up where this member already plays, minus their own rows.
    sphere_feed: list[DashboardCardDTO]
    discover: list[DashboardSphereDTO]
    # Events this member was at, most recent first.
    past_events: list[DashboardCardDTO]


class SubscriptionRecipientDTO(BaseModel):
    subscription_id: int
    user_id: int
    email: str
    age_band: AgeBand
    # When this person agreed to this sphere's email; None: they did not.
    email_consent_time: datetime | None


class SphereEventAnnouncementDTO(BaseModel):
    event_pk: int
    event_name: str
    event_slug: str
    sphere_id: int
    sphere_name: str
    # Site domain of the owning sphere — the notifier composes the absolute
    # event link from it, the same as the printables reminder does.
    sphere_domain: str


class SphereEventPublishedNotification(BaseModel):
    subscription_id: int
    recipient_user_id: int
    # The consent the mail is queued under; the bell is read as it rings.
    email_consent_time: datetime | None
    event_name: str
    event_slug: str
    sphere_name: str
    sphere_domain: str
    unsubscribe_token: str


class SphereUnsubscribeTokenPayload(BaseModel):
    """What an emailed unsubscribe link proves, without a login.

    The sphere name rides along so the confirmation page can say what stops
    without a lookup; the signature keeps it honest.
    """

    user_id: int
    sphere_id: int
    sphere_name: str


class SphereUnsubscribeTokenCodecProtocol(Protocol):
    def dumps(self, payload: SphereUnsubscribeTokenPayload) -> str: ...
    def loads(self, token: str) -> SphereUnsubscribeTokenPayload | None: ...


class DashboardRepositoryProtocol(Protocol):
    @staticmethod
    def list_agenda(user_id: int, *, now: datetime) -> list[DashboardCardDTO]: ...
    @staticmethod
    def list_open_encounters(
        user_id: int, *, now: datetime, limit: int
    ) -> list[DashboardCardDTO]: ...
    @staticmethod
    def list_sphere_feed(
        user_id: int, *, now: datetime, limit: int
    ) -> list[DashboardCardDTO]: ...
    @staticmethod
    def list_spheres_to_discover(
        user_id: int, *, now: datetime, limit: int
    ) -> list[DashboardSphereDTO]: ...
    @staticmethod
    def list_past_events(
        user_id: int, *, now: datetime, limit: int
    ) -> list[DashboardCardDTO]: ...


class SubscriptionAgeRestrictedError(Exception):
    pass


class SphereSubscriptionRepositoryProtocol(Protocol):
    @staticmethod
    def lock_subscriber_age_band(user_id: int) -> AgeBand: ...

    # Turns the bell on; `email` also records consent to this sphere's mail.
    @staticmethod
    def subscribe(*, sphere_id: int, user_id: int, email: bool) -> None: ...

    # Turns the bell and the email off; the row stays.
    @staticmethod
    def unsubscribe(*, sphere_id: int, user_id: int) -> None: ...
    @staticmethod
    def stop_email(*, sphere_id: int, user_id: int) -> None: ...
    @staticmethod
    def stop_email_everywhere(user_id: int) -> int: ...
    @staticmethod
    def list_recipients(sphere_id: int) -> list[SubscriptionRecipientDTO]: ...
    @staticmethod
    def list_pending_announcements(
        *, now: datetime
    ) -> list[SphereEventAnnouncementDTO]: ...
    @staticmethod
    def claim_announcement(event_pk: int, *, at: datetime) -> bool: ...


class SphereSubscriptionNotifierProtocol(Protocol):
    def notify_sphere_event_published(
        self, notification: SphereEventPublishedNotification
    ) -> None: ...


class DashboardServiceProtocol(Protocol):
    def read(self, *, user_id: int, now: datetime) -> DashboardDTO: ...


class SphereSubscriptionServiceProtocol(Protocol):
    def subscribe(self, *, sphere_id: int, user_id: int, email: bool) -> None: ...
    def unsubscribe(self, *, sphere_id: int, user_id: int) -> None: ...
    def read_unsubscribe_token(
        self, token: str
    ) -> SphereUnsubscribeTokenPayload | None: ...
    def unsubscribe_by_token(
        self, token: str
    ) -> SphereUnsubscribeTokenPayload | None: ...
    def announce_published_events(self, *, now: datetime) -> int: ...
