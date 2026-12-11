import { FormError } from "@zagrajmy/core/contracts";
import { Schema } from "effect";

export const SpaceNodeRow = Schema.Struct({
  acceptsChildren: Schema.Boolean,
  capacity: Schema.NullOr(Schema.Int),
  id: Schema.Int,
  isLeaf: Schema.Boolean,
  location: Schema.String,
  name: Schema.String,
  parentId: Schema.NullOr(Schema.Int),
  trackNames: Schema.Array(Schema.String),
  undeletable: Schema.Boolean,
});

export type SpaceNodeRow = typeof SpaceNodeRow.Type;

export const VenuesFlags = Schema.Struct({
  canCopy: Schema.Boolean,
  csrfToken: Schema.String,
  eventSlug: Schema.String,
  nodes: Schema.Array(SpaceNodeRow),
});

export type VenuesFlags = typeof VenuesFlags.Type;

export const Choice = Schema.Struct({
  label: Schema.String,
  value: Schema.String,
});

export const SpaceFormValues = Schema.Struct({
  capacity: Schema.String,
  description: Schema.String,
  location: Schema.String,
  name: Schema.String,
  parent: Schema.String,
});

export type SpaceFormValues = typeof SpaceFormValues.Type;

export const SpaceFormFlags = Schema.Struct({
  action: Schema.String,
  csrfToken: Schema.String,
  editing: Schema.Boolean,
  errors: Schema.Array(FormError),
  parentChoices: Schema.Array(Choice),
  parentName: Schema.String,
  values: SpaceFormValues,
});

export type SpaceFormFlags = typeof SpaceFormFlags.Type;

export const SpaceCopyFlags = Schema.Struct({
  action: Schema.String,
  choices: Schema.Array(Choice),
  csrfToken: Schema.String,
  errors: Schema.Array(FormError),
  spaceName: Schema.String,
  target: Schema.String,
});

export type SpaceCopyFlags = typeof SpaceCopyFlags.Type;
