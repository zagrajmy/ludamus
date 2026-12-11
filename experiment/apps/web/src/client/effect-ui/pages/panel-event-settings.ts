import { FormError } from "@zagrajmy/core/panel/form-error";
import { Effect, Option, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import type { View } from "effect/ui";
import { Html } from "effect/ui/html";

import type { Translator } from "../../../ui/i18n.js";
import { Locale, translator } from "../../../ui/i18n.js";
import { checkOutline } from "../../../ui/icons.js";
import type { PanelCurrentEvent } from "../../panel/chrome.js";
import { eventPath } from "../../panel/chrome.js";
import { errorsFor } from "../../panel/errors.js";
import {
  EventSettingsFlags,
  EventSettingsValues,
} from "../../panel/settings/flags.js";
import type { SphereDefaults } from "../../panel/settings/flags.js";
import {
  IMAGE_ACCEPT,
  ImageDropzone,
  readPickedImage,
} from "../kit/dropzone.js";
import type { DropzoneFit, ShownImage } from "../kit/dropzone.js";
import { inputLook, labelLook, selectLook } from "../kit/form.js";
import { Icon } from "../kit/icon.js";
import { TabShell } from "../kit/tabs.js";
import { Textarea } from "../kit/textarea.js";
import { IslandSlot } from "../shell/islands.js";
import type { PanelPageView } from "./panel-view.js";

const FORM_ID = "settings-form";

const COVER_INPUT_ID = "id_cover_image";

const LOGO_INPUT_ID = "id_logo";

const LOGO_ACCEPT = IMAGE_ACCEPT;

export const settingsTabs = (
  slug: string,
  t: Translator,
  activeKey = "general"
) =>
  [
    { key: "general", label: t.t("General"), rest: "settings/" },
    {
      key: "proposals",
      label: t.t("Call for proposals"),
      rest: "settings/proposals/",
    },
    {
      key: "availability",
      label: t.t("Availability windows"),
      rest: "settings/availability/",
    },
    {
      key: "enrollment",
      label: t.t("Enrollment"),
      rest: "settings/enrollment/",
    },
    { key: "discounts", label: t.t("Discounts"), rest: "settings/discounts/" },
    { key: "display", label: t.t("Display"), rest: "settings/display/" },
    {
      key: "integrations",
      label: t.t("Integrations"),
      rest: "settings/integrations/",
    },
    { key: "mcp", label: t.t("MCP access"), rest: "settings/mcp/" },
  ].map((tab) => ({
    active: tab.key === activeKey,
    href: eventPath(slug, tab.rest),
    key: tab.key,
    label: tab.label,
  }));

export const eventSettingsView = <M>(
  h: Html.H<M>,
  options: Readonly<{ event: PanelCurrentEvent; t: Translator }>
): PanelPageView<M> => {
  const { event, t } = options;

  return {
    content: [
      TabShell(h, {
        body: [IslandSlot(h, "event-settings")],
        tabs: settingsTabs(event.slug, t),
      }),
    ],
    header: {
      actions: h.button
        .attrs({ form: FORM_ID, type: "submit" })
        .class("btn btn-primary px-4 py-2 text-sm")
        .children(
          Icon(h, checkOutline, "w-4 h-4"),
          h.span.class("btn-label").children(t.t("Save Settings"))
        ),
      subtitle: [event.name],
      title: t.t("Event Settings"),
    },
  };
};

const Messages = <M>(
  h: Html.H<M>,
  options: Readonly<{
    errors: readonly string[];
    help: string | undefined;
    id: string;
  }>
) => [
  options.help !== undefined &&
    h.p
      .id(`${options.id}_help`)
      .class("text-xs mt-1 text-foreground-muted")
      .children(options.help),
  ...options.errors.map((error) =>
    h.p.key(error).class("text-xs mt-1 text-danger").children(error)
  ),
];

type FieldSpec = Readonly<{
  errors: readonly FormError[];
  help?: string;
  label: string;
  name: string;
  t: Translator;
}>;

const fieldAttrs = (spec: FieldSpec, errors: readonly string[]) => ({
  "aria-describedby":
    spec.help === undefined ? undefined : `id_${spec.name}_help`,
  "aria-invalid": errors.length > 0 ? ("true" as const) : undefined,
  name: spec.name,
});

const Field = <M>(
  h: Html.H<M>,
  spec: FieldSpec,
  control: (errors: readonly string[]) => View.Input<M>
) => {
  const errors = errorsFor(spec.errors, spec.name, spec.t);

  return h.div
    .class("flex flex-col gap-y-0.5")
    .children(
      h.label
        .attr("for", `id_${spec.name}`)
        .class(`${labelLook} mb-1`)
        .children(spec.label),
      control(errors),
      Messages(h, { errors, help: spec.help, id: `id_${spec.name}` })
    );
};

const TextInput = <M>(
  h: Html.H<M>,
  spec: FieldSpec & Readonly<{ type?: string; value: string }>
) =>
  Field(h, spec, (errors) =>
    h.input
      .id(`id_${spec.name}`)
      .attrs({
        ...fieldAttrs(spec, errors),
        type: spec.type ?? "text",
        value: spec.value,
      })
      .class(inputLook)
  );

const TextArea = <M>(
  h: Html.H<M>,
  spec: FieldSpec & Readonly<{ rows: number; value: string }>
) =>
  Field(h, spec, (errors) =>
    Textarea(h, spec.value)
      .id(`id_${spec.name}`)
      .attrs({ ...fieldAttrs(spec, errors), rows: String(spec.rows) })
      .class(`${inputLook} leading-relaxed`)
  );

type Choice = Readonly<{ label: string; value: string }>;

const SelectInput = <M>(
  h: Html.H<M>,
  spec: FieldSpec & Readonly<{ choices: readonly Choice[]; value: string }>
) =>
  Field(h, spec, (errors) =>
    h.select
      .id(`id_${spec.name}`)
      .attrs(fieldAttrs(spec, errors))
      .class(selectLook)
      .children(
        spec.choices.map((choice) =>
          h.option
            .key(choice.value)
            .attr("value", choice.value)
            .selected(choice.value === spec.value)
            .children(choice.label)
        )
      )
  );

export const RadioInput = <M>(
  h: Html.H<M>,
  spec: FieldSpec & Readonly<{ choices: readonly Choice[]; value: string }>
) => {
  const errors = errorsFor(spec.errors, spec.name, spec.t);

  return h.fieldset.class("flex flex-col gap-y-2").children(
    h.legend.class(`${labelLook} mb-1`).children(spec.label),
    spec.choices.map((choice, index) =>
      h.label
        .key(choice.value)
        .class("flex items-start gap-2 text-sm text-foreground cursor-pointer")
        .children(
          h.input
            .id(`id_${spec.name}_${String(index)}`)
            .attrs({ name: spec.name, type: "radio", value: choice.value })
            .attr("checked", choice.value === spec.value ? "" : undefined)
            .class("mt-0.5 accent-primary"),
          h.span.children(choice.label)
        )
    ),
    Messages(h, { errors, help: spec.help, id: `id_${spec.name}` })
  );
};

export const CheckboxInput = <M>(
  h: Html.H<M>,
  spec: FieldSpec & Readonly<{ checked: boolean }>
) =>
  h.div.class("flex flex-col gap-y-0.5").children(
    h.label.class("flex items-start gap-2 cursor-pointer").children(
      h.input
        .id(`id_${spec.name}`)
        .attrs({
          "aria-describedby":
            spec.help === undefined ? undefined : `id_${spec.name}_help`,
          name: spec.name,
          type: "checkbox",
        })
        .attr("checked", spec.checked ? "" : undefined)
        .class(
          "mt-0.5 w-4 h-4 rounded border border-border accent-primary shrink-0"
        ),
      h.span.class("text-sm font-medium text-foreground").children(spec.label)
    ),
    Messages(h, {
      errors: errorsFor(spec.errors, spec.name, spec.t),
      help: spec.help,
      id: `id_${spec.name}`,
    })
  );

const Card = <M>(
  h: Html.H<M>,
  title: string,
  body: View.Children<M, never>,
  bodyClass = "space-y-6"
) =>
  h.div
    .class("card")
    .children(
      h.div
        .class("card-body")
        .children(
          h.h3
            .class("text-lg font-semibold text-foreground mb-6")
            .children(title),
          h.div.class(bodyClass).children(body)
        )
    );

const followSphere = (
  t: Translator,
  inherited: string,
  on: string,
  off: string
): readonly Choice[] => [
  {
    label: t.t("Use sphere default (currently: {})").replace("{}", inherited),
    value: "",
  },
  { label: on, value: "true" },
  { label: off, value: "false" },
];

export type Picked = Readonly<{
  dataUrl: string;
  name: string;
  previewUrl: string;
}>;

export type ImageState = Readonly<{ cleared: boolean; picked: Picked | null }>;

export const shownImage = (
  stored: Option.Option<Readonly<{ name: string; url: string }>>,
  state: ImageState
): ShownImage => {
  if (state.picked !== null) {
    return Option.some({
      name: state.picked.name,
      url: state.picked.previewUrl,
    });
  }

  return state.cleared ? Option.none() : stored;
};

export type FormMessages<M> = Readonly<{
  cleared: (field: ImageField) => M;
  picked: (field: ImageField) => M;
  submitted: (
    payload: Readonly<{ entries: readonly (readonly [string, string])[] }>
  ) => M;
}>;

export const ImageInput = <M>(
  h: Html.H<M>,
  options: Readonly<{
    accept: string;
    errors: readonly FormError[];
    field: ImageField;
    fit: DropzoneFit;
    help: string;
    id: string;
    label: string;
    messages: FormMessages<M>;
    name: string;
    shown: ShownImage;
    t: Translator;
  }>
) =>
  ImageDropzone(h, {
    accept: options.accept,
    clear: options.messages.cleared(options.field),
    errors: errorsFor(options.errors, options.name, options.t),
    fit: options.fit,
    help: options.help,
    id: options.id,
    label: options.label,
    name: options.name,
    picked: options.messages.picked(options.field),
    shown: options.shown,
    t: options.t,
  });

const inheritedLabels = (defaults: SphereDefaults, t: Translator) => ({
  facilitatorEdit: defaults.allowFacilitatorSessionEdit
    ? t.t("allowed")
    : t.t("disallowed"),
  parley: defaults.parleyEventsEnabled
    ? t.tc("event chat", "on")
    : t.tc("event chat", "off"),
  space: defaults.requireSessionSpace ? t.t("required") : t.t("optional"),
});

const SettingsForm = <M>(
  h: Html.H<M>,
  options: Readonly<{
    cover: ImageState;
    errors: readonly FormError[];
    flags: EventSettingsFlags;
    logo: ImageState;
    messages: FormMessages<M>;
    t: Translator;
  }>
) => {
  const { errors, flags, messages, t } = options;
  const { values } = flags;
  const inherited = inheritedLabels(flags.sphereDefaults, t);
  const base = { errors, t };

  const generalErrors = errors
    .filter((error) => error.field === "")
    .map((error) =>
      h.div
        .key(error.msgid)
        .class("alert alert-danger text-sm mb-4")
        .children(t.t(error.msgid, error.vars))
    );

  return h.form
    .id(FORM_ID)
    .attrs({ enctype: "multipart/form-data", method: "post" })
    .class("max-w-2xl")
    .on("submit", messages.submitted)
    .children(
      generalErrors,
      h.div.class("space-y-6").children(
        Card(h, t.t("Basic Information"), [
          h.div.children(
            h.label
              .attr("for", "id_name")
              .class("block text-sm font-medium text-foreground-secondary mb-1")
              .children(t.t("Event Name")),
            h.input
              .id("id_name")
              .attrs({
                name: "name",
                required: "",
                type: "text",
                value: values.name,
              })
              .class(
                "w-full border border-border rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary"
              ),
            Messages(h, {
              errors: errorsFor(errors, "name", t),
              help: undefined,
              id: "id_name",
            })
          ),
          ImageInput(h, {
            accept: IMAGE_ACCEPT,
            errors,
            field: "cover",
            fit: "cover",
            help: t.t(
              "1920×1080 (16:9) works best. We crop the top and bottom, so keep the subject in the middle and leave text out. Max 8 MB. JPG, PNG, WebP, or AVIF."
            ),
            id: COVER_INPUT_ID,
            label: t.t("Cover image"),
            messages,
            name: "cover_image",
            shown: shownImage(flags.cover, options.cover),
            t,
          }),
          TextInput(h, {
            ...base,
            help: t.t("URL identifier for this event. Must be unique."),
            label: t.t("Slug"),
            name: "slug",
            value: values.slug,
          }),
          TextArea(h, {
            ...base,
            help: t.t("Aim for about 230 characters."),
            label: t.t("Description"),
            name: "description",
            rows: 3,
            value: values.description,
          }),
          TextArea(h, {
            ...base,
            help: t.t(
              "Venue address, two lines at most. Shown with a map link."
            ),
            label: t.t("Address"),
            name: "address",
            rows: 2,
            value: values.address,
          }),
          ImageInput(h, {
            accept: LOGO_ACCEPT,
            errors,
            field: "logo",
            fit: "contain",
            help: t.t(
              "Shown on the printable schedule. Max 8 MB. JPG, PNG, WebP, AVIF, or SVG."
            ),
            id: LOGO_INPUT_ID,
            label: t.t("Logo"),
            messages,
            name: "logo",
            shown: shownImage(flags.logo, options.logo),
            t,
          }),
        ]),
        Card(
          h,
          t.t("Visibility"),
          [
            RadioInput(h, {
              ...base,
              choices: [
                {
                  label: t.t(
                    "Link only: anyone with the link can open it; never listed or announced"
                  ),
                  value: "link_only",
                },
                {
                  label: t.t("Public now: listed and announced to followers"),
                  value: "public_now",
                },
                {
                  label: t.t(
                    "Publish at a set time: listed and announced from then"
                  ),
                  value: "scheduled",
                },
              ],
              label: t.t("Who can see the event"),
              name: "publication",
              value: values.publication,
            }),
            h.div
              .class(
                "hidden group-has-[input[value=scheduled]:checked]/visibility:block"
              )
              .children(
                TextInput(h, {
                  ...base,
                  help: t.t(
                    "Leave empty to keep the event hidden until you pick a time."
                  ),
                  label: t.t("Publish at"),
                  name: "publication_time",
                  type: "datetime-local",
                  value: values.publicationTime,
                })
              ),
          ],
          "group/visibility space-y-6"
        ),
        Card(
          h,
          t.t("Event Dates"),
          [
            TextInput(h, {
              ...base,
              label: t.t("Start time"),
              name: "start_time",
              type: "datetime-local",
              value: values.startTime,
            }),
            TextInput(h, {
              ...base,
              label: t.t("End time"),
              name: "end_time",
              type: "datetime-local",
              value: values.endTime,
            }),
          ],
          "grid grid-cols-1 sm:grid-cols-2 gap-6"
        ),
        Card(h, t.t("Facilitator permissions"), [
          SelectInput(h, {
            ...base,
            choices: followSphere(
              t,
              inherited.facilitatorEdit,
              t.t("Allow"),
              t.t("Disallow")
            ),
            label: t.t("Facilitators editing their own sessions"),
            name: "allow_facilitator_session_edit",
            value: values.allowFacilitatorSessionEdit,
          }),
        ]),
        Card(h, t.t("Spaces"), [
          SelectInput(h, {
            ...base,
            choices: followSphere(
              t,
              inherited.space,
              t.t("Required"),
              t.t("Optional")
            ),
            help: t.t(
              "Optional suits a meetup that only needs a time: sessions can be placed without a room."
            ),
            label: t.t("A space for every scheduled session"),
            name: "require_session_space",
            value: values.requireSessionSpace,
          }),
        ]),
        Card(h, t.t("Schedule confirmation"), [
          CheckboxInput(h, {
            ...base,
            checked: values.autoConfirmSessions,
            help: t.t(
              "When on, a program item is confirmed the moment it is placed on the schedule. Turn off to confirm items manually."
            ),
            label: t.t("Automatically confirm program items once scheduled"),
            name: "auto_confirm_sessions",
          }),
        ]),
        Card(h, t.t("Session cards"), [
          CheckboxInput(h, {
            ...base,
            checked: values.useSessionCoverPlaceholders,
            help: t.t(
              "When off, sessions without uploaded images are shown as text-only cards."
            ),
            label: t.t(
              "Use placeholder images for sessions without a cover image"
            ),
            name: "use_session_cover_placeholders",
          }),
        ]),
        Card(h, t.t("Attendee label"), [
          CheckboxInput(h, {
            ...base,
            checked: values.useParticipantsLabel,
            help: t.t(
              "Turn on for non-gaming events so the public page counts participants rather than players."
            ),
            label: t.t(
              'Label the attendee count "Participants" instead of "Players"'
            ),
            name: "use_participants_label",
          }),
        ]),
        Card(h, t.t("Chat"), [
          SelectInput(h, {
            ...base,
            choices: followSphere(
              t,
              inherited.parley,
              t.tc("event chat", "On"),
              t.tc("event chat", "Off")
            ),
            label: t.t("Event chat"),
            name: "parley_enabled",
            value: values.parleyEnabled,
          }),
        ])
      )
    );
};

export const ImageField = Schema.Literals(["cover", "logo"]);

export type ImageField = typeof ImageField.Type;

const inputIdOf = (field: ImageField) =>
  field === "cover" ? COVER_INPUT_ID : LOGO_INPUT_ID;

export const EventSettingsMessage = UiSchema.TaggedEnum({
  Cleared: { field: ImageField },
  Chosen: {
    dataUrl: Schema.String,
    field: ImageField,
    name: Schema.String,
    previewUrl: Schema.String,
  },
  Failed: { errors: Schema.Array(FormError) },
  FailedRead: {},
  Finished: {},
  Picked: { field: ImageField },
  Submitted: {
    entries: Schema.Array(Schema.Tuple([Schema.String, Schema.String])),
  },
});

export const EventSettingsProps = Schema.Struct({
  ...EventSettingsFlags.fields,
  locale: Locale,
});

export const ReadPickedImage = Command.make(
  "ReadPickedImage",
  { args: { field: ImageField } },
  ({ field }) =>
    readPickedImage(inputIdOf(field)).pipe(
      Effect.map((image) => EventSettingsMessage.Chosen({ ...image, field })),
      Effect.orElseSucceed(() => EventSettingsMessage.FailedRead())
    )
);

const PickedImage = Schema.NullOr(
  Schema.Struct({ dataUrl: Schema.String, name: Schema.String })
);

const saveModule = import("../panel/save-event-settings.js");

export const SaveEventSettings = Command.make(
  "SaveEventSettings",
  {
    args: {
      coverImage: PickedImage,
      coverImageClear: Schema.Boolean,
      eventSlug: Schema.String,
      locale: Locale,
      logo: PickedImage,
      logoClear: Schema.Boolean,
      values: EventSettingsValues,
    },
  },
  ({ locale, ...request }) =>
    Effect.promise(() => saveModule).pipe(
      Effect.flatMap(({ saveEventSettings }) =>
        saveEventSettings({ request, translator: translator(locale) })
      ),
      Effect.map(({ errors }) =>
        errors.length === 0
          ? EventSettingsMessage.Finished()
          : EventSettingsMessage.Failed({ errors })
      )
    )
);

const entryOf = (
  entries: readonly (readonly [string, string])[],
  field: string
) => entries.find(([name]) => name === field)?.[1] ?? "";

const overrideOf = (raw: string) =>
  Option.getOrElse(
    Schema.decodeUnknownOption(EventSettingsValues.fields.parleyEnabled)(raw),
    () => "" as const
  );

export const eventSettingsValuesOf = (
  entries: readonly (readonly [string, string])[]
): EventSettingsValues => ({
  address: entryOf(entries, "address"),
  allowFacilitatorSessionEdit: overrideOf(
    entryOf(entries, "allow_facilitator_session_edit")
  ),
  autoConfirmSessions: entries.some(
    ([name]) => name === "auto_confirm_sessions"
  ),
  description: entryOf(entries, "description"),
  endTime: entryOf(entries, "end_time"),
  name: entryOf(entries, "name"),
  parleyEnabled: overrideOf(entryOf(entries, "parley_enabled")),
  publication: entryOf(entries, "publication"),
  publicationTime: entryOf(entries, "publication_time"),
  requireSessionSpace: overrideOf(entryOf(entries, "require_session_space")),
  slug: entryOf(entries, "slug"),
  startTime: entryOf(entries, "start_time"),
  useParticipantsLabel: entries.some(
    ([name]) => name === "use_participants_label"
  ),
  useSessionCoverPlaceholders: entries.some(
    ([name]) => name === "use_session_cover_placeholders"
  ),
});

export const sentImage = (state: ImageState) =>
  state.picked === null
    ? null
    : { dataUrl: state.picked.dataUrl, name: state.picked.name };

export const ImageStateSchema = Schema.Struct({
  cleared: Schema.Boolean,
  picked: Schema.NullOr(
    Schema.Struct({
      dataUrl: Schema.String,
      name: Schema.String,
      previewUrl: Schema.String,
    })
  ),
});

export const untouched: ImageState = { cleared: false, picked: null };

export const keptAfter = (
  image: ImageState,
  options: Readonly<{ errors: readonly FormError[]; field: string }>
): ImageState =>
  options.errors.some((error) => error.field === options.field)
    ? untouched
    : image;

export const EventSettingsIsland = Html.component({
  message: EventSettingsMessage,
  model: Schema.Struct({
    cover: ImageStateSchema,
    errors: Schema.Array(FormError),
    isSaving: Schema.Boolean,
    logo: ImageStateSchema,
  }),
  name: "EventSettingsIsland",
  props: EventSettingsProps,
}).make({
  init: () => ({
    cover: untouched,
    errors: [],
    isSaving: false,
    logo: untouched,
  }),
  update: {
    Chosen: ($, { field, ...picked }) =>
      field === "cover"
        ? $.evolve({ cover: { cleared: false, picked } })
        : $.evolve({ logo: { cleared: false, picked } }),
    Cleared: ($, { field }) =>
      field === "cover"
        ? $.evolve({ cover: { cleared: true, picked: null } })
        : $.evolve({ logo: { cleared: true, picked: null } }),
    Failed: ($, { errors }) =>
      $.evolve({
        cover: keptAfter($.model.cover, { errors, field: "cover_image" }),
        errors,
        isSaving: false,
        logo: keptAfter($.model.logo, { errors, field: "logo" }),
      }),
    FailedRead: ($) => $.model,
    Finished: ($) => $.model,
    Picked: ($, { field }) => $.evolve({}).run(ReadPickedImage.make({ field })),
    Submitted: ($, { entries }) =>
      $.model.isSaving
        ? $.evolve({})
        : $.evolve({ errors: [], isSaving: true }).run(
            SaveEventSettings.make({
              coverImage: sentImage($.model.cover),
              coverImageClear: $.model.cover.cleared,
              eventSlug: $.props.eventSlug,
              locale: $.props.locale,
              logo: sentImage($.model.logo),
              logoClear: $.model.logo.cleared,
              values: eventSettingsValuesOf(entries),
            })
          ),
  },
  view: (h, model) =>
    SettingsForm(h, {
      cover: model.cover,
      errors: model.errors,
      flags: h.props,
      logo: model.logo,
      messages: {
        cleared: (field) => EventSettingsMessage.Cleared({ field }),
        picked: (field) => EventSettingsMessage.Picked({ field }),
        submitted: ({ entries }) => EventSettingsMessage.Submitted({ entries }),
      },
      t: translator(h.props.locale),
    }),
});
