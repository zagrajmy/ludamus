import { Effect, Schema } from "effect";

import type { Translator } from "../../../ui/i18n.js";
import { FacilitatorFormValues } from "../../panel/facilitators/flags.js";
import { Backend } from "../../rpc.js";
import { settleSave } from "./settle-save.js";

export const SaveFacilitatorRequest = Schema.Struct({
  eventSlug: Schema.String,
  facilitatorSlug: Schema.NullOr(Schema.String),
  values: FacilitatorFormValues,
});

export type SaveFacilitatorRequest = typeof SaveFacilitatorRequest.Type;

export const saveFacilitator = (
  options: Readonly<{
    request: SaveFacilitatorRequest;
    translator: Translator;
  }>
) => {
  const { request, translator } = options;
  const { eventSlug, facilitatorSlug, values } = request;
  const listHref = `/panel/event/${eventSlug}/facilitators/`;

  return settleSave({
    listHref,
    missingText: translator.t("Facilitator not found."),
    save: Effect.gen(function* saveOnServer() {
      const backend = yield* Backend;

      return facilitatorSlug === null
        ? yield* backend.createFacilitator({
            accreditationType: values.accreditationType,
            assignMe: values.assignMe,
            displayName: values.displayName,
            eventSlug,
            isCollective: values.isCollective,
          })
        : yield* backend.updateFacilitator({
            accreditationType: values.accreditationType,
            eventSlug,
            facilitatorSlug,
            internalComment: values.internalComment,
            isCollective: values.isCollective,
          });
    }),
    success: ({ slug }) =>
      facilitatorSlug === null
        ? {
            href: listHref,
            notes: [
              {
                level: "success",
                text: translator.t("Facilitator created successfully."),
              },
            ],
          }
        : {
            href: `${listHref}${slug}/`,
            notes: [
              {
                level: "success",
                text: translator.t("Facilitator updated successfully."),
              },
            ],
          },
    translator,
  });
};
