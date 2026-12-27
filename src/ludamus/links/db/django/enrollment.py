"""Repositories for enrollment: waitlist promotion and anonymous flows.

`ParticipationPromotionRepository` locks a session, reports the promotion
state (seats, mode, FIFO waiters with per-member eligibility) and applies the
confirm / offer / claim / drop mutations; membership allowance is read from
stored enrollment configs (no live ticket-API call on the promotion path).
`AnonymousEnrollmentRepository` covers the code-based anonymous enrollment
reads and participation mutations.

Every transaction that decides a seat locks, in this order and before it reads
what it decides on: the `Session` row, then `lock_seat_holders` (the people
whose seats it decides and their pass owners, in one statement). The order is
in docs/agents/architecture.md.
"""

from __future__ import annotations

import logging
from datetime import UTC, datetime, timedelta
from itertools import chain
from typing import TYPE_CHECKING

from django.db.models import Count, Q

from ludamus.links.db.django.companions import active_companions, sponsors_by_member
from ludamus.links.db.django.models import (
    AgendaItem,
    DomainEnrollmentConfig,
    EnrollmentConfig,
    Event,
    Session,
    SessionParticipation,
    User,
    UserEnrollmentConfig,
)
from ludamus.links.db.django.repositories.event import session_card_stats
from ludamus.links.db.django.repositories.sessions import session_host_ids
from ludamus.links.db.django.safety import ShadowbanRepository
from ludamus.links.db.django.session_visibility import (
    closed_if_hidden,
    is_publicly_scheduled,
)
from ludamus.links.db.django.users import user_dto
from ludamus.pacts.enrollment import (
    OCCUPYING_PARTICIPATION_STATUSES,
    UNLIMITED_SLOTS,
    AnonymousEnrollmentRepositoryProtocol,
    AnonymousEventDTO,
    AnonymousLoadDTO,
    AnonymousSessionDTO,
    EnrollmentParticipationRepositoryProtocol,
    EnrollmentWindowDTO,
    EnrollmentWindowRepositoryProtocol,
    EnrollmentWindowSnapshot,
    OfferDTO,
    PromotionMode,
    PromotionStateDTO,
    SeatRepositoryProtocol,
    SessionParticipationStatus,
    SessionSeatingDTO,
    WaitingParticipantDTO,
    allowance_windows,
    distinct_recipients,
    email_domain,
)
from ludamus.pacts.enrollment_member import (
    EnrollAgendaDTO,
    EnrollSessionDTO,
    MemberEnrollmentRepositoryProtocol,
)
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.event import EventDTO
from ludamus.pacts.ids import UserId
from ludamus.pacts.user import UserType

if TYPE_CHECKING:
    from collections.abc import Iterable

    from django.db.models import QuerySet

    from ludamus.pacts.enrollment import (
        EnrollmentWindowData,
        GuestSeatData,
        HeldSeatData,
    )
    from ludamus.pacts.session_cards import SessionCardStatsDTO

_DEFAULT_OFFER_WINDOW = timedelta(hours=24)

logger = logging.getLogger(__name__)


class SeatHolderLocks:
    @staticmethod
    def lock_seat_holders(
        *, user_ids: Iterable[int], waiters_of: int | None = None
    ) -> None:
        # One statement, ordered by pk, so two transactions that share people
        # take them in the same order. FOR NO KEY UPDATE: it serialises seat
        # decisions with each other but not with the FOR KEY SHARE a foreign
        # key to the user takes, so rows written for these people elsewhere
        # in the same request never wait on it. Subqueries, not joins:
        # Postgres refuses to lock the nullable side of an outer join.
        people = Q(pk__in=list(user_ids))
        if waiters_of is not None:
            people |= Q(
                pk__in=SessionParticipation.objects.filter(
                    session_id=waiters_of, status=SessionParticipationStatus.WAITING
                ).values("user_id")
            )
        owners = User.objects.filter(people, user_type=UserType.CONNECTED).values(
            "manager_id"
        )
        locked = list(
            User.objects.select_for_update(of=("self",), no_key=True)
            .filter(people | Q(pk__in=owners))
            .order_by("pk")
            .values_list("pk", flat=True)
        )
        logger.debug("Locked seat holders %s", locked)


def _enrollment_window_snapshots(
    configs: list[EnrollmentConfig],
) -> list[EnrollmentWindowSnapshot]:
    return [EnrollmentWindowSnapshot.model_validate(config) for config in configs]


class SeatRepository(SeatHolderLocks, SeatRepositoryProtocol):
    @staticmethod
    def lock_seating(session_id: int) -> SessionSeatingDTO:
        # Only the Session row (`of="self"`): Postgres refuses to lock the
        # nullable side of the outer join select_related may add.
        session = (
            Session.objects.select_for_update(of=("self",))
            .select_related("event")
            .get(id=session_id)
        )
        return SessionSeatingDTO(
            title=session.title,
            participants_limit=session.participants_limit,
            presenter_id=session.presenter_id,
            host_ids=session_host_ids(session),
            enrolled_count=SessionParticipation.objects.filter(
                session_id=session.pk, status__in=OCCUPYING_PARTICIPATION_STATUSES
            ).count(),
            eligible_windows=_enrollment_window_snapshots(
                session.event.get_eligible_enrollment_configs(session)
            ),
        )

    @staticmethod
    def conflicted_user_ids(*, session_id: int, user_ids: list[int]) -> set[int]:
        session = Session.objects.select_related("agenda_item").get(id=session_id)
        return Session.objects.conflicted_user_ids(session, user_ids)

    @staticmethod
    def read_statuses(*, session_id: int, user_ids: list[int]) -> dict[int, str]:
        return dict(
            SessionParticipation.objects.filter(
                session_id=session_id, user_id__in=user_ids
            ).values_list("user_id", "status")
        )

    @staticmethod
    def seat(
        *,
        session_id: int,
        user_id: int,
        status: SessionParticipationStatus,
        party_id: int | None,
    ) -> None:
        participation = SessionParticipation.objects.filter(
            session_id=session_id, user_id=user_id
        ).first() or SessionParticipation(session_id=session_id, user_id=user_id)
        participation.status = status
        participation.party_id = party_id
        participation.save()

    @staticmethod
    def release(*, session_id: int, user_id: int) -> SessionParticipationStatus | None:
        try:
            participation = SessionParticipation.objects.get(
                session_id=session_id, user_id=user_id
            )
        except SessionParticipation.DoesNotExist:
            return None
        status = SessionParticipationStatus(participation.status)
        participation.delete()
        return status


class EnrollmentWindowRepository(EnrollmentWindowRepositoryProtocol):
    def __init__(self) -> None:
        self._windows = EnrollmentConfig.objects

    def list_for_event(self, event_id: int) -> list[EnrollmentWindowDTO]:
        windows = self._windows.filter(event_id=event_id).order_by("start_time", "pk")
        return [EnrollmentWindowDTO.model_validate(window) for window in windows]

    def read(self, event_id: int, pk: int) -> EnrollmentWindowDTO | None:
        window = self._windows.filter(event_id=event_id, pk=pk).first()
        return EnrollmentWindowDTO.model_validate(window) if window else None

    def create(self, event_id: int, data: EnrollmentWindowData) -> EnrollmentWindowDTO:
        window = self._windows.create(event_id=event_id, **data.model_dump())
        return EnrollmentWindowDTO.model_validate(window)

    def update(
        self, *, event_id: int, pk: int, data: EnrollmentWindowData
    ) -> EnrollmentWindowDTO | None:
        updated = self._windows.filter(event_id=event_id, pk=pk).update(
            **data.model_dump()
        )
        if not updated:
            return None
        return EnrollmentWindowDTO.model_validate(
            self._windows.get(event_id=event_id, pk=pk)
        )

    def delete(self, event_id: int, pk: int) -> bool:
        deleted, _details = self._windows.filter(event_id=event_id, pk=pk).delete()
        return deleted > 0


class EnrollmentParticipationRepository(EnrollmentParticipationRepositoryProtocol):
    @staticmethod
    def occupying_user_ids(*, user_ids: list[int], event_id: int) -> set[int]:
        return set(
            SessionParticipation.objects.filter(
                status__in=OCCUPYING_PARTICIPATION_STATUSES,
                user_id__in=user_ids,
                session__event_id=event_id,
            )
            .values_list("user_id", flat=True)
            .distinct()
        )

    @staticmethod
    def create_confirmed(seat: GuestSeatData) -> None:
        SessionParticipation.objects.create(
            session_id=seat.session_id,
            user_id=seat.user_id,
            status=SessionParticipationStatus.CONFIRMED,
            party_id=seat.party_id,
            enrolled_by_id=seat.enrolled_by_id,
        )


class ParticipationPromotionRepository(SeatRepository):
    def lock_and_read_state(self, session_id: int) -> PromotionStateDTO | None:
        try:
            # Lock only the Session row (`of="self"`): the select_related chain
            # LEFT-joins nullable relations (e.g. category) and Postgres refuses
            # FOR UPDATE on the nullable side of an outer join.
            session = (
                Session.objects.select_for_update(of=("self",))
                .select_related("category", "agenda_item", "event")
                .prefetch_related("event__enrollment_configs")
                .get(id=session_id)
            )
        except Session.DoesNotExist:
            logger.info("Session %s is gone, so nobody can be promoted", session_id)
            return None
        # Promotion only applies to scheduled sessions (those with an agenda item).
        if not hasattr(session, "agenda_item"):
            logger.info("Session %s is not on the timetable yet", session_id)
            return None
        event = session.event

        category = session.category
        mode = (
            PromotionMode(category.promotion_mode)
            if category is not None
            else PromotionMode.AUTO
        )
        window = (
            category.offer_claim_window
            if category is not None
            else _DEFAULT_OFFER_WINDOW
        )

        # Lock the waiters and their owners before reading who waits: the
        # subquery resolves them inside the lock statement, so the rows read
        # next are exactly the people held.
        self.lock_seat_holders(user_ids=(), waiters_of=session.pk)
        waiting: list[WaitingParticipantDTO] = []
        slots_by_owner: dict[int, int] = {}
        participations = list(
            session.session_participations.filter(
                status=SessionParticipationStatus.WAITING
            )
            .select_related("user")
            .order_by("creation_time")
        )
        sponsors = sponsors_by_member(p.user for p in participations)
        waiter_ids = [p.user_id for p in participations]
        conflicted = Session.objects.conflicted_user_ids(session, waiter_ids)
        recipients = {
            p.user.pk: sponsors.get(p.user.pk, p.user) for p in participations
        }
        user_allowed, domain_allowed = self._config_allowances(
            event, {r.email or "" for r in recipients.values()}
        )
        owners = {owner.pk: owner for owner in recipients.values()}
        allowed_by_owner = {
            owner.pk: allowed
            for owner in owners.values()
            if (
                allowed := self._allowed_slots(
                    owner=owner,
                    user_allowed=user_allowed,
                    domain_allowed=domain_allowed,
                )
            )
            is not None
        }
        households = {
            owner_pk: self._household_ids(owners[owner_pk])
            for owner_pk in allowed_by_owner
        }
        # One occupancy snapshot serves both reads: which waiters already hold
        # a seat, and how many of each owner's household do. Two reads could
        # straddle a concurrent commit and disagree.
        seated = EnrollmentParticipationRepository.occupying_user_ids(
            user_ids=sorted({*waiter_ids, *chain.from_iterable(households.values())}),
            event_id=event.pk,
        )
        for participation in participations:
            user = participation.user
            sponsor = sponsors.get(user.pk)
            recipient = recipients[user.pk]
            if recipient.pk not in slots_by_owner:
                slots_by_owner[recipient.pk] = self._slots_remaining(
                    allowed=allowed_by_owner.get(recipient.pk),
                    household=households.get(recipient.pk, []),
                    seated=seated,
                )
            waiting.append(
                WaitingParticipantDTO(
                    participation_id=participation.pk,
                    user_id=user.pk,
                    party_id=participation.party_id,
                    sponsor_id=sponsor.pk if sponsor is not None else None,
                    full_name=user.get_full_name(),
                    email=user.email or "",
                    creation_time=participation.creation_time,
                    has_conflict=participation.user_id in conflicted,
                    owner_slots_remaining=slots_by_owner[recipient.pk],
                    holds_event_seat=user.pk in seated,
                    recipient_user_id=recipient.pk,
                )
            )

        shadowbanned_user_ids = frozenset(
            ShadowbanRepository.banned_user_ids(UserId(session.presenter_id))
            if session.presenter_id
            else ()
        )

        return PromotionStateDTO(
            session_id=session.pk,
            session_title=session.title,
            event_slug=event.slug,
            start_time=session.agenda_item.start_time,
            promotion_mode=mode,
            offer_claim_window=window,
            host_ids=session_host_ids(session),
            seats=session_card_stats(session),
            waiting=waiting,
            shadowbanned_user_ids=shadowbanned_user_ids,
        )

    @staticmethod
    def _config_allowances(
        event: Event, owner_emails: set[str]
    ) -> tuple[dict[str, int], dict[str, int]]:
        emails = {email for email in owner_emails if email}
        domains = {email_domain(email) for email in emails} - {""}
        configs = allowance_windows(
            event.enrollment_configs.all(), now=datetime.now(tz=UTC)
        )
        user_allowed: dict[str, int] = {}
        user_rows = UserEnrollmentConfig.objects.filter(
            enrollment_config__in=configs, user_email__in=emails
        ).values_list("user_email", "allowed_slots")
        for email, slots in user_rows:
            user_allowed[email] = user_allowed.get(email, 0) + slots
        domain_allowed: dict[str, int] = {}
        domain_rows = DomainEnrollmentConfig.objects.filter(
            enrollment_config__in=configs, domain__in=domains
        ).values_list("domain", "allowed_slots_per_user")
        for domain, slots in domain_rows:
            domain_allowed[domain] = domain_allowed.get(domain, 0) + slots
        return user_allowed, domain_allowed

    @staticmethod
    def _allowed_slots(
        *, owner: User, user_allowed: dict[str, int], domain_allowed: dict[str, int]
    ) -> int | None:
        # None: no allowance applies to this owner, so promotion never charges them.
        if not owner.email:
            return None
        domain = email_domain(owner.email)
        has_config = owner.email in user_allowed or (
            bool(domain) and domain in domain_allowed
        )
        if not has_config:
            return None
        allowed = user_allowed.get(owner.email, 0)
        if domain:
            allowed += domain_allowed.get(domain, 0)
        return allowed

    @staticmethod
    def _household_ids(owner: User) -> list[int]:
        # The owner's seat allowance covers themselves plus every login-less
        # companion they sponsor (members of parties they lead).
        return [owner.pk, *active_companions(owner.slug).values_list("pk", flat=True)]

    @staticmethod
    def _slots_remaining(
        *, allowed: int | None, household: list[int], seated: set[int]
    ) -> int:
        if allowed is None:
            return UNLIMITED_SLOTS
        # Used slots = distinct household users holding a seat; the same
        # accounting `mills.enrollment.get_used_slots` applies at the gates.
        # NOTE: unclamped. A household seated past its passes (a race, or passes
        # withdrawn) must read as overdrawn, or a waiter already counted in
        # `used` would pass where `can_enroll_users` refuses them.
        return allowed - len(set(household) & seated)

    @staticmethod
    def confirm(participation_ids: list[int]) -> None:
        SessionParticipation.objects.filter(id__in=participation_ids).update(
            status=SessionParticipationStatus.CONFIRMED,
            modification_time=datetime.now(UTC),
        )

    @staticmethod
    def offer(
        participation_ids: list[int],
        *,
        offered_at: datetime,
        offer_expires_at: datetime,
        claim_token: str,
    ) -> None:
        SessionParticipation.objects.filter(id__in=participation_ids).update(
            status=SessionParticipationStatus.OFFERED,
            offered_at=offered_at,
            offer_expires_at=offer_expires_at,
            claim_token=claim_token,
            modification_time=datetime.now(UTC),
        )

    @staticmethod
    def create_offered(seat: HeldSeatData) -> int:
        participation = SessionParticipation.objects.create(
            session_id=seat.session_id,
            user_id=seat.user_id,
            party_id=seat.party_id,
            status=SessionParticipationStatus.OFFERED,
            offered_at=seat.offered_at,
            offer_expires_at=seat.offer_expires_at,
            claim_token=seat.claim_token,
        )
        return participation.pk

    @staticmethod
    def read_offer_claim_window(session_id: int) -> timedelta:
        category = (
            Session.objects.select_related("category").get(id=session_id).category
        )
        return (
            category.offer_claim_window
            if category is not None
            else _DEFAULT_OFFER_WINDOW
        )

    def peek_offer_by_token(self, token: str) -> OfferDTO | None:
        # The claim page's GET: a read, so it takes no lock and never holds
        # the session's seat lock for a render.
        party = list(
            SessionParticipation.objects.filter(
                claim_token=token, status=SessionParticipationStatus.OFFERED
            )
            .select_related("user")
            .order_by("creation_time")
        )
        return self._build_offer(party) if party else None

    def read_offer_by_token(self, token: str) -> OfferDTO | None:
        identity = (
            SessionParticipation.objects.filter(
                claim_token=token, status=SessionParticipationStatus.OFFERED
            )
            .values("session_id")
            .first()
        )
        if identity is None:
            return None
        return self._read_locked_party(identity["session_id"], token)

    def read_offer_by_participation(self, participation_id: int) -> OfferDTO | None:
        try:
            participation = SessionParticipation.objects.get(id=participation_id)
        except SessionParticipation.DoesNotExist:
            return None
        if (
            participation.status != SessionParticipationStatus.OFFERED
            or not participation.claim_token
        ):
            return None
        return self._read_locked_party(
            participation.session_id, participation.claim_token
        )

    def read_offer_for_member(
        self, *, user_id: int, session_id: int
    ) -> OfferDTO | None:
        token = (
            SessionParticipation.objects.filter(
                user_id=user_id,
                session_id=session_id,
                status=SessionParticipationStatus.OFFERED,
            )
            .exclude(claim_token="")
            .values_list("claim_token", flat=True)
            .first()
        )
        if token is None:
            return None
        return self._read_locked_party(session_id, token)

    def _read_locked_party(self, session_id: int, token: str) -> OfferDTO | None:
        # The seat lock order: the Session row, then the User rows of the
        # party and of the waiters a release would refill, then the party's
        # still-OFFERED rows, so claim and expiry serialise and the loser
        # re-reads an empty set and no-ops.
        list(
            Session.objects.select_for_update(of=("self",))
            .filter(id=session_id)
            .values_list("pk", flat=True)
        )
        self.lock_seat_holders(
            user_ids=SessionParticipation.objects.filter(
                session_id=session_id,
                claim_token=token,
                status=SessionParticipationStatus.OFFERED,
            ).values_list("user_id", flat=True),
            waiters_of=session_id,
        )
        party = list(
            SessionParticipation.objects.select_for_update(of=("self",))
            .filter(
                session_id=session_id,
                claim_token=token,
                status=SessionParticipationStatus.OFFERED,
            )
            .select_related("user")
            .order_by("creation_time")
        )
        if not party:
            return None
        return self._build_offer(party)

    @staticmethod
    def _build_offer(party: list[SessionParticipation]) -> OfferDTO:
        lead = party[0]
        session = Session.objects.select_related("event").get(id=lead.session_id)
        event_slug = session.event.slug
        sponsors = sponsors_by_member(p.user for p in party)
        recipients = distinct_recipients(
            recipient.pk
            for recipient in (sponsors.get(p.user.pk, p.user) for p in party)
        )
        return OfferDTO(
            session_id=lead.session_id,
            session_title=session.title,
            event_slug=event_slug,
            participant_ids=[p.pk for p in party],
            user_ids=[p.user_id for p in party],
            recipients=recipients,
            offer_expires_at=lead.offer_expires_at or datetime.now(UTC),
            host_ids=session_host_ids(session),
        )

    @staticmethod
    def list_lapsed_offers(now: datetime) -> list[int]:
        # One representative per lapsed party (the service expands to the whole
        # party from the shared claim token).
        lapsed = (
            SessionParticipation.objects.filter(
                status=SessionParticipationStatus.OFFERED, offer_expires_at__lt=now
            )
            .values_list("claim_token", "id")
            .order_by("claim_token", "id")
        )
        seen: set[str] = set()
        representatives: list[int] = []
        for claim_token, participation_id in lapsed:
            if claim_token in seen:
                continue
            seen.add(claim_token)
            representatives.append(participation_id)
        return representatives

    @staticmethod
    def mark_claimed(participation_ids: list[int], *, claimed_at: datetime) -> None:
        # Status-scoped so a racing expiry that already dropped the party cannot
        # be clobbered (and vice-versa) — only still-OFFERED rows are claimed.
        SessionParticipation.objects.filter(
            id__in=participation_ids, status=SessionParticipationStatus.OFFERED
        ).update(
            status=SessionParticipationStatus.CONFIRMED,
            claimed_at=claimed_at,
            modification_time=datetime.now(UTC),
        )

    @staticmethod
    def drop(participation_ids: list[int]) -> None:
        # A lapsed offer is terminal (Eventbrite-style): drop the rows so the
        # held seats are released and the party must rejoin to be reconsidered.
        # Status-scoped so a party already claimed by a racing winner is left be.
        SessionParticipation.objects.filter(
            id__in=participation_ids, status=SessionParticipationStatus.OFFERED
        ).delete()


class AnonymousEnrollmentRepository(
    SeatRepository, AnonymousEnrollmentRepositoryProtocol
):
    @staticmethod
    def read_event(event_slug: str) -> AnonymousEventDTO:
        try:
            event = Event.objects.prefetch_related("enrollment_configs").get(
                slug=event_slug
            )
        except Event.DoesNotExist as exception:
            raise NotFoundError from exception
        return AnonymousEventDTO(
            event_id=event.pk,
            slug=event.slug,
            active_windows=_enrollment_window_snapshots(
                event.get_active_enrollment_configs()
            ),
        )

    @staticmethod
    def event_slug_by_id(event_id: int) -> str | None:
        return Event.objects.filter(pk=event_id).values_list("slug", flat=True).first()

    @staticmethod
    def read_session(
        *, session_id: int, event_slug: str, site_id: int
    ) -> AnonymousSessionDTO:
        try:
            session = (
                Session.objects.select_related("event", "agenda_item__space")
                .prefetch_related("event__enrollment_configs")
                .get(
                    id=session_id,
                    event__slug=event_slug,
                    event__sphere__site_id=site_id,
                )
            )
        except Session.DoesNotExist as exception:
            raise NotFoundError from exception
        event = session.event
        stats = session_card_stats(session)
        has_agenda_item = hasattr(session, "agenda_item")
        return AnonymousSessionDTO(
            session_id=session.pk,
            event_id=event.pk,
            event_slug=event.slug,
            has_agenda_item=has_agenda_item,
            is_hidden=has_agenda_item
            and not is_publicly_scheduled(event_id=event.pk, session_id=session.pk),
            participants_limit=session.participants_limit,
            eligible_windows=_enrollment_window_snapshots(
                event.get_eligible_enrollment_configs(session)
            ),
            title=session.title,
            facilitator_name=session.facilitator_name,
            description=session.description,
            min_age=session.min_age,
            enrolled_count=stats.enrolled_count,
            waiting_count=stats.waiting_count,
            space_name=(
                session.agenda_item.space.name
                if has_agenda_item and session.agenda_item.space is not None
                else None
            ),
            start_time=session.agenda_item.start_time if has_agenda_item else None,
            end_time=session.agenda_item.end_time if has_agenda_item else None,
        )

    @staticmethod
    def read_participation_status(
        *, session_id: int, user_id: int
    ) -> SessionParticipationStatus | None:
        status = (
            SessionParticipation.objects.filter(session_id=session_id, user_id=user_id)
            .values_list("status", flat=True)
            .first()
        )
        return SessionParticipationStatus(status) if status else None

    @staticmethod
    def first_enrollment_event(user_id: int) -> AnonymousLoadDTO | None:
        participation = (
            SessionParticipation.objects.filter(user_id=user_id)
            .select_related("session__event__sphere")
            .order_by("creation_time")
            .first()
        )
        if participation is None:
            return None
        event = participation.session.event
        return AnonymousLoadDTO(
            event_id=event.pk, event_slug=event.slug, site_id=event.sphere.site_id
        )


def _guest_participations(
    *, session_id: int, host_id: int
) -> QuerySet[SessionParticipation]:
    # select_related("user"): removing a guest deletes its throwaway user,
    # which would otherwise lazy-load one user per removed guest.
    return (
        SessionParticipation.objects.filter(
            session_id=session_id,
            enrolled_by_id=host_id,
            user__user_type=UserType.ANONYMOUS,
        )
        .select_related("user")
        .order_by("pk")
    )


class MemberEnrollmentRepository(SeatRepository, MemberEnrollmentRepositoryProtocol):
    @staticmethod
    def read_session(
        *, session_id: int, event_slug: str, sphere_id: int
    ) -> EnrollSessionDTO:
        try:
            session = (
                Session.objects.select_related("event", "presenter")
                .prefetch_related("event__enrollment_configs", "session_participations")
                .get(id=session_id, event__slug=event_slug, event__sphere_id=sphere_id)
            )
        except Session.DoesNotExist as exception:
            raise NotFoundError from exception
        agenda_item = (
            AgendaItem.objects.select_related("space")
            .filter(session_id=session.pk)
            .first()
        )
        return EnrollSessionDTO(
            pk=session.pk,
            title=session.title,
            cover_image_url=session.cover_image_url,
            facilitator_name=session.facilitator_name,
            description=session.description,
            min_age=session.min_age,
            participants_limit=session.participants_limit,
            presenter_id=session.presenter_id,
            presenter=user_dto(session.presenter) if session.presenter else None,
            host_ids=session_host_ids(session),
            agenda_item=(
                EnrollAgendaDTO(
                    start_time=agenda_item.start_time,
                    end_time=agenda_item.end_time,
                    space=str(agenda_item.space),
                )
                if agenda_item is not None
                else None
            ),
            is_hidden=agenda_item is not None
            and not is_publicly_scheduled(
                event_id=session.event_id, session_id=session.pk
            ),
            event=EventDTO.model_validate(session.event),
            seats=session_card_stats(session),
            eligible_windows=_enrollment_window_snapshots(
                session.event.get_eligible_enrollment_configs(session)
            ),
        )

    @staticmethod
    def read_seats(session_id: int) -> SessionCardStatsDTO:
        session = (
            Session.objects.select_related("event", "agenda_item")
            .prefetch_related("event__enrollment_configs", "session_participations")
            .get(id=session_id)
        )
        return closed_if_hidden(session, session_card_stats(session))

    @staticmethod
    def overlapping_user_ids(*, session_id: int, user_ids: list[int]) -> set[int]:
        agenda_item = AgendaItem.objects.filter(session_id=session_id).first()
        if agenda_item is None:
            return set()
        return set(
            SessionParticipation.objects.filter(
                user_id__in=user_ids,
                session__event_id=agenda_item.session.event_id,
                session__agenda_item__start_time__lt=agenda_item.end_time,
                session__agenda_item__end_time__gt=agenda_item.start_time,
            )
            .exclude(session_id=session_id)
            .values_list("user_id", flat=True)
        )

    @staticmethod
    def waitlist_counts(*, event_id: int, user_ids: list[int]) -> dict[int, int]:
        return dict(
            SessionParticipation.objects.filter(
                user_id__in=user_ids,
                status=SessionParticipationStatus.WAITING,
                session__event_id=event_id,
                session__agenda_item__isnull=False,
            )
            .values("user_id")
            .annotate(waiting=Count("pk"))
            .values_list("user_id", "waiting")
        )

    @staticmethod
    def guest_count(*, session_id: int, host_id: int) -> int:
        return _guest_participations(session_id=session_id, host_id=host_id).count()

    @staticmethod
    def release_guests(*, session_id: int, host_id: int, count: int) -> None:
        guests = list(_guest_participations(session_id=session_id, host_id=host_id))
        for participation in guests[-count:]:
            participation.user.delete()
