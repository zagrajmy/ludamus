import { Context } from "effect";
import type { Effect } from "effect";

import type { EventId, UserId } from "../ids.js";
import type { Track } from "../track.js";
import type { StoreFailure } from "./store-error.js";

export class TrackStore extends Context.Service<
  TrackStore,
  {
    readonly listByEvent: (
      eventId: EventId
    ) => Effect.Effect<readonly Track[], StoreFailure>;
    readonly listPublicByEvent: (
      eventId: EventId
    ) => Effect.Effect<readonly Track[], StoreFailure>;
    readonly listByManager: (options: {
      readonly userId: UserId;
      readonly eventId: EventId | null;
    }) => Effect.Effect<readonly Track[], StoreFailure>;
  }
>()("@zagrajmy/core/TrackStore") {}
