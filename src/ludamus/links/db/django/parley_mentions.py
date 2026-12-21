from __future__ import annotations

from typing import TYPE_CHECKING

from django.db.models import Q

from ludamus.links.db.django.models import ParleyMentionMail, User
from ludamus.pacts.parley_mentions import (
    ParleyMentionRecipientDTO,
    ParleyMentionRepositoryProtocol,
)
from ludamus.pacts.user import UserType

if TYPE_CHECKING:
    from datetime import datetime, timedelta


class ParleyMentionRepository(ParleyMentionRepositoryProtocol):
    @staticmethod
    def read_recipient(user_id: int) -> ParleyMentionRecipientDTO | None:
        user = (
            User.objects.filter(pk=user_id)
            .only("is_active", "user_type", "email", "email_verified")
            .first()
        )
        if user is None:
            return None
        mail = ParleyMentionMail.objects.filter(user_id=user_id).first()
        return ParleyMentionRecipientDTO(
            active=user.is_active and user.user_type == UserType.ACTIVE,
            mailable=bool(user.email) and user.email_verified,
            enabled=mail is None or mail.enabled,
            last_sent_at=None if mail is None else mail.last_sent_at,
        )

    @staticmethod
    def read_names(user_ids: set[int]) -> dict[int, str]:
        return {
            user.pk: user.get_full_name()
            for user in User.objects.filter(pk__in=user_ids).only("name", "email")
        }

    # NOTE: one conditional UPDATE, or the insert of the first row, moves the
    # stamp; of two calls at once only one finds the slot free.
    @staticmethod
    def reserve_send(*, user_id: int, at: datetime, interval: timedelta) -> bool:
        free = Q(last_sent_at__isnull=True) | Q(last_sent_at__lte=at - interval)
        if ParleyMentionMail.objects.filter(free, user_id=user_id).update(
            last_sent_at=at
        ):
            return True
        _, created = ParleyMentionMail.objects.get_or_create(
            user_id=user_id, defaults={"last_sent_at": at}
        )
        return created

    # NOTE: only the reservation made at `at` is undone; a later one stays.
    @staticmethod
    def release_send(*, user_id: int, at: datetime, previous: datetime | None) -> None:
        ParleyMentionMail.objects.filter(user_id=user_id, last_sent_at=at).update(
            last_sent_at=previous
        )

    @staticmethod
    def read_enabled(user_id: int) -> bool:
        return not ParleyMentionMail.objects.filter(
            user_id=user_id, enabled=False
        ).exists()

    @staticmethod
    def set_enabled(*, user_id: int, enabled: bool) -> None:
        ParleyMentionMail.objects.update_or_create(
            user_id=user_id, defaults={"enabled": enabled}
        )
