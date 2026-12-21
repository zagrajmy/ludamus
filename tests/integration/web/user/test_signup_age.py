import json
from datetime import UTC, datetime, timedelta
from http import HTTPStatus
from secrets import token_urlsafe
from types import SimpleNamespace
from unittest.mock import ANY, patch
from urllib.parse import urlencode

import pytest
from django.contrib import messages
from django.core.cache import cache
from django.test import Client
from django.urls import reverse

from ludamus.inits.services import Services
from ludamus.links.db.django.models import SphereSubscription, User
from ludamus.pacts.services import DatabaseConstraintError
from ludamus.pacts.user import AgeBand, AgeBandRequiredError, UserType
from tests.integration.conftest import SessionParticipationFactory, UserFactory
from tests.integration.utils import (
    FormErrorsMatcher,
    assert_login_required,
    assert_response,
)
from tests.integration.web.user.workos_responses import (
    AUTHENTICATE,
    SESSION_ID,
    authenticate_response,
)

CALLBACK_URL = reverse("web:crowd:auth:login-callback")
GATE_URL = reverse("web:crowd:auth:signup-age")
PROFILE_AGE_URL = reverse("user:profile-age-range")
GUARDIAN_CONTEXT = {
    "min_age": 13,
    "guardian_login_url": (
        "https://api.workos.com/user_management/sessions/logout?"
        + urlencode(
            {
                "session_id": SESSION_ID,
                "return_to": "http://testserver/crowd/auth/do/login",
            }
        )
    ),
}


def _reach_gate(client, sub, **user):
    state_token = token_urlsafe(32)
    cache.set(
        f"oauth_state:{state_token}",
        json.dumps({"redirect_to": None, "created_at": datetime.now(UTC).isoformat()}),
        timeout=600,
    )
    with patch(AUTHENTICATE, return_value=authenticate_response(sub, **user)):
        return client.get(CALLBACK_URL, {"state": state_token, "code": "abc"})


def _answer(client, age_band, *, name: str = "Signup Tester"):
    page = client.get(GATE_URL)
    token = page.context_data["form"]["confirmation_token"].value()
    return client.post(
        GATE_URL, {"age_band": age_band, "name": name, "confirmation_token": token}
    )


def _update(client, age_band, **extra):
    return client.post(PROFILE_AGE_URL, {"age_band": age_band, **extra})


class TestSignupAgeGate:
    def test_signed_in_account_does_not_reach_the_signup_gate(
        self, authenticated_client
    ):
        response = authenticated_client.get(GATE_URL)

        assert_response(response, HTTPStatus.FOUND, url=reverse("web:index"))

    def test_first_sign_in_stops_at_gate_without_an_account(self, client, faker):
        response = _reach_gate(client, faker.uuid4())

        assert_response(response, HTTPStatus.FOUND, url=f"http://testserver{GATE_URL}")
        assert not User.objects.exists()

    def test_gate_asks_for_an_age_range(self, client, faker):
        _reach_gate(client, faker.uuid4())

        response = client.get(GATE_URL)

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="user/signup_age.html",
            context_data={"form": ANY},
        )

    def test_abandoned_pending_sign_in_expires(self, client, faker):
        _reach_gate(client, faker.uuid4())
        session = client.session
        session["pending_signup"]["started_at"] = (
            datetime.now(UTC) - timedelta(hours=2)
        ).isoformat()
        session.save()

        response = client.get(GATE_URL)

        assert_response(
            response,
            HTTPStatus.FOUND,
            url=reverse("web:index"),
            messages=[(messages.INFO, "Your sign-in timed out. Sign in again.")],
        )
        assert "pending_signup" not in client.session
        assert not User.objects.exists()

    def test_malformed_pending_sign_in_goes_home(self, client):
        session = client.session
        session["pending_signup"] = {"redirect_to": "/"}
        session.save()

        response = client.get(GATE_URL)

        assert_response(response, HTTPStatus.FOUND, url=reverse("web:index"))
        assert not User.objects.exists()

    def test_gate_without_pending_sign_in_goes_home(self, client):
        assert_response(
            client.get(GATE_URL), HTTPStatus.FOUND, url=reverse("web:index")
        )

    def test_under_thirteen_keeps_only_disabled_identity_and_clears_pending_claim(
        self, client, faker
    ):
        session = client.session
        session["pending_claim_token"] = "claim-token"
        session.save()
        sub = faker.uuid4()
        _reach_gate(
            client,
            sub,
            email="child@example.com",
            first_name="Child",
            profile_picture_url="https://pic.test/x",
        )

        response = _answer(client, "under_13")

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="user/signup_guardian.html",
            context_data=GUARDIAN_CONTEXT,
        )
        user = User.objects.get(username=f"workos|{sub}")
        assert user.is_active is False
        assert user.user_type == UserType.ACTIVE
        assert user.age_band == "unknown"
        assert (user.email, user.name, user.avatar_url) == ("", "", "")
        assert not user.has_usable_password()
        assert "pending_signup" not in client.session
        assert "pending_claim_token" not in client.session

    def test_later_invitation_cannot_replace_the_pending_identity_claim(
        self, client, active_user, faker
    ):
        original = UserFactory(
            user_type=UserType.CONNECTED, manager=active_user, claim_token="first"
        )
        later = UserFactory(
            user_type=UserType.CONNECTED, manager=active_user, claim_token="later"
        )
        client.post(reverse("web:crowd:claim", kwargs={"token": "first"}))
        sub = faker.uuid4()
        _reach_gate(client, sub)
        token = client.get(GATE_URL).context_data["form"]["confirmation_token"].value()
        assert "pending_claim_token" not in client.session
        client.post(reverse("web:crowd:claim", kwargs={"token": "later"}))

        client.post(
            GATE_URL,
            {"age_band": "13_15", "name": "Signup Tester", "confirmation_token": token},
        )

        original.refresh_from_db()
        later.refresh_from_db()
        assert original.username == f"workos|{sub}"
        assert original.user_type == UserType.ACTIVE
        assert original.age_band == "13_15"
        assert later.user_type == UserType.CONNECTED
        assert later.claim_token == "later"
        assert client.session["pending_claim_token"] == "later"

    def test_stale_underage_answer_disables_account_created_by_another_signup(
        self, client, non_root_sphere, faker
    ):
        sub = faker.uuid4()
        other = Client()
        _reach_gate(client, sub)
        _reach_gate(other, sub)
        _answer(other, "16_plus")
        user = User.objects.get(username=f"workos|{sub}")
        SphereSubscription.objects.create(user=user, sphere=non_root_sphere)

        response = _answer(client, "under_13")

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="user/signup_guardian.html",
            context_data=GUARDIAN_CONTEXT,
        )
        user.refresh_from_db()
        assert user.is_active is False
        assert user.age_band == "unknown"
        assert not SphereSubscription.objects.filter(user=user).exists()

    def test_rejected_identity_cannot_be_reactivated_by_a_stale_eligible_answer(
        self, client, faker
    ):
        sub = faker.uuid4()
        other = Client()
        for pending_client in (client, other):
            _reach_gate(
                pending_client, sub, email="child@example.com", first_name="Child"
            )
        _answer(client, "under_13")

        response = _answer(other, "16_plus")

        assert_response(
            response,
            HTTPStatus.FOUND,
            url="http://testserver/",
            messages=[
                (messages.ERROR, "This account is inactive. Contact support for help.")
            ],
        )
        user = User.objects.get(username=f"workos|{sub}")
        assert user.is_active is False
        assert user.age_band == "unknown"
        assert (user.email, user.name, user.avatar_url) == ("", "", "")
        assert "_auth_user_id" not in other.session

    def test_expired_form_can_be_restarted(self, client, faker):
        _reach_gate(client, faker.uuid4())
        with patch("django.core.signing.time", SimpleNamespace(time=lambda: 1)):
            old_token = (
                client.get(GATE_URL).context_data["form"]["confirmation_token"].value()
            )

        response = client.post(
            GATE_URL,
            {
                "age_band": "13_15",
                "name": "Signup Tester",
                "confirmation_token": old_token,
            },
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            url=GATE_URL,
            messages=[
                (
                    messages.ERROR,
                    "This age confirmation has expired. Choose your age range again.",
                )
            ],
        )
        assert not User.objects.exists()
        _answer(client, "13_15")
        assert User.objects.get().age_band == "13_15"

    @pytest.mark.parametrize("age_band", ("13_15", "16_plus"))
    def test_confirmed_age_creates_one_independent_account(
        self, client, faker, age_band
    ):
        sub = faker.uuid4()
        _reach_gate(client, sub)

        _answer(client, age_band, name="Chosen Nick")
        replay = client.post(GATE_URL, {"age_band": age_band, "name": "Chosen Nick"})

        user = User.objects.get()
        assert user.username == f"workos|{sub}"
        assert user.age_band == age_band
        assert user.name == "Chosen Nick"
        assert client.session["_auth_user_id"] == str(user.pk)
        assert_response(replay, HTTPStatus.FOUND, url=reverse("web:index"))

    def test_identity_a_managed_profile_already_holds_surfaces_the_database_error(
        self, client, faker
    ):
        sub = faker.uuid4()
        UserFactory(
            username=f"workos|{sub}",
            user_type=UserType.CONNECTED,
            manager=UserFactory(),
        )
        _reach_gate(client, sub)

        with pytest.raises(DatabaseConstraintError):
            _answer(client, "16_plus")

        assert not User.objects.filter(user_type=UserType.ACTIVE, slug=sub).exists()

    def test_invalid_choice_preserves_the_pending_sign_in(self, client, faker):
        _reach_gate(client, faker.uuid4())

        response = _answer(client, "maybe")

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="user/signup_age.html",
            context_data={
                "form": FormErrorsMatcher(
                    age_band=[
                        (
                            "Select a valid choice. "
                            "maybe is not one of the available choices."
                        )
                    ]
                )
            },
        )
        assert not User.objects.exists()
        assert "pending_signup" in client.session

    def test_form_cannot_confirm_a_later_identity(self, client, faker):
        _reach_gate(client, faker.uuid4())
        old_token = (
            client.get(GATE_URL).context_data["form"]["confirmation_token"].value()
        )
        _reach_gate(client, faker.uuid4())

        response = client.post(
            GATE_URL,
            {
                "age_band": "16_plus",
                "name": "Signup Tester",
                "confirmation_token": old_token,
            },
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            url=GATE_URL,
            messages=[
                (
                    messages.ERROR,
                    "This age confirmation has expired. Choose your age range again.",
                )
            ],
        )
        assert not User.objects.exists()

    def test_email_shaped_name_defaults_to_local_part(self, client, faker):
        sub = faker.uuid4()
        _reach_gate(
            client, sub, email="redziniak.w@gmail.com", name="redziniak.w@gmail.com"
        )

        page = client.get(GATE_URL)

        assert page.context_data["form"]["name"].value() == "redziniak.w"

    def test_rejects_email_as_display_name(self, client, faker):
        _reach_gate(client, faker.uuid4(), email="a@example.com")

        response = _answer(client, "16_plus", name="a@example.com")

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="user/signup_age.html",
            context_data={
                "form": FormErrorsMatcher(
                    name=["Enter a display name, not an email address."]
                )
            },
        )
        assert not User.objects.exists()

    def test_later_login_discards_pending_signup(self, client, faker):
        existing_sub = faker.uuid4()
        User.objects.create(
            username=f"workos|{existing_sub}", slug="existing", name="Existing"
        )
        _reach_gate(client, faker.uuid4())
        old_token = (
            client.get(GATE_URL).context_data["form"]["confirmation_token"].value()
        )
        _reach_gate(client, existing_sub)

        response = client.post(
            GATE_URL,
            {
                "age_band": "16_plus",
                "name": "Signup Tester",
                "confirmation_token": old_token,
            },
        )

        assert_response(response, HTTPStatus.FOUND, url=reverse("web:index"))
        assert User.objects.get().age_band == "unknown"
        assert "pending_signup" not in client.session


class TestProfileAgeRange:
    def test_requires_login(self, client):
        assert_login_required(client.get(PROFILE_AGE_URL), PROFILE_AGE_URL)

    def test_asks_a_signed_in_account_for_its_range(self, authenticated_client):
        response = authenticated_client.get(PROFILE_AGE_URL)

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="user/user/age_range.html",
            context_data={
                "form": ANY,
                "profile_active_tab": "privacy",
                "confirm_disable": False,
            },
        )

    def test_invalid_choice_changes_nothing(self, authenticated_client, active_user):
        response = _update(authenticated_client, "maybe")

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="user/user/age_range.html",
            context_data={
                "form": FormErrorsMatcher(
                    age_band=[
                        (
                            "Select a valid choice. "
                            "maybe is not one of the available choices."
                        )
                    ]
                ),
                "profile_active_tab": "privacy",
                "confirm_disable": False,
            },
        )
        active_user.refresh_from_db()
        assert active_user.age_band == "unknown"

    def test_existing_under_thirteen_account_cannot_sign_back_in(
        self, authenticated_client, active_user, faker
    ):
        sub = faker.uuid4()
        User.objects.filter(pk=active_user.pk).update(username=f"workos|{sub}")

        response = _update(authenticated_client, "under_13", confirm="disable")

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="user/signup_guardian.html",
            context_data={
                **GUARDIAN_CONTEXT,
                "guardian_login_url": "http://testserver/crowd/auth/do/login",
            },
        )
        active_user.refresh_from_db()
        assert active_user.is_active is False
        assert "_auth_user_id" not in authenticated_client.session

        response = _reach_gate(authenticated_client, sub)

        assert_response(
            response,
            HTTPStatus.FOUND,
            url="http://testserver/",
            messages=[
                (messages.ERROR, "This account is inactive. Contact support for help.")
            ],
        )
        assert "_auth_user_id" not in authenticated_client.session

    def test_confirming_unknown_age_does_not_reactivate_old_marketing(
        self, authenticated_client, active_user, non_root_sphere
    ):
        SphereSubscription.objects.create(user=active_user, sphere=non_root_sphere)

        response = _update(authenticated_client, "16_plus")

        assert_response(
            response,
            HTTPStatus.FOUND,
            url=reverse("user:profile-privacy"),
            messages=[
                (
                    messages.SUCCESS,
                    (
                        "Age range saved. Your bookings are unchanged. Sphere "
                        "announcement subscriptions were cleared; subscribe again "
                        "from your dashboard."
                    ),
                )
            ],
        )
        active_user.refresh_from_db()
        assert active_user.age_band == "16_plus"
        assert not SphereSubscription.objects.filter(user=active_user).exists()

    def test_a_16_plus_account_reconfirming_keeps_consent_and_subscriptions(
        self, authenticated_client, active_user, non_root_sphere
    ):
        User.objects.filter(pk=active_user.pk).update(age_band="16_plus")
        active_user.refresh_from_db()
        revision = active_user.privacy_revision
        SphereSubscription.objects.create(user=active_user, sphere=non_root_sphere)

        response = _update(authenticated_client, "16_plus")

        assert_response(
            response,
            HTTPStatus.FOUND,
            url=reverse("user:profile-privacy"),
            messages=[
                (messages.SUCCESS, "Age range saved. Your bookings are unchanged.")
            ],
        )
        active_user.refresh_from_db()
        assert active_user.privacy_revision == revision
        assert SphereSubscription.objects.filter(user=active_user).exists()

    def test_reconfirming_a_range_below_16_drops_subscriptions_and_keeps_consent(
        self, authenticated_client, active_user, non_root_sphere
    ):
        User.objects.filter(pk=active_user.pk).update(age_band="13_15")
        active_user.refresh_from_db()
        revision = active_user.privacy_revision
        SphereSubscription.objects.create(user=active_user, sphere=non_root_sphere)

        response = _update(authenticated_client, "13_15")

        assert_response(
            response,
            HTTPStatus.FOUND,
            url=reverse("user:profile-privacy"),
            messages=[
                (
                    messages.SUCCESS,
                    (
                        "Age range saved. Your bookings are unchanged. Sphere "
                        "announcement subscriptions were cleared."
                    ),
                )
            ],
        )
        active_user.refresh_from_db()
        assert active_user.privacy_revision == revision
        assert not SphereSubscription.objects.filter(user=active_user).exists()

    def test_a_different_range_asks_the_browser_for_consent_again(
        self, authenticated_client, active_user
    ):
        User.objects.filter(pk=active_user.pk).update(age_band="16_plus")
        active_user.refresh_from_db()
        revision = active_user.privacy_revision

        response = _update(authenticated_client, "13_15")

        assert_response(
            response,
            HTTPStatus.FOUND,
            url=reverse("user:profile-privacy"),
            messages=[
                (messages.SUCCESS, "Age range saved. Your bookings are unchanged.")
            ],
        )
        active_user.refresh_from_db()
        assert active_user.age_band == "13_15"
        assert active_user.privacy_revision != revision

    def test_unknown_is_not_an_age_confirmation(self, active_user):
        with pytest.raises(AgeBandRequiredError):
            Services().crowd_auth.confirm_age(
                user_slug=active_user.slug, age_band=AgeBand.UNKNOWN
            )

    def test_under_thirteen_asks_before_disabling(
        self, authenticated_client, active_user
    ):
        response = _update(authenticated_client, "under_13")

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="user/user/age_range.html",
            context_data={
                "form": ANY,
                "profile_active_tab": "privacy",
                "confirm_disable": True,
            },
        )
        active_user.refresh_from_db()
        assert active_user.is_active is True
        assert "_auth_user_id" in authenticated_client.session

    def test_existing_account_can_confirm_age_without_losing_bookings(
        self, authenticated_client, active_user, non_root_sphere
    ):
        SphereSubscription.objects.create(user=active_user, sphere=non_root_sphere)
        booking = SessionParticipationFactory(user=active_user, status="confirmed")

        response = _update(authenticated_client, "13_15")

        assert_response(
            response,
            HTTPStatus.FOUND,
            url=reverse("user:profile-privacy"),
            messages=[
                (
                    messages.SUCCESS,
                    (
                        "Age range saved. Your bookings are unchanged. Sphere "
                        "announcement subscriptions were cleared."
                    ),
                )
            ],
        )
        active_user.refresh_from_db()
        assert active_user.age_band == "13_15"
        booking.refresh_from_db()
        assert booking.user_id == active_user.pk
        assert booking.status == "confirmed"
        assert not SphereSubscription.objects.filter(user=active_user).exists()
