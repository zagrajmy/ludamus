import { Schema } from "effect";

import { FeedEncounterCard } from "../events-feed/cards.js";

export const LandingConvention = Schema.Struct({
  coverUrl: Schema.String,
  domain: Schema.String,
  eventSlug: Schema.String,
  name: Schema.String,
});

export type LandingConvention = typeof LandingConvention.Type;

export const LandingStats = Schema.Struct({
  events: Schema.Int,
  sessions: Schema.Int,
});

export const LandingFlags = Schema.Struct({
  contactEmail: Schema.String,
  conventions: Schema.Array(LandingConvention),
  encounters: Schema.Array(FeedEncounterCard),
  encountersEnabled: Schema.Boolean,
  showcaseUrl: Schema.String,
  stats: LandingStats,
});

export type LandingFlags = typeof LandingFlags.Type;
