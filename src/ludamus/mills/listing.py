"""Listings on the looking-for-group board."""

from __future__ import annotations

import logging
from collections import Counter, defaultdict
from datetime import datetime
from typing import TYPE_CHECKING

from pydantic import TypeAdapter, ValidationError
from unidecode import unidecode

from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.ids import UserId
from ludamus.pacts.listing import (
    BoardCategoryFacetDTO,
    BoardSearchDTO,
    BoardTagFacetDTO,
    ListingContact,
    ListingContactMissingError,
    ListingDeclinedNotification,
    ListingDetailDTO,
    ListingInterestedNotification,
    ListingLimit,
    ListingNotification,
    ListingPartyDTO,
    ListingPartyInviteNotification,
    ListingResponsesDTO,
    ListingResponseStage,
    ListingResponseTab,
    ListingServiceProtocol,
    ListingStatus,
    ListingStatusError,
    ListingThrottledError,
)
from ludamus.specs.listing import (
    LISTING_CREATE_LIMIT,
    LISTING_CREATE_WINDOW,
    LISTING_OPEN_FOR,
    LISTING_OPEN_LIMITS,
    LISTING_RESPOND_LIMIT,
    LISTING_RESPOND_WINDOW,
)

if TYPE_CHECKING:
    from datetime import timedelta

    from ludamus.pacts.cache import CacheProtocol, CounterProtocol
    from ludamus.pacts.listing import (
        BoardFiltersDict,
        ListingBoardRowDTO,
        ListingCreateDict,
        ListingDTO,
        ListingNotifierProtocol,
        ListingPartyChoiceDTO,
        ListingPartyContactDTO,
        ListingRepositoryProtocol,
        ListingResponseDTO,
        ListingResponseRepositoryProtocol,
        ListingWriteDict,
    )
    from ludamus.pacts.party import PartyRepositoryProtocol
    from ludamus.pacts.safety import ShadowbanRepositoryProtocol
    from ludamus.pacts.services import TransactionProtocol
    from ludamus.pacts.tags import TagDTO, TagRepositoryProtocol
    from ludamus.pacts.user import UserRepositoryProtocol

logger = logging.getLogger(__name__)

_SHADOWBANNED: dict[str, bool] = {"is_shadowbanned": True}
_OPENINGS = TypeAdapter(list[datetime])
_OPENINGS_KEPT_FOR = max(window for window, _ in LISTING_OPEN_LIMITS)


def _search_key(text: str) -> str:
    return unidecode(text).casefold()


def _mentions_all(row: ListingBoardRowDTO, words: list[str]) -> bool:
    haystack = _search_key(f"{row.title} {row.what}")
    return all(word in haystack for word in words)


class _TagTree:
    def __init__(self, tags: list[TagDTO]) -> None:
        self.tags = {tag.pk: tag for tag in tags}
        by_slug = {(tag.category_slug, tag.slug): tag.pk for tag in tags}
        self.parent = {
            tag.pk: by_slug.get((tag.category_slug, tag.parent_slug))
            for tag in tags
            if tag.parent_slug is not None
        }
        self.in_category: dict[str, list[TagDTO]] = defaultdict(list)
        self.children: dict[tuple[str, int | None], list[TagDTO]] = defaultdict(list)
        for tag in sorted(tags, key=_by_name):
            self.in_category[tag.category_slug].append(tag)
            self.children[tag.category_slug, self.parent.get(tag.pk)].append(tag)

    def with_ancestors(self, pks: list[int]) -> set[int]:
        reach: set[int] = set()
        for pk in pks:
            current: int | None = pk
            while current is not None and current not in reach:
                reach.add(current)
                current = self.parent.get(current)
        return reach


class _BoardFacets:
    def __init__(
        self, *, rows: list[ListingBoardRowDTO], tags: list[TagDTO], tag_ids: list[int]
    ) -> None:
        self._rows = rows
        self._tree = _TagTree(tags)
        self._picked: dict[str, set[int]] = defaultdict(set)
        for pk in tag_ids:
            if pk in self._tree.tags:
                self._picked[self._tree.tags[pk].category_slug].add(pk)
        self._reach = {row.pk: self._tree.with_ancestors(row.tag_ids) for row in rows}

    def matching(self, *, ignoring: str | None = None) -> list[ListingBoardRowDTO]:
        return [
            row
            for row in self._rows
            if all(
                self._reach[row.pk] & pks
                for category, pks in self._picked.items()
                if category != ignoring
            )
        ]

    def category(self, *, slug: str, name: str) -> BoardCategoryFacetDTO | None:
        # A category counts against the rows the other categories' picks leave,
        # so its own picks never hide their alternatives.
        pool = self.matching(ignoring=slug)
        counts = Counter(pk for row in pool for pk in self._reach[row.pk])
        selected = self._picked.get(slug, set())

        def nodes(parent: int | None) -> list[BoardTagFacetDTO]:
            facets = []
            for tag in self._tree.children[slug, parent]:
                children = nodes(tag.pk)
                if counts[tag.pk] or tag.pk in selected or children:
                    facets.append(
                        BoardTagFacetDTO(
                            pk=tag.pk,
                            name=tag.name,
                            count=counts[tag.pk],
                            selected=tag.pk in selected,
                            expanded=any(
                                child.selected or child.expanded for child in children
                            ),
                            children=children,
                        )
                    )
            return facets

        roots = nodes(None)
        if not roots or not self._offers_choice(
            slug=slug, counts=counts, pool_size=len(pool)
        ):
            return None
        return BoardCategoryFacetDTO(slug=slug, name=name, tags=roots)

    def _offers_choice(
        self, *, slug: str, counts: Counter[int], pool_size: int
    ) -> bool:
        return bool(self._picked.get(slug)) or any(
            0 < counts[tag.pk] < pool_size for tag in self._tree.in_category[slug]
        )


class _People:
    def __init__(
        self, *, users: UserRepositoryProtocol, parties: PartyRepositoryProtocol
    ) -> None:
        self._users = users
        self.parties = parties

    def full_name(self, user_id: int) -> str:
        return self._users.read_by_id(user_id).full_name

    def contact_channels(self, user_id: int) -> list[ListingContact]:
        user = self._users.read_by_id(user_id)
        return [
            contact
            for contact, reachable_at in (
                (ListingContact.DISCORD, user.discord_username),
                (ListingContact.EMAIL, user.email),
            )
            if reachable_at
        ]


class _Limits:
    """The board's per-user limits; each check raises ListingThrottledError."""

    def __init__(
        self,
        *,
        listings: ListingRepositoryProtocol,
        counter: CounterProtocol,
        cache: CacheProtocol,
        enforce: bool,
    ) -> None:
        self._listings = listings
        self._counter = counter
        self._cache = cache
        self._enforce = enforce

    def check_create(self, author_id: int, *, now: datetime) -> None:
        if not self._enforce:
            return
        created = self._listings.created_since(
            author_id=author_id, since=now - LISTING_CREATE_WINDOW
        )
        _refuse(
            _wait(
                created,
                window=LISTING_CREATE_WINDOW,
                limit=LISTING_CREATE_LIMIT,
                now=now,
            ),
            user_id=author_id,
            limit=ListingLimit.CREATE,
            level=logging.WARNING,
        )

    def check_open(self, author_id: int, *, now: datetime) -> None:
        if not self._enforce:
            return
        opened = self._openings(author_id)
        waits = [
            wait
            for window, limit in LISTING_OPEN_LIMITS
            if (wait := _wait(opened, window=window, limit=limit, now=now)) is not None
        ]
        _refuse(
            max(waits, default=None),
            user_id=author_id,
            limit=ListingLimit.PUBLISH,
            level=logging.INFO,
        )

    def record_open(self, author_id: int, *, now: datetime) -> None:
        # shortcut: the cache sits outside the transaction and a cache clear
        # forgets every opening; move openings to a table if either matters.
        if not self._enforce:
            return
        kept = [at for at in self._openings(author_id) if at > now - _OPENINGS_KEPT_FOR]
        self._cache.set(
            _openings_key(author_id),
            _OPENINGS.dump_json([*kept, now]),
            timeout=int(_OPENINGS_KEPT_FOR.total_seconds()),
        )

    def check_respond(self, user_id: int) -> None:
        if not self._enforce:
            return
        hits = self._counter.hit(
            f"listing-respond:{user_id}",
            window_seconds=int(LISTING_RESPOND_WINDOW.total_seconds()),
        )
        _refuse(
            LISTING_RESPOND_WINDOW if hits > LISTING_RESPOND_LIMIT else None,
            user_id=user_id,
            limit=ListingLimit.RESPOND,
            level=logging.WARNING,
        )

    def _openings(self, author_id: int) -> list[datetime]:
        cached = self._cache.get(_openings_key(author_id))
        if isinstance(cached, str | bytes):
            try:
                return _OPENINGS.validate_json(cached)
            except ValidationError:
                logger.warning("Discarding malformed listing openings of %s", author_id)
        return []


class _Guard:
    def __init__(
        self, *, shadowbans: ShadowbanRepositoryProtocol, limits: _Limits
    ) -> None:
        self._shadowbans = shadowbans
        self.limits = limits

    def banned_user_ids(self, owner_id: int | None) -> set[int]:
        if owner_id is None:
            return set()
        return {*self._shadowbans.banned_user_ids(UserId(owner_id))}

    def banning_owner_ids(self, target_id: int | None) -> set[int]:
        if target_id is None:
            return set()
        return {*self._shadowbans.banning_owner_ids(UserId(target_id))}

    def hidden_author_ids(self, viewer_id: int | None) -> set[int]:
        return self.banned_user_ids(viewer_id) | self.banning_owner_ids(viewer_id)


class ListingService(ListingServiceProtocol):
    def __init__(
        self,
        *,
        transaction: TransactionProtocol,
        listings: ListingRepositoryProtocol,
        responses: ListingResponseRepositoryProtocol,
        users: UserRepositoryProtocol,
        tags: TagRepositoryProtocol,
        parties: PartyRepositoryProtocol,
        notifier: ListingNotifierProtocol,
        shadowbans: ShadowbanRepositoryProtocol,
        counter: CounterProtocol,
        cache: CacheProtocol,
        enforce_limits: bool,
    ) -> None:
        self._transaction = transaction
        self._listings = listings
        self._responses = responses
        self._tags = tags
        self._people = _People(users=users, parties=parties)
        self._notifier = notifier
        self._guard = _Guard(
            shadowbans=shadowbans,
            limits=_Limits(
                listings=listings, counter=counter, cache=cache, enforce=enforce_limits
            ),
        )

    def create(
        self,
        data: ListingCreateDict,
        *,
        tag_ids: list[int],
        now: datetime,
        publish: bool,
    ) -> int:
        author_id = data["author_id"]
        with self._transaction.atomic():
            if data["party_id"] is not None:
                self._check_party(author_id, data["party_id"])
            self._guard.limits.check_create(author_id, now=now)
            # NOTE: every check runs before `create`, which writes the header
            # image to storage; a rollback does not delete that file.
            if publish:
                self._check_open(author_id, contact=data["contact"], now=now)
            pk = self._listings.create(data)
            self._listings.set_tags(pk=pk, tag_ids=tag_ids)
            if publish:
                self._open(pk, author_id=author_id, now=now)
        logger.info(
            "Listing %s created by user %s (%s)",
            pk,
            author_id,
            "open" if publish else "draft",
        )
        return pk

    def update(
        self,
        *,
        pk: int,
        sphere_id: int,
        author_id: int,
        data: ListingWriteDict,
        tag_ids: list[int],
    ) -> None:
        with self._transaction.atomic():
            listing = self._listings.lock_authored(
                pk=pk, sphere_id=sphere_id, author_id=author_id
            )
            if data["party_id"] not in {None, listing.party_id}:
                self._check_party(author_id, data["party_id"])
            self._listings.update(pk, data)
            self._listings.set_tags(pk=pk, tag_ids=tag_ids)
            if listing.status is not ListingStatus.DRAFT:
                self._check_contact(author_id, data["contact"])
            if not _changes(listing, data=data, tag_ids=tag_ids):
                return
            for user_id in self._responses.waiting_user_ids(pk):
                self._notifier.notify_listing_changed(
                    ListingNotification(
                        recipient_user_id=user_id,
                        listing_id=pk,
                        listing_title=data["title"],
                    )
                )

    def detail(
        self, *, pk: int, sphere_id: int, viewer_id: int | None
    ) -> ListingDetailDTO:
        listing = self._listings.read(pk=pk, sphere_id=sphere_id)
        is_author = listing.author_id == viewer_id
        if listing.status is ListingStatus.DRAFT and not is_author:
            raise NotFoundError
        hid_author = listing.author_id in self._guard.banned_user_ids(viewer_id)
        if hid_author or listing.author_id in self._guard.banning_owner_ids(viewer_id):
            # A shadowban never shows: to either side the listing looks closed.
            closed: dict[str, ListingStatus] = {"status": ListingStatus.CLOSED}
            listing = listing.model_copy(update=closed)
        own_response = (
            self._responses.read_own(listing_id=pk, user_id=viewer_id)
            if viewer_id is not None and not is_author
            else None
        )
        if (
            listing.status is ListingStatus.CLOSED
            and own_response is not None
            and own_response.stage is ListingResponseStage.WAITING
        ):
            # A real close stores this stage; a hidden listing only shows it.
            not_chosen: dict[str, ListingResponseStage] = {
                "stage": ListingResponseStage.NOT_CHOSEN
            }
            own_response = own_response.model_copy(update=not_chosen)
        return ListingDetailDTO(
            listing=listing,
            is_author=is_author,
            own_response=own_response,
            can_respond=viewer_id is not None
            and _can_respond(listing, user_id=viewer_id, own_response=own_response),
            can_hide_author=viewer_id is not None and not is_author and not hid_author,
            waiting_count=(
                self._responses.count_by_tab(pk)[ListingResponseTab.WAITING]
                if is_author
                else None
            ),
            open_for_days=LISTING_OPEN_FOR.days,
            party_members=(
                self._listings.party_member_names(listing.party_id)
                if listing.party_id is not None
                else []
            ),
        )

    def read_authored(self, *, pk: int, sphere_id: int, author_id: int) -> ListingDTO:
        return self._listings.read_authored(
            pk=pk, sphere_id=sphere_id, author_id=author_id
        )

    def search_board(
        self, *, sphere_id: int, filters: BoardFiltersDict, viewer_id: int | None
    ) -> BoardSearchDTO:
        # shortcut: search and tags filter in memory over every listing the
        # board could show; move both into SQL once a board holds ~10k.
        statuses = [ListingStatus.OPEN]
        if filters["show_closed"]:
            statuses.append(ListingStatus.CLOSED)
        rows = self._listings.board_rows(
            sphere_id=sphere_id,
            seeking=filters["seeking"],
            statuses=statuses,
            hidden_author_ids=self._guard.hidden_author_ids(viewer_id),
        )
        words = _search_key(filters["search"]).split()
        board = _BoardFacets(
            rows=[row for row in rows if _mentions_all(row, words)],
            tags=self._tags.read_all(),
            tag_ids=filters["tag_ids"],
        )
        categories = sorted(self._tags.category_names().items(), key=_by_category_name)
        return BoardSearchDTO(
            listing_ids=[row.pk for row in board.matching()],
            facets=[
                facet
                for slug, name in categories
                if (facet := board.category(slug=slug, name=name)) is not None
            ],
        )

    def read_many(self, pks: list[int]) -> list[ListingDTO]:
        return self._listings.read_many(pks)

    def contact_channels(self, user_id: int) -> list[ListingContact]:
        return self._people.contact_channels(user_id)

    def authored(self, *, sphere_id: int, author_id: int) -> list[ListingDTO]:
        return self._listings.list_authored(sphere_id=sphere_id, author_id=author_id)

    def publish(
        self, *, pk: int, sphere_id: int, author_id: int, now: datetime
    ) -> None:
        with self._transaction.atomic():
            listing = self._read_in(
                ListingStatus.DRAFT, pk=pk, sphere_id=sphere_id, author_id=author_id
            )
            self._check_open(author_id, contact=listing.contact, now=now)
            self._open(pk, author_id=author_id, now=now)
        logger.info("Listing %s published", pk)

    def close(self, *, pk: int, sphere_id: int, author_id: int) -> None:
        with self._transaction.atomic():
            self._read_in(
                ListingStatus.OPEN, pk=pk, sphere_id=sphere_id, author_id=author_id
            )
            self._listings.close(pk)
            self._dismiss_waiting([pk])
        logger.info("Listing %s closed by its author", pk)

    def reopen(self, *, pk: int, sphere_id: int, author_id: int, now: datetime) -> None:
        with self._transaction.atomic():
            listing = self._read_in(
                ListingStatus.CLOSED, pk=pk, sphere_id=sphere_id, author_id=author_id
            )
            self._check_open(author_id, contact=listing.contact, now=now)
            self._open(pk, author_id=author_id, now=now)
        logger.info("Listing %s reopened", pk)

    def close_stale(self, now: datetime) -> int:
        with self._transaction.atomic():
            pks = self._listings.close_opened_before(now - LISTING_OPEN_FOR)
            self._dismiss_waiting(pks)
        return len(pks)

    @staticmethod
    def open_for_days() -> int:
        return LISTING_OPEN_FOR.days

    def respond(
        self,
        *,
        pk: int,
        sphere_id: int,
        user_id: int,
        message: str,
        contact: ListingContact,
    ) -> None:
        self._guard.limits.check_respond(user_id)
        with self._transaction.atomic():
            # The lock orders this against a close, which dismisses everyone
            # still waiting, and against a second response from the same user.
            listing = self._listings.lock(pk=pk, sphere_id=sphere_id)
            if not _can_respond(
                listing,
                user_id=user_id,
                own_response=self._responses.read_own(listing_id=pk, user_id=user_id),
            ):
                raise ListingStatusError
            self._check_contact(user_id, contact)
            self._responses.create({
                "listing_id": pk,
                "user_id": user_id,
                "message": message,
                "contact": contact,
            })
            self._notifier.notify_listing_interested(
                ListingInterestedNotification(
                    recipient_user_id=listing.author_id,
                    listing_id=pk,
                    listing_title=listing.title,
                    responder_name=self._people.full_name(user_id),
                    message=message,
                )
            )
        logger.info("User %s responded to listing %s", user_id, pk)

    def withdraw(self, *, pk: int, sphere_id: int, user_id: int) -> None:
        with self._transaction.atomic():
            self._listings.lock(pk=pk, sphere_id=sphere_id)
            response = self._responses.read_own(listing_id=pk, user_id=user_id)
            if response is None or response.stage is not ListingResponseStage.WAITING:
                raise ListingStatusError
            self._responses.delete(response.pk)
        logger.info("User %s withdrew from listing %s", user_id, pk)

    def decline(
        self, *, pk: int, sphere_id: int, author_id: int, response_id: int, message: str
    ) -> None:
        with self._transaction.atomic():
            listing = self._listings.lock_authored(
                pk=pk, sphere_id=sphere_id, author_id=author_id
            )
            response = self._responses.read(pk=response_id, listing_id=pk)
            if response.stage is not ListingResponseStage.WAITING:
                raise ListingStatusError
            self._responses.decline(pk=response_id, message=message)
            self._notifier.notify_listing_declined(
                ListingDeclinedNotification(
                    recipient_user_id=response.user_id,
                    listing_id=pk,
                    listing_title=listing.title,
                    message=message,
                )
            )
        logger.info("Response %s to listing %s declined", response_id, pk)

    def add_to_party(
        self,
        *,
        pk: int,
        sphere_id: int,
        author_id: int,
        response_id: int,
        party_id: int | None,
    ) -> None:
        with self._transaction.atomic():
            listing = self._listings.lock_authored(
                pk=pk, sphere_id=sphere_id, author_id=author_id
            )
            response = self._responses.read(pk=response_id, listing_id=pk)
            if response.stage is not ListingResponseStage.WAITING:
                raise ListingStatusError
            if party_id is None:
                party_name = listing.title
                party_id = self._people.parties.create(
                    leader_pk=author_id, name=party_name
                )
            else:
                party_name = self._check_party(author_id, party_id).name
            self._responses.invite(pk=response_id, party_id=party_id)
            # NOTE: an active member has nothing to accept. Someone with a
            # pending invite still hears that accepting shares their contact.
            already_member = (
                self._people.parties.read_active_member_party(
                    member_pk=response.user_id, party_pk=party_id
                )
                is not None
            )
            self._people.parties.get_or_create_membership(
                party_pk=party_id, user_pk=response.user_id
            )
            if not already_member:
                self._notifier.notify_listing_party_invited(
                    ListingPartyInviteNotification(
                        recipient_user_id=response.user_id,
                        listing_id=pk,
                        listing_title=listing.title,
                        party_name=party_name,
                        author_name=listing.author_name,
                    )
                )
        logger.info(
            "Response %s to listing %s invited to party %s", response_id, pk, party_id
        )

    def responses(
        self, *, pk: int, sphere_id: int, author_id: int, tab: ListingResponseTab
    ) -> ListingResponsesDTO:
        listing = self._listings.read_authored(
            pk=pk, sphere_id=sphere_id, author_id=author_id
        )
        shadowbanned = self._guard.banned_user_ids(author_id)
        return ListingResponsesDTO(
            listing=listing,
            responses=[
                (
                    response.model_copy(update=_SHADOWBANNED)
                    if response.user_id in shadowbanned
                    else response
                )
                for response in self._responses.list_in_tab(listing_id=pk, tab=tab)
            ],
            counts=self._responses.count_by_tab(pk),
            parties=self._listings.led_parties(author_id),
        )

    def led_parties(self, author_id: int) -> list[ListingPartyChoiceDTO]:
        return self._listings.led_parties(author_id)

    def party_listings(self, *, party_id: int, viewer_id: int) -> ListingPartyDTO:
        listings = self._listings.list_for_party(party_id)
        contacts: dict[int, ListingPartyContactDTO] = {}
        for listing in listings:
            if listing.author_id == viewer_id:
                contacts |= {
                    response.user_id: response.contact
                    for response in self._responses.list_in_tab(
                        listing_id=listing.pk, tab=ListingResponseTab.JOINED
                    )
                    if response.contact is not None
                }
                continue
            own = self._responses.read_own(listing_id=listing.pk, user_id=viewer_id)
            if own is not None and own.author_contact is not None:
                contacts[listing.author_id] = own.author_contact
        return ListingPartyDTO(listings=listings, contacts=contacts)

    def _check_party(self, author_id: int, party_id: int) -> ListingPartyChoiceDTO:
        party = next(
            (p for p in self._listings.led_parties(author_id) if p.pk == party_id), None
        )
        if party is None:
            raise NotFoundError
        return party

    def _dismiss_waiting(self, listing_ids: list[int]) -> None:
        for notice in self._responses.dismiss_waiting(listing_ids):
            self._notifier.notify_listing_not_chosen(notice)

    def _read_in(
        self, status: ListingStatus, *, pk: int, sphere_id: int, author_id: int
    ) -> ListingDTO:
        listing = self._listings.lock_authored(
            pk=pk, sphere_id=sphere_id, author_id=author_id
        )
        if listing.status is not status:
            raise ListingStatusError
        return listing

    def _check_open(
        self, author_id: int, *, contact: ListingContact, now: datetime
    ) -> None:
        self._check_contact(author_id, contact)
        self._guard.limits.check_open(author_id, now=now)

    def _open(self, pk: int, *, author_id: int, now: datetime) -> None:
        self._listings.open(pk=pk, at=now)
        self._guard.limits.record_open(author_id, now=now)

    def _check_contact(self, author_id: int, contact: ListingContact) -> None:
        if contact not in self.contact_channels(author_id):
            raise ListingContactMissingError(contact)


def _openings_key(author_id: int) -> str:
    return f"listing-openings:{author_id}"


def _refuse(
    wait: timedelta | None, *, user_id: int, limit: ListingLimit, level: int
) -> None:
    if wait is None:
        return
    logger.log(level, "User %s is over the %s limit; retry in %s", user_id, limit, wait)
    raise ListingThrottledError(limit=limit, retry_in=wait)


def _wait(
    times: list[datetime], *, window: timedelta, limit: int, now: datetime
) -> timedelta | None:
    """How long until `times` leaves room in `window` for one more; None if it has."""
    inside = sorted(at for at in times if at > now - window)
    if len(inside) < limit:
        return None
    return inside[-limit] + window - now


def _can_respond(
    listing: ListingDTO, *, user_id: int, own_response: ListingResponseDTO | None
) -> bool:
    return (
        listing.status is ListingStatus.OPEN
        and listing.author_id != user_id
        and own_response is None
    )


def _changes(
    listing: ListingDTO, *, data: ListingWriteDict, tag_ids: list[int]
) -> bool:
    # The DTO carries the stored image URL, not an upload to compare against.
    edited = {field: value for field, value in data.items() if field != "header_image"}
    return listing.model_copy(update=edited) != listing or set(tag_ids) != {
        tag.pk for tag in listing.tags
    }


def _by_name(tag: TagDTO) -> str:
    return tag.name.casefold()


def _by_category_name(item: tuple[str, str]) -> str:
    return item[1].casefold()
