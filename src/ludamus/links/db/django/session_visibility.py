from __future__ import annotations

from typing import TYPE_CHECKING

from django.db.models import Q

from ludamus.links.db.django.models import Session, SessionParticipation

if TYPE_CHECKING:
    from collections.abc import Collection

    from django.db.models import OuterRef, QuerySet

    from ludamus.pacts.session_cards import SessionCardStatsDTO


def public_scheduled_sessions(event_id: int | OuterRef) -> QuerySet[Session]:
    return Session.objects.filter(event_id=event_id, agenda_item__isnull=False).exclude(
        tracks__is_public=False
    )


def is_publicly_scheduled(*, event_id: int, session_id: int) -> bool:
    return public_scheduled_sessions(event_id).filter(pk=session_id).exists()


def scheduled_sessions_open_to(
    event_id: int, user_ids: Collection[int]
) -> QuerySet[Session]:
    """Return the public programme and the hidden sessions these people hold.

    A place taken before a track went private must stay reachable, or its
    holder could never give it back.
    """
    held = SessionParticipation.objects.filter(user_id__in=user_ids).values(
        "session_id"
    )
    return Session.objects.filter(event_id=event_id, agenda_item__isnull=False).filter(
        Q(pk__in=public_scheduled_sessions(event_id).values("pk")) | Q(pk__in=held)
    )


def closed_if_hidden(
    session: Session, stats: SessionCardStatsDTO
) -> SessionCardStatsDTO:
    """Return the stats with no window to enroll through when the session is hidden.

    A holder can still open a hidden session to give the place back, but
    nobody new gets in, so the popup and the footer must not offer to enroll.
    """
    if hasattr(session, "agenda_item") and not is_publicly_scheduled(
        event_id=session.event_id, session_id=session.pk
    ):
        return stats.model_copy(update={"enrollment_window_ids": frozenset()})
    return stats
