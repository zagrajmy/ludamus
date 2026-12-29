#!/usr/bin/env python3
"""Seed deterministic data for Playwright end-to-end tests."""

from __future__ import annotations

import io
import json
import os
import sys
from datetime import UTC, datetime, time, timedelta
from importlib import import_module
from pathlib import Path
from urllib.parse import urlparse

REPO_ROOT = Path(__file__).resolve().parents[3]
SRC_DIR = REPO_ROOT / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

# pylint: disable=wrong-import-position  # Django imports must be after setup
import django

django.setup()

from django.conf import settings
from django.contrib.auth.hashers import PBKDF2PasswordHasher
from django.contrib.sessions.backends.db import SessionStore
from django.contrib.sites.models import Site
from django.core.files import File
from django.core.files.base import ContentFile
from django.core.management import call_command
from django.middleware.csrf import CSRF_ALLOWED_CHARS, CSRF_SECRET_LENGTH
from django.utils import timezone
from django.utils.crypto import get_random_string
from django.utils.timezone import get_current_timezone
from PIL import Image

from ludamus.pacts.availability import DayPart, offered_parts_by_day, programme_date
from ludamus.links.db.django.models import (
    CoverDesign,
    AgendaItem,
    Announcement,
    Connection,
    Encounter,
    EncounterInvitee,
    EnrollmentConfig,
    Event,
    EventMap,
    EventMapPage,
    EventPanelSettings,
    ExternalTool,
    EventIntegration,
    EventProposalSettings,
    Facilitator,
    Guild,
    GuildMembership,
    ImportLogEntry,
    ModerationCase,
    Notification,
    Party,
    PartyMembership,
    ParleyReport,
    PayoutAccount,
    PersonalDataField,
    PersonalDataFieldOption,
    PersonalDataFieldValue,
    ProposalCategory,
    ScheduleChangeLog,
    Session,
    SessionBookmark,
    SessionField,
    SessionFieldOption,
    SessionFieldRequirement,
    SessionFieldValue,
    SessionParticipation,
    Shadowban,
    Space,
    Sphere,
    SessionAvailability,
    Listing,
    ListingResponse,
    Tag,
    TagCategory,
    Ticket,
    TicketOrder,
    TicketOrderLine,
    TicketType,
    TimeSlot,
    Track,
    User,
    tag_search_key,
)
from ludamus.pacts.listing import ListingContact, ListingSeeking, ListingStatus
from ludamus.pacts.integrations import IntegrationImplementationId, IntegrationKind
from ludamus.pacts.sessions import PROGRAMME_DAYS, SessionStatus
from ludamus.pacts.user import AgeBand, AvatarSource, UserType
from ludamus.pacts.encounter import EncountersPolicy, InviteeStatus
from ludamus.pacts.enrollment import SessionParticipationStatus
from ludamus.pacts.event import EventVisibility
from ludamus.pacts.notifications import NotificationKind
from ludamus.links.signed_tokens import DjangoParleyMentionUnsubscribeCodec
from ludamus.pacts.parley_mentions import ParleyMentionUnsubscribePayload


def _create_site(domain: str, *, name: str) -> tuple[Site, Sphere]:
    site, _ = Site.objects.get_or_create(domain=domain, defaults={"name": name})
    # Site has a one-to-one Sphere; look it up by site to avoid unique clashes
    sphere, _ = Sphere.objects.get_or_create(
        site=site, defaults={"name": f"{name} Sphere"}
    )
    return site, sphere


def _create_root_site(domain: str, *, name: str) -> tuple[Site, Sphere]:
    site, _ = Site.objects.update_or_create(
        id=settings.SITE_ID, defaults={"domain": domain, "name": name}
    )
    sphere, _ = Sphere.objects.get_or_create(
        site=site, defaults={"name": f"{name} Sphere"}
    )
    return site, sphere


def _root_domain_for_seed() -> str:
    if settings.IN_TESTS:
        return os.environ.get("ROOT_DOMAIN", settings.ROOT_DOMAIN)

    existing_domain = (
        Site.objects.filter(id=settings.SITE_ID)
        .values_list("domain", flat=True)
        .first()
    )
    if existing_domain and existing_domain != "example.com":
        return existing_domain
    return os.environ.get("ROOT_DOMAIN", settings.ROOT_DOMAIN)


def _ensure_spheres_for_all_sites() -> None:
    """Backfill spheres for any sites created outside this script.

    Playwright hits whatever host the web server exposes (often with a port),
    so we guarantee every Site row has a Sphere to keep RootDAO happy.
    """
    for site in Site.objects.filter(sphere__isnull=True):
        Sphere.objects.create(site=site, name=site.name or site.domain)


def _create_event(
    sphere: Sphere,
    *,
    name: str,
    slug: str,
    description: str,
    start_offset: timedelta,
    duration_hours: int,
    publication_offset: timedelta,
    enrollment_banner: str | None = None,
    allow_anonymous: bool = False,
    allow_anonymous_proposals: bool = False,
    proposals_open: bool = False,
) -> Event:
    now = timezone.now()
    # Pin start to 10:00 local time on the target day so tests don't
    # break when CI runs in the evening and times wrap past midnight.
    target_day = (now + start_offset).date()
    local_tz = get_current_timezone()
    start = datetime.combine(target_day, time(10, 0), tzinfo=local_tz)
    end = start + timedelta(hours=duration_hours)
    event = Event.objects.create(
        sphere=sphere,
        name=name,
        slug=slug,
        description=description,
        start_time=start,
        end_time=end,
        publication_time=now - publication_offset,
        **(
            {
                "proposal_start_time": now - timedelta(days=1),
                "proposal_end_time": now + timedelta(days=7),
            }
            if proposals_open
            else {}
        ),
    )

    if enrollment_banner:
        EnrollmentConfig.objects.create(
            event=event,
            start_time=now - timedelta(days=1),
            end_time=now + timedelta(days=7),
            percentage_slots=100,
            banner_text=enrollment_banner,
            allow_anonymous_enrollment=allow_anonymous,
        )

    if allow_anonymous_proposals:
        EventProposalSettings.objects.create(
            event=event, allow_anonymous_proposals=True
        )

    return event


def _create_venue(event: Event, *, name: str, slug: str, address: str = "") -> Space:
    return Space.objects.create(
        event=event, parent=None, name=name, slug=slug, description=address
    )


def _create_area(venue: Space, *, name: str, slug: str, description: str = "") -> Space:
    return Space.objects.create(
        event=venue.event, parent=venue, name=name, slug=slug, description=description
    )


def _create_space(
    area: Space, *, name: str, slug: str, capacity: int | None = None
) -> Space:
    return Space.objects.create(
        event=area.event, parent=area, name=name, slug=slug, capacity=capacity
    )


def _create_session(
    event: Event,
    space: Space,
    *,
    title: str,
    slug: str,
    presenter: str,
    description: str,
    start_offset: timedelta,
    duration_hours: int,
    participants_limit: int = 24,
    min_age: int = 10,
) -> Session:
    session = Session.objects.create(
        event=event,
        facilitator_name=presenter,
        title=title,
        slug=slug,
        description=description,
        participants_limit=participants_limit,
        min_age=min_age,
        schedule_confirmed=True,
    )
    AgendaItem.objects.create(
        space=space,
        session=session,
        start_time=event.start_time + start_offset,
        end_time=event.start_time + start_offset + timedelta(hours=duration_hours),
    )
    return session


def _cookie_domain() -> str:
    return (
        urlparse(os.environ.get("E2E_BASE_URL", "http://localhost:8000")).hostname
        or "localhost"
    )


def _write_storage_state(
    user: User, *, domain: str, path: Path, also_on: tuple[str, ...] = ()
) -> None:
    # `also_on` signs the same session in on other sphere hosts, for specs
    # that walk one user through the root and a non-root sphere.
    session = SessionStore()
    session["_auth_user_id"] = str(user.pk)
    session["_auth_user_backend"] = "django.contrib.auth.backends.ModelBackend"
    session["_auth_user_hash"] = user.get_session_auth_hash()
    session.create()
    # NOTE: without a CSRF cookie up front, every cookieless request that calls
    # get_token (the parley bootstrap fetch does, on every page) mints its own
    # secret. One landing after a form rendered swaps the cookie under it and
    # the form's POST 403s, so a context starts with the cookie already set.
    csrf_secret = get_random_string(CSRF_SECRET_LENGTH, CSRF_ALLOWED_CHARS)

    storage_state = {
        "cookies": [
            cookie
            for cookie_domain in (domain, *also_on)
            for cookie in (
                {
                    "name": settings.SESSION_COOKIE_NAME,
                    "value": session.session_key,
                    "domain": cookie_domain,
                    "path": "/",
                    "httpOnly": True,
                    "secure": False,
                    "sameSite": "Lax",
                },
                {
                    "name": settings.CSRF_COOKIE_NAME,
                    "value": csrf_secret,
                    "domain": cookie_domain,
                    "path": "/",
                    "httpOnly": settings.CSRF_COOKIE_HTTPONLY,
                    "secure": False,
                    "sameSite": "Lax",
                },
            )
        ],
        "origins": [],
    }
    path.write_text(json.dumps(storage_state, indent=2), encoding="utf-8")


def _create_test_user() -> User:
    """Create a test user and persist a session cookie file for Playwright.

    Returns:
        The created User instance.
    """
    user = User.objects.create_user(
        username="e2e-tester",
        age_band=AgeBand.SIXTEEN_PLUS,
        email="e2e@test.local",
        password="e2e-password-123",
        name="E2E Tester",
        slug="e2e-tester",
        avatar_url="https://i.pravatar.cc/96?u=e2e",
    )

    state_path = REPO_ROOT / "tests" / "e2e" / ".auth-state.json"
    _write_storage_state(user, domain=_cookie_domain(), path=state_path)

    # An unread notification so the navbar dropdown has content to show in e2e.
    Notification.objects.create(
        recipient=user,
        kind=NotificationKind.WAITLIST_PROMOTED.value,
        title="You're in: a spot opened in Dragons & Dungeons",
        body="A confirmed spot opened up and you have been enrolled automatically.",
        url="/events/",
    )

    return user


def _create_avatar_upload_scenario() -> None:
    """Seed a user of its own for avatar-upload.auth.spec.

    The spec changes this user's photo, which every avatar of theirs shows, so
    the shared e2e user (whose navbar avatar-fallback.auth.spec checks) stays
    untouched.
    """
    uploader = User.objects.create_user(
        username="e2e-avatar",
        email="e2e-avatar@test.local",
        password="e2e-avatar-123",
        name="Iris Lens",
        slug="e2e-avatar",
        age_band=AgeBand.SIXTEEN_PLUS,
    )
    _write_storage_state(
        uploader,
        domain=_cookie_domain(),
        path=REPO_ROOT / "tests" / "e2e" / ".auth-state-avatar.json",
    )


def _create_avatar_drop_scenario() -> None:
    """Seed a user of its own for avatar-drop.auth.spec, which sets their photo."""
    dropper = User.objects.create_user(
        username="e2e-avatar-drop",
        email="e2e-avatar-drop@test.local",
        password="e2e-avatar-drop-123",
        name="Juno Drift",
        slug="e2e-avatar-drop",
        age_band=AgeBand.SIXTEEN_PLUS,
    )
    _write_storage_state(
        dropper,
        domain=_cookie_domain(),
        path=REPO_ROOT / "tests" / "e2e" / ".auth-state-avatar-drop.json",
    )


def _create_party_companion_scenario() -> None:
    """Seed a party leader with one companion, for party-companion.auth.spec.

    The spec founds a party of its own on each run, adds the companion to it
    and deletes the party at the end, so nothing else reads this user.
    """
    leader = User.objects.create_user(
        username="e2e-party-host",
        email="e2e-party-host@test.local",
        password="e2e-party-host-123",
        name="Corwin Vale",
        slug="e2e-party-host",
    )
    User.objects.create_user(
        username="connected|e2e-party-host-companion",
        slug="e2e-party-host-companion",
        name="Bramble Vale",
        user_type=UserType.CONNECTED,
        manager=leader,
    )
    _write_storage_state(
        leader,
        domain=_cookie_domain(),
        path=REPO_ROOT / "tests" / "e2e" / ".auth-state-party-host.json",
    )


def _create_party_guest_companion_scenario() -> None:
    """Seed a member with a claimable companion, for party-guest-companion.auth.spec.

    The spec joins a party Oona Brisk founds for the run and brings this
    companion along, so the guest manages someone in a party they do not lead.
    """
    guest = User.objects.create_user(
        username="e2e-party-guest",
        email="e2e-party-guest@test.local",
        password="e2e-party-guest-123",
        name="Wren Hollis",
        slug="e2e-party-guest",
    )
    User.objects.create_user(
        username="connected|e2e-party-guest-companion",
        slug="e2e-party-guest-companion",
        name="Fennel Hollis",
        user_type=UserType.CONNECTED,
        manager=guest,
        claim_token="e2e-party-guest-companion-claim",
    )
    _write_storage_state(
        guest,
        domain=_cookie_domain(),
        path=REPO_ROOT / "tests" / "e2e" / ".auth-state-party-guest.json",
    )


CREW_HOST = "crew.localhost"


COUNCIL_HOST = "council.localhost"


def _create_event_deletion_scenario() -> None:
    """Seed what event-deletion.spec needs: a sphere two managers must agree on.

    A sphere of its own, so deleting its one event leaves every other spec's
    fixtures alone, and so the team stays at the two whose approvals it takes.
    """
    _, council = _create_site(f"{COUNCIL_HOST}:8000", name="Council")
    for slug, name in (
        ("e2e-council-first", "Ada Council"),
        ("e2e-council-second", "Bert Council"),
    ):
        member = User.objects.create_user(
            username=slug,
            email=f"{slug}@test.local",
            password=f"{slug}-123",
            name=name,
            slug=slug,
        )
        council.managers.add(member)
        _write_storage_state(
            member,
            domain=COUNCIL_HOST,
            path=REPO_ROOT / "tests" / "e2e" / f".auth-state-{slug}.json",
        )
    # A deletion cannot be taken back from the panel, so each attempt (CI
    # allows two retries) votes on an event of its own number.
    for attempt in range(1, _E2E_ATTEMPTS + 1):
        _create_event(
            council,
            name=f"Council Retreat {attempt}",
            slug=f"council-retreat-{attempt}",
            description="A weekend the council no longer plans to hold.",
            start_offset=timedelta(days=9),
            duration_hours=8,
            publication_offset=timedelta(days=1),
        )


def _create_unlisted_and_team_scenario(root_sphere: Sphere) -> None:
    """Seed what unlisted-events.spec and sphere-invitations.auth.spec need.

    Both specs run on the root sphere and on a non-root one, because the two
    root `/` differently: the root shows the landing page or a dashboard, any
    other sphere its events feed. Crew is that non-root sphere, kept apart
    from Empty Sphere, which other specs need without events.
    """
    _, crew = _create_site(f"{CREW_HOST}:8000", name="Crew")
    crew_manager = User.objects.create_user(
        username="e2e-crew-manager",
        email="e2e-crew-manager@test.local",
        password="e2e-crew-manager-123",
        name="Crew Manager",
        slug="e2e-crew-manager",
    )
    crew.managers.add(crew_manager)
    # NOTE: managers only: organize-choice.spec needs a non-root feed whose manager
    # may create both an event and an encounter.
    crew.encounters_policy = EncountersPolicy.MANAGERS
    crew.save(update_fields=["encounters_policy"])
    _write_storage_state(
        crew_manager,
        domain=CREW_HOST,
        path=REPO_ROOT / "tests" / "e2e" / ".auth-state-crew-manager.json",
    )

    _create_event(
        crew,
        name="Crew Open Night",
        slug="crew-open-night",
        description="A public evening every follower hears about.",
        start_offset=timedelta(days=5),
        duration_hours=4,
        publication_offset=timedelta(days=1),
    )
    for sphere, name, slug in (
        (crew, "Crew Sneak Peek", "crew-sneak-peek"),
        (root_sphere, "Root Sneak Peek", "root-sneak-peek"),
    ):
        event = _create_event(
            sphere,
            name=name,
            slug=slug,
            description="Shared by link before anyone may list it.",
            start_offset=timedelta(days=6),
            duration_hours=4,
            publication_offset=timedelta(0),
        )
        event.publication_time = None
        event.visibility = EventVisibility.UNLISTED
        event.save(update_fields=["publication_time", "visibility"])

    # On no sphere's team: the invitations spec makes them a member of both.
    invitee = User.objects.create_user(
        username="e2e-invitee",
        email="e2e-invitee@test.local",
        password="e2e-invitee-123",
        name="Ida Invitee",
        slug="e2e-invitee",
    )
    _write_storage_state(
        invitee,
        domain=_cookie_domain(),
        path=REPO_ROOT / "tests" / "e2e" / ".auth-state-invitee.json",
        also_on=(CREW_HOST,),
    )


def _create_ticket_sales_scenario(sphere: Sphere, *, tester: User) -> None:
    """Seed an event that sells tickets, for ticket-sales.auth.spec and panel.

    The sphere's Stripe account is connected (charges on), so the event page
    offers "Buy tickets". The tester holds one paid order (two tickets) and one
    order still in Checkout, which the spec pays with a signed webhook.
    """
    now = timezone.now()
    PayoutAccount.objects.create(
        sphere=sphere,
        stripe_account_id="acct_e2e_ticket_fair",
        details_submitted=True,
        charges_enabled=True,
        payouts_enabled=True,
    )
    event = _create_event(
        sphere,
        name="Ticket Fair",
        slug="ticket-fair",
        description="A convention that sells its entry on Zagrajmy.",
        start_offset=timedelta(days=21),
        duration_hours=48,
        publication_offset=timedelta(days=3),
    )
    weekend = TicketType.objects.create(
        event=event,
        name="Weekend pass",
        description="Both days, every room.",
        price=12_000,
        quantity=200,
        order=0,
    )
    saturday = TicketType.objects.create(
        event=event, name="Saturday only", price=7_000, order=1
    )
    supporter = TicketType.objects.create(
        event=event,
        name="Supporter pass",
        description="A weekend pass and our thanks on the wall.",
        price=25_000,
        quantity=1,
        order=2,
    )
    TicketType.objects.create(
        event=event,
        name="Last-minute day pass",
        price=8_000,
        sales_start=now + timedelta(days=14),
        order=3,
    )
    supporter_buyer = User.objects.create_user(
        username="e2e-ticket-supporter",
        email="supporter@test.local",
        password=None,
        name="Sam Supporter",
        slug="e2e-ticket-supporter",
    )

    def order(
        buyer: User | None,
        lines: list[tuple[TicketType, int]],
        *,
        status: str,
        session_id: str,
        codes: tuple[str, ...] = (),
    ) -> None:
        total = sum(kind.price * quantity for kind, quantity in lines)
        created = TicketOrder.objects.create(
            # Readable in the specs' URLs; a real one is token_urlsafe(16).
            reference=f"e2e-{session_id.removeprefix('cs_e2e_')}",
            event=event,
            buyer=buyer,
            email=buyer.email if buyer is not None else "guest@test.local",
            status=status,
            currency="pln",
            total=total,
            platform_fee=(total * 350 + 5_000) // 10_000,
            stripe_account_id="acct_e2e_ticket_fair",
            stripe_checkout_session_id=session_id,
            stripe_payment_intent_id=f"pi_{session_id}" if codes else "",
            hold_until=now + timedelta(days=1),
            paid_at=now if codes else None,
        )
        remaining = iter(codes)
        for kind, quantity in lines:
            TicketOrderLine.objects.create(
                order=created,
                ticket_type=kind,
                quantity=quantity,
                unit_price=kind.price,
            )
            for _ in range(quantity if codes else 0):
                Ticket.objects.create(
                    order=created, ticket_type=kind, holder=buyer, code=next(remaining)
                )

    order(
        tester,
        [(weekend, 2)],
        status="paid",
        session_id="cs_e2e_paid",
        codes=("WKND2E2EAA", "WKND2E2EBB"),
    )
    order(
        supporter_buyer,
        [(supporter, 1)],
        status="paid",
        session_id="cs_e2e_supporter",
        codes=("SUPP2E2ECC",),
    )
    # Held in Checkout for a day; the spec completes it through the webhook.
    order(tester, [(saturday, 1)], status="pending", session_id="cs_e2e_pending")
    # Bought by guests: one the guest spec pays through the webhook, one
    # already paid that the tester claims into their account.
    order(None, [(saturday, 1)], status="pending", session_id="cs_e2e_guest")
    order(
        None,
        [(weekend, 1)],
        status="paid",
        session_id="cs_e2e_unclaimed",
        codes=("GST2E2EDDD",),
    )


def _create_notifications_scenario() -> None:
    """Seed a dedicated user with a content and a destination notification.

    Isolated from the shared e2e-tester so the notifications spec can open the
    overlay and mark rows read without disturbing other specs' unread counts.
    """
    user = User.objects.create_user(
        username="e2e-notified",
        email="e2e-notified@test.local",
        password="e2e-notified-123",
        name="E2E Notified",
        slug="e2e-notified",
    )
    _write_storage_state(
        user,
        domain=_cookie_domain(),
        path=REPO_ROOT / "tests" / "e2e" / ".auth-state-notified.json",
    )
    # Destination notification: clicking it navigates to /events/.
    Notification.objects.create(
        recipient=user,
        kind=NotificationKind.WAITLIST_PROMOTED.value,
        title="You're in: a spot opened in Dragons & Dungeons",
        body="A confirmed spot opened up and you have been enrolled automatically.",
        url="/events/",
    )
    # Content notification (no url): read in the overlay, never a navigation.
    # F3 announcements produce these for real.
    Notification.objects.create(
        recipient=user,
        kind=NotificationKind.WAITLIST_PROMOTED.value,
        title="Autumn Open: doors to hall B open at 9:00",
        body="Bring your badge. Coffee is by the entrance.",
        url="",
    )


def _create_notification_history_scenario() -> None:
    """Seed a user with one unread and one read notification at known times.

    Its own account, so the history spec's "Mark all read" touches no other
    spec's bell.
    """
    user = User.objects.create_user(
        username="e2e-notification-history",
        email="e2e-notification-history@test.local",
        password="e2e-notification-history-123",
        name="E2E Notification History",
        slug="e2e-notification-history",
    )
    _write_storage_state(
        user,
        domain=_cookie_domain(),
        path=REPO_ROOT / "tests" / "e2e" / ".auth-state-notification-history.json",
    )
    unread = Notification.objects.create(
        recipient=user,
        kind=NotificationKind.WAITLIST_PROMOTED.value,
        title="Harbour Night: your table moved to room 4",
        body="",
        url="",
    )
    read = Notification.objects.create(
        recipient=user,
        kind=NotificationKind.WAITLIST_PROMOTED.value,
        title="Harbour Night: thanks for coming",
        body="",
        url="/events/",
    )
    sent = datetime(2026, 3, 14, 18, 30, tzinfo=UTC)
    Notification.objects.filter(pk=unread.pk).update(
        creation_time=sent + timedelta(days=1)
    )
    Notification.objects.filter(pk=read.pk).update(creation_time=sent, read_at=sent)


def _create_staff_waiting_cases_scenario(sphere: Sphere) -> None:
    """Seed the Waiting tab: one chat-report case and a page's worth more.

    Waiting, so the specs that file and close open cases see none of these.
    The chat report's author has an unconfirmed age and a fixed join date.
    """
    reporter = User.objects.create_user(
        username="e2e-chat-reporter",
        email="e2e-chat-reporter@test.local",
        password="e2e-chat-reporter-123",
        name="Ilse Marsh",
        slug="e2e-chat-reporter",
    )
    author = User.objects.create_user(
        username="e2e-chat-author",
        email="e2e-chat-author@test.local",
        password="e2e-chat-author-123",
        name="Rook Tallow",
        slug="e2e-chat-author",
    )
    User.objects.filter(pk=author.pk).update(
        date_joined=datetime(2025, 1, 10, 12, 0, tzinfo=UTC)
    )
    case = ModerationCase.objects.create(status="waiting")
    ParleyReport.objects.create(
        sphere=sphere,
        reporter=reporter,
        room_id="sphere-e2e-lobby",
        message_id=4242,
        reason="Keeps asking players for their home address.",
        reported_user=author,
        author_name="Rook Tallow",
        body="Where do you live? Send me your address.",
        written_at=datetime(2026, 3, 14, 18, 30, tzinfo=UTC),
        case=case,
    )
    for _ in range(11):
        ModerationCase.objects.create(status="waiting")


def _create_mention_mail_scenario() -> None:
    """Seed a user whose chat mention emails the settings and unsubscribe e2e flip.

    Its own account, so turning mention emails off never reaches another spec.
    """
    user = User.objects.create_user(
        username="e2e-mentioned",
        email="e2e-mentioned@test.local",
        password="e2e-mentioned-123",
        name="E2E Mentioned",
        slug="e2e-mentioned",
        email_verified=True,
    )
    _write_storage_state(
        user,
        domain=_cookie_domain(),
        path=REPO_ROOT / "tests" / "e2e" / ".auth-state-mentioned.json",
    )
    token = DjangoParleyMentionUnsubscribeCodec().dumps(
        ParleyMentionUnsubscribePayload(user_id=user.pk)
    )
    (REPO_ROOT / "tests" / "e2e" / ".parley-mention-mail.json").write_text(
        json.dumps({"unsubscribeToken": token}), encoding="utf-8"
    )


def _create_promotion_scenario(sphere: Sphere, *, superuser: User) -> None:
    """Seed a full session with a dedicated waiter behind the superuser.

    Cancelling the superuser's confirmed seat (T1) frees a seat and promotes the
    waiter, exercising the waiting-list promotion + notification path end to end.
    The waiter is its own user (not the shared e2e-tester) so the notification
    state stays isolated from other specs.
    """
    event = _create_event(
        sphere,
        name="Waitlist Demo Convention",
        slug="waitlist-demo",
        description="Promotion end-to-end scenario.",
        start_offset=timedelta(days=30),
        duration_hours=8,
        publication_offset=timedelta(days=1),
        enrollment_banner="Enrollment is open",
    )
    venue = _create_venue(event, name="Demo Venue", slug="demo-venue")
    area = _create_area(venue, name="Demo Area", slug="demo-area")
    space = _create_space(area, name="Demo Room", slug="demo-room", capacity=1)
    session = Session.objects.create(
        event=event,
        facilitator_name="Demo GM",
        title="Waitlist Promotion Demo",
        slug="waitlist-promotion-demo",
        description="A full session used by the promotion e2e.",
        participants_limit=1,
        min_age=0,
        schedule_confirmed=True,
    )
    AgendaItem.objects.create(
        space=space,
        session=session,
        start_time=event.start_time,
        end_time=event.start_time + timedelta(hours=2),
    )
    waiter = User.objects.create_user(
        username="e2e-waiter",
        email="e2e-waiter@test.local",
        password="e2e-waiter-123",
        name="E2E Waiter",
        slug="e2e-waiter",
        # Promotion mail is suppressed for unverified addresses; this scenario
        # exists to exercise that delivery, not to re-test verification gating.
        email_verified=True,
    )
    SessionParticipation.objects.create(
        session=session,
        user=superuser,
        status=SessionParticipationStatus.CONFIRMED.value,
    )
    SessionParticipation.objects.create(
        session=session, user=waiter, status=SessionParticipationStatus.WAITING.value
    )
    # A seat the superuser keeps. The chat opens to who takes part in an event,
    # and parley.auth.spec.ts must not depend on whether the seat above is
    # already given back.
    kept = Session.objects.create(
        event=event,
        facilitator_name="Demo GM",
        title="Waitlist Demo Epilogue",
        slug="waitlist-demo-epilogue",
        description="Keeps the superuser among the event's players.",
        participants_limit=1,
        min_age=0,
        schedule_confirmed=True,
    )
    AgendaItem.objects.create(
        space=space,
        session=kept,
        start_time=event.start_time + timedelta(hours=3),
        end_time=event.start_time + timedelta(hours=5),
    )
    SessionParticipation.objects.create(
        session=kept, user=superuser, status=SessionParticipationStatus.CONFIRMED.value
    )

    _write_storage_state(
        waiter,
        domain=_cookie_domain(),
        path=REPO_ROOT / "tests" / "e2e" / ".auth-state-waiter.json",
    )

    scenario_path = REPO_ROOT / "tests" / "e2e" / ".promotion-scenario.json"
    scenario_path.write_text(
        json.dumps(
            {
                "session_id": session.pk,
                "event_slug": event.slug,
                "superuser_id": superuser.pk,
                "waiter_email": waiter.email,
                "session_title": session.title,
            },
            indent=2,
        ),
        encoding="utf-8",
    )


def _create_facilitator_edit_scenario(sphere: Sphere, *, superuser: User) -> None:
    """Seed a session the superuser presents on an event that lets them edit it.

    The modal footer then carries both the Edit control and an enroll control,
    which is the crowded phone footer the sheet e2e measures.
    """
    event = _create_event(
        sphere,
        name="Facilitator Edit Demo",
        slug="facilitator-edit-demo",
        description="A presenter looking at their own session.",
        start_offset=timedelta(days=40),
        duration_hours=8,
        publication_offset=timedelta(days=1),
        enrollment_banner="Enrollment is open",
    )
    event.allow_facilitator_session_edit = True
    event.save(update_fields=["allow_facilitator_session_edit"])
    venue = _create_venue(event, name="Edit Venue", slug="edit-venue")
    area = _create_area(venue, name="Edit Area", slug="edit-area")
    space = _create_space(area, name="Edit Room", slug="edit-room", capacity=8)
    session = _create_session(
        event,
        space,
        title="Own Table Demo",
        slug="own-table-demo",
        presenter=superuser.name,
        description="A session its presenter can edit from the modal.",
        start_offset=timedelta(hours=1),
        duration_hours=2,
        participants_limit=8,
        min_age=0,
    )
    session.presenter = superuser
    session.save(update_fields=["presenter"])
    # Its own session for the save-closes-the-dialog spec: modal-surfaces
    # renames Own Table Demo in parallel, and a save loaded before that rename
    # would write the old title back.
    refreshed = _create_session(
        event,
        space,
        title="Card Refresh Demo",
        slug="card-refresh-demo",
        presenter=superuser.name,
        description="A session whose card a saved edit refreshes.",
        start_offset=timedelta(hours=4),
        duration_hours=2,
        participants_limit=8,
        min_age=0,
    )
    refreshed.presenter = superuser
    refreshed.save(update_fields=["presenter"])
    # Its own session for the edit-in-place spec, which rewrites its title and
    # cover. The title wraps on the card and fits one line in the modal, the
    # case where the two copies of it could ghost during the morph.
    covered = _create_session(
        event,
        space,
        title="Ten Thousand Dreams and the Insurance Company",
        slug="ten-thousand-dreams",
        presenter=superuser.name,
        description="A session whose title and cover are edited where they stand.",
        start_offset=timedelta(hours=6),
        duration_hours=2,
        participants_limit=8,
        min_age=0,
    )
    covered.presenter = superuser
    cover = settings.BASE_DIR / "static" / "placeholder-images" / "02.webp"
    with cover.open("rb") as image:
        covered.cover_image.save("ten-thousand-dreams.webp", File(image), save=False)
    covered.save(update_fields=["presenter", "cover_image"])
    # A proposal its author still waits on: no panel access, so the event page
    # shows it under their own pending proposals, which open the edit page.
    author = User.objects.create_user(
        username="e2e-proposal-author",
        email="e2e-proposal-author@test.local",
        password="e2e-proposal-author-123",
        name="Pending Author",
        slug="e2e-proposal-author",
    )
    _write_storage_state(
        author,
        domain=_cookie_domain(),
        path=REPO_ROOT / "tests" / "e2e" / ".auth-state-proposal-author.json",
    )
    Session.objects.create(
        event=event,
        presenter=author,
        facilitator_name=author.name,
        contact_email=author.email,
        title="Still Waiting Table",
        slug="still-waiting-table",
        description="A proposal nobody has accepted yet.",
        duration="PT2H",
        participants_limit=4,
        min_age=0,
        status=SessionStatus.PENDING,
    )


def _seat(session: Session, user: User, status: SessionParticipationStatus) -> None:
    SessionParticipation.objects.create(session=session, user=user, status=status.value)


# The enrollment scenarios below say "an hour into the event" and mean a
# two-hour slot; they differ in their windows and their rosters, never in how a
# session reaches the schedule, and none of them gates on age.
def _scheduled_session(
    event: Event,
    space: Space,
    *,
    title: str,
    slug: str,
    presenter: str,
    description: str,
    seats: int,
    hour: int,
) -> Session:
    """Create a session and give it a place and an hour.

    Returns:
        The scheduled session.
    """
    return _create_session(
        event,
        space,
        title=title,
        slug=slug,
        presenter=presenter,
        description=description,
        start_offset=timedelta(hours=hour),
        duration_hours=2,
        participants_limit=seats,
        min_age=0,
    )


# playwright.config.ts allows two retries on CI, so three attempts in all.
_E2E_ATTEMPTS = 3


# Seats held on an event with no enrollment config: the window that let the
# viewer in has shut, but giving a seat or a waiting place up has to stay
# possible so it can reach the next person. Driven by
# resign-after-close.auth.spec.ts.
def _create_closed_enrollment_scenario(sphere: Sphere, *, tester: User) -> None:
    event = _create_event(
        sphere,
        name="Closed Enrollment Convention",
        slug="closed-enrollment",
        description="Enrollment window already shut.",
        start_offset=timedelta(days=20),
        duration_hours=8,
        publication_offset=timedelta(days=1),
    )
    venue = _create_venue(event, name="Closed Venue", slug="closed-venue")
    area = _create_area(venue, name="Closed Area", slug="closed-area")
    space = _create_space(area, name="Closed Room", slug="closed-room", capacity=5)
    # Releasing a seat with the window shut is irreversible, so the spec cannot
    # restore what it consumes. One session per possible attempt (CI allows two
    # retries) keeps a retry testing the feature rather than the leftovers.
    for attempt in range(1, _E2E_ATTEMPTS + 1):
        held = _scheduled_session(
            event,
            space,
            title=f"Late Resignation Demo {attempt}",
            slug=f"late-resignation-demo-{attempt}",
            presenter="Closed GM",
            description="A session whose enrollment window has already closed.",
            seats=5,
            hour=attempt - 1,
        )
        _seat(held, tester, SessionParticipationStatus.CONFIRMED)

        waiting = _scheduled_session(
            event,
            space,
            title=f"Late Waiting List Demo {attempt}",
            slug=f"late-waiting-list-demo-{attempt}",
            presenter="Closed GM",
            description="A waiting place left over after the window shut.",
            seats=1,
            hour=_E2E_ATTEMPTS + attempt,
        )
        _seat(waiting, tester, SessionParticipationStatus.WAITING)

    # Its seat stays taken, for the spec that reads how many are free.
    kept = _scheduled_session(
        event,
        space,
        title="Late Kept Seat Demo",
        slug="late-kept-seat-demo",
        presenter="Closed GM",
        description="A session whose enrollment window has already closed.",
        seats=5,
        hour=_E2E_ATTEMPTS,
    )
    _seat(kept, tester, SessionParticipationStatus.CONFIRMED)


# A seat on a convention that is already over. Nothing can be handed over any
# more, so the footer drops its controls and the info tab states the seat in
# words instead — the only state that banner is reachable in.
def _create_past_enrollment_scenario(sphere: Sphere, *, tester: User) -> None:
    event = _create_event(
        sphere,
        name="Last Year's Convention",
        slug="past-convention",
        description="A convention that has already happened.",
        start_offset=timedelta(days=-30),
        duration_hours=8,
        publication_offset=timedelta(days=60),
    )
    venue = _create_venue(event, name="Past Venue", slug="past-venue")
    area = _create_area(venue, name="Past Area", slug="past-area")
    space = _create_space(area, name="Past Room", slug="past-room", capacity=5)
    session = _scheduled_session(
        event,
        space,
        title="Finished Session Demo",
        slug="finished-session-demo",
        presenter="Past GM",
        description="A session the tester attended.",
        seats=5,
        hour=0,
    )
    _seat(session, tester, SessionParticipationStatus.CONFIRMED)

    # The waiting variant of the same banner, which is otherwise unreachable.
    never_promoted = _scheduled_session(
        event,
        space,
        title="Finished Waiting Demo",
        slug="finished-waiting-demo",
        presenter="Past GM",
        description="A session the tester never got into.",
        seats=1,
        hour=3,
    )
    _seat(never_promoted, tester, SessionParticipationStatus.WAITING)


# Who sits where, as the session dialog's roster lists them: the viewer's own
# row, Discord handles, and the order of the waiting list. No window is open,
# so nothing here moves. Driven by session-roster-details.auth.spec.ts.
def _create_roster_details_scenario(sphere: Sphere) -> None:
    event = _create_event(
        sphere,
        name="Roster Details Convention",
        slug="roster-details",
        description="Seats and a waiting list to read.",
        start_offset=timedelta(days=23),
        duration_hours=8,
        publication_offset=timedelta(days=1),
    )
    venue = _create_venue(event, name="Roster Venue", slug="roster-venue")
    area = _create_area(venue, name="Roster Area", slug="roster-area")
    space = _create_space(area, name="Roster Room", slug="roster-room", capacity=5)
    viewer = _flow_user_state("e2e-roster-viewer", name="Vera Viewer")
    host = _flow_user("e2e-roster-host", name="Hugo Host")
    host.discord_username = "hugo_host"
    host.save(update_fields=["discord_username"])
    friend = _flow_user("e2e-roster-friend", name="Freya Friend")
    friend.discord_username = "freya_friend"
    friend.save(update_fields=["discord_username"])
    first = _flow_user("e2e-roster-first", name="Finn First")

    seated = _scheduled_session(
        event,
        space,
        title="Roster Seats Demo",
        slug="roster-seats-demo",
        presenter=host.name,
        description="A session with two seats taken.",
        seats=5,
        hour=0,
    )
    seated.presenter = host
    seated.save(update_fields=["presenter"])
    _seat(seated, friend, SessionParticipationStatus.CONFIRMED)
    _seat(seated, viewer, SessionParticipationStatus.CONFIRMED)

    queued = _scheduled_session(
        event,
        space,
        title="Roster Queue Demo",
        slug="roster-queue-demo",
        presenter=host.name,
        description="A full session with two people waiting.",
        seats=1,
        hour=3,
    )
    _seat(queued, friend, SessionParticipationStatus.CONFIRMED)
    _seat(queued, first, SessionParticipationStatus.WAITING)
    _seat(queued, viewer, SessionParticipationStatus.WAITING)


# A viewer who shadowbanned someone meets that person again: as the host of
# one session and in a seat of another. The viewer's pages flag the person's
# avatar and the enrollment page warns before the viewer signs up. On the
# board the person's listing is hidden from the viewer, and their response to
# the viewer's listing is flagged. Driven by shadowban-flags.auth.spec.ts.
def _create_shadowban_flags_scenario(sphere: Sphere) -> None:
    event = _create_event(
        sphere,
        name="Flag Lab Convention",
        slug="flag-lab",
        description="Sessions that hold someone the viewer shadowbanned.",
        start_offset=timedelta(days=24),
        duration_hours=8,
        publication_offset=timedelta(days=1),
        enrollment_banner="Enrollment is open",
    )
    venue = _create_venue(event, name="Flag Venue", slug="flag-venue")
    area = _create_area(venue, name="Flag Area", slug="flag-area")
    space = _create_space(area, name="Flag Room", slug="flag-room", capacity=5)
    viewer = _flow_user_state("e2e-flag-viewer", name="Wanda Wary")
    flagged = _flow_user("e2e-flag-target", name="Sly Shade")
    Shadowban.objects.create(owner=viewer, target=flagged)

    hosted = _scheduled_session(
        event,
        space,
        title="Flagged Host Demo",
        slug="flagged-host-demo",
        presenter=flagged.name,
        description="A session run by someone the viewer shadowbanned.",
        seats=5,
        hour=0,
    )
    hosted.presenter = flagged
    hosted.save(update_fields=["presenter"])

    seated = _scheduled_session(
        event,
        space,
        title="Flagged Seat Demo",
        slug="flagged-seat-demo",
        presenter="Flag GM",
        description="A session someone the viewer shadowbanned signed up for.",
        seats=5,
        hour=3,
    )
    _seat(seated, flagged, SessionParticipationStatus.CONFIRMED)

    for author, title in ((flagged, "Flagged Table"), (viewer, "Flag Viewer Table")):
        listing = Listing.objects.create(
            sphere=sphere,
            author=author,
            seeking=ListingSeeking.PLAYERS,
            title=title,
            what="A table for the shadowban flags.",
            when_text="Fridays",
            contact=ListingContact.EMAIL,
            status=ListingStatus.OPEN,
            opened_at=timezone.now(),
        )
    ListingResponse.objects.create(
        listing=listing, user=flagged, contact=ListingContact.EMAIL
    )


# A person whose picture came with their sign-in, not from Gravatar, and whom the
# manager shadowbanned. They run one session and wait for an answer on another
# proposal. Driven by host-pictures.spec.ts.
def _create_host_pictures_scenario(sphere: Sphere, *, manager: User) -> None:
    event = _create_event(
        sphere,
        name="Portrait Hall",
        slug="portrait-hall",
        description="Sessions whose host has a picture.",
        start_offset=timedelta(days=24),
        duration_hours=8,
        publication_offset=timedelta(days=1),
        enrollment_banner="Enrollment is open",
    )
    # The review block shows only while the call for proposals runs.
    event.proposal_start_time = timezone.now() - timedelta(days=1)
    event.proposal_end_time = timezone.now() + timedelta(days=10)
    event.save(update_fields=["proposal_start_time", "proposal_end_time"])
    venue = _create_venue(event, name="Portrait Venue", slug="portrait-venue")
    area = _create_area(venue, name="Portrait Area", slug="portrait-area")
    space = _create_space(area, name="Portrait Room", slug="portrait-room", capacity=5)
    host = _flow_user("e2e-portrait-host", name="Pat Portrait")
    host.avatar_url = "/static/logo.png"
    host.avatar_source = AvatarSource.PROVIDER.value
    host.save(update_fields=["avatar_url", "avatar_source"])
    Shadowban.objects.create(owner=manager, target=host)

    hosted = _scheduled_session(
        event,
        space,
        title="Portrait Host Demo",
        slug="portrait-host-demo",
        presenter=host.name,
        description="A session run by someone with a picture.",
        seats=5,
        hour=0,
    )
    hosted.presenter = host
    hosted.save(update_fields=["presenter"])
    Session.objects.create(
        event=event,
        presenter=host,
        facilitator_name=host.name,
        contact_email=host.email,
        title="Portrait Proposal Demo",
        slug="portrait-proposal-demo",
        description="A proposal by someone with a picture.",
        duration="PT2H",
        participants_limit=4,
        min_age=0,
        status=SessionStatus.PENDING,
    )
    # Taken off the timetable after the host had signed up for it: it waits for
    # a review again and keeps its seats. Driven by proposal-people.spec.ts.
    shelved = Session.objects.create(
        event=event,
        facilitator_name="Shelved GM",
        title="Portrait Shelved Demo",
        slug="portrait-shelved-demo",
        description="A proposal that people already signed up for.",
        duration="PT2H",
        participants_limit=4,
        min_age=0,
        status=SessionStatus.PENDING,
    )
    _seat(shelved, host, SessionParticipationStatus.CONFIRMED)


# A public track holding a scheduled session with one seat taken: making it
# private takes the session off the programme. Driven by
# panel-track-goes-private.spec.ts, which makes it public again.
def _create_public_track_event(sphere: Sphere) -> None:
    event = _create_event(
        sphere,
        name="Willow Bend Weekend",
        slug="willow-bend",
        description="A weekend whose one track is public.",
        start_offset=timedelta(days=26),
        duration_hours=8,
        publication_offset=timedelta(days=2),
    )
    venue = _create_venue(event, name="Willow House", slug="willow-house")
    area = _create_area(venue, name="Willow Floor", slug="willow-floor")
    space = _create_space(area, name="Willow Room", slug="willow-room", capacity=5)
    session = _scheduled_session(
        event,
        space,
        title="River Tales",
        slug="river-tales",
        presenter="Willow GM",
        description="The session on the public track.",
        seats=5,
        hour=0,
    )
    session.tracks.add(
        Track.objects.create(event=event, name="Open Stories", slug="open-stories")
    )
    _seat(
        session,
        _flow_user("e2e-willow-player", name="Willow Player"),
        SessionParticipationStatus.CONFIRMED,
    )


# A track that went private after people had signed up. They must still reach
# the session to give the place back; to anyone else it does not exist. Driven
# by private-track-holder.auth.spec.ts, one session for each attempt.
def _create_private_track_event(sphere: Sphere) -> None:
    event = _create_event(
        sphere,
        name="Rowan Hall Weekend",
        slug="rowan-hall",
        description="A weekend with a track behind the curtain.",
        start_offset=timedelta(days=27),
        duration_hours=8,
        publication_offset=timedelta(days=2),
        enrollment_banner="Enrollment is open",
    )
    venue = _create_venue(event, name="Rowan House", slug="rowan-house")
    area = _create_area(venue, name="Rowan Floor", slug="rowan-floor")
    track = Track.objects.create(
        event=event, name="Backstage", slug="backstage", is_public=False
    )
    holder = _flow_user_state("e2e-backstage-holder", name="Backstage Holder")
    for attempt in range(_E2E_ATTEMPTS):
        session = _scheduled_session(
            event,
            _create_space(
                area,
                name=f"Rowan Room {attempt}",
                slug=f"rowan-room-{attempt}",
                capacity=5,
            ),
            title=f"Curtain Call {attempt}",
            slug=f"curtain-call-{attempt}",
            presenter="Rowan GM",
            description="A session behind the curtain.",
            seats=5,
            hour=2 * attempt,
        )
        session.tracks.add(track)
        _seat(session, holder, SessionParticipationStatus.CONFIRMED)


# Someone whose photo and an event whose cover replaced-pictures.spec.ts swaps.
def _create_replaced_pictures_scenario(sphere: Sphere) -> None:
    _flow_user_state("e2e-photo-swapper", name="Photo Swapper")
    _create_event(
        sphere,
        name="Fresh Paint Fair",
        slug="fresh-paint",
        description="An event that changes its cover.",
        start_offset=timedelta(days=29),
        duration_hours=8,
        publication_offset=timedelta(days=1),
    )


# A guild's mark rides on the cards of the people in it: on the presenter's
# avatar when the session has a presenter with an account, else on the first
# co-facilitator who has one. Driven by event-guild-marks.spec.ts.
def _create_guild_marks_scenario(sphere: Sphere) -> None:
    event = _create_event(
        sphere,
        name="Crest Lab Convention",
        slug="crest-lab",
        description="Sessions run by people of one guild.",
        start_offset=timedelta(days=28),
        duration_hours=8,
        publication_offset=timedelta(days=1),
    )
    venue = _create_venue(event, name="Crest Venue", slug="crest-venue")
    area = _create_area(venue, name="Crest Area", slug="crest-area")
    space = _create_space(area, name="Crest Room", slug="crest-room", capacity=5)
    guild = Guild.objects.create(sphere=sphere, name="Iron Quill", slug="iron-quill")
    guild.logo.save("iron-quill.png", _cover_png())
    member = _flow_user("e2e-crest-member", name="Greta Guildhand")
    GuildMembership.objects.create(sphere=sphere, guild=guild, member=member)

    hosted = _scheduled_session(
        event,
        space,
        title="Guild Host Demo",
        slug="guild-host-demo",
        presenter=member.name,
        description="A session whose presenter is in a guild.",
        seats=5,
        hour=0,
    )
    hosted.presenter = member
    hosted.save(update_fields=["presenter"])

    crewed = _scheduled_session(
        event,
        space,
        title="Guild Crew Demo",
        slug="guild-crew-demo",
        presenter="Cass Crew",
        description="A session whose co-facilitator names a guild.",
        seats=5,
        hour=3,
    )
    crew = Facilitator.objects.create(
        event=event, slug="cass-crew", display_name="Cass Crew", guild=guild
    )
    crewed.facilitators.add(crew)

    _scheduled_session(
        event,
        space,
        title="No Guild Demo",
        slug="no-guild-demo",
        presenter="Solo Sam",
        description="A session nobody of a guild runs.",
        seats=5,
        hour=6,
    )


# A venue drawn on a plan: the session dialog links a room to the plan of the
# nearest thing above it that has one. Driven by session-dialog-map-link.spec.ts.
def _create_map_link_scenario(sphere: Sphere) -> None:
    event = _create_event(
        sphere,
        name="Plan Lab Convention",
        slug="plan-lab",
        description="A venue with a floor plan.",
        start_offset=timedelta(days=29),
        duration_hours=8,
        publication_offset=timedelta(days=1),
    )
    venue = _create_venue(event, name="Plan Venue", slug="plan-venue")
    area = _create_area(venue, name="Plan Area", slug="plan-area")
    space = _create_space(area, name="Plan Room", slug="plan-room", capacity=5)
    plan = EventMap.objects.create(event=event, name="Ground floor")
    plan.spaces.add(venue)
    page = EventMapPage(event_map=plan, order=0)
    page.image.save("ground-floor.png", _cover_png())
    _scheduled_session(
        event,
        space,
        title="Mapped Room Demo",
        slug="mapped-room-demo",
        presenter="Plan GM",
        description="A session in a room whose venue is on a plan.",
        seats=5,
        hour=0,
    )


# A proposal that answers the event's own questions: the organizer reads the
# answers on the card in the review queue and in full before accepting. One
# question is not public, so only the review page shows it. Driven by
# proposal-answers.auth.spec.ts.
def _create_proposal_answers_scenario(sphere: Sphere) -> None:
    event = _create_event(
        sphere,
        name="Answers Lab Convention",
        slug="answers-lab",
        description="A proposal with answers to read.",
        start_offset=timedelta(days=21),
        duration_hours=8,
        publication_offset=timedelta(days=1),
        proposals_open=True,
    )
    category = ProposalCategory.objects.create(
        event=event,
        name="Tabletop",
        slug="tabletop",
        min_participants_limit=1,
        max_participants_limit=8,
        durations=["PT2H"],
    )
    venue = _create_venue(event, name="Answers Hall", slug="answers-hall")
    area = _create_area(venue, name="Answers Floor", slug="answers-floor")
    _create_space(area, name="Answers Room", slug="answers-room", capacity=8)
    system = SessionField.objects.create(
        event=event,
        name="Game system",
        question="Which system do you run?",
        slug="game-system",
        field_type="select",
        is_multiple=True,
        is_public=True,
        order=0,
    )
    for order, value in enumerate(("Blades in the Dark", "Mothership", "Wanderhome")):
        SessionFieldOption.objects.create(
            field=system, value=value, label=value, order=order
        )
    needs = SessionField.objects.create(
        event=event,
        name="Table needs",
        question="What does your table need?",
        slug="table-needs",
        field_type="text",
        order=1,
    )
    session = Session.objects.create(
        event=event,
        category=category,
        facilitator_name="Answers GM",
        title="Answered Proposal Demo",
        slug="answered-proposal-demo",
        description="A proposal whose answers the organizer reads.",
        duration="PT2H",
        participants_limit=4,
        min_age=16,
        status=SessionStatus.PENDING,
    )
    SessionFieldValue.objects.create(
        session=session, field=system, value=["Blades in the Dark", "Wanderhome"]
    )
    SessionFieldValue.objects.create(
        session=session, field=needs, value="A projector and a whiteboard"
    )


# A roster to sort, page, filter and read personal data on. Twelve facilitators
# so a page of ten leaves two; the columns put "Shirt size" first, so the row's
# link sits in a personal-data cell. Driven by panel-facilitators-list.spec.ts.
# The same event holds twelve pending proposals whose list shows "Game system"
# first and no Category column. Driven by panel-proposals-list.spec.ts and
# panel-page-details.spec.ts.
_ROSTER_LAB_PROPOSALS = (
    # (title, presenter, game system), newest first on the list
    ("Amber Road", "Mona Vale", "Mothership"),
    ("Brass Lantern", "Nico Hart", "Wanderhome"),
    ("Cinder Vault", "Orla Finch", ""),
    ("Dusk Ferry", "Pax Rowan", "Mothership"),
    ("Ember Lantern", "Quin Adler", ""),
    ("Frost Gate", "Rhea Stone", "Wanderhome"),
    ("Glass Orchard", "Sol Marrow", ""),
    ("Hollow Crown", "Tess Birch", "Mothership"),
    ("Iron Tide", "Ugo Lark", ""),
    ("Jade Compass", "Vera Moss", ""),
    ("Kestrel Run", "Wim Dale", "Wanderhome"),
    ("Lantern Moth", "Xan Reed", ""),
)
_ROSTER_LAB = (
    # (name, first time, shirt size, dietary notes)
    ("Ada Quill", True, "M", "No peanuts please, and nothing with sesame in it"),
    ("Basil Thorn", False, "L", ""),
    ("Cleo Marsh", True, "S", "Vegetarian"),
    ("Dov Larkin", None, "L", ""),
    ("Esme Pike", True, "", ""),
    ("Finn Oakes", None, "M", ""),
    ("Greta Vane", False, "S", ""),
    ("Hugo Brand", None, "", ""),
    ("Ines Calder", True, "L", ""),
    ("Jory Wren", None, "", ""),
    ("Kit Sorrel", False, "M", ""),
    ("Lux Tarn", None, "", ""),
)


def _create_answer_lab_scenario(sphere: Sphere) -> None:
    event = _create_event(
        sphere,
        name="Answer Lab Convention",
        slug="answer-lab",
        description="A facilitator whose answer holds several choices.",
        start_offset=timedelta(days=26),
        duration_hours=8,
        publication_offset=timedelta(days=1),
    )
    languages = PersonalDataField.objects.create(
        event=event,
        name="Languages",
        question="Which languages do you run games in?",
        slug="languages",
        field_type="select",
        is_multiple=True,
        order=0,
    )
    for order, language in enumerate(("Polish", "English", "German")):
        PersonalDataFieldOption.objects.create(
            field=languages, value=language, label=language, order=order
        )
    facilitator = Facilitator.objects.create(
        event=event, slug="nora-vex", display_name="Nora Vex"
    )
    PersonalDataFieldValue.objects.create(
        facilitator=facilitator,
        event=event,
        field=languages,
        value=["Polish", "English"],
    )


def _create_roster_lab_scenario(sphere: Sphere) -> None:
    event = _create_event(
        sphere,
        name="Roster Lab Convention",
        slug="roster-lab",
        description="A facilitator roster to sort, page and filter.",
        start_offset=timedelta(days=24),
        duration_hours=8,
        publication_offset=timedelta(days=1),
    )
    shirt = PersonalDataField.objects.create(
        event=event,
        name="Shirt size",
        question="Which shirt size do you wear?",
        slug="shirt-size",
        field_type="select",
        order=0,
    )
    for order, size in enumerate(("S", "M", "L")):
        PersonalDataFieldOption.objects.create(
            field=shirt, value=size, label=size, order=order
        )
    first_time = PersonalDataField.objects.create(
        event=event,
        name="First time",
        question="Is this your first time with us?",
        slug="first-time",
        field_type="checkbox",
        order=1,
    )
    notes = PersonalDataField.objects.create(
        event=event,
        name="Dietary notes",
        question="Anything the kitchen should know?",
        slug="dietary-notes",
        field_type="text",
        order=2,
    )
    for name, is_first, size, diet in _ROSTER_LAB:
        facilitator = Facilitator.objects.create(
            event=event, slug=name.lower().replace(" ", "-"), display_name=name
        )
        answers = ((first_time, is_first), (shirt, size or None), (notes, diet or None))
        for field, value in answers:
            if value is not None:
                PersonalDataFieldValue.objects.create(
                    facilitator=facilitator, event=event, field=field, value=value
                )
    for number in range(1, 12):
        Facilitator.objects.create(
            event=event,
            slug=f"binned-{number:02}",
            display_name=f"Binned {number:02}",
            deleted_at=timezone.now() - timedelta(hours=number),
        )
    category = ProposalCategory.objects.create(
        event=event,
        name="Roster Games",
        slug="roster-games",
        min_participants_limit=1,
        max_participants_limit=8,
        durations=["PT2H"],
    )
    system = SessionField.objects.create(
        event=event,
        name="Game system",
        question="Which system do you run?",
        slug="game-system",
        field_type="select",
        order=0,
    )
    for order, value in enumerate(("Mothership", "Wanderhome")):
        SessionFieldOption.objects.create(
            field=system, value=value, label=value, order=order
        )
    Track.objects.create(event=event, name="Roster Track", slug="roster-track")
    created = timezone.now() - timedelta(days=2)
    for position, (title, presenter, game) in enumerate(_ROSTER_LAB_PROPOSALS):
        session = Session.objects.create(
            event=event,
            category=category,
            facilitator_name=presenter,
            title=title,
            slug=title.lower().replace(" ", "-"),
            description="A proposal on a list to sort and page.",
            duration="PT2H",
            participants_limit=4,
            status=SessionStatus.PENDING,
        )
        # The list's default order is newest first; `creation_time` is set on
        # insert, so it is spread afterwards to make that order known.
        Session.objects.filter(pk=session.pk).update(
            creation_time=created - timedelta(minutes=position)
        )
        if game:
            SessionFieldValue.objects.create(session=session, field=system, value=game)
    EventPanelSettings.objects.create(
        event=event,
        facilitator_columns=[
            f"field_{shirt.pk}",
            "name",
            f"field_{first_time.pk}",
            f"field_{notes.pk}",
            "sessions",
            "organizer",
        ],
        proposal_columns=[f"field_{system.pk}", "title", "host", "status", "created"],
    )


# One scheduled proposal that fills every optional card of the panel's proposal
# detail page: cover, tracks, offered times, import provenance and the log of
# schedule changes. Driven by panel-proposal-cards.spec.ts.
def _create_proposal_cards_scenario(sphere: Sphere, *, tester: User) -> None:
    event = _create_event(
        sphere,
        name="Proposal Cards Convention",
        slug="proposal-cards",
        description="One proposal with every detail card filled.",
        start_offset=timedelta(days=26),
        duration_hours=8,
        publication_offset=timedelta(days=1),
    )
    venue = _create_venue(event, name="Cards Venue", slug="cards-venue")
    area = _create_area(venue, name="Cards Floor", slug="cards-floor")
    annex = _create_space(area, name="Cards Annex", slug="cards-annex", capacity=6)
    room = _create_space(area, name="Cards Room", slug="cards-room", capacity=6)
    session = _scheduled_session(
        event,
        room,
        title="Glass Harbor Showcase",
        slug="glass-harbor-showcase",
        presenter="Cards GM",
        description="A scheduled proposal with every detail card filled.",
        seats=6,
        hour=1,
    )
    session.category = ProposalCategory.objects.create(
        event=event,
        name="Card Games",
        slug="card-games",
        min_participants_limit=1,
        max_participants_limit=8,
        durations=["PT2H"],
    )
    session.save(update_fields=["category"])
    session.cover_image.save("glass-harbor-showcase.png", _cover_png(), save=True)
    session.tracks.add(
        Track.objects.create(event=event, name="Cards Track", slug="cards-track")
    )
    # The first part the event's hours reach, so the edit form offers it too.
    day, parts = offered_parts_by_day(
        start=event.start_time, end=event.end_time, tz=get_current_timezone()
    )[0]
    SessionAvailability.objects.create(session=session, day=day, part=parts[0].value)
    first = ScheduleChangeLog.objects.create(
        event=event, session=session, action="assign", new_space=annex
    )
    ScheduleChangeLog.objects.filter(pk=first.pk).update(
        creation_time=timezone.now() - timedelta(hours=2)
    )
    ScheduleChangeLog.objects.create(
        event=event,
        session=session,
        user=tester,
        action="assign",
        old_space=annex,
        new_space=room,
    )
    intake = EventIntegration.objects.create(
        event=event,
        kind=IntegrationKind.IMPORT.value,
        implementation=IntegrationImplementationId.GOOGLE_PROPOSAL_PULLER.value,
        connection=Connection.objects.create(
            sphere=event.sphere, display_name="Cards Forms"
        ),
        display_name="Cards intake form",
        # NOTE: the panel's import form never saves a puller without both ids.
        config_json=json.dumps({"sheet_id": "cards-sheet", "form_id": "cards-form"}),
    )
    ImportLogEntry.objects.create(
        integration=intake,
        row_index=0,
        status="success",
        title=session.title,
        display_name="Cards GM",
        session=session,
    )
    # A second, pending proposal for panel-proposal-edit-extras.spec.ts, which
    # saves its offered times and its facilitator's personal data.
    workshop = Session.objects.create(
        event=event,
        category=session.category,
        facilitator_name="Workshop GM",
        title="Glass Harbor Workshop",
        slug="glass-harbor-workshop",
        description="A proposal whose edit form is saved by a spec.",
        duration="PT2H",
        participants_limit=4,
        status=SessionStatus.PENDING,
    )
    SessionAvailability.objects.create(session=workshop, day=day, part=parts[0].value)
    host = Facilitator.objects.create(
        event=event, slug="workshop-gm", display_name="Workshop GM"
    )
    workshop.facilitators.add(host)
    pronouns = PersonalDataField.objects.create(
        event=event,
        name="Pronouns",
        question="Which pronouns do you use?",
        slug="pronouns",
        field_type="text",
        order=0,
    )
    PersonalDataFieldValue.objects.create(
        facilitator=host, event=event, field=pronouns, value="they/them"
    )


# A pending proposal whose category asks a question with several answers and
# a written-in one, driven by panel-write-in-chips.spec.ts, which never saves.
def _create_chip_lab_scenario(sphere: Sphere) -> None:
    event = _create_event(
        sphere,
        name="Chip Lab Convention",
        slug="chip-lab",
        description="One proposal with a written-in answer.",
        start_offset=timedelta(days=28),
        duration_hours=8,
        publication_offset=timedelta(days=1),
    )
    category = ProposalCategory.objects.create(
        event=event,
        name="Chip Games",
        slug="chip-games",
        min_participants_limit=1,
        max_participants_limit=8,
        durations=["PT2H"],
    )
    needs = SessionField.objects.create(
        event=event,
        name="Table needs",
        question="What do you need at the table?",
        slug="table-needs",
        field_type="select",
        is_multiple=True,
        allow_custom=True,
        order=0,
    )
    for order, value in enumerate(("Dice", "Maps")):
        SessionFieldOption.objects.create(
            field=needs, value=value, label=value, order=order
        )
    SessionFieldRequirement.objects.create(
        category=category, field=needs, is_required=False
    )
    trial = Session.objects.create(
        event=event,
        category=category,
        facilitator_name="Chip GM",
        title="Lantern Dice Trial",
        slug="lantern-dice-trial",
        description="A proposal with a written-in answer.",
        duration="PT2H",
        participants_limit=4,
        status=SessionStatus.PENDING,
    )
    SessionFieldValue.objects.create(
        session=trial, field=needs, value=["Dice", "own cards"]
    )


# A window that has not opened yet: the session dialog draws the way in where
# it will appear, shut, beside the opening date. Driven by
# session-dialog-opens-later.spec.ts.
def _create_upcoming_enrollment_scenario(sphere: Sphere) -> None:
    event = _create_event(
        sphere,
        name="Opens Soon Convention",
        slug="opens-soon",
        description="Enrollment opens in a few days.",
        start_offset=timedelta(days=25),
        duration_hours=8,
        publication_offset=timedelta(days=1),
    )
    now = timezone.now()
    EnrollmentConfig.objects.create(
        event=event,
        start_time=now + timedelta(days=3),
        end_time=now + timedelta(days=20),
        percentage_slots=100,
    )
    venue = _create_venue(event, name="Soon Venue", slug="soon-venue")
    area = _create_area(venue, name="Soon Area", slug="soon-area")
    space = _create_space(area, name="Soon Room", slug="soon-room", capacity=5)
    _scheduled_session(
        event,
        space,
        title="Doors Not Open Demo",
        slug="doors-not-open-demo",
        presenter="Soon GM",
        description="A session whose enrollment window has not opened.",
        seats=5,
        hour=0,
    )


# A session whose stored host label is a raw email — public UI must show the
# local-part only. Driven by public-host-name.spec.ts.
def _create_privacy_host_scenario(sphere: Sphere) -> None:
    event = _create_event(
        sphere,
        name="Privacy Host Convention",
        slug="privacy-host",
        description="Host email must never appear on the public card.",
        start_offset=timedelta(days=40),
        duration_hours=8,
        publication_offset=timedelta(days=1),
    )
    venue = _create_venue(event, name="Privacy Venue", slug="privacy-venue")
    area = _create_area(venue, name="Privacy Area", slug="privacy-area")
    space = _create_space(area, name="Privacy Room", slug="privacy-room", capacity=5)
    _scheduled_session(
        event,
        space,
        title="Berdysz k10",
        slug="berdysz-k10",
        presenter="redziniak.w@gmail.com",
        description="A session whose facilitator_name was seeded as an email.",
        seats=5,
        hour=0,
    )


# The two ways *in*, both on an open window: a session with room offers a seat,
# a full one offers the waiting list. Driven by enroll-states.auth.spec.ts.
def _create_enroll_states_scenario(sphere: Sphere) -> None:
    event = _create_event(
        sphere,
        name="Enroll States Convention",
        slug="enroll-states",
        description="Both ways into a session, side by side.",
        start_offset=timedelta(days=25),
        duration_hours=8,
        publication_offset=timedelta(days=1),
        enrollment_banner="Enrollment is open",
    )
    venue = _create_venue(event, name="States Venue", slug="states-venue")
    area = _create_area(venue, name="States Area", slug="states-area")
    space = _create_space(area, name="States Room", slug="states-room", capacity=5)
    _scheduled_session(
        event,
        space,
        title="Seat Available Demo",
        slug="seat-available-demo",
        presenter="States GM",
        description="A session with room left.",
        seats=5,
        hour=0,
    )

    full = _scheduled_session(
        event,
        space,
        title="Waiting List Only Demo",
        slug="waiting-list-only-demo",
        presenter="States GM",
        description="A session with every seat taken.",
        seats=1,
        hour=3,
    )
    _seat(
        full,
        User.objects.create_user(
            username="e2e-seat-taker",
            email="e2e-seat-taker@test.local",
            password="e2e-seat-taker-123",
            name="E2E Seat Taker",
            slug="e2e-seat-taker",
        ),
        SessionParticipationStatus.CONFIRMED,
    )
    # The seat is taken by its own user, never the tester, so both sessions
    # keep offering the tester a way in however often the spec runs.


# An early window nobody reading the page is in: it seats half the room and it
# is restricted to configured users, so a visitor is turned away by a window
# that is nonetheless the one deciding how many seats exist. Its three sessions
# are the three things that label can say — the cap, what is left of it, and
# nothing left. Driven by event-filters.spec.ts.
def _create_early_access_scenario(sphere: Sphere) -> None:
    event = _create_event(
        sphere,
        name="Early Access Convention",
        slug="early-access",
        description="Half the seats, for pass holders only.",
        start_offset=timedelta(days=30),
        duration_hours=8,
        publication_offset=timedelta(days=1),
    )
    now = timezone.now()
    EnrollmentConfig.objects.create(
        event=event,
        start_time=now - timedelta(days=1),
        end_time=now + timedelta(days=7),
        percentage_slots=50,
        banner_text="Pass holders enroll first, for half the seats.",
        restrict_to_configured_users=True,
    )
    venue = _create_venue(event, name="Early Venue", slug="early-venue")
    area = _create_area(venue, name="Early Area", slug="early-area")
    space = _create_space(area, name="Early Room", slug="early-room", capacity=5)
    # Odd limits, so half of one is a number neither the room nor the window
    # could have produced alone: 5 seats at 50% leaves 3.
    _scheduled_session(
        event,
        space,
        title="Early Access Demo",
        slug="early-access-demo",
        presenter="Early GM",
        description="A session only pass holders can enroll in yet.",
        seats=5,
        hour=0,
    )
    holder = User.objects.create_user(
        username="e2e-early-seat-taker",
        email="e2e-early-seat-taker@test.local",
        password="e2e-early-seat-taker-123",
        name="E2E Early Seat Taker",
        slug="e2e-early-seat-taker",
    )
    # One seat gone out of three, and the last seat of one — the reader is
    # still outside the window either way, so both stay in the muted type.
    _seat(
        _scheduled_session(
            event,
            space,
            title="Early Access Partly Taken Demo",
            slug="early-access-partly-taken-demo",
            presenter="Early GM",
            description="A session whose early seats are going.",
            seats=5,
            hour=3,
        ),
        holder,
        SessionParticipationStatus.CONFIRMED,
    )
    _seat(
        _scheduled_session(
            event,
            space,
            title="Early Access Nothing Left Demo",
            slug="early-access-nothing-left-demo",
            presenter="Early GM",
            description="A session whose early seats are gone.",
            seats=2,
            hour=6,
        ),
        holder,
        SessionParticipationStatus.CONFIRMED,
    )


# A session whose description is hostile markup next to ordinary markdown, on
# an event of its own so no other spec's session counts move. The hostile half
# must come out of render_markdown inert; the benign half must still render.
# Driven by markdown-sanitising.spec.ts.
_HOSTILE_DESCRIPTION = """Plain **bold claim** and a [safe link](https://example.com/rules).

<script>window.__xss = 0;</script>

<img src="x" onerror="window.__xss = 1; alert('xss')">

[click me](javascript:window.__xss=2)

<strong onmouseover="window.__xss = 3">hover target</strong>

<iframe src="javascript:window.__xss=4"></iframe>
"""


def _create_markdown_sanitising_scenario(sphere: Sphere) -> None:
    event = _create_event(
        sphere,
        name="Markdown Sanitising Lab",
        slug="markdown-sanitising",
        description="One session whose description tries to run code.",
        start_offset=timedelta(days=26),
        duration_hours=4,
        publication_offset=timedelta(days=1),
    )
    venue = _create_venue(event, name="Sanitising Venue", slug="sanitising-venue")
    area = _create_area(venue, name="Sanitising Area", slug="sanitising-area")
    space = _create_space(
        area, name="Sanitising Room", slug="sanitising-room", capacity=4
    )
    _scheduled_session(
        event,
        space,
        title="Hostile Markdown Demo",
        slug="hostile-markdown-demo",
        presenter="Sanitising GM",
        description=_HOSTILE_DESCRIPTION,
        seats=4,
        hour=0,
    )


# A public select field that allows custom answers, for the event-filter e2e:
# two of its three choices are picked, one is picked by nobody, and one session
# writes in a value of its own. The filter must offer the two picked choices
# only, leaving the written-in value to the search box. Options carry
# value == label, the way every code path that creates one does.
def _create_tone_field_scenario(
    event: Event, *, picked_session: Session, mixed_session: Session
) -> None:
    tone = SessionField.objects.create(
        event=event,
        name="Tone",
        question="What tone should players expect?",
        slug="tone",
        field_type="select",
        is_multiple=True,
        allow_custom=True,
        is_public=True,
        icon="musical-note",
        order=0,
    )
    for order, value in enumerate(("Lighthearted", "Grimdark", "Solemn")):
        SessionFieldOption.objects.create(
            field=tone, value=value, label=value, order=order
        )
    SessionFieldValue.objects.create(
        session=picked_session, field=tone, value=["Lighthearted"]
    )
    SessionFieldValue.objects.create(
        session=mixed_session, field=tone, value=["Grimdark", "kalamburowy"]
    )


# Dedicated event for the backoffice panel e2e tests. panel.spec mutates
# venues, CFP config and facilitators, so it gets its own event — keeping
# autumn-open read-only for the public-page specs makes the suite safe to run
# with parallel workers.
def _create_konwencik_preview_event(sphere: Sphere) -> None:
    event = _create_event(
        sphere,
        name="Konwencik Preview Convention",
        slug="konwencik-preview",
        description="Programme icon and background previews.",
        start_offset=timedelta(days=20),
        duration_hours=10,
        publication_offset=timedelta(days=2),
        proposals_open=True,
    )
    venue = _create_venue(event, name="Main Hall", slug="main-hall", address="")
    category = ProposalCategory.objects.create(event=event, name="RPG", slug="rpg")
    ProposalCategory.objects.create(event=event, name="Workshops", slug="workshops")
    track = Track.objects.create(event=event, name="Adventure", slug="adventure")
    Track.objects.create(event=event, name="Unused track", slug="unused-track")
    for index in range(2):
        session = _create_session(
            event,
            venue,
            title=f"Adventure {index}",
            slug=f"adventure-{index}",
            presenter="Programme team",
            description="A scheduled roleplaying session.",
            start_offset=timedelta(hours=index + 1),
            duration_hours=1,
        )
        session.category = category
        session.save(update_fields=["category"])
        if index == 0:
            session.tracks.add(track)
    EventIntegration.objects.create(
        event=event,
        kind=IntegrationKind.EXPORT.value,
        implementation=IntegrationImplementationId.KONWENCIK_SHEET_PUSHER.value,
        connection=Connection.objects.create(
            sphere=sphere, display_name="Preview Sheets"
        ),
        display_name="Konwencik agenda",
        config_json=json.dumps(
            {"spreadsheet_id": "preview-sheet", "tab": "harmonogram"}
        ),
        settings_json=json.dumps({
            "category_icons": {category.pk: "fa.dice-d20"},
            "track_colors": {track.pk: "#1e88e5"},
        }),
    )


def _create_panel_lab_event(sphere: Sphere) -> Event:
    event = _create_event(
        sphere,
        name="Frostfire Game Convention",
        slug="frostfire-con",
        description=(
            "A mid-winter gathering for roleplayers and board gamers, "
            "with open tables from dawn till midnight."
        ),
        start_offset=timedelta(days=20),
        duration_hours=10,
        publication_offset=timedelta(days=2),
        proposals_open=True,
    )
    venue = _create_venue(
        event,
        name="Aurora Convention Hall",
        slug="aurora-hall",
        address="5 Glacier Parade, Northport",
    )
    north_wing = _create_area(
        venue,
        name="North Wing",
        slug="north-wing",
        description="The central gaming area with multiple tables.",
    )
    hearth_lounge = _create_area(
        venue,
        name="Hearth Lounge",
        slug="hearth-lounge",
        description="A cozy space for smaller gatherings.",
    )
    _create_space(north_wing, name="Frost Gallery", slug="frost-gallery", capacity=30)
    _create_space(hearth_lounge, name="Ember Corner", slug="ember-corner", capacity=12)
    # Holds a scheduled session, so it can never take child spaces — the tree
    # spec asserts its "add a space inside" control is disabled.
    booked_hall = _create_venue(
        event,
        name="Glacier Amphitheatre",
        slug="glacier-amphitheatre",
        address="9 Glacier Parade, Northport",
    )
    _create_session(
        event,
        booked_hall,
        title="Frostfire Opening Ceremony",
        slug="frostfire-opening-ceremony",
        presenter="Frostfire Crew",
        description="The convention opens with a welcome from the organisers.",
        start_offset=timedelta(hours=1),
        duration_hours=1,
    )

    ProposalCategory.objects.create(
        event=event,
        name="RPG Proposals",
        slug="rpg-proposals",
        min_participants_limit=1,
        max_participants_limit=6,
        durations=["PT1H"],
    )
    # An export integration so the integrations list renders the two actions
    # only this implementation carries. The secret stays empty: the spec reads
    # the row and opens the settings page, and never runs an export, which
    # would need real Google credentials.
    EventIntegration.objects.create(
        event=event,
        kind=IntegrationKind.EXPORT.value,
        implementation=IntegrationImplementationId.KONWENCIK_SHEET_PUSHER.value,
        connection=Connection.objects.create(
            sphere=event.sphere, display_name="Frostfire Sheets"
        ),
        display_name="Konwencik agenda",
        config_json=json.dumps(
            {"spreadsheet_id": "frostfire-sheet", "tab": "harmonogram"}
        ),
    )
    return event


# Dedicated event for panel-crud.spec. That spec runs serially and leaves its
# facilitators, proposals and tracks behind on purpose, and those leftovers are
# not inert: a public track makes the proposal wizard demand a track selection,
# which would fail whichever spec walks that wizard next. Nine specs read
# frostfire-con, so the leftovers need an event of their own.
def _create_panel_crud_event(sphere: Sphere) -> Event:
    event = _create_event(
        sphere,
        name="Cinderpeak Game Days",
        slug="cinderpeak-con",
        description=(
            "A spring meet for roleplayers, used by the panel CRUD walkthrough."
        ),
        start_offset=timedelta(days=25),
        duration_hours=10,
        publication_offset=timedelta(days=2),
        proposals_open=True,
    )
    ProposalCategory.objects.create(
        event=event,
        name="RPG Proposals",
        slug="rpg-proposals",
        min_participants_limit=1,
        max_participants_limit=6,
        durations=["PT1H"],
    )
    return event


# NOTE: dedicated to panel-tracks.spec.ts: rooms and no tracks yet, so the
# track form offers its room checklist and the spec owns every row on the
# tracks list. The spec deletes the track it makes.
def _create_track_setup_event(sphere: Sphere) -> Event:
    event = _create_event(
        sphere,
        name="Thornwood Tabletop Days",
        slug="thornwood-days",
        description="A lodge weekend of one-shots, used to set up tracks.",
        start_offset=timedelta(days=26),
        duration_hours=8,
        publication_offset=timedelta(days=2),
    )
    lodge = _create_venue(event, name="Thornwood Lodge", slug="thornwood-lodge")
    ground_floor = _create_area(lodge, name="Ground Floor", slug="ground-floor")
    for name in ("Oak Room", "Birch Room", "Cedar Room"):
        _create_space(
            ground_floor, name=name, slug=name.lower().replace(" ", "-"), capacity=8
        )
    return event


# NOTE: dedicated to guild-roster.spec.ts, which relies on Mira Kestrel's two
# account-less facilitator rows being placed in a guild at once.
def _create_guild_roster_event(sphere: Sphere) -> Event:
    event = _create_event(
        sphere,
        name="Saltmarsh Moot",
        slug="saltmarsh-moot",
        description="A harbour weekend whose presenters join guilds.",
        start_offset=timedelta(days=27),
        duration_hours=8,
        publication_offset=timedelta(days=2),
    )
    for slug in ("mira-kestrel", "mira-kestrel-2"):
        Facilitator.objects.create(event=event, slug=slug, display_name="Mira Kestrel")
    return event


def _create_email_verification_profiles() -> None:
    # NOTE: CI retries twice; verification sends need one unsent account per attempt.
    domains = {
        "verified": "test.local",
        "missing": "",
        "pending": "test.local",
        "nongmail": "notgmail.com",
        "lookalike": "gmail.com.test.local",
        **{f"unverified-chromium-{retry}": "GMAIL.COM" for retry in range(3)},
    }
    for state, domain in domains.items():
        slug = f"email-{state}"
        user = User.objects.create_user(
            username=slug,
            email=f"{slug}@{domain}" if domain else "",
            email_verified=state in {"verified", "pending"},
            pending_email="email-pending-new@test.local" if state == "pending" else "",
            email_verification_sent_at=timezone.now() if state == "pending" else None,
            password="e2e-email-123",
            name=f"Email {state}",
            slug=slug,
        )
        _write_storage_state(
            user,
            domain=_cookie_domain(),
            path=REPO_ROOT / "tests" / "e2e" / f".auth-state-email-{state}.json",
        )


def _create_email_change_profile() -> None:
    """Seed the account email-change-links.auth.spec.ts moves between addresses.

    Its own account with a verified address, so the cancel notice goes out and
    no other spec reads the address it ends on.
    """
    user = User.objects.create_user(
        username="email-change",
        email="email-change@test.local",
        email_verified=True,
        password="e2e-email-123",
        name="Email change",
        slug="email-change",
    )
    _write_storage_state(
        user,
        domain=_cookie_domain(),
        path=REPO_ROOT / "tests" / "e2e" / ".auth-state-email-change.json",
    )


def _create_profile_editor_scenario(sphere: Sphere) -> None:
    editor = User.objects.create_user(
        username="e2e-profile",
        email="e2e-profile@test.local",
        password="e2e-profile-123",
        name="Wren Hollis",
        slug="e2e-profile",
    )
    event = _create_event(
        sphere,
        name="Tidewater Games Night",
        slug="tidewater-night",
        description="An evening of one-shots, with one seat already taken.",
        start_offset=timedelta(days=29),
        duration_hours=4,
        publication_offset=timedelta(days=2),
    )
    venue = _create_venue(event, name="Tidewater Hall", slug="tidewater-hall")
    area = _create_area(venue, name="Upper Deck", slug="upper-deck")
    space = _create_space(area, name="Chart Room", slug="chart-room", capacity=6)
    session = _scheduled_session(
        event,
        space,
        title="Lighthouse Mysteries",
        slug="lighthouse-mysteries",
        presenter="Ines Varga",
        description="A one-shot about a keeper who never comes down.",
        seats=6,
        hour=1,
    )
    _seat(session, editor, SessionParticipationStatus.CONFIRMED)
    _write_storage_state(
        editor,
        domain=_cookie_domain(),
        path=REPO_ROOT / "tests" / "e2e" / ".auth-state-profile.json",
    )


# NOTE: dedicated to party-refusals.auth.spec.ts, which needs the leader's two
# companions to share a name so "Add companion" refuses it as ambiguous.
def _create_party_refusals_scenario() -> None:
    leader = User.objects.create_user(
        username="e2e-party-leader",
        email="e2e-party-leader@test.local",
        password="e2e-party-leader-123",
        name="Oona Brisk",
        slug="e2e-party-leader",
    )
    for index in (1, 2):
        User.objects.create_user(
            username=f"connected|e2e-pip-{index}",
            slug=f"e2e-pip-{index}",
            name="Pip",
            user_type=UserType.CONNECTED,
            manager=leader,
        )
    invitee = User.objects.create_user(
        username="e2e-party-invitee",
        email="e2e-party-invitee@test.local",
        password="e2e-party-invitee-123",
        name="Tamsin Reed",
        slug="e2e-party-invitee",
    )
    for user, state in (
        (leader, ".auth-state-party-leader.json"),
        (invitee, ".auth-state-party-invitee.json"),
    ):
        _write_storage_state(
            user, domain=_cookie_domain(), path=REPO_ROOT / "tests" / "e2e" / state
        )


# NOTE: dedicated to party-leader-enrollment.auth.spec.ts. The enrollment form
# opens on the leader's oldest party, so a party another spec has open for the
# same leader would show in place of this one's.
def _create_party_enrollment_scenario() -> None:
    for slug, name in (
        ("e2e-seat-leader", "Edda Marlow"),
        ("e2e-seat-member", "Corin Vale"),
    ):
        user = User.objects.create_user(
            username=slug,
            email=f"{slug}@test.local",
            password=f"{slug}-123",
            name=name,
            slug=slug,
        )
        _write_storage_state(
            user,
            domain=_cookie_domain(),
            path=REPO_ROOT / "tests" / "e2e" / f".auth-state-{slug}.json",
        )


# NOTE: facilitator-merge.spec.ts and facilitator-merge-target.spec.ts each
# sign up and merge their own facilitators on an event of their own. The two
# answers are what the merge has to reconcile and what its defaults follow.
def _create_merge_event(
    sphere: Sphere, *, name: str, slug: str, description: str, start_offset: timedelta
) -> Event:
    event = _create_event(
        sphere,
        name=name,
        slug=slug,
        description=description,
        start_offset=start_offset,
        duration_hours=8,
        publication_offset=timedelta(days=2),
    )
    for order, (field_name, field_slug) in enumerate(
        (("T-shirt size", "t-shirt-size"), ("Diet", "diet"))
    ):
        PersonalDataField.objects.create(
            event=event,
            name=field_name,
            question=field_name,
            slug=field_slug,
            order=order,
        )
    return event


# Dedicated event for the cover-image upload e2e tests. cover-images.spec
# writes the event's cover image and asserts the initial "no cover yet" state,
# so it needs an event nothing else mutates.
def _create_cover_lab_event(sphere: Sphere) -> Event:
    return _create_event(
        sphere,
        name="Lakeside Tabletop Weekend",
        slug="lakeside-weekend",
        description=("A laid-back weekend of board games and one-shots by the lake."),
        start_offset=timedelta(days=21),
        duration_hours=4,
        publication_offset=timedelta(days=2),
    )


# Dedicated event for cover-designer.spec's saved-design round trip: it saves
# the event's settings with a designed cover, so it must not touch the cover
# lab above.
def _create_design_lab_event(sphere: Sphere) -> Event:
    # Starts with a cover, so a refused design is checked against the dropzone
    # showing an image, not its empty state.
    event = _create_event(
        sphere,
        name="Cover Studio Night",
        slug="cover-studio-night",
        description="An evening for trying out cover designs.",
        start_offset=timedelta(days=24),
        duration_hours=4,
        publication_offset=timedelta(days=2),
    )
    cover = settings.BASE_DIR / "static" / "placeholder-images" / "02.webp"
    with cover.open("rb") as image:
        event.cover_image.save("cover-studio-night.webp", File(image))
    _create_earlier_edition(sphere)
    return event


def _create_earlier_edition(sphere: Sphere) -> None:
    # Its kept design is always on the earlier-designs list, so a test knows the
    # list has loaded before it checks what else is, or is not, on it.
    spring = _create_event(
        sphere,
        name="Cover Studio Spring",
        slug="cover-studio-spring",
        description="Another edition of the cover evening.",
        start_offset=timedelta(days=26),
        duration_hours=4,
        publication_offset=timedelta(days=2),
    )
    design = CoverDesign(
        event=spring,
        data={
            "version": 1,
            "backdrop": "pattern",
            "pattern": {
                "amount": 0.4,
                "angle": 0,
                "custom": {"accent": "#f85a3c", "ground": "#f2ede8"},
                "density": 4.6,
                "palette": "hall",
                "pattern": "dice",
                "seed": 1,
            },
            "photo": None,
            "layers": [{
                "kind": "text",
                "align": "left",
                "color": "auto",
                "plate": True,
                "size": 1.2,
                "value": "Edycja wiosenna",
                "x": 0,
                "y": 0.5,
            }],
        },
    )
    preview = settings.BASE_DIR / "static" / "placeholder-images" / "03.webp"
    with preview.open("rb") as image:
        design.preview.save("cover-studio-spring.webp", File(image), save=False)
    design.save()


def _create_accept_lab_event(sphere: Sphere) -> Event:
    # One bookable room, one slot: the accept page has nothing to ask, so it
    # carries both answers and has to name them instead of asking.
    event = _create_event(
        sphere,
        name="Solo Room Convention",
        slug="accept-lab",
        description="One room, one slot — the scheduling decision makes itself.",
        start_offset=timedelta(days=20),
        duration_hours=8,
        publication_offset=timedelta(days=2),
        proposals_open=True,
    )
    venue = _create_venue(event, name="Garden Pavilion", slug="garden-pavilion")
    _create_space(venue, name="The Only Room", slug="the-only-room", capacity=8)
    category = ProposalCategory.objects.create(
        event=event,
        name="Showcase",
        slug="showcase",
        min_participants_limit=1,
        max_participants_limit=8,
        durations=["PT2H"],
    )
    # The accepted proposal's author browses in Polish, so the spec can tell
    # the bell speaks the reader's language, not the accepting organizer's.
    polish_proposer = User.objects.create_user(
        username="e2e-polish-proposer",
        email="e2e-polish-proposer@test.local",
        password="e2e-polish-proposer-123",
        name="Zofia Zgłaszająca",
        slug="e2e-polish-proposer",
    )
    _write_storage_state(
        polish_proposer,
        domain=_cookie_domain(),
        path=REPO_ROOT / "tests" / "e2e" / ".auth-state-polish-proposer.json",
    )
    # Two proposals, so the spec that reads the page and the spec that accepts
    # one never contend for the same pending row — including on a retry, which
    # re-runs a serial block from the top. The accepted one carries a cover,
    # which the accept page and then the session modal both show.
    for title, slug, presenter in (
        ("Solo Showcase", "solo-showcase", User.objects.get(username="e2e-tester")),
        ("Solo Encore", "solo-encore", polish_proposer),
    ):
        session = Session.objects.create(
            event=event,
            presenter=presenter,
            facilitator_name=presenter.name,
            contact_email=presenter.email,
            category=category,
            title=title,
            slug=slug,
            description="A proposal with nowhere else to go.",
            duration="PT2H",
            participants_limit=4,
            min_age=0,
            status=SessionStatus.PENDING,
        )
        if slug == "solo-encore":
            session.cover_image.save(f"{slug}.png", _cover_png(), save=True)
    return event


def _create_meetup_without_rooms_event(sphere: Sphere) -> None:
    # A meetup that only needs a time: no spaces at all, so accepting asks
    # nothing about a room and the session lands in the "No space" lane.
    event = _create_event(
        sphere,
        name="Roomless Meetup",
        slug="roomless-meetup",
        description="A meetup that only needs a time.",
        start_offset=timedelta(days=20),
        duration_hours=4,
        publication_offset=timedelta(days=2),
        proposals_open=True,
    )
    event.require_session_space = False
    event.save(update_fields=["require_session_space"])
    presenter = User.objects.get(username="e2e-tester")
    Session.objects.create(
        event=event,
        presenter=presenter,
        facilitator_name=presenter.name,
        contact_email=presenter.email,
        category=ProposalCategory.objects.create(
            event=event, name="Talk", slug="talk", durations=["PT2H"]
        ),
        title="Roomless Talk",
        slug="roomless-talk",
        description="Needs a time, not a room.",
        duration="PT2H",
        participants_limit=0,
        min_age=0,
        status=SessionStatus.PENDING,
    )


def _create_accept_crowded_event(sphere: Sphere) -> None:
    # Three rooms, one of them held from an hour after opening for two hours.
    # The two-hour pitch opens at the event's opening, so the accept page shows
    # that room taken then, and accept-placement.ts frees it once the start
    # moves past the booking, never leaving it a conflict found on submit.
    event = _create_event(
        sphere,
        name="Crowded Room Convention",
        slug="accept-crowded",
        description="Three rooms, one of them booked for part of the day.",
        start_offset=timedelta(days=20),
        duration_hours=8,
        publication_offset=timedelta(days=2),
        proposals_open=True,
    )
    venue = _create_venue(event, name="Old Mill", slug="old-mill")
    booked = _create_space(venue, name="Booked Room", slug="booked-room", capacity=8)
    _create_space(venue, name="North Room", slug="north-room", capacity=8)
    _create_space(venue, name="South Room", slug="south-room", capacity=8)
    _create_session(
        event,
        booked,
        title="Already Here",
        slug="already-here",
        presenter="Host",
        description="Holds the booked room for two hours of the day.",
        start_offset=timedelta(hours=1),
        duration_hours=2,
    )
    presenter = User.objects.get(username="e2e-tester")
    Session.objects.create(
        event=event,
        presenter=presenter,
        facilitator_name=presenter.name,
        contact_email=presenter.email,
        category=ProposalCategory.objects.create(
            event=event, name="Talk", slug="talk", durations=["PT2H"]
        ),
        title="Crowded Pitch",
        slug="crowded-pitch",
        description="A proposal for a room that is mostly free.",
        duration="PT2H",
        participants_limit=4,
        min_age=0,
        status=SessionStatus.PENDING,
    )


def _create_orphan_answers_event(sphere: Sphere, *, tester: User) -> None:
    # A proposal holding an answer its category no longer asks for, and a
    # second category that does ask it, so switching on the edit form turns
    # the read-only row back into an input.
    event = _create_event(
        sphere,
        name="Revised Questions Meet",
        slug="revised-questions",
        description="A proposal outliving the question it answered.",
        start_offset=timedelta(days=22),
        duration_hours=4,
        publication_offset=timedelta(days=2),
    )
    current = ProposalCategory.objects.create(
        event=event, name="Current Format", slug="current-format"
    )
    former = ProposalCategory.objects.create(
        event=event, name="Former Format", slug="former-format"
    )
    field = SessionField.objects.create(
        event=event,
        name="Legacy",
        question="Legacy question?",
        slug="legacy",
        field_type="text",
        order=0,
    )
    SessionFieldRequirement.objects.create(
        category=former, field=field, is_required=False, order=0
    )
    session = Session.objects.create(
        event=event,
        presenter=tester,
        facilitator_name=tester.name,
        contact_email=tester.email,
        category=current,
        title="Revised Proposal",
        slug="revised-proposal",
        description="Answered a question nobody asks any more.",
        duration="PT1H",
        participants_limit=4,
        min_age=0,
        status=SessionStatus.PENDING,
    )
    SessionFieldValue.objects.create(session=session, field=field, value="Old answer")


def _cover_png() -> ContentFile[bytes]:
    buffer = io.BytesIO()
    Image.new("RGB", (160, 90), (180, 120, 60)).save(buffer, format="PNG")
    return ContentFile(buffer.getvalue())


# A live event whose slots are in every state a card schedule can show: one
# over yesterday, and tomorrow a 10:00 holding a talk that takes no sign-up
# beside a workshop whose window has not opened, then a sign-up-free 14:00.
# The two 10:00 sessions differ only in enrollment, so the schedule has to
# list them under one heading and still read in time order. Driven by
# event-slot-headers.spec.ts.
def _create_slot_states_event(sphere: Sphere) -> None:
    # NOTE: "yesterday" is the programme day before today's. Before the 06:00
    # turnover the calendar's yesterday is still today's programme day, still
    # open, and its slot would not fold.
    now = timezone.now()
    programme_yesterday = PROGRAMME_DAYS.date_of(
        now, get_current_timezone()
    ) - timedelta(days=1)
    event = _create_event(
        sphere,
        name="Tide Table Weekend",
        slug="slot-states",
        description="Yesterday's games are over; tomorrow's are still to come.",
        start_offset=timedelta(days=(programme_yesterday - now.date()).days),
        duration_hours=72,
        publication_offset=timedelta(days=3),
    )
    venue = _create_venue(event, name="Tide Venue", slug="tide-venue")
    area = _create_area(venue, name="Tide Area", slug="tide-area")
    space = _create_space(area, name="Tide Room", slug="tide-room", capacity=8)
    for title, slug, seats, hour in (
        ("Low Tide Skirmish", "low-tide-skirmish", 6, 8),
        ("Welcome Talk", "tide-welcome-talk", 0, 48),
        ("Dice Workshop", "tide-dice-workshop", 6, 48),
        ("Closing Circle", "tide-closing-circle", 0, 52),
    ):
        _scheduled_session(
            event,
            space,
            title=title,
            slug=slug,
            presenter="Tide Crew",
            description="A session on the tide table.",
            seats=seats,
            hour=hour,
        )


# Enrollment and proposals both open around one scheduled session: a single
# enrollable slot, whose header must not repeat the section's propose button.
# Driven by event-propose-entry.spec.ts.
def _create_single_slot_event(sphere: Sphere) -> None:
    event = _create_event(
        sphere,
        name="Lone Table Evening",
        slug="lone-table",
        description="One table, one slot, and room for your own game.",
        start_offset=timedelta(days=18),
        duration_hours=4,
        publication_offset=timedelta(days=2),
        enrollment_banner="Enrollment is open",
        proposals_open=True,
        allow_anonymous_proposals=True,
    )
    venue = _create_venue(event, name="Lone Venue", slug="lone-venue")
    area = _create_area(venue, name="Lone Area", slug="lone-area")
    space = _create_space(area, name="Lone Room", slug="lone-room", capacity=6)
    _scheduled_session(
        event,
        space,
        title="Lone Table Demo",
        slug="lone-table-demo",
        presenter="Lone GM",
        description="The only session of the evening.",
        seats=6,
        hour=1,
    )


def _create_session_covers_event(sphere: Sphere) -> None:
    event = _create_event(
        sphere,
        name="Gallery Night",
        slug="session-covers",
        description="Two tables, one with a picture.",
        start_offset=timedelta(days=19),
        duration_hours=4,
        publication_offset=timedelta(days=2),
    )
    venue = _create_venue(event, name="Gallery Venue", slug="gallery-venue")
    area = _create_area(venue, name="Gallery Area", slug="gallery-area")
    space = _create_space(area, name="Gallery Room", slug="gallery-room", capacity=6)
    pictured = _scheduled_session(
        event,
        space,
        title="Meeple Painting",
        slug="meeple-painting",
        presenter="Gallery GM",
        description=(
            "Bring a brush; the meeples are on us.\n\n"
            "We start with a base coat and a wash, then move on to "
            "highlights and a simple two-tone cloak. Every table has "
            "paints, water pots and spare brushes, so come empty-handed "
            "if you like.\n\n"
            "Painted meeples go home with you. Wear something you do "
            "not mind getting a little colourful.\n\n"
            "No experience needed. If you have painted before, bring "
            "your own figures and we will help you push them further.\n\n"
            "The last half hour is a quiet gallery walk: every table "
            "lines up its work and we vote on a favourite."
        ),
        seats=6,
        hour=1,
    )
    cover = settings.BASE_DIR / "static" / "placeholder-images" / "01.webp"
    with cover.open("rb") as image:
        pictured.cover_image.save("meeple-painting.webp", File(image))
    _scheduled_session(
        event,
        space,
        title="Blank Canvas",
        slug="blank-canvas",
        presenter="Gallery GM",
        description="A session with no cover of its own.",
        seats=6,
        hour=2,
    )


def _flow_user(slug: str, *, name: str) -> User:
    # A user of its own per role in a flow spec, so no other spec reads its
    # seats, notifications or RSVPs.
    return User.objects.create_user(
        username=slug,
        email=f"{slug}@test.local",
        password=f"{slug}-123",
        name=name,
        slug=slug,
    )


def _flow_user_state(slug: str, *, name: str) -> User:
    user = _flow_user(slug, name=name)
    _write_storage_state(
        user,
        domain=_cookie_domain(),
        path=REPO_ROOT / "tests" / "e2e" / f".auth-state-{slug}.json",
    )
    return user


# Sign-up here has shut. The viewer holds nothing, but their companion has a
# seat, so the dialog leads to the page that gives it back. The event also words
# its rosters "taking part". Driven by session-dialog-companion-seat.auth.spec.ts.
def _create_companion_seat_event(sphere: Sphere) -> None:
    event = _create_event(
        sphere,
        name="Quiet Harbour Days",
        slug="quiet-harbour",
        description="Sign-up is over; the seats are set.",
        start_offset=timedelta(days=33),
        duration_hours=8,
        publication_offset=timedelta(days=1),
    )
    event.use_participants_label = True
    event.save(update_fields=["use_participants_label"])
    venue = _create_venue(event, name="Harbour House", slug="harbour-house")
    area = _create_area(venue, name="Harbour Floor", slug="harbour-floor")
    space = _create_space(area, name="Harbour Table", slug="harbour-table", capacity=4)
    manager = _flow_user_state("e2e-harbour-manager", name="Marta Harbour")
    companion = User.objects.create_user(
        username="connected|e2e-harbour-companion",
        slug="e2e-harbour-companion",
        name="Olek Harbour",
        user_type=UserType.CONNECTED,
        manager=manager,
    )
    session = _scheduled_session(
        event,
        space,
        title="Rope and Lantern",
        slug="rope-and-lantern",
        presenter="Harbour GM",
        description="A calm evening by the water.",
        seats=4,
        hour=0,
    )
    _seat(session, companion, SessionParticipationStatus.CONFIRMED)


# A visitor without an account signs up with a code. One session has room, the
# other's only seat is taken, so the code's second signup lands on the waiting
# list. Driven by anonymous-enrollment.spec.ts.
def _create_anonymous_signup_event(sphere: Sphere) -> None:
    event = _create_event(
        sphere,
        name="Lantern Fair",
        slug="lantern-fair",
        description="Sign up without an account; keep the code.",
        start_offset=timedelta(days=22),
        duration_hours=8,
        publication_offset=timedelta(days=1),
        enrollment_banner="Enrollment is open",
        allow_anonymous=True,
    )
    venue = _create_venue(event, name="Fair Grounds", slug="fair-grounds")
    area = _create_area(venue, name="Fair Tent", slug="fair-tent")
    space = _create_space(area, name="Lantern Table", slug="lantern-table", capacity=4)
    _scheduled_session(
        event,
        space,
        title="Lantern Walk",
        slug="lantern-walk",
        presenter="Fair GM",
        description="A session with room left.",
        seats=4,
        hour=0,
    )
    duel = _scheduled_session(
        event,
        space,
        title="Cellar Duel",
        slug="cellar-duel",
        presenter="Fair GM",
        description="A one-seat session whose seat is taken.",
        seats=1,
        hour=3,
    )
    _seat(
        duel,
        _flow_user("e2e-duel-holder", name="Duel Holder"),
        SessionParticipationStatus.CONFIRMED,
    )


# A party whose two members hold seats at one session together, and a session
# only its leader sits at. Driven by party-sessions-together.auth.spec.ts.
def _create_party_history_scenario(sphere: Sphere) -> None:
    event = _create_event(
        sphere,
        name="History Hall Convention",
        slug="history-hall",
        description="Where the Lantern Crew sat together.",
        start_offset=timedelta(days=27),
        duration_hours=8,
        publication_offset=timedelta(days=1),
    )
    venue = _create_venue(event, name="History Venue", slug="history-venue")
    area = _create_area(venue, name="History Floor", slug="history-floor")
    space = _create_space(area, name="History Room", slug="history-room", capacity=6)
    leader = _flow_user_state("e2e-history-leader", name="Rowan Tally")
    member = _flow_user("e2e-history-member", name="Linden Tally")
    party = Party.objects.create(name="Lantern Crew", leader=leader)
    for user in (leader, member):
        PartyMembership.objects.create(party=party, member=user)
    shared = _scheduled_session(
        event,
        space,
        title="Shared Lantern Tale",
        slug="shared-lantern-tale",
        presenter="History GM",
        description="The party sat here together.",
        seats=4,
        hour=0,
    )
    for user in (leader, member):
        SessionParticipation.objects.create(
            session=shared,
            user=user,
            party=party,
            status=SessionParticipationStatus.CONFIRMED.value,
        )
    solo = _scheduled_session(
        event,
        space,
        title="Solo Lantern Tale",
        slug="solo-lantern-tale",
        presenter="History GM",
        description="Only the leader sat here.",
        seats=4,
        hour=3,
    )
    _seat(solo, leader, SessionParticipationStatus.CONFIRMED)


# The enroll page's tally of seats and waiting places, driven by
# enroll-tally.auth.spec.ts, which never saves. One stool for two people, and a
# window that takes guests without an account.
def _create_tally_night_event(sphere: Sphere) -> None:
    event = _create_event(
        sphere,
        name="Tally Night",
        slug="tally-night",
        description="Count who gets a seat.",
        start_offset=timedelta(days=29),
        duration_hours=8,
        publication_offset=timedelta(days=1),
        enrollment_banner="Enrollment is open",
        allow_anonymous=True,
    )
    venue = _create_venue(event, name="Tally Hall", slug="tally-hall")
    area = _create_area(venue, name="Tally Floor", slug="tally-floor")
    space = _create_space(area, name="Tally Table", slug="tally-table", capacity=4)
    host = _flow_user_state("e2e-tally-host", name="Corin Abacus")
    User.objects.create_user(
        username="connected|e2e-tally-companion",
        slug="e2e-tally-companion",
        name="Pim Abacus",
        user_type=UserType.CONNECTED,
        manager=host,
    )
    _scheduled_session(
        event,
        space,
        title="One Stool Story",
        slug="one-stool-story",
        presenter="Tally GM",
        description="One stool for the two of you.",
        seats=1,
        hour=0,
    )
    _scheduled_session(
        event,
        space,
        title="Long Bench Story",
        slug="long-bench-story",
        presenter="Tally GM",
        description="Room for guests.",
        seats=6,
        hour=3,
    )


# A member signs a companion up with them. One session seats both; the other
# has one chair left. Driven by party-enrollment.auth.spec.ts.
def _create_party_seats_event(sphere: Sphere) -> None:
    event = _create_event(
        sphere,
        name="Hearth Night",
        slug="hearth-night",
        description="Bring someone along.",
        start_offset=timedelta(days=23),
        duration_hours=8,
        publication_offset=timedelta(days=1),
        enrollment_banner="Enrollment is open",
    )
    venue = _create_venue(event, name="Hearth Hall", slug="hearth-hall")
    area = _create_area(venue, name="Hearth Floor", slug="hearth-floor")
    space = _create_space(area, name="Hearth Table", slug="hearth-table", capacity=4)
    host = _flow_user_state("e2e-hearth-host", name="Maren Hearth")
    User.objects.create_user(
        username="connected|e2e-hearth-companion",
        slug="e2e-hearth-companion",
        name="Pip Hearth",
        user_type=UserType.CONNECTED,
        manager=host,
    )
    _scheduled_session(
        event,
        space,
        title="Two Chair Tale",
        slug="two-chair-tale",
        presenter="Hearth GM",
        description="Room for the two of you.",
        seats=2,
        hour=0,
    )
    last_chair = _scheduled_session(
        event,
        space,
        title="Last Chair Saga",
        slug="last-chair-saga",
        presenter="Hearth GM",
        description="One chair left.",
        seats=2,
        hour=3,
    )
    _seat(
        last_chair,
        _flow_user("e2e-hearth-regular", name="Hearth Regular"),
        SessionParticipationStatus.CONFIRMED,
    )


# A full one-seat session with two people waiting. The organizer raises the
# limit by one in the panel, which must seat the first waiter and only her.
# One session per attempt, because a raise cannot be taken back.
# Driven by capacity-promotion.auth.spec.ts.
def _create_capacity_lab_event(sphere: Sphere) -> None:
    event = _create_event(
        sphere,
        name="Tidewater Moot",
        slug="tidewater-moot",
        description="More chairs arrive.",
        start_offset=timedelta(days=24),
        duration_hours=12,
        publication_offset=timedelta(days=1),
        enrollment_banner="Enrollment is open",
    )
    category = ProposalCategory.objects.create(
        event=event,
        name="Skirmish",
        slug="skirmish",
        min_participants_limit=1,
        max_participants_limit=8,
        durations=["PT2H"],
    )
    venue = _create_venue(event, name="Tide Hall", slug="tide-hall")
    area = _create_area(venue, name="Tide Floor", slug="tide-floor")
    space = _create_space(area, name="Tide Table", slug="tide-table", capacity=8)
    holder = _flow_user("e2e-tide-holder", name="Tide Holder")
    first = _flow_user_state("e2e-tide-first", name="Ilse First")
    second = _flow_user_state("e2e-tide-second", name="Otto Second")
    for attempt in range(1, _E2E_ATTEMPTS + 1):
        session = _scheduled_session(
            event,
            space,
            title=f"Harbor Siege {attempt}",
            slug=f"harbor-siege-{attempt}",
            presenter="Tide GM",
            description="A full table with two people waiting.",
            seats=1,
            hour=(attempt - 1) * 3,
        )
        session.category = category
        session.status = SessionStatus.ACCEPTED
        session.save(update_fields=["category", "status"])
        # Creation order is queue order: the first waiter joined first.
        for user, status in (
            (holder, SessionParticipationStatus.CONFIRMED),
            (first, SessionParticipationStatus.WAITING),
            (second, SessionParticipationStatus.WAITING),
        ):
            _seat(session, user, status)


# Proposals waiting for a decision next to one already on the agenda, for the
# bulk status bar. Driven by proposal-bulk-review.spec.ts, which puts every
# status back when it is done.
def _create_review_desk_event(sphere: Sphere) -> None:
    event = _create_event(
        sphere,
        name="Quillmark Convention",
        slug="quillmark-con",
        description="A pile of proposals to get through.",
        start_offset=timedelta(days=26),
        duration_hours=8,
        publication_offset=timedelta(days=1),
        proposals_open=True,
    )
    category = ProposalCategory.objects.create(
        event=event,
        name="Tabletop",
        slug="tabletop",
        min_participants_limit=1,
        max_participants_limit=8,
        durations=["PT2H"],
    )
    venue = _create_venue(event, name="Quill Hall", slug="quill-hall")
    area = _create_area(venue, name="Quill Floor", slug="quill-floor")
    space = _create_space(area, name="Quill Room", slug="quill-room", capacity=8)
    for title in ("Moonlit Heist", "Clockwork Duel", "Ashen Choir"):
        Session.objects.create(
            event=event,
            category=category,
            facilitator_name="Quill GM",
            title=title,
            slug=title.lower().replace(" ", "-"),
            description="A proposal waiting for a decision.",
            duration="PT2H",
            participants_limit=4,
            min_age=0,
            status=SessionStatus.PENDING,
        )
    anchored = _scheduled_session(
        event,
        space,
        title="Anchored Saga",
        slug="anchored-saga",
        presenter="Quill GM",
        description="Already on the agenda.",
        seats=4,
        hour=1,
    )
    anchored.category = category
    anchored.status = SessionStatus.ACCEPTED
    anchored.save(update_fields=["category", "status"])


# One accepted session nobody has placed yet and one room to place it in: the
# organizer puts it on the timetable and takes it off again, and the public
# schedule follows. Driven by timetable-publish.spec.ts.
def _create_placement_lab_event(sphere: Sphere) -> None:
    event = _create_event(
        sphere,
        name="Gilded Bazaar",
        slug="gilded-bazaar",
        description="A programme that fills in as the organizer places it.",
        start_offset=timedelta(days=29),
        duration_hours=8,
        publication_offset=timedelta(days=1),
    )
    category = ProposalCategory.objects.create(
        event=event,
        name="Stories",
        slug="stories",
        min_participants_limit=1,
        max_participants_limit=8,
        durations=["PT2H"],
    )
    venue = _create_venue(event, name="Bazaar Hall", slug="bazaar-hall")
    _create_space(venue, name="Brass Room", slug="brass-room", capacity=8)
    Session.objects.create(
        event=event,
        category=category,
        facilitator_name="Bazaar GM",
        title="Brass Lantern Tale",
        slug="brass-lantern-tale",
        description="Accepted, waiting for a room and an hour.",
        duration="PT2H",
        participants_limit=6,
        min_age=0,
        status=SessionStatus.ACCEPTED,
    )


# An event with a scheduled session and no enrollment window yet: the
# organizer opens one in the panel and closes it again. Driven by
# panel-enrollment-window.spec.ts.
def _create_window_lab_event(sphere: Sphere) -> None:
    event = _create_event(
        sphere,
        name="Saffron Gathering",
        slug="saffron-gathering",
        description="Enrollment opens when the organizer says so.",
        start_offset=timedelta(days=27),
        duration_hours=8,
        publication_offset=timedelta(days=1),
    )
    venue = _create_venue(event, name="Saffron Hall", slug="saffron-hall")
    area = _create_area(venue, name="Saffron Floor", slug="saffron-floor")
    space = _create_space(area, name="Saffron Room", slug="saffron-room", capacity=6)
    _scheduled_session(
        event,
        space,
        title="Spice Route",
        slug="spice-route",
        presenter="Saffron GM",
        description="A session waiting for its enrollment window.",
        seats=6,
        hour=1,
    )


# Three members who answer an encounter the e2e-tester sets up with two
# spots. Driven by encounter-rsvp.auth.spec.ts.
def _create_encounter_guests() -> None:
    _flow_user_state("e2e-rsvp-first", name="Juniper Guest")
    _flow_user_state("e2e-rsvp-second", name="Rowan Guest")
    _flow_user_state("e2e-rsvp-third", name="Sage Guest")


def _create_anon_proposals_event(sphere: Sphere) -> Event:
    event = _create_event(
        sphere,
        name="Open Mic Proposals",
        slug="open-mic",
        description="Drop-in showcase — pitch a one-shot, no account required.",
        start_offset=timedelta(days=15),
        duration_hours=8,
        publication_offset=timedelta(days=2),
        proposals_open=True,
        allow_anonymous_proposals=True,
    )
    category = ProposalCategory.objects.create(
        event=event,
        name="Open Mic",
        slug="open-mic",
        min_participants_limit=1,
        max_participants_limit=6,
        durations=["PT1H"],
    )
    # Open-ended by nature, so the proposer answers it by writing in: the
    # write-in flow and the comma hint are exercised here.
    triggers = SessionField.objects.create(
        event=event,
        name="Trigger warnings",
        question="Any trigger warnings?",
        slug="triggers",
        field_type="select",
        is_multiple=True,
        allow_custom=True,
        is_public=True,
        icon="exclamation-triangle",
        order=1,
    )
    for order, (value, label) in enumerate(
        (("violence", "Violence"), ("horror", "Horror"))
    ):
        SessionFieldOption.objects.create(
            field=triggers, value=value, label=label, order=order
        )
    SessionFieldRequirement.objects.create(
        category=category, field=triggers, is_required=False
    )
    return event


def _create_slot_availability_event(sphere: Sphere, *, tester: User) -> Event:
    # An organizer who draws time slots gets them offered in place of parts
    # of a day; a proposal that picked one carries its hours to the card and
    # the accept page.
    event = _create_event(
        sphere,
        name="Slotted Weekend",
        slug="slot-con",
        description="A day of fixed blocks, offered to proposers as they are.",
        start_offset=timedelta(days=16),
        duration_hours=10,
        publication_offset=timedelta(days=2),
        proposals_open=True,
        allow_anonymous_proposals=True,
    )
    category = ProposalCategory.objects.create(
        event=event,
        name="Blocks",
        slug="blocks",
        min_participants_limit=1,
        max_participants_limit=6,
        durations=["PT1H"],
        asks_availability=True,
    )
    TimeSlot.objects.create(
        event=event,
        start_time=event.start_time,
        end_time=event.start_time + timedelta(hours=4),
    )
    afternoon = TimeSlot.objects.create(
        event=event,
        start_time=event.start_time + timedelta(hours=4),
        end_time=event.start_time + timedelta(hours=8),
    )
    venue = _create_venue(event, name="Block Hall", slug="block-hall")
    area = _create_area(venue, name="Block Floor", slug="block-floor")
    _create_space(area, name="Block Room", slug="block-room", capacity=6)
    proposal = Session.objects.create(
        event=event,
        presenter=tester,
        facilitator_name="E2E Tester",
        contact_email="e2e@test.local",
        category=category,
        title="Afternoon Block Proposal",
        slug="afternoon-block-proposal",
        description="Picked the afternoon slot.",
        duration="PT1H",
        participants_limit=4,
        status=SessionStatus.PENDING,
    )
    proposal.time_slots.add(afternoon)
    return event


def _reuse_fields(event: Event) -> list[SessionField]:
    # The same questions on both editions, as an organizer running a series
    # would set them up: an answer carries over by its field's slug.
    system = SessionField.objects.create(
        event=event,
        name="System",
        question="Which system will you run?",
        slug="system",
        field_type="text",
        is_public=True,
        icon="book-open",
        order=0,
    )
    audience = SessionField.objects.create(
        event=event,
        name="Audience",
        question="Who is it for?",
        slug="audience",
        field_type="select",
        is_public=True,
        icon="users",
        order=1,
    )
    for order, value in enumerate(("Beginners", "Veterans", "Everyone")):
        SessionFieldOption.objects.create(
            field=audience, value=value, label=value, order=order
        )
    notes = SessionField.objects.create(
        event=event,
        name="Notes",
        question="Anything the organizers should know?",
        slug="notes",
        field_type="text",
        is_public=False,
        order=2,
    )
    equipment = SessionField.objects.create(
        event=event,
        name="Equipment",
        question="What do you need at the table?",
        slug="equipment",
        icon="wrench",
        field_type="select",
        is_multiple=True,
        allow_custom=True,
        is_public=False,
        order=3,
    )
    for order, value in enumerate(("Projector", "Whiteboard")):
        SessionFieldOption.objects.create(
            field=equipment, value=value, label=value, order=order
        )
    return [system, audience, notes, equipment]


def _create_reuse_proposal_scenario(sphere: Sphere) -> None:
    """Seed two editions of a series for propose-reuse.auth.spec.

    The dedicated presenter ran a scheduled session at the past edition, whose
    modal is the reference the propose page is compared against, and proposes
    at the next one, which asks the same questions.
    """
    user = User.objects.create_user(
        username="e2e-reuser",
        email="e2e-reuser@test.local",
        password="e2e-reuser-123",
        name="Ola Wrzos",
        slug="e2e-reuser",
    )
    _write_storage_state(
        user,
        domain=_cookie_domain(),
        path=REPO_ROOT / "tests" / "e2e" / ".auth-state-reuser.json",
    )
    past = _create_event(
        sphere,
        name="Mothership Nights I",
        slug="mothership-nights-1",
        description="The first night of the Mothership series.",
        start_offset=timedelta(days=-30),
        duration_hours=8,
        publication_offset=timedelta(days=40),
    )
    room = _create_space(
        _create_area(
            _create_venue(past, name="Hangar", slug="hangar"), name="Deck", slug="deck"
        ),
        name="Airlock",
        slug="airlock",
    )
    session = _create_session(
        past,
        room,
        title="First time at the table? Play Mothership",
        slug="first-mothership",
        presenter=user.name,
        description=(
            "Prospero's mining station stopped answering, and your ship is the "
            "closest one. The rules take five minutes; the rest you find out "
            "at the table."
        ),
        start_offset=timedelta(hours=2),
        duration_hours=2,
        participants_limit=4,
        min_age=16,
    )
    session.presenter = user
    session.duration = "PT2H"
    session.save(update_fields=["presenter", "duration"])
    system, audience, notes, equipment = _reuse_fields(past)
    for field, value in (
        (system, "Mothership 1e"),
        (audience, "Beginners"),
        (notes, "A table near a socket, please."),
        (equipment, ["Projector", "extension cord"]),
    ):
        SessionFieldValue.objects.create(session=session, field=field, value=value)

    upcoming = _create_event(
        sphere,
        name="Mothership Nights II",
        slug="mothership-nights-2",
        description="The second night of the Mothership series.",
        start_offset=timedelta(days=30),
        duration_hours=8,
        publication_offset=timedelta(days=2),
        proposals_open=True,
    )
    category = ProposalCategory.objects.create(
        event=upcoming,
        name="RPG",
        slug="rpg",
        min_participants_limit=1,
        max_participants_limit=6,
        durations=["PT2H", "PT3H"],
    )
    for order, field in enumerate(_reuse_fields(upcoming)):
        SessionFieldRequirement.objects.create(
            category=category, field=field, is_required=False, order=order
        )


def _create_discord_proposal_scenario(sphere: Sphere) -> None:
    """Seed an event asking proposers for their Discord handle, for discord-proposal.

    The dedicated user already holds a handle, so the wizard has nothing to ask
    them; the shared e2e-tester has none and still sees the question.
    """
    user = User.objects.create_user(
        username="e2e-discord",
        email="e2e-discord@test.local",
        password="e2e-discord-123",
        name="E2E Discord",
        slug="e2e-discord",
        discord_username="e2e_dragon",
    )
    _write_storage_state(
        user,
        domain=_cookie_domain(),
        path=REPO_ROOT / "tests" / "e2e" / ".auth-state-discord.json",
    )
    event = _create_event(
        sphere,
        name="Pub Night Proposals",
        slug="pub-night",
        description="RPG sessions at the pub; GMs get a Discord channel.",
        start_offset=timedelta(days=20),
        duration_hours=6,
        publication_offset=timedelta(days=2),
        proposals_open=True,
    )
    ProposalCategory.objects.create(
        event=event,
        name="RPG",
        slug="rpg",
        min_participants_limit=1,
        max_participants_limit=6,
        durations=["PT3H"],
    )
    PersonalDataField.objects.create(
        event=event,
        name="Discord",
        question="Identyfikator discord",
        slug="discord",
        field_type="discord",
        is_required=True,
    )


def _create_age_scenarios() -> None:
    unknown = User.objects.create_user(
        username="e2e-age-unknown",
        name="Privacy First",
        slug="e2e-age-unknown",
        password="e2e-age-unknown-123",
    )
    _write_storage_state(
        unknown,
        domain=_cookie_domain(),
        path=REPO_ROOT / "tests/e2e/.auth-state-age-unknown.json",
    )
    for scenario in ("teen", "older", "child", "cross-sphere"):
        session = SessionStore()
        session["pending_signup"] = {
            "authentication": {
                "identity": {
                    "provider_user_id": f"e2e-age-{scenario}",
                    "email": "",
                    "email_verified": False,
                    "name": f"Age {scenario}",
                    "avatar_url": "",
                    "legacy_id": "",
                },
                "session_id": "",
            },
            "redirect_to": (
                "http://another.localhost:8000/" if scenario == "cross-sphere" else ""
            ),
            "confirmation_token": "",
            "started_at": timezone.now().isoformat(),
        }
        session.create()
        state = {
            "cookies": [{
                "name": "sessionid",
                "value": session.session_key,
                "domain": _cookie_domain(),
                "path": "/",
                "httpOnly": True,
                "secure": False,
                "sameSite": "Lax",
            }],
            "origins": [],
        }
        (REPO_ROOT / f"tests/e2e/.auth-state-age-{scenario}.json").write_text(
            json.dumps(state), encoding="utf-8"
        )


def _create_privacy_scenarios() -> None:
    _create_site("ludamus.localhost:8001", name="Privacy root")
    _create_site("another.ludamus.localhost:8001", name="Privacy sibling")
    for scenario, age_band in (
        ("revocation", AgeBand.SIXTEEN_PLUS),
        ("loading", AgeBand.SIXTEEN_PLUS),
        ("legacy", AgeBand.THIRTEEN_TO_FIFTEEN),
    ):
        user = User.objects.create_user(
            username=f"e2e-privacy-{scenario}",
            slug=f"e2e-privacy-{scenario}",
            name="Privacy participant",
            age_band=age_band,
        )
        _write_storage_state(
            user,
            domain=".ludamus.localhost",
            path=REPO_ROOT / f"tests/e2e/.auth-state-privacy-{scenario}.json",
        )


def main() -> None:
    # NOTE: the seed's passwords guard nothing, and hashing them at full
    # strength took most of this script's time. A hash names its own rounds, so
    # signing in with one still works.
    PBKDF2PasswordHasher.iterations = 1
    root_domain = _root_domain_for_seed()
    call_command("flush", verbosity=0, interactive=False)

    # Root site used for fallbacks / redirects
    _create_root_site(root_domain, name="Root Domain")

    sphere_domain = (
        os.environ.get("E2E_SPHERE_DOMAIN") or os.environ.get("E2E_HOST") or root_domain
    )
    _, sphere = _create_site(sphere_domain, name="E2E Test")

    _ensure_spheres_for_all_sites()
    # NOTE: the seeded events are conventions, every session in a room. A space
    # is optional by default now; the meetup event below opts out on its own.
    Sphere.objects.update(require_session_space=True)

    # Test user for authenticated e2e tests
    tester = _create_test_user()
    _create_age_scenarios()
    _create_privacy_scenarios()

    superuser = User.objects.create_superuser(
        username="admin",
        email="admin@test.local",
        password="admin",
        name="Admin",
        slug="admin",
    )
    superuser_state_path = REPO_ROOT / "tests" / "e2e" / ".auth-state-superuser.json"
    _write_storage_state(superuser, domain=_cookie_domain(), path=superuser_state_path)

    # Full session with a dedicated waiter, for the promotion e2e.
    _create_promotion_scenario(sphere, superuser=superuser)

    # A session its viewer presents, for the modal footer e2e.
    _create_facilitator_edit_scenario(sphere, superuser=superuser)

    # A dedicated user with content + destination notifications, for the
    # notification overlay + list e2e.
    _create_notifications_scenario()
    _create_notification_history_scenario()
    _create_staff_waiting_cases_scenario(sphere)
    _create_mention_mail_scenario()
    _create_unlisted_and_team_scenario(sphere)
    _create_event_deletion_scenario()

    _create_party_companion_scenario()
    _create_party_guest_companion_scenario()
    _create_avatar_upload_scenario()
    _create_avatar_drop_scenario()

    # Seats held after the enrollment window shut, for the late-resignation e2e.
    _create_closed_enrollment_scenario(sphere, tester=tester)

    # A seat on a finished convention, for the past-session banner e2e.
    _create_past_enrollment_scenario(sphere, tester=tester)

    # Both ways in on an open window, for the enroll-states e2e.
    _create_enroll_states_scenario(sphere)
    _create_privacy_host_scenario(sphere)

    # A half-seating window the reader is not in, for the seat-count e2e.
    _create_early_access_scenario(sphere)
    _create_upcoming_enrollment_scenario(sphere)
    _create_roster_details_scenario(sphere)
    _create_shadowban_flags_scenario(sphere)
    _create_guild_marks_scenario(sphere)
    _create_map_link_scenario(sphere)
    _create_proposal_answers_scenario(sphere)
    _create_roster_lab_scenario(sphere)
    _create_answer_lab_scenario(sphere)
    _create_proposal_cards_scenario(sphere, tester=tester)
    _create_chip_lab_scenario(sphere)

    # A session description full of hostile markup, for the sanitiser e2e.
    _create_markdown_sanitising_scenario(sphere)

    # A catalogue tool for the tool-page e2e, which answers for its address
    # itself, so nothing leaves the machine.
    ExternalTool.objects.create(
        name="Table Manager", slug="table-manager", url="https://tables.example.test/"
    )

    # Staff manager user for panel e2e tests (helpers/auth.ts signInAsManager)
    manager = User.objects.create_user(
        username="e2e-manager",
        email="e2e-manager@test.local",
        password="e2e-manager-123",
        name="E2E Manager",
        slug="e2e-manager",
        is_staff=True,
    )
    sphere.managers.add(manager)
    _write_storage_state(
        manager,
        domain=_cookie_domain(),
        path=REPO_ROOT / "tests" / "e2e" / ".auth-state-manager.json",
    )

    # An event selling tickets on a connected Stripe account.
    _create_ticket_sales_scenario(sphere, tester=tester)

    local_manager = User.objects.create_user(
        username="auth0|local-manager",
        email="default@example.com",
        password=None,
        name="Local Manager",
        slug="auth0local-manager",
    )
    sphere.managers.add(local_manager)

    # Second sphere with NO events — used to test panel redirect
    _, empty_sphere = _create_site("another.localhost:8000", name="Empty Sphere")
    empty_manager = User.objects.create_user(
        username="e2e-manager-empty",
        email="e2e-manager-empty@test.local",
        password="e2e-manager-empty-123",
        name="E2E Manager Empty",
        slug="e2e-manager-empty",
        is_staff=True,
    )
    empty_sphere.managers.add(empty_manager)

    # Persist a session for the empty-sphere manager (cookie-based login)
    empty_session = SessionStore()
    empty_session["_auth_user_id"] = str(empty_manager.pk)
    empty_session["_auth_user_backend"] = "django.contrib.auth.backends.ModelBackend"
    empty_session["_auth_user_hash"] = empty_manager.get_session_auth_hash()
    empty_session.create()

    empty_state = {
        "cookies": [{
            "name": "sessionid",
            "value": empty_session.session_key,
            "domain": "another.localhost",
            "path": "/",
            "httpOnly": True,
            "secure": False,
            "sameSite": "Lax",
        }],
        "origins": [],
    }
    empty_state_path = REPO_ROOT / "tests" / "e2e" / ".auth-state-empty.json"
    empty_state_path.write_text(json.dumps(empty_state, indent=2))

    upcoming_event = _create_event(
        sphere,
        name="Autumn Open Playtest",
        slug="autumn-open",
        description=(
            "A cozy meetup packed with prototypes, mentors, and hands-on demos.\n"
            "Bring dice, meeples, and curiosity!"
        ),
        start_offset=timedelta(days=1),
        # Span two days so the event encloses its day-2 session (below) and the
        # day/hour filters have more than one day to work with.
        duration_hours=28,
        publication_offset=timedelta(days=2),
        enrollment_banner="Enrollment is open—grab a slot before we fill up!",
        allow_anonymous=True,
        proposals_open=True,
    )

    # Create venue hierarchy for the upcoming event
    main_venue = _create_venue(
        upcoming_event,
        name="Convention Center",
        slug="convention-center",
        address="123 Gaming Street, Tabletop City",
    )

    main_hall_area = _create_area(
        main_venue,
        name="Main Hall",
        slug="main-hall",
        description="The central gaming area with multiple tables.",
    )

    lounge_area = _create_area(
        main_venue,
        name="Lounge",
        slug="lounge",
        description="A cozy space for smaller gatherings.",
    )

    east_wing_space = _create_space(
        main_hall_area, name="East Wing", slug="east-wing", capacity=30
    )

    fireside_space = _create_space(
        lounge_area, name="Fireside Alcove", slug="fireside-alcove", capacity=12
    )

    tester = User.objects.get(username="e2e-tester")

    mega_session = _create_session(
        upcoming_event,
        east_wing_space,
        title="Mega Strategy Lab",
        slug="mega-strategy",
        presenter="Alex Morgan",
        description="Deep dive into asymmetric mechanics and pacing tricks.",
        start_offset=timedelta(hours=1),
        duration_hours=2,
    )

    _create_session(
        upcoming_event,
        fireside_space,
        title="Cozy Storytellers Circle",
        slug="story-circle",
        presenter="Priya Chen",
        description="Collaborative narrative building with lightweight prompts.",
        start_offset=timedelta(hours=2),
        duration_hours=1,
        # Drop-in: no sign-up, so the specs have a session the enrollment
        # filter must exclude and whose modal shows no seat fraction.
        participants_limit=0,
        # Open to everyone, so the age filter has an unrestricted session
        # to keep visible below its siblings' 10+ requirement.
        min_age=0,
    )

    neon_session = _create_session(
        upcoming_event,
        fireside_space,
        title="Przygoda w Mieście Neonów",
        slug="neon-city-adventure",
        presenter="Radek Włodarczyk",
        description=(
            'Przygoda w stylu filmu "Jumanji". Na strychu znajdujecie grę '
            "komputerową z lat 90 o wojnach gangów w cyberpunkowym Mieście "
            "Neonów. Gdy próbujecie w nią zagrać, gra wciąga was w swój "
            "wirtualny świat, gdzie jako wybrane postaci zmierzycie się z "
            "okrutnym Bossem Akimurą i jego armią cyberninja."
        ),
        # Scheduled on the event's second day so the day/hour filters appear.
        start_offset=timedelta(days=1, hours=1),
        duration_hours=1,
    )

    for session, name in ((mega_session, "Workshops"), (neon_session, "Roleplaying")):
        session.category = ProposalCategory.objects.create(
            event=upcoming_event, name=name, slug=name.lower()
        )
        session.save(update_fields=["category"])

    _create_tone_field_scenario(
        upcoming_event, picked_session=mega_session, mixed_session=neon_session
    )

    proposal_category = ProposalCategory.objects.create(
        event=upcoming_event,
        name="RPG Proposals",
        slug="rpg-proposals",
        min_participants_limit=1,
        max_participants_limit=6,
        durations=["PT1H"],
    )
    pending_session = Session.objects.create(
        event=upcoming_event,
        presenter=tester,
        facilitator_name="E2E Tester",
        contact_email="e2e@test.local",
        category=proposal_category,
        title="Pending Neon Proposal",
        slug="pending-neon-proposal",
        description="Proposal review modal content used by e2e tests.",
        duration="PT1H",
        participants_limit=4,
        min_age=12,
        status=SessionStatus.PENDING,
    )
    SessionAvailability.objects.create(
        session=pending_session,
        day=programme_date(upcoming_event.start_time, get_current_timezone()),
        part=DayPart.EVENING,
    )

    # A second proposal covering the card's other two arms: no participants
    # limit at all (which must render nothing, not "0 seats"), and more
    # offered times than the meta row can name.
    open_session = Session.objects.create(
        event=upcoming_event,
        presenter=tester,
        facilitator_name="E2E Tester",
        contact_email="e2e@test.local",
        category=proposal_category,
        title="Open Table Proposal",
        slug="open-table-proposal",
        description="No sign-up, several possible times.",
        duration="PT1H",
        participants_limit=0,
        min_age=0,
        status=SessionStatus.PENDING,
    )
    first_day = programme_date(upcoming_event.start_time, get_current_timezone())
    SessionAvailability.objects.bulk_create(
        SessionAvailability(
            session=open_session, day=first_day + timedelta(days=offset), part=part
        )
        for offset, part in (
            (0, DayPart.MORNING),
            (1, DayPart.EVENING),
            (2, DayPart.AFTERNOON),
        )
    )

    # Dedicated events for the mutating panel / cover-image specs, so they
    # never write to autumn-open (kept read-only for the public-page specs).
    _create_panel_lab_event(sphere)
    _create_konwencik_preview_event(sphere)
    _create_panel_crud_event(sphere)
    _create_track_setup_event(sphere)
    _create_public_track_event(sphere)
    _create_private_track_event(sphere)
    _create_replaced_pictures_scenario(sphere)
    _create_host_pictures_scenario(sphere, manager=manager)
    _create_guild_roster_event(sphere)
    _create_merge_event(
        sphere,
        name="Emberfall Moot",
        slug="emberfall-moot",
        description="A mountain moot whose presenters signed up more than once.",
        start_offset=timedelta(days=28),
    )
    _create_profile_editor_scenario(sphere)
    _create_email_verification_profiles()
    _create_email_change_profile()
    _create_party_refusals_scenario()
    _create_party_enrollment_scenario()
    _create_merge_event(
        sphere,
        name="Mistvale Meet",
        slug="mistvale-meet",
        description="A valley meet whose presenters signed up twice.",
        start_offset=timedelta(days=30),
    )
    _create_cover_lab_event(sphere)
    _create_design_lab_event(sphere)
    _create_anon_proposals_event(sphere)
    _create_slot_availability_event(sphere, tester=tester)
    _create_discord_proposal_scenario(sphere)
    _create_reuse_proposal_scenario(sphere)
    _create_accept_lab_event(sphere)
    _create_meetup_without_rooms_event(sphere)
    _create_accept_crowded_event(sphere)
    _create_orphan_answers_event(sphere, tester=tester)
    _create_single_slot_event(sphere)
    _create_session_covers_event(sphere)
    _create_slot_states_event(sphere)
    _create_anonymous_signup_event(sphere)
    _create_party_seats_event(sphere)
    _create_party_history_scenario(sphere)
    _create_tally_night_event(sphere)
    _create_companion_seat_event(sphere)
    _create_capacity_lab_event(sphere)
    _create_review_desk_event(sphere)
    _create_window_lab_event(sphere)
    _create_placement_lab_event(sphere)
    _create_encounter_guests()

    seed_module = import_module("kapitularz_print_seed")
    seed_module.seed_kapitularz_print_event(sphere)

    past_event = _create_event(
        sphere,
        name="Retro Mini Jam",
        slug="retro-mini-jam",
        description="Weekend jam focused on 8-bit vibes and tactile puzzlers.",
        start_offset=timedelta(days=-7),
        duration_hours=6,
        publication_offset=timedelta(days=8),
    )

    # Create venue hierarchy for the past event
    retro_venue = _create_venue(
        past_event,
        name="Arcade Hall",
        slug="arcade-hall",
        address="456 Pixel Lane, Retro Town",
    )

    arcade_area = _create_area(
        retro_venue,
        name="Main Arcade Floor",
        slug="main-floor",
        description="Classic arcade machines and gaming tables.",
    )

    _create_space(arcade_area, name="Puzzle Corner", slug="puzzle-corner", capacity=8)

    # Seed encounter owned by the e2e-tester user. Used by e2e tests covering
    # the organizer-only QR-share dialog on the notice-board encounter detail.
    sphere.encounters_policy = EncountersPolicy.EVERYONE
    sphere.save(update_fields=["encounters_policy"])
    Encounter.objects.create(
        sphere=sphere,
        creator=tester,
        title="Backyard Tactics Night",
        description="Casual evening of light wargames and snacks.",
        game="Memoir '44",
        start_time=timezone.now() + timedelta(days=2, hours=8),
        end_time=timezone.now() + timedelta(days=2, hours=11),
        place="Tester's place",
        max_participants=4,
        share_code="ENCQR1",
    )
    # An encounter under way, for the countdown's "has started" state. Not
    # listed and not the tester's, so no feed or dashboard shows it.
    Encounter.objects.create(
        sphere=sphere,
        creator=empty_manager,
        title="Already Rolling",
        game="Memoir '44",
        start_time=timezone.now() - timedelta(hours=1),
        end_time=timezone.now() + timedelta(hours=2),
        place="The back room",
        max_participants=4,
        share_code="ENCGO1",
    )

    for domain, name in zip(
        settings.LANDING_CONVENTION_DOMAINS,
        ("Kapitularz", "Bachanalia Fantastyczne", "Otwarte Opcje Fantastyczne"),
        strict=True,
    ):
        _, convention_sphere = _create_site(domain, name=name)
        convention_sphere.name = name
        convention_sphere.save(update_fields=["name"])
        _create_event(
            convention_sphere,
            name=name,
            slug=f"landing-{convention_sphere.pk}",
            description="Published cover examples for the landing page.",
            start_offset=timedelta(days=-20),
            duration_hours=8,
            publication_offset=timedelta(days=30),
        )

    _, foreign_sphere = _create_site("foreign.localhost:8000", name="Foreign Programme")
    foreign_event = _create_event(
        foreign_sphere,
        name="Foreign Programme",
        slug="foreign-programme",
        description="Event used to verify sphere-scoped organizer access.",
        start_offset=timedelta(days=30),
        duration_hours=8,
        publication_offset=timedelta(days=1),
    )
    # A bookmark from another sphere's event, so the dashboard's Coming up
    # section has a cross-sphere starred row to show. Driven by
    # dashboard.auth.spec.ts.
    foreign_hall = _create_venue(
        foreign_event, name="Foreign Hall", slug="foreign-hall"
    )
    foreign_table = _create_space(
        _create_area(foreign_hall, name="Ground floor", slug="ground-floor"),
        name="Table 1",
        slug="table-1",
    )
    starred = _scheduled_session(
        foreign_event,
        foreign_table,
        title="Starred Dungeon Crawl",
        slug="starred-dungeon-crawl",
        presenter="Foreign GM",
        description="A session the tester bookmarked but holds no seat at.",
        seats=5,
        hour=1,
    )
    SessionBookmark.objects.create(user=tester, session=starred)
    # Where the tester waits and where a seat is held for them: Coming up says
    # which is which, and the offer carries its claim button.
    for hour, title, slug, status in (
        (3, "Waitlisted Heist", "waitlisted-heist", SessionParticipationStatus.WAITING),
        (5, "Offered Duel", "offered-duel", SessionParticipationStatus.OFFERED),
    ):
        held = _scheduled_session(
            foreign_event,
            foreign_table,
            title=title,
            slug=slug,
            presenter="Foreign GM",
            description="A seat the tester waits for or was offered.",
            seats=1,
            hour=hour,
        )
        # A covered row, so the dashboard's cover strip has a shape to check.
        if status is SessionParticipationStatus.WAITING:
            held.cover_image.save(f"{slug}.png", _cover_png(), save=True)
        SessionParticipation.objects.create(
            session=held,
            user=tester,
            status=status.value,
            **(
                {
                    "claim_token": "e2e-dashboard-offer",
                    "offer_expires_at": timezone.now() + timedelta(days=1),
                }
                if status is SessionParticipationStatus.OFFERED
                else {}
            ),
        )
    # Announcements belong to a sphere that runs a programme: they sit above
    # its feed, for people who came for that feed. The root sphere has none of
    # that, so this is where the rendering is covered.
    Announcement.objects.get_or_create(
        sphere=foreign_sphere,
        title="Doors open at 9:00",
        defaults={
            "content": "Badge pickup is in the main hall, right past the desk.",
            "is_published": True,
        },
    )

    _seed_feed_cards_sphere(tester)
    _create_board_tags()
    _create_board_archive(sphere)
    # Seeded accounts have browsed in English, the language the suite reads,
    # so a notification raised before their first request still reads in it.
    User.objects.update(language="en")


def _create_board_tags() -> None:
    # The listing form's tag picker, driven by board.auth.spec.ts. Tags are
    # global, so the category is one no other spec filters by.
    category = TagCategory.objects.create(name="Game system", slug="game-system")
    for name, slug in (
        ("Blades in the Dark", "blades-in-the-dark"),
        ("Dungeons & Dragons", "dungeons-and-dragons"),
        ("Mörk Borg", "mork-borg"),
    ):
        Tag.objects.create(
            category=category, name=name, slug=slug, search_key=tag_search_key(name)
        )


def _create_board_archive(sphere: Sphere) -> None:
    # More closed listings than the smallest page holds, driven by
    # board-pagination.auth.spec.ts. Closed, so the board other specs read
    # does not show them.
    author = _flow_user("e2e-board-archivist", name="Archive Keeper")
    opened = timezone.now() - timedelta(days=30)
    for number in range(1, 13):
        Listing.objects.create(
            sphere=sphere,
            author=author,
            seeking=ListingSeeking.PLAYERS,
            title=f"Archived table {number:02d}",
            what="A table that already met.",
            when_text="Last month",
            contact=ListingContact.EMAIL,
            status=ListingStatus.CLOSED,
            opened_at=opened - timedelta(hours=number),
        )


def _seed_feed_cards_sphere(tester: User) -> None:
    # The calendar page on feed cards, driven by feed-cards.spec.ts. Fixed
    # dates, so the page's lines are known exactly; one relative event for the
    # state that only exists while something is running.
    _, sphere = _create_site("feed.localhost:8000", name="Feed Cards")
    sphere.encounters_policy = EncountersPolicy.EVERYONE
    sphere.save()
    tz = get_current_timezone()
    now = timezone.now()
    # Harvest Convention's description is Markdown, driven by
    # event-description.spec.ts: rendered on its page, plain text on its card
    # and in its link preview.
    for name, slug, start, end, description in (
        (
            "Harvest Convention",
            "harvest-convention",
            datetime(2031, 10, 30, 10, tzinfo=tz),
            datetime(2031, 11, 1, 18, tzinfo=tz),
            (
                "Three days of **board games** and [open tables]"
                "(https://example.com/tables).\n\nThe bar stays open late."
            ),
        ),
        (
            "Sunday Pub Session",
            "sunday-pub-session",
            datetime(2031, 11, 9, 13, tzinfo=tz),
            datetime(2031, 11, 9, 18, tzinfo=tz),
            "",
        ),
        (
            "Running Marathon",
            "running-marathon",
            now - timedelta(days=1),
            now + timedelta(days=1),
            "",
        ),
    ):
        Event.objects.create(
            sphere=sphere,
            name=name,
            slug=slug,
            description=description,
            start_time=start,
            end_time=end,
            publication_time=min(start, now) - timedelta(days=1),
        )
    for title, code, start, end in (
        # Runs past midnight: still one evening on the calendar.
        (
            "Late Night Tactics",
            "FEED01",
            datetime(2031, 11, 4, 19, tzinfo=tz),
            datetime(2031, 11, 5, 1, tzinfo=tz),
        ),
        ("Old Tuesday Table", "FEED02", datetime(2025, 9, 23, 18, tzinfo=tz), None),
    ):
        Encounter.objects.create(
            sphere=sphere,
            creator=tester,
            title=title,
            game="Memoir '44",
            start_time=start,
            end_time=end,
            place="Tester's place",
            max_participants=6,
            is_public=True,
            share_code=code,
        )
    # A guest without an account said yes from their calendar: they hold a spot
    # though they never signed up. Driven by feed-invited-guest.spec.ts.
    evening = Encounter.objects.get(share_code="FEED01")
    EncounterInvitee.objects.create(
        encounter=evening,
        creator=tester,
        email="guest-without-account@e2e.test",
        status=InviteeStatus.ACCEPTED.value,
    )


if __name__ == "__main__":
    main()
