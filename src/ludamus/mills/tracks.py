from __future__ import annotations

from typing import TYPE_CHECKING

from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.tracks import (
    DuplicateTrackNameError,
    TrackCreateData,
    TrackEditContextDTO,
    TrackEditFormContextDTO,
    TrackFilterDTO,
    TrackFormContextDTO,
    TrackFormData,
    TrackSelectionInvalidError,
    TracksPanelServiceProtocol,
)

if TYPE_CHECKING:
    from ludamus.pacts.services import TransactionProtocol
    from ludamus.pacts.sphere import SphereRepositoryProtocol
    from ludamus.pacts.tracks import (
        TrackDTO,
        TrackHidingDTO,
        TrackListItemDTO,
        TrackRepositoryProtocol,
    )
    from ludamus.pacts.venues import SpaceRepositoryProtocol


class TracksPanelService(TracksPanelServiceProtocol):
    def __init__(
        self,
        *,
        transaction: TransactionProtocol,
        tracks: TrackRepositoryProtocol,
        spaces: SpaceRepositoryProtocol,
        spheres: SphereRepositoryProtocol,
    ) -> None:
        self._transaction = transaction
        self._tracks = tracks
        self._spaces = spaces
        self._spheres = spheres

    def list_tracks(self, event_pk: int) -> list[TrackListItemDTO]:
        return self._tracks.list_by_event_with_assignments(event_pk)

    def list_space_pks_by_event(self, event_pk: int) -> dict[int, list[int]]:
        return self._tracks.list_space_pks_by_event(event_pk)

    def get_form_context(self, *, event_pk: int, sphere_id: int) -> TrackFormContextDTO:
        return TrackFormContextDTO(
            spaces=self._spaces.list_by_event(event_pk),
            managers=self._spheres.list_managers(sphere_id),
        )

    def get_edit_form_context(
        self, *, event_pk: int, sphere_id: int, track_slug: str
    ) -> TrackEditFormContextDTO:
        track = self._tracks.read_by_slug(event_pk, track_slug)
        form_context = self.get_form_context(event_pk=event_pk, sphere_id=sphere_id)
        return TrackEditFormContextDTO(
            spaces=form_context.spaces, managers=form_context.managers, track=track
        )

    def get_edit_context(
        self, *, event_pk: int, sphere_id: int, track_slug: str
    ) -> TrackEditContextDTO:
        form_context = self.get_edit_form_context(
            event_pk=event_pk, sphere_id=sphere_id, track_slug=track_slug
        )
        return TrackEditContextDTO(
            spaces=form_context.spaces,
            managers=form_context.managers,
            track=form_context.track,
            selected_space_pks=self._tracks.list_space_pks(form_context.track.pk),
            selected_manager_pks=self._tracks.list_manager_pks(form_context.track.pk),
        )

    def _scoped(
        self, *, event_pk: int, sphere_id: int, data: TrackFormData
    ) -> TrackFormData:
        # Submitted pks are request-supplied: accept only spaces of this event
        # and managers of this sphere, rejecting cross-event/sphere tampering.
        valid_space_pks = {space.pk for space in self._spaces.list_by_event(event_pk)}
        valid_manager_pks = {
            manager.pk for manager in self._spheres.list_managers(sphere_id)
        }
        requested_space_pks = set(data["space_pks"])
        requested_manager_pks = set(data["manager_pks"])
        if not requested_space_pks <= valid_space_pks:
            raise TrackSelectionInvalidError
        if not requested_manager_pks <= valid_manager_pks:
            raise TrackSelectionInvalidError
        return TrackFormData(
            name=data["name"],
            is_public=data["is_public"],
            space_pks=sorted(requested_space_pks),
            manager_pks=sorted(requested_manager_pks),
        )

    def _create_scoped(self, *, event_pk: int, scoped: TrackFormData) -> TrackDTO:
        return self._tracks.create(
            TrackCreateData(
                event_pk=event_pk,
                name=scoped["name"],
                is_public=scoped["is_public"],
                space_pks=scoped["space_pks"],
                manager_pks=scoped["manager_pks"],
            )
        )

    def create(self, *, event_pk: int, sphere_id: int, data: TrackFormData) -> TrackDTO:
        with self._transaction.atomic():
            scoped = self._scoped(event_pk=event_pk, sphere_id=sphere_id, data=data)
            return self._create_scoped(event_pk=event_pk, scoped=scoped)

    def find_or_create(
        self, *, event_pk: int, sphere_id: int, data: TrackFormData
    ) -> TrackDTO:
        # The name is the track's identity, so a repeated import converges on
        # the row that already carries it instead of adding a second one. The
        # existing track keeps its spaces; the caller checks they cover what
        # it needs. Scoping first means a foreign space_id is refused whether
        # or not the name turns out to be taken.
        with self._transaction.atomic():
            scoped = self._scoped(event_pk=event_pk, sphere_id=sphere_id, data=data)
            if existing := self._tracks.find_by_event_and_name(event_pk, data["name"]):
                return existing
            try:
                return self._create_scoped(event_pk=event_pk, scoped=scoped)
            except DuplicateTrackNameError:
                # Lost a race with a concurrent create; the winner's row is
                # the one both callers asked for.
                found = self._tracks.find_by_event_and_name(event_pk, data["name"])
                if found is None:
                    raise
                return found

    def update(
        self,
        *,
        event_pk: int,
        sphere_id: int,
        track_slug: str,
        data: TrackFormData,
        confirmed_hiding: bool,
    ) -> TrackHidingDTO | None:
        """Save the track, unless that hides scheduled sessions unconfirmed.

        Returns:
            What the save would hide, when it was refused for lack of
            confirmation and nothing was written; None once saved.
        """
        with self._transaction.atomic():
            # NotFoundError from the event-scoped read surfaces to the caller,
            # so a foreign track slug 404s without side effects.
            track = self._tracks.read_by_slug(event_pk, track_slug)
            scoped = self._scoped(event_pk=event_pk, sphere_id=sphere_id, data=data)
            if track.is_public and not scoped["is_public"] and not confirmed_hiding:
                hiding = self._tracks.hiding_impact(event_pk=event_pk, pk=track.pk)
                if hiding.sessions:
                    return hiding
            self._tracks.update(
                track.pk,
                TrackFormData(
                    name=scoped["name"],
                    is_public=scoped["is_public"],
                    space_pks=scoped["space_pks"],
                    manager_pks=scoped["manager_pks"],
                ),
            )
        return None

    def delete(self, *, event_pk: int, track_slug: str) -> None:
        with self._transaction.atomic():
            track = self._tracks.read_by_slug(event_pk, track_slug)
            self._tracks.delete(track.pk)

    def track_filter(
        self,
        *,
        event_pk: int,
        manager_id: int,
        requested_pk: int | None,
        auto_select: bool,
    ) -> TrackFilterDTO:
        # An organizer who manages exactly one track lands on it unless the
        # page asked for something else. A requested track of another event is
        # refused, not ignored, so a stale link never renders the unfiltered
        # page as if its filter had applied.
        tracks = self._tracks.list_by_event(event_pk)
        managed = self._tracks.list_by_manager(manager_id, event_pk=event_pk)
        managed_pks = {track.pk for track in managed}
        if auto_select and len(managed) == 1:
            selected_pk: int | None = managed[0].pk
        elif requested_pk is None or requested_pk in {track.pk for track in tracks}:
            selected_pk = requested_pk
        else:
            raise NotFoundError

        def managed_first(track: TrackDTO) -> tuple[bool, str]:
            return track.pk not in managed_pks, track.name

        return TrackFilterDTO(
            tracks=sorted(tracks, key=managed_first),
            managed_pks=managed_pks,
            selected_pk=selected_pk,
        )
