import math
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta

import pytest

from ludamus.mills.user import ClaimService
from ludamus.mills.user_auth import CrowdAuthService
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.services import DatabaseConstraintError
from ludamus.pacts.user import (
    EMAIL_LINK_MAX_AGE,
    MAX_AVATAR_URL_LENGTH,
    AgeBand,
    AgeBandRequiredError,
    AuthenticationDTO,
    ClaimableProfileDTO,
    ClaimOutcome,
    ClaimResultDTO,
    IdentityDTO,
    UserDTO,
)
from tests.unit.factories import user_dto

SLUG_MAX_LENGTH = 50
_TOKEN_LENGTH = 64
USERNAME = "workos|user_01ME"


def _identity(**overrides) -> IdentityDTO:
    return IdentityDTO(
        **{
            "provider_user_id": "user_01ME",
            "email": "",
            "email_verified": True,
            "name": "",
            "avatar_url": "",
            "legacy_id": "",
        }
        | overrides
    )


@contextmanager
def _atomic():
    yield


class FakeTransaction:
    def __init__(self):
        self.entered = 0
        self.savepoints = 0

    def atomic(self):
        self.entered += 1
        return _atomic()

    def savepoint(self):
        self.savepoints += 1
        return _atomic()


def _reserving(address, *, sent) -> UserDTO:
    return user_dto(
        slug="holder",
        username="workos|holder",
        pending_email=address,
        email_verification_sent_at=sent,
    )


def _user_dto(**overrides) -> UserDTO:
    return user_dto(**{"slug": "me", "username": USERNAME, **overrides})


class FakeUsers:
    def __init__(self, *, users=(), existing_emails=()):
        self._users = list(users)
        self._existing_emails = set(existing_emails)
        self.created = []
        self.updated = []
        self._locked = set()

    def create(self, user_data):
        # NOTE: a row lock cannot serialize an identity before its row exists,
        # so creating one is only safe under that identity's lock.
        assert user_data["username"] in self._locked
        self.created.append(user_data)
        self._users.append(
            _user_dto(
                slug=user_data.get("slug", ""),
                username=user_data.get("username", ""),
                email=user_data.get("email", ""),
                email_verified=user_data.get("email_verified", False),
                name=user_data.get("name", ""),
                age_band=user_data.get("age_band", AgeBand.UNKNOWN),
                is_active=user_data.get("is_active", True),
            )
        )

    def lock_username(self, username):
        self._locked.add(username)

    def _find(self, predicate):
        matches = (user for user in self._users if predicate(user))
        if (found := next(matches, None)) is None:
            raise NotFoundError
        return found

    def read(self, slug):
        return self._find(lambda user: user.slug == slug)

    def read_by_username(self, username):
        return self._find(lambda user: user.username == username)

    def read_by_email(self, email):
        return self._find(lambda user: user.email.lower() == email.lower())

    def update(self, user_slug, user_data):
        self.updated.append((user_slug, user_data))
        self._users = [
            user.model_copy(update=dict(user_data)) if user.slug == user_slug else user
            for user in self._users
        ]

    def set_age_band(self, user_slug, age_band):
        previous = self.read(user_slug).age_band
        self.update(user_slug, {"age_band": age_band})
        return previous

    def email_unavailable(self, *, email, now, exclude_slug=None):
        if not email:
            return False
        # NOTE: like the repository, matches case-insensitively and counts a
        # pending address as reserved only while its confirm link is provable.
        still_provable = now - EMAIL_LINK_MAX_AGE
        others = [user for user in self._users if user.slug != exclude_slug]
        return (
            any(user.email.lower() == email.lower() for user in others)
            or any(
                user.pending_email.lower() == email.lower()
                and user.email_verification_sent_at >= still_provable
                for user in others
                if user.email_verification_sent_at
            )
            or email.lower() in self._existing_emails
        )

    def slug_exists(self, slug):
        return any(user.slug == slug for user in self._users)


class _RacingUsers:
    # create raises the constraint error a concurrent inserter would trigger,
    # and read_by_username misses for the first `misses` calls. misses=1 is the
    # race: the concurrent row becomes visible on the retry. misses=inf is the
    # unadoptable insert: there is no row, so the error was not a race.
    def __init__(self, misses=1):
        self.create_attempts = 0
        self._misses = misses
        self._reads = 0

    @staticmethod
    def lock_username(username):
        _ = username

    def read_by_username(self, username):
        self._reads += 1
        if self._reads <= self._misses:
            raise NotFoundError
        return _user_dto(username=username)

    @staticmethod
    def email_unavailable(*, email, now, exclude_slug=None):
        _ = (email, now, exclude_slug)
        return False

    @staticmethod
    def slug_exists(slug):
        _ = slug
        return False

    def create(self, user_data):
        _ = user_data
        self.create_attempts += 1
        raise DatabaseConstraintError("duplicate key")


class FakeClaims:
    def __init__(self, result=None):
        self._result = result or ClaimResultDTO(outcome=ClaimOutcome.INVALID)
        self.redeemed = []

    def issue(self, *, manager_slug, user_slug):
        raise NotImplementedError

    def read_claimable(self, token):
        raise NotImplementedError

    def redeem(self, *, token, username):
        self.redeemed.append((token, username))
        return self._result


class FakeSubscriptions:
    def __init__(self, *, held=1):
        self.held = held
        self.dropped_for = []

    def unsubscribe_everywhere(self, user_id):
        self.dropped_for.append(user_id)
        return self.held


class FakeSpheres:
    def __init__(self, domains=()):
        self._domains = set(domains)

    def domain_exists(self, domain):
        return domain in self._domains


class FakeClaimRepo:
    def __init__(self, *, claimable=None, usernames=(), accept=True):
        self._claimable = claimable
        self._usernames = set(usernames)
        self._accept = accept
        self.issued = []
        self.converted = []

    def issue_token(self, *, manager_slug, user_slug, token):
        self.issued.append((manager_slug, user_slug, token))
        return self._accept

    def read_claimable(self, token):
        return self._claimable if token == "valid" else None

    def username_exists(self, username):
        return username in self._usernames

    def convert(self, *, token, username):
        if token != "valid":
            return None
        self.converted.append((token, username))
        return self._claimable.slug


class FakeChat:
    def __init__(self):
        self.revoked = []
        self.aged = []

    def revoke_user(self, *, user_id):
        self.revoked.append(user_id)

    def age_changed(self, *, user_id):
        self.aged.append(user_id)


def _claim_service(repo):
    return ClaimService(FakeTransaction(), repo)


def _claimable():
    return ClaimableProfileDTO(name="Kid", slug="kid", manager_name="Parent")


class TestClaimServiceIssue:
    def test_returns_a_fresh_token_the_repo_recorded(self):
        repo = FakeClaimRepo()

        token = _claim_service(repo).issue(manager_slug="parent", user_slug="kid")

        assert token is not None
        assert len(token) == _TOKEN_LENGTH
        assert repo.issued == [("parent", "kid", token)]

    def test_refused_by_repo_yields_none(self):
        repo = FakeClaimRepo(accept=False)

        assert _claim_service(repo).issue(manager_slug="parent", user_slug="x") is None

    def test_read_claimable_passes_through(self):
        service = _claim_service(FakeClaimRepo(claimable=_claimable()))

        assert service.read_claimable("valid") == _claimable()
        assert service.read_claimable("spent") is None


class TestClaimServiceRedeem:
    def test_recipient_already_has_an_account(self):
        repo = FakeClaimRepo(claimable=_claimable(), usernames=["auth0|sub"])

        result = _claim_service(repo).redeem(token="valid", username="auth0|sub")

        assert result == ClaimResultDTO(outcome=ClaimOutcome.ALREADY_AUTHENTICATED)
        assert not repo.converted

    def test_unknown_or_spent_token_is_invalid(self):
        repo = FakeClaimRepo(claimable=_claimable())

        result = _claim_service(repo).redeem(token="spent", username="auth0|sub")

        assert result == ClaimResultDTO(outcome=ClaimOutcome.INVALID)

    def test_converts_the_profile_row(self):
        repo = FakeClaimRepo(claimable=_claimable())

        result = _claim_service(repo).redeem(token="valid", username="auth0|sub")

        assert result == ClaimResultDTO(outcome=ClaimOutcome.CONVERTED, user_slug="kid")
        assert repo.converted == [("valid", "auth0|sub")]


class FakeIdentity:
    def __init__(self, identity=None):
        self.identity = identity or _identity()
        self.codes = []

    def authorization_url(self, *, redirect_uri, state, sign_up):
        return f"https://idp.example/authorize?{redirect_uri}&{state}&{sign_up}"

    def authenticate(self, code):
        self.codes.append(code)
        return AuthenticationDTO(identity=self.identity, session_id="session_01")

    @staticmethod
    def logout_url(*, session_id, return_to):
        return f"https://idp.example/logout?{session_id}&{return_to}"


def _service(
    *,
    users,
    claims=None,
    spheres=None,
    transaction=None,
    identity=None,
    subscriptions=None,
    chat=None,
):
    return CrowdAuthService(
        transaction=transaction or FakeTransaction(),
        users=users,
        spheres=spheres or FakeSpheres(),
        claims=claims or FakeClaims(),
        identity=identity or FakeIdentity(),
        subscriptions=subscriptions or FakeSubscriptions(),
        chat=chat or FakeChat(),
    )


def _login(service, **kwargs):
    return service.complete_login(authentication=service.authenticate("code"), **kwargs)


class TestProviderUrls:
    def test_sign_up_hint_and_state_reach_the_provider(self):
        service = _service(users=FakeUsers())

        url = service.login_url(redirect_uri="https://cb", state="s1", sign_up=True)

        assert url == "https://idp.example/authorize?https://cb&s1&True"

    def test_logout_ends_the_provider_session(self):
        service = _service(users=FakeUsers())

        url = service.logout_url(session_id="session_01", return_to="https://home")

        assert url == "https://idp.example/logout?session_01&https://home"


class TestCompleteLogin:
    def test_returns_existing_user_without_create(self):
        users = FakeUsers(users=[_user_dto()])
        identity = FakeIdentity()
        service = _service(users=users, identity=identity)

        result = _login(service)

        assert identity.codes == ["code"]
        assert result.user.username == USERNAME
        assert result.claim_outcome is None
        assert result.session_id == "session_01"
        assert result.email_conflict is False
        assert not users.created

    def test_creates_missing_user_in_transaction(self):
        users = FakeUsers()
        transaction = FakeTransaction()
        identity = FakeIdentity(
            _identity(email="new@example.com", name="New", avatar_url="https://a/b")
        )
        service = _service(users=users, transaction=transaction, identity=identity)

        result = _login(service)

        assert transaction.savepoints == 1
        assert users.created == [
            {
                "age_band": AgeBand.UNKNOWN,
                "slug": "user_01me",
                "username": USERNAME,
                "email": "new@example.com",
                "email_verified": True,
                "avatar_url": "https://a/b",
                "name": "New",
            }
        ]
        assert result.user.username == USERNAME
        assert result.email_conflict is False

    def test_id_without_slug_characters_falls_back_to_user(self):
        users = FakeUsers()
        identity = FakeIdentity(_identity(provider_user_id="|||"))
        service = _service(users=users, identity=identity)

        _login(service)

        assert users.created[0]["slug"] == "user"

    def test_avatar_at_the_column_width_is_kept(self):
        users = FakeUsers()
        url = "https://a/" + "x" * (MAX_AVATAR_URL_LENGTH - len("https://a/"))
        identity = FakeIdentity(_identity(avatar_url=url))
        service = _service(users=users, identity=identity)

        _login(service)

        assert users.created[0]["avatar_url"] == url

    def test_create_strips_duplicate_email_and_reports_conflict(self):
        users = FakeUsers(existing_emails={"taken@example.com"})
        identity = FakeIdentity(_identity(email="taken@example.com"))
        service = _service(users=users, identity=identity)

        result = _login(service)

        assert (users.created[0]["email"], users.created[0]["email_verified"]) == (
            "",
            False,
        )
        assert result.email_conflict is True

    def test_fresh_reservation_by_another_account_is_a_conflict(self):
        holder = _reserving("held@example.com", sent=datetime.now(UTC))
        users = FakeUsers(users=[holder])
        identity = FakeIdentity(_identity(email="held@example.com"))
        service = _service(users=users, identity=identity)

        result = _login(service)

        assert result.email_conflict is True
        assert not users.created[0]["email"]

    def test_converted_claim_returns_claimed_user(self):
        claimed = _user_dto(slug="kid", username="connected|kid")
        users = FakeUsers(users=[claimed])
        claims = FakeClaims(
            ClaimResultDTO(outcome=ClaimOutcome.CONVERTED, user_slug="kid")
        )
        service = _service(users=users, claims=claims)

        result = _login(service, claim_token="token")

        assert claims.redeemed == [("token", USERNAME)]
        assert result.claim_outcome == ClaimOutcome.CONVERTED
        assert result.user.slug == "kid"
        assert not users.created

    def test_failed_claim_keeps_existing_account(self):
        users = FakeUsers(users=[_user_dto()])
        claims = FakeClaims(ClaimResultDTO(outcome=ClaimOutcome.ALREADY_AUTHENTICATED))
        service = _service(users=users, claims=claims)

        result = _login(service, claim_token="token")

        assert result.claim_outcome == ClaimOutcome.ALREADY_AUTHENTICATED
        assert result.user.username == USERNAME

    def test_invalid_claim_still_creates_the_account(self):
        users = FakeUsers()
        claims = FakeClaims(ClaimResultDTO(outcome=ClaimOutcome.INVALID))
        service = _service(users=users, claims=claims)

        result = _login(service, claim_token="spent")

        assert result.claim_outcome == ClaimOutcome.INVALID
        assert result.user.username == USERNAME
        assert users.created[0]["username"] == USERNAME

    def test_no_claim_token_skips_redemption(self):
        claims = FakeClaims()
        service = _service(users=FakeUsers(users=[_user_dto()]), claims=claims)

        _login(service)

        assert not claims.redeemed

    def test_concurrent_insert_is_adopted(self):
        # read_by_username misses, then create raises the unique-constraint
        # error because a concurrent callback already inserted the row; the
        # service swallows it and re-reads the now-present user.
        users = _RacingUsers()
        service = _service(users=users)

        result = _login(service)

        assert result.user.username == USERNAME
        assert users.create_attempts == 1

    def test_truncates_slug_to_field_width(self):
        users = FakeUsers()
        identity = FakeIdentity(_identity(provider_user_id="user_" + "a" * 80))
        service = _service(users=users, identity=identity)

        _login(service)

        assert len(users.created[0]["slug"]) <= SLUG_MAX_LENGTH

    def test_de_collides_slug_owned_by_another_row(self):
        # A CONNECTED companion already owns the slug; the new ACTIVE account
        # must get a different, non-colliding slug rather than fail the insert.
        users = FakeUsers(users=[_user_dto(slug="user_01me", username="connected|x")])
        service = _service(users=users)

        _login(service)

        assert users.created[0]["slug"] != "user_01me"

    def test_unadoptable_constraint_error_surfaces(self):
        # The insert fails and no row can be read back, so the real database
        # error must propagate instead of a bare NotFoundError.
        service = _service(users=_RacingUsers(misses=math.inf))

        with pytest.raises(DatabaseConstraintError):
            _login(service)


class TestSyncIdentity:
    def test_updates_in_transaction_and_returns_fresh_user(self):
        users = FakeUsers(users=[_user_dto(name="")])
        transaction = FakeTransaction()
        identity = FakeIdentity(_identity(name="New Name"))
        service = _service(users=users, transaction=transaction, identity=identity)

        result = _login(service)

        assert transaction.entered == 1
        assert users.updated == [("me", {"name": "New Name"})]
        assert result.user.name == "New Name"

    @pytest.mark.parametrize("verified", (True, False))
    def test_unverified_stored_address_takes_the_claim(self, verified):
        users = FakeUsers(users=[_user_dto(name="Me", email="old@example.com")])
        identity = FakeIdentity(
            _identity(email="mine@example.com", email_verified=verified)
        )
        service = _service(users=users, identity=identity)

        _login(service)

        assert users.updated == [
            (
                "me",
                {
                    "email": "mine@example.com",
                    "email_verified": verified,
                    "pending_email": "",
                },
            )
        ]

    def test_verified_claim_proves_the_stored_address(self):
        users = FakeUsers(users=[_user_dto(name="Me", email="mine@example.com")])
        identity = FakeIdentity(_identity(email="mine@example.com"))
        service = _service(users=users, identity=identity)

        result = _login(service)

        assert users.updated == [("me", {"email_verified": True})]
        assert result.user.email_verified is True

    def test_unverified_claim_of_the_stored_address_changes_nothing(self):
        users = FakeUsers(users=[_user_dto(name="Me", email="mine@example.com")])
        identity = FakeIdentity(
            _identity(email="mine@example.com", email_verified=False)
        )
        service = _service(users=users, identity=identity)

        _login(service)

        assert not users.updated

    def test_verified_stored_address_is_not_reverted(self):
        users = FakeUsers(
            users=[
                _user_dto(name="Me", email="chosen@example.com", email_verified=True)
            ]
        )
        identity = FakeIdentity(_identity(email="idp@example.com"))
        service = _service(users=users, identity=identity)

        result = _login(service)

        assert not users.updated
        assert result.user.email == "chosen@example.com"

    def test_new_provider_avatar_replaces_the_old_one(self):
        users = FakeUsers(users=[_user_dto(name="Me", avatar_url="https://old")])
        identity = FakeIdentity(_identity(avatar_url="https://new"))
        service = _service(users=users, identity=identity)

        result = _login(service)

        assert users.updated == [("me", {"avatar_url": "https://new"})]
        assert result.user.avatar_url == "https://new"

    def test_recased_own_email_is_synced(self):
        users = FakeUsers(users=[_user_dto(name="Me", email="Me@Example.com")])
        identity = FakeIdentity(_identity(email="me@example.com"))
        service = _service(users=users, identity=identity)

        _login(service)

        assert users.updated == [
            (
                "me",
                {
                    "email": "me@example.com",
                    "email_verified": True,
                    "pending_email": "",
                },
            )
        ]

    @pytest.mark.parametrize(
        ("sent_ago", "blocked"),
        ((timedelta(hours=1), True), (EMAIL_LINK_MAX_AGE + timedelta(hours=1), False)),
    )
    def test_only_a_live_reservation_blocks_the_claim(self, sent_ago, blocked):
        holder = _reserving("held@example.com", sent=datetime.now(UTC) - sent_ago)
        users = FakeUsers(users=[_user_dto(name="Me", email="old@example.com"), holder])
        identity = FakeIdentity(_identity(email="held@example.com"))
        service = _service(users=users, identity=identity)

        result = _login(service)

        assert result.user.email == (
            "old@example.com" if blocked else "held@example.com"
        )

    def test_drops_colliding_email_but_applies_rest(self):
        users = FakeUsers(
            users=[_user_dto(name="")], existing_emails={"taken@example.com"}
        )
        identity = FakeIdentity(_identity(email="taken@example.com", name="New Name"))
        service = _service(users=users, identity=identity)

        _login(service)

        assert users.updated == [("me", {"name": "New Name"})]

    def test_nothing_new_skips_update(self):
        users = FakeUsers(
            users=[_user_dto(name="Me", email="me@example.com", email_verified=True)]
        )
        identity = FakeIdentity(_identity(email="me@example.com", name="Other"))
        service = _service(users=users, identity=identity)

        _login(service)

        assert not users.updated

    def test_overlong_avatar_is_dropped(self):
        users = FakeUsers(users=[_user_dto(avatar_url="https://old")])
        long_url = "https://a/" + "x" * MAX_AVATAR_URL_LENGTH
        identity = FakeIdentity(_identity(avatar_url=long_url))
        service = _service(users=users, identity=identity)

        _login(service)

        assert not users.updated


class TestLegacyLinking:
    def test_external_id_links_auth0_account(self):
        legacy = _user_dto(slug="old", username="auth0|google-oauth2|1")
        users = FakeUsers(users=[legacy])
        transaction = FakeTransaction()
        identity = FakeIdentity(_identity(legacy_id="google-oauth2|1"))
        service = _service(users=users, transaction=transaction, identity=identity)

        result = _login(service)

        assert users.updated == [("old", {"username": USERNAME})]
        assert transaction.entered == 1
        assert result.user.slug == "old"
        assert not users.created

    def test_verified_email_links_auth0_account(self):
        legacy = _user_dto(slug="old", username="auth0|x", email="me@example.com")
        users = FakeUsers(users=[legacy])
        identity = FakeIdentity(_identity(email="Me@Example.com"))
        service = _service(users=users, identity=identity)

        result = _login(service)

        assert result.user.slug == "old"
        assert result.user.username == USERNAME

    @pytest.mark.parametrize(
        ("username", "verified"),
        (("auth0|x", False), ("workos|user_OTHER", True), ("connected|x", True)),
    )
    def test_email_does_not_link_otherwise(self, username, verified):
        other = _user_dto(slug="other", username=username, email="me@example.com")
        users = FakeUsers(users=[other])
        identity = FakeIdentity(
            _identity(email="me@example.com", email_verified=verified)
        )
        service = _service(users=users, identity=identity)

        result = _login(service)

        assert result.user.slug != "other"
        assert users.created[0]["username"] == USERNAME

    def test_missing_import_link_does_not_fall_back_to_email(self):
        other = _user_dto(slug="other", username="auth0|x", email="me@example.com")
        users = FakeUsers(users=[other])
        identity = FakeIdentity(
            _identity(legacy_id="deleted-in-auth0", email="me@example.com")
        )
        service = _service(users=users, identity=identity)

        result = _login(service)

        assert result.user.slug != "other"
        assert users.created[0]["username"] == USERNAME

    def test_whole_login_runs_in_one_transaction(self):
        legacy = _user_dto(slug="old", username="auth0|abc", name="")
        users = FakeUsers(users=[legacy])
        transaction = FakeTransaction()
        identity = FakeIdentity(_identity(legacy_id="abc", name="New Name"))
        service = _service(users=users, transaction=transaction, identity=identity)

        _login(service)

        assert transaction.entered == 1
        assert users.updated == [
            ("old", {"username": USERNAME}),
            ("old", {"name": "New Name"}),
        ]

    def test_linked_account_is_already_authenticated_for_claims(self):
        legacy = _user_dto(slug="old", username="auth0|abc")
        users = FakeUsers(users=[legacy])
        claims = FakeClaims(ClaimResultDTO(outcome=ClaimOutcome.ALREADY_AUTHENTICATED))
        identity = FakeIdentity(_identity(legacy_id="abc"))
        service = _service(users=users, claims=claims, identity=identity)

        result = _login(service, claim_token="token")

        assert users.updated[0] == ("old", {"username": USERNAME})
        assert claims.redeemed == [("token", USERNAME)]
        assert result.user.slug == "old"


class TestIsKnownSphereDomain:
    def test_answers_from_the_sphere_repo(self):
        service = _service(users=FakeUsers(), spheres=FakeSpheres(["a.example.com"]))

        assert service.is_known_sphere_domain("a.example.com") is True
        assert service.is_known_sphere_domain("b.example.com") is False


class TestHasAccount:
    def test_known_identity_has_an_account(self):
        service = _service(users=FakeUsers(users=[_user_dto()]))

        assert service.has_account(_identity()) is True

    def test_legacy_account_counts(self):
        legacy = _user_dto(slug="old", username="auth0|abc")
        service = _service(users=FakeUsers(users=[legacy]))

        assert service.has_account(_identity(legacy_id="abc")) is True

    def test_unknown_identity_has_none(self):
        assert _service(users=FakeUsers()).has_account(_identity()) is False


class TestDeclaredAgeRange:
    def test_new_account_is_created_with_the_declared_age_range(self):
        users = FakeUsers()

        result = _login(_service(users=users), age_band=AgeBand.SIXTEEN_PLUS)

        assert result.user.age_band == AgeBand.SIXTEEN_PLUS

    def test_converted_claim_takes_the_declared_age_range(self):
        users = FakeUsers(users=[_user_dto(slug="kid", username="connected|kid")])
        claims = FakeClaims(
            ClaimResultDTO(outcome=ClaimOutcome.CONVERTED, user_slug="kid")
        )

        result = _login(
            _service(users=users, claims=claims),
            claim_token="valid",
            age_band=AgeBand.THIRTEEN_TO_FIFTEEN,
        )

        assert result.user.age_band == AgeBand.THIRTEEN_TO_FIFTEEN

    def test_existing_account_keeps_its_age_range(self):
        users = FakeUsers(users=[_user_dto(age_band=AgeBand.SIXTEEN_PLUS)])

        result = _login(_service(users=users), age_band=AgeBand.THIRTEEN_TO_FIFTEEN)

        assert result.user.age_band == AgeBand.SIXTEEN_PLUS


_CHILD = {
    "email": "child@example.com",
    "name": "Child",
    "avatar_url": "https://pic.test/child",
}


class TestSignupRejection:
    def test_rejection_before_completion_is_a_durable_denial(self):
        users = FakeUsers()
        service = _service(users=users, identity=FakeIdentity(_identity(**_CHILD)))

        service.reject_signup(_identity(**_CHILD))
        result = _login(service, age_band=AgeBand.SIXTEEN_PLUS)

        assert result.user.is_active is False
        assert result.user.age_band == AgeBand.UNKNOWN
        assert (result.user.email, result.user.name, result.user.avatar_url) == (
            "",
            "",
            "",
        )

    def test_rejection_after_completion_disables_and_revokes_subscriptions(self):
        users = FakeUsers(users=[_user_dto(age_band=AgeBand.SIXTEEN_PLUS)])
        subscriptions = FakeSubscriptions()

        _service(users=users, subscriptions=subscriptions).reject_signup(_identity())

        assert users.read("me").is_active is False
        assert users.read("me").age_band == AgeBand.UNKNOWN
        assert subscriptions.dropped_for == [users.read("me").pk]

    def test_rejection_disables_a_legacy_account_it_links(self):
        legacy = _user_dto(slug="old", username="auth0|abc")
        users = FakeUsers(users=[legacy])

        _service(users=users).reject_signup(_identity(legacy_id="abc"))

        assert users.read("old").is_active is False
        assert users.read("old").username == USERNAME


class TestAgeConfirmation:
    @pytest.mark.parametrize(
        ("previous", "declared"),
        (
            (AgeBand.UNKNOWN, AgeBand.SIXTEEN_PLUS),
            (AgeBand.SIXTEEN_PLUS, AgeBand.THIRTEEN_TO_FIFTEEN),
            (AgeBand.THIRTEEN_TO_FIFTEEN, AgeBand.SIXTEEN_PLUS),
        ),
    )
    def test_an_age_change_invalidates_browser_consent(self, previous, declared):
        user = _user_dto(age_band=previous)
        users = FakeUsers(users=[user])

        _service(users=users).confirm_age(user_slug=user.slug, age_band=declared)

        assert users.read(user.slug).privacy_revision != user.privacy_revision

    def test_the_chat_hears_of_an_age_change_and_not_of_the_same_age(self):
        # Who may be in someone's chats can hang on their age, the two-person
        # party chat among them.
        user = _user_dto(age_band=AgeBand.SIXTEEN_PLUS)
        chat = FakeChat()
        service = _service(users=FakeUsers(users=[user]), chat=chat)

        service.confirm_age(user_slug=user.slug, age_band=AgeBand.SIXTEEN_PLUS)
        service.confirm_age(user_slug=user.slug, age_band=AgeBand.THIRTEEN_TO_FIFTEEN)

        assert chat.aged == [user.pk]

    def test_reconfirming_the_same_age_preserves_browser_consent(self):
        user = _user_dto(age_band=AgeBand.SIXTEEN_PLUS)
        users = FakeUsers(users=[user])

        _service(users=users).confirm_age(
            user_slug=user.slug, age_band=AgeBand.SIXTEEN_PLUS
        )

        assert users.read(user.slug).privacy_revision == user.privacy_revision

    def test_underage_account_cannot_keep_independent_access(self):
        users = FakeUsers(users=[_user_dto(age_band=AgeBand.SIXTEEN_PLUS)])
        chat = FakeChat()

        _service(users=users, chat=chat).disable_underage_account("me")

        user = users.read("me")
        assert user.is_active is False
        assert user.age_band == AgeBand.UNKNOWN
        assert chat.revoked == [user.pk]

    @pytest.mark.parametrize(
        "age_band", (AgeBand.THIRTEEN_TO_FIFTEEN, AgeBand.SIXTEEN_PLUS)
    )
    def test_confirmed_range_is_persisted(self, age_band):
        users = FakeUsers(users=[_user_dto()])

        _service(users=users).confirm_age(user_slug="me", age_band=age_band)

        assert users.read("me").age_band == age_band

    def test_unknown_is_not_an_age_confirmation(self):
        users = FakeUsers(users=[_user_dto()])

        with pytest.raises(AgeBandRequiredError):
            _service(users=users).confirm_age(user_slug="me", age_band=AgeBand.UNKNOWN)

        assert users.read("me").age_band == AgeBand.UNKNOWN

    @pytest.mark.parametrize(
        ("previous", "declared"),
        (
            (AgeBand.UNKNOWN, AgeBand.SIXTEEN_PLUS),
            (AgeBand.SIXTEEN_PLUS, AgeBand.THIRTEEN_TO_FIFTEEN),
            (AgeBand.THIRTEEN_TO_FIFTEEN, AgeBand.THIRTEEN_TO_FIFTEEN),
        ),
    )
    def test_subscriptions_need_fresh_consent_unless_already_16_plus(
        self, previous, declared
    ):
        users = FakeUsers(users=[_user_dto(pk=7, age_band=previous)])
        subscriptions = FakeSubscriptions()

        dropped = _service(users=users, subscriptions=subscriptions).confirm_age(
            user_slug="me", age_band=declared
        )

        assert dropped is True
        assert subscriptions.dropped_for == [7]

    def test_nothing_reported_dropped_when_no_subscriptions_were_held(self):
        users = FakeUsers(users=[_user_dto(age_band=AgeBand.UNKNOWN)])

        dropped = _service(
            users=users, subscriptions=FakeSubscriptions(held=0)
        ).confirm_age(user_slug="me", age_band=AgeBand.SIXTEEN_PLUS)

        assert dropped is False

    def test_a_16_plus_account_reconfirming_keeps_its_subscriptions(self):
        users = FakeUsers(users=[_user_dto(age_band=AgeBand.SIXTEEN_PLUS)])
        subscriptions = FakeSubscriptions()

        dropped = _service(users=users, subscriptions=subscriptions).confirm_age(
            user_slug="me", age_band=AgeBand.SIXTEEN_PLUS
        )

        assert dropped is False
        assert not subscriptions.dropped_for
