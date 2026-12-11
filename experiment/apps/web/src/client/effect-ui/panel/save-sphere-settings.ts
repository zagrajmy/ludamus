import { Effect, Schema } from "effect";

import type { Translator } from "../../../ui/i18n.js";
import { SphereSettingsValues } from "../../panel/settings/flags.js";
import { Backend } from "../../rpc.js";
import { settleSave } from "./settle-save.js";

export const SaveSphereSettingsRequest = Schema.Struct({
  confirmedEncountersDisable: Schema.Boolean,
  logo: Schema.NullOr(
    Schema.Struct({ dataUrl: Schema.String, name: Schema.String })
  ),
  logoClear: Schema.Boolean,
  values: SphereSettingsValues,
});

export type SaveSphereSettingsRequest = typeof SaveSphereSettingsRequest.Type;

const SETTINGS_HREF = "/multiverse/panel/";

export const saveSphereSettings = (
  options: Readonly<{
    request: SaveSphereSettingsRequest;
    translator: Translator;
  }>
) => {
  const { request, translator } = options;

  return settleSave({
    listHref: SETTINGS_HREF,
    missingText: translator.t("Sphere not found."),
    save: Effect.gen(function* saveOnServer() {
      const backend = yield* Backend;

      return yield* backend.updateSphereSettings({
        ...request.values,
        confirmedEncountersDisable: request.confirmedEncountersDisable,
        logo: request.logo,
        logoClear: request.logoClear,
      });
    }),
    success: () => ({
      href: SETTINGS_HREF,
      notes: [
        {
          level: "success",
          text: translator.t("Sphere settings saved successfully."),
        },
      ],
    }),
    translator,
  });
};
