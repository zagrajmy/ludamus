import logging
from unittest.mock import MagicMock

import pytest

from ludamus.mills.session_buckets import SessionBucketsService
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.session_buckets import (
    BucketColor,
    BucketRole,
    LastSessionBucketError,
    SessionBucketData,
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


class TestListBuckets:
    def test_names_the_first_and_the_last_bucket(self):
        service, _repo, _events = _service(
            [
                _bucket(INBOX_PK, order=0),
                _bucket(3, order=1),
                _bucket(READY_PK, order=2),
            ]
        )

        roles = [bucket.role for bucket in service.list_buckets(EVENT_PK)]

        assert roles == [BucketRole.RECEIVES_NEW, None, BucketRole.READY_TO_PLAN]

    def test_a_lone_bucket_is_both_ends(self):
        service, _repo, _events = _service([_bucket(INBOX_PK, order=0)])

        roles = [bucket.role for bucket in service.list_buckets(EVENT_PK)]

        assert roles == [BucketRole.RECEIVES_NEW_AND_READY_TO_PLAN]


class TestUndeletablePks:
    def test_names_the_last_bucket_of_an_event(self):
        service, _repo, _events = _service([_bucket(INBOX_PK, order=0)])

        assert service.undeletable_pks(EVENT_PK) == frozenset({INBOX_PK})

    def test_names_none_of_several_buckets(self):
        service, _repo, _events = _service(
            [_bucket(INBOX_PK, order=0), _bucket(READY_PK, order=1)]
        )

        assert service.undeletable_pks(EVENT_PK) == frozenset()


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


class TestWritesAreLogged:
    def test_create_logs_the_new_bucket_and_its_event(self, caplog):
        service, repo, _events = _service([])
        repo.create.return_value = _bucket(READY_PK, order=1)
        data = SessionBucketData(name="Ready", order=1, color=BucketColor.SUCCESS)

        with caplog.at_level(logging.INFO):
            service.create(EVENT_PK, data)

        assert (
            f"Created session bucket {READY_PK} in event {EVENT_PK}" in caplog.messages
        )

    def test_update_logs_the_bucket_and_its_event(self, caplog):
        service, repo, _events = _service([])
        repo.update.return_value = _bucket(INBOX_PK, order=0)
        data = SessionBucketData(name="Inbox", order=0, color=BucketColor.INFO)

        with caplog.at_level(logging.INFO):
            service.update(event_pk=EVENT_PK, pk=INBOX_PK, data=data)

        assert (
            f"Updated session bucket {INBOX_PK} in event {EVENT_PK}" in caplog.messages
        )
