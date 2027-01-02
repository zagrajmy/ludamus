import pytest

from ludamus.mills.external_tools import ExternalToolService
from ludamus.pacts.errors import NotFoundError


class ToolsBySlug:
    def __init__(self, **tools):
        self._tools = tools

    def read_active(self, slug):
        if slug not in self._tools:
            raise NotFoundError
        return self._tools[slug]


class TestExternalToolService:
    def test_read_active_returns_the_tool_with_the_slug_asked(self):
        tool = object()
        service = ExternalToolService(ToolsBySlug(dice=tool))

        assert service.read_active("dice") is tool

    def test_read_active_lets_an_unknown_tool_surface_as_not_found(self):
        service = ExternalToolService(ToolsBySlug())

        with pytest.raises(NotFoundError):
            service.read_active("missing")
