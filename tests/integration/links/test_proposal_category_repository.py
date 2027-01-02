from ludamus.links.db.django.models import (
    ProposalCategory,
    SessionField,
    SessionFieldOption,
    SessionFieldRequirement,
)
from ludamus.links.db.django.repositories import ProposalCategoryRepository
from tests.integration.conftest import EventFactory, ProposalCategoryFactory


class TestProposalCategoryRepositoryGetOrCreateBySlug:
    def test_creates_a_category_with_the_given_name_and_slug(self):
        event = EventFactory.create()

        pk = ProposalCategoryRepository.get_or_create_by_slug(event.pk, "RPG", "rpg")

        category = ProposalCategory.objects.get(pk=pk)
        assert category.name == "RPG"
        assert category.slug == "rpg"
        assert category.event_id == event.pk

    def test_reuses_an_existing_category_by_slug(self):
        event = EventFactory.create()
        first = ProposalCategoryRepository.get_or_create_by_slug(event.pk, "RPG", "rpg")

        second = ProposalCategoryRepository.get_or_create_by_slug(
            event.pk, "RPG sessions", "rpg"
        )

        assert second == first
        assert ProposalCategory.objects.filter(event=event).count() == 1


class TestListSessionFieldRequirements:
    @staticmethod
    def _create_field_with_options(category, *, name, slug):
        field = SessionField.objects.create(
            event=category.event,
            name=name,
            question=f"{name}?",
            slug=slug,
            field_type="select",
        )
        SessionFieldOption.objects.create(field=field, label="Zeta", value="z", order=0)
        SessionFieldOption.objects.create(field=field, label="Beta", value="b", order=1)
        SessionFieldOption.objects.create(
            field=field, label="Alpha", value="a", order=1
        )
        SessionFieldRequirement.objects.create(category=category, field=field)

    def test_orders_options_by_order_then_label(self):
        category = ProposalCategoryFactory()
        self._create_field_with_options(category, name="System", slug="system")

        result = ProposalCategoryRepository.list_session_field_requirements(category.pk)

        assert [o.label for o in result[0].field.options] == ["Zeta", "Alpha", "Beta"]

    def test_query_count_is_constant_across_fields(self, django_assert_num_queries):
        category = ProposalCategoryFactory()
        self._create_field_with_options(category, name="System", slug="system")
        self._create_field_with_options(category, name="Tone", slug="tone")

        with django_assert_num_queries(2):
            ProposalCategoryRepository.list_session_field_requirements(category.pk)


class TestSetSessionFieldRequirements:
    def test_replaces_requirements_in_the_given_order(self, django_assert_num_queries):
        category = ProposalCategoryFactory()
        system, tone, safety = (
            SessionField.objects.create(
                event=category.event, name=name, question=f"{name}?", slug=name.lower()
            )
            for name in ("System", "Tone", "Safety")
        )
        SessionFieldRequirement.objects.create(category=category, field=safety)

        with django_assert_num_queries(2):
            ProposalCategoryRepository.set_session_field_requirements(
                category.pk,
                {system.pk: True, tone.pk: False},
                order=[tone.pk, system.pk],
            )

        assert ProposalCategoryRepository.get_session_field_order(category.pk) == [
            tone.pk,
            system.pk,
        ]
        assert ProposalCategoryRepository.get_session_field_requirements(
            category.pk
        ) == {system.pk: True, tone.pk: False}

    def test_a_field_goes_last_in_each_category(self):
        busy = ProposalCategoryFactory()
        empty = ProposalCategoryFactory(event=busy.event)
        system, tone = (
            SessionField.objects.create(
                event=busy.event, name=name, question=f"{name}?", slug=name.lower()
            )
            for name in ("System", "Tone")
        )
        SessionFieldRequirement.objects.create(category=busy, field=system, order=4)

        ProposalCategoryRepository.set_session_field_categories(
            tone.pk, {busy.pk: True, empty.pk: False}
        )

        assert ProposalCategoryRepository.get_session_field_order(busy.pk) == [
            system.pk,
            tone.pk,
        ]
        assert ProposalCategoryRepository.get_session_field_categories(tone.pk) == {
            busy.pk: True,
            empty.pk: False,
        }
