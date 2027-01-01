from datetime import UTC, datetime

import pytest

from ludamus.links.db.django.printables import PrintablesReminderRepository
from ludamus.links.db.django.sphere_subscriptions import SphereSubscriptionRepository
from tests.integration.conftest import EventFactory


@pytest.mark.parametrize(
    ("claim", "stamp"),
    (
        (SphereSubscriptionRepository.claim_announcement, "subscribers_announced_at"),
        (PrintablesReminderRepository.claim_reminder, "printables_reminder_sent_at"),
    ),
)
def test_only_the_first_sweep_claims_an_event(claim, stamp):
    event = EventFactory(**{stamp: None})
    first = datetime(2026, 5, 30, 9, 0, tzinfo=UTC)
    second = datetime(2026, 5, 30, 9, 1, tzinfo=UTC)

    assert claim(event.pk, at=first)
    assert not claim(event.pk, at=second)

    event.refresh_from_db()
    assert getattr(event, stamp) == first
