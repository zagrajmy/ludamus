from http import HTTPStatus
from unittest.mock import ANY

from django.contrib.messages import constants
from django.urls import reverse
from freezegun import freeze_time

from ludamus.links.db.django.models import ListingResponse, Shadowban
from ludamus.pacts.listing import ListingContact, ListingStatus
from tests.integration.conftest import ListingFactory, UserFactory
from tests.integration.utils import FormErrorsMatcher, assert_response
from tests.integration.web.board.expected import (
    listing_dto,
    response_counts,
    response_dto,
)


def _detail(listing):
    return reverse("web:board:detail", kwargs={"pk": listing.pk})


def _respond(listing):
    return reverse("web:board:respond", kwargs={"pk": listing.pk})


def _responses(listing):
    return reverse("web:board:responses", kwargs={"pk": listing.pk})


class TestShadowbannedResponders:
    def test_the_author_sees_a_shadowbanned_responder_flagged(
        self, authenticated_client, active_user, sphere
    ):
        listing = ListingFactory(sphere=sphere, author=active_user)
        flagged = ListingResponse.objects.create(
            listing=listing, user=UserFactory(), contact=ListingContact.EMAIL
        )
        plain = ListingResponse.objects.create(
            listing=listing, user=UserFactory(), contact=ListingContact.EMAIL
        )
        Shadowban.objects.create(owner=active_user, target=flagged.user)

        response = authenticated_client.get(_responses(listing))

        assert_response(
            response,
            HTTPStatus.OK,
            context_data={
                "listing": listing_dto(listing),
                "responses": [
                    response_dto(flagged).model_copy(update={"is_shadowbanned": True}),
                    response_dto(plain),
                ],
                "counts": response_counts(waiting=1 + 1),  # flagged + plain
                "active_tab": "waiting",
                "decline_form": ANY,
                "invite_form": ANY,
            },
            template_name="board/responses.html",
        )

    def test_a_response_sent_from_a_page_loaded_before_the_shadowban_is_kept(
        self, authenticated_client, active_user, sphere
    ):
        listing = ListingFactory(sphere=sphere)
        Shadowban.objects.create(owner=listing.author, target=active_user)

        response = authenticated_client.post(
            _respond(listing), {"contact": ListingContact.EMAIL}
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=((constants.SUCCESS, "The author will see you're interested."),),
            url=_detail(listing),
        )
        assert list(ListingResponse.objects.values_list("user", "status")) == [
            (active_user.pk, "waiting")
        ]

    def test_hide_this_person_shadowbans_the_author(
        self, authenticated_client, active_user, sphere
    ):
        listing = ListingFactory(sphere=sphere)

        response = authenticated_client.post(
            reverse("web:crowd:profile-safety"),
            {"slug": listing_dto(listing).author_slug, "banned": "true"},
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=((constants.SUCCESS, "Player shadowbanned."),),
            url=reverse("web:crowd:profile-safety"),
        )
        assert list(Shadowban.objects.values_list("owner", "target")) == [
            (active_user.pk, listing.author_id)
        ]


RESPOND_LIMIT = 10


# A throttle window follows the clock; frozen, a test cannot cross one.
@freeze_time()
def test_the_eleventh_response_within_a_minute_waits(
    authenticated_client, active_user, sphere
):
    listings = ListingFactory.create_batch(RESPOND_LIMIT + 1, sphere=sphere)
    for listing in listings[:-1]:
        authenticated_client.post(_respond(listing), {"contact": ListingContact.EMAIL})

    response = authenticated_client.post(
        _respond(listings[-1]), {"contact": ListingContact.EMAIL}
    )

    assert_response(
        response,
        HTTPStatus.OK,
        context_data={
            "listing": listing_dto(listings[-1]),
            "is_author": False,
            "open_for_days": 30,
            "own_response": None,
            "response_form": FormErrorsMatcher(
                __all__=["You're going too fast. Try again in 1\xa0minute."]
            ),
            "can_hide_author": True,
            "waiting_count": None,
            "party_members": [],
        },
        # The ten that went through, shown on the first page rendered since.
        messages=((constants.SUCCESS, "The author will see you're interested."),)
        * RESPOND_LIMIT,
        template_name="board/detail.html",
    )
    assert ListingResponse.objects.filter(user=active_user).count() == RESPOND_LIMIT


@freeze_time()
def test_a_throttled_response_to_a_closed_listing_is_told_on_the_page(
    authenticated_client, active_user, sphere
):
    open_listings = ListingFactory.create_batch(RESPOND_LIMIT, sphere=sphere)
    closed = ListingFactory(sphere=sphere, status=ListingStatus.CLOSED)
    for listing in open_listings:
        authenticated_client.post(_respond(listing), {"contact": ListingContact.EMAIL})

    response = authenticated_client.post(
        _respond(closed), {"contact": ListingContact.EMAIL}
    )

    assert_response(
        response,
        HTTPStatus.FOUND,
        messages=(
            *((constants.SUCCESS, "The author will see you're interested."),)
            * RESPOND_LIMIT,
            (constants.ERROR, "You're going too fast. Try again in 1\xa0minute."),
        ),
        url=_detail(closed),
    )
    assert ListingResponse.objects.filter(user=active_user).count() == RESPOND_LIMIT
