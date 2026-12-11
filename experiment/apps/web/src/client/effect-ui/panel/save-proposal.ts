import { Effect, Schema } from "effect";

import type { Translator } from "../../../ui/i18n.js";
import { ProposalFormValues } from "../../panel/proposals/flags.js";
import { Backend } from "../../rpc.js";
import { settleSave } from "./settle-save.js";

export const SaveProposalRequest = Schema.Struct({
  coverImage: Schema.NullOr(
    Schema.Struct({ dataUrl: Schema.String, name: Schema.String })
  ),
  coverImageClear: Schema.Boolean,
  eventSlug: Schema.String,
  next: Schema.String,
  proposalId: Schema.NullOr(Schema.Int),
  values: ProposalFormValues,
});

export type SaveProposalRequest = typeof SaveProposalRequest.Type;

const detailHref = (
  options: Readonly<{ eventSlug: string; id: number; next: string }>
) => {
  const base = `/panel/event/${options.eventSlug}/proposals/${options.id}/`;

  return options.next === ""
    ? base
    : `${base}?${new URLSearchParams({ next: options.next }).toString()}`;
};

export const saveProposal = (
  options: Readonly<{ request: SaveProposalRequest; translator: Translator }>
) => {
  const { request, translator } = options;
  const { eventSlug, next, proposalId } = request;

  return settleSave({
    listHref: `/panel/event/${eventSlug}/proposals/`,
    missingText: translator.t("Proposal not found."),
    save: Effect.gen(function* saveOnServer() {
      const backend = yield* Backend;

      return yield* backend.saveProposal({
        ...request.values,
        coverImage: request.coverImage,
        coverImageClear: request.coverImageClear,
        eventSlug,
        proposalId,
      });
    }),
    success: ({ id }) =>
      proposalId === null
        ? {
            href: `/panel/event/${eventSlug}/proposals/${id}/`,
            notes: [
              {
                level: "success",
                text: translator.t("Proposal created successfully."),
              },
            ],
          }
        : {
            href: detailHref({ eventSlug, id, next }),
            notes: [
              {
                level: "success",
                text: translator.t("Proposal updated successfully."),
              },
            ],
          },
    translator,
  });
};
