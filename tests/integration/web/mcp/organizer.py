import json
from http import HTTPStatus

from tests.integration.utils import assert_response
from tests.integration.web.mcp.test_mcp_endpoint import tool_text

ORGANIZER_URL = "/mcp/organizer/"


def post_org(client, payload, *, token=None):
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    return client.post(
        ORGANIZER_URL, data=payload, content_type="application/json", headers=headers
    )


def call_org_tool(client, token, name, arguments):
    params = {"name": name, "arguments": arguments}
    return post_org(
        client,
        {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": params},
        token=token,
    )


def call_org_json(client, token, name, arguments):
    response = call_org_tool(client, token, name, arguments)
    assert_response(response, HTTPStatus.OK)
    return json.loads(tool_text(response))
