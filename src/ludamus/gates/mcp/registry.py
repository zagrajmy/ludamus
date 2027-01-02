"""MCP tool registry.

Tools are thin adapters over `ServicesProtocol`: validate a pydantic input,
call a service, return the resulting DTO(s) as JSON text. The registry is the
single source of truth for what an MCP client can see and call; transports
(the HTTP endpoint today) stay dumb.

Each registry describes and accepts the targets its grant leaves open.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import TYPE_CHECKING, ClassVar, Protocol

from pydantic import BaseModel, ValidationError

from ludamus.gates.mcp.organizer_context import (
    EventTarget,
    SelectedEvent,
    SphereTarget,
    target_model,
)
from ludamus.pacts.mcp import MaintainerGrant, OrganizerGrant, ToolScope

if TYPE_CHECKING:
    from collections.abc import Sequence

    from ludamus.gates.mcp.organizer_context import Target
    from ludamus.pacts.event import EventDTO
    from ludamus.pacts.mcp import ActorContext
    from ludamus.pacts.services import ServicesProtocol


type JsonDict = dict[str, object]


class ToolError(Exception):
    """Tool failure reported to the MCP client as an `isError` result."""


class InvalidArgumentsError(ToolError):
    """Arguments failed the tool's input-model validation."""


class UnknownToolError(Exception):
    pass


@dataclass(frozen=True, slots=True)
class ToolCall[InputT: BaseModel]:
    services: ServicesProtocol
    actor: ActorContext
    data: InputT
    target: Target | None

    @property
    def sphere_id(self) -> int:
        if not isinstance(self.actor, MaintainerGrant):
            return self.actor.sphere_id
        if isinstance(self.target, SphereTarget):
            return self.target.sphere_id
        raise ToolError("Missing sphere target")

    def read_event(self, event_id: int) -> EventDTO:
        return self.services.events.require_in_sphere(
            sphere_id=self.sphere_id, event_id=event_id
        )

    def selected_event(self) -> EventDTO:
        if isinstance(self.actor, OrganizerGrant):
            return self.read_event(self.actor.event_id)
        if isinstance(self.target, (EventTarget, SelectedEvent)):
            return self.read_event(self.target.event_id)
        raise ToolError("Missing event target")


def redact_keys(value: object, keys: frozenset[str]) -> object:
    if isinstance(value, dict):
        return {
            str(key): "[redacted]" if key in keys else redact_keys(item, keys)
            for key, item in value.items()
        }
    if isinstance(value, list):
        return [redact_keys(item, keys) for item in value]
    return value


def _validate[ModelT: BaseModel](
    *, model: type[ModelT], arguments: JsonDict, errors: list[str]
) -> ModelT | None:
    try:
        return model.model_validate(arguments)
    except ValidationError as error:
        # SAFETY: str(error) echoes client inputs, which can include personal data.
        errors.extend(
            f"{'.'.join(str(part) for part in item['loc']) or 'arguments'}: "
            f"{item['msg']}"
            for item in error.errors()
        )
        return None


class ToolProtocol(Protocol):
    name: str
    description: str
    scope: ToolScope

    def input_schema(self, grant: type[ActorContext]) -> JsonDict: ...
    def audit_arguments(self, arguments: JsonDict) -> JsonDict: ...
    def run(
        self, *, services: ServicesProtocol, actor: ActorContext, arguments: JsonDict
    ) -> str: ...


class Tool[InputT: BaseModel](ToolProtocol, ABC):
    input_model: type[InputT]
    # Argument keys carrying personal data, redacted before the audit line.
    audit_redacted_keys: frozenset[str] = frozenset()
    needs_event: ClassVar[bool] = False

    def _target(self, grant: type[ActorContext]) -> type[Target] | None:
        return target_model(grant=grant, scope=self.scope, needs_event=self.needs_event)

    def input_schema(self, grant: type[ActorContext]) -> JsonDict:
        schema = self.input_model.model_json_schema()
        if target := self._target(grant):
            fields = target.model_json_schema()
            schema["properties"] = {**fields["properties"], **schema["properties"]}
            schema["required"] = fields["required"] + schema.get("required", [])
            prefix = "Maintainer" if grant is MaintainerGrant else "Sphere"
            schema["title"] = f"{prefix}{type(self).__name__}Input"
        return schema

    def audit_arguments(self, arguments: JsonDict) -> JsonDict:
        keys = self.audit_redacted_keys
        return {
            name: "[redacted]" if name in keys else redact_keys(value, keys)
            for name, value in arguments.items()
        }

    def run(
        self, *, services: ServicesProtocol, actor: ActorContext, arguments: JsonDict
    ) -> str:
        errors: list[str] = []
        selected = None
        if target := self._target(type(actor)):
            selected = _validate(model=target, arguments=arguments, errors=errors)
            arguments = {
                key: value
                for key, value in arguments.items()
                if key not in target.model_fields
            }

        # SAFETY: never drop an attempted retarget, even when the tool ignores extras.
        unexpected = (
            arguments.keys() & {"sphere_id", "event_id"}
        ) - self.input_model.model_fields.keys()
        if self.scope == ToolScope.ORGANIZER and unexpected:
            details = "; ".join(
                f"{key}: Extra inputs are not permitted" for key in sorted(unexpected)
            )
            message = f"Invalid arguments: {details}"
            raise InvalidArgumentsError(message)
        data = _validate(model=self.input_model, arguments=arguments, errors=errors)
        if errors or data is None:
            message = "Invalid arguments: " + "; ".join(errors)
            raise InvalidArgumentsError(message)
        return self.handle(
            ToolCall(services=services, actor=actor, data=data, target=selected)
        )

    @staticmethod
    @abstractmethod
    def handle(call: ToolCall[InputT]) -> str: ...


class ToolRegistry:
    def __init__(
        self, grant: type[ActorContext], tools: Sequence[ToolProtocol]
    ) -> None:
        self._grant = grant
        self._tools = {tool.name: tool for tool in tools}
        if len(self._tools) < len(tools):
            # A second tool under one name would silently replace the first.
            names = [tool.name for tool in tools]
            duplicates = sorted({name for name in names if names.count(name) > 1})
            message = f"Duplicate MCP tool names: {', '.join(duplicates)}"
            raise ValueError(message)

    def describe(self) -> list[JsonDict]:
        return [
            {
                "name": tool.name,
                "description": tool.description,
                "inputSchema": tool.input_schema(self._grant),
            }
            for tool in self._tools.values()
        ]

    def audit_arguments(self, name: str, arguments: JsonDict) -> object:
        if (tool := self._tools.get(name)) is None:
            return "[redacted]"
        target: JsonDict = {
            key: arguments[key] for key in ("sphere_id", "event_id") if key in arguments
        }
        return {**target, **tool.audit_arguments(arguments)}

    def call(
        self,
        *,
        services: ServicesProtocol,
        actor: ActorContext,
        name: str,
        arguments: JsonDict,
    ) -> str:
        if not isinstance(actor, self._grant) or name not in self._tools:
            raise UnknownToolError(name)
        return self._tools[name].run(
            services=services, actor=actor, arguments=arguments
        )
