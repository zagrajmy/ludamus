"""Sphere subscriptions, and the sweep that announces newly published events.

A sphere publishes an event by setting `publication_time`; nothing fires when
that moment arrives. The sweep is that missing edge: it finds events whose
publication time has passed and whose subscribers have not been told, then
stamps `subscribers_announced_at` so each event goes out once.
"""

from __future__ import annotations

from datetime import UTC, datetime

from django.conf import settings
from django.db.models import Q

from ludamus.links.db.django.event_visibility import listed_events
from ludamus.links.db.django.models import Event, NotificationSubscription, Sphere, User
from ludamus.pacts.dashboard import (
    SphereEventAnnouncementDTO,
    SphereSubscriptionRepositoryProtocol,
    SubscriptionRecipientDTO,
)
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.notifications import SubscriptionSource
from ludamus.pacts.sphere import SphereVisibility
from ludamus.pacts.user import AgeBand

# A sphere is followed while either medium is on.
FOLLOWED = Q(muted=False) | Q(email_consent_time__isnull=False)


class SphereSubscriptionRepository(SphereSubscriptionRepositoryProtocol):
    @staticmethod
    def lock_subscriber_age_band(user_id: int) -> AgeBand:
        return AgeBand(
            User.objects.select_for_update()
            .values_list("age_band", flat=True)
            .get(pk=user_id)
        )

    @staticmethod
    def subscribe(*, sphere_id: int, user_id: int, email: bool) -> None:
        # The id comes off a URL, so it is checked before it reaches a write.
        # The root sphere is nobody's subscription: it is the page's own home
        # and everyone signed in already sees it. A private sphere's news is
        # for its members, who see it in its panel.
        if (
            not Sphere.objects.filter(pk=sphere_id)
            .exclude(site_id=settings.SITE_ID)
            .exclude(visibility=SphereVisibility.PRIVATE)
            .exists()
        ):
            raise NotFoundError
        NotificationSubscription.objects.bulk_create(
            [
                NotificationSubscription(
                    sphere_id=sphere_id,
                    user_id=user_id,
                    source=SubscriptionSource.DASHBOARD.value,
                    muted=False,
                )
            ],
            update_conflicts=True,
            unique_fields=["user", "sphere"],
            update_fields=["muted"],
        )
        if email:
            # A consent already given keeps its time: mail queued under it
            # must still leave.
            NotificationSubscription.objects.filter(
                sphere_id=sphere_id, user_id=user_id, email_consent_time__isnull=True
            ).update(email_consent_time=datetime.now(UTC))

    @staticmethod
    def unsubscribe(*, sphere_id: int, user_id: int) -> None:
        NotificationSubscription.objects.filter(
            sphere_id=sphere_id, user_id=user_id
        ).update(muted=True, email_consent_time=None)

    @staticmethod
    def stop_email(*, sphere_id: int, user_id: int) -> None:
        NotificationSubscription.objects.filter(
            sphere_id=sphere_id, user_id=user_id
        ).update(email_consent_time=None)

    @staticmethod
    def stop_email_everywhere(user_id: int) -> int:
        return NotificationSubscription.objects.filter(
            user_id=user_id, email_consent_time__isnull=False
        ).update(email_consent_time=None)

    @staticmethod
    def list_recipients(sphere_id: int) -> list[SubscriptionRecipientDTO]:
        return [
            SubscriptionRecipientDTO(
                subscription_id=subscription_id,
                user_id=user_id,
                email=email,
                age_band=AgeBand(age_band),
                email_consent_time=email_consent_time,
            )
            for (
                subscription_id,
                user_id,
                email,
                age_band,
                email_consent_time,
            ) in NotificationSubscription.objects.filter(FOLLOWED, sphere_id=sphere_id)
            # The root sphere is the page's own home, not a subscription.
            .exclude(sphere__site_id=settings.SITE_ID).values_list(
                "pk", "user_id", "user__email", "user__age_band", "email_consent_time"
            )
        ]

    @staticmethod
    def list_pending_announcements(
        *, now: datetime
    ) -> list[SphereEventAnnouncementDTO]:
        """List the published events whose subscribers have not heard yet.

        Returns:
            One entry per event, whether or not its sphere has subscribers, so
            the sweep still stamps each one and never revisits it.
        """
        events = list(
            Event.objects.filter(
                listed_events(now=now),
                subscribers_announced_at__isnull=True,
                end_time__gte=now,
            )
            .exclude(sphere__visibility=SphereVisibility.PRIVATE)
            .select_related("sphere__site")
            .order_by("publication_time")
        )
        return [
            SphereEventAnnouncementDTO(
                event_pk=event.pk,
                event_name=event.name,
                event_slug=event.slug,
                sphere_id=event.sphere_id,
                sphere_name=event.sphere.name,
                sphere_domain=event.sphere.site.domain,
            )
            for event in events
        ]

    @staticmethod
    def claim_announcement(event_pk: int, *, at: datetime) -> bool:
        # Conditional, so of two overlapping sweeps only one tells subscribers.
        return bool(
            Event.objects.filter(
                pk=event_pk, subscribers_announced_at__isnull=True
            ).update(subscribers_announced_at=at)
        )
