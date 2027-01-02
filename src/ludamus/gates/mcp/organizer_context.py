"""Which organizer targets a grant leaves for the caller to supply."""

from __future__ import annotations

from typing import TYPE_CHECKING

from pydantic import BaseModel, Field

from ludamus.pacts.event import EventDTO
from ludamus.pacts.mcp import MaintainerGrant, SphereOrganizerGrant, ToolScope

if TYPE_CHECKING:
    from ludamus.pacts.mcp import ActorContext
    from ludamus.pacts.services import ServicesProtocol


class SphereTarget(BaseModel):
    sphere_id: int = Field(description="Sphere primary key (see list_spheres)")


class EventTarget(SphereTarget):
    event_id: int = Field(
        description="Primary key of the event this call acts on (see get_event)"
    )


class SelectedEvent(BaseModel):
    event_id: int = Field(
        strict=True, gt=0, description="Event primary key (see list_events / get_event)"
    )


type Target = SphereTarget | EventTarget | SelectedEvent


def target_model(
    *, grant: type[ActorContext], scope: ToolScope, needs_event: bool
) -> type[Target] | None:
    if scope == ToolScope.MAINTAINER:
        return None
    if grant is MaintainerGrant:
        return EventTarget if needs_event else SphereTarget
    if grant is SphereOrganizerGrant and needs_event:
        return SelectedEvent
    return None


def event_json(services: ServicesProtocol, event: EventDTO) -> str:
    on = services.sphere_panel.event_chat_on(sphere_id=event.sphere_id, event=event)
    view = _EventView.model_validate(event, from_attributes=True)
    effective: dict[str, bool] = {"parley_enabled_effective": on}
    return view.model_copy(update=effective).model_dump_json(indent=2)


class _EventView(EventDTO):
    parley_enabled_effective: bool = False
