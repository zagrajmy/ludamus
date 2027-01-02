import json
from http import HTTPStatus

import pytest
from django.core import signing

from ludamus.gates.web.django.mcp.tokens import (
    SIGNING_SALT,
    mint_organizer_token,
    mint_sphere_organizer_token,
    mint_token,
)
from ludamus.links.db.django.models import Announcement, Event, Space, SphereMembership
from ludamus.pacts.encounter import EncountersPolicy
from ludamus.pacts.mcp import ToolScope
from ludamus.pacts.sphere import SphereRole
from tests.integration.conftest import (
    EventFactory,
    SpaceFactory,
    SphereFactory,
    UserFactory,
)
from tests.integration.utils import assert_response
from tests.integration.web.mcp.organizer import (
    ORGANIZER_URL,
    call_org_json,
    call_org_tool,
    post_org,
)
from tests.integration.web.mcp.test_mcp_endpoint import post_message, tool_text

PING = {"jsonrpc": "2.0", "id": 1, "method": "ping"}
CREATE_EVENT = {
    "name": "Zgorzelecki Konwent Fantastyczny 2026",
    "slug": "zkf-2026",
    "start_time": "2026-10-16T16:00:00+02:00",
    "end_time": "2026-10-18T16:00:00+02:00",
}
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


def assert_tool_error(response, message):
    assert_response(
        response,
        HTTPStatus.OK,
        json={
            "jsonrpc": "2.0",
            "id": 1,
            "result": {"content": [{"type": "text", "text": message}], "isError": True},
        },
    )


def assert_extra_argument(response, field):
    assert_tool_error(
        response, f"Invalid arguments: {field}: Extra inputs are not permitted"
    )


class TestOrganizerAuthentication:
    def test_get_not_allowed(self, client):
        assert_response(client.get(ORGANIZER_URL), HTTPStatus.METHOD_NOT_ALLOWED)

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
        response = post_message(client, PING, token=org_token)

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

        assert_response(response, HTTPStatus.OK)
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

        assert_tool_error(response, "Invalid arguments: event_id: Field required")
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

        assert_tool_error(response, "Resource not found")
        assert Event.objects.get(pk=foreign.pk).name == foreign.name

    @pytest.mark.parametrize("event_id", (True, "1", None))
    def test_invalid_event_id(self, client, sphere_token, event, event_id):
        response = call_org_tool(
            client,
            sphere_token,
            "update_event",
            {"event_id": event_id, "name": "Wrong"},
        )

        assert_response(response, HTTPStatus.OK)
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

        assert_extra_argument(response, "sphere_id")
        assert not Space.objects.filter(event=event).exists()

    @pytest.mark.parametrize("target", ("sphere_id", "event_id"))
    def test_sphere_settings_refuse_target_arguments(
        self, client, sphere_token, sphere, target
    ):
        other = SphereFactory()
        response = call_org_tool(
            client,
            sphere_token,
            "update_sphere_settings",
            {target: other.pk, "encounters_policy": "none"},
        )

        assert_extra_argument(response, target)
        sphere.refresh_from_db()
        other.refresh_from_db()
        assert (
            sphere.encounters_policy
            == other.encounters_policy
            == EncountersPolicy.EVERYONE
        )


class TestEventOrganizerGrant:
    def test_legacy_token_cannot_target_another_event(
        self, client, org_token, sphere, event
    ):
        sibling = EventFactory(sphere=sphere)

        response = call_org_tool(
            client, org_token, "update_event", {"event_id": sibling.pk, "name": "Wrong"}
        )

        assert_extra_argument(response, "event_id")
        assert Event.objects.get(pk=event.pk).name == event.name
        assert Event.objects.get(pk=sibling.pk).name == sibling.name

    def test_list_events_ignores_unrelated_arguments(self, client, org_token, event):
        response = call_org_tool(client, org_token, "list_events", {"page_size": 10})

        assert_response(response, HTTPStatus.OK)
        events = json.loads(tool_text(response))
        assert [item["slug"] for item in events] == [event.slug]

    @pytest.mark.parametrize("target", ("sphere_id", "event_id"))
    def test_list_events_rejects_unexpected_targets(self, client, org_token, target):
        response = call_org_tool(client, org_token, "list_events", {target: 1})

        assert_extra_argument(response, target)

    def test_tools_list(self, client, org_token):
        response = post_org(
            client, {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}, token=org_token
        )

        assert_response(response, HTTPStatus.OK)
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
        room = SpaceFactory(event=sibling)

        response = call_org_tool(
            client, org_token, "list_spaces", {"event_id": sibling.pk}
        )

        assert_response(response, HTTPStatus.OK)
        assert [space["pk"] for space in json.loads(tool_text(response))] == [room.pk]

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

        assert_tool_error(response, "Resource not found")

    def test_create_event_writes_token_sphere(self, client, org_token, sphere):
        response = call_org_tool(client, org_token, "create_event", CREATE_EVENT)

        created = json.loads(tool_text(response))
        new_event = Event.objects.get(pk=created["pk"])
        assert new_event.sphere_id == sphere.pk
        assert new_event.slug == "zkf-2026"
        assert new_event.publication_time is None
        assert Space.objects.filter(event=new_event).count() == 1

    @pytest.mark.parametrize("field", ("sphere_id", "page_size"))
    def test_create_event_rejects_extra_arguments(self, client, org_token, field):
        response = call_org_tool(
            client, org_token, "create_event", CREATE_EVENT | {field: 10}
        )

        assert_extra_argument(response, field)
        assert not Event.objects.filter(slug="zkf-2026").exists()

    def test_create_event_rejects_slug_taken_in_sphere(
        self, client, org_token, sphere, event
    ):
        response = call_org_tool(
            client, org_token, "create_event", CREATE_EVENT | {"slug": event.slug}
        )

        assert_tool_error(response, f"Slug already taken: {event.slug}")
        assert Event.objects.filter(sphere=sphere).count() == 1

    def test_create_event_allows_slug_taken_in_another_sphere(
        self, client, org_token, sphere
    ):
        EventFactory(sphere=SphereFactory(), slug="zkf-2026")

        response = call_org_tool(client, org_token, "create_event", CREATE_EVENT)

        created = json.loads(tool_text(response))
        assert Event.objects.get(pk=created["pk"]).sphere_id == sphere.pk

    def test_maintainer_tools_are_unreachable(self, client, org_token):
        response = call_org_tool(client, org_token, "list_spheres", {})

        assert_response(response, HTTPStatus.OK)
        error = response.json()["error"]
        assert error == {"code": -32602, "message": "Unknown tool: list_spheres"}
