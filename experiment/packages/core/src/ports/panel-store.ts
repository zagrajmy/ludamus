import { Context } from "effect";
import type { Effect, Option } from "effect";

import type { EventId, SessionId, UserId } from "../ids.js";
import type {
  PanelRole,
  PanelStats,
  ScheduledSession,
  SphereManager,
  SphereSettings,
  UnscheduledSession,
} from "../panel/schemas.js";
import type { SphereId } from "../sphere.js";
import type { StoreFailure } from "./store-error.js";

export class PanelStore extends Context.Service<
  PanelStore,
  {
    readonly roleOf: (options: {
      readonly sphereId: SphereId;
      readonly userId: UserId;
    }) => Effect.Effect<Option.Option<PanelRole>, StoreFailure>;
    readonly announceAcceptance: (options: {
      readonly eventName: string;
      readonly placed: boolean;
      readonly recipientIds: readonly UserId[];
      readonly sessionId: SessionId;
      readonly sessionTitle: string;
      readonly url: string;
    }) => Effect.Effect<void, StoreFailure>;
    readonly eventStats: (
      eventId: EventId
    ) => Effect.Effect<PanelStats, StoreFailure>;
    readonly scheduledSessions: (
      eventId: EventId
    ) => Effect.Effect<readonly ScheduledSession[], StoreFailure>;
    readonly unscheduledSessions: (
      eventId: EventId
    ) => Effect.Effect<readonly UnscheduledSession[], StoreFailure>;
    readonly sphereSettings: (
      sphereId: SphereId
    ) => Effect.Effect<SphereSettings, StoreFailure>;
    readonly sphereEncounterCount: (
      sphereId: SphereId
    ) => Effect.Effect<number, StoreFailure>;
    readonly updateSphereSettings: (options: {
      readonly sphereId: SphereId;
      readonly changes: Omit<
        SphereSettings,
        "logo" | "logoOriginalName" | "name"
      >;
      readonly logo: Readonly<{ name: string; path: string }> | null;
    }) => Effect.Effect<void, StoreFailure>;
    readonly sphereManagers: (
      sphereId: SphereId
    ) => Effect.Effect<readonly SphereManager[], StoreFailure>;
  }
>()("@zagrajmy/core/PanelStore") {}
