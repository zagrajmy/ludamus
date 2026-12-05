from importlib import import_module

import pytest
from django.apps import apps

from ludamus.links.db.django.models import SessionBucket
from tests.integration.conftest import EventFactory

seed_default_buckets = import_module(
    "ludamus.links.db.django.migrations.0211_session_bucket"
).seed_default_buckets

DEFAULT_BUCKETS = [
    ("Oczekujące", 0, "inbox", "warning"),
    ("Rezerwa", 1, "pause-circle", "info"),
    ("Odrzucone", 2, "x-circle", "danger"),
    ("Zaakceptowane", 3, "check-circle", "success"),
]


def _buckets_of(event):
    return list(
        SessionBucket.objects.filter(event=event).values_list(
            "name", "order", "icon", "color"
        )
    )


@pytest.mark.django_db
class TestSeedDefaultBuckets:
    def test_every_existing_event_gets_the_four_buckets_in_workflow_order(self):
        first = EventFactory.create()
        second = EventFactory.create()

        seed_default_buckets(apps, None)

        assert _buckets_of(first) == DEFAULT_BUCKETS
        assert _buckets_of(second) == DEFAULT_BUCKETS

    def test_seeds_nothing_without_events(self):
        seed_default_buckets(apps, None)

        assert not SessionBucket.objects.exists()
