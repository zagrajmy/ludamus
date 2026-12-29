"""Cross-sphere reads for the signed-in home page.

Every other repository answers within one sphere, because every other page
belongs to one. The dashboard is the exception: it is the root sphere's page
about all of them, so each row carries its own absolute URL and the sphere it
came from.
"""

from __future__ import annotations

from operator import attrgetter
from typing import TYPE_CHECKING

from django.conf import settings
from django.db.models import Count, Q
from django.urls import reverse

from ludamus.links.absolute_url import absolute_url
from ludamus.links.db.django.event_visibility import listed_events
from ludamus.links.db.django.models import (
    Encounter,
    Event,
    NotificationSubscription,
    Session,
    SessionParticipation,
    Sphere,
    SphereMembership,
    suggested_spheres,
)
from ludamus.links.db.django.repositories.sessions import (
    annotate_session_participation_counts,
    sessions_run_by,
)
from ludamus.links.db.django.session_urls import session_popup_url
from ludamus.links.db.django.sphere_subscriptions import FOLLOWED
from ludamus.pacts.dashboard import (
    DashboardCardDTO,
    DashboardRepositoryProtocol,
    DashboardRole,
    DashboardSphereDTO,
)
from ludamus.pacts.encounter import EncountersPolicy
from ludamus.pacts.enrollment import SessionParticipationStatus
from ludamus.pacts.sphere import SphereVisibility

if TYPE_CHECKING:
    from datetime import datetime


_start_time = attrgetter("start_time")


def _session_card(
    session: Session,
    *,
    role: DashboardRole,
    offer_expires_at: datetime | None = None,
    claim_url: str = "",
) -> DashboardCardDTO:
    event = session.event
    sphere = event.sphere
    item = session.agenda_item
    return DashboardCardDTO(
        title=session.title,
        url=session_popup_url(
            event_slug=event.slug, session_id=session.pk, domain=sphere.site.domain
        ),
        start_time=item.start_time,
        origin_name=event.name,
        role=role,
        cover_url=session.cover_image_url or event.cover_image_url,
        place=item.space.name if item.space is not None else "",
        attending_count=getattr(session, "enrolled_count_cached", 0),
        capacity=session.participants_limit,
        offer_expires_at=offer_expires_at,
        claim_url=claim_url,
    )


_PARTICIPATION_ROLES = {
    SessionParticipationStatus.CONFIRMED: DashboardRole.SIGNED_UP,
    SessionParticipationStatus.WAITING: DashboardRole.WAITLISTED,
    SessionParticipationStatus.OFFERED: DashboardRole.OFFERED,
}


def _held_session_card(participation: SessionParticipation) -> DashboardCardDTO:
    role = _PARTICIPATION_ROLES[SessionParticipationStatus(participation.status)]
    if role is not DashboardRole.OFFERED:
        return _session_card(participation.session, role=role)
    return _session_card(
        participation.session,
        role=role,
        offer_expires_at=participation.offer_expires_at,
        claim_url=reverse(
            "web:dashboard-offer-claim", kwargs={"session_id": participation.session_id}
        ),
    )


def _encounter_card(encounter: Encounter, *, role: DashboardRole) -> DashboardCardDTO:
    return DashboardCardDTO(
        title=encounter.title,
        url=absolute_url(
            reverse(
                "web:notice-board:encounter-detail",
                kwargs={"share_code": encounter.share_code},
            ),
            domain=encounter.sphere.site.domain,
        ),
        start_time=encounter.start_time,
        origin_name=encounter.sphere.name,
        role=role,
        cover_url=encounter.header_image_url,
        place=encounter.place,
        attending_count=getattr(encounter, "rsvp_total", 0),
        capacity=encounter.max_participants,
    )


def _event_card(event: Event, *, role: DashboardRole) -> DashboardCardDTO:
    return DashboardCardDTO(
        title=event.name,
        url=absolute_url(
            reverse("web:chronology:event", kwargs={"slug": event.slug}),
            domain=event.sphere.site.domain,
        ),
        start_time=event.start_time,
        origin_name=event.sphere.name,
        role=role,
        cover_url=event.cover_image_url,
        place=event.address,
    )


def _held_sessions(user_id: int, *, now: datetime) -> list[SessionParticipation]:
    return list(
        SessionParticipation.objects.filter(
            user_id=user_id,
            session__agenda_item__start_time__gte=now,
            # A deleted event keeps its sessions' timetable for a restore; the
            # seat must go from the agenda with it.
            session__deleted_at__isnull=True,
        )
        # A lapsed offer waits for the expiry sweep; a claim button on it
        # could only fail.
        .exclude(status=SessionParticipationStatus.OFFERED, offer_expires_at__lte=now)
        .exclude(session_id__in=sessions_run_by(user_id))
        .select_related("session__agenda_item__space", "session__event__sphere__site")
    )


def _run_sessions(user_id: int, *, now: datetime) -> list[Session]:
    return list(
        annotate_session_participation_counts(
            Session.objects.filter(
                pk__in=sessions_run_by(user_id), agenda_item__start_time__gte=now
            ).select_related("agenda_item__space", "event__sphere__site")
        )
    )


def _bookmarked_sessions(user_id: int, *, now: datetime) -> list[Session]:
    # Minus any session this member runs or has a participation row at: that
    # row is already on the agenda, and it says more than the star does. A bookmark
    # stays theirs even after its sphere goes private or its event is
    # unpublished: they had access when they saved it.
    return list(
        annotate_session_participation_counts(
            Session.objects.filter(
                bookmarks__user_id=user_id, agenda_item__start_time__gte=now
            )
            .exclude(
                pk__in=SessionParticipation.objects.filter(user_id=user_id).values(
                    "session_id"
                )
            )
            .exclude(pk__in=sessions_run_by(user_id))
            .select_related("agenda_item__space", "event__sphere__site")
        )
    )


def _held_encounters(user_id: int, *, now: datetime) -> list[Encounter]:
    return list(
        Encounter.objects.filter(
            Q(creator_id=user_id) | Q(rsvps__user_id=user_id), start_time__gte=now
        )
        .select_related("sphere__site")
        .annotate(rsvp_total=Count("rsvps", distinct=True))
        .distinct()
    )


class DashboardRepository(DashboardRepositoryProtocol):
    @staticmethod
    def list_agenda(user_id: int, *, now: datetime) -> list[DashboardCardDTO]:
        """List what this member runs, holds a place at or starred, soonest first.

        Returns:
            Programme items they present or facilitate, programme seats they
            hold, wait for, or have been offered, programme items they
            bookmarked, and encounters they organise or hold an RSVP to. A
            session shows once, in the first of those roles that fits.
            Uncapped on purpose — the ceiling is what one person can actually
            attend, which no convention pushes far.
        """
        sessions = (
            [
                _session_card(session, role=DashboardRole.RUNNING)
                for session in _run_sessions(user_id, now=now)
            ]
            + [
                _held_session_card(participation)
                for participation in _held_sessions(user_id, now=now)
            ]
            + [
                _session_card(session, role=DashboardRole.BOOKMARKED)
                for session in _bookmarked_sessions(user_id, now=now)
            ]
        )
        encounters = [
            _encounter_card(
                encounter,
                role=(
                    DashboardRole.ORGANIZING
                    if encounter.creator_id == user_id
                    else DashboardRole.SIGNED_UP
                ),
            )
            for encounter in _held_encounters(user_id, now=now)
        ]
        return sorted(sessions + encounters, key=_start_time)

    @staticmethod
    def list_open_encounters(
        user_id: int, *, now: datetime, limit: int
    ) -> list[DashboardCardDTO]:
        """List encounters anyone may join, across every sphere that runs them.

        Returns:
            Up to ``limit`` upcoming listed encounters in public spheres,
            soonest first, minus
            the ones this member already organises or holds an RSVP to — those
            are on their agenda, and a dashboard that offers you what you
            already have is noise.
        """
        encounters = (
            Encounter.objects.filter(
                is_public=True,
                start_time__gte=now,
                sphere__visibility=SphereVisibility.PUBLIC,
                sphere__encounters_policy__in=(
                    EncountersPolicy.MANAGERS,
                    EncountersPolicy.EVERYONE,
                ),
            )
            .exclude(creator_id=user_id)
            .exclude(rsvps__user_id=user_id)
            .select_related("sphere__site")
            .annotate(rsvp_total=Count("rsvps", distinct=True))
            .order_by("start_time")[:limit]
        )
        return [
            _encounter_card(encounter, role=DashboardRole.OPEN)
            for encounter in encounters
        ]

    @staticmethod
    def list_sphere_feed(
        user_id: int, *, now: datetime, limit: int
    ) -> list[DashboardCardDTO]:
        """List what is coming up in the spheres this member already plays in.

        Returns:
            Up to ``limit`` published events, soonest first, from spheres they
            subscribe to, manage, or hold something in.
        """
        sphere_ids = _sphere_ids_with_ties(user_id)
        events = (
            Event.objects.filter(
                listed_events(now=now), sphere_id__in=sphere_ids, end_time__gte=now
            )
            .select_related("sphere__site")
            .order_by("start_time")[:limit]
        )
        return [_event_card(event, role=DashboardRole.OPEN) for event in events]

    @staticmethod
    def list_spheres_to_discover(
        user_id: int, *, now: datetime, limit: int
    ) -> list[DashboardSphereDTO]:
        """List the spheres worth following, subscribed ones included.

        Returns:
            Up to ``limit`` spheres with something published ahead of them,
            busiest first, each saying whether this member already follows it —
            the button is a toggle, so a followed sphere stays on the list.
            The root sphere is the page's own home, never its own suggestion.
        """
        consent_by_sphere = dict(
            NotificationSubscription.objects.filter(
                FOLLOWED, user_id=user_id
            ).values_list("sphere_id", "email_consent_time")
        )
        spheres = (
            Sphere.objects.select_related("site")
            .filter(suggested_spheres())
            .annotate(
                upcoming=Count(
                    "events",
                    filter=listed_events(now=now, prefix="events__")
                    & Q(events__end_time__gte=now),
                    distinct=True,
                )
            )
            .filter(upcoming__gt=0)
            .order_by("-upcoming", "name")[:limit]
        )
        return [
            DashboardSphereDTO(
                pk=sphere.pk,
                name=sphere.name,
                url=absolute_url("/", domain=sphere.site.domain),
                logo_url=sphere.logo_url,
                upcoming_count=sphere.upcoming,
                is_subscribed=sphere.pk in consent_by_sphere,
                emails=consent_by_sphere.get(sphere.pk) is not None,
            )
            for sphere in spheres
        ]

    @staticmethod
    def list_past_events(
        user_id: int, *, now: datetime, limit: int
    ) -> list[DashboardCardDTO]:
        """List the events this member was at, across every sphere.

        Returns:
            Up to ``limit`` events that have ended, most recent first, where
            they held a confirmed seat, bookmarked a programme item, or ran
            one. A waitlist spot or a proposal that never made the programme
            is no visit. Like a bookmark, this stays theirs after the sphere
            goes private.
        """
        attended = Session.objects.filter(
            Q(
                session_participations__user_id=user_id,
                session_participations__status=SessionParticipationStatus.CONFIRMED,
            )
            | Q(bookmarks__user_id=user_id)
            | Q(pk__in=sessions_run_by(user_id)),
            agenda_item__isnull=False,
        ).values("event_id")
        events = (
            Event.objects.filter(pk__in=attended, end_time__lt=now)
            .select_related("sphere__site")
            .order_by("-end_time")[:limit]
        )
        return [_event_card(event, role=DashboardRole.ATTENDED) for event in events]


def _sphere_ids_with_ties(user_id: int) -> set[int]:
    # Every reason a sphere is "yours": you run it, you asked to hear from it,
    # or you hold something in it. Only running it opens a private sphere: the
    # other ties can predate the sphere going private.
    run = set(
        SphereMembership.objects.filter(user_id=user_id).values_list(
            "sphere_id", flat=True
        )
    )
    followed_or_held = (
        set(
            # The root sphere is the dashboard's own home: a visit there
            # is no wish to hear from it.
            NotificationSubscription.objects.filter(FOLLOWED, user_id=user_id)
            .exclude(sphere__site_id=settings.SITE_ID)
            .values_list("sphere_id", flat=True)
        ) | set(
            Session.objects.filter(session_participations__user_id=user_id).values_list(
                "event__sphere_id", flat=True
            )
        ) | set(
            Encounter.objects.filter(
                Q(creator_id=user_id) | Q(rsvps__user_id=user_id)
            ).values_list("sphere_id", flat=True)
        )
    )
    return run | set(
        Sphere.objects.filter(pk__in=followed_or_held)
        .exclude(visibility=SphereVisibility.PRIVATE)
        .values_list("pk", flat=True)
    )
