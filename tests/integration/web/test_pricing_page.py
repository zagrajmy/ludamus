from http import HTTPStatus

import pytest
from django.urls import reverse

from ludamus.pacts.billing import TicketSalesEstimate


def test_pricing_shows_an_example_without_query_parameters(client):
    response = client.get(reverse("pricing"))

    assert response.status_code == HTTPStatus.OK
    assert response.context_data["estimate"] == TicketSalesEstimate(
        orders=50, gross=200_000, platform_fee=7_000, stripe_fee=7_300, net=185_700
    )


@pytest.mark.parametrize("price_query", ({}, {"price": "1.99"}))
def test_pricing_requires_a_valid_price_when_submitted(client, price_query):
    response = client.get(
        reverse("pricing"), {"tickets": 1, "per_order": 1} | price_query
    )

    assert response.status_code == HTTPStatus.OK
    assert response.context_data["estimate"] is None
    assert "price" in response.context_data["form"].errors
