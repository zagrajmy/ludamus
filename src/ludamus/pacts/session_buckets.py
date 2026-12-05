from enum import StrEnum
from typing import Protocol

from pydantic import BaseModel, ConfigDict, Field


class BucketColor(StrEnum):
    # Semantic tokens the panel already pairs for both themes; a gate maps
    # each one to its classes.
    WARNING = "warning"
    INFO = "info"
    DANGER = "danger"
    SUCCESS = "success"
    NEUTRAL = "neutral"
    PRIMARY = "primary"


class DuplicateSessionBucketNameError(Exception):
    pass


class LastSessionBucketError(Exception):
    pass


class SessionBucketData(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    order: int = Field(ge=0)
    icon: str = Field(default="", max_length=50)
    color: BucketColor


class SessionBucketDTO(SessionBucketData):
    model_config = ConfigDict(from_attributes=True)

    pk: int
    event_id: int


class SessionBucketRepositoryProtocol(Protocol):
    # Ordered by `order`, then `name`: the first bucket receives new sessions,
    # the last one holds the sessions that may go on the timetable.
    @staticmethod
    def list_for_event(event_id: int) -> list[SessionBucketDTO]: ...
    @staticmethod
    def create(event_id: int, data: SessionBucketData) -> SessionBucketDTO: ...
    @staticmethod
    def create_many(event_id: int, buckets: list[SessionBucketData]) -> None: ...
    @staticmethod
    def update(
        *, event_id: int, pk: int, data: SessionBucketData
    ) -> SessionBucketDTO: ...
    @staticmethod
    def delete(event_id: int, pk: int) -> None: ...


class SessionBucketsServiceProtocol(Protocol):
    def list_buckets(self, event_pk: int) -> list[SessionBucketDTO]: ...
    def read(self, *, event_pk: int, pk: int) -> SessionBucketDTO: ...
    def create(self, event_pk: int, data: SessionBucketData) -> SessionBucketDTO: ...
    def update(
        self, *, event_pk: int, pk: int, data: SessionBucketData
    ) -> SessionBucketDTO: ...
    def delete(self, *, event_pk: int, pk: int) -> None: ...
