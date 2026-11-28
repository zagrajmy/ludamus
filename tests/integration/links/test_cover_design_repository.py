from pathlib import Path

import pytest
from django.conf import settings
from django.core.files.uploadedfile import SimpleUploadedFile

from ludamus.links.db.django.cover_designs import CoverDesignRepository
from ludamus.pacts.cover_designs import CoverDesignData
from ludamus.pacts.ids import EventId
from tests.integration.conftest import PNG_BYTES

# The preview and the design's two images.
KEPT_FILES = 3

DESIGN = CoverDesignData.model_validate(
    {
        "version": 1,
        "backdrop": "photo",
        "pattern": {
            "amount": 0.4,
            "angle": 0,
            "custom": {"accent": "#f85a3c", "ground": "#f2ede8"},
            "density": 4.6,
            "palette": "hall",
            "pattern": "dice",
            "seed": 1,
        },
        "photo": {"asset": 0, "name": "hall.png", "x": 0.5, "y": 0.5},
        "layers": [
            {
                "kind": "image",
                "asset": 1,
                "name": "logo.png",
                "plate": False,
                "size": 1,
                "x": 0,
                "y": 0,
            }
        ],
    }
)


class UnreadableUpload:
    name = "logo.png"

    @staticmethod
    def read(_size: int = -1) -> bytes:
        msg = "the upload went away"
        raise OSError(msg)


def png(name: str) -> SimpleUploadedFile:
    return SimpleUploadedFile(name, PNG_BYTES, content_type="image/png")


def stored_files() -> list[Path]:
    return [path for path in Path(settings.MEDIA_ROOT).rglob("*") if path.is_file()]


@pytest.mark.django_db
def test_create_leaves_no_files_behind_when_an_image_fails(event) -> None:
    with pytest.raises(OSError, match="the upload went away"):
        CoverDesignRepository.create(
            event_id=EventId(event.pk),
            data=DESIGN,
            preview=png("cover.png"),
            assets=[png("hall.png"), UnreadableUpload()],
        )

    assert stored_files() == []


@pytest.mark.django_db
def test_create_keeps_the_preview_and_every_image(event) -> None:
    CoverDesignRepository.create(
        event_id=EventId(event.pk),
        data=DESIGN,
        preview=png("cover.png"),
        assets=[png("hall.png"), png("logo.png")],
    )

    assert len(stored_files()) == KEPT_FILES
