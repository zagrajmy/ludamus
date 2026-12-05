from __future__ import annotations

import logging
from typing import TYPE_CHECKING

from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.session_buckets import (
    LastSessionBucketError,
    SessionBucketsServiceProtocol,
)

if TYPE_CHECKING:
    from ludamus.pacts.event import EventRepositoryProtocol
    from ludamus.pacts.services import TransactionProtocol
    from ludamus.pacts.session_buckets import (
        SessionBucketData,
        SessionBucketDTO,
        SessionBucketRepositoryProtocol,
    )


logger = logging.getLogger(__name__)


class SessionBucketsService(SessionBucketsServiceProtocol):
    def __init__(
        self,
        *,
        transaction: TransactionProtocol,
        buckets: SessionBucketRepositoryProtocol,
        events: EventRepositoryProtocol,
    ) -> None:
        self._transaction = transaction
        self._buckets = buckets
        self._events = events

    def list_buckets(self, event_pk: int) -> list[SessionBucketDTO]:
        return self._buckets.list_for_event(event_pk)

    def read(self, *, event_pk: int, pk: int) -> SessionBucketDTO:
        for bucket in self._buckets.list_for_event(event_pk):
            if bucket.pk == pk:
                return bucket
        raise NotFoundError

    def create(self, event_pk: int, data: SessionBucketData) -> SessionBucketDTO:
        bucket = self._buckets.create(event_pk, data)
        logger.info("Created session bucket %s in event %s", bucket.pk, event_pk)
        return bucket

    def update(
        self, *, event_pk: int, pk: int, data: SessionBucketData
    ) -> SessionBucketDTO:
        bucket = self._buckets.update(event_id=event_pk, pk=pk, data=data)
        logger.info("Updated session bucket %s in event %s", pk, event_pk)
        return bucket

    def delete(self, *, event_pk: int, pk: int) -> None:
        with self._transaction.atomic():
            # SAFETY: without the event lock two requests could each delete
            # one of the last two buckets and leave the event with none.
            self._events.lock(event_pk)
            buckets = self._buckets.list_for_event(event_pk)
            if pk not in {bucket.pk for bucket in buckets}:
                raise NotFoundError
            if len(buckets) == 1:
                raise LastSessionBucketError
            self._buckets.delete(event_pk, pk)
            logger.info("Deleted session bucket %s from event %s", pk, event_pk)
