"""Staff erasing an account, everywhere it lives, on the person's request."""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from typing import Protocol

from pydantic import BaseModel


class ErasureStep(StrEnum):
    CHAT = "chat"
    ANALYTICS = "analytics"
    SIGN_IN = "sign_in"
    ACCOUNT = "account"


class ErasureOutcome(StrEnum):
    ERASED = "erased"
    # The service is off in this deployment, or never held this person.
    NOT_USED = "not_used"
    NEVER_SIGNED_IN = "never_signed_in"
    FAILED = "failed"


class ErasureFailure(StrEnum):
    # The service is on, but the keys erasure needs are not in the settings.
    NOT_CONFIGURED = "not_configured"
    REFUSED = "refused"
    UNREACHABLE = "unreachable"


class ErasureErrorCode(StrEnum):
    UNKNOWN_ACCOUNT = "unknown_account"
    OWN_ACCOUNT = "own_account"


class AccountErasureError(Exception):
    def __init__(self, code: ErasureErrorCode) -> None:
        super().__init__(code)
        self.code = code


class ExternalErasureError(Exception):
    def __init__(self, failure: ErasureFailure, status: int | None = None) -> None:
        super().__init__(failure, status)
        self.failure = failure
        self.status = status


class ErasureImpactDTO(BaseModel):
    """How many rows of one kind go with the account."""

    label: str
    count: int


class ErasureTargetDTO(BaseModel):
    user_id: int
    slug: str
    name: str
    email: str
    date_joined: datetime
    is_active: bool
    sign_in_id: str | None
    impact: list[ErasureImpactDTO]


class ErasureChatScope(BaseModel):
    sphere_ids: list[int]
    conversation_ids: list[int]


class ErasureStepResult(BaseModel):
    step: ErasureStep
    outcome: ErasureOutcome
    failure: ErasureFailure | None = None
    status: int | None = None


class ErasureReportDTO(BaseModel):
    name: str
    steps: list[ErasureStepResult]

    @property
    def account_erased(self) -> bool:
        return any(
            step.step == ErasureStep.ACCOUNT and step.outcome == ErasureOutcome.ERASED
            for step in self.steps
        )


class AccountErasureRepositoryProtocol(Protocol):
    @staticmethod
    def is_staff(user_id: int) -> bool: ...

    @staticmethod
    def find_account(identifier: str) -> int | None: ...

    @staticmethod
    def read_target(user_id: int) -> ErasureTargetDTO: ...

    @staticmethod
    def read_chat_scope(user_id: int) -> ErasureChatScope: ...

    @staticmethod
    def deactivate(user_id: int) -> None: ...

    @staticmethod
    def delete(user_id: int) -> None: ...


class ChatErasureProtocol(Protocol):
    def erase(self, token: str, /) -> ErasureOutcome: ...


class AnalyticsErasureProtocol(Protocol):
    def erase(self, user_id: int, /) -> ErasureOutcome: ...


class SignInErasureProtocol(Protocol):
    def erase(self, sign_in_id: str, /) -> ErasureOutcome: ...


class AccountErasureServiceProtocol(Protocol):
    def ensure_staff(self, *, actor_id: int) -> None: ...

    def preview(self, *, actor_id: int, identifier: str) -> ErasureTargetDTO: ...

    def erase(self, *, actor_id: int, slug: str, now: datetime) -> ErasureReportDTO: ...
