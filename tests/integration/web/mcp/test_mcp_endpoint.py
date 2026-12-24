import json
import logging
from http import HTTPStatus

import pytest
from django.core import signing
from freezegun import freeze_time

from ludamus.gates.mcp.protocol import PARSE_ERROR
from ludamus.gates.mcp.tools import build_registry
from ludamus.gates.web.django.mcp.tokens import SIGNING_SALT, mint_token
from ludamus.links.db.django.models import Announcement, Event, Space
from ludamus.pacts.mcp import ToolScope
from tests.integration.conftest import EventFactory, SphereFactory, UserFactory
from tests.integration.utils import assert_response

URL = "/mcp/"
INVALID_SLUG_ERROR = (
    "Invalid arguments: slug: Value error, slug must contain only "
    "letters, numbers, hyphens, or underscores"
)


@pytest.fixture(name="superuser")
def superuser_fixture():
    return UserFactory(username="maintainer", is_superuser=True)


@pytest.fixture(name="token")
def token_fixture(superuser):
    return mint_token(superuser.pk)


def post_message(client, payload, *, token=None):
    extra = {"HTTP_AUTHORIZATION": f"Bearer {token}"} if token else {}
    return client.post(
        URL, data=json.dumps(payload), content_type="application/json", **extra
    )


def call_tool(client, token, name, arguments):
    return post_message(
        client,
        {
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {"name": name, "arguments": arguments},
        },
        token=token,
    )


def tool_text(response):
    result = response.json()["result"]
    assert result["isError"] is False, result
    return result["content"][0]["text"]


class TestAuthentication:
    def test_get_not_allowed(self, client):
        response = client.get(URL)

        assert_response(response, HTTPStatus.METHOD_NOT_ALLOWED)

    def test_missing_token(self, client):
        response = post_message(client, {"jsonrpc": "2.0", "id": 1, "method": "ping"})

        assert_response(
            response,
            HTTPStatus.UNAUTHORIZED,
            headers={
                "WWW-Authenticate": (
                    'Bearer resource_metadata="http://testserver/.well-known/'
                    'oauth-protected-resource/mcp/"'
                )
            },
            json={"error": "A valid maintainer Bearer token is required."},
        )

    def test_garbage_token(self, client):
        response = post_message(
            client,
            {"jsonrpc": "2.0", "id": 1, "method": "ping"},
            token="not-a-real-token",
        )

        assert_response(response, HTTPStatus.UNAUTHORIZED)

    def test_non_superuser_token(self, client, active_user):
        response = post_message(
            client,
            {"jsonrpc": "2.0", "id": 1, "method": "ping"},
            token=mint_token(active_user.pk),
        )

        assert_response(response, HTTPStatus.UNAUTHORIZED)

    def test_deactivated_superuser_token(self, client, superuser, token):
        superuser.is_active = False
        superuser.save()

        response = post_message(
            client, {"jsonrpc": "2.0", "id": 1, "method": "ping"}, token=token
        )

        assert_response(response, HTTPStatus.UNAUTHORIZED)

    def test_expired_token(self, client, superuser):
        with freeze_time("2020-01-01"):
            token = mint_token(superuser.pk)

        response = post_message(
            client, {"jsonrpc": "2.0", "id": 1, "method": "ping"}, token=token
        )

        assert_response(response, HTTPStatus.UNAUTHORIZED)

    def test_signed_non_dict_token(self, client):
        token = signing.dumps("not-a-payload-dict", salt=SIGNING_SALT)

        response = post_message(
            client, {"jsonrpc": "2.0", "id": 1, "method": "ping"}, token=token
        )

        assert_response(response, HTTPStatus.UNAUTHORIZED)

    def test_signed_non_int_user_id_token(self, client):
        token = signing.dumps({"user_id": "42"}, salt=SIGNING_SALT)

        response = post_message(
            client, {"jsonrpc": "2.0", "id": 1, "method": "ping"}, token=token
        )

        assert_response(response, HTTPStatus.UNAUTHORIZED)


class TestProtocol:
    def test_initialize(self, client, token):
        response = post_message(
            client,
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": "2025-06-18",
                    "capabilities": {},
                    "clientInfo": {"name": "test", "version": "0"},
                },
            },
            token=token,
        )

        assert_response(response, HTTPStatus.OK)
        assert response.json() == {
            "jsonrpc": "2.0",
            "id": 1,
            "result": {
                "protocolVersion": "2025-06-18",
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": {
                    "name": "ludamus",
                    "title": "Zagrajmy",
                    "version": "0.1.0",
                },
            },
        }

    def test_initialize_unknown_version_falls_back(self, client, token):
        response = post_message(
            client,
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {"protocolVersion": "1999-01-01"},
            },
            token=token,
        )

        assert response.json()["result"]["protocolVersion"] == "2025-06-18"

    def test_initialized_notification_is_accepted(self, client, token):
        response = post_message(
            client,
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            token=token,
        )

        assert_response(response, HTTPStatus.ACCEPTED)
        assert response.content == b""

    def test_ping(self, client, token):
        response = post_message(
            client, {"jsonrpc": "2.0", "id": 7, "method": "ping"}, token=token
        )

        assert_response(
            response, HTTPStatus.OK, json={"jsonrpc": "2.0", "id": 7, "result": {}}
        )

    def test_tools_list(self, client, token):
        response = post_message(
            client, {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}, token=token
        )

        tools = {tool["name"]: tool for tool in response.json()["result"]["tools"]}
        organizer_names = [
            tool["name"] for tool in build_registry(ToolScope.ORGANIZER).describe()
        ]
        assert list(tools) == [
            "list_spheres",
            "create_announcement",
            "update_announcement",
            "delete_announcement",
            *organizer_names,
        ]
        assert tools["get_sphere"]["inputSchema"]["required"] == ["sphere_id"]
        assert tools["create_space"]["inputSchema"]["required"] == [
            "sphere_id",
            "event_id",
            "name",
        ]

    def test_unknown_method(self, client, token):
        response = post_message(
            client, {"jsonrpc": "2.0", "id": 1, "method": "resources/list"}, token=token
        )

        assert response.json()["error"] == {
            "code": -32601,
            "message": "Method not found: resources/list",
        }

    def test_missing_method(self, client, token):
        response = post_message(client, {"jsonrpc": "2.0", "id": 1}, token=token)

        assert response.json()["error"] == {
            "code": -32600,
            "message": "Invalid request",
        }

    def test_invalid_json(self, client, token):
        response = client.post(
            URL,
            data="{not json",
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {token}",
        )

        assert_response(response, HTTPStatus.BAD_REQUEST)
        assert response.json()["error"]["code"] == PARSE_ERROR

    def test_non_object_message(self, client, token):
        response = post_message(client, [1, 2, 3], token=token)

        assert_response(response, HTTPStatus.BAD_REQUEST)
        assert response.json()["error"]["code"] == PARSE_ERROR


class TestTools:
    def test_missing_tool_name(self, client, token):
        response = post_message(
            client,
            {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {}},
            token=token,
        )

        assert response.json()["error"] == {
            "code": -32602,
            "message": "Invalid tool call params",
        }

    def test_non_dict_arguments(self, client, token):
        response = post_message(
            client,
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {"name": "list_spheres", "arguments": "nope"},
            },
            token=token,
        )

        assert response.json()["error"] == {
            "code": -32602,
            "message": "Invalid tool call params",
        }

    def test_unknown_tool(self, client, token):
        response = call_tool(client, token, "drop_database", {})

        assert response.json()["error"] == {
            "code": -32602,
            "message": "Unknown tool: drop_database",
        }

    def test_falsy_non_dict_arguments_are_invalid(self, client, token):
        response = post_message(
            client,
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {"name": "list_spheres", "arguments": []},
            },
            token=token,
        )

        assert response.json()["error"] == {
            "code": -32602,
            "message": "Invalid tool call params",
        }

    def test_invalid_arguments(self, client, token):
        response = call_tool(client, token, "get_sphere", {})

        result = response.json()["result"]
        assert result["isError"] is True
        assert "Invalid arguments" in result["content"][0]["text"]

    def test_list_spheres(self, client, token, sphere):
        response = call_tool(client, token, "list_spheres", {})

        assert json.loads(tool_text(response)) == [
            {"pk": sphere.pk, "name": sphere.name, "domain": "testserver"}
        ]

    def test_get_sphere(self, client, token, sphere):
        response = call_tool(client, token, "get_sphere", {"sphere_id": sphere.pk})

        assert json.loads(tool_text(response))["pk"] == sphere.pk

    def test_list_events(self, client, token, sphere):
        event = EventFactory(sphere=sphere, name="Konwent Testowy")

        response = call_tool(client, token, "list_events", {"sphere_id": sphere.pk})

        events = json.loads(tool_text(response))
        assert [item["slug"] for item in events] == [event.slug]

    def test_get_event(self, client, token, sphere):
        event = EventFactory(sphere=sphere)

        response = call_tool(
            client, token, "get_event", {"sphere_id": sphere.pk, "slug": event.slug}
        )

        assert json.loads(tool_text(response))["pk"] == event.pk

    def test_get_event_not_found(self, client, token, sphere):
        response = call_tool(
            client, token, "get_event", {"sphere_id": sphere.pk, "slug": "nope"}
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert result["content"][0]["text"] == "Resource not found"

    def test_create_event(self, client, token, sphere):
        create = call_tool(
            client,
            token,
            "create_event",
            {
                "sphere_id": sphere.pk,
                "name": "Bachanalia Fantastyczne 2026",
                "slug": "bachanalia-2026",
                "description": "Programme seed dry-run",
                "start_time": "2026-09-25T10:00:00+02:00",
                "end_time": "2026-09-27T18:00:00+02:00",
                "publication_time": "2026-01-01T00:00:00+02:00",
                "auto_confirm_sessions": True,
            },
        )
        created = json.loads(tool_text(create))
        assert created["slug"] == "bachanalia-2026"
        assert created["auto_confirm_sessions"] is True

        get = call_tool(
            client,
            token,
            "get_event",
            {"sphere_id": sphere.pk, "slug": "bachanalia-2026"},
        )
        assert json.loads(tool_text(get))["pk"] == created["pk"]
        assert Space.objects.filter(event_id=created["pk"]).count() == 1

    def test_create_event_rejects_reversed_dates(self, client, token, sphere):
        response = call_tool(
            client,
            token,
            "create_event",
            {
                "sphere_id": sphere.pk,
                "name": "Bad dates",
                "slug": "bad-dates",
                "description": "",
                "start_time": "2026-09-27T18:00:00+02:00",
                "end_time": "2026-09-25T10:00:00+02:00",
                "publication_time": "2026-01-01T00:00:00+02:00",
            },
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert result["content"][0]["text"] == "end_time must be after start_time"

    @pytest.mark.parametrize(
        ("overrides", "message"),
        (
            ({"slug": "not a slug"}, INVALID_SLUG_ERROR),
            ({"slug": "   "}, INVALID_SLUG_ERROR),
            (
                {"start_time": "2026-09-25T10:00:00"},
                "Invalid arguments: start_time: Value error, must be timezone-aware",
            ),
        ),
    )
    def test_create_event_rejects_invalid_input(
        self, client, token, sphere, overrides, message
    ):
        response = call_tool(
            client,
            token,
            "create_event",
            {
                "sphere_id": sphere.pk,
                "name": "Bad input",
                "slug": "bad-input",
                "start_time": "2026-09-25T10:00:00+02:00",
                "end_time": "2026-09-27T18:00:00+02:00",
                **overrides,
            },
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert result["content"][0]["text"] == message
        assert not Event.objects.filter(name="Bad input").exists()

    def test_create_event_rejects_unknown_fields(self, client, token, sphere):
        response = call_tool(
            client,
            token,
            "create_event",
            {
                "sphere_id": sphere.pk,
                "name": "Unknown field",
                "slug": "unknown-field",
                "start_time": "2026-09-25T10:00:00+02:00",
                "end_time": "2026-09-27T18:00:00+02:00",
                "address": "Zgorzelec",
            },
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert result["content"][0]["text"] == (
            "Invalid arguments: address: Extra inputs are not permitted"
        )
        assert not Event.objects.filter(slug="unknown-field").exists()

    def test_create_event_rejects_publication_after_start(self, client, token, sphere):
        response = call_tool(
            client,
            token,
            "create_event",
            {
                "sphere_id": sphere.pk,
                "name": "Bad publication",
                "slug": "bad-publication",
                "start_time": "2026-09-25T10:00:00+02:00",
                "end_time": "2026-09-27T18:00:00+02:00",
                "publication_time": "2026-09-26T10:00:00+02:00",
            },
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert (
            result["content"][0]["text"]
            == "publication_time must not be after start_time"
        )

    def test_create_event_rejects_unknown_sphere(self, client, token):
        response = call_tool(
            client,
            token,
            "create_event",
            {
                "sphere_id": 999_999,
                "name": "Unknown sphere",
                "slug": "unknown-sphere",
                "start_time": "2026-09-25T10:00:00+02:00",
                "end_time": "2026-09-27T18:00:00+02:00",
            },
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert result["content"][0]["text"] == "Resource not found"

    def test_create_event_rejects_duplicate_slug(self, client, token, sphere):
        payload = {
            "sphere_id": sphere.pk,
            "name": "Bachanalia Fantastyczne 2026",
            "slug": "bachanalia-dup",
            "description": "",
            "start_time": "2026-09-25T10:00:00+02:00",
            "end_time": "2026-09-27T18:00:00+02:00",
            "publication_time": "2026-01-01T00:00:00+02:00",
        }
        first = call_tool(client, token, "create_event", payload)
        assert json.loads(tool_text(first))["slug"] == "bachanalia-dup"

        second = call_tool(client, token, "create_event", payload)

        result = second.json()["result"]
        assert result["isError"] is True
        assert result["content"][0]["text"] == "Slug already taken: bachanalia-dup"

    def test_announcement_crud(self, client, token, sphere):
        create = call_tool(
            client,
            token,
            "create_announcement",
            {
                "sphere_id": sphere.pk,
                "title": "Serwis w nocy",
                "content": "Zagrajmy będzie niedostępne od 2:00 do 3:00.",
            },
        )
        created = json.loads(tool_text(create))
        assert created["title"] == "Serwis w nocy"
        assert created["is_published"] is False

        update = call_tool(
            client,
            token,
            "update_announcement",
            {
                "sphere_id": sphere.pk,
                "announcement_id": created["pk"],
                "title": "Serwis w nocy",
                "content": "Przerwa przełożona na jutro.",
                "is_published": True,
            },
        )
        assert json.loads(tool_text(update))["is_published"] is True
        announcement = Announcement.objects.get(pk=created["pk"])
        assert announcement.content == "Przerwa przełożona na jutro."

        delete = call_tool(
            client,
            token,
            "delete_announcement",
            {"sphere_id": sphere.pk, "announcement_id": created["pk"]},
        )
        assert json.loads(tool_text(delete)) == {"deleted": created["pk"]}
        assert not Announcement.objects.filter(pk=created["pk"]).exists()

    def test_list_announcements_empty(self, client, token, sphere):
        response = call_tool(
            client, token, "list_announcements", {"sphere_id": sphere.pk}
        )

        assert json.loads(tool_text(response)) == []


AUDIT_LOGGER = "ludamus.gates.mcp.protocol"


def audit_records(caplog):
    return [record for record in caplog.records if record.name == AUDIT_LOGGER]


class TestAudit:
    def test_successful_call_is_logged(self, client, token, superuser, sphere, caplog):
        caplog.set_level(logging.INFO, logger=AUDIT_LOGGER)

        call_tool(client, token, "get_sphere", {"sphere_id": sphere.pk})

        records = audit_records(caplog)
        assert len(records) == 1
        assert records[0].args == (
            superuser.pk,
            "maintainer",
            None,
            None,
            "get_sphere",
            "ok",
            {"sphere_id": sphere.pk},
        )
        assert records[0].getMessage() == (
            f"mcp.tools_call user_id={superuser.pk} scope=maintainer "
            f"sphere_id=None event_id=None tool='get_sphere' outcome=ok "
            f"arguments={{'sphere_id': {sphere.pk}}}"
        )

    def test_unknown_tool_is_logged(self, client, token, superuser, caplog):
        caplog.set_level(logging.INFO, logger=AUDIT_LOGGER)

        call_tool(client, token, "drop_database", {"force": True})

        records = audit_records(caplog)
        assert len(records) == 1
        assert records[0].args == (
            superuser.pk,
            "maintainer",
            None,
            None,
            "drop_database",
            "unknown-tool",
            "[redacted]",
        )

    def test_invalid_arguments_are_logged_distinctly(
        self, client, token, superuser, caplog
    ):
        caplog.set_level(logging.INFO, logger=AUDIT_LOGGER)

        call_tool(client, token, "get_sphere", {})

        records = audit_records(caplog)
        assert len(records) == 1
        assert records[0].args == (
            superuser.pk,
            "maintainer",
            None,
            None,
            "get_sphere",
            "invalid-arguments",
            {},
        )

    def test_other_methods_are_not_logged(self, client, token, caplog):
        caplog.set_level(logging.INFO, logger=AUDIT_LOGGER)

        post_message(client, {"jsonrpc": "2.0", "id": 1, "method": "ping"}, token=token)

        assert audit_records(caplog) == []


class TestOrganizerToolsForMaintainers:
    def test_update_sphere_settings_takes_the_sphere_as_an_argument(
        self, client, token, sphere
    ):
        other = SphereFactory()

        updated = json.loads(
            tool_text(
                call_tool(
                    client,
                    token,
                    "update_sphere_settings",
                    {"sphere_id": sphere.pk, "visibility": "unlisted"},
                )
            )
        )

        sphere.refresh_from_db()
        other.refresh_from_db()
        assert sphere.visibility == "unlisted"
        assert other.visibility == "public"
        assert updated["visibility"] == "unlisted"

    def test_switches_a_sphere_s_chat_and_its_events_chats(self, client, token, sphere):
        sphere.parley_enabled = False
        sphere.save()
        event = EventFactory(sphere=sphere)
        sibling = EventFactory(sphere=sphere)

        def call(name, arguments):
            return json.loads(tool_text(call_tool(client, token, name, arguments)))

        def chat_of(target):
            shown = call("get_event", {"sphere_id": sphere.pk, "slug": target.slug})
            return shown["parley_enabled"], shown["parley_enabled_effective"]

        chat = {
            key: value
            for key, value in call("get_sphere", {"sphere_id": sphere.pk}).items()
            if key.startswith("parley_")
        }
        assert chat == {
            "parley_enabled": False,
            "parley_organizers_enabled": True,
            "parley_events_enabled": False,
        }
        assert chat_of(event) == (None, False)

        call(
            "update_sphere_settings",
            {
                "sphere_id": sphere.pk,
                "parley_enabled": True,
                "parley_events_enabled": True,
                "parley_organizers_enabled": False,
            },
        )
        assert (chat_of(event), chat_of(sibling)) == ((None, True), (None, True))

        updated = call(
            "update_event",
            {"sphere_id": sphere.pk, "event_id": event.pk, "parley_enabled": False},
        )
        assert (
            (updated["parley_enabled"], updated["parley_enabled_effective"])
            == (False, False)
        )
        assert chat_of(sibling) == (None, True)

        call(
            "update_event",
            {"sphere_id": sphere.pk, "event_id": event.pk, "parley_enabled": None},
        )
        sphere.refresh_from_db()
        event.refresh_from_db()
        assert (
            (sphere.parley_enabled, sphere.parley_organizers_enabled)
            == (True, False)
        )
        assert event.parley_enabled is None
        assert chat_of(event) == (None, True)

    def test_event_write_lands_in_the_named_event(self, client, token, sphere):
        event = EventFactory(sphere=sphere)
        sibling = EventFactory(sphere=sphere)

        space = json.loads(
            tool_text(
                call_tool(
                    client,
                    token,
                    "create_space",
                    {"sphere_id": sphere.pk, "event_id": event.pk, "name": "Aula"},
                )
            )
        )

        assert Space.objects.get(pk=space["pk"]).event_id == event.pk
        assert not Space.objects.filter(event=sibling).exists()

    def test_update_event_makes_it_unlisted(self, client, token, sphere):
        event = EventFactory(sphere=sphere, publication_time=None)

        updated = json.loads(
            tool_text(
                call_tool(
                    client,
                    token,
                    "update_event",
                    {
                        "sphere_id": sphere.pk,
                        "event_id": event.pk,
                        "visibility": "unlisted",
                    },
                )
            )
        )

        event.refresh_from_db()
        assert event.visibility == "unlisted"
        assert updated["visibility"] == "unlisted"

    def test_event_from_another_sphere_is_not_found(self, client, token, sphere):
        foreign = EventFactory(sphere=SphereFactory())

        response = call_tool(
            client,
            token,
            "create_space",
            {"sphere_id": sphere.pk, "event_id": foreign.pk, "name": "Aula"},
        )

        result = response.json()["result"]
        assert result["isError"] is True
        assert result["content"][0]["text"] == "Resource not found"
        assert not Space.objects.filter(name="Aula").exists()

    def test_missing_target_is_reported_with_the_tools_own_errors(
        self, client, token, sphere
    ):
        response = call_tool(client, token, "create_space", {"sphere_id": sphere.pk})

        result = response.json()["result"]
        assert result["isError"] is True
        assert result["content"][0]["text"] == (
            "Invalid arguments: event_id: Field required; name: Field required"
        )

    def test_batch_call_audit_names_the_target(
        self, client, token, superuser, sphere, caplog
    ):
        event = EventFactory(sphere=sphere)
        caplog.set_level(logging.INFO, logger=AUDIT_LOGGER)

        call_tool(
            client,
            token,
            "create_sessions",
            {"sphere_id": sphere.pk, "event_id": event.pk, "sessions": []},
        )

        records = audit_records(caplog)
        assert len(records) == 1
        assert records[0].args[6] == {
            "sphere_id": sphere.pk,
            "event_id": event.pk,
            "session_count": 0,
            "source_row_ids": [],
        }
