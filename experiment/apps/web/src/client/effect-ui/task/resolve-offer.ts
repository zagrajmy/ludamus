import type { OfferResolution } from "@zagrajmy/core/enrollment/api";
import { Effect } from "effect";

import type { FlashLevel } from "../../../ui/flash-message.js";
import type { Translator } from "../../../ui/i18n.js";
import { Backend } from "../../rpc.js";
import { leave } from "../panel/leave.js";

export type OfferAction = "claim" | "decline";

const expired = {
  claim: "This offer has expired or was already claimed.",
  decline: "This offer is no longer available or has expired.",
  level: "error",
} as const;

const released = (text: string) =>
  ({ claim: text, decline: text, level: "error" }) as const;

const outcomeTexts: Readonly<
  Record<
    OfferResolution["outcome"],
    Readonly<{ claim: string; decline: string; level: FlashLevel }>
  >
> = {
  claimed: {
    claim: "Spot claimed — you are now confirmed for this session.",
    decline: "Spot claimed — you are now confirmed for this session.",
    level: "success",
  },
  conflict: released(
    "This spot overlaps a session you already have a seat in, so it was released."
  ),
  declined: {
    claim: "Offer declined — the seat was released.",
    decline: "Offer declined — the seat was released.",
    level: "success",
  },
  expired,
  host: released(
    "Someone in this offer runs this session, so this spot was released."
  ),
  not_found: expired,
};

const settle = (
  options: Readonly<{
    action: OfferAction;
    resolution: OfferResolution;
    translator: Translator;
  }>
) => {
  const { action, resolution, translator } = options;
  const copy = outcomeTexts[resolution.outcome];

  const landed =
    resolution.outcome === "claimed" || resolution.outcome === "declined";

  return leave({
    href:
      landed && resolution.eventSlug !== null
        ? `/event/${resolution.eventSlug}/`
        : "/",
    notes: [{ level: copy.level, text: translator.t(copy[action]) }],
  });
};

const missing: OfferResolution = {
  eventSlug: null,
  outcome: "not_found",
  sessionId: null,
};

export const resolveOffer = (
  options: Readonly<{
    action: OfferAction;
    token: string;
    translator: Translator;
  }>
) => {
  const { action, token, translator } = options;

  return Effect.gen(function* resolveOnServer() {
    const backend = yield* Backend;

    const resolve =
      action === "claim" ? backend.claimOffer : backend.declineOffer;

    yield* resolve({ token }).pipe(
      Effect.flatMap((resolution) =>
        settle({ action, resolution, translator })
      ),
      Effect.catch(() => settle({ action, resolution: missing, translator }))
    );
  }).pipe(Effect.provide(Backend.layer));
};
