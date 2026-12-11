import { Context } from "effect";
import type { DateTime, Effect } from "effect";

import type { EventId, ProposalCategoryId } from "../ids.js";
import type {
  CategoryRequirements,
  CategoryStats,
  ProposalCategory,
} from "../proposal-category.js";
import type { NotFound, StoreFailure } from "./store-error.js";

export type CategoryChanges = Readonly<{
  asksAvailability: boolean;
  description: string;
  endTime: DateTime.Utc | null;
  maxParticipantsLimit: number;
  minParticipantsLimit: number;
  name: string;
  startTime: DateTime.Utc | null;
}>;

export class ProposalCategoryStore extends Context.Service<
  ProposalCategoryStore,
  {
    readonly listByEvent: (
      eventId: EventId
    ) => Effect.Effect<readonly ProposalCategory[], StoreFailure>;
    readonly readInEvent: (options: {
      readonly eventId: EventId;
      readonly id: ProposalCategoryId;
    }) => Effect.Effect<ProposalCategory, NotFound | StoreFailure>;
    readonly readBySlug: (options: {
      readonly eventId: EventId;
      readonly slug: string;
    }) => Effect.Effect<ProposalCategory, NotFound | StoreFailure>;
    readonly readRequirements: (
      categoryId: ProposalCategoryId
    ) => Effect.Effect<CategoryRequirements, StoreFailure>;
    readonly slugExists: (options: {
      readonly eventId: EventId;
      readonly slug: string;
    }) => Effect.Effect<boolean, StoreFailure>;
    readonly create: (options: {
      readonly eventId: EventId;
      readonly name: string;
      readonly slug: string;
    }) => Effect.Effect<ProposalCategory, StoreFailure>;
    readonly update: (options: {
      readonly id: ProposalCategoryId;
      readonly changes: CategoryChanges;
    }) => Effect.Effect<void, StoreFailure>;
    readonly hasProposals: (
      id: ProposalCategoryId
    ) => Effect.Effect<boolean, StoreFailure>;
    readonly delete: (
      id: ProposalCategoryId
    ) => Effect.Effect<void, StoreFailure>;
    readonly stats: (
      eventId: EventId
    ) => Effect.Effect<readonly CategoryStats[], StoreFailure>;
  }
>()("@zagrajmy/core/ProposalCategoryStore") {}
