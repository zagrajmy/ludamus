import base64
import json
from datetime import timedelta
from http import HTTPStatus

import pytest
from django.core import signing

from ludamus.gates.web.django.mcp.tokens import (
    SIGNING_SALT,
    mint_organizer_token,
    mint_sphere_organizer_token,
    mint_token,
)
from ludamus.links.db.django.models import (
    AgendaItem,
    Announcement,
    Event,
    EventMap,
    Facilitator,
    PersonalDataField,
    ScheduleChangeLog,
    Session,
    Space,
    SphereMembership,
    Track,
)
from ludamus.pacts.encounter import EncountersPolicy
from ludamus.pacts.mcp import ToolScope
from ludamus.pacts.sphere import SphereRole, SphereVisibility
from tests.integration.conftest import (
    AgendaItemFactory,
    EncounterFactory,
    EventFactory,
    ProposalCategoryFactory,
    SessionFactory,
    SpaceFactory,
    SphereFactory,
    UserFactory,
)
from tests.integration.utils import assert_response
from tests.integration.web.mcp.test_mcp_endpoint import post_message, tool_text

URL = "/mcp/organizer/"
ORGANIZER_TOOL_NAMES = [
    "get_sphere",
    "list_events",
    "get_event",
    "get_current_event",
    "list_spaces",
    "list_time_slots",
    "list_tracks",
    "list_proposal_categories",
    "list_personal_data_fields",
    "list_sessions",
    "list_facilitators",
    "create_space",
    "create_time_slot",
    "create_track",
    "create_proposal_category",
    "find_or_create_facilitator",
    "create_session",
    "create_sessions",
    "assign_session",
    "assign_sessions",
    "update_session",
    "update_space",
    "set_personal_data_field_type",
    "update_event",
    "set_event_image",
    "update_sphere_settings",
    "set_sphere_logo",
    "list_maps",
    "create_map",
    "update_map",
    "set_map_spaces",
    "delete_map",
    "create_event",
    "get_konwencik_settings",
    "update_konwencik_styles",
    "list_announcements",
]
WRITE_TOOLS = {
    name for name in ORGANIZER_TOOL_NAMES if not name.startswith(("list_", "get_"))
}

PNG_1X1_BASE64 = (
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk"
    "YPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
)
SVG_BASE64 = base64.b64encode(
    b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>'
).decode()


@pytest.fixture(name="manager")
def manager_fixture(sphere):
    user = UserFactory(username="orgmanager")
    sphere.managers.add(user)
    return user


@pytest.fixture(name="org_token")
def org_token_fixture(manager, sphere, event):
    return mint_organizer_token(
        user_id=manager.pk, sphere_id=sphere.pk, event_id=event.pk
    )


@pytest.fixture(name="sphere_token")
def sphere_token_fixture(manager, sphere):
    return mint_sphere_organizer_token(user_id=manager.pk, sphere_id=sphere.pk)


def post_org(client, payload, *, token=None):
    extra = {"HTTP_AUTHORIZATION": f"Bearer {token}"} if token else {}
    return client.post(
        URL, data=json.dumps(payload), content_type="application/json", **extra
    )


def call_org_tool(client, token, name, arguments):
    return post_org(
        client,
        {
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {"name": name, "arguments": arguments},
        },
        token=token,
    )


def call_org_json(client, token, name, arguments):
    return json.loads(tool_text(call_org_tool(client, token, name, arguments)))


@pytest.fixture(name="programme")
def programme_fixture(client, org_token):
    venue = call_org_json(client, org_token, "create_space", {"name": "Venue"})
    room = call_org_json(
        client, org_token, "create_space", {"name": "Aula A", "parent_id": venue["pk"]}
    )
    track = call_org_json(
        client, org_token, "create_track", {"name": "Main", "space_ids": [room["pk"]]}
    )
    category = call_org_json(
        client, org_token, "create_proposal_category", {"name": "Warsztaty"}
    )
    facilitator = call_org_json(
        client,
        org_token,
        "find_or_create_facilitator",
        {"display_name": "Jan Kowalski"},
    )
    return {
        "venue": venue,
        "room": room,
        "track": track,
        "category": category,
        "facilitator": facilitator,
    }


PING = {"jsonrpc": "2.0", "id": 1, "method": "ping"}
BATCH_LIMIT = 250
BATCH_SIZE_ERRORS = (
    (0, "List should have at least 1 item after validation, not 0"),
    (
        BATCH_LIMIT + 1,
        (
            f"List should have at most {BATCH_LIMIT} items after validation, "
            f"not {BATCH_LIMIT + 1}"
        ),
    ),
)


class TestOrganizerAuthentication:
    def test_get_not_allowed(self, client):
        assert_response(client.get(URL), HTTPStatus.METHOD_NOT_ALLOWED)

    def test_missing_token(self, client):
        response = post_org(client, PING)

        assert_response(
            response,
            HTTPStatus.UNAUTHORIZED,
            json={"error": "A valid organizer Bearer token is required."},
        )

    def test_maintainer_token_is_rejected(self, client):
        superuser = UserFactory(username="root", is_superuser=True)

        response = post_org(client, PING, token=mint_token(superuser.pk))

        assert_response(response, HTTPStatus.UNAUTHORIZED)

    def test_organizer_token_is_rejected_on_maintainer_endpoint(
        self, client, org_token
    ):
        response = client.post(
            "/mcp/",
            data=json.dumps(PING),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {org_token}",
        )

        assert_response(response, HTTPStatus.UNAUTHORIZED)

    def test_non_manager_token(self, client, active_user, sphere, event):
        token = mint_organizer_token(
            user_id=active_user.pk, sphere_id=sphere.pk, event_id=event.pk
        )

        response = post_org(client, PING, token=token)

        assert_response(response, HTTPStatus.UNAUTHORIZED)

    def test_manager_of_another_sphere(self, client, manager):
        other = SphereFactory()
        other_event = EventFactory(sphere=other)
        token = mint_organizer_token(
            user_id=manager.pk, sphere_id=other.pk, event_id=other_event.pk
        )

        response = post_org(client, PING, token=token)

        assert_response(response, HTTPStatus.UNAUTHORIZED)

    def test_token_without_event_id(self, client, manager, sphere):
        token = signing.dumps(
            {
                "user_id": manager.pk,
                "scope": ToolScope.ORGANIZER.value,
                "sphere_id": sphere.pk,
            },
            salt=SIGNING_SALT,
        )

        response = post_org(client, PING, token=token)

        assert_response(response, HTTPStatus.UNAUTHORIZED)

    def test_token_for_event_outside_sphere(self, client, manager, sphere):
        foreign = EventFactory(sphere=SphereFactory())
        token = mint_organizer_token(
            user_id=manager.pk, sphere_id=sphere.pk, event_id=foreign.pk
        )

        response = post_org(client, PING, token=token)

        assert_response(response, HTTPStatus.UNAUTHORIZED)

    def test_comms_member_token(self, client, active_user, sphere, event):
        SphereMembership.objects.create(
            sphere=sphere, user=active_user, role=SphereRole.COMMS
        )
        token = mint_organizer_token(
            user_id=active_user.pk, sphere_id=sphere.pk, event_id=event.pk
        )

        response = post_org(client, PING, token=token)

        assert_response(response, HTTPStatus.UNAUTHORIZED)

    def test_deactivated_manager(self, client, manager, org_token):
        manager.is_active = False
        manager.save()

        response = post_org(client, PING, token=org_token)

        assert_response(response, HTTPStatus.UNAUTHORIZED)

    def test_manager_can_ping(self, client, org_token):
        response = post_org(client, PING, token=org_token)

        assert_response(
            response, HTTPStatus.OK, json={"jsonrpc": "2.0", "id": 1, "result": {}}
        )

    def test_non_manager_superuser_can_ping(self, client, sphere, event):
        superuser = UserFactory(username="orgroot", is_superuser=True)
        token = mint_organizer_token(
            user_id=superuser.pk, sphere_id=sphere.pk, event_id=event.pk
        )

        response = post_org(client, PING, token=token)

        assert_response(
            response, HTTPStatus.OK, json={"jsonrpc": "2.0", "id": 1, "result": {}}
        )

    def test_deactivated_superuser(self, client, sphere, event):
        superuser = UserFactory(username="orgroot", is_superuser=True, is_active=False)
        token = mint_organizer_token(
            user_id=superuser.pk, sphere_id=sphere.pk, event_id=event.pk
        )

        response = post_org(client, PING, token=token)

        assert_response(response, HTTPStatus.UNAUTHORIZED)


class TestSphereOrganizerGrant:
    def test_signed_grant_has_no_event(self, sphere_token, manager, sphere):
        assert signing.loads(sphere_token, salt=SIGNING_SALT) == {
            "scope": "sphere_organizer",
            "user_id": manager.pk,
            "sphere_id": sphere.pk,
        }

    def test_superuser_grant_is_not_a_maintainer_token(self, client, sphere):
        user = UserFactory(is_superuser=True)
        token = mint_sphere_organizer_token(user_id=user.pk, sphere_id=sphere.pk)

        assert_response(post_org(client, PING, token=token), HTTPStatus.OK)
        assert_response(
            post_message(client, PING, token=token), HTTPStatus.UNAUTHORIZED
        )

    def test_requires_current_sphere_even_for_superuser(self, client):
        user = UserFactory(is_superuser=True)
        other = SphereFactory()
        event = EventFactory(sphere=other)
        for token in (
            mint_sphere_organizer_token(user_id=user.pk, sphere_id=other.pk),
            mint_organizer_token(
                user_id=user.pk, sphere_id=other.pk, event_id=event.pk
            ),
        ):
            assert_response(
                post_org(client, PING, token=token), HTTPStatus.UNAUTHORIZED
            )

    def test_manager_downgraded_to_comms(self, client, sphere, manager, sphere_token):
        SphereMembership.objects.filter(sphere=sphere, user=manager).update(
            role=SphereRole.COMMS
        )

        response = post_org(client, PING, token=sphere_token)

        assert_response(response, HTTPStatus.UNAUTHORIZED)

    def test_inactive_manager(self, client, manager, sphere_token):
        manager.is_active = False
        manager.save(update_fields=["is_active"])

        assert_response(
            post_org(client, PING, token=sphere_token), HTTPStatus.UNAUTHORIZED
        )

    @pytest.mark.parametrize(
        "changes",
        (
            {"scope": "organizer"},
            {"event_id": None},
            {"event_id": 1},
            {"sphere_id": True},
            {"user_id": "1"},
            {"scope": []},
        ),
    )
    def test_malformed_grant(self, client, sphere_token, changes):
        payload = signing.loads(sphere_token, salt=SIGNING_SALT)
        token = signing.dumps(payload | changes, salt=SIGNING_SALT)

        assert_response(post_org(client, PING, token=token), HTTPStatus.UNAUTHORIZED)

    def test_catalog(self, client, sphere_token):
        response = post_org(
            client,
            {"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
            token=sphere_token,
        )

        tools = response.json()["result"]["tools"]
        assert (
            [tool["name"] for tool in tools]
            == [name for name in ORGANIZER_TOOL_NAMES if name != "get_current_event"]
        )
        sphere_tools = {
            "get_sphere",
            "get_event",
            "list_events",
            "create_event",
            "update_sphere_settings",
            "set_sphere_logo",
            "list_announcements",
        }
        for tool in tools:
            schema = tool["inputSchema"]
            assert "sphere_id" not in schema["properties"]
            if tool["name"] in sphere_tools:
                assert "event_id" not in schema["properties"]
            else:
                assert "event_id" in schema["required"]

    @pytest.mark.parametrize(
        "name", ("get_current_event", "list_spheres", "create_announcement")
    )
    def test_excluded_tools_are_not_callable(self, client, sphere_token, name):
        response = call_org_tool(client, sphere_token, name, {})

        assert_response(
            response,
            HTTPStatus.OK,
            json={
                "jsonrpc": "2.0",
                "id": 1,
                "error": {"code": -32602, "message": f"Unknown tool: {name}"},
            },
        )

    def test_copy_venue_to_next_edition(self, client, sphere_token, sphere):
        source = EventFactory(
            sphere=sphere,
            slug="autumn-2025",
            address="10 Market Street",
            auto_confirm_sessions=True,
        )
        target = EventFactory(
            sphere=sphere,
            slug="autumn-2026",
            name="Autumn 2026",
            address="",
            auto_confirm_sessions=False,
        )

        previous = call_org_json(
            client, sphere_token, "get_event", {"slug": source.slug}
        )
        call_org_json(
            client,
            sphere_token,
            "update_event",
            {"event_id": target.pk, "address": previous["address"]},
        )
        current = call_org_json(
            client, sphere_token, "get_event", {"slug": target.slug}
        )

        assert current["address"] == source.address
        assert current["name"] == target.name
        assert current["auto_confirm_sessions"] is False
        assert (
            call_org_json(client, sphere_token, "get_event", {"slug": source.slug})
            == previous
        )

    def test_sphere_settings_need_no_event(self, client, sphere_token, sphere):
        call_org_json(
            client,
            sphere_token,
            "update_sphere_settings",
            {"encounters_policy": "none"},
        )

        sphere.refresh_from_db()
        assert sphere.encounters_policy == EncountersPolicy.NONE

    def test_missing_event_does_not_default_to_only_event(
        self, client, sphere_token, event
    ):
        response = call_org_tool(
            client, sphere_token, "update_event", {"name": "Wrong"}
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert (
            result["content"][0]["text"]
            == "Invalid arguments: event_id: Field required"
        )
        assert Event.objects.get(pk=event.pk).name == event.name

    def test_foreign_event_refused_even_for_manager_of_both(
        self, client, sphere_token, manager
    ):
        foreign = EventFactory(sphere=SphereFactory())
        foreign.sphere.managers.add(manager)

        response = call_org_tool(
            client,
            sphere_token,
            "update_event",
            {"event_id": foreign.pk, "name": "Wrong"},
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert result["content"][0]["text"] == "Resource not found"
        assert Event.objects.get(pk=foreign.pk).name == foreign.name

    @pytest.mark.parametrize("event_id", (True, "1", None))
    def test_invalid_event_id(self, client, sphere_token, event, event_id):
        response = call_org_tool(
            client,
            sphere_token,
            "update_event",
            {"event_id": event_id, "name": "Wrong"},
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert "Invalid arguments: event_id" in result["content"][0]["text"]
        assert Event.objects.get(pk=event.pk).name == event.name

    def test_cannot_override_sphere(self, client, sphere_token, event):
        response = call_org_tool(
            client,
            sphere_token,
            "create_space",
            {"sphere_id": SphereFactory().pk, "event_id": event.pk, "name": "Wrong"},
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert "sphere_id" in result["content"][0]["text"]
        assert not Space.objects.filter(event=event).exists()

    def test_cannot_override_sphere_on_sphere_settings(
        self, client, sphere_token, sphere
    ):
        other = SphereFactory()
        response = call_org_tool(
            client,
            sphere_token,
            "update_sphere_settings",
            {"sphere_id": other.pk, "encounters_policy": "none"},
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert result["content"][0]["text"] == (
            "Invalid arguments: sphere_id: Extra inputs are not permitted"
        )
        sphere.refresh_from_db()
        other.refresh_from_db()
        assert (
            sphere.encounters_policy
            == other.encounters_policy
            == EncountersPolicy.EVERYONE
        )

    def test_legacy_token_cannot_target_another_event(
        self, client, org_token, sphere, event
    ):
        sibling = EventFactory(sphere=sphere)

        response = call_org_tool(
            client, org_token, "update_event", {"event_id": sibling.pk, "name": "Wrong"}
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert Event.objects.get(pk=event.pk).name == event.name
        assert Event.objects.get(pk=sibling.pk).name == sibling.name


class TestOrganizerTools:
    def test_tools_list(self, client, org_token):
        response = post_org(
            client, {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}, token=org_token
        )

        tools = response.json()["result"]["tools"]
        assert [tool["name"] for tool in tools] == ORGANIZER_TOOL_NAMES
        assert all(
            "sphere_id" not in tool["inputSchema"].get("properties", {})
            for tool in tools
        )
        assert all(
            "event_id" not in tool["inputSchema"].get("properties", {})
            for tool in tools
            if tool["name"] in WRITE_TOOLS
        )

    def test_get_sphere_uses_token_sphere(self, client, org_token, sphere):
        response = call_org_tool(client, org_token, "get_sphere", {})

        assert json.loads(tool_text(response))["pk"] == sphere.pk

    def test_list_events_scoped_to_token_sphere(self, client, org_token, sphere, event):
        EventFactory(sphere=SphereFactory())

        response = call_org_tool(client, org_token, "list_events", {})

        events = json.loads(tool_text(response))
        assert [item["slug"] for item in events] == [event.slug]

    def test_list_announcements_scoped_to_token_sphere(self, client, org_token, sphere):
        Announcement.objects.create(
            sphere=sphere, title="Zbiórka", content="Sala 101", is_published=True
        )
        Announcement.objects.create(
            sphere=SphereFactory(), title="Inna sfera", content="", is_published=True
        )

        listed = json.loads(
            tool_text(call_org_tool(client, org_token, "list_announcements", {}))
        )
        assert [item["title"] for item in listed] == ["Zbiórka"]

    def test_get_event_by_slug_in_sphere(self, client, org_token, event):
        response = call_org_tool(client, org_token, "get_event", {"slug": event.slug})

        assert json.loads(tool_text(response))["pk"] == event.pk

    def test_get_current_event_returns_token_event(self, client, org_token, event):
        response = call_org_tool(client, org_token, "get_current_event", {})

        assert json.loads(tool_text(response))["pk"] == event.pk

    def test_list_spaces_reads_sibling_event_in_sphere(self, client, org_token, sphere):
        sibling = EventFactory(sphere=sphere)

        response = call_org_tool(
            client, org_token, "list_spaces", {"event_id": sibling.pk}
        )

        assert json.loads(tool_text(response)) == []

    def test_create_space_writes_token_event_only(
        self, client, org_token, sphere, event
    ):
        sibling = EventFactory(sphere=sphere)

        created = json.loads(
            tool_text(
                call_org_tool(client, org_token, "create_space", {"name": "Aula A"})
            )
        )

        assert created["event_id"] == event.pk
        assert created["event_id"] != sibling.pk
        assert Space.objects.filter(event=event, name="Aula A").exists()
        assert not Space.objects.filter(event=sibling).exists()

    def test_programme_tools_reject_foreign_event(self, client, org_token):
        foreign = EventFactory(sphere=SphereFactory())

        response = call_org_tool(
            client, org_token, "list_spaces", {"event_id": foreign.pk}
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert result["content"][0]["text"] == "Resource not found"

    def test_create_event_writes_token_sphere(self, client, org_token, sphere):
        response = call_org_tool(
            client,
            org_token,
            "create_event",
            {
                "name": "Zgorzelecki Konwent Fantastyczny 2026",
                "slug": "zkf-2026",
                "start_time": "2026-10-16T16:00:00+02:00",
                "end_time": "2026-10-18T16:00:00+02:00",
            },
        )

        created = json.loads(tool_text(response))
        new_event = Event.objects.get(pk=created["pk"])
        assert new_event.sphere_id == sphere.pk
        assert new_event.slug == "zkf-2026"
        assert new_event.publication_time is None
        assert Space.objects.filter(event=new_event).count() == 1

    def test_create_event_refuses_a_sphere_argument(self, client, org_token, sphere):
        foreign = SphereFactory()

        response = call_org_tool(
            client,
            org_token,
            "create_event",
            {
                "sphere_id": foreign.pk,
                "name": "Zgorzelecki Konwent Fantastyczny 2026",
                "slug": "zkf-2026",
                "start_time": "2026-10-16T16:00:00+02:00",
                "end_time": "2026-10-18T16:00:00+02:00",
            },
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert result["content"][0]["text"] == (
            "Invalid arguments: sphere_id: Extra inputs are not permitted"
        )
        assert not Event.objects.filter(slug="zkf-2026").exists()

    def test_create_event_rejects_slug_taken_in_sphere(
        self, client, org_token, sphere, event
    ):
        response = call_org_tool(
            client,
            org_token,
            "create_event",
            {
                "name": "Duplicate",
                "slug": event.slug,
                "start_time": "2026-10-16T16:00:00+02:00",
                "end_time": "2026-10-18T16:00:00+02:00",
            },
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert result["content"][0]["text"] == f"Slug already taken: {event.slug}"
        assert Event.objects.filter(sphere=sphere).count() == 1

    def test_create_event_allows_slug_taken_in_another_sphere(
        self, client, org_token, sphere
    ):
        EventFactory(sphere=SphereFactory(), slug="zkf-2026")

        response = call_org_tool(
            client,
            org_token,
            "create_event",
            {
                "name": "Zgorzelecki Konwent Fantastyczny 2026",
                "slug": "zkf-2026",
                "start_time": "2026-10-16T16:00:00+02:00",
                "end_time": "2026-10-18T16:00:00+02:00",
            },
        )

        created = json.loads(tool_text(response))
        assert Event.objects.get(pk=created["pk"]).sphere_id == sphere.pk

    def test_maintainer_tools_are_unreachable(self, client, org_token):
        response = call_org_tool(client, org_token, "list_spheres", {})

        assert_response(response, HTTPStatus.OK)
        error = response.json()["error"]
        assert error == {"code": -32602, "message": "Unknown tool: list_spheres"}


class TestOrganizerProgrammeValidation:
    def test_create_session_rejects_blank_source_row_id(self, client, org_token):
        response = call_org_tool(
            client,
            org_token,
            "create_session",
            {"source_row_id": "   ", "title": "Bad key", "category_id": 1},
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert "source_row_id must be non-empty" in result["content"][0]["text"]

    def test_assign_session_rejects_inverted_time_range(self, client, org_token, event):
        session = SessionFactory(event=event, category=None, status="accepted")
        space = SpaceFactory(event=event, parent=None)

        response = call_org_tool(
            client,
            org_token,
            "assign_session",
            {
                "session_id": session.pk,
                "space_id": space.pk,
                "start_time": (event.start_time + timedelta(hours=2)).isoformat(),
                "end_time": (event.start_time + timedelta(hours=1)).isoformat(),
            },
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert result["content"][0]["text"] == "end_time must be after start_time"
        assert not AgendaItem.objects.filter(session=session).exists()

    @pytest.mark.parametrize("field", ("facilitator_ids", "track_ids"))
    def test_create_session_rejects_reference_to_sibling_event(
        self, client, org_token, sphere, event, field
    ):
        sibling = EventFactory(sphere=sphere)
        foreign_ids = {
            "facilitator_ids": (
                Facilitator.objects.create(
                    event=sibling, display_name="Elsewhere", slug="elsewhere"
                ).pk
            ),
            "track_ids": (
                Track.objects.create(
                    event=sibling, name="Elsewhere", slug="elsewhere"
                ).pk
            ),
        }

        response = call_org_tool(
            client,
            org_token,
            "create_session",
            {
                "source_row_id": "row-1",
                "title": "Foreign reference",
                "category_id": ProposalCategoryFactory(event=event).pk,
                field: [foreign_ids[field]],
            },
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert result["content"][0]["text"] == "Resource not found"
        assert not Session.objects.filter(event=event).exists()

    @pytest.mark.parametrize(("size", "error"), BATCH_SIZE_ERRORS)
    def test_create_sessions_rejects_batch_out_of_bounds(
        self, client, org_token, event, size, error
    ):
        category = ProposalCategoryFactory(event=event)
        sessions = [
            {
                "source_row_id": f"row-{index}",
                "title": f"Row {index}",
                "category_id": category.pk,
            }
            for index in range(size)
        ]

        response = call_org_tool(
            client, org_token, "create_sessions", {"sessions": sessions}
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert result["content"][0]["text"] == f"Invalid arguments: sessions: {error}"
        assert not Session.objects.filter(event=event).exists()

    def test_create_sessions_fails_only_the_row_with_min_age_above_the_limit(
        self, client, org_token, event
    ):
        category = ProposalCategoryFactory(event=event)
        sessions = [
            {
                "source_row_id": "row-good",
                "title": "Good row",
                "category_id": category.pk,
                "min_age": 80,
            },
            {
                "source_row_id": "row-bad",
                "title": "Bad row",
                "category_id": category.pk,
                "min_age": 81,
            },
        ]

        response = call_org_tool(
            client, org_token, "create_sessions", {"sessions": sessions}
        )

        created = json.loads(response.json()["result"]["content"][0]["text"])
        assert created["summary"] == {"total": 2, "succeeded": 1, "failed": 1}
        assert created["results"][1] == {
            "index": 1,
            "source_row_id": "row-bad",
            "status": "failed",
            "error": "min_age must be between 0 and 80",
        }
        assert list(
            Session.objects.filter(event=event).values_list("title", "min_age")
        ) == [("Good row", 80)]

    @pytest.mark.parametrize(("size", "error"), BATCH_SIZE_ERRORS)
    def test_assign_sessions_rejects_batch_out_of_bounds(
        self, client, org_token, event, size, error
    ):
        session = SessionFactory(event=event, category=None, status="accepted")
        space = SpaceFactory(event=event, parent=None)
        # NOTE: one placeable session is enough to prove nothing was written;
        # the rest only pad the batch with ids that would fail on their own.
        missing_start = session.pk + 1
        session_ids = [session.pk, *range(missing_start, missing_start + size)][:size]
        assignments = [
            {
                "session_id": session_id,
                "space_id": space.pk,
                "start_time": (event.start_time + timedelta(hours=1)).isoformat(),
                "end_time": (event.start_time + timedelta(hours=2)).isoformat(),
            }
            for session_id in session_ids
        ]

        response = call_org_tool(
            client, org_token, "assign_sessions", {"assignments": assignments}
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert (
            result["content"][0]["text"] == f"Invalid arguments: assignments: {error}"
        )
        assert not AgendaItem.objects.filter(session=session).exists()


class TestOrganizerProgrammeTools:
    def test_created_proposal_category_is_listed(
        self, client, org_token, event, programme
    ):
        categories = call_org_json(
            client, org_token, "list_proposal_categories", {"event_id": event.pk}
        )

        assert [item["pk"] for item in categories] == [programme["category"]["pk"]]

    def test_created_time_slot_is_listed(self, client, org_token, event):
        slot_start = event.start_time + timedelta(hours=2)

        call_org_tool(
            client,
            org_token,
            "create_time_slot",
            {
                "start_time": slot_start.isoformat(),
                "end_time": (slot_start + timedelta(hours=2)).isoformat(),
            },
        )

        slots = call_org_json(
            client, org_token, "list_time_slots", {"event_id": event.pk}
        )
        assert len(slots) == 1

    def test_list_spaces_returns_assignable_leaves(
        self, client, org_token, event, programme
    ):
        spaces = call_org_json(client, org_token, "list_spaces", {"event_id": event.pk})

        assert spaces == [{
            "pk": programme["room"]["pk"],
            "name": "Aula A",
            "path": "Venue > Aula A",
            "capacity": None,
            "parent_id": programme["venue"]["pk"],
        }]

    def test_list_spaces_include_internal_returns_the_whole_tree(
        self, client, org_token, event, programme
    ):
        spaces = call_org_json(
            client,
            org_token,
            "list_spaces",
            {"event_id": event.pk, "include_internal": True},
        )

        assert spaces == [
            {
                "pk": programme["venue"]["pk"],
                "name": "Venue",
                "path": "Venue",
                "capacity": None,
                "parent_id": None,
            },
            {
                "pk": programme["room"]["pk"],
                "name": "Aula A",
                "path": "Venue > Aula A",
                "capacity": None,
                "parent_id": programme["venue"]["pk"],
            },
        ]

    def test_list_tracks_reports_its_own_space_ids(
        self, client, org_token, event, programme
    ):
        tracks = call_org_json(client, org_token, "list_tracks", {"event_id": event.pk})

        assert tracks[0] == {
            "pk": programme["track"]["pk"],
            "name": "Main",
            "slug": "main",
            "is_public": True,
            "space_names": ["Aula A"],
            "space_ids": [programme["room"]["pk"]],
            "manager_names": [],
        }

    def test_list_tracks_reports_each_tracks_own_spaces(
        self, client, org_token, event, programme
    ):
        other_room = call_org_json(
            client,
            org_token,
            "create_space",
            {"name": "Aula B", "parent_id": programme["venue"]["pk"]},
        )
        side = call_org_json(
            client,
            org_token,
            "create_track",
            {"name": "Side", "space_ids": [other_room["pk"]]},
        )

        tracks = call_org_json(client, org_token, "list_tracks", {"event_id": event.pk})

        space_ids = {track["pk"]: track["space_ids"] for track in tracks}
        assert space_ids[programme["track"]["pk"]] == [programme["room"]["pk"]]
        assert space_ids[side["pk"]] == [other_room["pk"]]

    def test_create_track_returns_the_track_already_holding_the_name(
        self, client, org_token, event, programme
    ):
        other_room = call_org_json(
            client,
            org_token,
            "create_space",
            {"name": "Aula B", "parent_id": programme["venue"]["pk"]},
        )

        again = call_org_json(
            client,
            org_token,
            "create_track",
            {"name": "main", "space_ids": [other_room["pk"]]},
        )

        # Same name, different case: one track, and its spaces stay as they are.
        assert again["pk"] == programme["track"]["pk"]
        tracks = call_org_json(client, org_token, "list_tracks", {"event_id": event.pk})
        assert [track["pk"] for track in tracks] == [programme["track"]["pk"]]
        assert tracks[0]["space_ids"] == [programme["room"]["pk"]]

    def test_find_or_create_facilitator_is_idempotent(
        self, client, org_token, event, programme
    ):
        found = call_org_json(
            client,
            org_token,
            "find_or_create_facilitator",
            {"display_name": "Jan Kowalski"},
        )

        assert found["pk"] == programme["facilitator"]["pk"]
        listed = call_org_json(
            client, org_token, "list_facilitators", {"event_id": event.pk}
        )
        assert [item["pk"] for item in listed] == [programme["facilitator"]["pk"]]

    def test_create_session_is_idempotent_by_source_row_id(
        self, client, org_token, event, programme
    ):
        session = call_org_json(
            client,
            org_token,
            "create_session",
            {
                "source_row_id": "bf25-row-1",
                "title": "Wprowadzenie",
                "category_id": programme["category"]["pk"],
                "facilitator_ids": [programme["facilitator"]["pk"]],
                "track_ids": [programme["track"]["pk"]],
            },
        )

        retry = call_org_json(
            client,
            org_token,
            "create_session",
            {
                "source_row_id": "bf25-row-1",
                "title": "Wprowadzenie",
                "category_id": programme["category"]["pk"],
            },
        )

        assert retry["pk"] == session["pk"]
        listed = call_org_json(
            client, org_token, "list_sessions", {"event_id": event.pk}
        )
        assert [item["pk"] for item in listed] == [session["pk"]]

    def test_create_session_defaults_facilitator_name_to_title(
        self, client, org_token, programme
    ):
        session = call_org_json(
            client,
            org_token,
            "create_session",
            {
                "source_row_id": "bf25-row-1",
                "title": "Wprowadzenie",
                "category_id": programme["category"]["pk"],
            },
        )

        assert session["facilitator_name"] == "Wprowadzenie"

    def test_create_session_keeps_explicit_blank_facilitator_name(
        self, client, org_token, programme
    ):
        session = call_org_json(
            client,
            org_token,
            "create_session",
            {
                "source_row_id": "bf25-row-1",
                "title": "Wprowadzenie",
                "category_id": programme["category"]["pk"],
                "facilitator_name": "",
            },
        )

        assert not session["facilitator_name"]

    def test_assign_session_places_it_in_a_space(
        self, client, org_token, event, programme
    ):
        assign_start = event.start_time + timedelta(hours=2, minutes=30)
        session = call_org_json(
            client,
            org_token,
            "create_session",
            {
                "source_row_id": "bf25-row-1",
                "title": "Wprowadzenie",
                "category_id": programme["category"]["pk"],
            },
        )

        assigned = call_org_json(
            client,
            org_token,
            "assign_session",
            {
                "session_id": session["pk"],
                "space_id": programme["room"]["pk"],
                "start_time": assign_start.isoformat(),
                "end_time": (assign_start + timedelta(hours=1)).isoformat(),
            },
        )

        assert assigned == {
            "session_id": session["pk"],
            "space_id": programme["room"]["pk"],
        }
        assert AgendaItem.objects.filter(session_id=session["pk"]).exists()

    def test_batch_creates_and_assigns_sessions_idempotently(
        self, client, org_token, event
    ):
        category = json.loads(
            tool_text(
                call_org_tool(
                    client,
                    org_token,
                    "create_proposal_category",
                    {"name": "Batch category"},
                )
            )
        )
        venue = SpaceFactory(event=event, parent=None, name="Batch venue")
        room = SpaceFactory(event=event, parent=venue, name="Batch room")
        sessions = [
            {
                "source_row_id": "batch-row-1",
                "title": "Batch one",
                "category_id": category["pk"],
            },
            {
                "source_row_id": "batch-row-2",
                "title": "Batch two",
                "category_id": category["pk"],
            },
        ]

        created = json.loads(
            tool_text(
                call_org_tool(
                    client, org_token, "create_sessions", {"sessions": sessions}
                )
            )
        )
        retried = json.loads(
            tool_text(
                call_org_tool(
                    client, org_token, "create_sessions", {"sessions": sessions}
                )
            )
        )

        assert created["summary"] == {"total": 2, "succeeded": 2, "failed": 0}
        session_ids = [item["session"]["pk"] for item in created["results"]]
        assert [item["session"]["pk"] for item in retried["results"]] == session_ids

        assignments = [
            {
                "session_id": session_ids[0],
                "space_id": room.pk,
                "start_time": (event.start_time + timedelta(hours=1)).isoformat(),
                "end_time": (event.start_time + timedelta(hours=2)).isoformat(),
            },
            {
                "session_id": session_ids[1],
                "space_id": room.pk,
                "start_time": (event.start_time + timedelta(hours=2)).isoformat(),
                "end_time": (event.start_time + timedelta(hours=3)).isoformat(),
            },
        ]

        assigned = json.loads(
            tool_text(
                call_org_tool(
                    client, org_token, "assign_sessions", {"assignments": assignments}
                )
            )
        )
        call_org_tool(
            client, org_token, "assign_sessions", {"assignments": assignments}
        )

        assert assigned["summary"] == {"total": 2, "succeeded": 2, "failed": 0}
        assert AgendaItem.objects.filter(session_id__in=session_ids).count() == len(
            session_ids
        )
        assert ScheduleChangeLog.objects.filter(
            session_id__in=session_ids
        ).count() == len(session_ids)

    def test_batch_session_failure_reports_each_item_and_keeps_successes(
        self, client, org_token, event
    ):
        category = json.loads(
            tool_text(
                call_org_tool(
                    client,
                    org_token,
                    "create_proposal_category",
                    {"name": "Mixed batch"},
                )
            )
        )

        response = call_org_tool(
            client,
            org_token,
            "create_sessions",
            {
                "sessions": [
                    {
                        "source_row_id": "mixed-ok",
                        "title": "Created row",
                        "category_id": category["pk"],
                    },
                    {
                        "source_row_id": "mixed-bad",
                        "title": "Rejected row",
                        "category_id": 999_999,
                    },
                ]
            },
        )

        result = response.json()["result"]
        batch = json.loads(result["content"][0]["text"])
        assert result["isError"] is True
        assert batch["summary"] == {"total": 2, "succeeded": 1, "failed": 1}
        assert [item["status"] for item in batch["results"]] == ["ok", "failed"]
        sessions = json.loads(
            tool_text(
                call_org_tool(
                    client, org_token, "list_sessions", {"event_id": event.pk}
                )
            )
        )
        assert [session["title"] for session in sessions] == ["Created row"]

    @pytest.mark.parametrize(
        "arguments", ({"name": "   "}, {"name": "Invalid capacity", "capacity": -1})
    )
    def test_create_space_reports_invalid_input(self, client, org_token, arguments):
        response = call_org_tool(client, org_token, "create_space", arguments)

        result = response.json()["result"]
        assert result["isError"] is True
        assert result["content"][0]["text"].startswith("Invalid arguments:")

    def test_create_space_reports_tree_validation_error(self, client, org_token, event):
        parent = SpaceFactory(event=event, parent=None, name="Scheduled room")
        AgendaItemFactory(space=parent)

        response = call_org_tool(
            client,
            org_token,
            "create_space",
            {"name": "Nested room", "parent_id": parent.pk},
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert result["content"][0]["text"] == (
            "A space holding a scheduled session cannot contain other spaces."
        )

    def test_create_track_rejects_foreign_space_without_side_effects(
        self, client, org_token, sphere, event
    ):
        sibling = EventFactory(sphere=sphere)
        foreign_space = SpaceFactory(event=sibling)

        response = call_org_tool(
            client,
            org_token,
            "create_track",
            {"name": "Foreign room track", "space_ids": [foreign_space.pk]},
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert (
            result["content"][0]["text"]
            == "space_ids must belong to this event and manager_ids to its sphere"
        )
        assert not Track.objects.filter(event=event, name="Foreign room track").exists()

    def test_create_space_rejects_foreign_parent(
        self, client, org_token, sphere, event
    ):
        sibling = EventFactory(sphere=sphere)
        foreign_parent = SpaceFactory(event=sibling, name="Sibling room")

        response = call_org_tool(
            client,
            org_token,
            "create_space",
            {"name": "Nested", "parent_id": foreign_parent.pk},
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert result["content"][0]["text"] == "Resource not found"

    def test_create_time_slot_rejects_reversed_range(self, client, org_token, event):
        start = event.start_time + timedelta(hours=4)
        end = event.start_time + timedelta(hours=2)

        response = call_org_tool(
            client,
            org_token,
            "create_time_slot",
            {"start_time": start.isoformat(), "end_time": end.isoformat()},
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert result["content"][0]["text"] == "start_not_before_end"


class TestOrganizerSphereSettingsTool:
    """What the sphere tool does beyond writing a field.

    Setting values and refusing an empty call are covered with the rest of
    `update_sphere_settings` below; these are the paths either side of the
    encounters-hiding confirmation.
    """

    def test_a_patch_keeps_what_it_was_not_given(self, client, org_token, sphere):
        # An omitted setting never reaches the UPDATE, so it cannot be
        # rewritten with the value this call happened to read.
        sphere.allow_facilitator_session_edit = False
        sphere.encounters_policy = EncountersPolicy.EVERYONE
        sphere.save()

        call_org_json(
            client,
            org_token,
            "update_sphere_settings",
            {"encounters_policy": "managers"},
        )

        sphere.refresh_from_db()
        assert sphere.allow_facilitator_session_edit is False
        assert sphere.encounters_policy == EncountersPolicy.MANAGERS

    def test_sets_the_sphere_visibility(self, client, org_token, sphere):
        call_org_json(
            client, org_token, "update_sphere_settings", {"visibility": "unlisted"}
        )

        sphere.refresh_from_db()
        assert sphere.visibility == SphereVisibility.UNLISTED

    def test_a_bare_confirmation_flag_is_not_an_update(self, client, org_token):
        # The flag answers a question about a write; on its own there is none.
        response = call_org_tool(
            client,
            org_token,
            "update_sphere_settings",
            {"confirmed_encounters_disable": True},
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert "at least one" in result["content"][0]["text"]

    def test_will_not_hide_existing_encounters_unasked(
        self, client, org_token, sphere, active_user
    ):
        sphere.encounters_policy = EncountersPolicy.EVERYONE
        sphere.save()
        EncounterFactory(sphere=sphere, creator=active_user)

        response = call_org_tool(
            client, org_token, "update_sphere_settings", {"encounters_policy": "none"}
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert "confirmed_encounters_disable" in result["content"][0]["text"]
        sphere.refresh_from_db()
        assert sphere.encounters_policy == EncountersPolicy.EVERYONE

    def test_hides_them_once_asked_twice(self, client, org_token, sphere, active_user):
        sphere.encounters_policy = EncountersPolicy.EVERYONE
        sphere.save()
        EncounterFactory(sphere=sphere, creator=active_user)

        call_org_json(
            client,
            org_token,
            "update_sphere_settings",
            {"encounters_policy": "none", "confirmed_encounters_disable": True},
        )

        sphere.refresh_from_db()
        assert sphere.encounters_policy == EncountersPolicy.NONE


class TestOrganizerEventSettingsTools:
    def test_update_event_changes_only_provided_fields(self, client, org_token, event):
        new_end = event.end_time + timedelta(hours=2)

        updated = call_org_json(
            client,
            org_token,
            "update_event",
            {"description": "Nowy opis", "end_time": new_end.isoformat()},
        )

        event.refresh_from_db()
        assert event.description == "Nowy opis"
        assert event.end_time == new_end
        assert updated["description"] == "Nowy opis"
        assert updated["name"] == event.name

    def test_update_event_clears_publication_time(self, client, org_token, event):
        assert event.publication_time is not None

        updated = call_org_json(
            client, org_token, "update_event", {"publication_time": None}
        )

        event.refresh_from_db()
        assert event.publication_time is None
        assert updated["publication_time"] is None

    def test_update_event_rejects_empty_update(self, client, org_token):
        response = call_org_tool(client, org_token, "update_event", {})

        result = response.json()["result"]
        assert result["isError"] is True
        assert result["content"][0]["text"] == "Provide at least one field to update"

    def test_update_event_rejects_naive_datetime(self, client, org_token):
        response = call_org_tool(
            client, org_token, "update_event", {"end_time": "2026-09-27T15:00:00"}
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert "timezone-aware" in result["content"][0]["text"]

    def test_update_event_sets_the_rest_of_the_settings(self, client, org_token, event):
        # The fields the tool grew: everything the settings page can change
        # apart from the two images, which have their own tool.
        updated = call_org_json(
            client,
            org_token,
            "update_event",
            {
                "name": "Bachanalia 2027",
                "address": "Wrocław, Rynek 1",
                "auto_confirm_sessions": True,
                "use_participants_label": True,
                "use_session_cover_placeholders": True,
                "allow_facilitator_session_edit": False,
            },
        )

        event.refresh_from_db()
        assert event.name == "Bachanalia 2027"
        assert event.address == "Wrocław, Rynek 1"
        assert event.auto_confirm_sessions is True
        assert event.use_participants_label is True
        assert event.use_session_cover_placeholders is True
        assert event.allow_facilitator_session_edit is False
        assert updated["name"] == "Bachanalia 2027"

    def test_update_event_moves_the_whole_schedule(self, client, org_token, event):
        # The setting half of the nullable fields, opposite the clear_* flags
        # below: moving an event keeps publication_time <= start_time <
        # end_time, which the table's own check constraint enforces.
        start = event.start_time + timedelta(days=30)
        window_opens = start - timedelta(days=20)

        updated = call_org_json(
            client,
            org_token,
            "update_event",
            {
                "start_time": start.isoformat(),
                "end_time": (start + timedelta(hours=8)).isoformat(),
                "publication_time": window_opens.isoformat(),
                "proposal_start_time": window_opens.isoformat(),
                "proposal_end_time": (start - timedelta(days=6)).isoformat(),
            },
        )

        event.refresh_from_db()
        assert event.start_time == start
        assert event.publication_time == window_opens
        assert event.proposal_start_time == window_opens
        assert event.proposal_end_time == start - timedelta(days=6)
        assert updated["start_time"] == start.isoformat().replace("+00:00", "Z")

    def test_update_event_can_hand_facilitator_editing_back_to_the_sphere(
        self, client, org_token, event
    ):
        # None is the stored "follow the sphere", so it needs a word of its
        # own — an omitted field means keep, not inherit.
        event.allow_facilitator_session_edit = False
        event.save(update_fields=["allow_facilitator_session_edit"])

        call_org_json(
            client, org_token, "update_event", {"allow_facilitator_session_edit": None}
        )

        event.refresh_from_db()
        assert event.allow_facilitator_session_edit is None

    def test_update_event_clears_the_proposal_window(self, client, org_token, event):
        assert event.proposal_start_time is not None

        call_org_json(
            client,
            org_token,
            "update_event",
            {"proposal_start_time": None, "proposal_end_time": None},
        )

        event.refresh_from_db()
        assert event.proposal_start_time is None
        assert event.proposal_end_time is None

    def test_update_event_clears_one_end_of_the_proposal_window(
        self, client, org_token, event
    ):
        # Half a window was inexpressible while one flag cleared both ends.
        call_org_json(client, org_token, "update_event", {"proposal_end_time": None})

        event.refresh_from_db()
        assert event.proposal_end_time is None
        assert event.proposal_start_time is not None

    def test_update_event_refuses_a_slug_the_url_router_cannot_match(
        self, client, org_token, event
    ):
        # <slug:slug> rejects spaces and non-ASCII, so accepting one here
        # would leave the event unreachable from both the panel and the site.
        response = call_org_tool(
            client, org_token, "update_event", {"slug": "Hello World! 💥"}
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert "letters, numbers, hyphens" in result["content"][0]["text"]
        event.refresh_from_db()
        assert event.slug != "Hello World! 💥"

    def test_update_event_refuses_dates_that_would_invert(
        self, client, org_token, event
    ):
        # The check constraint would raise deep in the ORM; the caller gets
        # the same sentence create_event gives instead.
        response = call_org_tool(
            client,
            org_token,
            "update_event",
            {"end_time": (event.start_time - timedelta(hours=1)).isoformat()},
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert result["content"][0]["text"] == "end_time must be after start_time"
        event.refresh_from_db()
        assert event.end_time > event.start_time

    def test_update_event_refuses_publishing_after_the_event_starts(
        self, client, org_token, event
    ):
        response = call_org_tool(
            client,
            org_token,
            "update_event",
            {"publication_time": (event.start_time + timedelta(days=1)).isoformat()},
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert (
            result["content"][0]["text"]
            == "publication_time must not be after start_time"
        )

    def test_update_event_refuses_a_slug_another_event_holds(
        self, client, org_token, event, sphere
    ):
        EventFactory(sphere=sphere, slug="taken")

        response = call_org_tool(client, org_token, "update_event", {"slug": "taken"})

        result = response.json()["result"]
        assert result["isError"] is True
        assert result["content"][0]["text"] == "Slug already taken: taken"
        event.refresh_from_db()
        assert event.slug != "taken"

    def test_set_event_cover_image(self, client, org_token, event):
        updated = call_org_json(
            client,
            org_token,
            "set_event_image",
            {
                "kind": "cover",
                "filename": "cover.png",
                "content_base64": PNG_1X1_BASE64,
            },
        )

        event.refresh_from_db()
        assert event.cover_image_original_name == "cover.png"
        assert event.cover_image.name
        assert updated["cover_image_original_name"] == "cover.png"

    def test_set_event_logo(self, client, org_token, event):
        updated = call_org_json(
            client,
            org_token,
            "set_event_image",
            {"kind": "logo", "filename": "logo.svg", "content_base64": SVG_BASE64},
        )

        event.refresh_from_db()
        assert event.logo_original_name == "logo.svg"
        assert event.logo.name
        assert updated["logo_original_name"] == "logo.svg"

    def test_set_event_cover_rejects_non_raster_content(self, client, org_token):
        garbage = base64.b64encode(b"definitely not an image").decode()

        response = call_org_tool(
            client,
            org_token,
            "set_event_image",
            {"kind": "cover", "filename": "x.png", "content_base64": garbage},
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert "Unsupported image format" in result["content"][0]["text"]

    def test_set_event_cover_rejects_svg(self, client, org_token):
        response = call_org_tool(
            client,
            org_token,
            "set_event_image",
            {"kind": "cover", "filename": "x.svg", "content_base64": SVG_BASE64},
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert "Unsupported image format" in result["content"][0]["text"]

    @pytest.mark.parametrize("at_bottom", (True, False))
    def test_update_sphere_settings(self, client, org_token, sphere, *, at_bottom):
        sphere.event_cover_buttons_at_bottom = not at_bottom
        sphere.allow_facilitator_session_edit = at_bottom
        sphere.save(
            update_fields=[
                "event_cover_buttons_at_bottom",
                "allow_facilitator_session_edit",
            ]
        )

        updated = call_org_json(
            client,
            org_token,
            "update_sphere_settings",
            {
                "event_cover_buttons_at_bottom": at_bottom,
                "allow_facilitator_session_edit": not at_bottom,
                "encounters_policy": "managers",
            },
        )

        sphere.refresh_from_db()
        assert sphere.event_cover_buttons_at_bottom is at_bottom
        assert sphere.allow_facilitator_session_edit is not at_bottom
        assert sphere.encounters_policy == "managers"
        assert updated["event_cover_buttons_at_bottom"] is at_bottom
        assert updated["allow_facilitator_session_edit"] is not at_bottom
        assert updated["encounters_policy"] == "managers"

    @pytest.mark.parametrize(
        ("arguments", "message"),
        (
            ({}, "Provide at least one sphere setting to update"),
            (
                {"event_cover_buttons_at_bottom": None},
                "Omit unchanged settings instead of passing null",
            ),
        ),
    )
    def test_update_sphere_settings_rejects_empty_values(
        self, client, org_token, *, arguments, message
    ):
        response = call_org_tool(client, org_token, "update_sphere_settings", arguments)

        result = response.json()["result"]
        assert result["isError"] is True
        assert message in result["content"][0]["text"]

    def test_set_sphere_logo_rejects_scripted_svg(self, client, org_token, sphere):
        scripted = base64.b64encode(
            b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
        ).decode()

        response = call_org_tool(
            client,
            org_token,
            "set_sphere_logo",
            {"filename": "evil.svg", "content_base64": scripted},
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert "Invalid or unsafe SVG" in result["content"][0]["text"]
        sphere.refresh_from_db()
        assert not sphere.logo.name

    def test_set_event_image_rejects_bad_base64(self, client, org_token):
        response = call_org_tool(
            client,
            org_token,
            "set_event_image",
            {"kind": "cover", "filename": "x.png", "content_base64": "@@not-base64@@"},
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert "not valid base64" in result["content"][0]["text"]

    def test_set_sphere_logo(self, client, org_token, sphere):
        updated = call_org_json(
            client,
            org_token,
            "set_sphere_logo",
            {"filename": "sphere.svg", "content_base64": SVG_BASE64},
        )

        sphere.refresh_from_db()
        assert sphere.logo_original_name == "sphere.svg"
        assert sphere.logo.name
        assert updated["logo_original_name"] == "sphere.svg"


class TestOrganizerPersonalDataFieldTools:
    def test_switches_a_text_field_to_discord(self, client, org_token, event):
        field = PersonalDataField.objects.create(
            event=event, name="Discord", question="Identyfikator discord", slug="dc"
        )

        listed = call_org_json(
            client, org_token, "list_personal_data_fields", {"event_id": event.pk}
        )
        updated = call_org_json(
            client,
            org_token,
            "set_personal_data_field_type",
            {"slug": listed[0]["slug"], "field_type": "discord"},
        )

        field.refresh_from_db()
        assert field.field_type == "discord"
        assert updated["field_type"] == "discord"

    def test_refuses_a_select_field(self, client, org_token, event):
        field = PersonalDataField.objects.create(
            event=event,
            name="Size",
            question="T-shirt",
            slug="size",
            field_type="select",
        )

        response = call_org_tool(
            client,
            org_token,
            "set_personal_data_field_type",
            {"slug": "size", "field_type": "discord"},
        )

        result = response.json()["result"]
        assert result["isError"] is True
        field.refresh_from_db()
        assert field.field_type == "select"

    def test_rejects_a_foreign_events_field(self, client, org_token, sphere):
        foreign = PersonalDataField.objects.create(
            event=EventFactory(sphere=sphere), name="Discord", question="Q", slug="dc"
        )

        response = call_org_tool(
            client,
            org_token,
            "set_personal_data_field_type",
            {"slug": "dc", "field_type": "discord"},
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert result["content"][0]["text"] == "Resource not found"
        foreign.refresh_from_db()
        assert foreign.field_type == "text"


class TestOrganizerUpdateSpaceTool:
    def test_renames_and_moves_under_new_parent(self, client, org_token, event):
        building = SpaceFactory(event=event, name="A-20")
        room = SpaceFactory(event=event, name="Konkursowa 2 (sala 118 w A-20)")

        updated = call_org_json(
            client,
            org_token,
            "update_space",
            {"pk": room.pk, "name": "Konkursowa 2 (s. 118)", "parent_id": building.pk},
        )

        room.refresh_from_db()
        assert room.name == "Konkursowa 2 (s. 118)"
        assert room.parent_id == building.pk
        assert updated["name"] == "Konkursowa 2 (s. 118)"
        assert updated["parent_id"] == building.pk

    def test_moves_to_root_and_keeps_name(self, client, org_token, event):
        parent = SpaceFactory(event=event, name="Venue")
        room = SpaceFactory(event=event, name="Palmiarnia", parent=parent)

        updated = call_org_json(
            client, org_token, "update_space", {"pk": room.pk, "parent_id": "root"}
        )

        room.refresh_from_db()
        assert room.parent_id is None
        assert room.name == "Palmiarnia"
        assert updated["parent_id"] is None

    def test_rejects_foreign_space(self, client, org_token, sphere):
        foreign = SpaceFactory(event=EventFactory(sphere=sphere), name="Elsewhere")

        response = call_org_tool(
            client, org_token, "update_space", {"pk": foreign.pk, "name": "Hacked"}
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert result["content"][0]["text"] == "Resource not found"
        foreign.refresh_from_db()
        assert foreign.name == "Elsewhere"

    def test_rejects_foreign_parent(self, client, org_token, sphere, event):
        room = SpaceFactory(event=event, name="Room")
        foreign_parent = SpaceFactory(event=EventFactory(sphere=sphere), name="Far")

        response = call_org_tool(
            client,
            org_token,
            "update_space",
            {"pk": room.pk, "parent_id": foreign_parent.pk},
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert result["content"][0]["text"] == "Resource not found"
        room.refresh_from_db()
        assert room.parent_id is None


class TestOrganizerUpdateSessionTool:
    def test_sets_the_host_line(self, client, org_token, event):
        session = SessionFactory(
            category=ProposalCategoryFactory(event=event),
            status="accepted",
            facilitator_name="Wprowadzenie",
        )

        updated = call_org_json(
            client,
            org_token,
            "update_session",
            {"pk": session.pk, "facilitator_name": "Jan Kowalski, Anna Nowak"},
        )

        session.refresh_from_db()
        assert session.facilitator_name == "Jan Kowalski, Anna Nowak"
        assert updated["pk"] == session.pk
        assert updated["facilitator_name"] == "Jan Kowalski, Anna Nowak"

    def test_empty_string_clears_the_host_line(self, client, org_token, event):
        session = SessionFactory(
            category=ProposalCategoryFactory(event=event),
            status="accepted",
            facilitator_name="Jan Kowalski",
        )

        updated = call_org_json(
            client,
            org_token,
            "update_session",
            {"pk": session.pk, "facilitator_name": ""},
        )

        session.refresh_from_db()
        assert not session.facilitator_name
        assert not updated["facilitator_name"]

    def test_rejects_foreign_session(self, client, org_token, sphere):
        foreign = SessionFactory(
            category=ProposalCategoryFactory(event=EventFactory(sphere=sphere)),
            status="accepted",
            facilitator_name="Elsewhere",
        )

        response = call_org_tool(
            client,
            org_token,
            "update_session",
            {"pk": foreign.pk, "facilitator_name": "Hacked"},
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert result["content"][0]["text"] == "Resource not found"
        foreign.refresh_from_db()
        assert foreign.facilitator_name == "Elsewhere"


@pytest.mark.django_db
class TestOrganizerMaps:
    @staticmethod
    def _create(client, org_token, name="Site plan", pages=1):
        return call_org_json(
            client,
            org_token,
            "create_map",
            {
                "name": name,
                "pages": [
                    {"filename": f"plan-{index}.png", "content_base64": PNG_1X1_BASE64}
                    for index in range(pages)
                ],
            },
        )

    def test_create_map_stores_every_page_in_order(self, client, org_token, event):
        created = self._create(client, org_token, pages=2)

        event_map = EventMap.objects.get()
        assert event_map.event_id == event.pk
        assert event_map.name == "Site plan"
        assert (
            [page.image_original_name for page in event_map.pages.all()]
            == ["plan-0.png", "plan-1.png"]
        )
        assert (
            [page["image_original_name"] for page in created["pages"]]
            == ["plan-0.png", "plan-1.png"]
        )

    def test_list_maps_reports_pages_and_spaces(self, client, org_token, event):
        room = SpaceFactory(event=event, name="Room 1")
        created = self._create(client, org_token)
        call_org_json(
            client,
            org_token,
            "set_map_spaces",
            {"map_id": created["pk"], "space_ids": [room.pk]},
        )

        listed = call_org_json(client, org_token, "list_maps", {"event_id": event.pk})

        assert (
            [(one["name"], one["space_pks"]) for one in listed]
            == [("Site plan", [room.pk])]
        )

    def test_update_map_renames_without_touching_pages(self, client, org_token):
        created = self._create(client, org_token)
        stored = [page.image.name for page in EventMap.objects.get().pages.all()]

        updated = call_org_json(
            client,
            org_token,
            "update_map",
            {"map_id": created["pk"], "name": "Level 0"},
        )

        assert updated["name"] == "Level 0"
        assert [
            page.image.name for page in EventMap.objects.get().pages.all()
        ] == stored

    def test_set_map_spaces_rejects_a_space_of_another_event(
        self, client, org_token, sphere
    ):
        created = self._create(client, org_token)
        foreign = SpaceFactory(event=EventFactory(sphere=sphere))

        response = call_org_tool(
            client,
            org_token,
            "set_map_spaces",
            {"map_id": created["pk"], "space_ids": [foreign.pk]},
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert not EventMap.objects.get().spaces.exists()

    def test_write_tools_refuse_a_map_of_another_event(self, client, org_token, sphere):
        foreign = EventMap.objects.create(
            event=EventFactory(sphere=sphere), name="Away"
        )

        response = call_org_tool(
            client, org_token, "delete_map", {"map_id": foreign.pk}
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert EventMap.objects.filter(pk=foreign.pk).exists()

    def test_delete_map_removes_it(self, client, org_token):
        created = self._create(client, org_token)

        call_org_json(client, org_token, "delete_map", {"map_id": created["pk"]})

        assert not EventMap.objects.exists()

    def test_create_map_rejects_content_that_is_not_an_image(self, client, org_token):
        garbage = base64.b64encode(b"definitely not an image").decode()

        response = call_org_tool(
            client,
            org_token,
            "create_map",
            {
                "name": "Site plan",
                "pages": [{"filename": "x.png", "content_base64": garbage}],
            },
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert "Unsupported image format" in result["content"][0]["text"]
        assert not EventMap.objects.exists()
