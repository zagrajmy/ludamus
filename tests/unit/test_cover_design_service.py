from datetime import UTC, datetime

import pytest

from ludamus.mills.cover_designs import CoverDesignService
from ludamus.pacts.cover_designs import CoverDesignAssetDTO, CoverDesignDTO
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.ids import SphereId
from ludamus.specs.cover_designs import LISTED_DESIGNS
from tests.unit.cover_design_fakes import DesignBuilder, FakeCoverDesigns

SPHERE = SphereId(5)
OTHER_SPHERE = SphereId(6)


def _listed(pk):
    return CoverDesignDTO(
        pk=pk,
        event_name=f"Edition {pk}",
        created_at=datetime(2026, 1, 1, tzinfo=UTC),
        preview_url=f"/media/coverdesigns/{pk}.webp",
        data=DesignBuilder().build(),
        asset_count=0,
    )


def test_list_for_sphere_stops_at_the_listed_designs_limit():
    listed = [_listed(pk) for pk in range(LISTED_DESIGNS + 3)]
    service = CoverDesignService(FakeCoverDesigns(listed=listed, sphere=SPHERE))

    result = service.list_for_sphere(sphere_id=SPHERE)

    assert result == listed[:LISTED_DESIGNS]


def test_read_asset_returns_the_image_at_the_position_asked():
    image = CoverDesignAssetDTO(content=b"logo", content_type="image/webp")
    service = CoverDesignService(FakeCoverDesigns(assets={(SPHERE, 1, 2): image}))

    assert service.read_asset(sphere_id=SPHERE, design_id=1, position=2) == image


def test_read_asset_reads_only_from_the_sphere_asked():
    image = CoverDesignAssetDTO(content=b"logo", content_type="image/webp")
    service = CoverDesignService(FakeCoverDesigns(assets={(SPHERE, 1, 0): image}))

    with pytest.raises(NotFoundError):
        service.read_asset(sphere_id=OTHER_SPHERE, design_id=1, position=0)
