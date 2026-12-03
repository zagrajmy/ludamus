from __future__ import annotations

import logging
import mimetypes
from typing import TYPE_CHECKING

from django.core.files import File
from django.core.files.base import ContentFile
from django.db.models import Count, OuterRef, Subquery

from ludamus.links.db.django.models import CoverDesign, CoverDesignAsset
from ludamus.pacts.cover_designs import (
    CoverDesignAssetDTO,
    CoverDesignData,
    CoverDesignDTO,
    CoverDesignRepositoryProtocol,
)
from ludamus.pacts.errors import NotFoundError

if TYPE_CHECKING:
    from collections.abc import Sequence

    from django.db.models.fields.files import FieldFile

    from ludamus.pacts.ids import EventId, SphereId
    from ludamus.pacts.images import UploadedFileProtocol


def _as_file(upload: UploadedFileProtocol) -> File[bytes]:
    # Django's own uploads already are Files; anything else is read into one.
    if isinstance(upload, File):
        return upload
    return ContentFile(upload.read(), name=upload.name)


logger = logging.getLogger(__name__)


def _discard(written: Sequence[FieldFile]) -> None:
    # Every file gets its try: one that will not go must not keep the rest.
    for stored in written:
        try:
            stored.delete(save=False)
        except Exception:
            logger.exception("cover design: %s outlived a failed save", stored.name)


def _store(
    field: FieldFile, *, upload: UploadedFileProtocol, written: list[FieldFile]
) -> None:
    file = _as_file(upload)
    field.save(file.name or "image", file, save=False)
    written.append(field)


class CoverDesignRepository(CoverDesignRepositoryProtocol):
    @staticmethod
    def create(
        *,
        event_id: EventId,
        data: CoverDesignData,
        preview: UploadedFileProtocol,
        assets: Sequence[UploadedFileProtocol],
    ) -> int:
        design = CoverDesign(event_id=event_id, data=data.model_dump(mode="json"))
        written: list[FieldFile] = []
        # SAFETY: storage writes are not part of the transaction; a failure after
        # one would otherwise leave files no row points to.
        try:
            _store(design.preview, upload=preview, written=written)
            design.save()
            for position, image in enumerate(assets):
                asset = CoverDesignAsset(design=design, position=position)
                _store(asset.image, upload=image, written=written)
                asset.save()
        except Exception:
            _discard(written)
            raise
        return design.pk

    @staticmethod
    def latest_per_event(*, sphere_id: SphereId, limit: int) -> list[CoverDesignDTO]:
        newest_of_event = CoverDesign.objects.filter(event=OuterRef("event")).order_by(
            "-created_at", "-pk"
        )
        designs = (
            CoverDesign.objects.filter(
                event__sphere_id=sphere_id,
                event__deleted_at__isnull=True,
                pk=Subquery(newest_of_event.values("pk")[:1]),
            )
            .select_related("event")
            .annotate(asset_count=Count("assets"))
            .order_by("-created_at", "-pk")[:limit]
        )
        return [
            CoverDesignDTO(
                pk=design.pk,
                event_name=design.event.name,
                created_at=design.created_at,
                preview_url=design.preview.url,
                data=CoverDesignData.model_validate(design.data),
                asset_count=design.asset_count,
            )
            for design in designs
        ]

    @staticmethod
    def read_asset(
        *, sphere_id: SphereId, design_id: int, position: int
    ) -> CoverDesignAssetDTO:
        try:
            asset = CoverDesignAsset.objects.get(
                design_id=design_id,
                design__event__sphere_id=sphere_id,
                design__event__deleted_at__isnull=True,
                position=position,
            )
        except CoverDesignAsset.DoesNotExist as exception:
            raise NotFoundError from exception
        with asset.image.open("rb") as image:
            content = image.read()
        content_type, _ = mimetypes.guess_type(asset.image.name or "")
        return CoverDesignAssetDTO(
            content=content, content_type=content_type or "application/octet-stream"
        )
