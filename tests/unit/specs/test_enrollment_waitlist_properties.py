"""Rules of a freed seat and of a claim on an offered seat.

Each property states one rule `decide_freed_seat`, `decide_claim` or
`offer_lapsed` keeps for every session, every offer and every moment.
`HYPOTHESIS_PROFILE=crosshair` solves for a counterexample instead of drawing
random ones.
"""

from datetime import UTC, datetime, timedelta

from hypothesis import assume, example, given
from hypothesis import strategies as st

from ludamus.pacts.enrollment import (
    UNLIMITED_SLOTS,
    OfferDTO,
    PromotionMode,
    PromotionStateDTO,
    WaitingParticipantDTO,
)
from ludamus.specs.enrollment import (
    Claimed,
    ClaimExpired,
    ClashReleased,
    HostReleased,
    NobodyFits,
    SeatsConfirmed,
    SeatsOffered,
    SessionStarted,
    decide_claim,
    decide_freed_seat,
    offer_lapsed,
    select_promotable_parties,
)
from tests.unit.factories import promotion_state

_NOW = datetime(2026, 6, 4, 12, 0, tzinfo=UTC)
_USERS = range(1, 5)

# NOTE: minutes around one moment, so a start, a deadline and a claim window
# often land exactly on each other.
_offsets = st.integers(min_value=-90, max_value=90).map(
    lambda minutes: timedelta(minutes=minutes)
)
_windows = st.integers(min_value=1, max_value=90).map(
    lambda minutes: timedelta(minutes=minutes)
)
_people = st.frozensets(st.sampled_from(_USERS), max_size=3)


def _waiter(user_id: int) -> WaitingParticipantDTO:
    return WaitingParticipantDTO(
        participation_id=100 + user_id,
        user_id=user_id,
        sponsor_id=None,
        full_name=f"user-{user_id}",
        email=f"u{user_id}@example.com",
        creation_time=_NOW + timedelta(minutes=user_id),
        has_conflict=False,
        owner_slots_remaining=UNLIMITED_SLOTS,
        holds_event_seat=False,
        recipient_user_id=user_id,
    )


def _session(
    *,
    starts_in: timedelta,
    mode: PromotionMode = PromotionMode.OFFER_CLAIM,
    window: timedelta = timedelta(minutes=30),
    waiters: int = 1,
    seats: int = 1,
) -> PromotionStateDTO:
    return promotion_state(
        [_waiter(user_id) for user_id in range(1, waiters + 1)], seats=seats
    ).model_copy(
        update={
            "start_time": _NOW + starts_in,
            "promotion_mode": mode,
            "offer_claim_window": window,
        }
    )


_sessions = st.builds(
    _session,
    starts_in=_offsets,
    mode=st.sampled_from(PromotionMode),
    window=_windows,
    waiters=st.integers(min_value=0, max_value=3),
    seats=st.integers(min_value=0, max_value=3),
)

# Not started, with a waiter and a seat for them: somebody is always promoted.
_open_sessions = st.builds(
    _session,
    starts_in=_windows,
    mode=st.sampled_from(PromotionMode),
    window=_windows,
    waiters=st.integers(min_value=1, max_value=3),
    seats=st.integers(min_value=1, max_value=3),
)
_spare = st.integers(min_value=0, max_value=30).map(
    lambda minutes: timedelta(minutes=minutes)
)


def _offer(
    *,
    expires_in: timedelta = timedelta(minutes=30),
    users: frozenset[int] = frozenset({1, 2}),
    hosts: frozenset[int] = frozenset(),
) -> OfferDTO:
    user_ids = sorted(users)
    return OfferDTO(
        session_id=1,
        session_title="S",
        event_slug="ev",
        participant_ids=[100 + user_id for user_id in user_ids],
        user_ids=user_ids,
        recipients=user_ids,
        offer_expires_at=_NOW + expires_in,
        host_ids=hosts,
    )


_offers = st.builds(
    _offer,
    expires_in=_offsets,
    users=st.frozensets(st.sampled_from(_USERS), min_size=1, max_size=3),
    hosts=_people,
)


class TestFreedSeat:
    @given(state=_sessions)
    @example(state=_session(starts_in=timedelta(0)))
    def test_a_session_that_has_started_promotes_nobody(
        self, state: PromotionStateDTO
    ) -> None:
        assume(state.start_time <= _NOW)

        assert decide_freed_seat(state, now=_NOW) == SessionStarted()

    @given(state=_open_sessions, empty=st.sampled_from(["seats", "waiters"]))
    @example(state=_session(starts_in=timedelta(minutes=1)), empty="seats")
    def test_before_the_start_nobody_fitting_promotes_nobody(
        self, state: PromotionStateDTO, empty: str
    ) -> None:
        state = state.model_copy(
            update=(
                {"waiting": []}
                if empty == "waiters"
                else {"host_ids": frozenset(_USERS)}
            )
        )

        assert decide_freed_seat(state, now=_NOW) == NobodyFits()

    @given(state=_open_sessions)
    @example(state=_session(starts_in=timedelta(minutes=1), waiters=2, seats=2))
    def test_a_promotion_seats_exactly_the_parties_that_fit(
        self, state: PromotionStateDTO
    ) -> None:
        decision = decide_freed_seat(state, now=_NOW)

        assert isinstance(decision, (SeatsConfirmed, SeatsOffered))
        assert decision.parties == select_promotable_parties(state)
        assert decision.parties

    @given(state=_sessions)
    @example(state=_session(starts_in=timedelta(hours=1)))
    def test_auto_mode_never_makes_an_offer(self, state: PromotionStateDTO) -> None:
        state = state.model_copy(update={"promotion_mode": PromotionMode.AUTO})

        assert not isinstance(decide_freed_seat(state, now=_NOW), SeatsOffered)

    @given(state=_open_sessions, spare=_spare)
    @example(
        state=_session(starts_in=timedelta(minutes=30), window=timedelta(minutes=30)),
        spare=timedelta(0),
    )
    def test_an_offer_lasts_the_claim_window_and_ends_by_the_start(
        self, state: PromotionStateDTO, spare: timedelta
    ) -> None:
        window = state.start_time - _NOW - spare
        assume(window > timedelta(0))
        state = state.model_copy(
            update={
                "promotion_mode": PromotionMode.OFFER_CLAIM,
                "offer_claim_window": window,
            }
        )

        decision = decide_freed_seat(state, now=_NOW)

        assert decision == SeatsOffered(
            select_promotable_parties(state), expires_at=_NOW + window
        )
        assert decision.expires_at <= state.start_time

    @given(state=_open_sessions)
    @example(
        state=_session(starts_in=timedelta(minutes=29), window=timedelta(minutes=30))
    )
    @example(
        state=_session(starts_in=timedelta(minutes=30), window=timedelta(minutes=30))
    )
    def test_only_an_offer_that_would_outlive_the_start_seats_at_once_in_offer_mode(
        self, state: PromotionStateDTO
    ) -> None:
        state = state.model_copy(update={"promotion_mode": PromotionMode.OFFER_CLAIM})
        outlives = _NOW + state.offer_claim_window > state.start_time

        decision = decide_freed_seat(state, now=_NOW)

        assert isinstance(decision, SeatsConfirmed) is outlives
        assert isinstance(decision, SeatsOffered) is not outlives


class TestClaim:
    @given(offer=_offers, clashing=_people)
    @example(
        offer=_offer(expires_in=timedelta(minutes=-1), hosts=frozenset({1})),
        clashing=frozenset({2}),
    )
    def test_a_claim_past_the_deadline_expires_and_writes_nothing(
        self, offer: OfferDTO, clashing: frozenset[int]
    ) -> None:
        assume(offer.offer_expires_at < _NOW)

        decision = decide_claim(offer, clashing=clashing, now=_NOW)

        assert decision == ClaimExpired()
        assert decision.reason == "expired"
        assert not decision.refill

    @given(offer=_offers, clashing=_people)
    @example(offer=_offer(expires_in=timedelta(0)), clashing=frozenset())
    def test_a_claim_on_the_deadline_still_counts(
        self, offer: OfferDTO, clashing: frozenset[int]
    ) -> None:
        assume(offer.offer_expires_at >= _NOW)

        assert decide_claim(offer, clashing=clashing, now=_NOW) != ClaimExpired()

    @given(offer=_offers, clashing=_people)
    @example(offer=_offer(hosts=frozenset({2, 4})), clashing=frozenset({1}))
    def test_a_host_among_the_claimers_releases_the_whole_offer(
        self, offer: OfferDTO, clashing: frozenset[int]
    ) -> None:
        offer = offer.model_copy(
            update={
                "offer_expires_at": max(offer.offer_expires_at, _NOW),
                "host_ids": offer.host_ids | {offer.user_ids[0]},
            }
        )
        hosting = offer.host_ids & set(offer.user_ids)

        decision = decide_claim(offer, clashing=clashing, now=_NOW)

        assert decision == HostReleased(hosting=hosting)
        assert decision.reason == "host"
        assert decision.refill

    @given(offer=_offers, clashing=st.frozensets(st.sampled_from(_USERS), min_size=1))
    @example(offer=_offer(hosts=frozenset({4})), clashing=frozenset({1}))
    def test_a_clash_releases_the_whole_offer_nobody_in_it_hosts(
        self, offer: OfferDTO, clashing: frozenset[int]
    ) -> None:
        offer = offer.model_copy(
            update={
                "offer_expires_at": max(offer.offer_expires_at, _NOW),
                "host_ids": offer.host_ids - set(offer.user_ids),
            }
        )

        decision = decide_claim(offer, clashing=clashing, now=_NOW)

        assert decision == ClashReleased(clashing=clashing)
        assert decision.reason == "conflict"
        assert decision.refill

    @given(offer=_offers)
    @example(offer=_offer())
    def test_an_offer_in_time_with_no_host_and_no_clash_is_claimed(
        self, offer: OfferDTO
    ) -> None:
        offer = offer.model_copy(
            update={
                "offer_expires_at": max(offer.offer_expires_at, _NOW),
                "host_ids": offer.host_ids - set(offer.user_ids),
            }
        )

        decision = decide_claim(offer, clashing=frozenset(), now=_NOW)

        assert decision == Claimed()
        assert decision.reason is None
        assert not decision.refill

    @given(offer=_offers, clashing=_people)
    @example(offer=_offer(expires_in=timedelta(0)), clashing=frozenset())
    def test_the_sweep_drops_an_offer_exactly_when_a_claim_on_it_expires(
        self, offer: OfferDTO, clashing: frozenset[int]
    ) -> None:
        expired = decide_claim(offer, clashing=clashing, now=_NOW) == ClaimExpired()

        assert offer_lapsed(offer.offer_expires_at, now=_NOW) is expired
