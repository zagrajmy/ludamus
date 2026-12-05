import { Option } from "effect";
import type { HtmlBuilder } from "foldkit/html";

import { LandingMessage } from "../../client/landing/message.js";
import type { LandingModel } from "../../client/landing/model.js";
import { encounterCard } from "../../ui/feed-card.js";
import type { PageContext } from "../page-context.js";

type H = HtmlBuilder<LandingMessage>;

export const encounterCards = (
  model: LandingModel,
  context: PageContext,
  h: H
) =>
  model.encounters.map((card) =>
    encounterCard(
      {
        card,
        copied: Option.contains(model.copiedShareCode, card.shareCode),
        onCopyShareLink: LandingMessage.ClickedCopyShareLink({
          shareCode: card.shareCode,
        }),
        translator: context.translator,
      },
      h
    )
  );
