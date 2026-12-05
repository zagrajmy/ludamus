from unittest.mock import MagicMock

import pytest

from ludamus.mills.session_buckets import SessionBucketsService
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.session_buckets import (
    BucketColor,
    LastSessionBucketError,
    SessionBucketDTO,
)
from tests.unit.factories import FakeTransaction

EVENT_PK = 42
INBOX_PK = 1
READY_PK = 2
FOREIGN_PK = 99


def _bucket(pk, *, order):
    return SessionBucketDTO(
        pk=pk,
        event_id=EVENT_PK,
        name=f"Bucket {pk}",
        order=order,
        icon="inbox",
        color=BucketColor.INFO,
    )


def _service(buckets):
    repo = MagicMock()
    repo.list_for_event.return_value = buckets
    events = MagicMock()
    service = SessionBucketsService(
        transaction=FakeTransaction(), buckets=repo, events=events
    )
    return service, repo, events


class TestRead:
    def test_returns_the_bucket_of_this_event(self):
        inbox = _bucket(INBOX_PK, order=0)
        service, _repo, _events = _service([inbox, _bucket(READY_PK, order=1)])

        assert service.read(event_pk=EVENT_PK, pk=INBOX_PK) == inbox

    def test_refuses_a_bucket_the_event_does_not_own(self):
        service, _repo, _events = _service([_bucket(INBOX_PK, order=0)])

        with pytest.raises(NotFoundError):
            service.read(event_pk=EVENT_PK, pk=FOREIGN_PK)


class TestDelete:
    def test_deletes_one_of_several_buckets(self):
        service, repo, events = _service(
            [_bucket(INBOX_PK, order=0), _bucket(READY_PK, order=1)]
        )

        service.delete(event_pk=EVENT_PK, pk=INBOX_PK)

        events.lock.assert_called_once_with(EVENT_PK)
        repo.delete.assert_called_once_with(EVENT_PK, INBOX_PK)

    def test_refuses_the_last_bucket_of_an_event(self):
        service, repo, _events = _service([_bucket(INBOX_PK, order=0)])

        with pytest.raises(LastSessionBucketError):
            service.delete(event_pk=EVENT_PK, pk=INBOX_PK)

        repo.delete.assert_not_called()

    def test_refuses_a_bucket_the_event_does_not_own(self):
        service, repo, _events = _service(
            [_bucket(INBOX_PK, order=0), _bucket(READY_PK, order=1)]
        )

        with pytest.raises(NotFoundError):
            service.delete(event_pk=EVENT_PK, pk=FOREIGN_PK)

        repo.delete.assert_not_called()
