import { Schema } from "effect";

import { SessionFieldRequirement } from "./fields.js";
import { EventId, ProposalCategoryId } from "./ids.js";

export const PromotionMode = Schema.Literals(["auto", "offer_claim"]);

export type PromotionMode = typeof PromotionMode.Type;

export const ProposalCategory = Schema.Struct({
  asksAvailability: Schema.Boolean,
  description: Schema.String,
  durations: Schema.Array(Schema.String),
  endTime: Schema.NullOr(Schema.DateTimeUtc),
  eventId: EventId,
  id: ProposalCategoryId,
  maxParticipantsLimit: Schema.Int,
  minParticipantsLimit: Schema.Int,
  name: Schema.String,
  offerClaimWindow: Schema.Duration,
  promotionMode: PromotionMode,
  slug: Schema.String,
  startTime: Schema.NullOr(Schema.DateTimeUtc),
});

export type ProposalCategory = typeof ProposalCategory.Type;

export const CategoryStats = Schema.Struct({
  acceptedCount: Schema.Int,
  categoryId: ProposalCategoryId,
  proposalsCount: Schema.Int,
});

export type CategoryStats = typeof CategoryStats.Type;

export const CategoryRequirements = Schema.Struct({
  sessionFields: Schema.Array(SessionFieldRequirement),
});

export type CategoryRequirements = typeof CategoryRequirements.Type;
