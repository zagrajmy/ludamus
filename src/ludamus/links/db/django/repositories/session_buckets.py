from django.db import IntegrityError, transaction

from ludamus.links.db.django.models import SessionBucket
from ludamus.links.db.django.repositories.constraints import violates_constraint
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.session_buckets import (
    DuplicateSessionBucketNameError,
    SessionBucketData,
    SessionBucketDTO,
    SessionBucketRepositoryProtocol,
)

_UNIQUE_NAME_CONSTRAINT = "session_bucket_unique_name_per_event"


class SessionBucketRepository(SessionBucketRepositoryProtocol):
    @staticmethod
    def list_for_event(event_id: int) -> list[SessionBucketDTO]:
        return [
            SessionBucketDTO.model_validate(bucket)
            for bucket in SessionBucket.objects.filter(event_id=event_id)
        ]

    @staticmethod
    def create(event_id: int, data: SessionBucketData) -> SessionBucketDTO:
        try:
            with transaction.atomic():
                bucket = SessionBucket.objects.create(
                    event_id=event_id, **data.model_dump()
                )
        except IntegrityError as exc:
            if violates_constraint(exc, _UNIQUE_NAME_CONSTRAINT):
                raise DuplicateSessionBucketNameError from exc
            raise
        return SessionBucketDTO.model_validate(bucket)

    @staticmethod
    def create_many(event_id: int, buckets: list[SessionBucketData]) -> None:
        SessionBucket.objects.bulk_create(
            SessionBucket(event_id=event_id, **data.model_dump()) for data in buckets
        )

    @staticmethod
    def update(*, event_id: int, pk: int, data: SessionBucketData) -> SessionBucketDTO:
        try:
            with transaction.atomic():
                updated = SessionBucket.objects.filter(event_id=event_id, pk=pk).update(
                    **data.model_dump()
                )
        except IntegrityError as exc:
            if violates_constraint(exc, _UNIQUE_NAME_CONSTRAINT):
                raise DuplicateSessionBucketNameError from exc
            raise
        if not updated:
            raise NotFoundError
        return SessionBucketDTO.model_validate(
            SessionBucket.objects.get(event_id=event_id, pk=pk)
        )

    @staticmethod
    def delete(event_id: int, pk: int) -> None:
        SessionBucket.objects.filter(event_id=event_id, pk=pk).delete()
