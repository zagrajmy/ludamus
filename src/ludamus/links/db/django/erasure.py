from __future__ import annotations

from collections import Counter

from django.contrib.admin.utils import model_ngettext
from django.db import DEFAULT_DB_ALIAS
from django.db.models import Model, Q, QuerySet
from django.db.models.deletion import Collector

from ludamus.links.db.django.models import ParleyConversationMember, Sphere, User
from ludamus.pacts.erasure import (
    AccountErasureRepositoryProtocol,
    ErasureChatScope,
    ErasureImpactDTO,
    ErasureTargetDTO,
)
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.user import UserType

# Usernames of people who signed in through Auth0 carry its user id after this.
_AUTH0_PREFIX = "auth0|"


def _impact(user: User) -> list[ErasureImpactDTO]:
    collector = Collector(using=DEFAULT_DB_ALIAS, origin=user)
    collector.collect([user])
    counts: Counter[type[Model]] = Counter()
    for model, instances in collector.data.items():
        counts[model] += sum(1 for instance in instances if instance != user)
    for queryset in collector.fast_deletes:
        counts[queryset.model] += queryset.count()
    return sorted(
        (
            ErasureImpactDTO(
                label=str(model_ngettext(QuerySet(model=model), count)), count=count
            )
            for model, count in counts.items()
            if count
        ),
        key=lambda impact: impact.label,
    )


def _sign_in_id(user: User) -> str | None:
    if user.user_type != UserType.ACTIVE or not user.username.startswith(_AUTH0_PREFIX):
        return None
    return user.username.removeprefix(_AUTH0_PREFIX)


class AccountErasureRepository(AccountErasureRepositoryProtocol):
    @staticmethod
    def is_staff(user_id: int) -> bool:
        return User.objects.filter(pk=user_id, is_staff=True, is_active=True).exists()

    @staticmethod
    def find_account(identifier: str) -> int | None:
        if not identifier:
            return None
        matches = list(
            User.objects.filter(
                Q(username=identifier)
                | Q(email__iexact=identifier)
                | Q(slug=identifier)
            ).values_list("pk", flat=True)[:2]
        )
        return matches[0] if len(matches) == 1 else None

    @staticmethod
    def read_target(user_id: int) -> ErasureTargetDTO:
        try:
            user = User.objects.get(pk=user_id)
        except User.DoesNotExist as error:
            raise NotFoundError from error
        return ErasureTargetDTO(
            user_id=user.pk,
            slug=user.slug,
            name=user.name,
            email=user.email,
            date_joined=user.date_joined,
            is_active=user.is_active,
            sign_in_id=_sign_in_id(user),
            impact=_impact(user),
        )

    @staticmethod
    def read_chat_scope(user_id: int) -> ErasureChatScope:
        # NOTE: every sphere, not only those with chat on now: a sphere that
        # switched its chat off still holds messages until they expire.
        return ErasureChatScope(
            sphere_ids=list(Sphere.objects.order_by("pk").values_list("pk", flat=True)),
            conversation_ids=list(
                ParleyConversationMember.objects.filter(user_id=user_id)
                .order_by("conversation_id")
                .values_list("conversation_id", flat=True)
                .distinct()
            ),
        )

    @staticmethod
    def deactivate(user_id: int) -> None:
        User.objects.filter(pk=user_id).update(is_active=False)

    @staticmethod
    def delete(user_id: int) -> None:
        # The person's row before the cascade reaches their participation
        # rows: the seat lock order (docs/agents/architecture.md) takes the
        # User row first.
        if (
            user := User.objects.select_for_update().filter(pk=user_id).first()
        ) is None:
            raise NotFoundError
        user.delete()
