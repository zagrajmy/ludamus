import { FormError } from "@zagrajmy/core/panel/form-error";
import { Effect, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import type { Translator } from "../../../ui/i18n.js";
import { Locale, translator } from "../../../ui/i18n.js";
import { checkOutline } from "../../../ui/icons.js";
import { errorsFor } from "../../panel/errors.js";
import {
  SphereSettingsFlags,
  SphereSettingsValues,
} from "../../panel/settings/flags.js";
import { ImageDropzone, readPickedImage } from "../kit/dropzone.js";
import { Icon } from "../kit/icon.js";
import { IslandSlot } from "../shell/islands.js";
import {
  CheckboxInput,
  ImageStateSchema,
  keptAfter,
  RadioInput,
  sentImage,
  shownImage,
  untouched,
} from "./panel-event-settings.js";
import type { PanelPageView } from "./panel-view.js";

const FORM_ID = "sphere-settings-form";

const LOGO_INPUT_ID = "id_logo";

const LOGO_ACCEPT = "image/jpeg,image/png,image/webp,image/avif,image/svg+xml";

export const sphereSettingsView = <M>(
  h: Html.H<M>,
  options: Readonly<{ flags: SphereSettingsFlags; t: Translator }>
): PanelPageView<M> => {
  const { flags, t } = options;

  return {
    content: [
      h.div
        .class("card max-w-2xl")
        .children(
          h.div
            .class("card-body")
            .children(
              h.dl.children(
                h.dt
                  .class("text-sm font-medium text-foreground-muted")
                  .children(t.t("Name")),
                h.dd.class("mt-1 text-foreground").children(flags.name)
              ),
              IslandSlot(h, "sphere-settings")
            )
        ),
    ],
    header: {
      actions: h.button
        .attrs({ form: FORM_ID, type: "submit" })
        .class("btn btn-primary px-4 py-2 text-sm")
        .children(
          Icon(h, checkOutline, "w-4 h-4"),
          h.span.class("btn-label").children(t.t("Save Settings"))
        ),
      subtitle: [flags.name],
      title: t.t("Sphere settings"),
    },
  };
};

const Heading = <M>(h: Html.H<M>, text: string) =>
  h.h2.class("text-sm font-semibold text-foreground mt-8").children(text);

export const SphereSettingsMessage = UiSchema.TaggedEnum({
  Chosen: {
    dataUrl: Schema.String,
    name: Schema.String,
    previewUrl: Schema.String,
  },
  Cleared: {},
  Failed: { errors: Schema.Array(FormError) },
  FailedRead: {},
  Finished: {},
  Picked: {},
  Submitted: {
    entries: Schema.Array(Schema.Tuple([Schema.String, Schema.String])),
  },
});

export const SphereSettingsProps = Schema.Struct({
  ...SphereSettingsFlags.fields,
  locale: Locale,
});

export const ReadSphereLogo = Command.make("ReadSphereLogo", {}, () =>
  readPickedImage(LOGO_INPUT_ID).pipe(
    Effect.map((image) => SphereSettingsMessage.Chosen(image)),
    Effect.orElseSucceed(() => SphereSettingsMessage.FailedRead())
  )
);

const saveModule = import("../panel/save-sphere-settings.js");

export const SaveSphereSettings = Command.make(
  "SaveSphereSettings",
  {
    args: {
      confirmedEncountersDisable: Schema.Boolean,
      locale: Locale,
      logo: Schema.NullOr(
        Schema.Struct({ dataUrl: Schema.String, name: Schema.String })
      ),
      logoClear: Schema.Boolean,
      values: SphereSettingsValues,
    },
  },
  ({ locale, ...request }) =>
    Effect.promise(() => saveModule).pipe(
      Effect.flatMap(({ saveSphereSettings }) =>
        saveSphereSettings({ request, translator: translator(locale) })
      ),
      Effect.map(({ errors }) =>
        errors.length === 0
          ? SphereSettingsMessage.Finished()
          : SphereSettingsMessage.Failed({ errors })
      )
    )
);

const has = (entries: readonly (readonly [string, string])[], field: string) =>
  entries.some(([name]) => name === field);

export const sphereValuesOf = (
  entries: readonly (readonly [string, string])[]
): SphereSettingsValues => ({
  allowFacilitatorSessionEdit: has(entries, "allow_facilitator_session_edit"),
  encountersPolicy:
    entries.find(([name]) => name === "encounters_policy")?.[1] ?? "",
  eventCoverButtonsAtBottom: has(entries, "event_cover_buttons_at_bottom"),
  parleyEnabled: has(entries, "parley_enabled"),
  parleyEventsEnabled: has(entries, "parley_events_enabled"),
  parleyOrganizersEnabled: has(entries, "parley_organizers_enabled"),
  requireSessionSpace: has(entries, "require_session_space"),
});

const needsConfirmation = (errors: readonly FormError[]) =>
  errors.some((error) => error.field === "confirm_encounters");

const SphereForm = <M>(
  h: Html.H<M>,
  options: Readonly<{
    errors: readonly FormError[];
    flags: SphereSettingsFlags;
    logo: Readonly<{
      cleared: boolean;
      picked: Readonly<{
        dataUrl: string;
        name: string;
        previewUrl: string;
      }> | null;
    }>;
    messages: Readonly<{
      cleared: M;
      picked: M;
      submitted: (
        payload: Readonly<{ entries: readonly (readonly [string, string])[] }>
      ) => M;
    }>;
    t: Translator;
  }>
) => {
  const { errors, flags, messages, t } = options;
  const { values } = flags;
  const base = { errors, t };

  return h.form
    .id(FORM_ID)
    .attrs({ enctype: "multipart/form-data", method: "post" })
    .on("submit", messages.submitted)
    .children(
      Heading(h, t.t("Events")),
      h.div.class("mt-4").children(
        CheckboxInput(h, {
          ...base,
          checked: values.allowFacilitatorSessionEdit,
          help: t.t(
            "Default for the whole sphere. Events can override this setting."
          ),
          label: t.t("Allow facilitators to edit their own sessions"),
          name: "allow_facilitator_session_edit",
        })
      ),
      Heading(h, t.t("Chat")),
      h.div.class("mt-4").children(
        CheckboxInput(h, {
          ...base,
          checked: values.parleyEnabled,
          help: t.t(
            "Signed-in people can talk in the rooms of the programme points they take part in. Turning it off closes every chat of the sphere."
          ),
          label: t.t("Enable chat"),
          name: "parley_enabled",
        })
      ),
      h.div.class("mt-4").children(
        CheckboxInput(h, {
          ...base,
          checked: values.parleyOrganizersEnabled,
          help: t.t("A room only the sphere's team can read and write in."),
          label: t.t("Organizers' room"),
          name: "parley_organizers_enabled",
        })
      ),
      h.div.class("mt-4").children(
        CheckboxInput(h, {
          ...base,
          checked: values.parleyEventsEnabled,
          help: t.t(
            "Default for the whole sphere: one chat per event for everyone with a place or on a waitlist, the hosts and the team. Events can override this setting."
          ),
          label: t.t("Event chats"),
          name: "parley_events_enabled",
        })
      ),
      Heading(h, t.t("Scheduling")),
      h.div.class("mt-4").children(
        CheckboxInput(h, {
          ...base,
          checked: values.requireSessionSpace,
          help: t.t(
            "Default for the whole sphere; events can override it. Turn on for conventions that put every session in a room. Off, a session can be accepted before its room is known."
          ),
          label: t.t("Require a space for every scheduled session"),
          name: "require_session_space",
        })
      ),
      Heading(h, t.t("Event covers")),
      h.div.class("mt-4").children(
        CheckboxInput(h, {
          ...base,
          checked: values.eventCoverButtonsAtBottom,
          help: t.t(
            "Shows print and venue map buttons in a horizontal row at the bottom right of event covers."
          ),
          label: t.t("Place event cover buttons at the bottom right"),
          name: "event_cover_buttons_at_bottom",
        })
      ),
      h.div.class("mt-6").children(
        ImageDropzone(h, {
          accept: LOGO_ACCEPT,
          clear: messages.cleared,
          errors: errorsFor(errors, "logo", t),
          fit: "contain",
          help: t.t(
            "Shown on the printable schedule. Max 8 MB. JPG, PNG, WebP, AVIF, or SVG."
          ),
          id: LOGO_INPUT_ID,
          label: t.t("Logo"),
          name: "logo",
          picked: messages.picked,
          shown: shownImage(flags.logo, options.logo),
          t,
        })
      ),
      Heading(h, t.t("Encounters")),
      h.div.class("mt-4").children(
        RadioInput(h, {
          ...base,
          choices: [
            {
              label: t.t("Nobody (encounters are off here)"),
              value: "none",
            },
            { label: t.t("Sphere managers only"), value: "managers" },
            { label: t.t("Everyone"), value: "everyone" },
          ],
          help: t.t(
            "Encounters are small meetups organized by hand. Public ones are listed for everyone on the events page."
          ),
          label: t.t("Who may organize encounters"),
          name: "encounters_policy",
          value: values.encountersPolicy,
        })
      ),
      needsConfirmation(errors) &&
        h.div
          .attr("role", "alert")
          .class("alert alert-warning text-sm mt-6")
          .children(
            h.p
              .class("font-medium")
              .children(t.t("This sphere already has encounters.")),
            h.p.children(
              t.t(
                "Turning them off hides them from everyone. Save again to confirm."
              )
            )
          )
    );
};

export const SphereSettingsIsland = Html.component({
  message: SphereSettingsMessage,
  model: Schema.Struct({
    errors: Schema.Array(FormError),
    isSaving: Schema.Boolean,
    logo: ImageStateSchema,
  }),
  name: "SphereSettingsIsland",
  props: SphereSettingsProps,
}).make({
  init: () => ({ errors: [], isSaving: false, logo: untouched }),
  update: {
    Chosen: ($, picked) => $.evolve({ logo: { cleared: false, picked } }),
    Cleared: ($) => $.evolve({ logo: { cleared: true, picked: null } }),
    Failed: ($, { errors }) =>
      $.evolve({
        errors,
        isSaving: false,
        logo: keptAfter($.model.logo, { errors, field: "logo" }),
      }),
    FailedRead: ($) => $.model,
    Finished: ($) => $.model,
    Picked: ($) => $.evolve({}).run(ReadSphereLogo.make()),
    Submitted: ($, { entries }) =>
      $.model.isSaving
        ? $.evolve({})
        : $.evolve({ errors: [], isSaving: true }).run(
            SaveSphereSettings.make({
              confirmedEncountersDisable: needsConfirmation($.model.errors),
              locale: $.props.locale,
              logo: sentImage($.model.logo),
              logoClear: $.model.logo.cleared,
              values: sphereValuesOf(entries),
            })
          ),
  },
  view: (h, model) =>
    SphereForm(h, {
      errors: model.errors,
      flags: h.props,
      logo: model.logo,
      messages: {
        cleared: SphereSettingsMessage.Cleared(),
        picked: SphereSettingsMessage.Picked(),
        submitted: ({ entries }) =>
          SphereSettingsMessage.Submitted({ entries }),
      },
      t: translator(h.props.locale),
    }),
});
