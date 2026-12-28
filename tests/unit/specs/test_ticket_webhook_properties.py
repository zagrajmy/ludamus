"""Rules of what a payment webhook does to a ticket order.

Each property states one rule `decide_webhook` keeps for every order status
and every event Stripe may deliver about a Checkout Session or a refund.
`HYPOTHESIS_PROFILE=crosshair` solves for a counterexample instead of drawing
random ones.
"""

from datetime import UTC, datetime

from hypothesis import given
from hypothesis import strategies as st

from ludamus.pacts.payment_api import (
    CheckoutEvent,
    CheckoutStage,
    RefundEvent,
    WebhookOutcome,
)
from ludamus.pacts.tickets import ABANDONED_STATUSES, OrderStatus
from ludamus.specs.tickets import (
    ORDER_TRANSITIONS,
    LateRefund,
    LinkMail,
    Moved,
    Unchanged,
    decide_webhook,
)

_NOW = datetime(2026, 6, 4, 12, 0, tzinfo=UTC)
_ON_FILE = "on-file@example.com"

_statuses = st.sampled_from(OrderStatus)
_emails = st.sampled_from(("", "buyer@example.com"))
_checkouts = st.builds(
    CheckoutEvent,
    stage=st.sampled_from(CheckoutStage),
    session_id=st.just("cs_1"),
    paid=st.booleans(),
    payment_intent_id=st.just("pi_1"),
    email=_emails,
)
_refunds = st.builds(
    RefundEvent, payment_intent_id=st.just("pi_1"), fully_refunded=st.booleans()
)
_events = _checkouts | _refunds


def _brings_money(event: CheckoutEvent) -> bool:
    return event.stage is CheckoutStage.ASYNC_SUCCEEDED or (
        event.stage is CheckoutStage.COMPLETED and event.paid
    )


@given(status=_statuses, event=_events)
def test_an_order_moves_only_along_the_transitions(status, event):
    decision = decide_webhook(status, event, buyer_email=_ON_FILE, now=_NOW)

    if isinstance(decision, Moved):
        assert decision.to in ORDER_TRANSITIONS[status]


@given(status=_statuses, event=_events)
def test_an_event_applied_again_moves_nothing(status, event):
    decision = decide_webhook(status, event, buyer_email=_ON_FILE, now=_NOW)

    if isinstance(decision, Moved):
        assert decide_webhook(
            decision.to, event, buyer_email=_ON_FILE, now=_NOW
        ) == Unchanged(outcome=WebhookOutcome.STALE)


@given(status=_statuses, event=_checkouts)
def test_mail_goes_out_once_as_the_order_leaves_checkout_with_tickets_coming(
    status, event
):
    decision = decide_webhook(status, event, buyer_email=_ON_FILE, now=_NOW)

    if isinstance(decision, Moved):
        paid = (status, decision.to) == (OrderStatus.PENDING, OrderStatus.PAID)
        unpaid = (
            (status, decision.to)
            == (OrderStatus.PENDING, OrderStatus.AWAITING_PAYMENT)
        )
        if paid or unpaid:
            assert decision.mail == LinkMail(
                recipient=event.email or _ON_FILE, paid=paid
            )
        else:
            assert decision.mail is None


@given(status=_statuses, event=_checkouts)
def test_money_for_an_order_given_up_on_goes_back_and_only_that(status, event):
    decision = decide_webhook(status, event, buyer_email=_ON_FILE, now=_NOW)

    late = status in ABANDONED_STATUSES and _brings_money(event)
    assert isinstance(decision, LateRefund) is late


@given(status=_statuses, event=_checkouts.filter(_brings_money))
def test_money_for_a_live_order_pays_it(status, event):
    decision = decide_webhook(status, event, buyer_email=_ON_FILE, now=_NOW)

    if status in {OrderStatus.PENDING, OrderStatus.AWAITING_PAYMENT}:
        assert isinstance(decision, Moved)
        assert decision.to is OrderStatus.PAID
        assert decision.changes["paid_at"] == _NOW
        assert decision.changes["stripe_payment_intent_id"] == event.payment_intent_id


@given(status=_statuses, event=_checkouts)
def test_the_buyers_email_is_kept_only_when_checkout_reported_one(status, event):
    decision = decide_webhook(status, event, buyer_email=_ON_FILE, now=_NOW)

    if isinstance(decision, Moved) and decision.mail is not None:
        assert decision.mail.recipient == (event.email or _ON_FILE)
        assert ("email" in decision.changes) is bool(event.email)


@given(status=_statuses, event=_checkouts)
def test_checkout_that_ends_without_money_never_issues_or_mails(status, event):
    decision = decide_webhook(status, event, buyer_email=_ON_FILE, now=_NOW)

    if event.stage in {CheckoutStage.EXPIRED, CheckoutStage.ASYNC_FAILED}:
        assert not isinstance(decision, LateRefund)
        if isinstance(decision, Moved):
            assert not decision.tickets
            assert decision.mail is None


@given(status=_statuses)
def test_expiry_releases_only_an_order_still_in_checkout(status):
    event = CheckoutEvent(
        stage=CheckoutStage.EXPIRED, session_id="cs_1", paid=False, payment_intent_id=""
    )

    decision = decide_webhook(status, event, buyer_email=_ON_FILE, now=_NOW)

    assert isinstance(decision, Moved) is (status is OrderStatus.PENDING)


@given(status=_statuses, event=_refunds)
def test_only_a_full_refund_of_a_paid_order_voids_it(status, event):
    decision = decide_webhook(status, event, buyer_email=_ON_FILE, now=_NOW)

    if event.fully_refunded and status is OrderStatus.PAID:
        assert decision == Moved(to=OrderStatus.REFUNDED, changes={"refunded_at": _NOW})
    elif event.fully_refunded:
        assert decision == Unchanged(outcome=WebhookOutcome.STALE)
    else:
        assert decision == Unchanged(outcome=WebhookOutcome.PARTLY_REFUNDED)


@given(event=_events)
def test_a_refunded_order_never_changes(event):
    decision = decide_webhook(
        OrderStatus.REFUNDED, event, buyer_email=_ON_FILE, now=_NOW
    )

    assert isinstance(decision, Unchanged)
