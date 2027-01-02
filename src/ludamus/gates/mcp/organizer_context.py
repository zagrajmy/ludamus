from __future__ import annotations

from dataclasses import replace
from typing import TYPE_CHECKING

from pydantic import BaseModel, Field, create_model

from ludamus.gates.mcp.registry import (
    ToolError,
    ToolProtocol,
    json_schema,
    validate_arguments,
)
from ludamus.pacts.event import EventDTO
from ludamus.pacts.mcp import ToolScope

if TYPE_CHECKING:
    from ludamus.gates.mcp.registry import JsonDict, OrganizerToolProtocol
    from ludamus.pacts.mcp import ActorContext
    from ludamus.pacts.services import ServicesProtocol


def actor_sphere(actor: ActorContext) -> int:
    if actor.sphere_id is None:
        raise ToolError("Organizer token has no sphere")
    return actor.sphere_id


def token_event(*, services: ServicesProtocol, actor: ActorContext) -> EventDTO:
    if actor.event_id is None:
        raise ToolError("Organizer token has no event")
    return services.events.require_in_sphere(
        sphere_id=actor_sphere(actor), event_id=actor.event_id
    )


def require_event(
    *, services: ServicesProtocol, actor: ActorContext, event_id: int
) -> EventDTO:
    return services.events.require_in_sphere(
        sphere_id=actor_sphere(actor), event_id=event_id
    )


def event_json(
    *, services: ServicesProtocol, actor: ActorContext, event: EventDTO
) -> str:
    """Dump the event as a tool returns it, with whether its chat is on in the end.

    `parley_enabled` is the event's own choice, null when it follows the
    sphere; `parley_enabled_effective` is what that comes to.
    """
    on = services.sphere_panel.event_chat_on(sphere_id=actor_sphere(actor), event=event)
    view = _EventView.model_validate(event, from_attributes=True)
    effective: dict[str, bool] = {"parley_enabled_effective": on}
    return view.model_copy(update=effective).model_dump_json(indent=2)


class _EventView(EventDTO):
    parley_enabled_effective: bool = False


class _SphereTarget(BaseModel):
    sphere_id: int = Field(description="Sphere primary key (see list_spheres)")


class _EventTarget(_SphereTarget):
    event_id: int = Field(
        description="Primary key of the event this call acts on (see get_event)"
    )


class _SelectedEvent(BaseModel):
    event_id: int = Field(
        strict=True, gt=0, description="Event primary key (see list_events / get_event)"
    )


class TargetedOrganizerTool(ToolProtocol):
    """Supply the target fields missing from the grant as tool arguments.

    Only maintainers choose the sphere. The underlying organizer tool still
    resolves the event within that sphere through token_event or require_event.
    """

    def __init__(self, tool: OrganizerToolProtocol, *, scope: ToolScope) -> None:
        self._tool = tool
        self.scope = scope
        self.name = tool.name
        self.description = tool.description
        self._target: type[BaseModel]
        self._input_model: type[BaseModel]
        if scope == ToolScope.MAINTAINER:
            prefix = "Maintainer"
            self._target = _EventTarget if tool.needs_event else _SphereTarget
        else:
            prefix = "Sphere"
            self._target = _SelectedEvent
        if clash := self._target.model_fields.keys() & tool.input_model.model_fields:
            message = f"{tool.name} already takes {', '.join(sorted(clash))}"
            raise ValueError(message)
        # Built once so tools/list and validation see a single model: errors
        # in the sphere/event and in the tool's own fields come back together.
        self._input_model = create_model(
            f"{prefix}{type(tool).__name__}Input",
            __base__=(tool.input_model, self._target),
        )

    def input_schema(self) -> JsonDict:
        return json_schema(self._input_model)

    def audit_arguments(self, arguments: JsonDict) -> JsonDict:
        target: JsonDict = {
            name: arguments[name]
            for name in ("sphere_id", "event_id")
            if name in arguments
        }
        return {**target, **self._tool.audit_arguments(arguments)}

    def run(
        self, *, services: ServicesProtocol, actor: ActorContext, arguments: JsonDict
    ) -> str:
        target = validate_arguments(self._input_model, arguments)
        return self._tool.run(
            services=services,
            actor=replace(
                actor,
                sphere_id=(
                    target.sphere_id
                    if isinstance(target, _SphereTarget)
                    else actor_sphere(actor)
                ),
                event_id=(
                    target.event_id
                    if isinstance(target, (_EventTarget, _SelectedEvent))
                    else None
                ),
            ),
            arguments={
                name: value
                for name, value in arguments.items()
                if name not in self._target.model_fields
            },
        )
