import pytest

from ludamus.links.db.django.repositories import (
    PersonalDataFieldRepository,
    SessionFieldRepository,
)


@pytest.fixture(
    name="select_field",
    params=[
        (PersonalDataFieldRepository(), {"is_required": False, "order": 0}, []),
        (SessionFieldRepository(), {"icon": ""}, ["Old"]),
    ],
)
def fixture_select_field(event, request):
    repo, extra, when_omitted = request.param
    data = {
        "name": "Language",
        "question": "Language?",
        "is_multiple": False,
        "allow_custom": False,
        "max_length": 0,
        "help_text": "",
        "is_public": True,
        **extra,
    }
    field = repo.create(event.pk, {**data, "field_type": "select", "options": ["Old"]})
    assert [option.label for option in field.options] == ["Old"]
    return repo, field, data, when_omitted


def test_select_edits_return_the_saved_options(
    event, select_field, django_assert_num_queries
):
    repo, field, data, _ = select_field
    with django_assert_num_queries(5):
        replaced = repo.update(field.pk, {**data, "options": [" PL ", " ", "EN"]})
    assert (
        [(o.order, o.label, o.value) for o in replaced.options]
        == [(0, "PL", "PL"), (2, "EN", "EN")]
    )
    assert replaced.options == repo.read_by_slug(event.pk, field.slug).options

    cleared = repo.update(field.pk, {**data, "options": []})
    assert cleared.options == []
    assert repo.read_by_slug(event.pk, field.slug).options == []


def test_omitting_options_only_clears_personal_fields(select_field):
    repo, field, data, when_omitted = select_field
    omitted = repo.update(field.pk, {**data, "options": None})
    assert [option.label for option in omitted.options] == when_omitted
