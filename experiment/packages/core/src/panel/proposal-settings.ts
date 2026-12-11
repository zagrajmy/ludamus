import { implement } from "@zagrajmy/capability/implement";
import { Effect, Option } from "effect";
import type { DateTime } from "effect";

import { EVENT_TIME_ZONE } from "../availability.js";
import { updateProposalSettingsContract } from "../contracts.js";
import { instantOfWallClock } from "../placement.js";
import { EventStore } from "../ports/event-store.js";
import { StoreTransaction } from "../ports/transaction.js";
import { requirePanelEvent } from "./access.js";
import { FormInvalid, formError } from "./schemas.js";
import type { FormError, ProposalSettingsForm } from "./schemas.js";

const INVALID_DATE_TIME = "Enter a valid date/time.";

const optionalTime = (
  raw: string,
  field: string
): readonly [Option.Option<DateTime.Utc | null>, readonly FormError[]] => {
  if (raw.trim() === "") {
    return [Option.some(null), []];
  }

  const instant = instantOfWallClock({
    timeZone: EVENT_TIME_ZONE,
    wall: raw.trim(),
  });

  return Option.isSome(instant)
    ? [instant, []]
    : [Option.none(), [formError(field, INVALID_DATE_TIME)]];
};

export const updateProposalSettingsHandler = Effect.fn(
  "Panel.updateProposalSettings"
)(function* updateProposalSettingsHandler(form: ProposalSettingsForm) {
  const { event } = yield* requirePanelEvent({
    mode: "write",
    slug: form.eventSlug,
  });

  const [start, startErrors] = optionalTime(
    form.proposalStartTime,
    "proposal_start_time"
  );

  const [end, endErrors] = optionalTime(
    form.proposalEndTime,
    "proposal_end_time"
  );

  if (Option.isNone(start) || Option.isNone(end)) {
    return yield* new FormInvalid({ errors: [...startErrors, ...endErrors] });
  }

  const events = yield* EventStore;
  const transaction = yield* StoreTransaction;

  yield* transaction.atomic(
    events.updateProposalSettings({
      changes: {
        allowAnonymousProposals: form.allowAnonymousProposals,
        applyDatesToCategories: form.applyDatesToCategories,
        description: form.description.trim(),
        proposalEndTime: end.value,
        proposalStartTime: start.value,
      },
      id: event.id,
    })
  );

  return {};
});

export const updateProposalSettings = implement(
  updateProposalSettingsContract,
  updateProposalSettingsHandler
);
