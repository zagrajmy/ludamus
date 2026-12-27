from datetime import UTC, datetime
from uuid import UUID

import pytest

from ludamus.mills.tracks import TracksPanelService
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.tracks import (
    DuplicateTrackNameError,
    TrackDTO,
    TrackFormData,
    TrackHidingDTO,
    TrackListItemDTO,
    TrackSelectionInvalidError,
)
from ludamus.pacts.user import AgeBand, UserDTO, UserType
from ludamus.pacts.venues import SpaceDTO
from tests.unit.factories import FakeTransaction

EVENT_PK = 42
SPHERE_ID = 3
NOW = datetime(2026, 6, 4, 12, tzinfo=UTC)


def _user(pk):
    return UserDTO(
        privacy_revision=UUID(int=1),
        age_band=AgeBand.UNKNOWN,
        avatar_url="",
        date_joined=NOW,
        discord_username="",
        email=f"user{pk}@example.test",
        full_name="",
        is_active=True,
        is_authenticated=True,
        is_staff=False,
        is_superuser=False,
        name="",
        pk=pk,
        slug=f"user-{pk}",
        avatar_source="gravatar",
        uploaded_avatar_url="",
        user_type=UserType.ACTIVE,
        username=f"user{pk}",
    )


def _space(pk):
    return SpaceDTO(
        capacity=None,
        creation_time=NOW,
        modification_time=NOW,
        name=f"Sala {pk}",
        order=0,
        pk=pk,
        slug=f"sala-{pk}",
    )


class FakeSpaces:
    def __init__(self, pks):
        self.by_event = {EVENT_PK: [_space(pk) for pk in pks]}

    def list_by_event(self, event_pk):
        return self.by_event.get(event_pk, [])


class FakeSpheres:
    def __init__(self, pks):
        self.by_sphere = {SPHERE_ID: [_user(pk) for pk in pks]}

    def list_managers(self, sphere_id):
        return self.by_sphere.get(sphere_id, [])


class FakeTracks:
    def __init__(self):
        # pk -> (TrackDTO, space_pks, manager_pks)
        self.rows: dict[int, tuple[TrackDTO, list[int], list[int]]] = {}
        # NOTE: names a concurrent request inserts just before this one's
        # create; None when that row is not visible to this transaction.
        self.claimed_elsewhere: dict[str, TrackDTO | None] = {}
        # pk -> what making that track private would hide.
        self.hiding: dict[int, TrackHidingDTO] = {}

    def hiding_impact(self, *, event_pk, pk):
        return self.hiding.get(pk, TrackHidingDTO(sessions=0, sign_ups=0))

    def make(self, pk, *, name, is_public):
        return TrackDTO(
            creation_time=NOW,
            event_id=EVENT_PK,
            is_public=is_public,
            modification_time=NOW,
            name=name,
            pk=pk,
            slug=name.lower(),
        )

    def create(self, data):
        if data["name"] in self.claimed_elsewhere:
            if winner := self.claimed_elsewhere.pop(data["name"]):
                self.rows[winner.pk] = (winner, [], [])
            raise DuplicateTrackNameError
        pk = max(self.rows, default=0) + 1
        track = self.make(pk, name=data["name"], is_public=data["is_public"])
        self.rows[pk] = (track, data["space_pks"], data["manager_pks"])
        return track

    def update(self, pk, data):
        track = self.make(pk, name=data["name"], is_public=data["is_public"])
        self.rows[pk] = (track, data["space_pks"], data["manager_pks"])

    def delete(self, pk):
        del self.rows[pk]

    def _tracks_of(self, event_pk):
        return [row for row in self.rows.values() if row[0].event_id == event_pk]

    def read_by_slug(self, event_pk, slug):
        for track, _spaces, _managers in self._tracks_of(event_pk):
            if track.slug == slug:
                return track
        raise NotFoundError

    def find_by_event_and_name(self, event_pk, name):
        tracks = (track for track, _s, _m in self._tracks_of(event_pk))
        return next((track for track in tracks if track.name == name), None)

    def list_space_pks(self, pk):
        return self.rows[pk][1]

    def list_manager_pks(self, pk):
        return self.rows[pk][2]

    def list_space_pks_by_event(self, event_pk):
        return {track.pk: spaces for track, spaces, _m in self._tracks_of(event_pk)}

    def list_by_event(self, event_pk):
        return [track for track, _s, _m in self._tracks_of(event_pk)]

    def list_by_manager(self, user_pk, event_pk=None):
        return [
            track
            for track, _s, managers in self._tracks_of(event_pk)
            if user_pk in managers
        ]

    def list_by_event_with_assignments(self, event_pk):
        return [
            TrackListItemDTO(
                pk=track.pk,
                name=track.name,
                slug=track.slug,
                is_public=track.is_public,
                space_names=[_space(pk).name for pk in spaces],
                manager_names=[_user(pk).username for pk in managers],
            )
            for track, spaces, managers in self._tracks_of(event_pk)
        ]


def _service(tracks, *, space_pks=(1, 2), manager_pks=(7, 8)):
    return TracksPanelService(
        transaction=FakeTransaction(),
        tracks=tracks,
        spaces=FakeSpaces(space_pks),
        spheres=FakeSpheres(manager_pks),
    )


def _form(*, name="Alpha", is_public=True, space_pks=(2, 1), manager_pks=(8,)):
    return TrackFormData(
        name=name,
        is_public=is_public,
        space_pks=list(space_pks),
        manager_pks=list(manager_pks),
    )


class TestTracksPanelServiceOutcomes:
    def test_create_stores_the_scoped_selection_sorted(self):
        tracks = FakeTracks()

        created = _service(tracks).create(event_pk=EVENT_PK, sphere_id=3, data=_form())

        assert created.name == "Alpha"
        assert tracks.rows[created.pk] == (created, [1, 2], [8])

    def test_create_refuses_a_manager_from_another_sphere(self):
        tracks = FakeTracks()

        with pytest.raises(TrackSelectionInvalidError):
            _service(tracks).create(
                event_pk=EVENT_PK, sphere_id=3, data=_form(manager_pks=(99,))
            )

        assert not tracks.rows

    def test_find_or_create_returns_the_track_already_carrying_the_name(self):
        tracks = FakeTracks()
        service = _service(tracks)
        existing = service.create(event_pk=EVENT_PK, sphere_id=3, data=_form())

        found = service.find_or_create(
            event_pk=EVENT_PK, sphere_id=3, data=_form(space_pks=(1,))
        )

        assert found == existing
        assert tracks.rows[existing.pk][1] == [1, 2]

    def test_find_or_create_makes_the_track_when_the_name_is_free(self):
        tracks = FakeTracks()

        made = _service(tracks).find_or_create(
            event_pk=EVENT_PK, sphere_id=3, data=_form()
        )

        assert tracks.rows == {made.pk: (made, [1, 2], [8])}

    def test_find_or_create_refuses_a_foreign_space_even_when_the_name_is_taken(self):
        tracks = FakeTracks()
        service = _service(tracks)
        existing = service.create(event_pk=EVENT_PK, sphere_id=3, data=_form())

        with pytest.raises(TrackSelectionInvalidError):
            service.find_or_create(
                event_pk=EVENT_PK, sphere_id=3, data=_form(space_pks=(99,))
            )

        assert list(tracks.rows) == [existing.pk]

    def test_find_or_create_yields_to_the_winner_of_a_concurrent_create(self):
        tracks = FakeTracks()
        winner = tracks.make(11, name="Alpha", is_public=False)
        tracks.claimed_elsewhere["Alpha"] = winner

        found = _service(tracks).find_or_create(
            event_pk=EVENT_PK, sphere_id=3, data=_form()
        )

        assert found == winner
        assert list(tracks.rows) == [winner.pk]

    def test_find_or_create_reraises_when_the_race_winner_cannot_be_found(self):
        tracks = FakeTracks()
        tracks.claimed_elsewhere["Alpha"] = None

        with pytest.raises(DuplicateTrackNameError):
            _service(tracks).find_or_create(
                event_pk=EVENT_PK, sphere_id=3, data=_form()
            )

        assert not tracks.rows

    def test_update_replaces_name_flag_and_assignments(self):
        tracks = FakeTracks()
        service = _service(tracks)
        track = service.create(event_pk=EVENT_PK, sphere_id=3, data=_form())

        service.update(
            event_pk=EVENT_PK,
            sphere_id=3,
            track_slug=track.slug,
            data=_form(name="Beta", is_public=False, space_pks=(1,), manager_pks=()),
            confirmed_hiding=False,
        )

        updated, spaces, managers = tracks.rows[track.pk]
        assert (updated.name, updated.is_public) == ("Beta", False)
        assert (spaces, managers) == ([1], [])

    def test_update_asks_before_hiding_scheduled_sessions(self):
        tracks = FakeTracks()
        service = _service(tracks)
        track = service.create(event_pk=EVENT_PK, sphere_id=3, data=_form())
        hiding = TrackHidingDTO(sessions=2, sign_ups=5)
        tracks.hiding[track.pk] = hiding

        outcome = service.update(
            event_pk=EVENT_PK,
            sphere_id=3,
            track_slug=track.slug,
            data=_form(name="Beta", is_public=False),
            confirmed_hiding=False,
        )

        assert outcome == hiding
        assert tracks.rows[track.pk][0] == track

    def test_update_hides_scheduled_sessions_once_confirmed(self):
        tracks = FakeTracks()
        service = _service(tracks)
        track = service.create(event_pk=EVENT_PK, sphere_id=3, data=_form())
        tracks.hiding[track.pk] = TrackHidingDTO(sessions=2, sign_ups=5)

        outcome = service.update(
            event_pk=EVENT_PK,
            sphere_id=3,
            track_slug=track.slug,
            data=_form(is_public=False),
            confirmed_hiding=True,
        )

        assert outcome is None
        assert not tracks.rows[track.pk][0].is_public

    def test_update_makes_a_track_private_unasked_when_it_hides_nothing(self):
        tracks = FakeTracks()
        service = _service(tracks)
        track = service.create(event_pk=EVENT_PK, sphere_id=3, data=_form())

        outcome = service.update(
            event_pk=EVENT_PK,
            sphere_id=3,
            track_slug=track.slug,
            data=_form(is_public=False),
            confirmed_hiding=False,
        )

        assert outcome is None
        assert not tracks.rows[track.pk][0].is_public

    def test_update_of_an_already_private_track_asks_nothing(self):
        tracks = FakeTracks()
        service = _service(tracks)
        track = service.create(
            event_pk=EVENT_PK, sphere_id=3, data=_form(is_public=False)
        )
        tracks.hiding[track.pk] = TrackHidingDTO(sessions=2, sign_ups=5)

        outcome = service.update(
            event_pk=EVENT_PK,
            sphere_id=3,
            track_slug=track.slug,
            data=_form(name="Beta", is_public=False),
            confirmed_hiding=False,
        )

        assert outcome is None
        assert tracks.rows[track.pk][0].name == "Beta"

    def test_update_of_a_foreign_slug_raises_without_side_effects(self):
        tracks = FakeTracks()
        service = _service(tracks)
        track = service.create(event_pk=EVENT_PK, sphere_id=3, data=_form())

        with pytest.raises(NotFoundError):
            service.update(
                event_pk=EVENT_PK,
                sphere_id=3,
                track_slug="foreign",
                data=_form(name="Beta"),
                confirmed_hiding=False,
            )

        assert tracks.rows[track.pk][0] == track

    def test_delete_removes_the_track(self):
        tracks = FakeTracks()
        service = _service(tracks)
        track = service.create(event_pk=EVENT_PK, sphere_id=3, data=_form())

        service.delete(event_pk=EVENT_PK, track_slug=track.slug)

        assert not tracks.rows

    def test_list_reads_expose_assignments_by_name_and_by_pk(self):
        tracks = FakeTracks()
        service = _service(tracks)
        track = service.create(event_pk=EVENT_PK, sphere_id=3, data=_form())

        listed = service.list_tracks(EVENT_PK)

        assert (
            [(t.slug, t.space_names, t.manager_names) for t in listed]
            == [("alpha", ["Sala 1", "Sala 2"], ["user8"])]
        )
        assert service.list_space_pks_by_event(EVENT_PK) == {track.pk: [1, 2]}

    def test_form_contexts_offer_the_event_spaces_and_sphere_managers(self):
        tracks = FakeTracks()
        service = _service(tracks)
        track = service.create(event_pk=EVENT_PK, sphere_id=3, data=_form())

        form = service.get_form_context(event_pk=EVENT_PK, sphere_id=3)
        edit_form = service.get_edit_form_context(
            event_pk=EVENT_PK, sphere_id=3, track_slug=track.slug
        )
        edit = service.get_edit_context(
            event_pk=EVENT_PK, sphere_id=3, track_slug=track.slug
        )

        assert [s.pk for s in form.spaces] == [1, 2]
        assert [m.pk for m in form.managers] == [7, 8]
        assert (edit_form.spaces, edit_form.managers) == (form.spaces, form.managers)
        assert edit_form.track == track
        assert (
            (edit.spaces, edit.managers, edit.track)
            == (form.spaces, form.managers, track)
        )
        assert (edit.selected_space_pks, edit.selected_manager_pks) == ([1, 2], [8])


class TestTrackFilter:
    @staticmethod
    def _tracks(*rows):
        tracks = FakeTracks()
        for name, managers in rows:
            tracks.create(_form(name=name, manager_pks=managers, space_pks=()))
        return tracks

    @staticmethod
    def _filter(tracks, *, requested_pk=None, auto_select=False):
        return _service(tracks).track_filter(
            event_pk=EVENT_PK,
            manager_id=7,
            requested_pk=requested_pk,
            auto_select=auto_select,
        )

    def test_the_organizers_own_tracks_come_first(self):
        tracks = self._tracks(("Alpha", ()), ("Zulu", (7,)), ("Beta", (7,)))

        result = self._filter(tracks)

        assert [t.name for t in result.tracks] == ["Beta", "Zulu", "Alpha"]
        assert (result.managed_pks, result.selected_pk) == ({2, 3}, None)

    def test_a_sole_managed_track_is_picked_when_nothing_was_asked(self):
        tracks = self._tracks(("Alpha", ()), ("Beta", (7,)))
        beta = tracks.find_by_event_and_name(EVENT_PK, "Beta")

        assert self._filter(tracks, auto_select=True).selected_pk == beta.pk

    def test_a_requested_track_of_the_event_is_picked(self):
        tracks = self._tracks(("Alpha", ()), ("Beta", (7,)))

        assert self._filter(tracks, requested_pk=1).selected_pk == 1

    def test_a_track_of_another_event_is_not_found(self):
        tracks = self._tracks(("Alpha", ()))

        with pytest.raises(NotFoundError):
            self._filter(tracks, requested_pk=99)
