import { Effect, Schema } from "effect";

import type { Translator } from "../../../ui/i18n.js";
import { EventSettingsValues } from "../../panel/settings/flags.js";
import { Backend } from "../../rpc.js";
import { settleSave } from "./settle-save.js";

const PickedImage = Schema.NullOr(
  Schema.Struct({ dataUrl: Schema.String, name: Schema.String })
);

export const SaveEventSettingsRequest = Schema.Struct({
  coverImage: PickedImage,
  coverImageClear: Schema.Boolean,
  eventSlug: Schema.String,
  logo: PickedImage,
  logoClear: Schema.Boolean,
  values: EventSettingsValues,
});

export type SaveEventSettingsRequest = typeof SaveEventSettingsRequest.Type;

export const saveEventSettings = (
  options: Readonly<{
    request: SaveEventSettingsRequest;
    translator: Translator;
  }>
) => {
  const { request, translator } = options;
  const settingsHref = `/panel/event/${request.eventSlug}/settings/`;

  return settleSave({
    listHref: settingsHref,
    missingHref: "/panel/",
    missingText: translator.t("Event not found."),
    save: Effect.gen(function* saveOnServer() {
      const backend = yield* Backend;

      return yield* backend.updateEventSettings({
        ...request.values,
        coverImage: request.coverImage,
        coverImageClear: request.coverImageClear,
        eventSlug: request.eventSlug,
        logo: request.logo,
        logoClear: request.logoClear,
      });
    }),
    success: ({ slug }) => ({
      href: `/panel/event/${slug}/settings/`,
      notes: [
        {
          level: "success",
          text: translator.t("Event settings saved successfully."),
        },
      ],
    }),
    translator,
  });
};
