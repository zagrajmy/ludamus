"""Board listings storage."""

from __future__ import annotations

from collections import defaultdict
from typing import TYPE_CHECKING

from django.db.models import (
    Case,
    CharField,
    Count,
    Exists,
    F,
    OuterRef,
    Prefetch,
    Q,
    QuerySet,
    Value,
    When,
)

from ludamus.links.db.django.models import (
    Listing,
    ListingResponse,
    Party,
    PartyMembership,
    Tag,
    User,
)
from ludamus.links.db.django.repositories.storage import (
    save_replacing_files,
    with_original_names,
)
from ludamus.links.db.django.users import display_avatar_url
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.listing import (
    ListingBoardRowDTO,
    ListingContact,
    ListingDTO,
    ListingNotification,
    ListingPartyChoiceDTO,
    ListingPartyContactDTO,
    ListingRepositoryProtocol,
    ListingResponseDTO,
    ListingResponseRepositoryProtocol,
    ListingResponseStage,
    ListingResponseStatus,
    ListingResponseTab,
    ListingSeeking,
    ListingStatus,
    ListingTagDTO,
)
from ludamus.pacts.party import PartyMembershipStatus

if TYPE_CHECKING:
    from datetime import datetime
    from typing import TypedDict

    from django_stubs_ext import WithAnnotations

    from ludamus.pacts.listing import (
        ListingCreateDict,
        ListingResponseCreateDict,
        ListingWriteDict,
    )

    class _Staged(TypedDict):
        stage: str

    class _PartyFormed(TypedDict):
        party_formed: bool

    type _Response = WithAnnotations[ListingResponse, _Staged]
    type _Listing = WithAnnotations[Listing, _PartyFormed]


def _joined() -> Exists:
    """Whether a response's user is an active member of a party tied to its listing.

    A party is tied to a listing when the listing shows it up front or when
    the author invited any responder to it, so joining by link counts too.
    """
    return Exists(
        PartyMembership.objects.filter(
            member_id=OuterRef("user_id"), status=PartyMembershipStatus.ACTIVE
        ).filter(
            Q(party_id=OuterRef("listing__party_id"))
            | Q(party__listing_responses__listing_id=OuterRef("listing_id"))
        )
    )


def _in_invited_party() -> Exists:
    return Exists(
        PartyMembership.objects.filter(
            party_id=OuterRef("party_id"), member_id=OuterRef("user_id")
        )
    )


def _stage() -> Case:
    """Read joined from the party, then the stored status.

    Declining an invite, having it withdrawn, leaving or being removed all
    happen on the party side and leave the stored status `invited`; such a
    responder is waiting again.
    """
    return Case(
        When(_joined(), then=Value(ListingResponseStage.JOINED.value)),
        When(
            Q(status=ListingResponseStatus.INVITED) & ~_in_invited_party(),
            then=Value(ListingResponseStage.WAITING.value),
        ),
        default=F("status"),
        output_field=CharField(),
    )


def _responses() -> QuerySet[_Response]:
    return ListingResponse.objects.select_related(
        "user", "party", "listing__author"
    ).annotate(stage=_stage())


def _listings() -> QuerySet[_Listing]:
    return (
        Listing.objects.select_related("author")
        .prefetch_related(
            Prefetch("picked_tags", queryset=Tag.objects.order_by("name"))
        )
        .annotate(
            party_formed=Exists(
                _responses().filter(
                    listing_id=OuterRef("pk"), stage=ListingResponseStage.JOINED
                )
            )
        )
    )


def _dto(listing: _Listing) -> ListingDTO:
    return ListingDTO(
        pk=listing.pk,
        sphere_id=listing.sphere_id,
        author_id=listing.author_id,
        author_name=listing.author.full_name,
        author_slug=listing.author.slug,
        seeking=ListingSeeking(listing.seeking),
        title=listing.title,
        what=listing.what,
        description=listing.description,
        tags=[ListingTagDTO(pk=t.pk, name=t.name) for t in listing.picked_tags.all()],
        seats=listing.seats,
        medium=listing.medium,
        place=listing.place,
        starts_at=listing.starts_at,
        when_text=listing.when_text,
        contact=ListingContact(listing.contact),
        status=ListingStatus(listing.status),
        opened_at=listing.opened_at,
        header_image_url=listing.header_image_url,
        header_image_original_name=listing.header_image_original_name,
        party_id=listing.party_id,
        party_formed=listing.party_formed,
    )


def _get(listings: QuerySet[_Listing], **lookup: int) -> ListingDTO:
    try:
        return _dto(listings.get(**lookup))
    except Listing.DoesNotExist as exception:
        raise NotFoundError from exception


class ListingRepository(ListingRepositoryProtocol):
    @staticmethod
    def create(data: ListingCreateDict) -> int:
        return Listing.objects.create(**with_original_names(Listing, data)).pk

    @staticmethod
    def update(pk: int, data: ListingWriteDict) -> None:
        save_replacing_files(Listing.objects.get(pk=pk), data)

    @staticmethod
    def set_tags(*, pk: int, tag_ids: list[int]) -> None:
        Listing.objects.get(pk=pk).picked_tags.set(Tag.objects.filter(pk__in=tag_ids))

    @staticmethod
    def read(*, pk: int, sphere_id: int) -> ListingDTO:
        return _get(_listings(), pk=pk, sphere_id=sphere_id)

    @staticmethod
    def read_authored(*, pk: int, sphere_id: int, author_id: int) -> ListingDTO:
        return _get(_listings(), pk=pk, sphere_id=sphere_id, author_id=author_id)

    @staticmethod
    def lock(*, pk: int, sphere_id: int) -> ListingDTO:
        return _get(
            _listings().select_for_update(of=("self",)), pk=pk, sphere_id=sphere_id
        )

    @staticmethod
    def lock_authored(*, pk: int, sphere_id: int, author_id: int) -> ListingDTO:
        return _get(
            _listings().select_for_update(of=("self",)),
            pk=pk,
            sphere_id=sphere_id,
            author_id=author_id,
        )

    @staticmethod
    def board_rows(
        *,
        sphere_id: int,
        seeking: ListingSeeking | None,
        statuses: list[ListingStatus],
        hidden_author_ids: set[int],
    ) -> list[ListingBoardRowDTO]:
        listings = Listing.objects.filter(
            sphere_id=sphere_id, status__in=statuses
        ).exclude(author_id__in=hidden_author_ids)
        if seeking is not None:
            listings = listings.filter(seeking=seeking)
        rows = list(
            listings.order_by(
                Case(When(status=ListingStatus.OPEN, then=Value(0)), default=Value(1)),
                "-opened_at",
                "-pk",
            ).values_list("pk", "status", "title", "what")
        )
        tag_ids: dict[int, list[int]] = defaultdict(list)
        for listing_id, tag_id in Listing.picked_tags.through.objects.filter(
            listing_id__in=[pk for pk, *_ in rows]
        ).values_list("listing_id", "tag_id"):
            tag_ids[listing_id].append(tag_id)
        return [
            ListingBoardRowDTO(
                pk=pk,
                status=ListingStatus(status),
                title=title,
                what=what,
                tag_ids=tag_ids[pk],
            )
            for pk, status, title, what in rows
        ]

    @staticmethod
    def created_since(*, author_id: int, since: datetime) -> list[datetime]:
        return list(
            Listing.objects.filter(
                author_id=author_id, creation_time__gt=since
            ).values_list("creation_time", flat=True)
        )

    @staticmethod
    def opened_since(*, author_id: int, since: datetime) -> list[datetime]:
        opened = Listing.objects.filter(author_id=author_id, opened_at__gt=since)
        return [
            at for at in opened.values_list("opened_at", flat=True) if at is not None
        ]

    @staticmethod
    def read_many(pks: list[int]) -> list[ListingDTO]:
        listings = _listings().in_bulk(pks)
        return [_dto(listings[pk]) for pk in pks if pk in listings]

    @staticmethod
    def list_authored(*, sphere_id: int, author_id: int) -> list[ListingDTO]:
        listings = _listings().filter(sphere_id=sphere_id, author_id=author_id)
        return [_dto(listing) for listing in listings.order_by("-creation_time")]

    @staticmethod
    def open(*, pk: int, at: datetime) -> None:
        Listing.objects.filter(pk=pk).update(status=ListingStatus.OPEN, opened_at=at)

    @staticmethod
    def close(pk: int) -> None:
        Listing.objects.filter(pk=pk).update(status=ListingStatus.CLOSED)

    @staticmethod
    def close_opened_before(cutoff: datetime) -> list[int]:
        stale = Listing.objects.select_for_update().filter(
            status=ListingStatus.OPEN, opened_at__lt=cutoff
        )
        pks = list(stale.values_list("pk", flat=True))
        Listing.objects.filter(pk__in=pks).update(status=ListingStatus.CLOSED)
        return pks

    @staticmethod
    def party_member_names(party_id: int) -> list[str]:
        return [
            membership.member.full_name
            for membership in (
                PartyMembership.objects.filter(
                    party_id=party_id, status=PartyMembershipStatus.ACTIVE
                )
                .select_related("member")
                .order_by("pk")
            )
        ]

    @staticmethod
    def list_for_party(party_id: int) -> list[ListingDTO]:
        listings = (
            _listings()
            .filter(Q(party_id=party_id) | Q(responses__party_id=party_id))
            .exclude(status=ListingStatus.DRAFT)
            .distinct()
        )
        return [_dto(listing) for listing in listings.order_by("-opened_at")]

    @staticmethod
    def led_parties(leader_id: int) -> list[ListingPartyChoiceDTO]:
        return [
            ListingPartyChoiceDTO(pk=pk, name=name)
            for pk, name in (
                Party.objects.filter(leader_id=leader_id)
                .order_by("pk")
                .values_list("pk", "name")
            )
        ]


def _party_contact(user: User, contact: str) -> ListingPartyContactDTO:
    channel = ListingContact(contact)
    address = user.discord_username if channel is ListingContact.DISCORD else user.email
    return ListingPartyContactDTO(contact=channel, address=address)


def _response_dto(response: _Response) -> ListingResponseDTO:
    stage = ListingResponseStage(response.stage)
    joined = stage is ListingResponseStage.JOINED
    listing = response.listing
    return ListingResponseDTO(
        pk=response.pk,
        listing_id=response.listing_id,
        user_id=response.user_id,
        user_name=response.user.full_name,
        user_slug=response.user.slug,
        avatar_url=display_avatar_url(response.user),
        message=response.message,
        stage=stage,
        decline_message=response.decline_message,
        creation_time=response.creation_time,
        party_name=response.party.name if response.party else "",
        contact=_party_contact(response.user, response.contact) if joined else None,
        author_contact=(
            _party_contact(listing.author, listing.contact) if joined else None
        ),
    )


class ListingResponseRepository(ListingResponseRepositoryProtocol):
    @staticmethod
    def create(data: ListingResponseCreateDict) -> int:
        return ListingResponse.objects.create(**data).pk

    @staticmethod
    def read(*, pk: int, listing_id: int) -> ListingResponseDTO:
        try:
            return _response_dto(_responses().get(pk=pk, listing_id=listing_id))
        except ListingResponse.DoesNotExist as exception:
            raise NotFoundError from exception

    @staticmethod
    def read_own(*, listing_id: int, user_id: int) -> ListingResponseDTO | None:
        response = _responses().filter(listing_id=listing_id, user_id=user_id).first()
        return _response_dto(response) if response else None

    @staticmethod
    def list_in_tab(
        *, listing_id: int, tab: ListingResponseTab
    ) -> list[ListingResponseDTO]:
        responses = _responses().filter(listing_id=listing_id, stage=tab.value)
        return [_response_dto(response) for response in responses.order_by("pk")]

    @staticmethod
    def count_by_tab(listing_id: int) -> dict[ListingResponseTab, int]:
        counts = dict(
            _responses()
            .filter(listing_id=listing_id)
            .order_by()
            .values("stage")
            .annotate(count=Count("pk"))
            .values_list("stage", "count")
        )
        return {tab: counts.get(tab.value, 0) for tab in ListingResponseTab}

    @staticmethod
    def waiting_user_ids(listing_id: int) -> list[int]:
        return list(
            _responses()
            .filter(listing_id=listing_id, stage=ListingResponseStage.WAITING)
            .order_by("pk")
            .values_list("user_id", flat=True)
        )

    @staticmethod
    def decline(*, pk: int, message: str) -> None:
        ListingResponse.objects.filter(pk=pk).update(
            status=ListingResponseStatus.DECLINED, decline_message=message
        )

    @staticmethod
    def invite(*, pk: int, party_id: int) -> None:
        ListingResponse.objects.filter(pk=pk).update(
            status=ListingResponseStatus.INVITED, party_id=party_id
        )

    @staticmethod
    def dismiss_waiting(listing_ids: list[int]) -> list[ListingNotification]:
        waiting = list(
            _responses()
            .filter(listing_id__in=listing_ids, stage=ListingResponseStage.WAITING)
            .order_by("listing_id", "pk")
            .values_list("pk", "user_id", "listing_id", "listing__title")
        )
        ListingResponse.objects.filter(pk__in=[row[0] for row in waiting]).update(
            status=ListingResponseStatus.NOT_CHOSEN
        )
        return [
            ListingNotification(
                recipient_user_id=user_id, listing_id=listing_id, listing_title=title
            )
            for _, user_id, listing_id, title in waiting
        ]

    @staticmethod
    def delete(pk: int) -> None:
        ListingResponse.objects.filter(pk=pk).delete()
