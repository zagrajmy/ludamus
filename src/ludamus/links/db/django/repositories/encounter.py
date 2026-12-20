from datetime import UTC, datetime

from django.db.models import Count, Exists, OuterRef, Q, QuerySet, Subquery, Sum
from django.db.models.functions import Coalesce, Now

from ludamus.links.db.django.models import (
    Encounter,
    EncounterInvitee,
    EncounterInviteMailing,
    EncounterRSVP,
    User,
)
from ludamus.links.db.django.repositories.storage import (
    save_replacing_files,
    with_original_names,
)
from ludamus.links.db.django.users import accounts_at
from ludamus.pacts.encounter import (
    EncounterData,
    EncounterDTO,
    EncounterInviteeDTO,
    EncounterInviteeRepositoryProtocol,
    EncounterRepositoryProtocol,
    EncounterRSVPDTO,
    EncounterRSVPRepositoryProtocol,
    InviteeStatus,
)
from ludamus.pacts.errors import NotFoundError


class EncounterRepository(EncounterRepositoryProtocol):
    @staticmethod
    def create(data: EncounterData) -> EncounterDTO:
        encounter = Encounter.objects.create(**with_original_names(Encounter, data))
        return EncounterDTO.model_validate(encounter)

    @staticmethod
    def exists_for_sphere(sphere_id: int) -> bool:
        return Encounter.objects.filter(sphere_id=sphere_id).exists()

    # Both reads take the sphere: share codes and pks are globally unique, so
    # without it a route served under one sphere could reach another's
    # encounter and sidestep that sphere's encounters page being disabled.
    @staticmethod
    def read(pk: int, sphere_id: int) -> EncounterDTO:
        try:
            encounter = Encounter.objects.get(pk=pk, sphere_id=sphere_id)
        except Encounter.DoesNotExist as exception:
            raise NotFoundError from exception
        return EncounterDTO.model_validate(encounter)

    @staticmethod
    def read_by_share_code(share_code: str, sphere_id: int) -> EncounterDTO:
        try:
            encounter = Encounter.objects.get(
                share_code=share_code, sphere_id=sphere_id
            )
        except Encounter.DoesNotExist as exception:
            raise NotFoundError from exception
        return EncounterDTO.model_validate(encounter)

    # NOTE: sphere-free on purpose, for calendar replies arriving by mail; the
    # caller must first prove the reply answers an invite we sent.
    @staticmethod
    def read_by_share_code_in_any_sphere(share_code: str) -> EncounterDTO:
        try:
            encounter = Encounter.objects.get(share_code=share_code)
        except Encounter.DoesNotExist as exception:
            raise NotFoundError from exception
        return EncounterDTO.model_validate(encounter)

    # NOTE: by pk alone; the caller has already read the encounter through a
    # scoped lookup and holds the lock for the rest of its transaction.
    @staticmethod
    def lock(pk: int) -> EncounterDTO:
        try:
            encounter = Encounter.objects.select_for_update(of=("self",)).get(pk=pk)
        except Encounter.DoesNotExist as exception:
            raise NotFoundError from exception
        return EncounterDTO.model_validate(encounter)

    # What a given visitor may see of a sphere's encounters: the listed ones,
    # plus the ones they organise or hold an RSVP to. An anonymous visitor has
    # neither, so they see the listed ones alone.
    @staticmethod
    def _visible(sphere_id: int, user_id: int | None) -> QuerySet[Encounter]:
        visible = Q(is_public=True)
        if user_id is not None:
            visible |= Q(creator_id=user_id) | Q(rsvps__user_id=user_id)
        return Encounter.objects.filter(visible, sphere_id=sphere_id).distinct()

    # "Past" means ended, matching how the events feed splits its own items —
    # the two sit in one grid. An encounter with no end time ends when it
    # starts, since nothing says how long it runs.
    @staticmethod
    def _ended() -> Q:
        now = datetime.now(tz=UTC)
        return Q(end_time__lt=now) | Q(end_time__isnull=True, start_time__lt=now)

    @staticmethod
    def list_visible_upcoming(
        sphere_id: int, user_id: int | None, *, limit: int | None = None
    ) -> list[EncounterDTO]:
        encounters = (
            EncounterRepository._visible(sphere_id, user_id)
            .exclude(EncounterRepository._ended())
            .order_by("start_time")[:limit]
        )
        return [EncounterDTO.model_validate(e) for e in encounters]

    @staticmethod
    def list_visible_past(
        sphere_id: int, user_id: int | None, *, limit: int
    ) -> list[EncounterDTO]:
        encounters = (
            EncounterRepository._visible(sphere_id, user_id)
            .filter(EncounterRepository._ended())
            .order_by("-start_time")[:limit]
        )
        return [EncounterDTO.model_validate(e) for e in encounters]

    @staticmethod
    def list_by_creator(
        sphere_id: int, creator_id: int, *, limit: int
    ) -> list[EncounterDTO]:
        encounters = Encounter.objects.filter(
            sphere_id=sphere_id, creator_id=creator_id
        ).order_by("-start_time")[:limit]
        return [EncounterDTO.model_validate(e) for e in encounters]

    @staticmethod
    def update(pk: int, data: EncounterData) -> None:
        encounter = Encounter.objects.get(pk=pk)
        save_replacing_files(encounter, data)

    @staticmethod
    def delete(pk: int) -> None:
        Encounter.objects.filter(pk=pk).delete()


class EncounterRSVPRepository(EncounterRSVPRepositoryProtocol):
    @staticmethod
    def create(encounter_id: int, user_id: int) -> EncounterRSVPDTO:
        rsvp = EncounterRSVP.objects.create(encounter_id=encounter_id, user_id=user_id)
        return EncounterRSVPDTO.model_validate(rsvp)

    @staticmethod
    def list_by_encounter(encounter_id: int) -> list[EncounterRSVPDTO]:
        rsvps = EncounterRSVP.objects.filter(encounter_id=encounter_id).order_by(
            "creation_time"
        )
        return [EncounterRSVPDTO.model_validate(r) for r in rsvps]

    @staticmethod
    def count_by_encounter(encounter_id: int) -> int:
        return EncounterRSVP.objects.filter(encounter_id=encounter_id).count()

    @staticmethod
    def count_by_encounters(encounter_ids: list[int]) -> dict[int, int]:
        rows = (
            EncounterRSVP.objects.filter(encounter_id__in=encounter_ids)
            .values("encounter_id")
            .annotate(total=Count("pk"))
        )
        return {row["encounter_id"]: row["total"] for row in rows}

    @staticmethod
    def user_has_rsvpd(encounter_id: int, user_id: int) -> bool:
        return EncounterRSVP.objects.filter(
            encounter_id=encounter_id, user_id=user_id
        ).exists()

    @staticmethod
    def delete_by_user(encounter_id: int, user_id: int) -> None:
        EncounterRSVP.objects.filter(
            encounter_id=encounter_id, user_id=user_id
        ).delete()


def _active_account() -> QuerySet[User]:
    return accounts_at(OuterRef("email"))


class EncounterInviteeRepository(EncounterInviteeRepositoryProtocol):
    @staticmethod
    def list_by_encounter(encounter_id: int) -> list[EncounterInviteeDTO]:
        rows = (
            EncounterInvitee.objects.filter(encounter_id=encounter_id)
            .exclude(status=InviteeStatus.REMOVED)
            .annotate(user_id=Subquery(_active_account().values("pk")[:1]))
            .order_by("creation_time", "pk")
        )
        return [EncounterInviteeDTO.model_validate(row) for row in rows]

    @staticmethod
    def add(*, encounter_id: int, emails: list[str], creator_id: int) -> None:
        # NOTE: a fresh creation_time, so the daily cap counts the address
        # from today rather than from when it was first invited.
        EncounterInvitee.objects.filter(
            encounter_id=encounter_id, email__in=emails, status=InviteeStatus.REMOVED
        ).update(status=InviteeStatus.INVITED, creation_time=Now())
        EncounterInvitee.objects.bulk_create(
            [
                EncounterInvitee(
                    encounter_id=encounter_id, email=email, creator_id=creator_id
                )
                for email in emails
            ],
            ignore_conflicts=True,
        )

    @staticmethod
    def remove(encounter_id: int, emails: list[str]) -> None:
        EncounterInvitee.objects.filter(
            encounter_id=encounter_id, email__in=emails
        ).exclude(status=InviteeStatus.DECLINED).update(status=InviteeStatus.REMOVED)

    @staticmethod
    def set_status(*, encounter_id: int, email: str, status: InviteeStatus) -> bool:
        updated = (
            EncounterInvitee.objects.filter(
                encounter_id=encounter_id, email__iexact=email
            )
            .exclude(status=InviteeStatus.REMOVED)
            .update(status=status)
        )
        return updated > 0

    @staticmethod
    def read_status(encounter_id: int, email: str) -> InviteeStatus | None:
        status = (
            EncounterInvitee.objects.filter(
                encounter_id=encounter_id, email__iexact=email
            )
            .values_list("status", flat=True)
            .first()
        )
        return InviteeStatus(status) if status else None

    @staticmethod
    def count_accepted_without_signup(encounter_ids: list[int]) -> dict[int, int]:
        signups = EncounterRSVP.objects.filter(
            encounter_id=OuterRef("encounter_id"), user__email__iexact=OuterRef("email")
        )
        rows = (
            EncounterInvitee.objects.filter(
                encounter_id__in=encounter_ids, status=InviteeStatus.ACCEPTED
            )
            .exclude(Exists(signups))
            .values("encounter_id")
            .annotate(total=Count("pk"))
        )
        return {row["encounter_id"]: row["total"] for row in rows}

    @staticmethod
    def emails_invited_by_creator_since(creator_id: int, since: datetime) -> set[str]:
        return set(
            EncounterInvitee.objects.filter(
                creator_id=creator_id, creation_time__gte=since
            ).values_list("email", flat=True)
        )

    @staticmethod
    def record_mailing(*, creator_id: int, count: int) -> None:
        EncounterInviteMailing.objects.create(creator_id=creator_id, count=count)

    @staticmethod
    def count_mailed_since(creator_id: int, since: datetime) -> int:
        mailed: int | None = EncounterInviteMailing.objects.filter(
            creator_id=creator_id, creation_time__gte=since
        ).aggregate(total=Sum("count"))["total"]
        return mailed or 0

    @staticmethod
    def purge_stale(*, created_before: datetime, ended_before: datetime) -> int:
        unlisted = Q(creation_time__lt=created_before) & (
            Q(encounter__isnull=True) | Q(status=InviteeStatus.REMOVED)
        )
        deleted, __ = (
            EncounterInvitee.objects.annotate(
                ended=Coalesce("encounter__end_time", "encounter__start_time")
            )
            .filter(unlisted | Q(ended__lt=ended_before))
            .delete()
        )
        mailings, __ = EncounterInviteMailing.objects.filter(
            creation_time__lt=created_before
        ).delete()
        return deleted + mailings
