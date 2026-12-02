"""Erase an account in Django and in every outside service that knows it.

Each outside service is asked even when another fails, so one run does as
much as it can. The account row goes last, and only once every service is
done: the row is what a retry finds the leftover data by.
"""

from __future__ import annotations

import logging
from secrets import token_urlsafe
from typing import TYPE_CHECKING

from ludamus.pacts.erasure import (
    AccountErasureError,
    ErasureErrorCode,
    ErasureOutcome,
    ErasureReportDTO,
    ErasureStep,
    ErasureStepResult,
    ExternalErasureError,
)
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.parley import ParleyErasureClaims

if TYPE_CHECKING:
    from collections.abc import Callable
    from datetime import datetime

    from ludamus.pacts.erasure import (
        AccountErasureRepositoryProtocol,
        AnalyticsErasureProtocol,
        ChatErasureProtocol,
        ErasureChatScope,
        ErasureTargetDTO,
        SignInErasureProtocol,
    )
    from ludamus.pacts.parley import (
        ParleyOwnedChatProtocol,
        ParleyRevocationServiceProtocol,
        ParleySignerProtocol,
    )
    from ludamus.pacts.services import TransactionProtocol

logger = logging.getLogger(__name__)

# The Worker answers within seconds; a token that outlives the request is
# only something to replay.
_CHAT_TOKEN_LIFETIME_SECONDS = 300


class AccountErasureService:
    def __init__(
        self,
        *,
        transaction: TransactionProtocol,
        repository: AccountErasureRepositoryProtocol,
        revocations: ParleyRevocationServiceProtocol,
        signer: ParleySignerProtocol,
        chat: ChatErasureProtocol,
        analytics: AnalyticsErasureProtocol,
        sign_in: SignInErasureProtocol,
        owned_chats: list[ParleyOwnedChatProtocol],
    ) -> None:
        self._transaction = transaction
        self._repository = repository
        self._revocations = revocations
        self._signer = signer
        self._chat = chat
        self._analytics = analytics
        self._sign_in = sign_in
        self._owned_chats = owned_chats

    def ensure_staff(self, *, actor_id: int) -> None:
        if not self._repository.is_staff(actor_id):
            raise NotFoundError

    def preview(self, *, actor_id: int, identifier: str) -> ErasureTargetDTO:
        return self._repository.read_target(
            self._target_id(actor_id=actor_id, identifier=identifier)
        )

    def erase(self, *, actor_id: int, slug: str, now: datetime) -> ErasureReportDTO:
        user_id = self._target_id(actor_id=actor_id, identifier=slug)
        target = self._repository.read_target(user_id)
        scope = self._repository.read_chat_scope(user_id)
        with self._transaction.atomic():
            self._repository.deactivate(user_id)
            self._revocations.revoke_user(user_id=user_id)
        sign_in_id = target.sign_in_id
        steps = [
            self._run(
                ErasureStep.CHAT,
                lambda: self._chat.erase(
                    self._chat_token(user_id=user_id, scope=scope, now=now)
                ),
            ),
            self._run(ErasureStep.ANALYTICS, lambda: self._analytics.erase(user_id)),
            (
                self._run(ErasureStep.SIGN_IN, lambda: self._sign_in.erase(sign_in_id))
                if sign_in_id is not None
                else ErasureStepResult(
                    step=ErasureStep.SIGN_IN, outcome=ErasureOutcome.NEVER_SIGNED_IN
                )
            ),
        ]
        if any(step.outcome == ErasureOutcome.FAILED for step in steps):
            outcome = ErasureOutcome.FAILED
        else:
            self._delete(user_id)
            outcome = ErasureOutcome.ERASED
        steps.append(ErasureStepResult(step=ErasureStep.ACCOUNT, outcome=outcome))
        logger.info(
            "account erasure: user=%s actor=%s %s",
            user_id,
            actor_id,
            " ".join(f"{step.step}={step.outcome}" for step in steps),
        )
        return ErasureReportDTO(name=target.name, steps=steps)

    def _delete(self, user_id: int) -> None:
        # A party's or encounter's chat lists its people; read whose chats
        # hang on this person before their memberships go with them.
        held = [(chats, chats.owners_of(user_id)) for chats in self._owned_chats]
        with self._transaction.atomic():
            self._repository.delete(user_id)
        for chats, owner_ids in held:
            for owner_id in owner_ids:
                chats.sync(owner_id)

    def _target_id(self, *, actor_id: int, identifier: str) -> int:
        self.ensure_staff(actor_id=actor_id)
        if (user_id := self._repository.find_account(identifier.strip())) is None:
            raise AccountErasureError(ErasureErrorCode.UNKNOWN_ACCOUNT)
        if user_id == actor_id:
            raise AccountErasureError(ErasureErrorCode.OWN_ACCOUNT)
        return user_id

    @staticmethod
    def _run(
        step: ErasureStep, erase: Callable[[], ErasureOutcome]
    ) -> ErasureStepResult:
        try:
            return ErasureStepResult(step=step, outcome=erase())
        except ExternalErasureError as error:
            logger.warning(
                "account erasure step failed: step=%s failure=%s status=%s",
                step,
                error.failure,
                error.status,
            )
            return ErasureStepResult(
                step=step,
                outcome=ErasureOutcome.FAILED,
                failure=error.failure,
                status=error.status,
            )

    def _chat_token(
        self, *, user_id: int, scope: ErasureChatScope, now: datetime
    ) -> str:
        issued_at = int(now.timestamp())
        return self._signer.sign(
            ParleyErasureClaims(
                iss="ludamus",
                aud="parley-erasure",
                sub=str(user_id),
                spheres=[str(pk) for pk in scope.sphere_ids],
                conversations=[str(pk) for pk in scope.conversation_ids],
                iat=issued_at,
                exp=issued_at + _CHAT_TOKEN_LIFETIME_SECONDS,
                jti=token_urlsafe(18),
            )
        )
