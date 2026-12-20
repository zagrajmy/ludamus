"""Integration tests for /panel/event/<slug>/facilitators/ page."""

from datetime import UTC, datetime
from http import HTTPStatus

import pytest
from django.contrib import messages
from django.urls import reverse

from ludamus.gates.web.django.event.panel.views.columns import (
    PERSONAL_BUILTIN_KEYS,
    PanelColumnView,
)
from ludamus.gates.web.django.forms import ACCREDITATION_TYPE_LABELS
from ludamus.links.db.django.models import (
    AccreditationType,
    EventPanelSettings,
    Facilitator,
    FacilitatorChangeLog,
    Guild,
    GuildMembership,
    PersonalDataField,
    PersonalDataFieldOption,
    PersonalDataFieldValue,
)
from ludamus.pacts.event import FacilitatorListItemDTO
from ludamus.pacts.fields import OrganizerFieldDTO, OrganizerFieldOptionDTO
from ludamus.pacts.guild import GuildMarkDTO, GuildSummaryDTO
from tests.integration.conftest import (
    EventFactory,
    ProposalCategoryFactory,
    SessionFactory,
    UserFactory,
)
from tests.integration.utils import PageMatcher, assert_login_required, assert_response
from tests.integration.web.panel.helpers import (
    assert_event_not_found,
    assert_facilitator_not_found,
    assert_not_a_manager,
    facilitator_list_item_dto,
    panel_context,
)

_PAGE_SIZES = [10, 20, 50, 100]

_HAS_SESSIONS_ERROR = (
    "This facilitator is named on 1 session. Remove them from it before deleting."
)


def _has_deleted_sessions_error(event):
    bin_url = reverse("panel:proposals", kwargs={"slug": event.slug})
    return (
        "This facilitator is named on 1 session, 1 of them deleted. Remove them"
        " from all of these first — the deleted ones are in the"
        f' <a class="underline" href="{bin_url}#deleted-proposals">proposal'
        " bin</a>."
    )


_DELETED_AT = datetime(2026, 1, 2, 3, 4, tzinfo=UTC)

_PAGE_SIZE = 20
_SEED_COUNT = 30
_LAST_PAGE_COUNT = _SEED_COUNT - _PAGE_SIZE
_TOTAL_PAGES = 2
_SMALL_PAGE_SIZE = 10
_SMALL_TOTAL_PAGES = _SEED_COUNT // _SMALL_PAGE_SIZE


def _session(event):
    return SessionFactory(category=ProposalCategoryFactory(event=event), event=event)


def _tab_urls(event):
    return {
        "list": reverse("panel:facilitators", kwargs={"slug": event.slug}),
        "merge": reverse("panel:facilitator-merge", kwargs={"slug": event.slug}),
        "columns": reverse("panel:facilitator-columns", kwargs={"slug": event.slug}),
        "export": reverse("panel:facilitator-export", kwargs={"slug": event.slug}),
        "bin": reverse("panel:facilitator-bin", kwargs={"slug": event.slug}),
    }


def _event_context(event, active_tab="list"):
    return {
        **panel_context(event, active_nav="facilitators"),
        "active_tab": active_tab,
        "tab_urls": _tab_urls(event),
    }


def _field_dto(field, *, options=()):
    return OrganizerFieldDTO(
        field_type=field.field_type,
        is_multiple=field.is_multiple,
        name=field.name,
        options=list(options),
        order=field.order,
        pk=field.pk,
        question=field.question,
        slug=field.slug,
    )


_DEFAULT_KEYS = ["name", "linked", "guild", "sessions", "accreditation", "organizer"]
_BUILTIN_LABELS = {
    "name": "Display Name",
    "linked": "Linked User",
    "guild": "Guild",
    "sessions": "Sessions",
    "accreditation": "Accreditation",
    "organizer": "Organizer",
}
# The guild cell is a mark, so the template draws it and the column
# contributes no string to column_values.
_BUILTIN_KINDS = {"guild": "guild"}
_DEFAULT_COLUMNS = [
    PanelColumnView(
        key=key,
        label=_BUILTIN_LABELS[key],
        kind=_BUILTIN_KINDS.get(key, "text"),
        personal=key in PERSONAL_BUILTIN_KEYS,
    )
    for key in _DEFAULT_KEYS
]


def _field_column(field):
    return PanelColumnView(
        key=f"field_{field.pk}",
        label=field.name,
        kind="text",
        personal=not field.is_public,
    )


def _column_values(facilitators, extra=None):
    # The default columns' rendered strings, keyed by facilitator pk. `extra`
    # adds the personal-data columns a test chose, keyed by pk then column key.
    extra = extra or {}
    return {
        facilitator.pk: {
            "name": facilitator.display_name,
            "linked": "Linked" if facilitator.user_id else "None",
            "sessions": str(facilitator.session_count),
            "accreditation": str(
                ACCREDITATION_TYPE_LABELS[
                    AccreditationType(facilitator.accreditation_type)
                ]
            ),
            "organizer": facilitator.organizer_name or "—",
            **extra.get(facilitator.pk, {}),
        }
        for facilitator in facilitators
    }


def _base_context(event):
    return {
        **_event_context(event),
        "filter_search": "",
        "filter_accreditation": None,
        "filter_organizer": "",
        "filter_sort": "name",
        "filters_active": False,
        "accreditation_types": [
            (t.value, ACCREDITATION_TYPE_LABELS[t]) for t in AccreditationType
        ],
        "columns": _DEFAULT_COLUMNS,
        "guild_options": [],
        "column_values": {},
        "filterable_fields": [],
        "filter_fields": {},
    }


class TestFacilitatorsPageView:
    """Tests for /panel/event/<slug>/facilitators/ page."""

    @staticmethod
    def get_url(event):
        return reverse("panel:facilitators", kwargs={"slug": event.slug})

    def test_get_redirects_anonymous_user_to_login(self, client, event):
        url = self.get_url(event)

        response = client.get(url)

        assert_login_required(response, url)

    def test_get_redirects_non_manager_user(self, authenticated_client, event):
        response = authenticated_client.get(self.get_url(event))

        assert_not_a_manager(response)

    def test_get_redirects_when_event_not_found(self, panel_client):
        url = reverse("panel:facilitators", kwargs={"slug": "nonexistent"})

        response = panel_client.get(url)

        assert_event_not_found(response)

    def test_get_ok_for_sphere_manager(self, panel_client, event):
        response = panel_client.get(self.get_url(event))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/facilitators.html",
            context_data={
                **_base_context(event),
                "facilitators": [],
                "page_obj": PageMatcher(number=1, num_pages=1),
                "page_sizes": _PAGE_SIZES,
            },
        )

    def test_get_lists_facilitators_for_event(self, panel_client, event):
        Facilitator.objects.create(
            event=event, display_name="Alice", slug="alice", user=None
        )

        response = panel_client.get(self.get_url(event))

        expected = [
            FacilitatorListItemDTO(
                accreditation_type="none",
                display_name="Alice",
                organizer_id=None,
                organizer_name=None,
                pk=response.context["facilitators"][0].pk,
                slug="alice",
                user_id=None,
                session_count=0,
            )
        ]
        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/facilitators.html",
            context_data={
                **_base_context(event),
                "facilitators": expected,
                "column_values": _column_values(expected),
                "page_obj": PageMatcher(number=1, num_pages=1),
                "page_sizes": _PAGE_SIZES,
            },
        )

    def test_sessions_column_counts_only_live_sessions(self, panel_client, event):
        facilitator = Facilitator.objects.create(
            event=event, display_name="Alice", slug="alice", user=None
        )
        _session(event).facilitators.add(facilitator)
        removed = _session(event)
        removed.facilitators.add(facilitator)
        removed.soft_delete()

        response = panel_client.get(self.get_url(event))

        expected = [
            FacilitatorListItemDTO(
                accreditation_type="none",
                display_name="Alice",
                organizer_id=None,
                organizer_name=None,
                pk=facilitator.pk,
                slug="alice",
                user_id=None,
                session_count=1,
            )
        ]
        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/facilitators.html",
            context_data={
                **_base_context(event),
                "stats": {
                    "hosts_count": 1,
                    "pending_proposals": 1,
                    "rooms_count": 0,
                    "scheduled_sessions": 0,
                    "total_proposals": 1,
                    "total_sessions": 1,
                },
                "facilitators": expected,
                "column_values": _column_values(expected),
                "page_obj": PageMatcher(number=1, num_pages=1),
                "page_sizes": _PAGE_SIZES,
            },
        )

    def test_guild_column_marks_only_facilitators_linked_to_a_member(
        self, panel_client, event
    ):
        member = UserFactory()
        guild = Guild.objects.create(sphere=event.sphere, name="Topory", slug="topory")
        GuildMembership.objects.create(sphere=event.sphere, guild=guild, member=member)
        Facilitator.objects.create(
            event=event, display_name="Hanna", slug="hanna", user=member
        )
        # The spreadsheet-import case: no account, so no membership to find.
        Facilitator.objects.create(
            event=event, display_name="Imported", slug="imported", user=None
        )
        # An account but no guild yet — the row that gets offered the way in, so
        # this is also what renders the attach popover.
        joinable = UserFactory()
        Facilitator.objects.create(
            event=event, display_name="Jonasz", slug="jonasz", user=joinable
        )

        response = panel_client.get(self.get_url(event))

        rows = response.context["facilitators"]
        expected = [
            FacilitatorListItemDTO(
                accreditation_type="none",
                display_name="Hanna",
                organizer_id=None,
                organizer_name=None,
                guild=GuildMarkDTO(pk=guild.pk, name="Topory"),
                pk=rows[0].pk,
                slug="hanna",
                user_id=member.pk,
                session_count=0,
            ),
            FacilitatorListItemDTO(
                accreditation_type="none",
                display_name="Imported",
                organizer_id=None,
                organizer_name=None,
                pk=rows[1].pk,
                slug="imported",
                user_id=None,
                session_count=0,
            ),
            FacilitatorListItemDTO(
                accreditation_type="none",
                display_name="Jonasz",
                organizer_id=None,
                organizer_name=None,
                pk=rows[2].pk,
                slug="jonasz",
                user_id=joinable.pk,
                session_count=0,
            ),
        ]
        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/facilitators.html",
            context_data={
                **_base_context(event),
                "facilitators": expected,
                "column_values": _column_values(expected),
                "guild_options": [
                    GuildSummaryDTO(
                        pk=guild.pk, name="Topory", slug="topory", member_count=1
                    )
                ],
                "page_obj": PageMatcher(number=1, num_pages=1),
                "page_sizes": _PAGE_SIZES,
            },
        )

    def test_guild_column_marks_an_accountless_facilitator_by_its_own_guild(
        self, panel_client, event
    ):
        guild = Guild.objects.create(sphere=event.sphere, name="Topory", slug="topory")
        Facilitator.objects.create(
            event=event,
            display_name="Imported",
            slug="imported",
            user=None,
            guild=guild,
        )

        response = panel_client.get(self.get_url(event))

        rows = response.context["facilitators"]
        expected = [
            FacilitatorListItemDTO(
                accreditation_type="none",
                display_name="Imported",
                organizer_id=None,
                organizer_name=None,
                guild=GuildMarkDTO(pk=guild.pk, name="Topory"),
                pk=rows[0].pk,
                slug="imported",
                user_id=None,
                session_count=0,
            )
        ]
        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/facilitators.html",
            context_data={
                **_base_context(event),
                "facilitators": expected,
                "column_values": _column_values(expected),
                "guild_options": [
                    GuildSummaryDTO(
                        pk=guild.pk, name="Topory", slug="topory", member_count=1
                    )
                ],
                "page_obj": PageMatcher(number=1, num_pages=1),
                "page_sizes": _PAGE_SIZES,
            },
        )

    def test_organizer_column_shows_the_organizer_name(
        self, panel_client, active_user, event
    ):
        Facilitator.objects.create(
            event=event,
            display_name="Alice",
            slug="alice",
            user=None,
            organizer=active_user,
        )

        response = panel_client.get(self.get_url(event))

        expected = [
            FacilitatorListItemDTO(
                accreditation_type="none",
                display_name="Alice",
                organizer_id=active_user.pk,
                organizer_name=active_user.name,
                pk=response.context["facilitators"][0].pk,
                slug="alice",
                user_id=None,
                session_count=0,
            )
        ]
        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/facilitators.html",
            context_data={
                **_base_context(event),
                "facilitators": expected,
                "column_values": _column_values(expected),
                "page_obj": PageMatcher(number=1, num_pages=1),
                "page_sizes": _PAGE_SIZES,
            },
        )

    def test_search_filters_by_display_name(self, panel_client, event):
        Facilitator.objects.create(
            event=event, display_name="Alice", slug="alice", user=None
        )
        Facilitator.objects.create(
            event=event, display_name="Bob", slug="bob", user=None
        )

        response = panel_client.get(self.get_url(event), {"search": "Alic"})

        expected = [
            FacilitatorListItemDTO(
                accreditation_type="none",
                display_name="Alice",
                organizer_id=None,
                organizer_name=None,
                pk=response.context["facilitators"][0].pk,
                slug="alice",
                user_id=None,
                session_count=0,
            )
        ]
        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/facilitators.html",
            context_data={
                **_base_context(event),
                "facilitators": expected,
                "column_values": _column_values(expected),
                "page_obj": PageMatcher(number=1, num_pages=1),
                "page_sizes": _PAGE_SIZES,
                "filter_search": "Alic",
                "filters_active": True,
            },
        )

    def test_search_matches_text_personal_data(self, panel_client, event):
        field = PersonalDataField.objects.create(
            event=event,
            name="Email",
            question="Email?",
            slug="email",
            field_type="text",
            order=0,
        )
        alice = Facilitator.objects.create(
            event=event, display_name="Alice", slug="alice", user=None
        )
        PersonalDataFieldValue.objects.create(
            facilitator=alice, event=event, field=field, value="alice@example.com"
        )
        Facilitator.objects.create(
            event=event, display_name="Bob", slug="bob", user=None
        )

        response = panel_client.get(self.get_url(event), {"search": "alice@example"})

        expected = [
            FacilitatorListItemDTO(
                accreditation_type="none",
                display_name="Alice",
                organizer_id=None,
                organizer_name=None,
                pk=response.context["facilitators"][0].pk,
                slug="alice",
                user_id=None,
                session_count=0,
            )
        ]
        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/facilitators.html",
            context_data={
                **_base_context(event),
                "facilitators": expected,
                "column_values": _column_values(expected),
                "page_obj": PageMatcher(number=1, num_pages=1),
                "page_sizes": _PAGE_SIZES,
                "filter_search": "alice@example",
                "filters_active": True,
            },
        )

    def test_search_ignores_select_personal_data(self, panel_client, event):
        field = PersonalDataField.objects.create(
            event=event,
            name="Team",
            question="Team?",
            slug="team",
            field_type="select",
            order=0,
        )
        alice = Facilitator.objects.create(
            event=event, display_name="Alice", slug="alice", user=None
        )
        PersonalDataFieldValue.objects.create(
            facilitator=alice, event=event, field=field, value="Reds"
        )

        response = panel_client.get(self.get_url(event), {"search": "Reds"})

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/facilitators.html",
            context_data={
                **_base_context(event),
                "facilitators": [],
                "page_obj": PageMatcher(number=1, num_pages=1),
                "page_sizes": _PAGE_SIZES,
                "filter_search": "Reds",
                "filters_active": True,
                "filterable_fields": [_field_dto(field)],
                "filter_fields": {field.pk: ""},
            },
        )

    def test_accreditation_filter(self, panel_client, event):
        Facilitator.objects.create(
            event=event,
            display_name="Guest",
            slug="guest",
            user=None,
            accreditation_type=AccreditationType.GUEST,
        )
        Facilitator.objects.create(
            event=event, display_name="Plain", slug="plain", user=None
        )

        response = panel_client.get(self.get_url(event), {"accreditation": "guest"})

        expected = [
            FacilitatorListItemDTO(
                accreditation_type="guest",
                display_name="Guest",
                organizer_id=None,
                organizer_name=None,
                pk=response.context["facilitators"][0].pk,
                slug="guest",
                user_id=None,
                session_count=0,
            )
        ]
        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/facilitators.html",
            context_data={
                **_base_context(event),
                "facilitators": expected,
                "column_values": _column_values(expected),
                "page_obj": PageMatcher(number=1, num_pages=1),
                "page_sizes": _PAGE_SIZES,
                "filter_accreditation": "guest",
                "filters_active": True,
            },
        )

    def test_sort_by_name_descending(self, panel_client, event):
        for name in ("Alice", "Bob", "Carol"):
            Facilitator.objects.create(
                event=event, display_name=name, slug=name.lower(), user=None
            )

        response = panel_client.get(self.get_url(event), {"sort": "-name"})

        listed = response.context["facilitators"]
        expected = [
            FacilitatorListItemDTO(
                accreditation_type="none",
                display_name=name,
                organizer_id=None,
                organizer_name=None,
                pk=listed[index].pk,
                slug=name.lower(),
                user_id=None,
                session_count=0,
            )
            for index, name in enumerate(("Carol", "Bob", "Alice"))
        ]
        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/facilitators.html",
            context_data={
                **_base_context(event),
                "facilitators": expected,
                "column_values": _column_values(expected),
                "page_obj": PageMatcher(number=1, num_pages=1),
                "page_sizes": _PAGE_SIZES,
                "filter_sort": "-name",
            },
        )

    def test_the_list_leaves_out_deleted_facilitators(self, panel_client, event):
        Facilitator.objects.create(
            event=event,
            display_name="Deleted",
            slug="deleted",
            user=None,
            deleted_at=_DELETED_AT,
        )
        normal = Facilitator.objects.create(
            event=event, display_name="Normal", slug="normal", user=None
        )

        response = panel_client.get(self.get_url(event))

        expected = [
            FacilitatorListItemDTO(
                accreditation_type="none",
                display_name="Normal",
                organizer_id=None,
                organizer_name=None,
                pk=normal.pk,
                slug="normal",
                user_id=None,
                session_count=0,
            )
        ]
        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/facilitators.html",
            context_data={
                **_base_context(event),
                "facilitators": expected,
                "column_values": _column_values(expected),
                "page_obj": PageMatcher(number=1, num_pages=1),
                "page_sizes": _PAGE_SIZES,
            },
        )

    def test_mine_filter_keeps_only_my_facilitators(
        self, panel_client, active_user, event
    ):
        other = UserFactory(username="other", name="Other Organizer")
        Facilitator.objects.create(
            event=event,
            display_name="Mine",
            slug="mine",
            user=None,
            organizer=active_user,
        )
        Facilitator.objects.create(
            event=event,
            display_name="Theirs",
            slug="theirs",
            user=None,
            organizer=other,
        )

        response = panel_client.get(self.get_url(event), {"organizer": "mine"})

        expected = [
            FacilitatorListItemDTO(
                accreditation_type="none",
                display_name="Mine",
                organizer_id=active_user.pk,
                organizer_name=active_user.name,
                pk=response.context["facilitators"][0].pk,
                slug="mine",
                user_id=None,
                session_count=0,
            )
        ]
        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/facilitators.html",
            context_data={
                **_base_context(event),
                "facilitators": expected,
                "column_values": _column_values(expected),
                "page_obj": PageMatcher(number=1, num_pages=1),
                "page_sizes": _PAGE_SIZES,
                "filter_organizer": "mine",
                "filters_active": True,
            },
        )

    def test_unassigned_filter_keeps_only_unclaimed_facilitators(
        self, panel_client, active_user, event
    ):
        Facilitator.objects.create(
            event=event,
            display_name="Taken",
            slug="taken",
            user=None,
            organizer=active_user,
        )
        Facilitator.objects.create(
            event=event, display_name="Free", slug="free", user=None
        )

        response = panel_client.get(self.get_url(event), {"organizer": "unassigned"})

        expected = [
            FacilitatorListItemDTO(
                accreditation_type="none",
                display_name="Free",
                organizer_id=None,
                organizer_name=None,
                pk=response.context["facilitators"][0].pk,
                slug="free",
                user_id=None,
                session_count=0,
            )
        ]
        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/facilitators.html",
            context_data={
                **_base_context(event),
                "facilitators": expected,
                "column_values": _column_values(expected),
                "page_obj": PageMatcher(number=1, num_pages=1),
                "page_sizes": _PAGE_SIZES,
                "filter_organizer": "unassigned",
                "filters_active": True,
            },
        )

    def test_tampered_organizer_filter_falls_back_to_all(self, panel_client, event):
        Facilitator.objects.create(
            event=event, display_name="Alice", slug="alice", user=None
        )

        response = panel_client.get(self.get_url(event), {"organizer": "everyone"})

        expected = [
            FacilitatorListItemDTO(
                accreditation_type="none",
                display_name="Alice",
                organizer_id=None,
                organizer_name=None,
                pk=response.context["facilitators"][0].pk,
                slug="alice",
                user_id=None,
                session_count=0,
            )
        ]
        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/facilitators.html",
            context_data={
                **_base_context(event),
                "facilitators": expected,
                "column_values": _column_values(expected),
                "page_obj": PageMatcher(number=1, num_pages=1),
                "page_sizes": _PAGE_SIZES,
            },
        )

    def test_displayed_columns_show_field_values(self, panel_client, event):
        field = PersonalDataField.objects.create(
            event=event,
            name="Email",
            question="Email?",
            slug="email",
            field_type="text",
            order=0,
        )
        facilitator = Facilitator.objects.create(
            event=event, display_name="Alice", slug="alice", user=None
        )
        PersonalDataFieldValue.objects.create(
            facilitator=facilitator, event=event, field=field, value="alice@example.com"
        )
        EventPanelSettings.objects.create(
            event=event, facilitator_columns=[*_DEFAULT_KEYS, f"field_{field.pk}"]
        )

        response = panel_client.get(self.get_url(event))

        expected = [facilitator_list_item_dto(facilitator)]
        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/facilitators.html",
            context_data={
                **_base_context(event),
                "facilitators": expected,
                "page_obj": PageMatcher(number=1, num_pages=1),
                "page_sizes": _PAGE_SIZES,
                "columns": [*_DEFAULT_COLUMNS, _field_column(field)],
                "column_values": _column_values(
                    expected,
                    {facilitator.pk: {f"field_{field.pk}": "alice@example.com"}},
                ),
            },
        )

    def test_displayed_columns_format_bool_and_list(self, panel_client, event):
        checkbox_field = PersonalDataField.objects.create(
            event=event,
            name="Vegan",
            question="Vegan?",
            slug="vegan",
            field_type="checkbox",
            order=0,
        )
        multi_field = PersonalDataField.objects.create(
            event=event,
            name="Teams",
            question="Teams?",
            slug="teams",
            field_type="select",
            is_multiple=True,
            order=1,
        )
        yes = Facilitator.objects.create(
            event=event, display_name="Yes", slug="yes", user=None
        )
        no = Facilitator.objects.create(
            event=event, display_name="No", slug="no", user=None
        )
        PersonalDataFieldValue.objects.create(
            facilitator=yes, event=event, field=checkbox_field, value=True
        )
        PersonalDataFieldValue.objects.create(
            facilitator=no, event=event, field=checkbox_field, value=False
        )
        PersonalDataFieldValue.objects.create(
            facilitator=yes, event=event, field=multi_field, value=["Reds", "Blues"]
        )
        EventPanelSettings.objects.create(
            event=event,
            facilitator_columns=[
                *_DEFAULT_KEYS,
                f"field_{checkbox_field.pk}",
                f"field_{multi_field.pk}",
            ],
        )

        response = panel_client.get(self.get_url(event))

        expected = [
            FacilitatorListItemDTO(
                accreditation_type="none",
                display_name="No",
                organizer_id=None,
                organizer_name=None,
                pk=no.pk,
                slug="no",
                user_id=None,
                session_count=0,
            ),
            FacilitatorListItemDTO(
                accreditation_type="none",
                display_name="Yes",
                organizer_id=None,
                organizer_name=None,
                pk=yes.pk,
                slug="yes",
                user_id=None,
                session_count=0,
            ),
        ]
        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/facilitators.html",
            context_data={
                **_base_context(event),
                "facilitators": expected,
                "page_obj": PageMatcher(number=1, num_pages=1),
                "page_sizes": _PAGE_SIZES,
                "columns": [
                    *_DEFAULT_COLUMNS,
                    _field_column(checkbox_field),
                    _field_column(multi_field),
                ],
                "column_values": _column_values(
                    expected,
                    {
                        yes.pk: {
                            f"field_{checkbox_field.pk}": "Yes",
                            f"field_{multi_field.pk}": "Reds, Blues",
                        },
                        no.pk: {
                            f"field_{checkbox_field.pk}": "No",
                            f"field_{multi_field.pk}": "",
                        },
                    },
                ),
                # multi_field renders as a column but isn't offered as a filter:
                # its stored list can't match the exact-scalar filter.
                "filterable_fields": [_field_dto(checkbox_field)],
                "filter_fields": {checkbox_field.pk: ""},
            },
        )

    def test_checkbox_field_filter(self, panel_client, event):
        field = PersonalDataField.objects.create(
            event=event,
            name="Vegan",
            question="Vegan?",
            slug="vegan",
            field_type="checkbox",
            order=0,
        )
        vegan = Facilitator.objects.create(
            event=event, display_name="Vegan", slug="vegan-f", user=None
        )
        PersonalDataFieldValue.objects.create(
            facilitator=vegan, event=event, field=field, value=True
        )
        Facilitator.objects.create(
            event=event, display_name="Omnivore", slug="omni", user=None
        )

        response = panel_client.get(self.get_url(event), {f"field_{field.pk}": "true"})

        expected = [
            FacilitatorListItemDTO(
                accreditation_type="none",
                display_name="Vegan",
                organizer_id=None,
                organizer_name=None,
                pk=vegan.pk,
                slug="vegan-f",
                user_id=None,
                session_count=0,
            )
        ]
        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/facilitators.html",
            context_data={
                **_base_context(event),
                "facilitators": expected,
                "column_values": _column_values(expected),
                "page_obj": PageMatcher(number=1, num_pages=1),
                "page_sizes": _PAGE_SIZES,
                "filters_active": True,
                "filterable_fields": [_field_dto(field)],
                "filter_fields": {field.pk: "true"},
            },
        )

    def test_select_field_filter(self, panel_client, event):
        field = PersonalDataField.objects.create(
            event=event,
            name="Team",
            question="Team?",
            slug="team",
            field_type="select",
            order=0,
        )
        reds_option = PersonalDataFieldOption.objects.create(
            field=field, label="Reds", value="Reds", order=0
        )
        blues_option = PersonalDataFieldOption.objects.create(
            field=field, label="Blues", value="Blues", order=1
        )
        reds = Facilitator.objects.create(
            event=event, display_name="Reds member", slug="reds", user=None
        )
        PersonalDataFieldValue.objects.create(
            facilitator=reds, event=event, field=field, value="Reds"
        )
        blues = Facilitator.objects.create(
            event=event, display_name="Blues member", slug="blues", user=None
        )
        PersonalDataFieldValue.objects.create(
            facilitator=blues, event=event, field=field, value="Blues"
        )

        response = panel_client.get(self.get_url(event), {f"field_{field.pk}": "Reds"})

        expected = [
            FacilitatorListItemDTO(
                accreditation_type="none",
                display_name="Reds member",
                organizer_id=None,
                organizer_name=None,
                pk=reds.pk,
                slug="reds",
                user_id=None,
                session_count=0,
            )
        ]
        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/facilitators.html",
            context_data={
                **_base_context(event),
                "facilitators": expected,
                "column_values": _column_values(expected),
                "page_obj": PageMatcher(number=1, num_pages=1),
                "page_sizes": _PAGE_SIZES,
                "filters_active": True,
                "filterable_fields": [
                    _field_dto(
                        field,
                        options=[
                            OrganizerFieldOptionDTO(
                                label="Reds", order=0, pk=reds_option.pk, value="Reds"
                            ),
                            OrganizerFieldOptionDTO(
                                label="Blues",
                                order=1,
                                pk=blues_option.pk,
                                value="Blues",
                            ),
                        ],
                    )
                ],
                "filter_fields": {field.pk: "Reds"},
            },
        )

    def test_multi_select_field_is_not_filterable(self, panel_client, event):
        field = PersonalDataField.objects.create(
            event=event,
            name="Teams",
            question="Teams?",
            slug="teams",
            field_type="select",
            is_multiple=True,
            order=0,
        )
        facilitator = Facilitator.objects.create(
            event=event, display_name="Reds member", slug="reds", user=None
        )
        PersonalDataFieldValue.objects.create(
            facilitator=facilitator, event=event, field=field, value=["Reds"]
        )

        response = panel_client.get(self.get_url(event), {f"field_{field.pk}": "Reds"})

        expected = [
            FacilitatorListItemDTO(
                accreditation_type="none",
                display_name="Reds member",
                organizer_id=None,
                organizer_name=None,
                pk=facilitator.pk,
                slug="reds",
                user_id=None,
                session_count=0,
            )
        ]
        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/facilitators.html",
            context_data={
                **_base_context(event),
                "facilitators": expected,
                "column_values": _column_values(expected),
                "page_obj": PageMatcher(number=1, num_pages=1),
                "page_sizes": _PAGE_SIZES,
            },
        )

    def test_sort_by_personal_field(self, panel_client, event):
        field = PersonalDataField.objects.create(
            event=event,
            name="Email",
            question="Email?",
            slug="email",
            field_type="text",
            order=0,
        )
        alice = Facilitator.objects.create(
            event=event, display_name="Alice", slug="alice", user=None
        )
        PersonalDataFieldValue.objects.create(
            facilitator=alice, event=event, field=field, value="zoe@example.com"
        )
        bob = Facilitator.objects.create(
            event=event, display_name="Bob", slug="bob", user=None
        )
        PersonalDataFieldValue.objects.create(
            facilitator=bob, event=event, field=field, value="anna@example.com"
        )

        response = panel_client.get(self.get_url(event), {"sort": f"field_{field.pk}"})

        expected = [
            FacilitatorListItemDTO(
                accreditation_type="none",
                display_name="Bob",
                organizer_id=None,
                organizer_name=None,
                pk=bob.pk,
                slug="bob",
                user_id=None,
                session_count=0,
            ),
            FacilitatorListItemDTO(
                accreditation_type="none",
                display_name="Alice",
                organizer_id=None,
                organizer_name=None,
                pk=alice.pk,
                slug="alice",
                user_id=None,
                session_count=0,
            ),
        ]
        # Ascending by email value: anna (Bob) before zoe (Alice).
        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/facilitators.html",
            context_data={
                **_base_context(event),
                "facilitators": expected,
                "column_values": _column_values(expected),
                "page_obj": PageMatcher(number=1, num_pages=1),
                "page_sizes": _PAGE_SIZES,
                "filter_sort": f"field_{field.pk}",
            },
        )

    def test_deleted_field_drops_its_column(self, panel_client, event):
        field = PersonalDataField.objects.create(
            event=event,
            name="Email",
            question="Email?",
            slug="email",
            field_type="text",
            order=0,
        )
        EventPanelSettings.objects.create(
            event=event, facilitator_columns=["name", f"field_{field.pk}"]
        )
        field.delete()

        response = panel_client.get(self.get_url(event))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/facilitators.html",
            context_data={
                **_base_context(event),
                "facilitators": [],
                "columns": [_DEFAULT_COLUMNS[0]],
                "page_obj": PageMatcher(number=1, num_pages=1),
                "page_sizes": _PAGE_SIZES,
            },
        )

    def test_paginates_facilitators(self, panel_client, event):
        for i in range(_SEED_COUNT):
            Facilitator.objects.create(
                event=event, display_name=f"F{i}", slug=f"f-{i}", user=None
            )

        page1 = panel_client.get(self.get_url(event))
        page2 = panel_client.get(self.get_url(event), {"page": "2"})

        assert len(page1.context["facilitators"]) == _PAGE_SIZE
        assert page1.context["page_obj"].paginator.num_pages == _TOTAL_PAGES
        assert len(page2.context["facilitators"]) == _LAST_PAGE_COUNT
        assert page2.context["page_obj"].number == _TOTAL_PAGES

    def test_page_size_param(self, authenticated_client, active_user, sphere, event):
        sphere.managers.add(active_user)
        for i in range(_SEED_COUNT):
            Facilitator.objects.create(
                event=event, display_name=f"F{i}", slug=f"f-{i}", user=None
            )

        smaller = authenticated_client.get(self.get_url(event), {"page_size": "10"})
        unlisted = authenticated_client.get(self.get_url(event), {"page_size": "7"})

        assert smaller.context["page_obj"].paginator.per_page == _SMALL_PAGE_SIZE
        assert smaller.context["page_obj"].paginator.num_pages == _SMALL_TOTAL_PAGES
        assert unlisted.context["page_obj"].paginator.per_page == _PAGE_SIZE


class TestFacilitatorBinPageView:
    """Tests for /panel/event/<slug>/facilitators/bin/ page."""

    @staticmethod
    def get_url(event):
        return reverse("panel:facilitator-bin", kwargs={"slug": event.slug})

    def test_get_redirects_anonymous_user_to_login(self, client, event):
        url = self.get_url(event)

        response = client.get(url)

        assert_login_required(response, url)

    def test_get_redirects_non_manager_user(self, authenticated_client, event):
        response = authenticated_client.get(self.get_url(event))

        assert_not_a_manager(response)

    def test_get_lists_only_deleted_facilitators(self, panel_client, event):
        deleted = Facilitator.objects.create(
            event=event,
            display_name="Deleted",
            slug="deleted",
            user=None,
            deleted_at=_DELETED_AT,
        )
        Facilitator.objects.create(
            event=event, display_name="Normal", slug="normal", user=None
        )

        response = panel_client.get(self.get_url(event))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/facilitator-bin.html",
            context_data={
                **_event_context(event, active_tab="bin"),
                "facilitators": [
                    FacilitatorListItemDTO(
                        accreditation_type="none",
                        deleted_at=_DELETED_AT,
                        display_name="Deleted",
                        organizer_id=None,
                        organizer_name=None,
                        pk=deleted.pk,
                        slug="deleted",
                        user_id=None,
                        session_count=0,
                    )
                ],
                "page_obj": PageMatcher(number=1, num_pages=1),
                "page_sizes": _PAGE_SIZES,
            },
        )

    def test_an_empty_bin_lists_nothing(self, panel_client, event):
        Facilitator.objects.create(
            event=event, display_name="Normal", slug="normal", user=None
        )

        response = panel_client.get(self.get_url(event))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/facilitator-bin.html",
            context_data={
                **_event_context(event, active_tab="bin"),
                "facilitators": [],
                "page_obj": PageMatcher(number=1, num_pages=1),
                "page_sizes": _PAGE_SIZES,
            },
        )

    def test_get_redirects_when_event_not_found(self, panel_client):
        url = reverse("panel:facilitator-bin", kwargs={"slug": "nonexistent"})

        response = panel_client.get(url)

        assert_event_not_found(response)


class TestFacilitatorActions:
    """Delete / restore / mark-as-guest POST actions."""

    @staticmethod
    def _facilitator(event, **kwargs):
        defaults = {"display_name": "Alice", "slug": "alice", "user": None}
        defaults.update(kwargs)
        return Facilitator.objects.create(event=event, **defaults)

    @staticmethod
    def _url(name, event, facilitator):
        return reverse(
            name, kwargs={"slug": event.slug, "facilitator_slug": facilitator.slug}
        )

    _ACTION_NAMES = (
        "panel:facilitator-delete",
        "panel:facilitator-restore",
        "panel:facilitator-mark-guest",
        "panel:facilitator-assign-organizer",
        "panel:facilitator-unassign-organizer",
    )

    @pytest.mark.parametrize("name", _ACTION_NAMES)
    def test_redirects_anonymous_user_to_login(self, client, event, name):
        facilitator = self._facilitator(event)
        url = self._url(name, event, facilitator)

        response = client.post(url)

        assert_login_required(response, url)

    @pytest.mark.parametrize("name", _ACTION_NAMES)
    def test_redirects_non_manager_user(self, authenticated_client, event, name):
        facilitator = self._facilitator(event)

        response = authenticated_client.post(self._url(name, event, facilitator))

        assert_not_a_manager(response)

    def test_delete(self, panel_client, event):
        facilitator = self._facilitator(event)

        response = panel_client.post(
            self._url("panel:facilitator-delete", event, facilitator)
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.SUCCESS, "Facilitator deleted.")],
            url=reverse("panel:facilitators", kwargs={"slug": event.slug}),
        )
        facilitator.refresh_from_db()
        assert facilitator.deleted_at is not None

    def test_delete_is_refused_while_the_facilitator_runs_a_session(
        self, panel_client, event
    ):
        facilitator = self._facilitator(event)
        _session(event).facilitators.add(facilitator)

        response = panel_client.post(
            self._url("panel:facilitator-delete", event, facilitator)
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.ERROR, _HAS_SESSIONS_ERROR)],
            url=reverse("panel:facilitators", kwargs={"slug": event.slug}),
        )
        facilitator.refresh_from_db()
        assert facilitator.deleted_at is None

    def test_delete_is_refused_while_a_deleted_session_names_them(
        self, authenticated_client, active_user, sphere, event
    ):
        sphere.managers.add(active_user)
        facilitator = self._facilitator(event)
        session = _session(event)
        session.facilitators.add(facilitator)
        session.soft_delete()

        response = authenticated_client.post(
            self._url("panel:facilitator-delete", event, facilitator)
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.ERROR, _has_deleted_sessions_error(event))],
            url=reverse("panel:facilitators", kwargs={"slug": event.slug}),
        )
        facilitator.refresh_from_db()
        assert facilitator.deleted_at is None

    def test_delete_goes_through_once_the_session_lets_go(
        self, authenticated_client, active_user, sphere, event
    ):
        sphere.managers.add(active_user)
        facilitator = self._facilitator(event)
        session = _session(event)
        session.facilitators.add(facilitator)
        session.facilitators.remove(facilitator)

        response = authenticated_client.post(
            self._url("panel:facilitator-delete", event, facilitator)
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.SUCCESS, "Facilitator deleted.")],
            url=reverse("panel:facilitators", kwargs={"slug": event.slug}),
        )
        facilitator.refresh_from_db()
        assert facilitator.deleted_at is not None

    def test_restoring_a_session_keeps_its_byline(
        self, authenticated_client, active_user, sphere, event
    ):
        # The seam the refusal guards: a deleted session is restorable, so its
        # facilitator must still be there when it comes back.
        sphere.managers.add(active_user)
        facilitator = self._facilitator(event)
        session = _session(event)
        session.facilitators.add(facilitator)
        session.soft_delete()

        authenticated_client.post(
            self._url("panel:facilitator-delete", event, facilitator)
        )
        session.restore()

        assert list(session.facilitators.all()) == [facilitator]

    def test_deleting_an_already_deleted_facilitator_reports_it_missing(
        self, authenticated_client, active_user, sphere, event
    ):
        sphere.managers.add(active_user)
        facilitator = self._facilitator(event, deleted_at=_DELETED_AT)

        response = authenticated_client.post(
            self._url("panel:facilitator-delete", event, facilitator)
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.ERROR, "Facilitator not found.")],
            url=reverse("panel:facilitators", kwargs={"slug": event.slug}),
        )
        facilitator.refresh_from_db()
        assert facilitator.deleted_at == _DELETED_AT

    def test_restore(self, authenticated_client, active_user, sphere, event):
        sphere.managers.add(active_user)
        facilitator = self._facilitator(event, deleted_at=_DELETED_AT)

        response = authenticated_client.post(
            self._url("panel:facilitator-restore", event, facilitator)
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.SUCCESS, "Facilitator restored.")],
            url=reverse("panel:facilitators", kwargs={"slug": event.slug}),
        )
        facilitator.refresh_from_db()
        assert facilitator.deleted_at is None

    def test_restoring_a_live_facilitator_reports_it_missing(
        self, authenticated_client, active_user, sphere, event
    ):
        sphere.managers.add(active_user)
        facilitator = self._facilitator(event)

        response = authenticated_client.post(
            self._url("panel:facilitator-restore", event, facilitator)
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.ERROR, "Facilitator not found.")],
            url=reverse("panel:facilitators", kwargs={"slug": event.slug}),
        )
        facilitator.refresh_from_db()
        assert facilitator.deleted_at is None

    @pytest.mark.parametrize(
        "action",
        (
            "facilitator-mark-guest",
            "facilitator-assign-organizer",
            "facilitator-unassign-organizer",
        ),
    )
    def test_action_on_a_deleted_facilitator_is_not_found(
        self, action, authenticated_client, active_user, sphere, event
    ):
        sphere.managers.add(active_user)
        facilitator = self._facilitator(
            event, deleted_at=_DELETED_AT, organizer=active_user
        )

        response = authenticated_client.post(
            reverse(
                f"panel:{action}",
                kwargs={"slug": event.slug, "facilitator_slug": facilitator.slug},
            )
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.ERROR, "Facilitator not found.")],
            url=reverse("panel:facilitators", kwargs={"slug": event.slug}),
        )
        facilitator.refresh_from_db()
        assert facilitator.accreditation_type == AccreditationType.NONE
        assert facilitator.organizer_id == active_user.pk

    def test_mark_guest(self, panel_client, event):
        facilitator = self._facilitator(event)

        response = panel_client.post(
            self._url("panel:facilitator-mark-guest", event, facilitator)
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.SUCCESS, "Facilitator marked as guest.")],
            url=reverse("panel:facilitators", kwargs={"slug": event.slug}),
        )
        facilitator.refresh_from_db()
        assert facilitator.accreditation_type == AccreditationType.GUEST

    def test_mark_guest_is_logged(self, panel_client, active_user, event):
        facilitator = self._facilitator(event)

        panel_client.post(self._url("panel:facilitator-mark-guest", event, facilitator))

        log = FacilitatorChangeLog.objects.get(facilitator=facilitator)
        assert log.user_id == active_user.pk
        assert log.changes == [
            {
                "field": "accreditation_type",
                "field_id": None,
                "old": AccreditationType.NONE.value,
                "new": AccreditationType.GUEST.value,
            }
        ]

    def test_mark_guest_of_already_guest_is_not_logged(self, panel_client, event):
        facilitator = self._facilitator(
            event, accreditation_type=AccreditationType.GUEST
        )

        response = panel_client.post(
            self._url("panel:facilitator-mark-guest", event, facilitator)
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.SUCCESS, "Facilitator marked as guest.")],
            url=reverse("panel:facilitators", kwargs={"slug": event.slug}),
        )
        assert not FacilitatorChangeLog.objects.filter(facilitator=facilitator).exists()

    def test_assign_organizer(self, panel_client, active_user, event):
        facilitator = self._facilitator(event)

        response = panel_client.post(
            self._url("panel:facilitator-assign-organizer", event, facilitator)
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.SUCCESS, "You now handle this facilitator.")],
            url=reverse("panel:facilitators", kwargs={"slug": event.slug}),
        )
        facilitator.refresh_from_db()
        assert facilitator.organizer_id == active_user.pk

    def test_assign_organizer_twice_says_it_is_already_yours(
        self, panel_client, active_user, event
    ):
        facilitator = self._facilitator(event, organizer=active_user)

        response = panel_client.post(
            self._url("panel:facilitator-assign-organizer", event, facilitator)
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.ERROR, "You already handle this facilitator.")],
            url=reverse("panel:facilitators", kwargs={"slug": event.slug}),
        )
        facilitator.refresh_from_db()
        assert facilitator.organizer_id == active_user.pk

    def test_assign_organizer_refuses_a_taken_facilitator(self, panel_client, event):
        other = UserFactory(username="other", name="Other Organizer")
        facilitator = self._facilitator(event, organizer=other)

        response = panel_client.post(
            self._url("panel:facilitator-assign-organizer", event, facilitator)
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[
                (messages.ERROR, "Someone else already handles this facilitator.")
            ],
            url=reverse("panel:facilitators", kwargs={"slug": event.slug}),
        )
        facilitator.refresh_from_db()
        assert facilitator.organizer_id == other.pk

    def test_unassign_organizer(self, panel_client, active_user, event):
        facilitator = self._facilitator(event, organizer=active_user)

        response = panel_client.post(
            self._url("panel:facilitator-unassign-organizer", event, facilitator)
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.SUCCESS, "Stepped down.")],
            url=reverse("panel:facilitators", kwargs={"slug": event.slug}),
        )
        facilitator.refresh_from_db()
        assert facilitator.organizer_id is None

    def test_unassign_organizer_twice_says_nobody_handles_it(self, panel_client, event):
        facilitator = self._facilitator(event)

        response = panel_client.post(
            self._url("panel:facilitator-unassign-organizer", event, facilitator)
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.ERROR, "Nobody handles this facilitator.")],
            url=reverse("panel:facilitators", kwargs={"slug": event.slug}),
        )
        facilitator.refresh_from_db()
        assert facilitator.organizer_id is None

    def test_unassign_organizer_refuses_someone_elses(self, panel_client, event):
        other = UserFactory(username="other", name="Other Organizer")
        facilitator = self._facilitator(event, organizer=other)

        response = panel_client.post(
            self._url("panel:facilitator-unassign-organizer", event, facilitator)
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[
                (
                    messages.ERROR,
                    "Only the person handling this facilitator can step down.",
                )
            ],
            url=reverse("panel:facilitators", kwargs={"slug": event.slug}),
        )
        facilitator.refresh_from_db()
        assert facilitator.organizer_id == other.pk

    def test_superuser_releases_someone_elses(
        self, authenticated_client, active_user, event
    ):
        active_user.is_superuser = True
        active_user.save()
        other = UserFactory(username="other", name="Other Organizer")
        facilitator = self._facilitator(event, organizer=other)

        response = authenticated_client.post(
            self._url("panel:facilitator-unassign-organizer", event, facilitator)
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.SUCCESS, "Stepped down.")],
            url=reverse("panel:facilitators", kwargs={"slug": event.slug}),
        )
        facilitator.refresh_from_db()
        assert facilitator.organizer_id is None

    def test_delete_preserves_next(self, panel_client, event):
        facilitator = self._facilitator(event)
        next_url = (
            reverse("panel:facilitators", kwargs={"slug": event.slug})
            + "?deleted=true&sort=-name"
        )

        response = panel_client.post(
            self._url("panel:facilitator-delete", event, facilitator),
            {"next": next_url},
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.SUCCESS, "Facilitator deleted.")],
            url=next_url,
        )

    def test_action_redirects_when_event_not_found(self, panel_client):
        url = reverse(
            "panel:facilitator-delete",
            kwargs={"slug": "nonexistent", "facilitator_slug": "ghost"},
        )

        response = panel_client.post(url)

        assert_event_not_found(response)

    def test_delete_missing_facilitator(self, panel_client, event):
        url = reverse(
            "panel:facilitator-delete",
            kwargs={"slug": event.slug, "facilitator_slug": "ghost"},
        )

        response = panel_client.post(url)

        assert_facilitator_not_found(response, event)

    @pytest.mark.parametrize(
        ("action", "deleted_at"),
        (
            ("facilitator-delete", None),
            ("facilitator-restore", _DELETED_AT),
            ("facilitator-mark-guest", None),
        ),
    )
    def test_action_on_facilitator_of_another_event_is_not_found(
        self, action, deleted_at, panel_client, sphere, event
    ):
        other_event = EventFactory(sphere=sphere)
        foreign = self._facilitator(
            other_event,
            accreditation_type=AccreditationType.STANDARD,
            deleted_at=deleted_at,
        )

        response = panel_client.post(
            reverse(
                f"panel:{action}",
                kwargs={"slug": event.slug, "facilitator_slug": foreign.slug},
            )
        )

        assert_facilitator_not_found(response, event)
        foreign.refresh_from_db()
        assert foreign.deleted_at == deleted_at
        assert foreign.accreditation_type == AccreditationType.STANDARD


class TestFacilitatorAssignGuild:
    @staticmethod
    def _url(event, facilitator):
        return reverse(
            "panel:facilitator-assign-guild",
            kwargs={"slug": event.slug, "facilitator_slug": facilitator.slug},
        )

    def test_assigns_an_accountless_facilitator(self, panel_client, event):
        guild = Guild.objects.create(sphere=event.sphere, name="Topory", slug="topory")
        facilitator = Facilitator.objects.create(
            event=event, display_name="Imported", slug="imported", user=None
        )

        response = panel_client.post(
            self._url(event, facilitator), {"guild_pk": guild.pk}
        )

        facilitator.refresh_from_db()
        assert facilitator.guild_id == guild.pk
        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.SUCCESS, "Attached to this guild.")],
            url=reverse("panel:facilitators", kwargs={"slug": event.slug}),
        )

    def test_assigns_a_linked_facilitator_via_membership(self, panel_client, event):
        guild = Guild.objects.create(sphere=event.sphere, name="Topory", slug="topory")
        member = UserFactory()
        facilitator = Facilitator.objects.create(
            event=event, display_name="Hanna", slug="hanna", user=member
        )

        response = panel_client.post(
            self._url(event, facilitator), {"guild_pk": guild.pk}
        )

        facilitator.refresh_from_db()
        assert facilitator.guild_id is None
        assert GuildMembership.objects.filter(guild=guild, member=member).exists()
        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.SUCCESS, "Attached to this guild.")],
            url=reverse("panel:facilitators", kwargs={"slug": event.slug}),
        )

    def test_requires_a_guild(self, panel_client, event):
        facilitator = Facilitator.objects.create(
            event=event, display_name="Imported", slug="imported", user=None
        )

        response = panel_client.post(self._url(event, facilitator), {})

        facilitator.refresh_from_db()
        assert facilitator.guild_id is None
        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.ERROR, "Pick a guild.")],
            url=reverse("panel:facilitators", kwargs={"slug": event.slug}),
        )

    def test_refuses_a_guild_from_another_sphere(self, panel_client, event):
        foreign = Guild.objects.create(
            sphere=EventFactory().sphere, name="Elsewhere", slug="elsewhere"
        )
        facilitator = Facilitator.objects.create(
            event=event, display_name="Imported", slug="imported", user=None
        )

        response = panel_client.post(
            self._url(event, facilitator), {"guild_pk": foreign.pk}
        )

        facilitator.refresh_from_db()
        assert facilitator.guild_id is None
        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.ERROR, "Guild not found.")],
            url=reverse("panel:facilitators", kwargs={"slug": event.slug}),
        )

    def test_refuses_a_facilitator_of_another_event(self, panel_client, sphere, event):
        guild = Guild.objects.create(sphere=event.sphere, name="Topory", slug="topory")
        foreign = Facilitator.objects.create(
            event=EventFactory(sphere=sphere),
            display_name="Imported",
            slug="imported",
            user=None,
        )

        response = panel_client.post(self._url(event, foreign), {"guild_pk": guild.pk})

        foreign.refresh_from_db()
        assert foreign.guild_id is None
        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.ERROR, "Facilitator not found.")],
            url=reverse("panel:facilitators", kwargs={"slug": event.slug}),
        )


class TestFacilitatorColumns:
    """Configure which columns show on the list, and in what order."""

    @staticmethod
    def _url(event):
        return reverse("panel:facilitator-columns", kwargs={"slug": event.slug})

    @staticmethod
    def _field(event):
        return PersonalDataField.objects.create(
            event=event,
            name="Email",
            question="Email?",
            slug="email",
            field_type="text",
            order=0,
        )

    @pytest.mark.parametrize("method", ("get", "post"))
    def test_redirects_anonymous_user_to_login(self, client, event, method):
        url = self._url(event)

        response = getattr(client, method)(url)

        assert_login_required(response, url)

    @pytest.mark.parametrize("method", ("get", "post"))
    def test_redirects_non_manager_user(self, authenticated_client, event, method):
        response = getattr(authenticated_client, method)(self._url(event))

        assert_not_a_manager(response)

    def test_get_offers_builtin_and_field_columns(self, panel_client, event):
        field = self._field(event)

        response = panel_client.get(self._url(event))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/facilitator-columns.html",
            context_data={
                **_event_context(event, active_tab="columns"),
                "chosen_columns": _DEFAULT_COLUMNS,
                "available_columns": [_field_column(field)],
                "error": None,
            },
        )

    def test_get_offers_only_builtins_without_fields(self, panel_client, event):
        response = panel_client.get(self._url(event))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/facilitator-columns.html",
            context_data={
                **_event_context(event, active_tab="columns"),
                "chosen_columns": _DEFAULT_COLUMNS,
                "available_columns": [],
                "error": None,
            },
        )

    def test_get_redirects_when_event_not_found(self, panel_client):
        url = reverse("panel:facilitator-columns", kwargs={"slug": "nonexistent"})

        response = panel_client.get(url)

        assert_event_not_found(response)

    def test_post_redirects_when_event_not_found(self, panel_client):
        url = reverse("panel:facilitator-columns", kwargs={"slug": "nonexistent"})

        response = panel_client.post(url)

        assert_event_not_found(response)

    def test_post_saves_chosen_columns_in_order(self, panel_client, event):
        field = self._field(event)

        response = panel_client.post(
            self._url(event), {"columns": [f"field_{field.pk}", "sessions"]}
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.SUCCESS, "Columns updated.")],
            url=reverse("panel:facilitators", kwargs={"slug": event.slug}),
        )
        settings = EventPanelSettings.objects.get(event=event)
        assert settings.facilitator_columns == [f"field_{field.pk}", "sessions"]

    def test_post_rejects_a_selection_with_no_valid_column(self, panel_client, event):
        EventPanelSettings.objects.create(event=event, facilitator_columns=["name"])

        response = panel_client.post(self._url(event), {"columns": ["bogus"]})

        assert_response(
            response,
            HTTPStatus.OK,
            template_name="panel/facilitator-columns.html",
            context_data={
                **_event_context(event, active_tab="columns"),
                "chosen_columns": [_DEFAULT_COLUMNS[0]],
                "available_columns": _DEFAULT_COLUMNS[1:],
                "error": "Pick at least one column to show.",
            },
        )
        settings = EventPanelSettings.objects.get(event=event)
        assert settings.facilitator_columns == ["name"]

    def test_post_replaces_the_previous_set(self, panel_client, event):
        EventPanelSettings.objects.create(
            event=event, facilitator_columns=_DEFAULT_KEYS
        )

        response = panel_client.post(self._url(event), {"columns": ["name"]})

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.SUCCESS, "Columns updated.")],
            url=reverse("panel:facilitators", kwargs={"slug": event.slug}),
        )
        settings = EventPanelSettings.objects.get(event=event)
        assert settings.facilitator_columns == ["name"]

    def test_post_ignores_unknown_and_duplicate_keys(self, panel_client, event):
        response = panel_client.post(
            self._url(event), {"columns": ["field_99999", "bogus", "name", "name"]}
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.SUCCESS, "Columns updated.")],
            url=reverse("panel:facilitators", kwargs={"slug": event.slug}),
        )
        settings = EventPanelSettings.objects.get(event=event)
        assert settings.facilitator_columns == ["name"]

    def test_post_ignores_a_foreign_events_field(self, panel_client, sphere, event):
        foreign_field = self._field(EventFactory(sphere=sphere))

        response = panel_client.post(
            self._url(event), {"columns": ["name", f"field_{foreign_field.pk}"]}
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.SUCCESS, "Columns updated.")],
            url=reverse("panel:facilitators", kwargs={"slug": event.slug}),
        )
        settings = EventPanelSettings.objects.get(event=event)
        assert settings.facilitator_columns == ["name"]
