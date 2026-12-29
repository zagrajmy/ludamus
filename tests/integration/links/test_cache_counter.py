from datetime import UTC, datetime, timedelta

import pytest
from django.core.cache import cache
from django.core.management import call_command
from django.test import override_settings
from freezegun import freeze_time

from ludamus.links.cache import DjangoCacheCounter

WINDOW = 60
START = datetime(2026, 1, 1, 12, 0, 0, tzinfo=UTC)
DATABASE_CACHE = {
    "default": {
        "BACKEND": "django.core.cache.backends.db.DatabaseCache",
        "LOCATION": "counter_cache_table",
    }
}


@freeze_time(START)
def test_hits_add_up_within_a_window():
    cache.clear()

    counts = [DjangoCacheCounter.hit("k", window_seconds=WINDOW) for _ in range(3)]

    assert counts == [1, 1 + 1, 1 + 1 + 1]


@freeze_time(START)
def test_a_window_closing_between_add_and_incr_opens_the_next(monkeypatch):
    cache.clear()
    real_add = cache.add
    calls = []

    def add_after_expiry(key, value, timeout):
        calls.append(value)
        return False if len(calls) == 1 else real_add(key, value, timeout)

    monkeypatch.setattr(cache, "add", add_after_expiry)

    assert DjangoCacheCounter.hit("k", window_seconds=WINDOW) == 1
    assert DjangoCacheCounter.hit("k", window_seconds=WINDOW) == 1 + 1


@pytest.mark.parametrize("hits_before", (1, 5))
def test_a_database_cache_window_ends_on_schedule_however_often_it_is_hit(hits_before):
    with override_settings(CACHES=DATABASE_CACHE):
        call_command("createcachetable", verbosity=0)
        with freeze_time(START) as clock:
            for _ in range(hits_before):
                DjangoCacheCounter.hit("k", window_seconds=WINDOW)
                clock.tick(timedelta(seconds=1))

            clock.tick(timedelta(seconds=WINDOW))

            assert DjangoCacheCounter.hit("k", window_seconds=WINDOW) == 1
