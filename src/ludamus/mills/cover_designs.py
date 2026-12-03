from __future__ import annotations

from typing import TYPE_CHECKING

from ludamus.pacts.cover_designs import CoverDesignServiceProtocol
from ludamus.specs.cover_designs import LISTED_DESIGNS

if TYPE_CHECKING:
    from ludamus.pacts.cover_designs import (
        CoverDesignAssetDTO,
        CoverDesignDTO,
        CoverDesignRepositoryProtocol,
    )
    from ludamus.pacts.ids import SphereId


class CoverDesignService(CoverDesignServiceProtocol):
    """The sphere's kept designs, to start a cover from; event settings keep them."""

    def __init__(self, repo: CoverDesignRepositoryProtocol) -> None:
        self._repo = repo

    def list_for_sphere(self, *, sphere_id: SphereId) -> list[CoverDesignDTO]:
        return self._repo.latest_per_event(sphere_id=sphere_id, limit=LISTED_DESIGNS)

    def read_asset(
        self, *, sphere_id: SphereId, design_id: int, position: int
    ) -> CoverDesignAssetDTO:
        return self._repo.read_asset(
            sphere_id=sphere_id, design_id=design_id, position=position
        )
