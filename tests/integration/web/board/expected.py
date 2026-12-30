from ludamus.links.db.django.models import Listing, ListingResponse
from ludamus.links.db.django.users import display_avatar_url
from ludamus.pacts.listing import (
    ListingContact,
    ListingDTO,
    ListingResponseDTO,
    ListingResponseStage,
    ListingResponseTab,
    ListingSeeking,
    ListingStatus,
    ListingTagDTO,
)


def listing_dto(listing, *, party_formed=False):
    listing = Listing.objects.select_related("author").get(pk=listing.pk)
    return ListingDTO(
        party_id=listing.party_id,
        party_formed=party_formed,
        pk=listing.pk,
        sphere_id=listing.sphere_id,
        author_id=listing.author_id,
        author_name=listing.author.full_name,
        author_slug=listing.author.slug,
        seeking=ListingSeeking(listing.seeking),
        title=listing.title,
        what=listing.what,
        description=listing.description,
        tags=[
            ListingTagDTO(pk=tag.pk, name=tag.name)
            for tag in listing.picked_tags.order_by("name")
        ],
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
    )


def response_dto(response, *, stage=None):
    response = ListingResponse.objects.select_related("user", "party").get(
        pk=response.pk
    )
    return ListingResponseDTO(
        party_name=response.party.name if response.party else "",
        pk=response.pk,
        listing_id=response.listing_id,
        user_id=response.user_id,
        user_name=response.user.full_name,
        user_slug=response.user.slug,
        avatar_url=display_avatar_url(response.user),
        message=response.message,
        stage=stage or ListingResponseStage(response.status),
        decline_message=response.decline_message,
        creation_time=response.creation_time,
        contact=None,
        author_contact=None,
    )


def response_counts(*, waiting=0, invited=0, joined=0, declined=0):
    return {
        ListingResponseTab.WAITING: waiting,
        ListingResponseTab.INVITED: invited,
        ListingResponseTab.JOINED: joined,
        ListingResponseTab.DECLINED: declined,
    }
