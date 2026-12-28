from datetime import UTC, datetime
from unittest.mock import MagicMock

import pytest

from ludamus.mills.enrollment_member import (
    MemberEnrollmentPeers,
    MemberEnrollmentService,
)
from ludamus.pacts.enrollment import (
    EnrollmentWindowSnapshot,
    SessionParticipationStatus,
    VirtualEnrollmentConfig,
)
from ludamus.pacts.enrollment_member import (
    INCLUDE_VALUE,
    AccessProblem,
    AllowanceRefusal,
    EnrollAgendaDTO,
    EnrollFooterDTO,
    EnrollmentChoice,
    EnrollRefusal,
    EnrollRequest,
    EnrollSessionDTO,
    MemberEnrollError,
    MemberEnrollErrorCode,
    MemberEnrollQuery,
    MemberEnrollSubmission,
    NothingToChangeError,
    PartyMemberFlags,
    RosterMember,
    SessionUserParticipationData,
)
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.party import (
    ENROLL_WITHOUT_PARTY,
    EnrollmentPartiesDTO,
    EnrollmentPartyMemberDTO,
    PartyConsentMode,
    PartyMembershipStatus,
    SelectedEnrollmentPartyDTO,
)
from ludamus.pacts.session_cards import SessionCardStatsDTO
from ludamus.pacts.user import CompanionDTO
from tests.unit.factories import event_dto, user_dto

Status = SessionParticipationStatus
_SESSION_ID = 40
_VIEWER = user_dto(pk=1, slug="viewer", full_name="Vera", name="Vera", email="v@x.pl")
_COMPANION = CompanionDTO(
    **user_dto(pk=2, slug="kid", full_name="Kid", name="Kid").model_dump()
)
_MEMBER = user_dto(pk=3, slug="mira", full_name="Mira", name="Mira", email="m@x.pl")
_PRESENTER_ID = 9
_PARTY_ID = 77


def _window(**overrides):
    return EnrollmentWindowSnapshot(
        **{"percentage_slots": 100, "max_waitlist_sessions": 2} | overrides
    )


def _seats(*, limit=4, enrolled=0):
    return SessionCardStatsDTO(
        participants_limit=limit,
        seating_percentage=100,
        enrolled_count=enrolled,
        waiting_count=0,
        enrollment_window_ids=frozenset({1}),
    )


def _session(*, windows=None, limit=4, enrolled=0, **overrides):
    values = {
        "pk": _SESSION_ID,
        "title": "Smoki",
        "cover_image_url": "",
        "facilitator_name": "GM",
        "description": "",
        "min_age": 0,
        "participants_limit": limit,
        "presenter_id": _PRESENTER_ID,
        "presenter": None,
        "host_ids": frozenset({_PRESENTER_ID}),
        "agenda_item": EnrollAgendaDTO(
            start_time=datetime(2026, 7, 1, 10, tzinfo=UTC),
            end_time=datetime(2026, 7, 1, 12, tzinfo=UTC),
            space="Hall > Room",
        ),
        "is_hidden": False,
        "event": event_dto(pk=5),
        "seats": _seats(limit=limit, enrolled=enrolled),
        "eligible_windows": [_window()] if windows is None else windows,
    }
    return EnrollSessionDTO(**values | overrides)


class FakeSeats:
    def __init__(self, *, session=None, statuses=None, **cfg):
        self.session = session or _session()
        self.statuses = dict(statuses or {})
        self.people = {
            "conflicted": set(cfg.get("conflicted", ())),
            "overlapping": set(cfg.get("overlapping", ())),
            "waiting": cfg.get("waiting", {}),
        }
        self.guests = cfg.get("guests", 0)
        self.log = []

    def read_session(self, *, session_id, event_slug, sphere_id):
        if self.session is None or session_id != _SESSION_ID:
            raise NotFoundError
        self.log.append(("read_session", event_slug, sphere_id))
        return self.session

    def read_statuses(self, *, session_id, user_ids):
        return {pk: s for pk, s in self.statuses.items() if pk in user_ids}

    def conflicted_user_ids(self, *, session_id, user_ids):
        return self.people["conflicted"] & set(user_ids)

    def overlapping_user_ids(self, *, session_id, user_ids):
        return self.people["overlapping"] & set(user_ids)

    def waitlist_counts(self, *, event_id, user_ids):
        return {pk: n for pk, n in self.people["waiting"].items() if pk in user_ids}

    def guest_count(self, *, session_id, host_id):
        return self.guests

    def read_seats(self, session_id):
        return _seats(enrolled=len(self.statuses))


_PASSES = VirtualEnrollmentConfig(user_slots=5)


def _peers(*, parties=None, config=_PASSES, **cfg):
    enrollment = MagicMock()
    enrollment.read_viewer.return_value = _VIEWER
    enrollment.read_users.return_value = cfg.get("users", [_MEMBER])
    enrollment.virtual_config.return_value = config
    enrollment.has_slot_access.return_value = cfg.get("member_access", True)
    enrollment.can_enroll_users.side_effect = cfg.get("passes", lambda **_: True)
    enrollment.get_used_slots.return_value = 2
    enrollment.get_vc_available_slots.return_value = 0
    party_service = MagicMock()
    party_service.enrollment_selection.return_value = parties or EnrollmentPartiesDTO(
        choices=[]
    )
    shadowban = MagicMock()
    shadowban.banned_user_ids.return_value = set(cfg.get("shadowbanned", ()))
    bans = MagicMock()
    bans.is_banned.return_value = cfg.get("banned", False)
    return MemberEnrollmentPeers(
        enrollment=enrollment,
        waitlist_promotion=MagicMock(),
        shadowban=shadowban,
        parties=party_service,
        event_bans=bans,
    )


def _service(repo, peers, desk=None):
    return MemberEnrollmentService(
        repository=repo, peers=peers, submit=desk or MagicMock()
    )


def _query(**overrides):
    values = {
        "event_slug": "konwent",
        "session_id": _SESSION_ID,
        "sphere_id": 1,
        "viewer_id": _VIEWER.pk,
        "viewer_slug": _VIEWER.slug,
        "requested_party": None,
    }
    return MemberEnrollQuery(**values | overrides)


def _led_party(*, consent=PartyConsentMode.ACCEPT_BY_DEFAULT, **member):
    values = {
        "user_pk": _MEMBER.pk,
        "name": "Mira",
        "slug": "mira",
        "is_login_less": False,
        "is_leader": False,
        "consent_mode": consent,
        "status": PartyMembershipStatus.ACTIVE,
    }
    return EnrollmentPartiesDTO(
        choices=[],
        selected=SelectedEnrollmentPartyDTO(
            pk=_PARTY_ID,
            name="Ekipa",
            leader_name="Vera",
            is_own_led=True,
            members=[
                EnrollmentPartyMemberDTO(**values | member),
                EnrollmentPartyMemberDTO(
                    **values | {"user_pk": _VIEWER.pk, "is_leader": True}
                ),
            ],
        ),
        companions=[_COMPANION],
    )


def _selection_by_party(*, own, others):
    def select(**kwargs):
        return own if kwargs["requested_party"] == ENROLL_WITHOUT_PARTY else others

    return select


def _page(repo=None, peers=None, **query):
    repo = repo or FakeSeats()
    peers = peers or _peers()
    return _service(repo, peers).read_page(_query(**query)), repo, peers


def _plan(repo, peers, choices, *, guests=None, desired=False, desk=None):
    # What the submit hands to the service that decides it under the locks.
    desk = desk or MagicMock()
    service = _service(repo, peers, desk)
    page = service.read_page(_query())
    submission = MemberEnrollSubmission(choices=choices, guests=guests, desired=desired)

    outcome = service.submit(page=page, submission=submission)

    plan = desk.take.call_args.kwargs
    desk.take.assert_called_once_with(
        page=page,
        submission=submission,
        requests=plan["requests"],
        guests_target=plan["guests_target"],
    )
    assert outcome is desk.take.return_value
    return plan["requests"], plan["guests_target"]


class TestReadPageRefusals:
    def _code(self, repo=None, peers=None, **query):
        with pytest.raises(MemberEnrollError) as excinfo:
            _page(repo, peers, **query)
        return excinfo.value.code

    def test_unknown_session(self):
        assert (
            self._code(FakeSeats(), session_id=1)
            == MemberEnrollErrorCode.SESSION_NOT_FOUND
        )

    def test_a_scheduled_session_hidden_from_the_public(self):
        repo = FakeSeats(session=_session(is_hidden=True))

        assert self._code(repo) == MemberEnrollErrorCode.SESSION_NOT_FOUND

    def test_a_hidden_session_only_a_party_member_holds_is_not_found(self):
        repo = FakeSeats(
            session=_session(is_hidden=True), statuses={_MEMBER.pk: Status.CONFIRMED}
        )

        assert (
            self._code(repo, _peers(parties=_led_party()))
            == MemberEnrollErrorCode.SESSION_NOT_FOUND
        )

    def test_a_hidden_session_with_an_invalid_party_is_still_not_found(self):
        repo = FakeSeats(session=_session(is_hidden=True))
        peers = _peers(parties=EnrollmentPartiesDTO(choices=[], requested_invalid=True))

        assert self._code(repo, peers) == MemberEnrollErrorCode.SESSION_NOT_FOUND

    def test_a_banned_viewer_with_an_invalid_party_is_still_banned(self):
        peers = _peers(
            parties=EnrollmentPartiesDTO(choices=[], requested_invalid=True),
            banned=True,
        )

        assert self._code(peers=peers) == MemberEnrollErrorCode.BANNED

    def test_an_unscheduled_session_the_viewer_holds_nothing_on(self):
        repo = FakeSeats(session=_session(agenda_item=None))

        assert self._code(repo) == MemberEnrollErrorCode.NO_ENROLLMENT_CONFIG

    def test_an_unscheduled_session_still_shows_the_viewers_own_row(self):
        repo = FakeSeats(
            session=_session(agenda_item=None), statuses={_VIEWER.pk: Status.WAITING}
        )

        page, _, _ = _page(repo)

        assert page.user_data[0].user_waiting

    def test_an_event_ban(self):
        assert self._code(peers=_peers(banned=True)) == MemberEnrollErrorCode.BANNED

    def test_a_party_that_is_not_the_viewers(self):
        peers = _peers(parties=EnrollmentPartiesDTO(choices=[], requested_invalid=True))

        assert self._code(peers=peers) == MemberEnrollErrorCode.INVALID_PARTY


class TestReadPage:
    def test_viewer_alone_on_an_open_session(self):
        page, repo, peers = _page()

        assert [member.user for member in page.household] == [_VIEWER]
        assert page.user_data == (SessionUserParticipationData(user=_VIEWER),)
        assert page.fields[0].choices == {
            EnrollmentChoice.ENROLL,
            EnrollmentChoice.WAITLIST,
        }
        assert page.guest_count is None
        assert page.slot_allowance is None
        assert page.enroll_refusal is None
        assert page.access_problem is None
        assert page.party_id is None
        assert repo.log == [("read_session", "konwent", 1)]
        peers.event_bans.is_banned.assert_called_once_with(event_id=5, user_id=1)

    def test_companions_then_members_of_the_viewers_own_party(self):
        repo = FakeSeats(
            statuses={_MEMBER.pk: Status.OFFERED}, overlapping={_COMPANION.pk}
        )
        peers = _peers(parties=_led_party(consent=PartyConsentMode.ACCEPT_INVITES))

        page, _, _ = _page(repo, peers)

        assert page.household == (
            RosterMember(user=_VIEWER),
            RosterMember(user=_COMPANION),
            RosterMember(user=_MEMBER, needs_accept=True),
        )
        assert page.user_data[1:] == (
            SessionUserParticipationData(user=_COMPANION, has_time_conflict=True),
            SessionUserParticipationData(
                user=_MEMBER,
                seat_held=True,
                membership=PartyMemberFlags(is_member=True, needs_accept=True),
            ),
        )
        assert page.party_id == _PARTY_ID
        peers.enrollment.read_users.assert_called_once_with([_MEMBER.pk])
        # Only a restricted event asks a member for their own passes.
        peers.enrollment.has_slot_access.assert_not_called()

    def test_an_offer_to_someone_who_need_not_accept_is_a_pending_offer(self):
        repo = FakeSeats(statuses={_VIEWER.pk: Status.OFFERED})

        page, _, _ = _page(repo)

        assert page.user_data[0].offer_pending
        assert not page.user_data[0].seat_held

    @pytest.mark.parametrize(
        "member",
        (
            {"is_login_less": True},
            {"status": PartyMembershipStatus.INVITED},
            {"is_leader": True},
        ),
    )
    def test_party_people_nobody_acts_for(self, member):
        page, _, peers = _page(peers=_peers(parties=_led_party(**member)))

        assert [m.user for m in page.household] == [_VIEWER, _COMPANION]
        peers.enrollment.read_users.assert_not_called()

    def test_a_party_someone_else_leads_brings_no_members(self):
        parties = _led_party()
        parties = parties.model_copy(
            update={
                "selected": parties.selected.model_copy(update={"is_own_led": False}),
                "companions": [],
            }
        )

        page, _, _ = _page(peers=_peers(parties=parties))

        assert [m.user for m in page.household] == [_VIEWER]

    def test_a_member_whose_account_is_gone_is_left_out(self):
        page, _, _ = _page(peers=_peers(parties=_led_party(), users=[]))

        assert [m.user for m in page.household] == [_VIEWER, _COMPANION]

    def test_a_restricted_event_asks_each_member_for_passes(self):
        repo = FakeSeats(
            session=_session(windows=[_window(restrict_to_configured_users=True)])
        )
        peers = _peers(parties=_led_party(), member_access=False)

        page, _, _ = _page(repo, peers)

        assert page.household[-1] == RosterMember(user=_MEMBER, can_enroll=False)
        assert page.user_data[-1].membership.blocked
        assert page.slot_allowance == VirtualEnrollmentConfig(user_slots=5)
        peers.enrollment.has_slot_access.assert_called_once_with(
            event=repo.session.event, user_email=_MEMBER.email
        )

    def test_anonymous_seats_open_the_guests_stepper(self):
        guests = 2
        repo = FakeSeats(
            session=_session(windows=[_window(allow_anonymous_enrollment=True)]),
            guests=guests,
        )

        page, _, _ = _page(repo)

        assert page.guest_count == guests

    def test_a_full_waiting_list_cap_offers_no_place_on_it(self):
        page, _, _ = _page(FakeSeats(waiting={_VIEWER.pk: 2}))

        assert page.fields[0].choices == {EnrollmentChoice.ENROLL}

    @pytest.mark.parametrize(
        ("windows", "config", "refusal", "problem"),
        (
            ([], None, EnrollRefusal.NOT_AVAILABLE, None),
            (
                [_window(restrict_to_configured_users=True)],
                None,
                EnrollRefusal.ACCESS_REQUIRED,
                AccessProblem.ACCESS,
            ),
            (
                [_window(restrict_to_configured_users=True)],
                VirtualEnrollmentConfig(),
                EnrollRefusal.ACCESS_REQUIRED,
                None,
            ),
        ),
    )
    def test_why_enroll_is_refused(self, windows, config, refusal, problem):
        repo = FakeSeats(session=_session(windows=windows))

        page, _, _ = _page(repo, _peers(config=config))

        assert (page.enroll_refusal, page.access_problem) == (refusal, problem)

    def test_a_restricted_viewer_without_an_address(self):
        repo = FakeSeats(
            session=_session(windows=[_window(restrict_to_configured_users=True)])
        )
        peers = _peers(config=None)
        peers.enrollment.read_viewer.return_value = _VIEWER.model_copy(
            update={"email": ""}
        )

        page, _, _ = _page(repo, peers)

        assert page.enroll_refusal == EnrollRefusal.EMAIL_REQUIRED
        assert page.access_problem == AccessProblem.EMAIL
        assert not page.actor_configured


class TestAllowanceRefusal:
    def _restricted(self, **cfg):
        return FakeSeats(
            session=_session(windows=[_window(restrict_to_configured_users=True)]),
            **cfg,
        )

    def test_an_unrestricted_window_spends_no_passes(self):
        page, repo, peers = _page()

        assert (
            _service(repo, peers).allowance_refusal(
                page=page, choices={_VIEWER.pk: "enroll"}
            )
            is None
        )
        peers.enrollment.can_enroll_users.assert_not_called()

    def test_ticking_someone_already_in_spends_nothing(self):
        repo = self._restricted(statuses={_VIEWER.pk: Status.CONFIRMED})
        page, _, peers = _page(repo)

        refusal = _service(repo, peers).allowance_refusal(
            page=page, choices={_VIEWER.pk: INCLUDE_VALUE}
        )

        assert refusal is None
        peers.enrollment.can_enroll_users.assert_not_called()

    def test_passes_that_cover_the_newcomers(self):
        repo = self._restricted()
        peers = _peers(parties=_led_party())
        page, _, _ = _page(repo, peers)

        refusal = _service(repo, peers).allowance_refusal(
            page=page,
            choices={
                _VIEWER.pk: INCLUDE_VALUE,
                _COMPANION.pk: "",
                _MEMBER.pk: "enroll",
            },
        )

        assert refusal is None
        # A member's seat spends the member's passes, not the viewer's.
        peers.enrollment.can_enroll_users.assert_called_once_with(
            users=[_VIEWER, _COMPANION],
            event=repo.session.event,
            virtual_config=VirtualEnrollmentConfig(user_slots=5),
            users_to_enroll=[_VIEWER],
        )

    def test_spent_passes_name_the_first_newcomer(self):
        repo = self._restricted()
        peers = _peers(parties=_led_party(), passes=lambda **_: False)
        page, _, _ = _page(repo, peers)

        refusal = _service(repo, peers).allowance_refusal(
            page=page, choices={_VIEWER.pk: "", _COMPANION.pk: "enroll"}
        )

        assert refusal == AllowanceRefusal(
            user_id=_COMPANION.pk, name="Kid", used=2, allowed=5, available=0
        )


class TestSessionHiddenFromThePublic:
    def test_a_seat_holder_still_cancels(self):
        repo = FakeSeats(
            session=_session(is_hidden=True), statuses={_VIEWER.pk: Status.CONFIRMED}
        )

        requests, _ = _plan(repo, _peers(), {_VIEWER.pk: "cancel"})

        assert requests == [EnrollRequest(_VIEWER, EnrollmentChoice.CANCEL)]

    def test_a_companions_waiting_place_is_still_cancelled(self):
        repo = FakeSeats(
            session=_session(is_hidden=True), statuses={_COMPANION.pk: Status.WAITING}
        )

        requests, _ = _plan(
            repo, _peers(parties=_led_party()), {_COMPANION.pk: "cancel"}
        )

        assert requests == [EnrollRequest(_COMPANION, EnrollmentChoice.CANCEL)]

    def test_a_companions_place_is_cancelled_from_inside_another_leaders_party(self):
        others = EnrollmentPartiesDTO(
            choices=[],
            selected=SelectedEnrollmentPartyDTO(
                pk=_PARTY_ID,
                name="Ekipa",
                leader_name="Zofia",
                is_own_led=False,
                members=[],
            ),
        )
        own = EnrollmentPartiesDTO(choices=[], companions=[_COMPANION])
        peers = _peers()
        peers.parties.enrollment_selection.side_effect = _selection_by_party(
            own=own, others=others
        )
        repo = FakeSeats(
            session=_session(is_hidden=True), statuses={_COMPANION.pk: Status.WAITING}
        )

        requests, _ = _plan(repo, peers, {_COMPANION.pk: "cancel"})

        assert requests == [EnrollRequest(_COMPANION, EnrollmentChoice.CANCEL)]

    def test_a_stranger_companion_without_a_place_still_finds_nothing(self):
        others = EnrollmentPartiesDTO(choices=[])
        own = EnrollmentPartiesDTO(choices=[], companions=[_COMPANION])
        peers = _peers()
        peers.parties.enrollment_selection.side_effect = _selection_by_party(
            own=own, others=others
        )
        repo = FakeSeats(session=_session(is_hidden=True))

        with pytest.raises(MemberEnrollError) as excinfo:
            _page(repo, peers)

        assert excinfo.value.code == MemberEnrollErrorCode.SESSION_NOT_FOUND

    def test_nobody_new_joins(self):
        repo = FakeSeats(
            session=_session(is_hidden=True), statuses={_VIEWER.pk: Status.CONFIRMED}
        )

        with pytest.raises(MemberEnrollError) as excinfo:
            _plan(repo, _peers(parties=_led_party()), {_COMPANION.pk: "enroll"})

        assert excinfo.value.code == MemberEnrollErrorCode.NO_ELIGIBLE_WINDOW


class TestSubmitRefusals:
    def test_a_seat_with_no_window_to_take_it_from(self):
        repo = FakeSeats(session=_session(windows=[]))
        desk = MagicMock()

        with pytest.raises(MemberEnrollError) as excinfo:
            _plan(repo, _peers(), {_VIEWER.pk: "waitlist"}, desk=desk)

        assert excinfo.value.code == MemberEnrollErrorCode.NO_ELIGIBLE_WINDOW
        desk.take.assert_not_called()

    def test_an_empty_submit_with_no_window_is_still_a_missing_window(self):
        with pytest.raises(MemberEnrollError):
            _plan(FakeSeats(session=_session(windows=[])), _peers(), {})

    def test_cancels_need_no_window(self):
        repo = FakeSeats(
            session=_session(windows=[]), statuses={_VIEWER.pk: Status.CONFIRMED}
        )

        plan = _plan(repo, _peers(), {_VIEWER.pk: "cancel"})

        assert plan == ([EnrollRequest(_VIEWER, EnrollmentChoice.CANCEL)], None)

    @pytest.mark.parametrize(
        ("guests", "desired", "quiet"),
        ((None, False, False), (None, True, True), (1, False, True)),
    )
    def test_nothing_to_change(self, guests, desired, quiet):
        repo = FakeSeats(
            session=_session(windows=[_window(allow_anonymous_enrollment=True)]),
            guests=1,
        )
        desk = MagicMock()

        with pytest.raises(NothingToChangeError) as excinfo:
            _plan(
                repo,
                _peers(),
                {_VIEWER.pk: ""},
                guests=guests,
                desired=desired,
                desk=desk,
            )

        assert excinfo.value.quiet is quiet
        desk.take.assert_not_called()


class TestSubmitExplicit:
    def test_each_posted_action_is_asked_for_in_household_order(self):
        peers = _peers(parties=_led_party(consent=PartyConsentMode.ACCEPT_INVITES))
        repo = FakeSeats(statuses={_VIEWER.pk: Status.CONFIRMED})

        plan = _plan(
            repo,
            peers,
            {_MEMBER.pk: "enroll", _COMPANION.pk: "waitlist", _VIEWER.pk: "cancel"},
        )

        assert plan == (
            [
                EnrollRequest(_VIEWER, EnrollmentChoice.CANCEL),
                EnrollRequest(_COMPANION, EnrollmentChoice.WAITLIST),
                EnrollRequest(
                    _MEMBER,
                    EnrollmentChoice.ENROLL,
                    is_party_member=True,
                    needs_accept=True,
                ),
            ],
            None,
        )

    def test_inactive_people_and_include_values_post_nothing(self):
        peers = _peers(parties=_led_party())
        peers.parties.enrollment_selection.return_value = _led_party().model_copy(
            update={"companions": [_COMPANION.model_copy(update={"is_active": False})]}
        )

        with pytest.raises(NothingToChangeError):
            _plan(
                FakeSeats(), peers, {_VIEWER.pk: INCLUDE_VALUE, _COMPANION.pk: "enroll"}
            )


class TestSubmitDesired:
    def test_fills_seats_in_household_order_then_waits(self):
        peers = _peers(parties=_led_party())
        repo = FakeSeats(session=_session(limit=1))

        requests, __ = _plan(
            repo,
            peers,
            {_VIEWER.pk: INCLUDE_VALUE, _COMPANION.pk: INCLUDE_VALUE, _MEMBER.pk: ""},
            desired=True,
        )

        assert requests == [
            EnrollRequest(_VIEWER, EnrollmentChoice.ENROLL),
            EnrollRequest(_COMPANION, EnrollmentChoice.WAITLIST),
        ]

    def test_unticking_someone_in_cancels_and_their_seat_goes_round(self):
        peers = _peers(parties=_led_party())
        repo = FakeSeats(
            session=_session(limit=1, enrolled=1),
            statuses={_VIEWER.pk: Status.CONFIRMED},
        )

        requests, __ = _plan(
            repo, peers, {_VIEWER.pk: "", _COMPANION.pk: INCLUDE_VALUE}, desired=True
        )

        assert requests == [
            EnrollRequest(_VIEWER, EnrollmentChoice.CANCEL),
            EnrollRequest(_COMPANION, EnrollmentChoice.ENROLL),
        ]

    def test_a_waiting_place_unticked_frees_no_seat_for_the_next_person(self):
        peers = _peers(parties=_led_party())
        repo = FakeSeats(
            session=_session(limit=1, enrolled=1), statuses={_VIEWER.pk: Status.WAITING}
        )

        requests, __ = _plan(
            repo, peers, {_VIEWER.pk: "", _COMPANION.pk: INCLUDE_VALUE}, desired=True
        )

        assert requests == [
            EnrollRequest(_VIEWER, EnrollmentChoice.CANCEL),
            EnrollRequest(_COMPANION, EnrollmentChoice.WAITLIST),
        ]

    def test_someone_in_or_clashing_is_left_where_they_are(self):
        repo = FakeSeats(
            statuses={_VIEWER.pk: Status.WAITING}, conflicted={_COMPANION.pk}
        )
        peers = _peers(parties=_led_party())

        with pytest.raises(NothingToChangeError) as excinfo:
            _plan(
                repo,
                peers,
                {_VIEWER.pk: INCLUDE_VALUE, _COMPANION.pk: INCLUDE_VALUE},
                desired=True,
            )

        assert excinfo.value.quiet

    def test_an_unticked_seat_the_person_owns_stays(self):
        # A trusting member's own row offers no cancel.
        repo = FakeSeats(statuses={_MEMBER.pk: Status.CONFIRMED})
        peers = _peers(parties=_led_party())

        with pytest.raises(NothingToChangeError):
            _plan(repo, peers, {_VIEWER.pk: "", _MEMBER.pk: ""}, desired=True)

    def test_a_held_seat_needs_a_free_seat(self):
        peers = _peers(parties=_led_party(consent=PartyConsentMode.ACCEPT_INVITES))
        repo = FakeSeats(session=_session(limit=1))

        requests, __ = _plan(
            repo,
            peers,
            {_VIEWER.pk: INCLUDE_VALUE, _MEMBER.pk: INCLUDE_VALUE},
            desired=True,
        )

        assert requests == [EnrollRequest(_VIEWER, EnrollmentChoice.ENROLL)]

    def test_a_held_seat_with_room(self):
        peers = _peers(parties=_led_party(consent=PartyConsentMode.ACCEPT_INVITES))

        requests, __ = _plan(
            FakeSeats(), peers, {_MEMBER.pk: INCLUDE_VALUE}, desired=True
        )

        assert requests == [
            EnrollRequest(
                _MEMBER,
                EnrollmentChoice.ENROLL,
                is_party_member=True,
                needs_accept=True,
            )
        ]

    def test_someone_who_can_neither_sit_nor_wait_is_left_out(self):
        # Full, and the waiting-list cap reached.
        repo = FakeSeats(session=_session(limit=0), waiting={_VIEWER.pk: 2})

        with pytest.raises(NothingToChangeError):
            _plan(repo, _peers(), {_VIEWER.pk: INCLUDE_VALUE}, desired=True)

    def test_an_inactive_companion_ticked_in_is_left_out(self):
        peers = _peers(parties=_led_party())
        peers.parties.enrollment_selection.return_value = _led_party().model_copy(
            update={"companions": [_COMPANION.model_copy(update={"is_active": False})]}
        )

        requests, __ = _plan(
            FakeSeats(),
            peers,
            {_VIEWER.pk: INCLUDE_VALUE, _COMPANION.pk: INCLUDE_VALUE},
            desired=True,
        )

        assert requests == [EnrollRequest(_VIEWER, EnrollmentChoice.ENROLL)]

    def test_a_ticked_box_with_no_move_behind_it_asks_for_nothing(self):
        # No window, so no move: the submit asks for no seat and reports the
        # missing window, as an empty one does.
        repo = FakeSeats(session=_session(windows=[]))

        with pytest.raises(MemberEnrollError):
            _plan(repo, _peers(), {_VIEWER.pk: INCLUDE_VALUE}, desired=True)

    def test_a_full_session_with_no_waiting_list_brings_nobody_in(self):
        repo = FakeSeats(session=_session(limit=1, enrolled=1), waiting={_VIEWER.pk: 2})

        with pytest.raises(NothingToChangeError):
            _plan(repo, _peers(), {_VIEWER.pk: INCLUDE_VALUE}, desired=True)


class TestGuests:
    def test_the_posted_headcount_is_the_target(self):
        repo = FakeSeats(
            session=_session(windows=[_window(allow_anonymous_enrollment=True)]),
            guests=1,
        )

        assert _plan(repo, _peers(), {_VIEWER.pk: ""}, guests=3) == ([], 3)

    def test_a_headcount_posted_where_no_window_takes_guests_is_dropped(self):
        plan = _plan(FakeSeats(), _peers(), {_VIEWER.pk: "enroll"}, guests=3)

        assert plan == ([EnrollRequest(_VIEWER, EnrollmentChoice.ENROLL)], None)


class TestReadFooter:
    def test_the_viewers_row_and_fresh_seats(self):
        repo = FakeSeats(statuses={_VIEWER.pk: Status.WAITING, 8: Status.CONFIRMED})

        footer = _service(repo, _peers()).read_footer(
            session_id=_SESSION_ID, viewer_id=_VIEWER.pk
        )

        assert footer == EnrollFooterDTO(
            seats=_seats(enrolled=2), viewer_status=Status.WAITING
        )
