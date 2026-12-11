import { implement } from "@zagrajmy/capability/implement";
import { Effect, Option, Schema } from "effect";

import { updateSphereSettingsContract } from "../contracts.js";
import { CurrentSphere } from "../ports/current-sphere.js";
import { PanelStore } from "../ports/panel-store.js";
import { StoreTransaction } from "../ports/transaction.js";
import { requirePanelAccess } from "./access.js";
import { checkedImage, storedImage } from "./event-settings.js";
import { EncountersPolicy, FormInvalid, formError } from "./schemas.js";
import type { SphereSettingsForm } from "./schemas.js";
import { checkLogoDataUrl } from "./uploads.js";

export const ENCOUNTERS_DISABLE_NEEDS_CONFIRMATION =
  "Turning them off hides them from everyone. Save again to confirm.";

export const loadSphereSettings = Effect.fn("Panel.loadSphereSettings")(
  function* loadSphereSettings() {
    yield* requirePanelAccess("read");
    const sphere = yield* CurrentSphere;

    return yield* (yield* PanelStore).sphereSettings(sphere.id);
  }
);

export const updateSphereSettingsHandler = Effect.fn(
  "Panel.updateSphereSettings"
)(function* updateSphereSettingsHandler(form: SphereSettingsForm) {
  yield* requirePanelAccess("write");
  const sphere = yield* CurrentSphere;
  const panel = yield* PanelStore;

  const policy = Schema.decodeUnknownOption(EncountersPolicy)(
    form.encountersPolicy
  );

  const [logo, logoErrors] = checkedImage("logo", form.logo, checkLogoDataUrl);

  const errors = [
    ...(Option.isSome(policy)
      ? []
      : [
          formError(
            "encounters_policy",
            "Select a valid choice. %(value)s is not one of the available choices.",
            { value: form.encountersPolicy }
          ),
        ]),
    ...logoErrors,
  ];

  if (errors.length > 0 || Option.isNone(policy)) {
    return yield* new FormInvalid({ errors });
  }

  const current = yield* panel.sphereSettings(sphere.id);

  if (
    policy.value === "none" &&
    current.encountersPolicy !== "none" &&
    !form.confirmedEncountersDisable &&
    (yield* panel.sphereEncounterCount(sphere.id)) > 0
  ) {
    return yield* new FormInvalid({
      errors: [
        formError("confirm_encounters", ENCOUNTERS_DISABLE_NEEDS_CONFIRMATION),
      ],
    });
  }

  const transaction = yield* StoreTransaction;

  yield* transaction.atomic(
    Effect.gen(function* writeSphereSettings() {
      const stored = yield* storedImage(logo, form.logoClear, "spheres");

      yield* panel.updateSphereSettings({
        changes: {
          allowFacilitatorSessionEdit: form.allowFacilitatorSessionEdit,
          encountersPolicy: policy.value,
          eventCoverButtonsAtBottom: form.eventCoverButtonsAtBottom,
          parleyEnabled: form.parleyEnabled,
          parleyEventsEnabled: form.parleyEventsEnabled,
          parleyOrganizersEnabled: form.parleyOrganizersEnabled,
          requireSessionSpace: form.requireSessionSpace,
        },
        logo: Option.getOrNull(stored),
        sphereId: sphere.id,
      });
    })
  );

  return {};
});

export const updateSphereSettings = implement(
  updateSphereSettingsContract,
  updateSphereSettingsHandler
);
