import { Option, Schema } from "effect";

import { LandingFlags } from "./flags.js";

export const Audience = Schema.Literals(["organizers", "players"]);

export type Audience = typeof Audience.Type;

export const playersHash = "gracze";

export const playersConventionsHash = "g-conventions-heading";

export const audienceForHash = (hash: string): Audience =>
  hash === playersHash || hash === playersConventionsHash
    ? "players"
    : "organizers";

export const actCount = 6;

export const LandingModel = Schema.Struct({
  ...LandingFlags.fields,
  act: Schema.Int,
  audience: Audience,
  copiedShareCode: Schema.Option(Schema.String),
  isActAutoplaying: Schema.Boolean,
  isChoreographyDone: Schema.Boolean,
  isContactCopied: Schema.Boolean,
});

export type LandingModel = typeof LandingModel.Type;

export const initLanding = (flags: LandingFlags): LandingModel => ({
  ...flags,
  act: 1,
  audience: "organizers",
  copiedShareCode: Option.none(),
  isActAutoplaying: true,
  isChoreographyDone: false,
  isContactCopied: false,
});
