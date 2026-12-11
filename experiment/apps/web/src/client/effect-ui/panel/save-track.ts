import { Effect, Schema } from "effect";

import type { Translator } from "../../../ui/i18n.js";
import { TrackFormValues } from "../../panel/tracks/flags.js";
import { Backend } from "../../rpc.js";
import { settleSave } from "./settle-save.js";

export const SaveTrackRequest = Schema.Struct({
  eventSlug: Schema.String,
  trackSlug: Schema.NullOr(Schema.String),
  values: TrackFormValues,
});

export type SaveTrackRequest = typeof SaveTrackRequest.Type;

export const saveTrack = (
  options: Readonly<{ request: SaveTrackRequest; translator: Translator }>
) => {
  const { request, translator } = options;
  const listHref = `/panel/event/${request.eventSlug}/tracks/`;

  const form = {
    eventSlug: request.eventSlug,
    isPublic: request.values.isPublic,
    managerIds: request.values.managerIds,
    name: request.values.name,
    spaceIds: request.values.spaceIds,
  };

  return settleSave({
    listHref,
    missingText: translator.t("Track not found."),
    save: Effect.gen(function* saveOnServer() {
      const backend = yield* Backend;

      return request.trackSlug === null
        ? yield* backend.createTrack(form)
        : yield* backend.updateTrack({ ...form, trackSlug: request.trackSlug });
    }),
    success: () => ({
      href: listHref,
      notes: [
        {
          level: "success",
          text:
            request.trackSlug === null
              ? translator.t("Track created successfully.")
              : translator.t("Track updated successfully."),
        },
      ],
    }),
    translator,
  });
};
