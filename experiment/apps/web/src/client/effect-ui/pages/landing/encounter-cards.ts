import type { Html } from "effect/ui/html";

import type { LandingFlags } from "../../../landing/flags.js";
import { EncounterCard } from "../../kit/feed-card.js";
import type { LandingContext } from "./context.js";

export const encounterCards = <M>(
  model: LandingFlags,
  context: LandingContext,
  h: Html.H<M>
) =>
  model.encounters.map((card) =>
    EncounterCard(h, {
      card,
      copied: false,
      onCopyShareLink: undefined,
      translator: context.translator,
    })
  );
