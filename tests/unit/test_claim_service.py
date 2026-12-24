from ludamus.mills.user import ClaimService
from ludamus.pacts.user import ClaimableProfileDTO, ClaimOutcome, ClaimResultDTO
from tests.unit.factories import FakeTransaction

_TOKEN_LENGTH = 64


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
