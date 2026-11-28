from __future__ import annotations

import logging
from typing import TYPE_CHECKING

from ludamus.pacts.cover_designs import (
    CoverDesignInvalidError,
    CoverDesignServiceProtocol,
)
from ludamus.specs.cover_designs import LISTED_DESIGNS

if TYPE_CHECKING:
    from collections.abc import Sequence

    from ludamus.pacts.cover_designs import (
        CoverDesignAssetDTO,
        CoverDesignData,
        CoverDesignDTO,
        CoverDesignRepositoryProtocol,
    )
    from ludamus.pacts.ids import EventId, SphereId
    from ludamus.pacts.images import UploadedFileProtocol
    from ludamus.pacts.services import TransactionProtocol

logger = logging.getLogger(__name__)


class CoverDesignService(CoverDesignServiceProtocol):
    def __init__(
        self, transaction: TransactionProtocol, repo: CoverDesignRepositoryProtocol
    ) -> None:
        self._transaction = transaction
        self._repo = repo

    @staticmethod
    def check(*, data: CoverDesignData, asset_count: int) -> None:
        """Refuse a design whose images and the files that came with it differ.

        Raises:
            CoverDesignInvalidError: a position is missing, repeated or extra.
        """
        if sorted(data.asset_positions()) != list(range(asset_count)):
            raise CoverDesignInvalidError

    def save(
        self,
        *,
        event_id: EventId,
        data: CoverDesignData,
        preview: UploadedFileProtocol,
        assets: Sequence[UploadedFileProtocol],
    ) -> None:
        self.check(data=data, asset_count=len(assets))
        with self._transaction.atomic():
            design_id = self._repo.create(
                event_id=event_id, data=data, preview=preview, assets=assets
            )
        logger.info(
            "cover design saved: event=%s design=%s images=%s layers=%s",
            event_id,
            design_id,
            len(assets),
            len(data.layers),
        )

    def list_for_sphere(self, *, sphere_id: SphereId) -> list[CoverDesignDTO]:
        return self._repo.latest_per_event(sphere_id=sphere_id, limit=LISTED_DESIGNS)

    def read_asset(
        self, *, sphere_id: SphereId, design_id: int, position: int
    ) -> CoverDesignAssetDTO:
        return self._repo.read_asset(
            sphere_id=sphere_id, design_id=design_id, position=position
        )
