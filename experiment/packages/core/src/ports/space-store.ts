import { Context } from "effect";
import type { Effect } from "effect";

import type { EventId, SpaceId } from "../ids.js";
import type { Location, Space, SpaceDraft } from "../space.js";
import type { NotFound, StoreFailure } from "./store-error.js";

export class SpaceStore extends Context.Service<
  SpaceStore,
  {
    readonly listByEvent: (
      eventId: EventId
    ) => Effect.Effect<readonly Space[], StoreFailure>;
    readonly readInEvent: (options: {
      readonly eventId: EventId;
      readonly id: SpaceId;
    }) => Effect.Effect<Space, NotFound | StoreFailure>;
    readonly idsWithSessions: (
      eventId: EventId
    ) => Effect.Effect<readonly SpaceId[], StoreFailure>;
    readonly trackNamesByEvent: (
      eventId: EventId
    ) => Effect.Effect<
      readonly Readonly<{ name: string; spaceId: SpaceId }>[],
      StoreFailure
    >;
    readonly slugExists: (options: {
      readonly eventId: EventId;
      readonly parentId: SpaceId | null;
      readonly slug: string;
      readonly excludeId: SpaceId | null;
    }) => Effect.Effect<boolean, StoreFailure>;
    readonly insert: (
      space: SpaceDraft
    ) => Effect.Effect<SpaceId, StoreFailure>;
    readonly update: (options: {
      readonly id: SpaceId;
      readonly draft: SpaceDraft;
    }) => Effect.Effect<void, StoreFailure>;
    readonly deleteMany: (
      ids: readonly SpaceId[]
    ) => Effect.Effect<void, StoreFailure>;
    readonly reorder: (options: {
      readonly eventId: EventId;
      readonly parentId: SpaceId | null;
      readonly ids: readonly SpaceId[];
    }) => Effect.Effect<void, StoreFailure>;
    readonly locationsByEvent: (
      eventId: EventId
    ) => Effect.Effect<ReadonlyMap<SpaceId, Location>, StoreFailure>;
  }
>()("@zagrajmy/core/SpaceStore") {}
