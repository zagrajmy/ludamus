"""Cover designer: a quiet link in a cover field's hint, and the dialog it opens.

The dialog draws a cover from a pattern, colors and optional words, then puts
the image into the dropzone's file input as if it had been uploaded. The ids
here are the ones `src/cover-designer/palettes.ts` and `text.ts` define.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.template.loader import render_to_string
from django.utils.translation import gettext_lazy as _
from django.utils.translation import pgettext_lazy

from ludamus.pacts.cover_designs import (
    IMAGE_SIZE,
    PATTERN_ANGLE,
    PATTERN_DENSITY,
    TEXT_SIZE,
)

if TYPE_CHECKING:
    from django.utils.functional import Promise

    from ludamus.gates.web.django.forms import SavedDesigns
    from ludamus.pacts.cover_designs import CoverPaletteId, CoverPatternId
    from ludamus.pacts.images import CoverCrop

COVER_PATTERNS: tuple[tuple[CoverPatternId, Promise], ...] = (
    ("dice", pgettext_lazy("cover pattern", "Dice")),
    ("hexes", pgettext_lazy("cover pattern", "Hex map")),
    ("trail", pgettext_lazy("cover pattern", "Trail map")),
    ("paths", pgettext_lazy("cover pattern", "Paths")),
    ("cards", pgettext_lazy("cover pattern", "Cards")),
)

COVER_PALETTES: tuple[tuple[CoverPaletteId, Promise], ...] = (
    ("hall", pgettext_lazy("cover colors", "Hall")),
    ("coral", pgettext_lazy("cover colors", "Coral")),
    ("sea", pgettext_lazy("cover colors", "Sea")),
    ("night", pgettext_lazy("cover colors", "Night")),
    ("mint", pgettext_lazy("cover colors", "Mint")),
    ("peach", pgettext_lazy("cover colors", "Peach")),
    ("paper", pgettext_lazy("cover colors", "Paper")),
)

TEXT_ANCHORS = (
    ("top-left", _("Top left")),
    ("top-center", _("Top center")),
    ("top-right", _("Top right")),
    ("middle-left", _("Middle left")),
    ("middle-center", _("Center")),
    ("middle-right", _("Middle right")),
    ("bottom-left", _("Bottom left")),
    ("bottom-center", _("Bottom center")),
    ("bottom-right", _("Bottom right")),
)


# NOTE: the top of the dropzone's safe zone, as a share of the cover's height;
# components/file-dropzone.html draws the same insets as Tailwind classes.
# Strings, not floats, so a Polish locale does not render "0,21".
_GUIDE_TOP: dict[CoverCrop, str] = {
    "card": "0.21",
    "edges": "0.36",
    "top-and-bottom": "0.36",
}


def render_cover_designer_link(input_id: str) -> str:
    """Render the link that opens the designer for the file input ``input_id``.

    Returns:
        HTML string of the link, to run on at the end of the field's hint.
    """
    return render_to_string("components/cover-designer-link.html", {"id": input_id})


def render_cover_designer(
    input_id: str,
    *,
    designs: SavedDesigns | None = None,
    crop: CoverCrop = "top-and-bottom",
) -> str:
    """Render the designer's dialog for the file input ``input_id``.

    With ``designs``, the dialog saves its design into the form beside the
    cover and offers the sphere's earlier designs to start from. ``crop`` is
    the cover's, so the designer's crop guide matches the dropzone's.

    Returns:
        HTML string of a ``<template>`` holding the dialog, with its script.
    """
    return render_to_string(
        "components/cover-designer.html",
        {
            "id": input_id,
            "designs": designs,
            "patterns": COVER_PATTERNS,
            "palettes": COVER_PALETTES,
            "anchors": TEXT_ANCHORS,
            "guide_top": _GUIDE_TOP[crop],
            "spans": {
                "density": PATTERN_DENSITY,
                "angle": PATTERN_ANGLE,
                "text_size": TEXT_SIZE,
                "image_size": IMAGE_SIZE,
            },
        },
    )
