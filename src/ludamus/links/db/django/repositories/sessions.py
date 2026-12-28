import json
from datetime import UTC, datetime
from typing import TYPE_CHECKING

from django.db import transaction
from django.db.models import Count, Exists, F, OuterRef, Prefetch, Q, QuerySet, Subquery
from django.utils.timezone import get_current_timezone

from ludamus.links.db.django.models import (
    SPACE_MAX_DEPTH,
    AgendaItem,
    Event,
    Facilitator,
    Session,
    SessionAvailability,
    SessionFieldValue,
    SessionParticipationStatus,
    Space,
    Track,
)
from ludamus.links.db.django.repositories.event import (
    event_dto,
    location_data,
    session_card_stats,
)
from ludamus.links.db.django.repositories.facilitators import FacilitatorRepository
from ludamus.links.db.django.repositories.session_offers import (
    event_slot_pks,
    split_offers,
)
from ludamus.links.db.django.repositories.storage import (
    save_replacing_files,
    with_original_names,
)
from ludamus.links.db.django.session_visibility import (
    closed_if_hidden,
    scheduled_sessions_open_to,
)
from ludamus.links.db.django.users import user_dto
from ludamus.pacts.availability import (
    AvailabilityDTO,
    DayPart,
    in_reading_order,
    slot_availability,
)
from ludamus.pacts.durations import duration_minutes
from ludamus.pacts.enrollment import OCCUPYING_PARTICIPATION_STATUSES
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.event import TimeSlotDTO
from ludamus.pacts.facilitators import FacilitatorDTO
from ludamus.pacts.fields import SessionFieldValueData, SessionFieldValueDTO
from ludamus.pacts.session_cards import (
    SessionModalDTO,
    SessionModalRepositoryProtocol,
    SessionSeatDTO,
)
from ludamus.pacts.sessions import (
    SessionData,
    SessionDTO,
    SessionListFilters,
    SessionListItemDTO,
    SessionRepositoryProtocol,
    SessionStatus,
    SessionUpdateData,
)
from ludamus.pacts.timetable import (
    UNSCHEDULED_LIST_LIMIT,
    AgendaItemDTO,
    ConfirmationSessionRow,
    UnscheduledSessionDTO,
    UnscheduledSessionFilter,
)
from ludamus.pacts.tracks import TrackDTO, TrackSessionCountsDTO
from ludamus.pacts.venues import SpaceOptionDTO

if TYPE_CHECKING:
    from collections.abc import Iterable

    from ludamus.pacts.event import EventDTO
    from ludamus.pacts.ids import EventId, SessionId, UserId
    from ludamus.pacts.user import UserDTO

# Whitelist of sortable proposal columns -> ORM field, mirroring the
# facilitator list. Anything else falls back to newest first.
_SESSION_SORT_FIELDS = {
    "title": "title",
    "host": "facilitator_name",
    "category": "category__name",
    "status": "status",
    "created": "creation_time",
}
_FIELD_SORT_PREFIX = "field_"


def _field_sort_pk(key: str) -> int | None:
    rest = key.removeprefix(_FIELD_SORT_PREFIX)
    return int(rest) if key.startswith(_FIELD_SORT_PREFIX) and rest.isdigit() else None


def _session_order(key: str, *, descending: bool) -> tuple[str, ...]:
    if not (order_field := _SESSION_SORT_FIELDS.get(key, "")):
        return ("-creation_time",)
    return (f"-{order_field}" if descending else order_field, "-pk")


def sessions_run_by(user_id: int) -> QuerySet[Session]:
    # A subquery rather than a join: joining facilitators would repeat each
    # session once per facilitator and inflate every count annotated on it.
    return Session.objects.filter(
        Q(presenter_id=user_id)
        | Q(pk__in=Facilitator.objects.filter(user_id=user_id).values("sessions"))
    )


def session_host_ids(session: Session) -> frozenset[int]:
    # NOTE: the inverse of sessions_run_by, and it must stay so. An imported or
    # organizer-entered GM is a facilitator linked to an account, not the
    # presenter.
    linked = Facilitator.objects.filter(
        sessions=session, user_id__isnull=False
    ).values_list("user_id", flat=True)
    presenter = () if session.presenter_id is None else (session.presenter_id,)
    return frozenset((*linked, *presenter))


def annotate_session_participation_counts(
    queryset: QuerySet[Session],
) -> QuerySet[Session]:
    return queryset.annotate(
        enrolled_count_cached=Count(
            "session_participations",
            filter=Q(
                session_participations__status__in=OCCUPYING_PARTICIPATION_STATUSES
            ),
        ),
        waiting_count_cached=Count(
            "session_participations",
            filter=Q(session_participations__status=SessionParticipationStatus.WAITING),
        ),
    )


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


def field_value_dto(fv: SessionFieldValue) -> SessionFieldValueDTO:
    return SessionFieldValueDTO(
        allow_custom=fv.field.allow_custom,
        field_icon=fv.field.icon,
        field_id=fv.field_id,
        field_name=fv.field.name,
        field_order=fv.field.order,
        field_question=fv.field.question,
        field_slug=fv.field.slug,
        field_type=fv.field.field_type,
        is_public=fv.field.is_public,
        show_on_cards=fv.field.show_on_cards,
        value=fv.value,
    )


def _session_modal_dto(
    session: Session,
    *,
    viewer_user_id: UserId | None,
    viewer_user_ids: list[UserId],
    editor_user_id: UserId | None,
) -> SessionModalDTO:
    now = datetime.now(tz=UTC)
    agenda_item = session.agenda_item
    participations = list(session.session_participations.all())
    field_values = sorted(
        (
            field_value_dto(fv)
            for fv in session.field_values.all()
            if fv.field.is_public
        ),
        key=lambda fv: (fv.field_order, fv.field_name),
    )
    event = session.event
    event_override = event.allow_facilitator_session_edit
    sphere_default = event.sphere.allow_facilitator_session_edit
    edit_allowed = sphere_default if event_override is None else event_override
    return SessionModalDTO(
        session=SessionDTO.model_validate(session),
        agenda_item=AgendaItemDTO.model_validate(agenda_item),
        presenter=(
            user_dto(session.presenter) if session.presenter is not None else None
        ),
        participations=[
            SessionSeatDTO(
                user=user_dto(participation.user),
                status=SessionParticipationStatus(participation.status),
                creation_time=participation.creation_time,
            )
            for participation in participations
        ],
        location=location_data(agenda_item.space),
        field_values=field_values,
        **closed_if_hidden(session, session_card_stats(session)).model_dump(),
        viewer_enrolled=any(
            participation.user_id == viewer_user_id
            and participation.status == SessionParticipationStatus.CONFIRMED
            for participation in participations
        ),
        viewer_waiting=any(
            participation.user_id == viewer_user_id
            and participation.status == SessionParticipationStatus.WAITING
            for participation in participations
        ),
        viewer_holds_for_others=any(
            participation.user_id in viewer_user_ids
            and participation.user_id != viewer_user_id
            and participation.status in {
                SessionParticipationStatus.CONFIRMED,
                SessionParticipationStatus.WAITING,
            }
            for participation in participations
        ),
        viewer_is_host=(
            editor_user_id is not None and editor_user_id in session_host_ids(session)
        ),
        can_edit=(
            edit_allowed
            and session.presenter_id is not None
            and session.presenter_id == editor_user_id
        ),
        is_ongoing=agenda_item.start_time <= now,
        is_ended=agenda_item.end_time <= now,
    )


class SessionRepository(SessionRepositoryProtocol, SessionModalRepositoryProtocol):
    @staticmethod
    def read_modal(
        *,
        event_id: EventId,
        session_id: SessionId,
        viewer_user_id: UserId | None,
        viewer_user_ids: list[UserId],
        editor_user_id: UserId | None,
    ) -> SessionModalDTO | None:
        # The queryset the schedule is built from, plus the hidden sessions
        # the viewer holds a place at: the modal is public and unauthenticated,
        # so anything wider would leave a session hidden from the event page
        # readable by anyone walking session ids.
        try:
            session = with_scheduled_card_relations(
                scheduled_sessions_open_to(event_id, viewer_user_ids)
            ).get(pk=session_id)
        except Session.DoesNotExist:
            return None
        return _session_modal_dto(
            session,
            viewer_user_id=viewer_user_id,
            viewer_user_ids=viewer_user_ids,
            editor_user_id=editor_user_id,
        )

    @staticmethod
    @transaction.atomic
    def create(
        session_data: SessionData,
        *,
        availability: Iterable[AvailabilityDTO] = (),
        facilitator_ids: Iterable[int] = (),
        track_ids: Iterable[int] = (),
    ) -> int:
        session = Session.objects.create(**with_original_names(Session, session_data))
        # add(), not set(): the session is brand new, so there is nothing to
        # diff against — set() would first read back the (empty) relation,
        # which turns bulk imports into a query per created session.
        if offered := list(availability):
            parts, slot_pks = split_offers(offered)
            SessionAvailability.objects.bulk_create([
                SessionAvailability(session=session, day=day, part=part)
                for day, part in sorted(parts)
            ])
            if slot_pks:
                session.time_slots.add(
                    *event_slot_pks(event_id=session.event_id, slot_pks=slot_pks)
                )
        if facilitator_pks := list(facilitator_ids):
            FacilitatorRepository.lock(facilitator_pks)
            session.facilitators.add(*facilitator_pks)
        if track_ids:
            session.tracks.add(*track_ids)
        return session.pk

    @staticmethod
    def read(pk: int) -> SessionDTO:
        try:
            session = Session.objects.select_related("category").get(id=pk)
        except Session.DoesNotExist as exception:
            raise NotFoundError from exception
        return SessionDTO.model_validate(session)

    @staticmethod
    def read_by_event(pk: int, event_id: int) -> SessionDTO:
        # Scoped read: a session belonging to another event is NotFound, not
        # somebody else's proposal to read or edit.
        try:
            session = Session.objects.select_related("category").get(
                id=pk, event_id=event_id
            )
        except Session.DoesNotExist as exception:
            raise NotFoundError from exception
        return SessionDTO.model_validate(session)

    @staticmethod
    def read_presenter(session_id: int) -> UserDTO | None:
        try:
            session = Session.objects.select_related("presenter").get(id=session_id)
        except Session.DoesNotExist as exception:
            raise NotFoundError from exception
        if session.presenter is None:
            return None
        return user_dto(session.presenter)

    @staticmethod
    def lock(pk: int) -> None:
        try:
            Session.objects.select_for_update().get(pk=pk)
        except Session.DoesNotExist as exception:
            raise NotFoundError from exception

    @staticmethod
    def update(pk: int, data: SessionUpdateData) -> None:
        if "cover_image" not in data:
            Session.objects.filter(id=pk).update(**data)
            return
        try:
            session = Session.objects.get(id=pk)
        except Session.DoesNotExist as exception:
            raise NotFoundError from exception
        save_replacing_files(session, data)

    @staticmethod
    def set_schedule_confirmed(
        *, event_pk: int, session_pk: int, confirmed: bool
    ) -> int:
        """Set the schedule confirmation of one placed session of the event.

        Returns:
            How many sessions the filter matched.
        """
        return Session.objects.filter(
            pk=session_pk, event_id=event_pk, agenda_item__isnull=False
        ).update(schedule_confirmed=confirmed)

    @staticmethod
    def set_schedule_confirmed_for_facilitator(
        *,
        event_pk: int,
        facilitator_pk: int,
        confirmed: bool,
        contact_email: str | None = None,
        session_pk: int | None = None,
    ) -> int:
        """Set the schedule confirmation over one facilitator's placed sessions.

        Scoping to placed sessions is what keeps an unplaced one unconfirmable.
        `contact_email` narrows to one address (including the empty one),
        `session_pk` to one session.

        Returns:
            How many sessions the filter matched.
        """
        # One statement, whatever the scope — never a save loop.
        queryset = Session.objects.filter(
            event_id=event_pk,
            facilitators__pk=facilitator_pk,
            agenda_item__isnull=False,
        )
        if contact_email is not None:
            queryset = queryset.filter(contact_email=contact_email)
        if session_pk is not None:
            queryset = queryset.filter(pk=session_pk)
        return queryset.update(schedule_confirmed=confirmed)

    @staticmethod
    def soft_delete(pk: int) -> None:
        # Reach through `all_objects` so an already-dead row raises NotFound
        # instead of silently re-stamping `deleted_at`.
        try:
            session = Session.all_objects.get(id=pk, deleted_at__isnull=True)
        except Session.DoesNotExist as exception:
            raise NotFoundError from exception
        session.soft_delete()

    @staticmethod
    def restore(pk: int, event_pk: int) -> None:
        # Scope + existence in one query: a soft-deleted session in this event.
        # (The alive-manager service check can't see deleted rows, so event
        # scoping lives here.) Missing / wrong-event / already-alive -> NotFound.
        # `select_for_update` locks the row so concurrent restores serialize
        # (caller runs inside a transaction); the second sees it already alive.
        try:
            session = Session.all_objects.select_for_update().get(
                id=pk, event_id=event_pk, deleted_at__isnull=False
            )
        except Session.DoesNotExist as exception:
            raise NotFoundError from exception
        session.restore()

    @staticmethod
    def list_alive_pks_by_event(event_pk: int) -> list[int]:
        # `objects` is the alive manager; joins from AgendaItem reach deleted
        # sessions, so exports intersect against this.
        return list(
            Session.objects.filter(event_id=event_pk).values_list("pk", flat=True)
        )

    @staticmethod
    def list_deleted_by_event(event_pk: int) -> list[SessionListItemDTO]:
        qs = (
            Session.all_objects.filter(event_id=event_pk, deleted_at__isnull=False)
            .select_related("presenter", "category")
            .annotate(
                is_scheduled=Exists(
                    AgendaItem.objects.filter(session_id=OuterRef("pk"))
                )
            )
            .order_by("-creation_time")
        )
        return [
            SessionListItemDTO(
                pk=s.pk,
                title=s.title,
                facilitator_name=s.facilitator_name,
                category_name=s.category.name if s.category else "",
                status=SessionStatus(s.status),
                creation_time=s.creation_time,
                is_scheduled=s.is_scheduled,
            )
            for s in qs
        ]

    @staticmethod
    def list_by_facilitator(facilitator_id: int) -> list[SessionListItemDTO]:
        # Through `all_objects`: a deleted session holds up deleting the
        # facilitator, so the page that refuses the deletion has to name it.
        qs = (
            Session.all_objects.filter(facilitators__id=facilitator_id)
            .select_related("category")
            .annotate(
                is_scheduled=Exists(
                    AgendaItem.objects.filter(session_id=OuterRef("pk"))
                )
            )
            .order_by("-creation_time")
        )
        return [
            SessionListItemDTO(
                pk=s.pk,
                title=s.title,
                facilitator_name=s.facilitator_name,
                category_name=s.category.name if s.category else "",
                status=SessionStatus(s.status),
                creation_time=s.creation_time,
                is_scheduled=s.is_scheduled,
                is_deleted=s.deleted_at is not None,
            )
            for s in qs
        ]

    @staticmethod
    def read_event(session_id: int) -> EventDTO:
        # Through the session's own event FK, not its category: category is
        # nullable, so the category join raised NotFoundError — a 500 on the
        # accept page — for a proposal that has no category but does have an
        # event. Same reasoning as review_inbox_proposals above.
        try:
            event = Event.objects.select_related("proposal_settings").get(
                event_sessions__id=session_id
            )
        except Event.DoesNotExist as exception:
            raise NotFoundError from exception
        return event_dto(event)

    @staticmethod
    def read_space_options(session_id: int) -> list[SpaceOptionDTO]:
        # Only leaves (childless nodes) are bookable; group each by its
        # immediate parent's name so the picker can render optgroups.
        spaces = (
            Space.objects.filter(
                event__event_sessions__id=session_id, children__isnull=True
            )
            .select_related("parent")
            .order_by("order", "name")
        )
        return [
            SpaceOptionDTO(
                pk=space.id,
                name=space.name,
                group=space.parent.name if space.parent else "",
            )
            for space in spaces
        ]

    @staticmethod
    def count_by_category(category_id: int) -> int:
        return Session.objects.filter(category_id=category_id).count()

    @staticmethod
    def read_availability(session_id: int) -> list[AvailabilityDTO]:
        return SessionRepository.read_availability_by_sessions([session_id])[session_id]

    @staticmethod
    def read_availability_by_sessions(
        session_ids: Iterable[int],
    ) -> dict[int, list[AvailabilityDTO]]:
        if not (ids := list(session_ids)):
            return {}
        tz = get_current_timezone()
        result: dict[int, list[AvailabilityDTO]] = {sid: [] for sid in ids}
        for session_id, day, part in SessionAvailability.objects.filter(
            session_id__in=ids
        ).values_list("session_id", "day", "part"):
            result[session_id].append(AvailabilityDTO(day=day, offer=DayPart(part)))
        for link in Session.time_slots.through.objects.filter(
            session_id__in=ids
        ).select_related("timeslot"):
            result[link.session_id].append(
                slot_availability(TimeSlotDTO.model_validate(link.timeslot), tz)
            )
        return {
            session_id: in_reading_order(offered, tz)
            for session_id, offered in result.items()
        }

    @staticmethod
    def slug_exists(event_id: int, slug: str) -> bool:
        return Session.objects.filter(event_id=event_id, slug=slug).exists()

    @staticmethod
    def find_id_by_ident(event_id: int, ident: str) -> int | None:
        return (
            Session.objects.filter(event_id=event_id, ident=ident)
            .values_list("id", flat=True)
            .first()
        )

    @staticmethod
    def find_ids_by_title_and_email(
        *, event_id: int, title: str, contact_email: str
    ) -> list[int]:
        return list(
            Session.objects.filter(
                event_id=event_id, title=title, contact_email=contact_email, ident=""
            ).values_list("id", flat=True)
        )

    @staticmethod
    def set_ident(pk: int, ident: str) -> None:
        Session.objects.filter(id=pk).update(ident=ident)

    @staticmethod
    def save_field_values(session_id: int, values: list[SessionFieldValueData]) -> None:
        SessionFieldValue.objects.bulk_create(
            [
                SessionFieldValue(
                    session_id=session_id, field_id=v["field_id"], value=v["value"]
                )
                for v in values
            ],
            update_conflicts=True,
            unique_fields=["session", "field"],
            update_fields=["value"],
        )

    @staticmethod
    def read_field_values(session_id: int) -> list[SessionFieldValueDTO]:
        values = (
            SessionFieldValue.objects.filter(session_id=session_id)
            .select_related("field")
            .order_by("field__order", "field__name")
        )
        return [field_value_dto(v) for v in values]

    @staticmethod
    def list_field_values_for_sessions(
        session_ids: list[int], field_ids: list[int]
    ) -> dict[int, dict[str, str | list[str] | bool]]:
        # Batch load for the proposals list: one query for the current page's
        # sessions across the chosen columns, keyed by session_id.
        if not session_ids or not field_ids:
            return {}
        records = SessionFieldValue.objects.filter(
            session_id__in=session_ids, field_id__in=field_ids
        ).select_related("field")
        result: dict[int, dict[str, str | list[str] | bool]] = {}
        for record in records:
            result.setdefault(record.session_id, {})[record.field.slug] = record.value
        return result

    @staticmethod
    def delete_field_values_for_fields(session_id: int, field_ids: list[int]) -> int:
        if not field_ids:
            return 0
        deleted, _ = SessionFieldValue.objects.filter(
            session_id=session_id, field_id__in=field_ids
        ).delete()
        return deleted

    @staticmethod
    def list_sessions_by_event(
        event_id: int, filters: SessionListFilters | None = None
    ) -> list[SessionListItemDTO]:
        filters = filters or {}
        field_filters = filters.get("field_filters")
        search = filters.get("search")
        track_pk = filters.get("track_pk")
        multi_tracks = filters.get("multi_tracks")
        category_pk = filters.get("category_pk")
        status = filters.get("status")
        scheduled = filters.get("scheduled")
        qs = (
            Session.objects.filter(event_id=event_id)
            .select_related("presenter", "category")
            .annotate(
                is_scheduled=Exists(
                    AgendaItem.objects.filter(session_id=OuterRef("pk"))
                )
            )
        )

        if category_pk is not None:
            qs = qs.filter(category_id=category_pk)

        if status is not None:
            qs = qs.filter(status=status)

        if scheduled is not None:
            qs = qs.filter(is_scheduled=scheduled)

        if field_filters:
            for field_id, value in field_filters.items():
                qs = qs.filter(
                    field_values__field_id=field_id, field_values__value=value
                )

        if search:
            encoded = json.dumps(search)[1:-1]
            qs = qs.filter(
                Q(title__icontains=search)
                | Q(facilitator_name__icontains=search)
                | Q(presenter__name__icontains=search)
                | Q(field_values__value__icontains=search)
                | Q(field_values__value__icontains=encoded)
            ).distinct()

        if track_pk is not None:
            qs = qs.filter(tracks__pk=track_pk)

        if multi_tracks:
            qs = qs.annotate(_track_count=Count("tracks", distinct=True)).filter(
                _track_count__gt=1
            )

        sort = filters.get("sort") or ""
        sort_key = sort.removeprefix("-")
        if (field_pk := _field_sort_pk(sort_key)) is not None:
            # A `field_<pk>` column sorts by its stored answer, pulled in with a
            # correlated subquery. JSON values order by their text form — good
            # enough to line up near-duplicate entries.
            qs = qs.annotate(
                _sort_value=Subquery(
                    SessionFieldValue.objects.filter(
                        session_id=OuterRef("pk"), field_id=field_pk
                    ).values("value")[:1]
                )
            )
            order: tuple[str, ...] = (
                "-_sort_value" if sort.startswith("-") else "_sort_value",
                "-pk",
            )
        else:
            order = _session_order(sort_key, descending=sort.startswith("-"))

        return [
            SessionListItemDTO(
                pk=s.pk,
                title=s.title,
                facilitator_name=s.facilitator_name,
                category_name=s.category.name if s.category else "",
                status=SessionStatus(s.status),
                creation_time=s.creation_time,
                is_scheduled=s.is_scheduled,
            )
            for s in qs.order_by(*order)
        ]

    @staticmethod
    def list_confirmation_rows(
        event_pk: int, facilitator_pks: list[int]
    ) -> list[ConfirmationSessionRow]:
        # One row per (facilitator, session) pair — the page groups by
        # facilitator, so the fan-out is the shape it wants. Placed sessions
        # sort first, chronologically; the rest fall back to their title.
        rows = (
            Session.objects.filter(event_id=event_pk, facilitators__in=facilitator_pks)
            .values(
                "pk",
                "title",
                "status",
                "contact_email",
                "category__name",
                "facilitators__pk",
                "schedule_confirmed",
                "agenda_item__pk",
                "agenda_item__start_time",
                "agenda_item__end_time",
                "agenda_item__space__name",
            )
            .order_by(F("agenda_item__start_time").asc(nulls_last=True), "title", "pk")
        )
        return [
            ConfirmationSessionRow(
                facilitator_pk=row["facilitators__pk"],
                session_pk=row["pk"],
                title=row["title"],
                status=SessionStatus(row["status"]),
                contact_email=row["contact_email"],
                category_name=row["category__name"] or "",
                is_scheduled=bool(row["agenda_item__pk"]),
                # Confirmation only means anything about a placed session; the
                # dashboard totals count over agenda items, so an unplaced
                # session carrying a stale flag would make the two disagree.
                is_confirmed=bool(row["agenda_item__pk"]) and row["schedule_confirmed"],
                start_time=row["agenda_item__start_time"],
                end_time=row["agenda_item__end_time"],
                room_name=row["agenda_item__space__name"] or "",
            ) for row in rows
        ]

    @staticmethod
    def list_track_names_by_session(
        session_pks: list[int],
    ) -> dict[int, dict[int, str]]:
        names: dict[int, dict[int, str]] = {}
        rows = Track.objects.filter(sessions__in=session_pks).values_list(
            "sessions__pk", "pk", "name"
        )
        for session_pk, track_pk, name in rows:
            names.setdefault(session_pk, {})[track_pk] = name
        return names

    @staticmethod
    def list_facilitator_names_by_session(
        session_pks: list[int],
    ) -> dict[int, dict[int, str]]:
        names: dict[int, dict[int, str]] = {}
        rows = (
            Facilitator.objects.filter(sessions__in=session_pks)
            .order_by("display_name")
            .values_list("sessions__pk", "pk", "display_name")
        )
        for session_pk, facilitator_pk, name in rows:
            names.setdefault(session_pk, {})[facilitator_pk] = name
        return names

    @staticmethod
    def read_track_ids(session_id: int) -> list[int]:
        return list(
            Track.objects.filter(sessions__id=session_id).values_list("id", flat=True)
        )

    @staticmethod
    def read_tracks(session_id: int) -> list[TrackDTO]:
        return [
            TrackDTO.model_validate(t)
            for t in Track.objects.filter(sessions__id=session_id)
        ]

    @staticmethod
    def set_session_tracks(session_pk: int, track_pks: list[int]) -> None:
        try:
            session = Session.objects.get(pk=session_pk)
        except Session.DoesNotExist as err:
            msg = f"Session with pk '{session_pk}' not found"
            raise NotFoundError(msg) from err
        session.tracks.set(track_pks)

    @staticmethod
    @transaction.atomic
    def set_availability(session_id: int, offered: list[AvailabilityDTO]) -> None:
        try:
            session = Session.objects.get(pk=session_id)
        except Session.DoesNotExist as err:
            msg = f"Session with pk '{session_id}' not found"
            raise NotFoundError(msg) from err
        wanted, slot_pks = split_offers(offered)
        session.time_slots.set(
            event_slot_pks(event_id=session.event_id, slot_pks=slot_pks)
        )
        existing = set(
            SessionAvailability.objects.filter(session_id=session_id).values_list(
                "day", "part"
            )
        )
        for day, part in existing - wanted:
            SessionAvailability.objects.filter(
                session_id=session_id, day=day, part=part
            ).delete()
        SessionAvailability.objects.bulk_create([
            SessionAvailability(session_id=session_id, day=day, part=part)
            for day, part in sorted(wanted - existing)
        ])

    @staticmethod
    def read_facilitators_by_sessions(
        session_ids: Iterable[int],
    ) -> dict[int, list[FacilitatorDTO]]:
        ids = list(session_ids)
        # The through table has no manager of its own, so the deleted-facilitator
        # filter the `facilitators` accessor applies has to be spelled out here.
        rows = (
            Session.facilitators.through.objects.filter(
                session_id__in=ids, facilitator__deleted_at__isnull=True
            )
            .select_related("facilitator")
            .order_by("facilitator__display_name")
        )
        result: dict[int, list[FacilitatorDTO]] = {sid: [] for sid in ids}
        for row in rows:
            result[row.session_id].append(
                FacilitatorDTO.model_validate(row.facilitator)
            )
        return result

    @staticmethod
    def read_facilitators(session_id: int) -> list[FacilitatorDTO]:
        try:
            session = Session.objects.get(pk=session_id)
        except Session.DoesNotExist as err:
            msg = f"Session with pk '{session_id}' not found"
            raise NotFoundError(msg) from err
        return [FacilitatorDTO.model_validate(f) for f in session.facilitators.all()]

    @staticmethod
    def count_by_track(event_id: int) -> dict[int, TrackSessionCountsDTO]:
        rows = (
            Session.objects.filter(event_id=event_id, tracks__isnull=False)
            .values("tracks__pk")
            .annotate(
                pending=Count(
                    "pk", distinct=True, filter=Q(status=SessionStatus.PENDING)
                ),
                accepted=Count(
                    "pk", distinct=True, filter=Q(status=SessionStatus.ACCEPTED)
                ),
                scheduled=Count(
                    "pk",
                    distinct=True,
                    filter=Q(status=SessionStatus.ACCEPTED, agenda_item__isnull=False),
                ),
                on_hold=Count(
                    "pk", distinct=True, filter=Q(status=SessionStatus.ON_HOLD)
                ),
                rejected=Count(
                    "pk", distinct=True, filter=Q(status=SessionStatus.REJECTED)
                ),
            )
        )
        return {
            row["tracks__pk"]: TrackSessionCountsDTO(
                pending=row["pending"],
                accepted=row["accepted"],
                scheduled=row["scheduled"],
                on_hold=row["on_hold"],
                rejected=row["rejected"],
            )
            for row in rows
        }

    @staticmethod
    @transaction.atomic
    def set_facilitators(session_id: int, facilitator_ids: list[int]) -> None:
        try:
            session = Session.objects.get(pk=session_id)
        except Session.DoesNotExist as err:
            msg = f"Session with pk '{session_id}' not found"
            raise NotFoundError(msg) from err
        FacilitatorRepository.lock(facilitator_ids)
        session.facilitators.set(facilitator_ids)

    @staticmethod
    @transaction.atomic
    def replace_facilitators_in_sessions(source_ids: list[int], target_id: int) -> None:
        FacilitatorRepository.lock([target_id])
        for session in Session.objects.filter(facilitators__in=source_ids).distinct():
            session.facilitators.add(target_id)
            session.facilitators.remove(*source_ids)

    @staticmethod
    def list_unscheduled_by_event(
        event_pk: int, filters: UnscheduledSessionFilter
    ) -> tuple[list[UnscheduledSessionDTO], bool]:
        qs = (
            Session.objects.filter(event_id=event_pk)
            .filter(status=SessionStatus.ACCEPTED)
            .filter(agenda_item__isnull=True)
            .select_related("category")
        )
        if filters.track_pk is not None:
            qs = qs.filter(tracks__pk=filters.track_pk)
        if filters.available_on is not None:
            qs = qs.filter(
                Q(availability__isnull=True) | Q(availability__day=filters.available_on)
            ).distinct()
        if filters.category_pk is not None:
            qs = qs.filter(category__pk=filters.category_pk)
        if filters.facilitator_pks:
            qs = qs.filter(facilitators__pk__in=filters.facilitator_pks).distinct()
        if filters.search:
            qs = qs.filter(
                Q(title__icontains=filters.search)
                | Q(facilitator_name__icontains=filters.search)
            ).distinct()
        results: list[UnscheduledSessionDTO] = []
        has_more = False
        for s in qs.order_by("title").iterator():
            minutes = duration_minutes(s.duration)
            if (
                filters.max_duration_minutes is not None
                and minutes > filters.max_duration_minutes
            ):
                continue
            if len(results) >= UNSCHEDULED_LIST_LIMIT:
                has_more = True
                break
            results.append(
                UnscheduledSessionDTO(
                    pk=s.pk,
                    title=s.title,
                    facilitator_name=s.facilitator_name,
                    category_name=s.category.name if s.category else "",
                    category_pk=s.category_id,
                    duration_minutes=minutes,
                    participants_limit=s.participants_limit,
                )
            )
        return results, has_more
