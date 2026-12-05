import { Schema } from "effect";
import { defineMessageUnion } from "foldkit/message";

import { Audience } from "./model.js";

export const LandingMessage = defineMessageUnion({
  AdvancedAct: {},
  ChangedAct: { act: Schema.Int },
  ChangedAudience: { audience: Audience },
  ClearedContactCopied: {},
  ClearedShareCopied: { shareCode: Schema.String },
  ClickedCopyContact: {},
  ClickedCopyShareLink: { shareCode: Schema.String },
  CompletedChoreography: {},
  FailedCopyContact: {},
  FailedCopyShareLink: {},
  ReadLocationHash: { hash: Schema.String },
  ReplacedAudienceHash: {},
  SucceededCopyContact: {},
  SucceededCopyShareLink: { shareCode: Schema.String },
});

export type LandingMessage = typeof LandingMessage.Type;

export { LandingMessage as Message };
