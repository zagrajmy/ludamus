"""Cover designs: how an event's cover was made, kept for its next edition.

`CoverDesignData` is the shape the cover designer (src/cover-designer) saves
and reads back. Its bounds match the designer's own controls, so a design that
passes here is one the designer can open. Images are not inline: a design names
them by position, and they travel and are stored beside it.
"""

from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Annotated, Literal, NamedTuple, Protocol, Self

from pydantic import BaseModel, ConfigDict, Field, model_validator

if TYPE_CHECKING:
    from collections.abc import Sequence

    from ludamus.pacts.ids import EventId, SphereId
    from ludamus.pacts.images import UploadedFileProtocol


class Span(NamedTuple):
    """The lowest and highest value a designer slider holds."""

    low: float
    high: float


# The designer's sliders render these bounds, so a design it saves passes here.
PATTERN_DENSITY = Span(2.5, 9)
PATTERN_ANGLE = Span(-45, 45)
TEXT_SIZE = Span(0.6, 2.4)
IMAGE_SIZE = Span(0.4, 3)

CoverPatternId = Literal["cards", "dice", "hexes", "paths", "trail"]
CoverPaletteId = Literal[
    "coral", "custom", "hall", "mint", "night", "paper", "peach", "sea"
]

Unit = Annotated[float, Field(ge=0, le=1)]
HexColor = Annotated[str, Field(pattern=r"^#[0-9a-f]{6}$")]
AssetPosition = Annotated[int, Field(ge=0, le=6)]
FileName = Annotated[str, Field(max_length=255)]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class CoverDesignColors(_Strict):
    accent: HexColor
    ground: HexColor


class CoverDesignPattern(_Strict):
    amount: Unit
    angle: Annotated[float, Field(ge=PATTERN_ANGLE.low, le=PATTERN_ANGLE.high)]
    custom: CoverDesignColors
    density: Annotated[float, Field(ge=PATTERN_DENSITY.low, le=PATTERN_DENSITY.high)]
    palette: CoverPaletteId
    pattern: CoverPatternId
    seed: Annotated[int, Field(ge=0, le=10_000)]


class CoverDesignPhoto(_Strict):
    asset: AssetPosition
    name: FileName
    x: Unit
    y: Unit


class CoverDesignText(_Strict):
    kind: Literal["text"]
    align: Literal["center", "left", "right"]
    color: Literal["accent", "auto", "ink", "light"]
    plate: bool
    size: Annotated[float, Field(ge=TEXT_SIZE.low, le=TEXT_SIZE.high)]
    value: Annotated[str, Field(max_length=80)]
    x: Unit
    y: Unit


class CoverDesignImage(_Strict):
    kind: Literal["image"]
    asset: AssetPosition
    name: FileName
    plate: bool
    size: Annotated[float, Field(ge=IMAGE_SIZE.low, le=IMAGE_SIZE.high)]
    x: Unit
    y: Unit


CoverDesignLayer = Annotated[
    CoverDesignImage | CoverDesignText, Field(discriminator="kind")
]


class CoverDesignData(_Strict):
    version: Literal[1]
    backdrop: Literal["pattern", "photo"]
    pattern: CoverDesignPattern
    photo: CoverDesignPhoto | None
    layers: Annotated[list[CoverDesignLayer], Field(max_length=6)]

    def asset_positions(self) -> list[int]:
        """List the image positions the design names, photo first, in order.

        Returns:
            The positions, as the design names them.
        """
        named = [self.photo.asset] if self.photo else []
        named += [layer.asset for layer in self.layers if layer.kind == "image"]
        return named

    @model_validator(mode="after")
    def _positions_count_from_zero(self) -> Self:
        # Each image travels as one file, in order: a repeat or a gap names a
        # file that will not be there.
        positions = self.asset_positions()
        if sorted(positions) != list(range(len(positions))):
            msg = "image positions must count up from 0 without repeats or gaps"
            raise ValueError(msg)
        return self


class CoverDesignDraft(NamedTuple):
    """A design to keep beside the new cover it made, with its images in order."""

    data: CoverDesignData
    preview: UploadedFileProtocol
    assets: Sequence[UploadedFileProtocol]


class CoverDesignDTO(BaseModel):
    pk: int
    event_name: str
    created_at: datetime
    preview_url: str
    data: CoverDesignData
    asset_count: int


class CoverDesignAssetDTO(BaseModel):
    content: bytes
    content_type: str


class CoverDesignRepositoryProtocol(Protocol):
    @staticmethod
    def create(
        *,
        event_id: EventId,
        data: CoverDesignData,
        preview: UploadedFileProtocol,
        assets: Sequence[UploadedFileProtocol],
    ) -> int: ...
    @staticmethod
    def latest_per_event(
        *, sphere_id: SphereId, limit: int
    ) -> list[CoverDesignDTO]: ...
    @staticmethod
    def read_asset(
        *, sphere_id: SphereId, design_id: int, position: int
    ) -> CoverDesignAssetDTO: ...


class CoverDesignServiceProtocol(Protocol):
    def list_for_sphere(self, *, sphere_id: SphereId) -> list[CoverDesignDTO]: ...
    def read_asset(
        self, *, sphere_id: SphereId, design_id: int, position: int
    ) -> CoverDesignAssetDTO: ...
