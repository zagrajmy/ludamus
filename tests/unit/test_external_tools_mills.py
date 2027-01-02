import pytest

from ludamus.mills.external_tools import ExternalToolService
from ludamus.pacts.errors import NotFoundError


class MissingToolRepository:
    @staticmethod
    def read_active(_slug):
        raise NotFoundError


class ToolsBySlug:
    def __init__(self, **tools):
        self._tools = tools

    def read_active(self, slug):
        return self._tools[slug]


class TestExternalToolService:
    def test_read_active_returns_the_tool_with_the_slug_asked(self):
        tool = object()
        service = ExternalToolService(ToolsBySlug(dice=tool))

        assert service.read_active("dice") is tool

    def test_read_active_lets_an_unknown_tool_surface_as_not_found(self):
        service = ExternalToolService(MissingToolRepository())

        with pytest.raises(NotFoundError):
            service.read_active("missing")
