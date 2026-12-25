from __future__ import annotations

import logging
from typing import TYPE_CHECKING

from django import forms
from django.conf import settings
from django.contrib.auth.views import redirect_to_login
from django.http import Http404
from django.shortcuts import redirect
from django.template.response import TemplateResponse
from django.urls import reverse
from django.utils.translation import gettext_lazy as _
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods

from ludamus.pacts.sphere import SphereDomainUnavailableError, SphereManagementLostError

if TYPE_CHECKING:
    from django.http import HttpResponse

    from ludamus.gates.web.django.entities import RootRequest

logger = logging.getLogger(__name__)


class SphereSetupForm(forms.Form):
    name = forms.CharField(label=_("Organization name"), max_length=255)
    subdomain = forms.CharField(
        label=_("Subdomain"),
        max_length=63,
        help_text=_("Use lowercase letters, numbers, and hyphens."),
        widget=forms.TextInput(attrs={"autocapitalize": "none", "spellcheck": "false"}),
    )


def _event_editor(request: RootRequest, domain: str) -> HttpResponse:
    destination = f"{request.scheme}://{domain}{reverse('panel:event-create')}"
    if request.method == "POST":
        # NOTE: form-action 'self' can block the form's cross-host redirect.
        return TemplateResponse(
            request,
            "components/continue_page.html",
            {"redirect_to": destination, "heading": _("Your sphere is ready.")},
        )
    return redirect(destination)


@never_cache
@require_http_methods(["GET", "POST"])
def sphere_setup_page(request: RootRequest) -> HttpResponse:
    context = request.context
    if (
        not settings.SELF_SERVE_SPHERES_ENABLED
        or context.current_sphere_id != context.root_sphere_id
    ):
        raise Http404
    if (user_id := context.current_user_id) is None:
        return redirect_to_login(reverse("sphere-setup"))

    provisioning = request.services.sphere_provisioning
    root_domain = settings.ROOT_DOMAIN
    form = SphereSetupForm(request.POST if request.method == "POST" else None)
    domain: str | None
    try:
        if form.is_valid():
            domain = provisioning.provision(
                user_id=user_id,
                root_domain=root_domain,
                name=form.cleaned_data["name"],
                subdomain=form.cleaned_data["subdomain"],
            )
            logger.info(
                "Organizer sphere setup submitted: user=%s domain=%s", user_id, domain
            )
        else:
            domain = provisioning.managed_domain(user_id=user_id)
    except SphereDomainUnavailableError:
        form.add_error("subdomain", _("Choose a different subdomain."))
    except SphereManagementLostError:
        return TemplateResponse(request, "sphere/setup.html", {"form": None})
    else:
        if domain:
            return _event_editor(request, domain)

    return TemplateResponse(
        request, "sphere/setup.html", {"form": form, "root_domain": root_domain}
    )
