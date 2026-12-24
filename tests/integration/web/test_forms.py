"""Unit tests for gates/web/django/forms.py."""

import pytest

from ludamus.gates.web.django.encounter.forms import EncounterForm
from ludamus.gates.web.django.event.panel.forms import (
    DiscountRuleForm,
    EnrollmentWindowForm,
)
from ludamus.gates.web.django.forms import (
    PersonalDataFieldForm,
    ProposalCategoryForm,
    SessionFieldForm,
    SpaceForm,
)

WIDEST_STORED = 2**31 - 1


class TestWholeNumbersFitTheirColumn:
    """Postgres refuses an integer over 2147483647, and sqlite does not."""

    FIELDS = (
        (ProposalCategoryForm, "min_participants_limit"),
        (ProposalCategoryForm, "max_participants_limit"),
        (SessionFieldForm, "max_length"),
        (PersonalDataFieldForm, "max_length"),
        (PersonalDataFieldForm, "order"),
        (SpaceForm, "capacity"),
        (EncounterForm, "max_participants"),
        (EnrollmentWindowForm, "max_waitlist_sessions"),
        (DiscountRuleForm, "quantity"),
        (DiscountRuleForm, "order"),
    )

    @pytest.mark.parametrize(("form_class", "field"), FIELDS)
    def test_rejects_a_number_wider_than_the_column(self, form_class, field):
        form = form_class({field: str(WIDEST_STORED + 1)})

        assert form.errors[field] == ["Enter a smaller number."]

    @pytest.mark.parametrize(("form_class", "field"), FIELDS)
    def test_accepts_the_widest_number_the_column_holds(self, form_class, field):
        form = form_class({field: str(WIDEST_STORED)})

        assert field not in form.errors


@pytest.mark.parametrize("form_class", (SessionFieldForm, PersonalDataFieldForm))
class TestOptionLinesFitTheirColumn:
    def test_rejects_an_option_longer_than_its_column(self, form_class):
        form = form_class({"field_type": "select", "options": f"Short\n{'x' * 256}"})

        assert form.errors["options"] == [
            "Ensure this value has at most 255 characters (it has 256)."
        ]

    def test_accepts_options_that_fit_once_trimmed(self, form_class):
        options = f"  {'x' * 255}  \n{'y' * 255}"

        form = form_class({"field_type": "select", "options": options})

        assert "options" not in form.errors


class TestProposalCategoryFormParticipantLimits:
    def test_invalid_when_min_exceeds_max(self):
        form = ProposalCategoryForm(
            {
                "name": "RPG",
                "min_participants_limit": "10",
                "max_participants_limit": "5",
            }
        )

        assert not form.is_valid()

    def test_valid_when_only_min_set(self):
        form = ProposalCategoryForm(
            {
                "name": "RPG",
                "min_participants_limit": "5",
                "max_participants_limit": "0",
            }
        )

        assert form.is_valid()

    def test_rejects_zero_minute_claim_window(self):
        form = ProposalCategoryForm(
            {
                "name": "RPG",
                "promotion_mode": "offer_claim",
                "offer_claim_window_minutes": "0",
            }
        )

        assert not form.is_valid()
        assert "offer_claim_window_minutes" in form.errors
