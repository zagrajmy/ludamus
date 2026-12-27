from datetime import timedelta

import pytest

from ludamus.pacts.listing import (
    ListingContact,
    ListingResponseTab,
    ListingStatus,
    ListingThrottledError,
)
from tests.unit.test_listing_service.fakes import (
    AUTHOR_PK,
    DISCORD_ONLY,
    NOW,
    SPHERE_PK,
    STRANGER_PK,
    WRITE,
    FakeCounter,
    FakeListings,
    FakeNotifier,
    FakeResponses,
    FakeShadowbans,
    ids_of,
    make_service,
    open_listing,
)

NEW = WRITE | {"sphere_id": SPHERE_PK, "author_id": AUTHOR_PK}
NO_FILTERS = {"seeking": None, "search": "", "tag_ids": [], "show_closed": False}


def _opened(listings, *, minutes_ago, author_id=AUTHOR_PK):
    listing = listings.add(author_id=author_id)
    listings.open(pk=listing.pk, at=NOW - timedelta(minutes=minutes_ago))
    return listings.rows[listing.pk]


class TestListingLimits:
    def test_a_second_listing_within_a_minute_waits_out_the_minute(self):
        listings = FakeListings()
        _opened(listings, minutes_ago=0.5)

        with pytest.raises(ListingThrottledError) as exc_info:
            make_service(listings, **DISCORD_ONLY).create(
                NEW, tag_ids=[], now=NOW, publish=True
            )

        assert exc_info.value.retry_in == timedelta(seconds=30)

    def test_with_limits_off_nothing_waits(self):
        listings, responses = FakeListings(), FakeResponses()
        _opened(listings, minutes_ago=0.5)
        service = make_service(
            listings,
            responses=responses,
            counter=FakeCounter(already=10),
            enforce_limits=False,
            **DISCORD_ONLY,
        )

        pk = service.create(NEW, tag_ids=[], now=NOW, publish=True)
        service.respond(
            pk=open_listing(listings).pk,
            sphere_id=SPHERE_PK,
            user_id=STRANGER_PK,
            message="",
            contact=ListingContact.DISCORD,
        )

        assert (
            (listings.rows[pk].status, len(responses.rows))
            == (ListingStatus.OPEN, 1)
        )

    def test_a_seventh_listing_within_an_hour_waits_for_the_oldest_to_age_out(self):
        listings = FakeListings()
        for minutes_ago in (50, 40, 30, 20, 10, 5):
            _opened(listings, minutes_ago=minutes_ago)
        draft = listings.add()

        with pytest.raises(ListingThrottledError) as exc_info:
            make_service(listings, **DISCORD_ONLY).publish(**ids_of(draft), now=NOW)

        assert (
            (exc_info.value.retry_in, listings.rows[draft.pk].status)
            == (timedelta(minutes=10), ListingStatus.DRAFT)
        )

    def test_a_twenty_fifth_listing_within_a_day_waits_for_the_oldest(self):
        listings = FakeListings()
        for hours_ago in range(1, 25):
            _opened(listings, minutes_ago=hours_ago * 59)

        with pytest.raises(ListingThrottledError) as exc_info:
            make_service(listings, **DISCORD_ONLY).create(
                NEW, tag_ids=[], now=NOW, publish=True
            )

        assert exc_info.value.retry_in == timedelta(minutes=24)

    def test_reopening_counts_as_a_listing(self):
        listings = FakeListings()
        listing = _opened(listings, minutes_ago=0.5)
        listings.close(listing.pk)

        with pytest.raises(ListingThrottledError):
            make_service(listings, **DISCORD_ONLY).reopen(**ids_of(listing), now=NOW)

    def test_drafts_and_other_authors_do_not_count(self):
        listings = FakeListings()
        _opened(listings, minutes_ago=0, author_id=STRANGER_PK)
        for _ in range(30):
            listings.add()

        pk = make_service(listings, **DISCORD_ONLY).create(
            NEW, tag_ids=[], now=NOW, publish=True
        )

        assert listings.rows[pk].status is ListingStatus.OPEN

    def test_the_hundred_and_first_listing_created_in_a_day_is_refused(self):
        listings = FakeListings()
        listings.clock = NOW - timedelta(hours=1)
        for _ in range(100):
            listings.add()

        with pytest.raises(ListingThrottledError) as exc_info:
            make_service(listings).create(NEW, tag_ids=[], now=NOW, publish=False)

        assert (
            (exc_info.value.retry_in, len(listings.rows))
            == (timedelta(hours=23), 100)
        )


class TestRespondBurst:
    @staticmethod
    def _respond(listings, responses, notifier, *, already):
        make_service(
            listings,
            responses=responses,
            notifier=notifier,
            counter=FakeCounter(already=already),
        ).respond(
            pk=open_listing(listings).pk,
            sphere_id=SPHERE_PK,
            user_id=STRANGER_PK,
            message="",
            contact=ListingContact.DISCORD,
        )

    def test_the_tenth_response_in_the_window_goes_through(self):
        listings, responses = FakeListings(), FakeResponses()

        self._respond(listings, responses, FakeNotifier(), already=9)

        assert len(responses.rows) == 1

    def test_the_eleventh_is_refused_and_tells_no_one(self):
        listings, responses, notifier = FakeListings(), FakeResponses(), FakeNotifier()

        with pytest.raises(ListingThrottledError) as exc_info:
            self._respond(listings, responses, notifier, already=10)

        assert (
            (exc_info.value.retry_in, responses.rows, notifier.sent)
            == (timedelta(minutes=1), {}, [])
        )


@pytest.mark.parametrize(
    "ban", ((STRANGER_PK, AUTHOR_PK), (AUTHOR_PK, STRANGER_PK)), ids=("mine", "theirs")
)
class TestShadowbanHidesBothWays:
    def test_the_board_leaves_the_listing_out(self, ban):
        listings = FakeListings()
        open_listing(listings)

        found = make_service(listings, shadowbans=FakeShadowbans(ban)).search_board(
            sphere_id=SPHERE_PK, filters=NO_FILTERS, viewer_id=STRANGER_PK
        )

        assert found.listing_ids == []

    def test_a_direct_link_shows_it_closed(self, ban):
        listings = FakeListings()
        listing = open_listing(listings)

        detail = make_service(listings, shadowbans=FakeShadowbans(ban)).detail(
            pk=listing.pk, sphere_id=SPHERE_PK, viewer_id=STRANGER_PK
        )

        assert (
            (detail.listing.status, detail.can_respond, detail.can_hide_author)
            == (ListingStatus.CLOSED, False, False)
        )


class TestShadowbanLeavesOthersAlone:
    def test_anonymous_and_uninvolved_viewers_see_the_listing(self):
        listings = FakeListings()
        listing = open_listing(listings)
        service = make_service(
            listings, shadowbans=FakeShadowbans((STRANGER_PK, AUTHOR_PK))
        )

        assert [
            service.search_board(
                sphere_id=SPHERE_PK, filters=NO_FILTERS, viewer_id=viewer_id
            ).listing_ids
            for viewer_id in (None, 4)
        ] == [[listing.pk], [listing.pk]]

    def test_the_author_keeps_seeing_their_own_listing_open(self):
        listings = FakeListings()
        listing = open_listing(listings)

        detail = make_service(
            listings, shadowbans=FakeShadowbans((STRANGER_PK, AUTHOR_PK))
        ).detail(pk=listing.pk, sphere_id=SPHERE_PK, viewer_id=AUTHOR_PK)

        assert (
            (detail.listing.status, detail.can_hide_author)
            == (ListingStatus.OPEN, False)
        )

    @pytest.mark.parametrize(
        ("viewer_id", "expected"), ((STRANGER_PK, True), (None, False))
    )
    def test_only_a_signed_in_stranger_may_hide_the_author(self, viewer_id, expected):
        listings = FakeListings()
        listing = open_listing(listings)

        detail = make_service(listings).detail(
            pk=listing.pk, sphere_id=SPHERE_PK, viewer_id=viewer_id
        )

        assert detail.can_hide_author is expected


class TestShadowbannedResponder:
    def test_a_response_from_a_stale_page_is_stored_without_a_word(self):
        listings, responses = FakeListings(), FakeResponses()
        listing = open_listing(listings)

        make_service(
            listings,
            responses=responses,
            shadowbans=FakeShadowbans((AUTHOR_PK, STRANGER_PK)),
        ).respond(
            pk=listing.pk,
            sphere_id=SPHERE_PK,
            user_id=STRANGER_PK,
            message="",
            contact=ListingContact.DISCORD,
        )

        assert responses.waiting_user_ids(listing.pk) == [STRANGER_PK]

    def test_the_author_sees_who_they_shadowbanned_flagged(self):
        listings, responses = FakeListings(), FakeResponses()
        listing = open_listing(listings)
        responses.add(listing.pk)
        responses.add(listing.pk, user_id=4)

        result = make_service(
            listings,
            responses=responses,
            shadowbans=FakeShadowbans((AUTHOR_PK, STRANGER_PK)),
        ).responses(**ids_of(listing), tab=ListingResponseTab.WAITING)

        assert (
            [(r.user_id, r.is_shadowbanned) for r in result.responses]
            == [(STRANGER_PK, True), (4, False)]
        )
