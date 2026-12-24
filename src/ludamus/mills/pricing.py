from typing import TYPE_CHECKING

from ludamus.specs.tickets import (
    STRIPE_FEE_ESTIMATE_BPS,
    STRIPE_FEE_ESTIMATE_FIXED,
    estimated_stripe_fees,
    platform_fee,
    platform_fee_percent,
)

if TYPE_CHECKING:
    from decimal import Decimal


def stripe_estimate_rate() -> tuple[Decimal, int]:
    return (platform_fee_percent(STRIPE_FEE_ESTIMATE_BPS), STRIPE_FEE_ESTIMATE_FIXED)


def ticket_sales_estimate(
    *, price: int, tickets: int, per_order: int, fee_bps: int
) -> dict[str, int]:
    whole_orders, remainder = divmod(tickets, per_order)
    gross = price * tickets
    orders = whole_orders + bool(remainder) if gross else 0
    fee = 0
    if orders:
        if whole_orders:
            fee += whole_orders * platform_fee(price * per_order, bps=fee_bps)
        if remainder:
            fee += platform_fee(price * remainder, bps=fee_bps)
    stripe = estimated_stripe_fees(gross=gross, orders=orders)
    return {
        "orders": orders,
        "gross": gross,
        "platform_fee": fee,
        "stripe_fee": stripe,
        "net": gross - fee - stripe,
    }
