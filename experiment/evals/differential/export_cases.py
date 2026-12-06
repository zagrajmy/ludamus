#!/usr/bin/env python3
"""Export Hypothesis-generated cases of the Django app's pure rules for the TS port.

Each fixture under packages/core/test/fixtures/differential holds the inputs
Hypothesis drew (fixed seed) and what the real Python returned for them, in
the camelCase shape the TypeScript schemas decode. The vitest replay runs
every case through the port and asserts the same answer.

Run from the repository root:

    .venv/bin/python experiment/evals/differential/export_cases.py

Rules that live inside IO-bearing classes (the promotion service) are driven
through their real methods with in-memory fakes standing in for the ORM, the
clock and the token source; nothing touches a database.

"""

from __future__ import annotations

import json
import logging
import os
import re
import sys
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta, tzinfo
from importlib import import_module
from pathlib import Path
from types import SimpleNamespace
from typing import TYPE_CHECKING
from unittest.mock import patch
from zoneinfo import ZoneInfo

# NOTE: the Django-bound modules (models, repositories, forms) cannot be
# imported before _boot() configures settings, so only the pure layers load here.
sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "src"))

import django
from django import forms
from django.http import QueryDict
from django.utils import translation
from hypothesis import HealthCheck, Phase, given, seed, settings
from hypothesis import strategies as st

from ludamus.gates.web.django.dynamic_fields import (
    answered_value,
    build_dynamic_fields,
    dynamic_fields_form,
    fold_custom_answers,
    merge_custom,
    split_stored,
    unfold_custom_answers,
)
from ludamus.mills import enrollment as enrollment_mills
from ludamus.mills.enrollment_member import (
    MemberEnrollmentPeers,
    MemberEnrollmentService,
)
from ludamus.mills.enrollment_member_options import can_join_waitlist, person_field
from ludamus.mills.enrollment_windows import (
    EnrollmentPolicy,
    restricts_everyone,
    viewer_access,
)
from ludamus.pacts import durations, slugs
from ludamus.pacts.availability import offered_parts_by_day, part_window, programme_date
from ludamus.pacts.enrollment import (
    UNLIMITED_SLOTS,
    EnrollmentWindowSnapshot,
    MembershipAPIError,
    OfferDTO,
    OfferNotification,
    PromotionMode,
    PromotionNotification,
    PromotionStateDTO,
    SeatHoldRequest,
    SessionSeatingDTO,
    SessionSeatsDTO,
    UserEnrollmentConfigData,
    WaitingParticipantDTO,
    allowance_windows,
    distinct_recipients,
    open_windows,
)
from ludamus.pacts.enrollment_member import (
    INCLUDE_VALUE,
    EnrollHelp,
    MemberEnrollError,
    MemberEnrollSubmission,
    NothingToChangeError,
    RosterMember,
    SeatsShortError,
)
from ludamus.pacts.fields import OrganizerFieldDTO, OrganizerFieldOptionDTO
from ludamus.pacts.sessions import MIDNIGHT, PROGRAMME_DAYS, DayTurnover
from ludamus.specs.enrollment import is_valid_window_period, select_promotable_parties
from ludamus.specs.proposal import carried_answers

if TYPE_CHECKING:
    from collections.abc import Callable, Generator
    from types import ModuleType

    from ludamus.links.db.django import models
    from ludamus.pacts.party import PartyEnrolledNotification

type Json = bool | int | float | str | list[Json] | dict[str, Json] | None
type Case = dict[str, Json]

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / "experiment" / "packages" / "core" / "test" / "fixtures" / "differential"
SEED = 20261030
EXAMPLES = 300
OFFER_CODE = "t"


def _load_env() -> None:
    for raw in (ROOT / ".env.e2e").read_text().splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip("'\""))


def _boot() -> None:
    _load_env()
    django.setup()
    logging.disable(logging.CRITICAL)
    translation.activate("en")
    _card_stats()


def _models() -> ModuleType:
    return import_module("ludamus.links.db.django.models")


def _card_stats() -> Callable[..., object]:
    return import_module("ludamus.links.db.django.repositories.event").card_stats


def _client_ip_helper() -> Callable[[SimpleNamespace], str]:
    return import_module("ludamus.gates.web.django.helpers").get_client_ip


def _requirement_dto() -> Callable[..., object]:
    return import_module("ludamus.pacts.proposal_categories").SessionFieldRequirementDTO


def _propose_forms() -> ModuleType:
    return import_module("ludamus.gates.web.django.event.propose_forms")


BASE = datetime(2026, 6, 4, 12, 0, tzinfo=UTC)
USERS = range(1, 7)


def iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    utc = value.astimezone(UTC)
    return utc.strftime("%Y-%m-%dT%H:%M:%S.") + f"{utc.microsecond // 1000:03d}Z"


def millis(value: timedelta) -> int:
    return int(value.total_seconds() * 1000)


def write(name: str, *, python: str, cases: list[Case]) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    body = ",\n".join(json.dumps(case, sort_keys=True) for case in cases)
    header = json.dumps({"function": name, "python": python, "seed": SEED})
    (OUT / f"{name}.json").write_text(header[:-1] + ', "cases": [\n' + body + "\n]}\n")
    sys.stdout.write(f"{name}: {len(cases)} cases\n")


def collect[T](
    name: str,
    *,
    python: str,
    strategy: st.SearchStrategy[T],
    run: Callable[[T], Case],
    examples: int = EXAMPLES,
) -> None:
    cases: dict[str, Case] = {}

    @seed(SEED)
    @settings(
        max_examples=examples,
        database=None,
        deadline=None,
        phases=[Phase.generate],
        suppress_health_check=list(HealthCheck),
    )
    @given(strategy)
    def gather(value: T) -> None:
        case = run(value)
        cases.setdefault(json.dumps(case["input"], sort_keys=True), case)

    gather()
    write(name, python=python, cases=list(cases.values()))


def frozen_datetime(now: datetime) -> type[datetime]:
    class Frozen(datetime):
        @classmethod
        def now(cls, tz: tzinfo | None = None) -> datetime:
            return now if tz is None else now.astimezone(tz)

    return Frozen


class FakeTransaction:
    @staticmethod
    @contextmanager
    def atomic() -> Generator[None]:
        yield


# ---------------------------------------------------------------- promotion


@st.composite
def promotion_states(draw: st.DrawFn) -> PromotionStateDTO:
    user_ids = draw(st.lists(st.sampled_from(USERS), unique=True, max_size=6))
    values = [-1, 0, 1, 2, 3, UNLIMITED_SLOTS]
    slots = {user: draw(st.sampled_from(values)) for user in USERS}
    waiting = []
    for order, user_id in enumerate(user_ids):
        sponsor_id = draw(
            st.none() | st.sampled_from([u for u in USERS if u != user_id])
        )
        recipient = sponsor_id if sponsor_id is not None else user_id
        consistent = draw(st.sampled_from([True, True, True, False]))
        waiting.append(
            WaitingParticipantDTO(
                participation_id=order + 1,
                user_id=user_id,
                party_id=draw(st.none() | st.sampled_from([1, 2])),
                sponsor_id=sponsor_id,
                full_name=f"user-{user_id}",
                email=f"u{user_id}@example.com",
                creation_time=BASE + timedelta(minutes=order),
                has_conflict=draw(st.sampled_from([False, False, False, True])),
                holds_event_seat=draw(st.sampled_from([False, False, True])),
                owner_slots_remaining=(
                    slots[recipient] if consistent else draw(st.sampled_from(values))
                ),
                recipient_user_id=recipient,
            )
        )
    return PromotionStateDTO(
        session_id=1,
        session_title="S",
        event_slug="ev",
        start_time=BASE + timedelta(hours=draw(st.integers(0, 72))),
        promotion_mode=draw(st.sampled_from(list(PromotionMode))),
        offer_claim_window=timedelta(hours=draw(st.sampled_from([0, 1, 24, 48]))),
        host_ids=frozenset(draw(st.sets(st.sampled_from(USERS), max_size=2))),
        seats=SessionSeatsDTO(
            participants_limit=draw(st.integers(0, 6) | st.integers(1, 6)),
            seating_percentage=None,
            enrolled_count=0,
        ),
        waiting=waiting,
        shadowbanned_user_ids=frozenset(
            draw(st.sets(st.sampled_from(USERS), max_size=2))
        ),
    )


def participant_json(p: WaitingParticipantDTO) -> Case:
    return {
        "participationId": p.participation_id,
        "userId": p.user_id,
        "partyId": p.party_id,
        "sponsorId": p.sponsor_id,
        "fullName": p.full_name,
        "email": p.email,
        "creationTime": iso(p.creation_time),
        "hasConflict": p.has_conflict,
        "holdsEventSeat": p.holds_event_seat,
        "ownerSlotsRemaining": p.owner_slots_remaining,
        "recipientUserId": p.recipient_user_id,
    }


def state_json(state: PromotionStateDTO) -> Case:
    return {
        "sessionId": state.session_id,
        "sessionTitle": state.session_title,
        "eventSlug": state.event_slug,
        "startTime": iso(state.start_time),
        "promotionMode": state.promotion_mode.value,
        "offerClaimWindow": millis(state.offer_claim_window),
        "hostIds": sorted(state.host_ids),
        "availableSeats": state.seats.seats_left,
        "waiting": [participant_json(p) for p in state.waiting],
        "shadowbannedUserIds": sorted(state.shadowbanned_user_ids),
    }


def export_select_promotable_parties() -> None:
    def run(state: PromotionStateDTO) -> Case:
        parties = select_promotable_parties(state)
        return {
            "input": state_json(state),
            "output": [[p.participation_id for p in party] for party in parties],
        }

    collect(
        "select_promotable_parties",
        python="ludamus.specs.enrollment.select_promotable_parties",
        strategy=promotion_states(),
        run=run,
        examples=500,
    )


class RecordingPromotions:
    def __init__(
        self,
        state: PromotionStateDTO | None,
        offer: OfferDTO | None,
        conflicted: frozenset[int] = frozenset(),
    ) -> None:
        self.state = state
        self.offer_dto = offer
        self.conflicted = conflicted
        self.writes: list[Case] = []
        self.reads: list[int | str] = []

    def lock_and_read_state(self, session_id: int) -> PromotionStateDTO | None:
        self.reads.append(session_id)
        return self.state

    def confirm(self, participation_ids: list[int]) -> None:
        self.writes.append(
            {"op": "confirm", "participationIds": list(participation_ids)}
        )

    def offer(
        self,
        participation_ids: list[int],
        *,
        offered_at: datetime,
        offer_expires_at: datetime,
        claim_token: str,
    ) -> None:
        self.writes.append(
            {
                "op": "offer",
                "participationIds": list(participation_ids),
                "offeredAt": iso(offered_at),
                "offerExpiresAt": iso(offer_expires_at),
                "claimToken": claim_token,
            }
        )

    def read_offer_by_token(self, token: str) -> OfferDTO | None:
        self.reads.append(token)
        return self.offer_dto

    def read_offer_by_participation(self, participation_id: int) -> OfferDTO | None:
        self.reads.append(participation_id)
        return self.offer_dto

    def mark_claimed(
        self, participation_ids: list[int], *, claimed_at: datetime
    ) -> None:
        self.writes.append(
            {
                "op": "markClaimed",
                "participationIds": list(participation_ids),
                "claimedAt": iso(claimed_at),
            }
        )

    def conflicted_user_ids(self, *, session_id: int, user_ids: list[int]) -> set[int]:
        self.reads.extend([session_id, *user_ids])
        return self.conflicted.intersection(user_ids)

    def drop(self, participation_ids: list[int]) -> None:
        self.writes.append({"op": "drop", "participationIds": list(participation_ids)})


class RecordingNotifier:
    def __init__(self) -> None:
        self.sent: list[Case] = []

    def notify_promoted(self, n: PromotionNotification) -> None:
        self.sent.append({"kind": "promoted", **_notification(n)})

    def notify_offered(self, n: OfferNotification) -> None:
        self.sent.append(
            {
                "kind": "offered",
                **_notification(n),
                "claimToken": n.claim_token,
                "offerExpiresAt": iso(n.offer_expires_at),
            }
        )

    def notify_offer_expired(self, n: PromotionNotification) -> None:
        self.sent.append({"kind": "offerExpired", **_notification(n)})


def _notification(n: PromotionNotification | OfferNotification) -> Case:
    return {
        "recipientUserId": n.recipient_user_id,
        "sessionId": n.session_id,
        "sessionTitle": n.session_title,
        "eventSlug": n.event_slug,
    }


class RecordingScheduler:
    def __init__(self) -> None:
        self.expiries: list[Case] = []

    def schedule_expiry(self, *, participation_id: int, run_at: datetime) -> None:
        self.expiries.append(
            {"participationId": participation_id, "runAt": iso(run_at)}
        )


def _service(
    repo: RecordingPromotions,
) -> tuple[
    enrollment_mills.WaitlistPromotionService, RecordingNotifier, RecordingScheduler
]:
    notifier = RecordingNotifier()
    scheduler = RecordingScheduler()
    service = enrollment_mills.WaitlistPromotionService(
        FakeTransaction(), repo, notifier, scheduler
    )
    return service, notifier, scheduler


@contextmanager
def _clock_and_tokens(now: datetime) -> Generator[None]:
    counter = iter(range(1, 1000))
    with (
        patch.object(enrollment_mills, "_now", lambda: now),
        patch.object(
            enrollment_mills, "mint_claim_token", lambda: f"token-{next(counter)}"
        ),
    ):
        yield


def export_fill_freed_seats() -> None:
    @st.composite
    def cases(draw: st.DrawFn) -> tuple[PromotionStateDTO | None, datetime]:
        state = draw(
            st.sampled_from([True, False, False, False]).flatmap(
                lambda gone: st.none() if gone else promotion_states()
            )
        )
        now = BASE + timedelta(hours=draw(st.integers(-48, 72)))
        return state, now

    def run(value: tuple[PromotionStateDTO | None, datetime]) -> Case:
        state, now = value
        repo = RecordingPromotions(state, None)
        service, notifier, scheduler = _service(repo)
        with _clock_and_tokens(now):
            result = service.fill_freed_seats(session_id=1)
        return {
            "input": {
                "state": None if state is None else state_json(state),
                "now": iso(now),
            },
            "output": {
                "promoted": result.promoted,
                "offered": result.offered,
                "writes": repo.writes,
                "notifications": notifier.sent,
                "expiries": scheduler.expiries,
            },
        }

    collect(
        "fill_freed_seats",
        python="ludamus.mills.enrollment.WaitlistPromotionService.fill_freed_seats",
        strategy=cases(),
        run=run,
        examples=500,
    )


type OfferCase = tuple[str, OfferDTO | None, datetime, frozenset[int]]


def export_offer_resolution() -> None:
    @st.composite
    def cases(draw: st.DrawFn) -> OfferCase:
        offer = draw(
            st.none()
            | st.builds(
                lambda ids, recipients, minutes, hosts: OfferDTO(
                    session_id=1,
                    session_title="S",
                    event_slug="ev",
                    participant_ids=ids,
                    user_ids=ids,
                    host_ids=hosts,
                    recipients=recipients,
                    offer_expires_at=BASE + timedelta(minutes=minutes),
                ),
                st.lists(st.integers(1, 6), unique=True, min_size=1, max_size=3),
                st.lists(st.integers(1, 6), unique=True, max_size=3),
                st.integers(-3, 3),
                st.sampled_from([frozenset(), frozenset(), frozenset()])
                | st.frozensets(st.integers(1, 6), max_size=2),
            )
        )
        op = draw(st.sampled_from(["claim", "expire", "decline"]))
        now = BASE + timedelta(minutes=draw(st.integers(-3, 3)))
        conflicted = draw(
            st.sampled_from([frozenset(), frozenset()])
            | st.frozensets(st.integers(1, 6), max_size=2)
        )
        return op, offer, now, conflicted

    def run(value: OfferCase) -> Case:
        op, offer, now, conflicted = value
        repo = RecordingPromotions(None, offer, conflicted)
        service, notifier, _scheduler = _service(repo)
        with _clock_and_tokens(now):
            if op == "claim":
                claim = service.claim_offer(token=OFFER_CODE)
                result: Case = {
                    "claim": {
                        "success": claim.success,
                        "sessionId": claim.session_id,
                        "eventSlug": claim.event_slug,
                        "reason": claim.reason,
                    }
                }
            elif op == "decline":
                claim = service.decline_offer(token=OFFER_CODE)
                result = {
                    "claim": {
                        "success": claim.success,
                        "sessionId": claim.session_id,
                        "eventSlug": claim.event_slug,
                        "reason": claim.reason,
                    }
                }
            else:
                expired = service.expire_offer(participation_id=1)
                result = {"promoted": expired.promoted, "offered": expired.offered}
        return {
            "input": {
                "op": op,
                "now": iso(now),
                "conflictedUserIds": sorted(conflicted),
                "offer": (
                    None
                    if offer is None
                    else {
                        "sessionId": offer.session_id,
                        "sessionTitle": offer.session_title,
                        "eventSlug": offer.event_slug,
                        "participantIds": offer.participant_ids,
                        "userIds": offer.user_ids,
                        "hostIds": sorted(offer.host_ids),
                        "recipients": offer.recipients,
                        "offerExpiresAt": iso(offer.offer_expires_at),
                    }
                ),
            },
            "output": {**result, "writes": repo.writes, "notifications": notifier.sent},
        }

    collect(
        "offer_resolution",
        python="ludamus.mills.enrollment.WaitlistPromotionService.claim_offer/decline_offer/expire_offer",
        strategy=cases(),
        run=run,
        examples=250,
    )


def export_distinct_recipients() -> None:
    collect(
        "distinct_recipients",
        python="ludamus.pacts.enrollment.distinct_recipients",
        strategy=st.lists(st.integers(1, 6), max_size=8),
        run=lambda ids: {"input": ids, "output": distinct_recipients(ids)},
    )


def export_is_valid_window_period() -> None:
    def run(value: tuple[int, int]) -> Case:
        start = BASE + timedelta(minutes=value[0])
        end = BASE + timedelta(minutes=value[1])
        return {
            "input": {"startTime": iso(start), "endTime": iso(end)},
            "output": is_valid_window_period(start_time=start, end_time=end),
        }

    collect(
        "is_valid_window_period",
        python="ludamus.specs.enrollment.is_valid_window_period",
        strategy=st.tuples(st.integers(-120, 120), st.integers(-120, 120)),
        run=run,
    )


# ------------------------------------------------------------------ windows


@dataclass(frozen=True)
class Window:
    pk: int
    start_time: datetime
    end_time: datetime
    percentage_slots: int
    restrict_to_configured_users: bool
    allow_anonymous_enrollment: bool
    max_waitlist_sessions: int
    limit_to_end_time: bool


EPOCH = datetime(2026, 6, 1, tzinfo=UTC)


@st.composite
def windows(draw: st.DrawFn, max_size: int = 4) -> list[Window]:
    count = draw(st.integers(0, max_size))
    result = []
    for pk in range(1, count + 1):
        start = draw(st.integers(0, 48))
        length = draw(st.integers(1, 48))
        result.append(
            Window(
                pk=pk,
                start_time=EPOCH + timedelta(hours=start),
                end_time=EPOCH + timedelta(hours=start + length),
                percentage_slots=draw(
                    st.sampled_from([1, 33, 50, 99, 100]) | st.integers(1, 100)
                ),
                restrict_to_configured_users=draw(st.booleans()),
                allow_anonymous_enrollment=draw(st.booleans()),
                max_waitlist_sessions=draw(st.integers(0, 10)),
                limit_to_end_time=draw(st.booleans()),
            )
        )
    return result


def window_json(w: Window) -> Case:
    return {
        "pk": w.pk,
        "startTime": iso(w.start_time),
        "endTime": iso(w.end_time),
        "percentageSlots": w.percentage_slots,
        "restrictToConfiguredUsers": w.restrict_to_configured_users,
        "allowAnonymousEnrollment": w.allow_anonymous_enrollment,
        "maxWaitlistSessions": w.max_waitlist_sessions,
        "limitToEndTime": w.limit_to_end_time,
    }


limits = st.integers(0, 10) | st.integers(0, 500)


def policy_json(policy: EnrollmentPolicy, *, limit: int, enrolled: int) -> Case:
    seating = policy.seating_window
    return {
        "windowIds": [w.pk for w in policy.windows],
        "canEnroll": policy.can_enroll,
        "seatingWindowId": None if seating is None else seating.pk,
        "percentageSlots": policy.percentage_slots,
        "maxWaitlistSessions": policy.max_waitlist_sessions,
        "requiresSlotAllowance": policy.requires_slot_allowance,
        "effectiveParticipantsLimit": policy.effective_participants_limit(
            participants_limit=limit
        ),
        "isFull": policy.is_full(participants_limit=limit, enrolled_count=enrolled),
        "availableSlots": policy.available_slots(
            participants_limit=limit, enrolled_count=enrolled
        ),
    }


def export_enrollment_policy() -> None:
    def run(value: tuple[list[Window], bool, int, int]) -> Case:
        listed, configured, limit, enrolled = value
        return {
            "input": {
                "windows": [window_json(w) for w in listed],
                "isConfiguredUser": configured,
                "participantsLimit": limit,
                "enrolledCount": enrolled,
            },
            "output": {
                "forActor": policy_json(
                    EnrollmentPolicy.for_actor(listed, is_configured_user=configured),
                    limit=limit,
                    enrolled=enrolled,
                ),
                "forGuest": policy_json(
                    EnrollmentPolicy.for_guest(listed), limit=limit, enrolled=enrolled
                ),
                "forAnonymous": policy_json(
                    EnrollmentPolicy.for_anonymous(listed),
                    limit=limit,
                    enrolled=enrolled,
                ),
                "restrictsEveryone": restricts_everyone(listed),
            },
        }

    collect(
        "enrollment_policy",
        python="ludamus.mills.enrollment_windows.EnrollmentPolicy",
        strategy=st.tuples(
            windows(), st.booleans(), limits, st.integers(0, 12) | st.integers(0, 600)
        ),
        run=run,
    )


def export_viewer_access() -> None:
    def run(value: tuple[list[Window], set[int], int]) -> Case:
        listed, passes, hour = value
        now = EPOCH + timedelta(hours=hour)
        access = viewer_access(
            windows=listed, configured_window_ids=frozenset(passes), now=now
        )
        return {
            "input": {
                "windows": [window_json(w) for w in listed],
                "configuredWindowIds": sorted(passes),
                "now": iso(now),
            },
            "output": {
                "openWindowIds": sorted(access.open_window_ids),
                "opensAt": iso(access.opens_at),
                "canEnrollNow": access.can_enroll_now,
            },
        }

    collect(
        "viewer_access",
        python="ludamus.mills.enrollment_windows.viewer_access",
        strategy=st.tuples(windows(), st.sets(st.integers(1, 4)), st.integers(0, 96)),
        run=run,
    )


def _config(w: Window) -> models.EnrollmentConfig:
    return _models().EnrollmentConfig(
        pk=w.pk,
        start_time=w.start_time,
        end_time=w.end_time,
        percentage_slots=w.percentage_slots,
        limit_to_end_time=w.limit_to_end_time,
        restrict_to_configured_users=w.restrict_to_configured_users,
        allow_anonymous_enrollment=w.allow_anonymous_enrollment,
        max_waitlist_sessions=w.max_waitlist_sessions,
    )


def export_window_eligibility() -> None:
    def run(value: tuple[list[Window], int, int, int | None, int]) -> Case:
        listed, hour, limit, start_hour, enrolled = value
        now = EPOCH + timedelta(hours=hour)
        start = None if start_hour is None else EPOCH + timedelta(hours=start_hour)
        configs = [_config(w) for w in listed]
        active = open_windows(configs, now=now)
        eligible = [
            c for c in active if c.can_seat(participants_limit=limit, start_time=start)
        ]
        allowance = allowance_windows(configs, now=now)
        seats = _card_stats()(
            participants_limit=limit,
            start_time=start,
            enrolled_count=enrolled,
            waiting_count=0,
            configs=configs,
            now=now,
        )
        effective = seats.effective_participants_limit
        return {
            "input": {
                "windows": [window_json(w) for w in listed],
                "now": iso(now),
                "participantsLimit": limit,
                "sessionStartTime": iso(start),
                "enrolledCount": enrolled,
            },
            "output": {
                "activeIds": [c.pk for c in active],
                "canSeatIds": [
                    c.pk
                    for c in configs
                    if c.can_seat(participants_limit=limit, start_time=start)
                ],
                "eligibleIds": [c.pk for c in eligible],
                "allowanceIds": [c.pk for c in allowance],
                "effectiveParticipantsLimit": effective,
                "seatsLeft": seats.seats_left,
                "isFull": seats.is_full,
            },
        }

    collect(
        "window_eligibility",
        python=(
            "ludamus.pacts.enrollment.open_windows/allowance_windows"
            " + links.db.django.repositories.event.card_stats"
        ),
        strategy=st.tuples(
            windows(),
            st.integers(0, 96),
            st.integers(0, 10) | st.integers(0, 200),
            st.none() | st.integers(0, 96),
            st.integers(0, 12),
        ),
        run=run,
    )


def export_membership_lookup() -> None:
    @st.composite
    def cases(draw: st.DrawFn) -> Case:
        existing = draw(
            st.none()
            | st.fixed_dictionaries(
                {
                    "allowedSlots": st.integers(0, 3),
                    "lastCheck": st.none() | st.integers(0, 30),
                }
            )
        )
        return {"existing": existing, "apiAnswer": draw(st.none() | st.integers(0, 3))}

    def run(value: Case) -> Case:
        now = BASE
        existing = value["existing"]
        answer = value["apiAnswer"]
        calls: list[str] = []
        writes: list[Case] = []

        class TicketApi:
            @staticmethod
            def fetch_membership_count(email: str) -> int:
                calls.append(email)
                if answer is None:
                    raise MembershipAPIError
                return answer

        class Repo:
            @staticmethod
            def update_user_config(config: SimpleNamespace) -> None:
                writes.append(
                    {
                        "op": "update",
                        "allowedSlots": config.allowed_slots,
                        "lastCheck": iso(config.last_check),
                    }
                )

            @staticmethod
            def create_user_config(data: UserEnrollmentConfigData) -> SimpleNamespace:
                writes.append(
                    {
                        "op": "create",
                        "allowedSlots": data["allowed_slots"],
                        "fetchedFromApi": data["fetched_from_api"],
                        "lastCheck": iso(data["last_check"]),
                    }
                )
                return SimpleNamespace(allowed_slots=data["allowed_slots"])

        config = (
            None
            if existing is None
            else SimpleNamespace(
                enrollment_config_id=1,
                user_email="u@example.com",
                allowed_slots=existing["allowedSlots"],
                last_check=(
                    None
                    if existing["lastCheck"] is None
                    else now - timedelta(minutes=existing["lastCheck"])
                ),
            )
        )
        drawn = {
            "now": iso(now),
            "existing": (
                None
                if config is None
                else {
                    "allowedSlots": existing["allowedSlots"],
                    "lastCheck": iso(config.last_check),
                }
            ),
            "apiAnswer": answer,
        }
        with patch.object(enrollment_mills, "datetime", frozen_datetime(now)):
            returned = enrollment_mills.get_or_create_user_enrollment_config(
                enrollment_config=SimpleNamespace(pk=1),
                user_email="u@example.com",
                ticket_api=TicketApi(),
                existing_user_config=config,
                enrollment_config_repo=Repo(),
            )
        return {
            "input": drawn,
            "output": {
                "askedApi": bool(calls),
                "returnedAllowedSlots": (
                    None if returned is None else returned.allowed_slots
                ),
                "writes": writes,
            },
        }

    collect(
        "membership_lookup",
        python="ludamus.mills.enrollment.get_or_create_user_enrollment_config",
        strategy=cases(),
        run=run,
        examples=200,
    )


DURATION_TOKENS = [
    "P",
    "T",
    "p",
    "t",
    "PT",
    "pt",
    "H",
    "M",
    "h",
    "m",
    "hours",
    "hour",
    "hrs",
    "hr",
    "min",
    "mins",
    "minutes",
    "minute",
    " ",
    "  ",
    "\t",
    "\n",
    "\x1c",
    "\x85",
    "　",
    "﻿",
    "\xa0",
    "0",
    "1",
    "2",
    "5",
    "9",
    "12",
    "23",
    "24",
    "59",
    "60",
    "90",
    "007",
    "1234",
    "12345",
    "\N{ARABIC-INDIC DIGIT ONE}",
    "\N{ARABIC-INDIC DIGIT TWO}",
    "²",
    "\N{FULLWIDTH DIGIT FIVE}",
    "\U0001d7d8",
    "_",
    "-",
    "PT1H30M",
    "x",
    "S",
]


MAX_DIGIT_RUN = 12


def _short_digit_runs(text: str) -> bool:
    return all(len(run) <= MAX_DIGIT_RUN for run in re.findall(r"\d+", text))


SPACES = st.sampled_from(
    ["", "", " ", "  ", "\t", "\x1c", "\x85", "\u3000", "\ufeff", "\xa0"]
)
NUMBERS = st.sampled_from(
    [
        "0",
        "1",
        "2",
        "5",
        "12",
        "23",
        "59",
        "60",
        "90",
        "007",
        "1234",
        "12345",
        "\u0661",
        "\u0662\u0663",
        "\uff15",
        "\U0001d7d8",
        "\u00b2",
    ]
)


@st.composite
def loose_durations(draw: st.DrawFn) -> str:
    parts = [
        draw(SPACES),
        draw(st.sampled_from(["", "", "p", "t", "pt", "PT", "Pt", "P", "T"])),
        draw(SPACES),
    ]
    if draw(st.booleans()):
        parts += [
            draw(NUMBERS),
            draw(SPACES),
            draw(
                st.sampled_from(
                    ["h", "H", "hour", "hours", "hrs", "hr", "Hours", "m", "x", ""]
                )
            ),
        ]
    parts.append(draw(SPACES))
    if draw(st.booleans()):
        parts += [
            draw(NUMBERS),
            draw(SPACES),
            draw(
                st.sampled_from(
                    ["m", "M", "min", "mins", "minute", "minutes", "MIN", "h", "s", ""]
                )
            ),
        ]
    parts.append(draw(SPACES))
    return "".join(parts)


canonical_durations = st.builds(
    lambda h, m: "PT" + h + m,
    st.sampled_from(["", "1H", "12H", "0H", "\u0661H", "007H", "H"]),
    st.sampled_from(["", "30M", "0M", "90M", "5M", "M", "\uff15M"]),
)

duration_texts = (
    loose_durations()
    | loose_durations()
    | canonical_durations
    | st.lists(st.sampled_from(DURATION_TOKENS), max_size=6).map("".join)
    | st.text(max_size=6)
).filter(_short_digit_runs)


def _outcome(call: Callable[[], Json]) -> Json:
    try:
        return {"ok": call()}
    except durations.InvalidDurationError:
        return {"error": "InvalidDurationError"}
    except ValueError:
        return {"error": "ValueError"}


def export_durations() -> None:
    def run(value: tuple[str | None, str, str, int, int, list[str]]) -> Case:
        text, hours_raw, minutes_raw, hours, minutes, listed = value
        return {
            "input": {
                "text": text,
                "hoursPart": hours_raw,
                "minutesPart": minutes_raw,
                "hours": hours,
                "minutes": minutes,
                "durations": listed,
            },
            "output": {
                "parseDuration": list(durations.parse_duration(text)),
                "normalizeDuration": durations.normalize_duration(text or ""),
                "formatDuration": durations.format_duration(text),
                "stepperParts": list(durations.stepper_parts(text or "")),
                "hoursPart": _outcome(
                    lambda: durations.parse_duration_part(
                        hours_raw, maximum=durations.MAX_DURATION_HOURS
                    )
                ),
                "minutesPart": _outcome(
                    lambda: durations.parse_duration_part(
                        minutes_raw, maximum=durations.MAX_DURATION_MINUTES
                    )
                ),
                "durationFromParts": _outcome(
                    lambda: durations.duration_from_parts(
                        hours=hours_raw, minutes=minutes_raw
                    )
                ),
                "buildDuration": durations.build_duration(hours=hours, minutes=minutes),
                "durationChoices": [
                    list(c) for c in durations.duration_choices(listed)
                ],
            },
        }

    part = st.sampled_from(
        [
            "",
            " ",
            "0",
            "7",
            " 7 ",
            "23",
            "24",
            "59",
            "60",
            "007",
            "05",
            "\N{ARABIC-INDIC DIGIT ONE}",
            "²",
            "\N{FULLWIDTH DIGIT FIVE}",
            "1_0",
            "-1",
            "x",
            "\x1c3",
            "﻿3",
        ]
    ) | st.text(alphabet="0123456789 ", max_size=3)
    collect(
        "durations",
        python="ludamus.pacts.durations",
        strategy=st.tuples(
            st.none() | duration_texts,
            part,
            part,
            st.integers(-130, 130),
            st.integers(-130, 130),
            st.lists(duration_texts, max_size=3),
        ),
        run=run,
        examples=500,
    )


# ------------------------------------------------------------------- fields

FIELD_SLUGS = ["a", "b", "a_custom", "c"]


@st.composite
def organizer_fields(draw: st.DrawFn) -> list[tuple[OrganizerFieldDTO, bool]]:
    chosen = draw(st.lists(st.sampled_from(FIELD_SLUGS), unique=True, max_size=3))
    pairs = []
    for pk, slug in enumerate(chosen, start=1):
        field_type = draw(st.sampled_from(["text", "select", "checkbox", "discord"]))
        values = (
            draw(st.lists(st.sampled_from(["x", "y", "z"]), unique=True, max_size=3))
            if field_type == "select"
            else []
        )
        field = OrganizerFieldDTO(
            allow_custom=draw(st.booleans()),
            field_type=field_type,
            is_multiple=draw(st.booleans()),
            is_required=draw(st.booleans()),
            max_length=draw(st.sampled_from([0, 3, 10, 50])),
            name=f"F {slug}",
            options=[
                OrganizerFieldOptionDTO(
                    label=value.upper(),
                    order=draw(st.integers(0, 2)),
                    pk=i + 1,
                    value=value,
                )
                for i, value in enumerate(values)
            ],
            order=pk,
            pk=pk,
            question=f"Q {slug}",
            slug=slug,
        )
        pairs.append((field, draw(st.booleans())))
    return pairs


def field_json(field: OrganizerFieldDTO) -> Case:
    return {
        "allowCustom": field.allow_custom,
        "fieldType": field.field_type,
        "helpText": field.help_text,
        "icon": field.icon,
        "isMultiple": field.is_multiple,
        "isPublic": field.is_public,
        "isRequired": field.is_required,
        "maxLength": field.max_length,
        "name": field.name,
        "options": [
            {"label": o.label, "order": o.order, "pk": o.pk, "value": o.value}
            for o in field.options
        ],
        "order": field.order,
        "pk": field.pk,
        "question": field.question,
        "showOnCards": field.show_on_cards,
        "slug": field.slug,
    }


def pairs_json(pairs: list[tuple[OrganizerFieldDTO, bool]]) -> list[Case]:
    return [{"field": field_json(f), "isRequired": r} for f, r in pairs]


def _kind(form_field: forms.Field) -> str:
    return {
        "MultipleChoiceField": "multipleChoice",
        "ChoiceField": "choice",
        "BooleanField": "boolean",
        "CharField": "text",
    }[type(form_field).__name__]


def export_field_requirements() -> None:
    def run(value: tuple[str, list[tuple[OrganizerFieldDTO, bool]]]) -> Case:
        prefix, pairs = value
        built: Case = {}
        pair_keys = build_dynamic_fields(fields=built, pairs=pairs, prefix=prefix)
        return {
            "input": {"prefix": prefix, "pairs": pairs_json(pairs)},
            "output": {
                "controls": [
                    {
                        "key": key,
                        "kind": _kind(f),
                        "required": f.required,
                        "maxLength": getattr(f, "max_length", None),
                        "choices": (
                            [[v, str(label)] for v, label in f.choices]
                            if hasattr(f, "choices")
                            else None
                        ),
                    }
                    for key, f in built.items()
                ],
                "pairCheckedKeys": list(pair_keys),
            },
        }

    collect(
        "field_requirements",
        python="ludamus.gates.web.django.dynamic_fields.build_dynamic_fields",
        strategy=st.tuples(
            st.sampled_from(["session", "personal"]), organizer_fields()
        ),
        run=run,
    )


ANSWER_TOKENS = [
    "",
    " ",
    "x",
    "y",
    "z",
    "w",
    "X",
    "true",
    "false",
    "False",
    "0",
    "on",
    "abcdefghijkl",
    "x\x00",
    " x ",
    "x;w",
    "　",
]


def export_field_validation() -> None:
    @st.composite
    def cases(
        draw: st.DrawFn,
    ) -> tuple[str, list[tuple[OrganizerFieldDTO, bool]], dict[str, list[str]]]:
        prefix = draw(st.sampled_from(["session", "personal"]))
        pairs = draw(organizer_fields())
        data: dict[str, list[str]] = {}
        for field, _required in pairs:
            for key in (f"{prefix}_{field.slug}", f"{prefix}_{field.slug}_custom"):
                if draw(st.booleans()):
                    data[key] = draw(
                        st.lists(st.sampled_from(ANSWER_TOKENS), min_size=1, max_size=2)
                    )
        return prefix, pairs, data

    def run(
        value: tuple[str, list[tuple[OrganizerFieldDTO, bool]], dict[str, list[str]]],
    ) -> Case:
        prefix, pairs, data = value
        query = QueryDict(mutable=True)
        for key, values in data.items():
            query.setlist(key, values)
        form = dynamic_fields_form(prefix=prefix, fields=pairs, data=query)
        valid = form.is_valid()
        return {
            "input": {"prefix": prefix, "pairs": pairs_json(pairs), "data": data},
            "output": {
                "valid": valid,
                "errors": {
                    key: [error.code or "custom_answer_required" for error in errors]
                    for key, errors in form.errors.as_data().items()
                },
                "cleaned": form.cleaned_data,
                "answered": (
                    {
                        f.slug: answered_value(prefix=prefix, field_def=f, form=form)
                        for f, _r in pairs
                    }
                    if valid
                    else None
                ),
            },
        }

    collect(
        "field_validation",
        python=(
            "ludamus.gates.web.django.dynamic_fields"
            ".dynamic_fields_form + answered_value"
        ),
        strategy=cases(),
        run=run,
        examples=400,
    )


answers = (
    st.none()
    | st.booleans()
    | st.sampled_from(ANSWER_TOKENS)
    | st.lists(st.sampled_from(ANSWER_TOKENS), max_size=3)
)


def export_field_answers() -> None:
    def run(
        value: tuple[
            Json, str, bool, list[str], str, list[tuple[OrganizerFieldDTO, bool]], Case
        ],
    ) -> Case:
        chosen, custom, multiple, known, prefix, pairs, stored = value
        fields = [f for f, _r in pairs]
        return {
            "input": {
                "chosen": chosen,
                "custom": custom,
                "isMultiple": multiple,
                "known": known,
                "prefix": prefix,
                "fields": [field_json(f) for f in fields],
                "answers": stored,
            },
            "output": {
                "mergeCustom": merge_custom(
                    chosen=chosen, custom=custom, is_multiple=multiple
                ),
                "splitStored": list(
                    split_stored(stored=chosen, known=known, is_multiple=multiple)
                ),
                "fold": fold_custom_answers(
                    cleaned=dict(stored), fields=fields, prefix=prefix
                ),
                "unfold": unfold_custom_answers(
                    stored=dict(stored), fields=fields, prefix=prefix
                ),
            },
        }

    stored_answers = st.dictionaries(
        st.sampled_from(
            [
                f"{p}_{s}{c}"
                for p in ("session",)
                for s in FIELD_SLUGS
                for c in ("", "_custom")
            ]
        ),
        answers.filter(lambda a: a is not None),
        max_size=4,
    )
    collect(
        "field_answers",
        python=(
            "ludamus.mills.field_values.merge_custom/split_stored"
            " + dynamic_fields.fold/unfold_custom_answers"
        ),
        strategy=st.tuples(
            answers,
            st.sampled_from(ANSWER_TOKENS),
            st.booleans(),
            st.lists(st.sampled_from(["x", "y", "z", "w"]), unique=True, max_size=3),
            st.just("session"),
            organizer_fields(),
            stored_answers,
        ),
        run=run,
    )


def export_carried_answers() -> None:
    dicts = st.dictionaries(
        st.sampled_from(["a", "b", "c"]), st.sampled_from(["x", "y"]), max_size=3
    )
    collect(
        "carried_answers",
        python="ludamus.specs.proposal.carried_answers",
        strategy=st.tuples(dicts, dicts, st.booleans()),
        run=lambda v: {
            "input": {"public": v[0], "private": v[1], "presented": v[2]},
            "output": carried_answers(public=v[0], private=v[1], presented=v[2]),
        },
        examples=60,
    )


# ---------------------------------------------------------------- timeslots

ZONES = {
    "UTC": datetime(2026, 3, 29, 1, tzinfo=UTC),
    "Europe/Warsaw": datetime(2026, 3, 29, 1, tzinfo=UTC),
    "Europe/Warsaw#autumn": datetime(2026, 10, 25, 1, tzinfo=UTC),
    "America/New_York": datetime(2026, 11, 1, 6, tzinfo=UTC),
    "Australia/Lord_Howe": datetime(2026, 4, 4, 15, tzinfo=UTC),
    "America/Havana": datetime(2026, 3, 8, 5, tzinfo=UTC),
    "America/Santiago": datetime(2026, 4, 5, 3, tzinfo=UTC),
    "Asia/Kolkata": datetime(2026, 6, 1, 0, 30, tzinfo=UTC),
}


def local_json(value: datetime) -> dict[str, str | None]:
    return {"wall": value.replace(tzinfo=None).isoformat(), "utc": iso(value)}


@st.composite
def intervals(draw: st.DrawFn) -> tuple[str, datetime, datetime]:
    zone_key = draw(st.sampled_from(sorted(ZONES)))
    anchor = ZONES[zone_key]
    start = anchor + timedelta(minutes=30 * draw(st.integers(-96, 96)))
    end = start + timedelta(minutes=30 * draw(st.integers(-4, 160)))
    return zone_key.split("#")[0], start, end


def export_day_turnover() -> None:
    def run(value: tuple[tuple[str, datetime, datetime], int]) -> Case:
        (zone, start, end), hour = value
        tz = ZoneInfo(zone)
        turnover = DayTurnover(hour)
        return {
            "input": {
                "timeZone": zone,
                "hour": hour,
                "start": iso(start),
                "end": iso(end),
            },
            "output": {
                "dateOfStart": turnover.date_of(start, tz).isoformat(),
                "opening": local_json(
                    turnover.opening(turnover.date_of(start, tz), tz)
                ),
                "windows": [
                    {"start": local_json(a), "end": local_json(b)}
                    for a, b in turnover.windows(start=start, end=end, tz=tz)
                ],
            },
        }

    collect(
        "day_turnover",
        python="ludamus.pacts.sessions.DayTurnover",
        strategy=st.tuples(
            intervals(), st.sampled_from([MIDNIGHT.hour, PROGRAMME_DAYS.hour, 0, 6, 2])
        ),
        run=run,
    )


def export_availability() -> None:
    def run(value: tuple[str, datetime, datetime]) -> Case:
        zone, start, end = value
        tz = ZoneInfo(zone)
        return {
            "input": {"timeZone": zone, "start": iso(start), "end": iso(end)},
            "output": {
                "programmeDay": programme_date(start, tz).isoformat(),
                "days": [
                    {
                        "day": day.isoformat(),
                        "parts": [
                            {
                                "part": part.value,
                                "start": iso(part_window(day, part, tz)[0]),
                                "end": iso(part_window(day, part, tz)[1]),
                            }
                            for part in parts
                        ],
                    }
                    for day, parts in offered_parts_by_day(start=start, end=end, tz=tz)
                ],
            },
        }

    collect(
        "availability",
        python="ludamus.pacts.availability.offered_parts_by_day",
        strategy=intervals(),
        run=run,
    )


# ------------------------------------------------------------------- propose

SLUG_ALPHABET = (
    "abcXYZ019 -_.,!?'\"\t\n\x1c/łŁóÓźżćęąśńŚßæÆøœþðđĸŉŋſıħŧŀ×©®™½µ¿ª€¥£§°«»‰·•"
    "αβΓΩάΐЖжЁёЇїҐґЩщ—–…„”“\N{RIGHT SINGLE QUOTATION MARK}"
    "\N{LEFT SINGLE QUOTATION MARK}ẞỳḀ\N{NO-BREAK SPACE}\N{THIN SPACE}\u200b😀"
)


def export_proposal_slug() -> None:
    @st.composite
    def cases(draw: st.DrawFn) -> Case:
        title = draw(
            st.text(alphabet=SLUG_ALPHABET, max_size=70)
            | st.sampled_from(
                ["", "Ł" * 60, "a" * 50, "a" * 49 + " b", "--x--", "Ünïcödé Tïtlé"]
            )
        )
        fallback = draw(st.sampled_from(["", "session", "Ł Fallback"]))
        suffixes = draw(
            st.lists(
                st.sampled_from(["aaaaa", "b9z0q", "zzzzz", "q1w2e"]),
                min_size=8,
                max_size=8,
            )
        )
        base = slugs.slugify(title) or slugs.slugify(fallback)
        candidates = [base] + [
            f"{slugs.slugify(base, max_length=50 - len(sfx) - 1)}-{sfx}"
            for sfx in suffixes[:7]
        ]
        taken = sorted(draw(st.sets(st.sampled_from(candidates))))
        return {
            "title": title,
            "fallback": fallback,
            "suffixes": suffixes,
            "taken": taken,
        }

    def run(case: Case) -> Case:
        letters = iter("".join(case["suffixes"]))
        with patch.object(slugs, "choice", lambda _alphabet: next(letters)):
            try:
                output: Json = slugs.unique_slug(
                    case["title"],
                    exists=lambda s: s in case["taken"],
                    fallback=case["fallback"],
                )
            except slugs.SlugCollisionError:
                output = {"error": "SlugCollisionError"}
        return {
            "input": case,
            "output": {"slug": output, "slugify": slugs.slugify(case["title"])},
        }

    collect(
        "proposal_slug",
        python="ludamus.pacts.slugs.unique_slug + slugify",
        strategy=cases(),
        run=run,
        examples=400,
    )


IP_SAMPLES = [
    "",
    " ",
    "1.2.3.4",
    " 10.0.0.1 ",
    "01.2.3.4",
    "256.1.1.1",
    "1.2.3",
    "1.2.3.4.5",
    "\N{ARABIC-INDIC DIGIT ONE}.2.3.4",
    "::",
    "::1",
    "1::",
    "::ffff:1.2.3.4",
    "::ffff:0102:0304",
    "::1.2.3.4",
    "1:0:0:2:0:0:0:3",
    "0:0:1:0:0:1:0:0",
    "fe80::1%eth0",
    "fe80::1%",
    "fe80::1%a%b",
    "1:2:3:4:5:6:7:8",
    "1:2:3:4:5:6:7:8:9",
    "1:2:3:4:5:6:7::",
    "::2:3:4:5:6:7:8",
    "1::2::3",
    ":1:2:3:4:5:6:7",
    "1:2:3:4:5:6:7:",
    "ABCD:EF01::",
    "12345::",
    "g::1",
    "1.2.3.4/32",
    "::/0",
    "2001:db8::1.2.3.4",
    "::ffff:1.2.3.04",
    "　::1　",
    "0000:0000:0000:0000:0000:ffff:7f00:0001",
    "1111:2222:3333:4444:5555:6666:7777:8888:9999:aaaa",
]


def _request_from(address: str) -> SimpleNamespace:
    return SimpleNamespace(META={"HTTP_CF_CONNECTING_IP": address})


def export_client_ip() -> None:
    collect(
        "client_ip",
        python="ludamus.gates.web.django.helpers._parse_ip",
        strategy=st.sampled_from(IP_SAMPLES)
        | st.ip_addresses().map(lambda a: a.exploded)
        | st.ip_addresses().map(lambda a: str(a).upper())
        | st.ip_addresses(v=6).map(lambda a: f"{a}%{a.version}")
        | st.text(alphabet="0123456789abcdefABCDEF:.%/ ", max_size=24),
        run=lambda value: {
            "input": {"raw": value},
            "output": _client_ip_helper()(_request_from(value)) or None,
        },
        examples=400,
    )


def _messages(form: forms.BaseForm) -> dict[str, list[str]]:
    return {key: [str(e) for e in errors] for key, errors in form.errors.items()}


BUILTIN_TOKENS = [
    "",
    " ",
    "0",
    "1",
    "5",
    "6",
    "7",
    "-1",
    "80",
    "81",
    " 3 ",
    "3.0",
    "3.5",
    "1_0",
    "x",
    "٣",
    "99999999999",
    "\x00",
    "a" * 256,
    "Title",
    "PT1H",
    "PT2H",
    "PT9H",
]


PLAUSIBLE_BUILTIN_ANSWERS = {
    "title": ["Title", " Tytuł "],
    "description": ["About it"],
    "participants_limit": ["", "1", "4", "6"],
    "min_age": ["", "0", "16"],
    "facilitator_name": ["Ola"],
    "duration": ["PT1H", "PT2H", "PT30M"],
}
PLAUSIBLE_ROLL = 3


def _draw_builtin_answers(draw: st.DrawFn) -> dict[str, list[str]]:
    data: dict[str, list[str]] = {}
    for key, good in PLAUSIBLE_BUILTIN_ANSWERS.items():
        roll = draw(st.integers(0, 9))
        if roll >= PLAUSIBLE_ROLL:
            data[key] = [draw(st.sampled_from(good))]
        elif roll >= 1:
            data[key] = [draw(st.sampled_from(BUILTIN_TOKENS))]
    return data


def export_details_form() -> None:
    @st.composite
    def cases(draw: st.DrawFn) -> Case:
        category = draw(
            st.none()
            | st.fixed_dictionaries(
                {
                    "minParticipantsLimit": st.sampled_from([0, 1, 3]),
                    "maxParticipantsLimit": st.sampled_from([0, 6]),
                    "durations": st.lists(
                        st.sampled_from(["PT1H", "PT2H", "PT30M", "bogus"]),
                        unique=True,
                        max_size=2,
                    ),
                }
            )
        )
        pairs = draw(organizer_fields())
        data = _draw_builtin_answers(draw)
        for field, _required in pairs:
            for key in (f"session_{field.slug}", f"session_{field.slug}_custom"):
                if draw(st.booleans()):
                    data[key] = draw(
                        st.lists(st.sampled_from(ANSWER_TOKENS), min_size=1, max_size=2)
                    )
        return {"category": category, "pairs": pairs, "data": data}

    def run(case: Case) -> Case:
        category = case["category"]
        dto = (
            None
            if category is None
            else SimpleNamespace(
                min_participants_limit=category["minParticipantsLimit"],
                max_participants_limit=category["maxParticipantsLimit"],
                durations=category["durations"],
            )
        )
        requirements = [
            _requirement_dto()(field=f, is_required=r) for f, r in case["pairs"]
        ]
        query = QueryDict(mutable=True)
        for key, values in case["data"].items():
            query.setlist(key, values)
        form = _propose_forms().build_session_details_form(requirements, category=dto)(
            data=query
        )
        valid = form.is_valid()
        cleaned = None
        if valid:
            folded = fold_custom_answers(
                cleaned=form.cleaned_data,
                fields=[f for f, _r in case["pairs"]],
                prefix="session",
            )
            cleaned = {k: v for k, v in folded.items() if v}
        return {
            "input": {
                "category": category,
                "pairs": pairs_json(case["pairs"]),
                "data": case["data"],
            },
            "output": {"errors": _messages(form), "cleaned": cleaned},
        }

    collect(
        "details_form",
        python=(
            "ludamus.gates.web.django.event.propose_forms"
            ".build_session_details_form + fold"
        ),
        strategy=cases(),
        run=run,
        examples=400,
    )


EMAIL_SAMPLES = [
    "",
    " ",
    "a@b.co",
    " anon@example.com ",
    "a@localhost",
    "a@b",
    "a@b.c",
    "a@-b.co",
    "a@b-.co",
    "a.b@c.de",
    "a..b@c.de",
    ".a@b.co",
    '"a b"@c.de',
    "a@[127.0.0.1]",
    "a@[::1]",
    "a@[1.2.3.04]",
    "a@b.xn--p1ai",
    "ą@b.co",
    "a@ą.pl",
    "a@b.co\x00",
    "İ@b.co",
    "\N{LATIN SMALL LETTER DOTLESS I}@b.co",
    "K@b.co",
    "a@@b.co",
    "a@b.co.",
    "x" * 310 + "@example.com",
    "e2e-discord@test.local",
]


def export_personal_form() -> None:
    @st.composite
    def cases(draw: st.DrawFn) -> Case:
        pairs = draw(organizer_fields())
        data: dict[str, list[str]] = {}
        if draw(st.integers(0, 4)):
            data["contact_email"] = [draw(st.sampled_from(EMAIL_SAMPLES) | st.emails())]
        for field, _required in pairs:
            for key in (f"personal_{field.slug}", f"personal_{field.slug}_custom"):
                if draw(st.booleans()):
                    data[key] = draw(
                        st.lists(st.sampled_from(ANSWER_TOKENS), min_size=1, max_size=2)
                    )
        return {"pairs": pairs, "data": data}

    def run(case: Case) -> Case:
        query = QueryDict(mutable=True)
        for key, values in case["data"].items():
            query.setlist(key, values)
        form = _propose_forms().build_personal_data_form(case["pairs"])(data=query)
        valid = form.is_valid()
        cleaned = None
        if valid:
            folded = fold_custom_answers(
                cleaned=form.cleaned_data,
                fields=[f for f, _r in case["pairs"]],
                prefix="personal",
            )
            cleaned = {
                "answers": {
                    k: v for k, v in folded.items() if k != "contact_email" and v
                },
                "contactEmail": form.cleaned_data["contact_email"],
            }
        return {
            "input": {"pairs": pairs_json(case["pairs"]), "data": case["data"]},
            "output": {"errors": _messages(form), "cleaned": cleaned},
        }

    collect(
        "personal_form",
        python=(
            "ludamus.gates.web.django.event.propose_forms"
            ".build_personal_data_form + fold"
        ),
        strategy=cases(),
        run=run,
        examples=400,
    )


# --------------------------------------------------------- member enrollment


STATUS_DRAWS = [None, None, "confirmed", "waiting", "offered"]


def snapshot_json(window: EnrollmentWindowSnapshot) -> Case:
    return {
        "percentageSlots": window.percentage_slots,
        "maxWaitlistSessions": window.max_waitlist_sessions,
        "restrictToConfiguredUsers": window.restrict_to_configured_users,
        "allowAnonymousEnrollment": window.allow_anonymous_enrollment,
    }


snapshots = st.builds(
    EnrollmentWindowSnapshot,
    percentage_slots=st.sampled_from([1, 50, 100, 100]) | st.integers(1, 100),
    max_waitlist_sessions=st.integers(0, 3),
    restrict_to_configured_users=st.sampled_from([False, False, True]),
    allow_anonymous_enrollment=st.booleans(),
)


@dataclass(frozen=True)
class PersonFacts:
    is_host: bool
    is_member: bool
    needs_accept: bool
    member_can_enroll: bool
    status: str | None
    has_conflict: bool
    can_enroll: bool
    can_join_wl: bool
    restricted_out: bool
    has_email: bool


def export_person_field() -> None:
    @st.composite
    def cases(draw: st.DrawFn) -> PersonFacts:
        is_member = draw(st.booleans())
        return PersonFacts(
            is_host=draw(st.booleans()),
            is_member=is_member,
            needs_accept=is_member and draw(st.booleans()),
            member_can_enroll=draw(st.booleans()),
            status=draw(st.sampled_from(STATUS_DRAWS)),
            has_conflict=draw(st.booleans()),
            can_enroll=draw(st.booleans()),
            can_join_wl=draw(st.booleans()),
            restricted_out=draw(st.booleans()),
            has_email=draw(st.booleans()),
        )

    def run(facts: PersonFacts) -> Case:
        user = SimpleNamespace(pk=1, email="u@example.com" if facts.has_email else "")
        field = person_field(
            RosterMember(
                user=user,
                needs_accept=facts.needs_accept,
                can_enroll=facts.member_can_enroll,
            ),
            is_host=facts.is_host,
            is_member=facts.is_member,
            status=facts.status,
            has_conflict=facts.has_conflict,
            can_enroll=facts.can_enroll,
            can_join_wl=facts.can_join_wl,
            restricted_out=facts.restricted_out,
        )
        return {
            "input": {
                "isHost": facts.is_host,
                "isMember": facts.is_member,
                "needsAccept": facts.needs_accept,
                "memberCanEnroll": facts.member_can_enroll,
                "status": facts.status,
                "hasConflict": facts.has_conflict,
                "canEnroll": facts.can_enroll,
                "canJoinWl": facts.can_join_wl,
                "restrictedOut": facts.restricted_out,
                "hasEmail": facts.has_email,
            },
            "output": {
                "choices": sorted(field.choices),
                "sessionHost": field.help == EnrollHelp.SESSION_HOST,
            },
        }

    collect(
        "person_field",
        python="ludamus.mills.enrollment_member_options.person_field",
        strategy=cases(),
        run=run,
    )


@dataclass(frozen=True)
class LockedSeats:
    seating: SessionSeatingDTO
    statuses: dict[int, str]
    conflicted: frozenset[int]
    guests: int
    shadowbanned: frozenset[int]


@dataclass(frozen=True)
class SubmitDraw:
    page: SimpleNamespace
    submission: MemberEnrollSubmission
    locked: LockedSeats


class RecordingMemberSeats:
    """The repository and every peer a submit reaches, recording what it writes."""

    def __init__(self, locked: LockedSeats) -> None:
        self.locked = locked
        self.statuses = dict(locked.statuses)
        self.guests = locked.guests
        self.writes: list[Json] = []
        self.refill = False
        self.signed_up: list[Json] = []
        self.enrolled_members: list[Json] = []

    def lock_seating(self, session_id: int) -> SessionSeatingDTO:
        del session_id
        return self.locked.seating

    @staticmethod
    def lock_seat_holders(*, user_ids: list[int], waiters_of: int | None) -> None:
        del user_ids, waiters_of

    def guest_count(self, *, session_id: int, host_id: int) -> int:
        del session_id, host_id
        return self.guests

    def read_statuses(self, *, session_id: int, user_ids: list[int]) -> dict[int, str]:
        del session_id
        return {pk: self.statuses[pk] for pk in user_ids if pk in self.statuses}

    def conflicted_user_ids(self, *, session_id: int, user_ids: list[int]) -> set[int]:
        del session_id
        return set(self.locked.conflicted.intersection(user_ids))

    def release(self, *, session_id: int, user_id: int) -> str | None:
        del session_id
        status = self.statuses.pop(user_id, None)
        if status is not None:
            self.writes.append({"op": "release", "userId": user_id})
        return status

    def seat(
        self, *, session_id: int, user_id: int, status: str, party_id: int | None
    ) -> None:
        del session_id
        self.statuses[user_id] = status
        self.writes.append(
            {"op": "seat", "userId": user_id, "status": status, "partyId": party_id}
        )

    def release_guests(self, *, session_id: int, host_id: int, count: int) -> None:
        del session_id, host_id
        self.guests -= count
        self.writes.append({"op": "releaseGuests", "count": count})

    def create_guests(
        self, *, session_id: int, count: int, party_id: int | None, **actor: str | int
    ) -> None:
        del session_id, actor
        self.guests += count
        self.writes.append({"op": "addGuests", "count": count, "partyId": party_id})

    def hold_seat(self, *, hold: SeatHoldRequest) -> None:
        self.writes.append(
            {"op": "holdSeat", "userId": hold.user_id, "partyId": hold.party_id}
        )

    def fill_freed_seats(self, *, session_id: int) -> None:
        del session_id
        self.refill = True

    def banned_user_ids(self, presenter_id: int) -> set[int]:
        del presenter_id
        return set(self.locked.shadowbanned)

    def notify_signups(
        self, *, session_id: int, signed_up: list[tuple[int, str]]
    ) -> None:
        del session_id
        self.signed_up = [{"userId": pk, "name": name} for pk, name in signed_up]

    def announce_member_enrolled(self, notice: PartyEnrolledNotification) -> None:
        self.enrolled_members.append(notice.recipient_user_id)


@st.composite
def member_submits(draw: st.DrawFn) -> SubmitDraw:
    size = draw(st.integers(1, 4))
    companions = draw(st.integers(0, size - 1))
    count = draw(st.sampled_from([0, 1, 1, 1, 2]))
    windows_ = draw(st.lists(snapshots, min_size=count, max_size=count))
    configured = draw(st.booleans())
    policy = EnrollmentPolicy.for_actor(windows_, is_configured_user=configured)
    hosts = frozenset(draw(st.sets(st.integers(1, size + 1), max_size=2)))
    desired = draw(st.booleans())
    household, fields, statuses, choices = [], [], {}, {}
    for pk in range(1, size + 1):
        is_member = pk > 1 + companions
        member = RosterMember(
            user=SimpleNamespace(
                pk=pk,
                full_name=f"user-{pk}",
                email=draw(st.sampled_from(["", f"u{pk}@example.com"])),
                is_active=draw(st.sampled_from([True, True, True, False])),
            ),
            needs_accept=is_member and draw(st.booleans()),
            can_enroll=not is_member or draw(st.sampled_from([True, True, False])),
        )
        status = draw(st.sampled_from(STATUS_DRAWS))
        if status is not None:
            statuses[pk] = status
        field = person_field(
            member,
            is_host=pk in hosts,
            is_member=is_member,
            status=status,
            has_conflict=draw(st.sampled_from([False, False, True])),
            can_enroll=policy.can_enroll,
            can_join_wl=can_join_waitlist(policy, waiting=draw(st.integers(0, 2))),
            restricted_out=bool(windows_) and not policy.can_enroll,
        )
        moves = sorted(field.choices) * 2
        offered = ["", INCLUDE_VALUE, INCLUDE_VALUE] if desired else ["", *moves]
        # NOTE: the form refuses a move the field does not offer; one that
        # slips through still meets the service's own skip rules.
        choices[pk] = draw(
            st.sampled_from(offered)
            | st.sampled_from(["", "", "", "", "cancel", "enroll", "waitlist"])
        )
        household.append(member)
        fields.append(field)
    conflicted = frozenset(draw(st.sets(st.integers(1, size), max_size=2)))
    limit = draw(st.integers(0, 6))
    enrolled = draw(st.integers(0, limit) | st.integers(0, limit + 1))
    takes_guests = any(window.allow_anonymous_enrollment for window in windows_)
    guest_count = draw(st.integers(0, 3)) if takes_guests else None
    viewer = household[0].user
    page = SimpleNamespace(
        session=SimpleNamespace(
            pk=1,
            title="S",
            participants_limit=limit,
            host_ids=hosts,
            seats=SimpleNamespace(enrolled_count=enrolled),
            eligible_windows=windows_,
            event=SimpleNamespace(slug="ev"),
        ),
        viewer=viewer,
        parties=SimpleNamespace(
            companions=[member.user for member in household[1 : 1 + companions]]
        ),
        household=tuple(household),
        fields=tuple(fields),
        guest_count=guest_count,
        statuses=statuses,
        conflicted_ids=conflicted,
        slot_allowance=None,
        actor_configured=configured,
        party_id=draw(st.sampled_from([None, 7])),
    )
    drift = draw(st.sampled_from([False, False, True]))
    locked_statuses = dict(statuses)
    if drift:
        moved = draw(st.integers(1, size))
        locked_statuses.pop(moved, None)
        if (now := draw(st.sampled_from(STATUS_DRAWS))) is not None:
            locked_statuses[moved] = now
    presenter = draw(st.sampled_from([None, *sorted(hosts)]))
    return SubmitDraw(
        page=page,
        submission=MemberEnrollSubmission(
            choices=choices, guests=draw(st.none() | st.integers(0, 4)), desired=desired
        ),
        locked=LockedSeats(
            seating=SessionSeatingDTO(
                title="S",
                participants_limit=limit,
                presenter_id=presenter,
                host_ids=hosts,
                enrolled_count=max(
                    0, enrolled + (draw(st.integers(-1, 2)) if drift else 0)
                ),
                eligible_windows=windows_,
            ),
            statuses=locked_statuses,
            conflicted=(
                frozenset(draw(st.sets(st.integers(1, size), max_size=2)))
                if drift
                else conflicted
            ),
            guests=max(
                0, (guest_count or 0) + (draw(st.integers(-1, 1)) if drift else 0)
            ),
            shadowbanned=(
                frozenset()
                if presenter is None
                else frozenset(draw(st.sets(st.integers(1, size), max_size=2)))
            ),
        ),
    )


def _submit_input(value: SubmitDraw) -> Case:
    page, locked = value.page, value.locked
    fields = {field.user.pk: field for field in page.fields}
    return {
        "people": [
            {
                "userId": member.user.pk,
                "name": member.user.full_name,
                "isActive": member.user.is_active,
                "isMember": member.user.pk > 1 + len(page.parties.companions),
                "needsAccept": member.needs_accept,
                "status": page.statuses.get(member.user.pk),
                "choices": sorted(fields[member.user.pk].choices),
                "submitted": value.submission.choices[member.user.pk],
            }
            for member in page.household
        ],
        "desired": value.submission.desired,
        "guests": value.submission.guests,
        "guestCount": page.guest_count,
        "partyId": page.party_id,
        "windows": [snapshot_json(window) for window in page.session.eligible_windows],
        "participantsLimit": page.session.participants_limit,
        "enrolledCount": page.session.seats.enrolled_count,
        "viewerIsConfigured": page.actor_configured,
        "conflictedUserIds": sorted(page.conflicted_ids),
        "locked": {
            "enrolledCount": locked.seating.enrolled_count,
            "participations": [
                {"userId": pk, "status": status}
                for pk, status in sorted(locked.statuses.items())
            ],
            "conflictedUserIds": sorted(locked.conflicted),
            "guestCount": locked.guests,
            "hostIds": sorted(locked.seating.host_ids),
            "shadowbannedUserIds": sorted(locked.shadowbanned),
        },
    }


def _submit_output(value: SubmitDraw) -> Json:
    seats = RecordingMemberSeats(value.locked)
    service = MemberEnrollmentService(
        transaction=FakeTransaction(),
        repository=seats,
        peers=MemberEnrollmentPeers(
            enrollment=seats,
            waitlist_promotion=seats,
            shadowban=seats,
            parties=seats,
            event_bans=seats,
        ),
    )
    try:
        outcome = service.submit(page=value.page, submission=value.submission)
    except NothingToChangeError as exc:
        return {"error": "nothing_to_change", "quiet": exc.quiet}
    except SeatsShortError as exc:
        return {
            "error": "seats_short",
            "requested": exc.requested,
            "available": exc.available,
            "blameGuests": exc.blame_guests,
        }
    except MemberEnrollError as exc:
        return {"error": exc.code.value}
    return {
        "enrolled": outcome.enrolled,
        "waitlisted": outcome.waitlisted,
        "held": outcome.held,
        "cancelled": outcome.cancelled,
        "skipped": [
            {"name": s.name, "reason": s.reason.value} for s in outcome.skipped
        ],
        "guestTotal": outcome.guest_total,
        "writes": seats.writes,
        "refill": seats.refill,
        "signedUp": seats.signed_up,
        "enrolledMembers": seats.enrolled_members,
    }


def export_member_submit() -> None:
    collect(
        "member_submit",
        python="ludamus.mills.enrollment_member.MemberEnrollmentService.submit",
        strategy=member_submits(),
        run=lambda value: {
            "input": _submit_input(value),
            "output": _submit_output(value),
        },
        examples=1200,
    )


EXPORTS = {
    "select_promotable_parties": export_select_promotable_parties,
    "fill_freed_seats": export_fill_freed_seats,
    "offer_resolution": export_offer_resolution,
    "distinct_recipients": export_distinct_recipients,
    "is_valid_window_period": export_is_valid_window_period,
    "enrollment_policy": export_enrollment_policy,
    "viewer_access": export_viewer_access,
    "window_eligibility": export_window_eligibility,
    "membership_lookup": export_membership_lookup,
    "durations": export_durations,
    "field_requirements": export_field_requirements,
    "field_validation": export_field_validation,
    "field_answers": export_field_answers,
    "carried_answers": export_carried_answers,
    "proposal_slug": export_proposal_slug,
    "client_ip": export_client_ip,
    "details_form": export_details_form,
    "personal_form": export_personal_form,
    "day_turnover": export_day_turnover,
    "person_field": export_person_field,
    "member_submit": export_member_submit,
    "availability": export_availability,
}


if __name__ == "__main__":
    _boot()
    for name in sys.argv[1:] or list(EXPORTS):
        EXPORTS[name]()
