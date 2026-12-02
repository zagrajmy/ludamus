from __future__ import annotations

from typing import TYPE_CHECKING

from django.http import Http404
from django.views.generic.base import View

from ludamus.pacts.errors import NotFoundError

if TYPE_CHECKING:
    from django.http import HttpRequest
    from django.http.response import HttpResponseBase

    from ludamus.gates.web.django.entities import RootRequest


class StaffGate(View):
    """404 before anything else for anyone signed out; the service checks staff."""

    request: RootRequest

    def dispatch(
        self, request: HttpRequest, *args: str, **kwargs: int
    ) -> HttpResponseBase:
        if self.request.context.current_user_id is None:
            raise Http404
        try:
            return super().dispatch(request, *args, **kwargs)
        except NotFoundError as error:
            raise Http404 from error
