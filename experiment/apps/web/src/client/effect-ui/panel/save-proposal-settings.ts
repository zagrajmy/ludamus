import { Effect, Schema } from "effect";

import type { Translator } from "../../../ui/i18n.js";
import { Backend } from "../../rpc.js";
import { settleSave } from "./settle-save.js";

export const SaveProposalSettingsRequest = Schema.Struct({
  allowAnonymousProposals: Schema.Boolean,
  applyDatesToCategories: Schema.Boolean,
  description: Schema.String,
  eventSlug: Schema.String,
  proposalEndTime: Schema.String,
  proposalStartTime: Schema.String,
});

export type SaveProposalSettingsRequest =
  typeof SaveProposalSettingsRequest.Type;

export const saveProposalSettings = (
  options: Readonly<{
    request: SaveProposalSettingsRequest;
    translator: Translator;
  }>
) => {
  const { request, translator } = options;
  const settingsHref = `/panel/event/${request.eventSlug}/settings/proposals/`;

  return settleSave({
    listHref: settingsHref,
    missingHref: "/panel/",
    missingText: translator.t("Event not found."),
    save: Effect.gen(function* saveOnServer() {
      const backend = yield* Backend;

      return yield* backend.updateProposalSettings(request);
    }),
    success: () => ({
      href: settingsHref,
      notes: [
        {
          level: "success",
          text: translator.t("Proposal settings saved successfully."),
        },
      ],
    }),
    translator,
  });
};
