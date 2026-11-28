from datetime import UTC, datetime
from types import SimpleNamespace

import pytest

from ludamus.mills.cover_designs import CoverDesignService
from ludamus.pacts.cover_designs import (
    CoverDesignAssetDTO,
    CoverDesignData,
    CoverDesignDTO,
    CoverDesignImage,
    CoverDesignInvalidError,
    CoverDesignPattern,
    CoverDesignPhoto,
)
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.ids import EventId, SphereId
from ludamus.specs.cover_designs import LISTED_DESIGNS
from tests.unit.factories import FakeTransaction

EVENT = EventId(3)
SPHERE = SphereId(5)
OTHER_SPHERE = SphereId(6)


class DesignBuilder:
    def __init__(self):
        self._photo = None
        self._images = []

    def with_photo(self, asset):
        self._photo = CoverDesignPhoto(asset=asset, name="hall.png", x=0.5, y=0.5)
        return self

    def with_image(self, asset):
        self._images.append(
            CoverDesignImage(
                kind="image",
                asset=asset,
                name="logo.png",
                plate=False,
                size=1,
                x=0,
                y=0,
            )
        )
        return self

    def build(self):
        return CoverDesignData(
            version=1,
            backdrop="photo",
            pattern=CoverDesignPattern(
                amount=0.4,
                angle=0,
                custom={"accent": "#f85a3c", "ground": "#f2ede8"},
                density=4.6,
                palette="hall",
                pattern="dice",
                seed=1,
            ),
            photo=self._photo,
            layers=self._images,
        )


def _files(*names):
    return [SimpleNamespace(name=name) for name in names]


def _listed(pk):
    return CoverDesignDTO(
        pk=pk,
        event_name=f"Edition {pk}",
        created_at=datetime(2026, 1, 1, tzinfo=UTC),
        preview_url=f"/media/coverdesigns/{pk}.webp",
        data=DesignBuilder().build(),
        asset_count=0,
    )


class FakeCoverDesigns:
    def __init__(self, *, listed=(), assets=None):
        self.created = []
        self.listed = list(listed)
        self.assets = assets or {}

    def create(self, *, event_id, data, preview, assets):
        self.created.append((event_id, data, preview.name, [a.name for a in assets]))
        return len(self.created)

    def latest_per_event(self, *, sphere_id, limit):
        return [row for row in self.listed if sphere_id == SPHERE][:limit]

    def read_asset(self, *, sphere_id, design_id, position):
        try:
            return self.assets[sphere_id, design_id, position]
        except KeyError as error:
            raise NotFoundError from error


def test_save_keeps_the_design_with_its_images_in_order():
    repo = FakeCoverDesigns()
    service = CoverDesignService(FakeTransaction(), repo)
    design = DesignBuilder().with_photo(0).with_image(1).build()

    service.save(
        event_id=EVENT,
        data=design,
        preview=SimpleNamespace(name="cover.webp"),
        assets=_files("hall.webp", "logo.webp"),
    )

    assert repo.created == [(EVENT, design, "cover.webp", ["hall.webp", "logo.webp"])]


@pytest.mark.parametrize(
    ("design", "files"),
    (
        pytest.param(
            DesignBuilder().with_photo(0).with_image(1).build(),
            _files("hall.webp"),
            id="names-an-image-that-did-not-come",
        ),
        pytest.param(
            DesignBuilder().with_photo(0).build(),
            _files("hall.webp", "stray.webp"),
            id="a-file-it-does-not-name",
        ),
        pytest.param(
            DesignBuilder().with_photo(0).with_image(0).build(),
            _files("hall.webp", "logo.webp"),
            id="names-one-image-twice",
        ),
    ),
)
def test_save_refuses_a_design_whose_images_differ_from_its_files(design, files):
    repo = FakeCoverDesigns()
    service = CoverDesignService(FakeTransaction(), repo)

    with pytest.raises(CoverDesignInvalidError):
        service.save(
            event_id=EVENT,
            data=design,
            preview=SimpleNamespace(name="cover.webp"),
            assets=files,
        )

    assert not repo.created


def test_list_for_sphere_stops_at_the_listed_designs_limit():
    listed = [_listed(pk) for pk in range(LISTED_DESIGNS + 3)]
    service = CoverDesignService(FakeTransaction(), FakeCoverDesigns(listed=listed))

    result = service.list_for_sphere(sphere_id=SPHERE)

    assert result == listed[:LISTED_DESIGNS]


def test_read_asset_reads_only_from_the_sphere_asked():
    image = CoverDesignAssetDTO(content=b"logo", content_type="image/webp")
    repo = FakeCoverDesigns(assets={(SPHERE, 1, 0): image})
    service = CoverDesignService(FakeTransaction(), repo)

    with pytest.raises(NotFoundError):
        service.read_asset(sphere_id=OTHER_SPHERE, design_id=1, position=0)
