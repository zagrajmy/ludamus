import pytest

from ludamus.links.db.django.models import SessionBucket
from ludamus.links.db.django.repositories import SessionBucketRepository
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.session_buckets import (
    BucketColor,
    DuplicateSessionBucketNameError,
    SessionBucketData,
)
from tests.integration.conftest import EventFactory


def _data(name, *, order=0):
    return SessionBucketData(
        name=name, order=order, icon="inbox", color=BucketColor.INFO
    )


def _names(event):
    return [bucket.name for bucket in SessionBucketRepository.list_for_event(event.pk)]


@pytest.mark.django_db
class TestSessionBucketRepository:
    def test_lists_an_events_buckets_by_order_then_name(self):
        event = EventFactory.create()
        SessionBucketRepository.create_many(
            event.pk, [_data("Ready", order=2), _data("Zeta"), _data("Alpha")]
        )
        SessionBucketRepository.create(EventFactory.create().pk, _data("Foreign"))

        assert _names(event) == ["Alpha", "Zeta", "Ready"]

    def test_create_reports_a_name_another_bucket_holds_in_any_case(self):
        event = EventFactory.create()
        SessionBucketRepository.create(event.pk, _data("Inbox"))

        with pytest.raises(DuplicateSessionBucketNameError):
            SessionBucketRepository.create(event.pk, _data("inbox"))

        assert _names(event) == ["Inbox"]

    def test_create_allows_the_same_name_in_another_event(self):
        SessionBucketRepository.create(EventFactory.create().pk, _data("Inbox"))
        other_event = EventFactory.create()

        SessionBucketRepository.create(other_event.pk, _data("Inbox"))

        assert _names(other_event) == ["Inbox"]

    def test_update_changes_name_colour_and_order(self):
        event = EventFactory.create()
        bucket = SessionBucketRepository.create(event.pk, _data("Inbox"))
        new_order = 5

        updated = SessionBucketRepository.update(
            event_id=event.pk,
            pk=bucket.pk,
            data=SessionBucketData(
                name="Triage", order=new_order, icon="", color=BucketColor.DANGER
            ),
        )

        assert (updated.name, updated.order, updated.icon, updated.color) == (
            "Triage",
            new_order,
            "",
            BucketColor.DANGER,
        )

    def test_update_reports_a_name_another_bucket_holds(self):
        event = EventFactory.create()
        SessionBucketRepository.create(event.pk, _data("Inbox"))
        bucket = SessionBucketRepository.create(event.pk, _data("Ready", order=1))

        with pytest.raises(DuplicateSessionBucketNameError):
            SessionBucketRepository.update(
                event_id=event.pk, pk=bucket.pk, data=_data("INBOX", order=1)
            )

        assert _names(event) == ["Inbox", "Ready"]

    def test_update_refuses_a_bucket_of_another_event(self):
        event = EventFactory.create()
        foreign = SessionBucketRepository.create(
            EventFactory.create().pk, _data("Foreign")
        )

        with pytest.raises(NotFoundError):
            SessionBucketRepository.update(
                event_id=event.pk, pk=foreign.pk, data=_data("Taken over")
            )

        assert SessionBucket.objects.get(pk=foreign.pk).name == "Foreign"

    def test_delete_leaves_a_bucket_of_another_event(self):
        event = EventFactory.create()
        foreign = SessionBucketRepository.create(
            EventFactory.create().pk, _data("Foreign")
        )

        SessionBucketRepository.delete(event.pk, foreign.pk)

        assert SessionBucket.objects.filter(pk=foreign.pk).exists()
