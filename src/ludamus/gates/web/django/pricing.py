from __future__ import annotations

from decimal import Decimal
from typing import TYPE_CHECKING

from django import forms
from django.http import HttpResponsePermanentRedirect
from django.template.response import TemplateResponse
from django.urls import reverse
from django.utils.translation import gettext_lazy as _

from ludamus.gates.web.django.access import panel_access
from ludamus.gates.web.django.event.panel.forms import MoneyField
from ludamus.gates.web.django.landing import CONTACT_EMAIL
from ludamus.mills.pricing import stripe_estimate_rate, ticket_sales_estimate
from ludamus.pacts.billing import STANDARD_TICKET_FEE_BPS
from ludamus.pacts.sphere import Capability
from ludamus.pacts.tickets import (
    MAX_TICKET_PRICE,
    MAX_TICKET_QUANTITY,
    MAX_TICKETS_PER_ORDER,
    MIN_TICKET_PRICE,
)

if TYPE_CHECKING:
    from django.http import HttpResponse

    from ludamus.gates.web.django.entities import RootRequest

_DEFAULT_ESTIMATE = {"price": "20.00", "tickets": 100, "per_order": 2}


class TicketEstimateForm(forms.Form):
    price = MoneyField(label=_("Price (zł)"), min_minor=0, max_minor=MAX_TICKET_PRICE)
    tickets = forms.IntegerField(
        label=_("Tickets"), min_value=0, max_value=MAX_TICKET_QUANTITY
    )
    per_order = forms.IntegerField(
        label=_("Tickets per order"),
        min_value=1,
        max_value=MAX_TICKETS_PER_ORDER,
        help_text=_("The last order may have fewer tickets."),
    )

    def clean_price(self) -> int:
        price: int = self.cleaned_data["price"]
        if 0 < price < MIN_TICKET_PRICE:
            message = _(
                "Enter 0 for free admission or at least %(price)s for a paid ticket."
            )
            raise forms.ValidationError(
                message, params={"price": Decimal(MIN_TICKET_PRICE) / 100}
            )
        return price


def pricing_page(request: RootRequest) -> HttpResponse:
    context = request.context
    if context.current_sphere_id != context.root_sphere_id:
        root_domain = request.services.sites.read(context.root_sphere_id).site.domain
        return HttpResponsePermanentRedirect(
            f"{request.scheme}://{root_domain}{reverse('pricing')}"
        )
    form = TicketEstimateForm(
        request.GET if "price" in request.GET else _DEFAULT_ESTIMATE
    )
    estimate = None
    if form.is_valid():
        estimate = ticket_sales_estimate(
            price=form.cleaned_data["price"],
            tickets=form.cleaned_data["tickets"],
            per_order=form.cleaned_data["per_order"],
            fee_bps=STANDARD_TICKET_FEE_BPS,
        )
    stripe_percent, stripe_fixed = stripe_estimate_rate()
    return TemplateResponse(
        request,
        "pricing.html",
        {
            "form": form,
            "estimate": estimate,
            "platform_percent": Decimal(STANDARD_TICKET_FEE_BPS) / 100,
            "stripe_percent": stripe_percent,
            "stripe_fixed": stripe_fixed,
            "create_url": (
                reverse("panel:event-create")
                if panel_access(request).allows(Capability.PANEL_WRITE)
                else ""
            ),
            "contact_url": f"mailto:{CONTACT_EMAIL}",
        },
    )
