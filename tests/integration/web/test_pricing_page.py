from decimal import Decimal
from http import HTTPStatus
from unittest.mock import ANY

import pytest
from django.urls import reverse

from ludamus.pacts.billing import StandardTicketRates, TicketSalesEstimate
from tests.integration.utils import assert_response


def _assert_pricing(*, response, estimate, self_serve):
    assert_response(
        response,
        HTTPStatus.OK,
        template_name="pricing.html",
        context_data={
            "form": ANY,
            "estimate": estimate,
            "rates": StandardTicketRates(
                platform_percent=Decimal("3.5"),
                stripe_percent=Decimal("2.9"),
                stripe_fixed=30,
            ),
            "contact_url": "mailto:kontakt@zagrajmy.net",
            "self_serve_spheres_enabled": self_serve,
        },
    )


@pytest.mark.parametrize("enabled", (False, True))
def test_pricing_shows_an_example_without_query_parameters(client, settings, enabled):
    settings.SELF_SERVE_SPHERES_ENABLED = enabled
    response = client.get(reverse("pricing"))

    _assert_pricing(
        response=response,
        estimate=TicketSalesEstimate(
            orders=50, gross=200_000, platform_fee=7_000, stripe_fee=7_300, net=185_700
        ),
        self_serve=enabled,
    )


@pytest.mark.parametrize("price_query", ({}, {"price": "1.99"}))
def test_pricing_requires_a_valid_price_when_submitted(client, price_query):
    response = client.get(
        reverse("pricing"), {"tickets": 1, "per_order": 1} | price_query
    )

    _assert_pricing(response=response, estimate=None, self_serve=False)
    assert "price" in response.context_data["form"].errors
