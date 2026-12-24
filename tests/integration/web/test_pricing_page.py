from decimal import Decimal
from http import HTTPStatus
from unittest.mock import ANY

import pytest
from django.urls import reverse

from tests.integration.utils import assert_response


@pytest.mark.parametrize(
    ("price", "tickets", "per_order", "amounts"),
    (
        ("20.00", 100, 2, (50, 200_000, 7_000, 7_300, 185_700)),
        ("2.22", 5, 2, (3, 1_110, 40, 122, 948)),
        ("2.00", 1, 1, (1, 200, 7, 36, 157)),
        ("0.00", 5, 2, (0, 0, 0, 0, 0)),
    ),
)
def test_pricing_calculates_from_order_sizes(
    client, price, tickets, per_order, amounts
):
    orders, gross, platform, stripe, net = amounts
    response = client.get(
        reverse("pricing"), {"price": price, "tickets": tickets, "per_order": per_order}
    )

    assert_response(
        response,
        HTTPStatus.OK,
        template_name="pricing.html",
        context_data={
            "form": ANY,
            "estimate": {
                "orders": orders,
                "gross": gross,
                "platform_fee": platform,
                "stripe_fee": stripe,
                "net": net,
            },
            "platform_percent": Decimal("3.5"),
            "stripe_percent": Decimal("2.9"),
            "stripe_fixed": 30,
            "create_url": "",
            "contact_url": "mailto:kontakt@zagrajmy.net",
        },
    )


def test_pricing_rejects_price_below_the_checkout_minimum(client):
    response = client.get(
        reverse("pricing"), {"price": "1.99", "tickets": 1, "per_order": 1}
    )

    assert_response(
        response,
        HTTPStatus.OK,
        template_name="pricing.html",
        context_data={
            "form": ANY,
            "estimate": None,
            "platform_percent": Decimal("3.5"),
            "stripe_percent": Decimal("2.9"),
            "stripe_fixed": 30,
            "create_url": "",
            "contact_url": "mailto:kontakt@zagrajmy.net",
        },
    )
    assert "price" in response.context_data["form"].errors
