import { Effect, Schema } from "effect";

import type { Translator } from "../../../ui/i18n.js";
import { Backend } from "../../rpc.js";
import { settleSave } from "./settle-save.js";

export const AcceptProposalRequest = Schema.Struct({
  eventSlug: Schema.String,
  proposalId: Schema.Int,
  spaceId: Schema.NullOr(Schema.Int),
  startTime: Schema.String,
  title: Schema.String,
});

export type AcceptProposalRequest = typeof AcceptProposalRequest.Type;

export const acceptProposal = (
  options: Readonly<{
    request: AcceptProposalRequest;
    translator: Translator;
  }>
) => {
  const { request, translator } = options;
  const { title, ...acceptance } = request;
  const eventHref = `/event/${request.eventSlug}/`;

  return settleSave({
    listHref: eventHref,
    missingHref: "/",
    missingText: translator.t("Session not found."),
    save: Effect.gen(function* acceptOnServer() {
      const backend = yield* Backend;

      return yield* backend.acceptProposal(acceptance);
    }),
    success: () => ({
      href: eventHref,
      notes: [
        {
          level: "success",
          text: translator
            .t("Proposal '{}' has been accepted and added to the agenda.")
            .replace("{}", title),
        },
      ],
    }),
    translator,
  });
};
