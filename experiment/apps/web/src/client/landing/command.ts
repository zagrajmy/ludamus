import { Effect, Schema } from "effect";
import { Command } from "foldkit";
import { replaceUrl } from "foldkit/navigation";

import { encounterSharePath } from "../events-feed/cards.js";
import { LandingMessage } from "./message.js";
import { Audience, playersHash } from "./model.js";

export const ReadLocationHash = Command.define("ReadLocationHash", {
  execute: Effect.sync(() =>
    LandingMessage.ReadLocationHash({
      hash: window.location.hash.replace(/^#/u, ""),
    })
  ),
  messages: [LandingMessage.ReadLocationHash],
});

export const ReplaceAudienceHash = Command.define("ReplaceAudienceHash", {
  args: { audience: Audience },
  execute: ({ audience }) =>
    Effect.suspend(() =>
      replaceUrl(
        audience === "players"
          ? `#${playersHash}`
          : `${window.location.pathname}${window.location.search}`
      )
    ).pipe(Effect.as(LandingMessage.ReplacedAudienceHash())),
  messages: [LandingMessage.ReplacedAudienceHash],
});

export const WaitForChoreography = Command.define("WaitForChoreography", {
  execute: Effect.sleep("1600 millis").pipe(
    Effect.as(LandingMessage.CompletedChoreography())
  ),
  messages: [LandingMessage.CompletedChoreography],
});

export const CopyContactEmail = Command.define("CopyContactEmail", {
  args: { email: Schema.String },
  execute: ({ email }) =>
    Effect.tryPromise(async () => {
      await navigator.clipboard.writeText(email);
    }).pipe(
      Effect.match({
        onFailure: () => LandingMessage.FailedCopyContact(),
        onSuccess: () => LandingMessage.SucceededCopyContact(),
      })
    ),
  messages: [
    LandingMessage.FailedCopyContact,
    LandingMessage.SucceededCopyContact,
  ],
});

export const ClearContactCopied = Command.define("ClearContactCopied", {
  execute: Effect.sleep("1500 millis").pipe(
    Effect.as(LandingMessage.ClearedContactCopied())
  ),
  messages: [LandingMessage.ClearedContactCopied],
});

export const CopyShareLink = Command.define("CopyShareLink", {
  args: { shareCode: Schema.String },
  execute: ({ shareCode }) =>
    Effect.tryPromise(async () => {
      await navigator.clipboard.writeText(
        `${window.location.origin}${encounterSharePath(shareCode)}`
      );
    }).pipe(
      Effect.match({
        onFailure: () => LandingMessage.FailedCopyShareLink(),
        onSuccess: () => LandingMessage.SucceededCopyShareLink({ shareCode }),
      })
    ),
  messages: [
    LandingMessage.FailedCopyShareLink,
    LandingMessage.SucceededCopyShareLink,
  ],
});

export const WaitBeforeShareReset = Command.define("WaitBeforeShareReset", {
  args: { shareCode: Schema.String },
  execute: ({ shareCode }) =>
    Effect.sleep("1500 millis").pipe(
      Effect.as(LandingMessage.ClearedShareCopied({ shareCode }))
    ),
  messages: [LandingMessage.ClearedShareCopied],
});
