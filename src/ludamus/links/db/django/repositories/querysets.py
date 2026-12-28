from django.db.models import Prefetch, QuerySet

from ludamus.links.db.django.models import SPACE_MAX_DEPTH, Session, SessionAvailability
from ludamus.pacts.sessions import SessionStatus


def with_session_card_relations(queryset: QuerySet[Session]) -> QuerySet[Session]:
    # Everything a card needs whether or not it is on the timetable —
    # agenda_item included, because the card projector asks every session
    # whether it has one, and answering that per row is a query. Only its
    # space chain is scheduled-only: a scheduled queryset composes
    # with_scheduled_location on top, an unscheduled one must not, or it pays
    # SPACE_MAX_DEPTH LEFT JOINs that are NULL on every row.
    return queryset.select_related(
        "presenter", "agenda_item", "event", "event__sphere", "category"
    ).prefetch_related(
        "session_participations__user",
        "field_values__field",
        "event__enrollment_configs",
        "tracks",
    )


def with_scheduled_location(queryset: QuerySet[Session]) -> QuerySet[Session]:
    # str(space) walks the whole ancestor chain, so eager-load every level up to
    # the max nesting depth to avoid per-row parent queries.
    return queryset.select_related(
        "agenda_item__space" + "__parent" * (SPACE_MAX_DEPTH - 1)
    )


def with_scheduled_card_relations(queryset: QuerySet[Session]) -> QuerySet[Session]:
    """Load everything a scheduled session's card prints, including its room."""
    # Named so a scheduled caller cannot half-remember the pairing: forgetting
    # with_scheduled_location silently costs SPACE_MAX_DEPTH parent queries per
    # row, which no test would catch. Unscheduled callers take the base alone.
    return with_scheduled_location(with_session_card_relations(queryset))


def review_inbox_proposals(event_id: int) -> QuerySet[Session]:
    """Every unscheduled proposal of one event, for an organizer to review."""
    # Scoped by event_id, not category__event_id: Session.category is nullable,
    # so joining through it drops a proposal that has no category from both the
    # review queue and its own author's list. public_scheduled_sessions filters
    # the same way.
    # agenda_item__isnull is what "still a proposal" means here, and it is not
    # the same question as status: a scheduled session commonly keeps PENDING,
    # so status alone would pull an author's whole programme into their
    # proposals list. It also scopes the queue to what the review screen can
    # act on — accepting creates an AgendaItem and a Session has only one, so a
    # pending session already on the timetable cannot be accepted there. Those
    # belong to the panel, whose status machine knows about them.
    return (
        with_session_card_relations(
            Session.objects.filter(
                event_id=event_id,
                status=SessionStatus.PENDING,
                agenda_item__isnull=True,
            )
        )
        .prefetch_related(
            Prefetch(
                "availability",
                queryset=SessionAvailability.objects.order_by("day", "part"),
            ),
            "time_slots",
        )
        .order_by("-creation_time")
    )


def own_pending_proposals(*, event_id: int, presenter_id: int) -> QuerySet[Session]:
    """Narrow the review queue to one author's own proposals."""
    # Keyword-only: both arguments are ints and either order type-checks, but
    # transposing them shows one user another user's proposals.
    return review_inbox_proposals(event_id).filter(presenter_id=presenter_id)
