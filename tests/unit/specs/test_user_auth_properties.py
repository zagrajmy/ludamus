"""Rules of an age declaration and of a sign-in's identity claim.

Each property states one rule `decide_age_change`, `decide_email_claim` or
`plan_identity_sync` keeps for every stored account and every claim.
`HYPOTHESIS_PROFILE=crosshair` solves for a counterexample instead of drawing
random ones.
"""

from hypothesis import example, given
from hypothesis import strategies as st

from ludamus.pacts.user import AgeBand, UserData
from ludamus.specs.user_auth import (
    ConsentKept,
    ConsentReset,
    Email,
    EmailConfirmed,
    EmailKept,
    EmailRefused,
    EmailReplaced,
    SubscriptionsDropped,
    decide_age_change,
    decide_email_claim,
    plan_identity_sync,
)
from tests.unit.factories import user_dto

_MINE = "mine@example.com"
_THEIRS = "theirs@example.com"
_PICTURE = "https://cdn.example.com/a.png"

_age_bands = st.sampled_from(AgeBand)
# NOTE: a small pool, so a claim often names the stored address.
_addresses = st.sampled_from(["", _MINE, _THEIRS])
_emails = st.builds(Email, address=_addresses, verified=st.booleans())
_names = st.sampled_from(["", "  ", "Ada Lovelace", "ada@example.com"])
_pictures = st.sampled_from(["", _PICTURE, "https://cdn.example.com/b.png"])


@st.composite
def claims(draw: st.DrawFn) -> UserData:
    claim = UserData()
    if draw(st.booleans()):
        claim["email"] = draw(_addresses)
    if draw(st.booleans()):
        claim["email_verified"] = draw(st.booleans())
    if draw(st.booleans()):
        claim["name"] = draw(st.sampled_from(["Grace Hopper", "g@example.com"]))
    if draw(st.booleans()):
        claim["avatar_url"] = draw(_pictures)
    return claim


_users = st.builds(
    user_dto,
    email=_addresses,
    email_verified=st.booleans(),
    name=_names,
    avatar_url=_pictures,
)


def _stored(address: str = "", *, verified: bool = False) -> Email:
    return Email(address=address, verified=verified)


def _claimed(address: str = "", *, verified: bool = False) -> Email:
    return Email(address=address, verified=verified)


@given(_age_bands, _age_bands)
@example(AgeBand.SIXTEEN_PLUS, AgeBand.SIXTEEN_PLUS)
@example(AgeBand.THIRTEEN_TO_FIFTEEN, AgeBand.SIXTEEN_PLUS)
def test_consent_stands_only_for_an_account_that_was_and_stays_16_plus(
    previous, declared
):
    decision = decide_age_change(previous, declared)

    stays_adult = (
        previous.allows_optional_features and declared.allows_optional_features
    )
    assert isinstance(decision, ConsentKept) == stays_adult


@given(_age_bands, _age_bands)
@example(AgeBand.UNKNOWN, AgeBand.THIRTEEN_TO_FIFTEEN)
@example(AgeBand.SIXTEEN_PLUS, AgeBand.THIRTEEN_TO_FIFTEEN)
def test_a_different_age_range_asks_the_browser_for_consent_again(previous, declared):
    decision = decide_age_change(previous, declared)

    assert isinstance(decision, ConsentReset) == (previous != declared)


@given(_age_bands)
@example(AgeBand.THIRTEEN_TO_FIFTEEN)
@example(AgeBand.UNKNOWN)
def test_the_same_range_below_16_only_drops_subscriptions(age_band):
    decision = decide_age_change(age_band, age_band)

    below_16 = not age_band.allows_optional_features
    assert isinstance(decision, SubscriptionsDropped) == below_16


@given(_emails, st.booleans(), st.booleans())
@example(stored=_stored(_MINE), verified=True, taken=True)
def test_a_claim_without_an_address_changes_nothing(stored, verified, taken):
    decision = decide_email_claim(
        stored=stored, claim=_claimed(verified=verified), taken=taken
    )

    assert decision == EmailKept()


@given(_emails, _emails, st.booleans())
@example(stored=_stored(_MINE), claim=_claimed(_MINE, verified=True), taken=False)
@example(
    stored=_stored(_MINE, verified=True),
    claim=_claimed(_MINE, verified=True),
    taken=False,
)
@example(stored=_stored(_MINE), claim=_claimed(_THEIRS, verified=True), taken=False)
def test_a_verified_claim_confirms_the_stored_address_it_names(stored, claim, taken):
    decision = decide_email_claim(stored=stored, claim=claim, taken=taken)

    proves_stored = (
        bool(claim.address)
        and claim.address == stored.address
        and claim.verified
        and not stored.verified
    )
    assert isinstance(decision, EmailConfirmed) == proves_stored


@given(_emails, _emails, st.booleans())
@example(
    stored=_stored(_MINE, verified=True),
    claim=_claimed(_THEIRS, verified=True),
    taken=False,
)
@example(stored=_stored(_MINE, verified=True), claim=_claimed(_THEIRS), taken=True)
def test_a_verified_stored_address_is_never_given_up(stored, claim, taken):
    decision = decide_email_claim(stored=stored, claim=claim, taken=taken)

    if stored.address and stored.verified:
        assert decision == EmailKept()


@given(_emails, _emails)
@example(_stored(), _claimed(_THEIRS, verified=True))
@example(_stored(_MINE), _claimed(_THEIRS))
def test_an_address_another_account_holds_is_never_adopted(stored, claim):
    decision = decide_email_claim(stored=stored, claim=claim, taken=True)

    assert not isinstance(decision, EmailReplaced)


@given(_emails, _emails, st.booleans())
@example(stored=_stored(), claim=_claimed(_THEIRS), taken=True)
@example(stored=_stored(_MINE), claim=_claimed(_THEIRS), taken=True)
@example(stored=_stored(_MINE), claim=_claimed(_MINE), taken=True)
def test_only_a_wanted_address_someone_else_holds_is_refused(stored, claim, taken):
    decision = decide_email_claim(stored=stored, claim=claim, taken=taken)

    wanted = bool(claim.address) and claim.address != stored.address
    keeps_stored = bool(stored.address) and stored.verified
    assert isinstance(decision, EmailRefused) == (wanted and not keeps_stored and taken)


@given(_emails, _emails)
@example(_stored(), _claimed(_MINE, verified=True))
@example(_stored(_THEIRS), _claimed(_MINE))
def test_a_free_address_replaces_an_unproven_one_as_claimed(stored, claim):
    decision = decide_email_claim(stored=stored, claim=claim, taken=False)

    wanted = bool(claim.address) and claim.address != stored.address
    keeps_stored = bool(stored.address) and stored.verified
    if wanted and not keeps_stored:
        assert decision == EmailReplaced(claim)
    else:
        assert not isinstance(decision, EmailReplaced)


@given(_users, claims(), st.booleans())
@example(
    user=user_dto(name="Ada Lovelace"), claim=UserData(name="Grace Hopper"), taken=False
)
def test_a_name_the_person_chose_is_never_overwritten(user, claim, taken):
    plan = plan_identity_sync(user=user, claim=claim, claim_email_taken=taken)

    if user.name == "Ada Lovelace":
        assert "name" not in plan


@given(_users, claims(), st.booleans())
@example(
    user=user_dto(name="ada@example.com"),
    claim=UserData(name="Grace Hopper"),
    taken=False,
)
@example(user=user_dto(name="  "), claim=UserData(name="Grace Hopper"), taken=False)
def test_a_claimed_name_fills_a_missing_or_email_shaped_one(user, claim, taken):
    plan = plan_identity_sync(user=user, claim=claim, claim_email_taken=taken)

    if "name" in claim and user.name != "Ada Lovelace":
        assert plan["name"] == claim["name"]


@given(_users, claims(), st.booleans())
@example(
    user=user_dto(avatar_url=_PICTURE), claim=UserData(avatar_url=_PICTURE), taken=False
)
@example(user=user_dto(), claim=UserData(avatar_url=_PICTURE), taken=False)
def test_a_picture_is_written_only_when_it_differs(user, claim, taken):
    plan = plan_identity_sync(user=user, claim=claim, claim_email_taken=taken)

    differs = "avatar_url" in claim and claim["avatar_url"] != user.avatar_url
    assert ("avatar_url" in plan) == differs
    if differs:
        assert plan["avatar_url"] == claim["avatar_url"]


@given(_users, claims(), st.booleans())
@example(
    user=user_dto(email=_MINE),
    claim=UserData(email=_MINE, email_verified=True),
    taken=False,
)
@example(user=user_dto(), claim=UserData(email=_MINE, email_verified=True), taken=False)
@example(user=user_dto(), claim=UserData(email=_MINE), taken=False)
@example(user=user_dto(), claim=UserData(email=_THEIRS), taken=True)
@example(
    user=user_dto(email=_MINE, email_verified=True),
    claim=UserData(email=_THEIRS),
    taken=False,
)
@example(
    user=user_dto(email=_MINE, email_verified=True),
    claim=UserData(email=_MINE, email_verified=True),
    taken=False,
)
@example(user=user_dto(email=_MINE), claim=UserData(email_verified=True), taken=False)
def test_the_plan_writes_the_email_fields_the_email_decision_names(user, claim, taken):
    plan = plan_identity_sync(user=user, claim=claim, claim_email_taken=taken)

    decision = decide_email_claim(
        stored=Email(address=user.email, verified=user.email_verified),
        claim=Email(
            address=claim.get("email", ""), verified=claim.get("email_verified", False)
        ),
        taken=taken,
    )
    email_fields = {
        key: value
        for key, value in plan.items()
        if key in {"email", "email_verified", "pending_email"}
    }
    match decision:
        case EmailConfirmed():
            assert email_fields == {"email_verified": True}
        case EmailReplaced(email=email):
            # A confirm link still out for a pending address is stale once
            # the provider proves another one.
            assert email_fields == {
                "email": email.address,
                "email_verified": email.verified,
                "pending_email": "",
            }
        case _:
            assert not email_fields


@given(_users, claims(), st.booleans())
@example(user=user_dto(), claim=UserData(email=_MINE), taken=False)
def test_the_plan_leaves_the_claim_it_was_given_untouched(user, claim, taken):
    before = claim.copy()

    plan_identity_sync(user=user, claim=claim, claim_email_taken=taken)

    assert claim == before
