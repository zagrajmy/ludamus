from __future__ import annotations

import logging
from typing import TYPE_CHECKING

from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.session_buckets import (
    BucketRole,
    LastSessionBucketError,
    RankedSessionBucketDTO,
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


def _role(*, first: bool, last: bool) -> BucketRole | None:
    if first and last:
        return BucketRole.RECEIVES_NEW_AND_READY_TO_PLAN
    if first:
        return BucketRole.RECEIVES_NEW
    if last:
        return BucketRole.READY_TO_PLAN
    return None


def _undeletable_pks(buckets: list[SessionBucketDTO]) -> frozenset[int]:
    # An event keeps at least one bucket.
    return (
        frozenset(bucket.pk for bucket in buckets) if len(buckets) == 1 else frozenset()
    )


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

    def list_buckets(self, event_pk: int) -> list[RankedSessionBucketDTO]:
        buckets = self._buckets.list_for_event(event_pk)
        last = len(buckets) - 1
        return [
            RankedSessionBucketDTO(
                pk=bucket.pk,
                event_id=bucket.event_id,
                name=bucket.name,
                order=bucket.order,
                icon=bucket.icon,
                color=bucket.color,
                role=_role(first=position == 0, last=position == last),
            )
            for position, bucket in enumerate(buckets)
        ]

    def undeletable_pks(self, event_pk: int) -> frozenset[int]:
        """Buckets `delete` would refuse, so the list can say so up front.

        Returns:
            The pk of the event's bucket when it is the only one.
        """
        return _undeletable_pks(self._buckets.list_for_event(event_pk))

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
            if pk in _undeletable_pks(buckets):
                raise LastSessionBucketError
            self._buckets.delete(event_pk, pk)
            logger.info("Deleted session bucket %s from event %s", pk, event_pk)
