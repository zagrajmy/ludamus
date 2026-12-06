import { Schema } from "effect";
import { UiSchema } from "effect/ui";

import { DateLeaf } from "../../ui/i18n.js";

export const FeedEventCard = Schema.Struct({
  coverUrl: Schema.String,
  descriptionText: Schema.String,
  isLinkOnly: Schema.Boolean,
  isProposalActive: Schema.Boolean,
  isUnpublished: Schema.Boolean,
  leaf: DateLeaf,
  name: Schema.String,
  sessionCount: Schema.Int,
  slug: Schema.String,
});

export type FeedEventCard = typeof FeedEventCard.Type;

export const EncounterAttendance = UiSchema.TaggedEnum({
  Attending: { count: Schema.Int },
  Full: {},
  SignedUp: { count: Schema.Int, max: Schema.Int },
  SpotsLeft: { left: Schema.Int },
});

export type EncounterAttendance = typeof EncounterAttendance.Type;

export const FeedEncounterCard = Schema.Struct({
  attendance: EncounterAttendance,
  coverUrl: Schema.String,
  game: Schema.OptionFromOptional(Schema.String),
  isMine: Schema.Boolean,
  isPublic: Schema.Boolean,
  leaf: DateLeaf,
  organizerName: Schema.OptionFromOptional(Schema.String),
  place: Schema.OptionFromOptional(Schema.String),
  shareCode: Schema.String,
  title: Schema.String,
});

export type FeedEncounterCard = typeof FeedEncounterCard.Type;

export const FeedItem = UiSchema.TaggedEnum({
  Encounter: { card: FeedEncounterCard },
  Event: { card: FeedEventCard },
});

export type FeedItem = typeof FeedItem.Type;

export const encounterSharePath = (shareCode: string) => `/e/${shareCode}/`;
