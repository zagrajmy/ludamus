"""Outside services forgetting one person, for staff account erasure."""

from __future__ import annotations

from http import HTTPStatus
from urllib.parse import quote

import requests
from pydantic import BaseModel, ValidationError

from ludamus.links.analytics.identity import distinct_id
from ludamus.pacts.erasure import ErasureFailure, ErasureOutcome, ExternalErasureError

_TIMEOUT_SECONDS = 15


class _Token(BaseModel):
    access_token: str


def _send(
    method: str,
    url: str,
    *,
    headers: dict[str, str] | None = None,
    json: dict[str, str | bool | list[str]] | None = None,
) -> requests.Response:
    try:
        return requests.request(
            method, url, headers=headers, json=json, timeout=_TIMEOUT_SECONDS
        )
    except requests.RequestException as error:
        raise ExternalErasureError(ErasureFailure.UNREACHABLE) from error


class NotInUse:
    """A service this deployment does not run, so it holds nobody's data."""

    @staticmethod
    def erase(_subject: int | str, /) -> ErasureOutcome:
        return ErasureOutcome.NOT_USED


class PostHogPersonEraser:
    def __init__(
        self, *, app_host: str, project_id: str, personal_api_key: str
    ) -> None:
        self._app_host = app_host.rstrip("/")
        self._project_id = project_id
        self._personal_api_key = personal_api_key

    def erase(self, user_id: int, /) -> ErasureOutcome:
        if not (self._project_id and self._personal_api_key):
            raise ExternalErasureError(ErasureFailure.NOT_CONFIGURED)
        # NOTE: PostHog accepts at once and deletes events in a later batch,
        # within days; the person is gone from lookups right away.
        response = _send(
            "POST",
            f"{self._app_host}/api/projects/{self._project_id}/persons/bulk_delete/",
            headers={"Authorization": f"Bearer {self._personal_api_key}"},
            json={
                "distinct_ids": [distinct_id(user_id)],
                "delete_events": True,
                "delete_recordings": True,
            },
        )
        if not response.ok:
            raise ExternalErasureError(ErasureFailure.REFUSED, response.status_code)
        return ErasureOutcome.ERASED


class Auth0UserEraser:
    """Deletes the Auth0 user through a machine-to-machine application.

    The sign-in application has no Management API grant, so erasure uses its
    own client with only the delete:users scope.
    """

    def __init__(self, *, domain: str, client_id: str, client_secret: str) -> None:
        self._origin = f"https://{domain}"
        self._client_id = client_id
        self._client_secret = client_secret

    def erase(self, sign_in_id: str, /) -> ErasureOutcome:
        if not (self._client_id and self._client_secret):
            raise ExternalErasureError(ErasureFailure.NOT_CONFIGURED)
        response = _send(
            "DELETE",
            f"{self._origin}/api/v2/users/{quote(sign_in_id, safe='')}",
            headers={"Authorization": f"Bearer {self._token()}"},
        )
        if not response.ok and response.status_code != HTTPStatus.NOT_FOUND:
            raise ExternalErasureError(ErasureFailure.REFUSED, response.status_code)
        return ErasureOutcome.ERASED

    def _token(self) -> str:
        response = _send(
            "POST",
            f"{self._origin}/oauth/token",
            json={
                "grant_type": "client_credentials",
                "client_id": self._client_id,
                "client_secret": self._client_secret,
                "audience": f"{self._origin}/api/v2/",
            },
        )
        if not response.ok:
            raise ExternalErasureError(ErasureFailure.REFUSED, response.status_code)
        try:
            return _Token.model_validate_json(response.content).access_token
        except ValidationError as error:
            raise ExternalErasureError(
                ErasureFailure.REFUSED, response.status_code
            ) from error
