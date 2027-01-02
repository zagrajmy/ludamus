from __future__ import annotations

from typing import TYPE_CHECKING

from django.http import HttpResponseBadRequest
from django.template.response import TemplateResponse
from django.urls import reverse
from django.utils.decorators import method_decorator
from django.utils.translation import gettext as _
from django.views.decorators.cache import never_cache
from django.views.generic.base import View

from ludamus.gates.web.django.access import panel_access
from ludamus.gates.web.django.event.panel.views.base import EventPanelMixin
from ludamus.gates.web.django.mcp.tokens import (
    TOKEN_MAX_AGE_DAYS,
    mint_organizer_token,
    mint_sphere_organizer_token,
)
from ludamus.gates.web.django.panel import PanelRequest, settings_tab_urls
from ludamus.pacts.mcp import SPHERE_ORGANIZER_SCOPE, ToolScope

if TYPE_CHECKING:
    from django.http import HttpResponse

TEMPLATE = "panel/mcp-token.html"


@method_decorator(never_cache, name="dispatch")
class EventMcpTokenPageView(EventPanelMixin, View):
    request: PanelRequest

    def get(self, _request: PanelRequest, slug: str) -> HttpResponse:
        return self._render(slug=slug)

    def post(self, request: PanelRequest, slug: str) -> HttpResponse:
        scopes = request.POST.getlist("scope")
        user_id = request.context.current_user_id
        sphere_id = request.context.current_sphere_id
        if scopes == [SPHERE_ORGANIZER_SCOPE]:
            token = mint_sphere_organizer_token(user_id=user_id, sphere_id=sphere_id)
            return self._render(slug=slug, token=token, sphere_token=True)
        if scopes and scopes != [ToolScope.ORGANIZER]:
            return HttpResponseBadRequest(_("Choose a single token scope."))
        token = mint_organizer_token(
            user_id=user_id, sphere_id=sphere_id, event_id=self.current_event.pk
        )
        return self._render(slug=slug, token=token)

    def _render(
        self, *, slug: str, token: str | None = None, sphere_token: bool = False
    ) -> HttpResponse:
        context = self.panel_context()
        context.update(
            active_nav="settings",
            active_tab="mcp",
            tab_urls=settings_tab_urls(slug),
            token=token,
            sphere_token=sphere_token,
            can_generate=panel_access(self.request).allows(self.write_capability),
            endpoint_url=self.request.build_absolute_uri(
                reverse("mcp:organizer-endpoint")
            ),
            token_max_age_days=TOKEN_MAX_AGE_DAYS,
        )
        return TemplateResponse(self.request, TEMPLATE, context)
