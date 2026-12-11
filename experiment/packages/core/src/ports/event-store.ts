import { Context } from "effect";
import type { DateTime, Effect } from "effect";

import type {
  Event,
  EventListItem,
  EventProposalSettings,
  EventSettingsChanges,
  EventSettingsDefaults,
  EventSummary,
  ProposalSettingsChanges,
  SessionSpaceToggle,
} from "../event.js";
import type { EventId } from "../ids.js";
import type { SphereId } from "../sphere.js";
import type { DuplicateName, NotFound, StoreFailure } from "./store-error.js";

export { StoreError } from "./store-error.js";

export class EventStore extends Context.Service<
  EventStore,
  {
    readonly listPublished: (
      sphereId: SphereId
    ) => Effect.Effect<readonly EventSummary[], StoreFailure>;
    readonly listForFeed: (options: {
      readonly sphereId: SphereId;
      readonly now: DateTime.Utc;
      readonly includeHidden: boolean;
    }) => Effect.Effect<readonly EventListItem[], StoreFailure>;
    readonly listBySphere: (
      sphereId: SphereId
    ) => Effect.Effect<readonly Event[], StoreFailure>;
    readonly read: (
      id: EventId
    ) => Effect.Effect<Event, NotFound | StoreFailure>;
    readonly readInSphere: (options: {
      readonly sphereId: SphereId;
      readonly id: EventId;
    }) => Effect.Effect<Event, NotFound | StoreFailure>;
    readonly readBySlug: (options: {
      readonly sphereId: SphereId;
      readonly slug: string;
    }) => Effect.Effect<Event, NotFound | StoreFailure>;
    readonly readSessionSpaceToggle: (
      id: EventId
    ) => Effect.Effect<typeof SessionSpaceToggle.Type, NotFound | StoreFailure>;
    readonly updateDates: (options: {
      readonly id: EventId;
      readonly startTime: DateTime.Utc | null;
      readonly endTime: DateTime.Utc | null;
    }) => Effect.Effect<void, NotFound | StoreFailure>;
    readonly readSettingsDefaults: (
      id: EventId
    ) => Effect.Effect<EventSettingsDefaults, NotFound | StoreFailure>;
    readonly updateSettings: (options: {
      readonly id: EventId;
      readonly changes: EventSettingsChanges;
    }) => Effect.Effect<void, DuplicateName | StoreFailure>;
    readonly updateProposalSettings: (options: {
      readonly id: EventId;
      readonly changes: ProposalSettingsChanges;
    }) => Effect.Effect<void, StoreFailure>;
    readonly readProposalSettings: (
      eventId: EventId
    ) => Effect.Effect<EventProposalSettings, StoreFailure>;
  }
>()("@zagrajmy/core/EventStore") {}
