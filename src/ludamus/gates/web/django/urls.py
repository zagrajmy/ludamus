"""URL configuration for gates/web/django views."""

import logging
import time
from dataclasses import dataclass
from typing import TYPE_CHECKING

from django.conf import settings
from django.contrib import admin
from django.db import connection
from django.http import JsonResponse
from django.urls import include, path
from django.views.decorators.cache import never_cache
from django.views.generic import RedirectView
from django.views.i18n import set_language
from django.views.static import serve

from ludamus.gates.web.django.landing import about_page
from ludamus.gates.web.django.mcp.oauth import (
    authorization_server_metadata,
    protected_resource_metadata,
)
from ludamus.gates.web.django.mcp.views import McpEndpointView, McpOrganizerEndpointView
from ludamus.gates.web.django.pages import PAGES, content_page
from ludamus.gates.web.django.pricing import pricing_page
from ludamus.gates.web.django.report import ReportPageView
from ludamus.gates.web.django.sphere.setup import sphere_setup_page
from ludamus.gates.web.django.sphere.urls import multiverse_urlpatterns
from ludamus.gates.web.django.stripe_hooks import (
    StripeBillingEndpointView,
    StripeConnectEndpointView,
)
from ludamus.pacts.mcp import ToolScope

if TYPE_CHECKING:
    from django.http import HttpRequest, HttpResponse
    from django.urls import URLPattern, URLResolver


handler404 = (  # pylint: disable=invalid-name
    "ludamus.gates.web.django.error_views.custom_404"
)
handler500 = (  # pylint: disable=invalid-name
    "ludamus.gates.web.django.error_views.custom_500"
)

logger = logging.getLogger(__name__)

_HEALTHZ_INTERVAL = 5


@dataclass
class _HealthzProbe:
    time: float = 0.0
    ok: bool = True


_healthz_cache = _HealthzProbe()


@never_cache
def healthz(_request: HttpRequest) -> JsonResponse:
    now = time.monotonic()
    if now - _healthz_cache.time < _HEALTHZ_INTERVAL:
        if _healthz_cache.ok:
            return JsonResponse({"status": "ok"})
        return JsonResponse({"status": "error"}, status=503)

    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
        _healthz_cache.time, _healthz_cache.ok = now, True
    except Exception:
        # NOTE: at most once per interval, the cache answers the rest.
        logger.exception("Health check failed: database unreachable")
        _healthz_cache.time, _healthz_cache.ok = now, False
        return JsonResponse({"status": "error"}, status=503)
    return JsonResponse({"status": "ok"})


urlpatterns: list[URLResolver | URLPattern] = [
    path("healthz/", healthz),
    path("", include("ludamus.gates.web.django.web_urls", namespace="web")),
    path(
        "panel/",
        include("ludamus.gates.web.django.event.panel.urls", namespace="panel"),
    ),
    path(
        "multiverse/",
        include((multiverse_urlpatterns, "multiverse"), namespace="multiverse"),
    ),
    # Same "crowd/" prefix as the legacy namespace on purpose: URLs keep their
    # shape while pages migrate from web:crowd:* to user:* one at a time.
    path(
        "crowd/",
        include(("ludamus.gates.web.django.user.urls", "user"), namespace="user"),
    ),
    path("mcp/", include("ludamus.gates.web.django.mcp.urls", namespace="mcp")),
    path(
        "hooks/stripe/connect",
        StripeConnectEndpointView.as_view(),
        name="stripe-connect-hook",
    ),
    path(
        "hooks/stripe/billing",
        StripeBillingEndpointView.as_view(),
        name="stripe-billing-hook",
    ),
    # Connector URLs get typed without the slash, and MCP clients won't
    # follow APPEND_SLASH's redirect on a POST, so the endpoints answer both.
    path("mcp", McpEndpointView.as_view()),
    path("mcp/organizer", McpOrganizerEndpointView.as_view()),
    # RFC 9728 and RFC 8414 fix these paths; MCP clients probe them verbatim.
    *(
        path(
            f".well-known/oauth-protected-resource/{resource}",
            protected_resource_metadata,
            {"scope": scope},
        )
        for resource, scope in (
            ("mcp/", ToolScope.MAINTAINER),
            ("mcp", ToolScope.MAINTAINER),
            ("mcp/organizer/", ToolScope.ORGANIZER),
            ("mcp/organizer", ToolScope.ORGANIZER),
        )
    ),
    path(
        ".well-known/oauth-authorization-server",
        authorization_server_metadata,
        name="oauth-authorization-server",
    ),
    path("parley/", include("ludamus.gates.web.django.parley.urls")),
    path("admin/", admin.site.urls),
    path("about/", about_page, name="about"),
    path("pricing/", pricing_page, name="pricing"),
    path("organize/setup/", sphere_setup_page, name="sphere-setup"),
    path("language/", set_language, name="set_language"),
    path("report/", ReportPageView.as_view(), name="report"),
    *(path(f"{slug}/", content_page, {"slug": slug}, name=slug) for slug in PAGES),
    # These were flatpages under /page/, and that URL is in sent email and on
    # the Auth0 consent screen. The doubled slash is not a typo: the flatpage
    # url field held a leading slash, so the include produced
    # /page//privacy-policy/.
    *(
        path(old, RedirectView.as_view(pattern_name=slug, permanent=True))
        for slug in PAGES
        for old in (f"page/{slug}/", f"page//{slug}/")
    ),
]


if not settings.IS_PRODUCTION and settings.MEDIA_URL_IS_LOCAL:
    urlpatterns += [
        path(
            f"{settings.MEDIA_URL.removeprefix('/')}<path:path>",
            serve,
            {"document_root": settings.MEDIA_ROOT},
        )
    ]

if settings.DEBUG:
    urlpatterns += [path("__reload__/", include("django_browser_reload.urls"))]

    def _trigger_500(_: HttpRequest) -> HttpResponse:
        raise ValueError

    from ludamus.gates.web.django.error_views import (  # pylint: disable=ungrouped-imports
        custom_404,
        custom_500,
    )

    urlpatterns += [
        path("404/", lambda r: custom_404(r, None)),
        path("500/", custom_500),
        path("500-real/", _trigger_500),
    ]

    if "debug_toolbar" in settings.INSTALLED_APPS:
        from debug_toolbar.toolbar import debug_toolbar_urls

        urlpatterns += debug_toolbar_urls()
