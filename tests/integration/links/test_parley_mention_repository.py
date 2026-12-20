from datetime import UTC, datetime, timedelta

from ludamus.links.db.django.models import ParleyMentionMail
from ludamus.links.db.django.parley_mentions import ParleyMentionRepository
from tests.integration.conftest import UserFactory

NOW = datetime(2026, 5, 1, 12, tzinfo=UTC)
HOUR = timedelta(hours=1)


def _stamp(user):
    return ParleyMentionMail.objects.get(user=user).last_sent_at


def test_a_slot_is_reserved_once_per_interval():
    user = UserFactory()

    first = ParleyMentionRepository.reserve_send(user_id=user.pk, at=NOW, interval=HOUR)
    again = ParleyMentionRepository.reserve_send(user_id=user.pk, at=NOW, interval=HOUR)
    later = ParleyMentionRepository.reserve_send(
        user_id=user.pk, at=NOW + HOUR, interval=HOUR
    )

    assert (first, again, later) == (True, False, True)
    assert _stamp(user) == NOW + HOUR


def test_a_released_slot_goes_back_to_the_stamp_before_it():
    user = UserFactory()
    ParleyMentionMail.objects.create(user=user, last_sent_at=NOW - 2 * HOUR)
    ParleyMentionRepository.reserve_send(user_id=user.pk, at=NOW, interval=HOUR)

    ParleyMentionRepository.release_send(
        user_id=user.pk, at=NOW, previous=NOW - 2 * HOUR
    )

    assert _stamp(user) == NOW - 2 * HOUR


def test_a_release_leaves_a_later_reservation_alone():
    user = UserFactory()
    ParleyMentionRepository.reserve_send(user_id=user.pk, at=NOW + HOUR, interval=HOUR)

    ParleyMentionRepository.release_send(user_id=user.pk, at=NOW, previous=None)

    assert _stamp(user) == NOW + HOUR
