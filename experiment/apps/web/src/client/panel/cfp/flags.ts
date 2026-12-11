import { FormError } from "@zagrajmy/core/contracts";
import { Schema } from "effect";

export const CategoryWindow = Schema.Literals([
  "not_set",
  "closed",
  "upcoming",
  "active",
]);

export type CategoryWindow = typeof CategoryWindow.Type;

export const CategoryRow = Schema.Struct({
  acceptedCount: Schema.Int,
  hasProposals: Schema.Boolean,
  name: Schema.String,
  proposalsCount: Schema.Int,
  slug: Schema.String,
  window: CategoryWindow,
  windowLabel: Schema.String,
});

export type CategoryRow = typeof CategoryRow.Type;

export const CfpFlags = Schema.Struct({
  categories: Schema.Array(CategoryRow),
  eventSlug: Schema.String,
});

export type CfpFlags = typeof CfpFlags.Type;

export const CategoryFormValues = Schema.Struct({
  asksAvailability: Schema.Boolean,
  description: Schema.String,
  endTime: Schema.String,
  maxParticipantsLimit: Schema.String,
  minParticipantsLimit: Schema.String,
  name: Schema.String,
  startTime: Schema.String,
});

export type CategoryFormValues = typeof CategoryFormValues.Type;

export const CategoryFormFlags = Schema.Struct({
  action: Schema.String,
  csrfToken: Schema.String,
  editing: Schema.Boolean,
  errors: Schema.Array(FormError),
  values: CategoryFormValues,
});

export type CategoryFormFlags = typeof CategoryFormFlags.Type;
