"""The cover designer's saved designs: the list it starts from, and their images.

Both answer only a manager of the current event's sphere, and only with that
sphere's designs. Images go through here, same-origin, so the designer's canvas
can read them back and still save a cover.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, TypedDict

from django.http import Http404, HttpResponse, JsonResponse
from django.urls import reverse
from django.views.generic.base import View

from ludamus.gates.web.django.event.panel.views.base import EventPanelMixin
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.ids import SphereId

if TYPE_CHECKING:
    from pydantic import JsonValue

    from ludamus.gates.web.django.panel import PanelRequest
    from ludamus.pacts.cover_designs import CoverDesignDTO


class ListedDesign(TypedDict):
    """One earlier design, as src/cover-designer/history.ts reads it."""

    id: int
    event: str
    created: str
    preview: str
    design: dict[str, JsonValue]
    assets: list[str]


def _listed(slug: str, design: CoverDesignDTO) -> ListedDesign:
    return {
        "id": design.pk,
        "event": design.event_name,
        "created": design.created_at.isoformat(),
        "preview": design.preview_url,
        "design": design.data.model_dump(mode="json"),
        "assets": [
            reverse(
                "panel:event-cover-design-asset",
                kwargs={"slug": slug, "design_id": design.pk, "position": position},
            )
            for position in range(design.asset_count)
        ],
    }


class EventCoverDesignsView(EventPanelMixin, View):
    """The sphere's latest design of each event, newest first, as JSON."""

    request: PanelRequest

    def get(self, _request: PanelRequest, slug: str) -> JsonResponse:
        designs = self.request.services.cover_designs.list_for_sphere(
            sphere_id=SphereId(self.request.context.current_sphere_id)
        )
        return JsonResponse({"designs": [_listed(slug, design) for design in designs]})


class EventCoverDesignAssetView(EventPanelMixin, View):
    """One image of a saved design, served from this origin."""

    request: PanelRequest

    def get(
        self, _request: PanelRequest, slug: str, design_id: int, position: int
    ) -> HttpResponse:
        del slug
        try:
            asset = self.request.services.cover_designs.read_asset(
                sphere_id=SphereId(self.request.context.current_sphere_id),
                design_id=design_id,
                position=position,
            )
        except NotFoundError as error:
            raise Http404 from error
        response = HttpResponse(asset.content, content_type=asset.content_type)
        response["Cache-Control"] = "private, max-age=3600"
        return response
