from collections import defaultdict
from typing import TYPE_CHECKING

from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.db.models import Max, Value, prefetch_related_objects
from django.db.models.functions import Lower
from django.utils import timezone

from ludamus.links.db.django.models import (
    DEFAULT_SPACE_NAME,
    SPACE_NO_CHILDREN_REASON,
    SPACE_UNDELETABLE_REASON,
    AgendaItem,
    Event,
    Session,
    SessionParticipation,
    Space,
    TimeSlot,
    Track,
)
from ludamus.links.db.django.repositories import slugs
from ludamus.links.db.django.repositories.constraints import violates_constraint
from ludamus.links.db.django.session_visibility import public_scheduled_sessions
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.event import TimeSlotDTO, TimeSlotRepositoryProtocol
from ludamus.pacts.tracks import (
    DuplicateTrackNameError,
    TrackCreateData,
    TrackDTO,
    TrackFormData,
    TrackHidingDTO,
    TrackListItemDTO,
    TrackRepositoryProtocol,
)
from ludamus.pacts.venues import (
    ProgrammeSpaceRowDTO,
    SpaceDTO,
    SpaceInputDTO,
    SpaceRecordDTO,
    SpaceRepositoryProtocol,
    SpaceTreeNodeDTO,
    SpaceTreeRepositoryProtocol,
    SpaceValidationError,
)

if TYPE_CHECKING:
    from collections.abc import Iterable
    from datetime import datetime

    from ludamus.links.db.django.models import User
else:
    from django.contrib.auth import get_user_model

    User = get_user_model()


class SpaceRepository(SpaceRepositoryProtocol):
    @staticmethod
    def read(pk: int) -> SpaceDTO:
        try:
            space = Space.objects.get(pk=pk)
        except Space.DoesNotExist as err:
            raise NotFoundError from err
        return SpaceDTO.model_validate(space)

    @staticmethod
    def delete(pk: int) -> None:
        Space.objects.filter(pk=pk).delete()

    @staticmethod
    def lock(pk: int) -> None:
        try:
            Space.objects.select_for_update().get(pk=pk)
        except Space.DoesNotExist as exception:
            raise NotFoundError from exception

    @staticmethod
    def list_by_event(event_pk: int) -> list[SpaceDTO]:
        spaces = Space.objects.filter(event_id=event_pk).order_by("order", "name", "pk")
        return [SpaceDTO.model_validate(space) for space in spaces]


class SpaceTreeRepository(SpaceTreeRepositoryProtocol):
    @staticmethod
    def list_tree(event_pk: int) -> list[SpaceTreeNodeDTO]:
        # Two queries for the whole event — the spaces and the pks holding a
        # session — then assemble the tree in Python. Prefetch tracks so the
        # panel can show track pills per space without N+1.
        spaces = list(
            Space.objects.filter(event_id=event_pk)
            .order_by("order", "name")
            .prefetch_related("tracks")
        )
        children_by_parent: dict[int | None, list[Space]] = defaultdict(list)
        for space in spaces:
            children_by_parent[space.parent_id].append(space)
        with_sessions = SpaceTreeRepository.space_pks_with_sessions(event_pk)

        # Deleting cascades down, so a node is undeletable when it or anything
        # under it holds a session — the same rule SpaceTreeService.delete_space
        # enforces. Marking every ancestor up front keeps the walk below a pure
        # function of these maps, so it cannot depend on the order its own
        # statements run in.
        parent_of = {space.pk: space.parent_id for space in spaces}
        undeletable = set(with_sessions)
        for pk in with_sessions:
            ancestor = parent_of[pk]
            while ancestor is not None and ancestor not in undeletable:
                undeletable.add(ancestor)
                ancestor = parent_of[ancestor]

        def build(space: Space) -> SpaceTreeNodeDTO:
            # The tree facts come from the maps built above, so nothing here
            # goes back to the database.
            kids = children_by_parent.get(space.pk, [])
            return SpaceTreeNodeDTO(
                space=SpaceRecordDTO.model_validate(space),
                is_leaf=not kids,
                no_children_reason=(
                    str(SPACE_NO_CHILDREN_REASON) if space.pk in with_sessions else None
                ),
                undeletable_reason=(
                    str(SPACE_UNDELETABLE_REASON) if space.pk in undeletable else None
                ),
                track_names=sorted(t.name for t in space.tracks.all()),
                children=[build(kid) for kid in kids],
            )

        return [build(root) for root in children_by_parent.get(None, [])]

    @staticmethod
    def list_programme_spaces(event_id: int) -> list[ProgrammeSpaceRowDTO]:
        spaces = list(
            Space.objects.filter(event_id=event_id).order_by(
                "programme_order", "name", "pk"
            )
        )
        by_pk = {space.pk: space for space in spaces}
        scheduled_pks = SpaceTreeRepository.space_pks_with_sessions(event_id)
        scheduled_spaces = [space for space in spaces if space.pk in scheduled_pks]
        prefetch_related_objects(scheduled_spaces, "tracks")
        path_cache: dict[int, str] = {}

        def path(space: Space) -> str:
            if cached := path_cache.get(space.pk):
                return cached
            value = (
                f"{path(by_pk[space.parent_id])} > {space.name}"
                if space.parent_id is not None
                else space.name
            )
            path_cache[space.pk] = value
            return value

        return [
            ProgrammeSpaceRowDTO(
                pk=space.pk,
                name=space.name,
                path=path(space),
                programme_order=space.programme_order,
                track_names=sorted(track.name for track in space.tracks.all()),
            )
            for space in scheduled_spaces
        ]

    @staticmethod
    def read_in_event(event_id: int, pk: int) -> SpaceRecordDTO:
        try:
            space = Space.objects.get(event_id=event_id, pk=pk)
        except Space.DoesNotExist as err:
            raise NotFoundError from err
        return SpaceRecordDTO.model_validate(space)

    @transaction.atomic
    def create(
        self, *, event_id: int, parent_id: int | None, data: SpaceInputDTO
    ) -> SpaceRecordDTO:
        Event.objects.select_for_update().get(pk=event_id)
        slug = self.generate_unique_slug(event_id, parent_id, data.name)
        max_order = Space.objects.filter(
            event_id=event_id, parent_id=parent_id
        ).aggregate(top=Max("order"))["top"]
        space = Space(
            event_id=event_id,
            parent_id=parent_id,
            name=data.name,
            slug=slug,
            capacity=data.capacity,
            description=data.description,
            location=data.location,
            order=(max_order if max_order is not None else -1) + 1,
            programme_order=self._next_programme_order(event_id),
        )
        try:
            space.full_clean()
        except ValidationError as error:
            raise SpaceValidationError("; ".join(error.messages)) from error
        space.save()
        return SpaceRecordDTO.model_validate(space)

    def create_default(self, event_id: int) -> SpaceRecordDTO:
        return self.create(
            event_id=event_id,
            parent_id=None,
            data=SpaceInputDTO(name=str(DEFAULT_SPACE_NAME), capacity=None),
        )

    @transaction.atomic
    def update(
        self, *, pk: int, parent_id: int | None, data: SpaceInputDTO
    ) -> SpaceRecordDTO:
        try:
            space = Space.objects.select_for_update().get(pk=pk)
        except Space.DoesNotExist as err:
            raise NotFoundError from err
        parent_changed = space.parent_id != parent_id
        # Re-derive the slug whenever the name or parent changes, so it stays
        # unique among the (new) siblings. full_clean() below is the backstop
        # for cycles, depth, and the leaf-with-session rule.
        if space.name != data.name or parent_changed:
            space.name = data.name
            space.parent_id = parent_id
            space.slug = self.generate_unique_slug(
                space.event_id, parent_id, data.name, exclude_pk=pk
            )
        if parent_changed:
            # Append to the end of the new parent's sibling list.
            max_order = (
                Space.objects.filter(event_id=space.event_id, parent_id=parent_id)
                .exclude(pk=pk)
                .aggregate(top=Max("order"))["top"]
            )
            space.order = (max_order if max_order is not None else -1) + 1
        space.capacity = data.capacity
        space.description = data.description
        space.location = data.location
        try:
            space.full_clean()
        except ValidationError as error:
            raise SpaceValidationError("; ".join(error.messages)) from error
        space.save()
        return SpaceRecordDTO.model_validate(space)

    @staticmethod
    def delete(pk: int) -> None:
        # FK parent on_delete=CASCADE removes the whole subtree.
        Space.objects.filter(pk=pk).delete()

    @staticmethod
    def reorder(parent_id: int | None, child_pks: list[int], event_id: int) -> None:
        # Constrain by event so a root-level reorder (parent_id=None) can only
        # touch spaces belonging to the caller's event, never another event's.
        space_map = {
            space.pk: space
            for space in Space.objects.filter(
                event_id=event_id, parent_id=parent_id, pk__in=child_pks
            )
        }
        for order, pk in enumerate(child_pks):
            space = space_map.get(pk)
            if space is not None and space.order != order:
                space.order = order
                space.save(update_fields=["order", "modification_time"])

    @staticmethod
    def reorder_programme(event_id: int, space_pks: list[int]) -> None:
        spaces = list(
            Space.objects.select_for_update()
            .filter(event_id=event_id)
            .order_by("programme_order", "name", "pk")
        )
        scheduled_pks = SpaceTreeRepository.space_pks_with_sessions(event_id)
        if len(space_pks) != len(set(space_pks)) or set(space_pks) != scheduled_pks:
            raise SpaceValidationError(
                "Programme order must contain every scheduled space exactly once."
            )

        by_pk = {space.pk: space for space in spaces}
        remaining = [space for space in spaces if space.pk not in scheduled_pks]
        ordered = [by_pk[pk] for pk in space_pks] + remaining
        modified = timezone.now()
        for programme_order, space in enumerate(ordered):
            space.programme_order = programme_order
            space.modification_time = modified
        Space.objects.bulk_update(ordered, ["programme_order", "modification_time"])

    @staticmethod
    def subtree_has_sessions(pk: int) -> bool:
        event_pk = Space.objects.values_list("event_id", flat=True).get(pk=pk)
        children_by_parent: dict[int, list[int]] = defaultdict(list)
        for child_pk, parent_pk in Space.objects.filter(event_id=event_pk).values_list(
            "pk", "parent_id"
        ):
            children_by_parent[parent_pk].append(child_pk)

        subtree: list[int] = []

        def collect(node_pk: int) -> None:
            subtree.append(node_pk)
            for child_pk in children_by_parent.get(node_pk, []):
                collect(child_pk)

        collect(pk)
        # Lock the subtree's Space rows (deterministic pk order) so a concurrent
        # session assignment to any leaf below serialises behind this
        # check-then-delete — assign_session locks the same Space row first,
        # so its AgendaItem can't slip in before the cascade. Safe because the
        # sole caller runs inside delete_space's atomic() block.
        list(Space.objects.select_for_update().filter(pk__in=subtree).order_by("pk"))
        return AgendaItem.objects.filter(space_id__in=subtree).exists()

    @staticmethod
    def space_pks_with_sessions(event_id: int) -> frozenset[int]:
        # Spaces that directly hold a scheduled session — these can't become a
        # parent (a leaf-with-session can't turn into a branch). One query.
        return frozenset(
            AgendaItem.objects.filter(space__event_id=event_id)
            .values_list("space_id", flat=True)
            .distinct()
        )

    @staticmethod
    def generate_unique_slug(
        event_id: int, parent_id: int | None, name: str, exclude_pk: int | None = None
    ) -> str:
        return slugs.generate_unique_slug(
            queryset=Space.objects.filter(event_id=event_id, parent_id=parent_id),
            name=name,
            fallback="space",
            exclude_pk=exclude_pk,
        )

    @transaction.atomic
    def duplicate(self, pk: int, new_name: str) -> SpaceRecordDTO:
        try:
            source = Space.objects.get(pk=pk)
        except Space.DoesNotExist as err:
            raise NotFoundError from err
        Event.objects.select_for_update().get(pk=source.event_id)
        clone = self._clone_subtree(
            source, event_id=source.event_id, parent_id=source.parent_id, name=new_name
        )
        return SpaceRecordDTO.model_validate(clone)

    @transaction.atomic
    def copy_to_event(self, pk: int, target_event_id: int) -> SpaceRecordDTO:
        try:
            source = Space.objects.get(pk=pk)
        except Space.DoesNotExist as err:
            raise NotFoundError from err
        Event.objects.select_for_update().get(pk=target_event_id)
        # The copied subtree becomes a root in the target event.
        clone = self._clone_subtree(source, event_id=target_event_id, parent_id=None)
        return SpaceRecordDTO.model_validate(clone)

    def _clone_subtree(
        self,
        source: Space,
        *,
        event_id: int,
        parent_id: int | None,
        name: str | None = None,
    ) -> Space:
        clone_name = name if name is not None else source.name
        clone = Space.objects.create(
            event_id=event_id,
            parent_id=parent_id,
            name=clone_name,
            slug=self.generate_unique_slug(event_id, parent_id, clone_name),
            capacity=source.capacity,
            description=source.description,
            location=source.location,
            order=source.order,
            programme_order=self._next_programme_order(event_id),
        )
        for child in Space.objects.filter(parent_id=source.pk).order_by(
            "order", "name", "pk"
        ):
            self._clone_subtree(child, event_id=event_id, parent_id=clone.pk)
        return clone

    @staticmethod
    def _next_programme_order(event_id: int) -> int:
        current = Space.objects.filter(event_id=event_id).aggregate(
            top=Max("programme_order")
        )["top"]
        return (current if current is not None else -1) + 1


class TimeSlotRepository(TimeSlotRepositoryProtocol):
    @staticmethod
    def create(event_id: int, start_time: datetime, end_time: datetime) -> TimeSlotDTO:
        time_slot = TimeSlot.objects.create(
            event_id=event_id, start_time=start_time, end_time=end_time
        )
        return TimeSlotDTO.model_validate(time_slot)

    @staticmethod
    def get_or_create(event_id: int, start_time: datetime, end_time: datetime) -> int:
        # Reuse a window the event already has (deduped by exact start+end) so
        # the importer can attach it without spawning duplicates on re-runs.
        time_slot, _ = TimeSlot.objects.get_or_create(
            event_id=event_id, start_time=start_time, end_time=end_time
        )
        return time_slot.pk

    @staticmethod
    def delete(pk: int) -> None:
        try:
            time_slot = TimeSlot.objects.get(pk=pk)
        except TimeSlot.DoesNotExist:
            return
        time_slot.delete()

    @staticmethod
    def has_proposals(pk: int) -> bool:
        return Session.objects.filter(time_slots=pk).exists()

    @staticmethod
    def pks_with_proposals(event_id: int) -> frozenset[int]:
        # The same rule `has_proposals` answers per slot, for a whole list in
        # one query — the panel needs it per row, and per-row queries are an N+1.
        return frozenset(
            Session.objects.filter(time_slots__event_id=event_id)
            .values_list("time_slots__pk", flat=True)
            .distinct()
        )

    @staticmethod
    def list_by_event(event_id: int) -> list[TimeSlotDTO]:
        time_slots = TimeSlot.objects.filter(event_id=event_id).order_by("start_time")
        return [TimeSlotDTO.model_validate(ts) for ts in time_slots]

    @staticmethod
    def read(pk: int) -> TimeSlotDTO:
        try:
            time_slot = TimeSlot.objects.get(pk=pk)
        except TimeSlot.DoesNotExist as exc:
            raise NotFoundError from exc
        return TimeSlotDTO.model_validate(time_slot)

    @staticmethod
    def read_by_event(event_id: int, pk: int) -> TimeSlotDTO:
        try:
            time_slot = TimeSlot.objects.get(pk=pk, event_id=event_id)
        except TimeSlot.DoesNotExist as exc:
            raise NotFoundError from exc
        return TimeSlotDTO.model_validate(time_slot)

    @staticmethod
    def update(pk: int, start_time: datetime, end_time: datetime) -> TimeSlotDTO:
        try:
            time_slot = TimeSlot.objects.get(pk=pk)
        except TimeSlot.DoesNotExist as exc:
            raise NotFoundError from exc
        time_slot.start_time = start_time
        time_slot.end_time = end_time
        time_slot.save()
        return TimeSlotDTO.model_validate(time_slot)


# A functional index: both engines report it by its own name.
_TRACK_UNIQUE_NAME_CONSTRAINT = "track_unique_name_per_event"


def is_track_name_conflict(exc: IntegrityError) -> bool:
    return violates_constraint(exc, _TRACK_UNIQUE_NAME_CONSTRAINT)


def _track_by_name(event_id: int, name: str) -> Track | None:
    # Fold with Lower, exactly like the track_unique_name_per_event
    # constraint. iexact would fold with UPPER instead, which disagrees on a
    # handful of codepoints and cannot use the expression index.
    return (
        Track.objects.alias(folded_name=Lower("name"))
        .filter(event_id=event_id, folded_name=Lower(Value(name)))
        .first()
    )


class TrackRepository(TrackRepositoryProtocol):
    @transaction.atomic
    def create(self, data: TrackCreateData) -> TrackDTO:
        Event.objects.select_for_update().get(pk=data["event_pk"])
        slug = self.generate_unique_slug(data["event_pk"], data["name"])
        try:
            track = Track.objects.create(
                event_id=data["event_pk"],
                name=data["name"],
                slug=slug,
                is_public=data["is_public"],
            )
        except IntegrityError as exc:
            if is_track_name_conflict(exc):
                raise DuplicateTrackNameError from exc
            raise
        track.spaces.set(data["space_pks"])
        track.managers.set(data["manager_pks"])
        return TrackDTO.model_validate(track)

    @staticmethod
    def read(pk: int) -> TrackDTO:
        try:
            track = Track.objects.get(pk=pk)
        except Track.DoesNotExist as err:
            msg = f"Track with pk '{pk}' not found"
            raise NotFoundError(msg) from err
        return TrackDTO.model_validate(track)

    @staticmethod
    def find_by_event_and_name(event_pk: int, name: str) -> TrackDTO | None:
        track = _track_by_name(event_pk, name)
        return TrackDTO.model_validate(track) if track else None

    @staticmethod
    def read_by_slug(event_pk: int, slug: str) -> TrackDTO:
        try:
            track = Track.objects.get(event_id=event_pk, slug=slug)
        except Track.DoesNotExist as err:
            msg = f"Track with slug '{slug}' not found"
            raise NotFoundError(msg) from err
        return TrackDTO.model_validate(track)

    @staticmethod
    def get_or_create_by_slug(event_id: int, name: str, slug: str) -> int:
        # Slugs are operator-typed in the import mapping and drift from the
        # slug a track actually carries, so a miss here is not proof the track
        # is new. Names are unique per event, so check that before inserting
        # rather than letting the constraint raise.
        if track := Track.objects.filter(event_id=event_id, slug=slug).first():
            return track.pk
        if existing := _track_by_name(event_id, name):
            return existing.pk
        return Track.objects.create(event_id=event_id, slug=slug, name=name).pk

    @transaction.atomic
    def update(self, pk: int, data: TrackFormData) -> TrackDTO:
        try:
            track = Track.objects.select_for_update().get(pk=pk)
            Event.objects.select_for_update().get(pk=track.event_id)
        except Track.DoesNotExist as err:
            msg = f"Track with pk '{pk}' not found"
            raise NotFoundError(msg) from err
        needs_save = False
        if track.name != data["name"]:
            track.slug = self.generate_unique_slug(
                track.event_id, data["name"], exclude_pk=pk
            )
            track.name = data["name"]
            needs_save = True
        if track.is_public != data["is_public"]:
            track.is_public = data["is_public"]
            needs_save = True
        if needs_save:
            try:
                track.save()
            except IntegrityError as exc:
                if is_track_name_conflict(exc):
                    raise DuplicateTrackNameError from exc
                raise
        track.spaces.set(data["space_pks"])
        track.managers.set(data["manager_pks"])
        return TrackDTO.model_validate(track)

    @staticmethod
    def delete(pk: int) -> None:
        Track.objects.filter(pk=pk).delete()

    @staticmethod
    def hiding_impact(*, event_pk: int, pk: int) -> TrackHidingDTO:
        sessions = public_scheduled_sessions(event_pk).filter(tracks=pk)
        return TrackHidingDTO(
            sessions=sessions.count(),
            sign_ups=SessionParticipation.objects.filter(session__in=sessions)
            .values("user")
            .distinct()
            .count(),
        )

    @staticmethod
    def list_by_event(event_pk: int) -> list[TrackDTO]:
        tracks = Track.objects.filter(event_id=event_pk).order_by("name")
        return [TrackDTO.model_validate(t) for t in tracks]

    @staticmethod
    def list_by_event_with_assignments(event_pk: int) -> list[TrackListItemDTO]:
        tracks = (
            Track.objects.filter(event_id=event_pk)
            .order_by("name")
            .prefetch_related("spaces", "managers")
        )
        return [
            TrackListItemDTO(
                pk=track.pk,
                name=track.name,
                slug=track.slug,
                is_public=track.is_public,
                space_names=sorted(s.name for s in track.spaces.all()),
                manager_names=sorted(m.name for m in track.managers.all()),
            )
            for track in tracks
        ]

    @staticmethod
    def list_public_by_event(event_pk: int) -> list[TrackDTO]:
        tracks = Track.objects.filter(event_id=event_pk, is_public=True).order_by(
            "name"
        )
        return [TrackDTO.model_validate(t) for t in tracks]

    @staticmethod
    def list_by_manager(user_pk: int, event_pk: int | None = None) -> list[TrackDTO]:
        qs = Track.objects.filter(managers__pk=user_pk)
        if event_pk is not None:
            qs = qs.filter(event_id=event_pk)
        return [TrackDTO.model_validate(t) for t in qs.order_by("name")]

    @staticmethod
    def generate_unique_slug(
        event_id: int, name: str, exclude_pk: int | None = None
    ) -> str:
        return slugs.generate_unique_slug(
            queryset=Track.objects.filter(event_id=event_id),
            name=name,
            fallback="track",
            exclude_pk=exclude_pk,
        )

    @staticmethod
    def list_space_pks(pk: int) -> list[int]:
        return list(Space.objects.filter(tracks__pk=pk).values_list("pk", flat=True))

    @staticmethod
    def list_space_pks_by_event(event_pk: int) -> dict[int, list[int]]:
        result: dict[int, list[int]] = {}
        pairs = (
            Track.spaces.through.objects.filter(track__event_id=event_pk)
            .order_by("space_id")
            .values_list("track_id", "space_id")
        )
        for track_pk, space_pk in pairs:
            result.setdefault(track_pk, []).append(space_pk)
        return result

    @staticmethod
    def list_manager_pks(pk: int) -> list[int]:
        return list(
            User.objects.filter(managed_tracks__pk=pk).values_list("pk", flat=True)
        )

    @staticmethod
    def list_manager_names_by_tracks(track_pks: Iterable[int]) -> dict[int, list[str]]:
        rows = (
            User.objects.filter(managed_tracks__pk__in=track_pks)
            .order_by("name")
            .values_list("managed_tracks__pk", "name")
        )
        result: dict[int, list[str]] = {}
        for track_pk, name in rows:
            result.setdefault(track_pk, []).append(name)
        return result

    @staticmethod
    def list_manager_names_by_event(event_pk: int) -> dict[int, list[str]]:
        # Every track's managers in one query — the per-track call above turns
        # into N+1 the moment a page lists tracks.
        names: dict[int, list[str]] = {}
        rows = (
            Track.objects.filter(event_id=event_pk, managers__isnull=False)
            .order_by("managers__name")
            .values_list("pk", "managers__name")
        )
        for track_pk, name in rows:
            names.setdefault(track_pk, []).append(name)
        return names
