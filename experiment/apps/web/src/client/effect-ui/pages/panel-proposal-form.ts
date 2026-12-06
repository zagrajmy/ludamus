import { FormError } from "@zagrajmy/core/panel/form-error";
import { Effect, Option, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import type { View } from "effect/ui";
import { Html } from "effect/ui/html";

import { cx } from "../../../ui/cx.js";
import type { Translator } from "../../../ui/i18n.js";
import { Locale, translator } from "../../../ui/i18n.js";
import {
  arrowUpTrayOutline,
  checkOutline,
  plusOutline,
  xMarkOutline,
} from "../../../ui/icons.js";
import type { PanelCurrentEvent } from "../../panel/chrome.js";
import { errorsFor } from "../../panel/errors.js";
import { durationLabel } from "../../panel/proposals/duration.js";
import {
  ProposalFormFlags,
  ProposalFormValues,
} from "../../panel/proposals/flags.js";
import { LinkButton } from "../kit/button.js";
import { inputLook, labelLook, selectLook } from "../kit/form.js";
import { Icon } from "../kit/icon.js";
import { IslandSlot } from "../shell/islands.js";
import type { PanelPageView } from "./panel-view.js";

const IMAGE_ACCEPT = "image/jpeg,image/png,image/webp,image/avif";

const COVER_INPUT_ID = "id_cover_image";

const textareaLook = `${inputLook} leading-relaxed`;

export const proposalFormView = <M>(
  h: Html.H<M>,
  options: Readonly<{
    event: PanelCurrentEvent;
    flags: ProposalFormFlags;
    t: Translator;
  }>
): PanelPageView<M> => {
  const { event, flags, t } = options;
  const isEdit = Option.isSome(flags.proposalId);

  return {
    content: [IslandSlot(h, "proposal-form")],
    header: {
      actions: h.div.class("flex items-center space-x-3").children(
        LinkButton(h, {
          href: flags.cancelUrl,
          text: t.t("Cancel"),
          variant: "secondary",
        }),
        h.button
          .attrs({ form: "proposal-form", type: "submit" })
          .class("btn btn-primary px-4 py-2 text-sm")
          .children(
            Icon(h, isEdit ? checkOutline : plusOutline, "w-4 h-4"),
            h.span
              .class("btn-label")
              .children(isEdit ? t.t("Save") : t.t("Create Proposal"))
          )
      ),
      subtitle: [`${event.name} · ${t.t("Proposals")}`],
      title: isEdit ? flags.savedTitle : t.t("New Proposal"),
    },
  };
};

const FieldLabel = <M>(
  h: Html.H<M>,
  options: Readonly<{
    forId: string;
    required: boolean;
    t: Translator;
    text: string;
  }>
) =>
  h.label
    .attr("for", options.forId)
    .class(`${labelLook} mb-1`)
    .children(
      options.text,
      options.required && [
        h.span.attr("aria-hidden", "true").class("text-danger").children("*"),
        h.span.class("sr-only").children(`(${options.t.t("required")})`),
      ]
    );

const Messages = <M>(
  h: Html.H<M>,
  options: Readonly<{
    errors: readonly string[];
    help: string | undefined;
    id: string;
  }>
) => [
  options.help !== undefined &&
    options.errors.length === 0 &&
    h.p
      .id(`${options.id}_help`)
      .class("text-xs mt-1 text-foreground-muted")
      .children(options.help),
  ...options.errors.map((error) =>
    h.p.key(error).class("text-xs mt-1 text-danger").children(error)
  ),
];

const describedAttrs = (
  options: Readonly<{
    errors: readonly string[];
    help: string | undefined;
    id: string;
  }>
) => ({
  "aria-describedby":
    options.help !== undefined && options.errors.length === 0
      ? `${options.id}_help`
      : undefined,
  "aria-invalid": options.errors.length > 0 ? ("true" as const) : undefined,
});

type FieldSpec = Readonly<{
  errors: readonly FormError[];
  help?: string;
  label: string;
  name: string;
  required?: boolean;
  t: Translator;
  type?: string;
  value: string;
}>;

const TextInput = <M>(h: Html.H<M>, spec: FieldSpec) => {
  const id = `id_${spec.name}`;
  const errors = errorsFor(spec.errors, spec.name, spec.t);
  const described = { errors, help: spec.help, id };

  return h.div.class("flex flex-col gap-y-0.5 not-last:mb-4").children(
    FieldLabel(h, {
      forId: id,
      required: spec.required ?? false,
      t: spec.t,
      text: spec.label,
    }),
    h.input
      .id(id)
      .attrs({
        ...describedAttrs(described),
        name: spec.name,
        type: spec.type ?? "text",
        value: spec.value,
      })
      .class(inputLook),
    Messages(h, described)
  );
};

const TextareaInput = <M>(h: Html.H<M>, spec: FieldSpec) => {
  const id = `id_${spec.name}`;
  const errors = errorsFor(spec.errors, spec.name, spec.t);
  const described = { errors, help: spec.help, id };

  return h.div.class("flex flex-col gap-y-0.5 not-last:mb-4").children(
    FieldLabel(h, {
      forId: id,
      required: spec.required ?? false,
      t: spec.t,
      text: spec.label,
    }),
    h.textarea
      .id(id)
      .attrs({
        ...describedAttrs(described),
        name: spec.name,
        rows: "5",
      })
      .value(spec.value)
      .class(textareaLook),
    Messages(h, described)
  );
};

const checkbox = <M>(
  h: Html.H<M>,
  options: Readonly<{ checked: boolean; name: string; value: number }>
) =>
  h.input
    .attrs({
      name: options.name,
      type: "checkbox",
      value: String(options.value),
    })
    .attr("checked", options.checked ? "" : undefined)
    .class(
      "w-4 h-4 rounded border border-border accent-primary shrink-0 cursor-pointer"
    );

const CheckboxRow = <M>(
  h: Html.H<M>,
  options: Readonly<{
    checked: boolean;
    hidden: boolean;
    label: string;
    name: string;
    onClick?: M;
    value: number;
  }>
) =>
  h.label
    .key(`${options.name}-${options.value}`)
    .class(
      cx(
        "flex items-center gap-2 text-sm py-3 rounded-md hover:bg-foreground/5",
        options.hidden && "hidden"
      )
    )
    .children(
      options.onClick === undefined
        ? checkbox(h, options)
        : checkbox(h, options).on("click", options.onClick),
      options.label
    );

type CoverView = Option.Option<Readonly<{ name: string; url: string }>>;

const CoverPreview = <M>(
  h: Html.H<M>,
  options: Readonly<{
    clear: M;
    image: Readonly<{ name: string; url: string }>;
    t: Translator;
  }>
) =>
  h.div
    .attr("data-dropzone-selected", "")
    .class(
      "pointer-events-none absolute -inset-px z-10 block rounded-[inherit] overflow-hidden"
    )
    .children(
      h.img
        .attrs({
          alt: "",
          "data-dropzone-preview": "",
          height: "400",
          src: options.image.url,
          width: "800",
        })
        .class("absolute inset-0 w-full h-full object-cover"),
      h.div
        .class(
          "absolute inset-x-0 bottom-0 flex items-baseline justify-between gap-3 pt-28 pb-2 px-3 scrim-t"
        )
        .children(
          h.p
            .attr("data-dropzone-name", "")
            .class("min-w-0 truncate text-sm font-medium text-white")
            .children(options.image.name)
        ),
      h.div
        .attrs({ "aria-hidden": "true", "data-dropzone-safe-zone": "" })
        .class(
          "pointer-events-none absolute inset-y-[36%] rounded-sm border border-dashed border-white/70 drop-shadow-[0_0_1px_rgba(0,0,0,0.7)] inset-x-[2%]"
        ),
      h.button
        .attrs({
          "aria-label": options.t.t("Remove image"),
          "data-dropzone-clear": "",
          type: "button",
        })
        .class(
          "pointer-events-auto absolute top-2 right-2 p-1.5 rounded-md text-white hover:bg-white/15 transition-colors shrink-0"
        )
        .on("click", options.clear)
        .children(Icon(h, xMarkOutline, "w-4 h-4"))
    );

const CoverDropzone = <M>(
  h: Html.H<M>,
  options: Readonly<{
    clear: M;
    errors: readonly string[];
    picked: M;
    shown: CoverView;
    t: Translator;
  }>
) => {
  const { errors, shown, t } = options;
  const state = Option.isSome(shown) ? "image" : "empty";

  return h.div.class("flex flex-col gap-y-0.5 not-last:mb-4").children(
    FieldLabel(h, {
      forId: COVER_INPUT_ID,
      required: false,
      t,
      text: t.t("Cover image"),
    }),
    h.label
      .attrs({
        "data-dropzone": "",
        "data-state": state,
        for: COVER_INPUT_ID,
      })
      .class(
        "group relative flex flex-col w-full items-center justify-center cursor-pointer overflow-hidden has-[input[aria-invalid=true]]:border-danger min-h-44 sm:min-h-48 px-4 py-6 bg-bg-tertiary border border-border rounded-lg transition-colors hover:bg-bg-secondary hover:border-primary/40 data-[state=image]:min-h-0 data-[state=image]:aspect-video"
      )
      .children(
        h.input
          .id(COVER_INPUT_ID)
          .attrs({
            accept: IMAGE_ACCEPT,
            "aria-invalid": errors.length > 0 ? ("true" as const) : undefined,
            "aria-label": t.t("Cover image"),
            "data-dropzone-input": "",
            name: "cover_image",
            type: "file",
          })
          .class("absolute inset-0 w-full h-full opacity-0 cursor-pointer")
          .on("change", options.picked),
        h.div
          .attr("data-dropzone-empty", "")
          .class(
            cx(
              "pointer-events-none flex-col items-center text-center",
              state === "empty" ? "flex" : "hidden"
            )
          )
          .children(
            h.span
              .class(
                "mb-3 inline-flex items-center justify-center w-11 h-11 rounded-full bg-bg-secondary text-foreground-secondary border border-border"
              )
              .children(Icon(h, arrowUpTrayOutline, "w-5 h-5")),
            h.p
              .class("text-sm text-foreground")
              .children(
                h.span
                  .class("font-semibold text-primary")
                  .children(t.t("Click to upload")),
                " ",
                h.span
                  .class("text-foreground-secondary")
                  .children(t.t("or drag and drop"))
              ),
            errors
              .slice(0, 1)
              .map((error) =>
                h.p
                  .key(error)
                  .attr("data-dropzone-error", "")
                  .class("mt-2 text-sm font-medium text-danger")
                  .children(error)
              )
          ),
        Option.match(shown, {
          onNone: () => false,
          onSome: (image) =>
            CoverPreview(h, { clear: options.clear, image, t }),
        })
      ),
    h.p
      .id("id_cover_image_help")
      .class("text-xs mt-1 text-foreground-muted")
      .children(
        t.t(
          "1920×1080 (16:9) works best. We crop the top and bottom, so keep the subject in the middle and leave text out. Max 8 MB. JPG, PNG, WebP, or AVIF."
        )
      )
  );
};

export const ProposalFormMessage = UiSchema.TaggedEnum({
  ChangedCategory: { value: Schema.String },
  ChangedSearch: { value: Schema.String },
  ChosenCover: { dataUrl: Schema.String, name: Schema.String },
  ClearedCover: {},
  Failed: { errors: Schema.Array(FormError) },
  FailedReadCover: {},
  Finished: {},
  PickedCover: {},
  Submitted: {
    entries: Schema.Array(Schema.Tuple([Schema.String, Schema.String])),
  },
  ToggledFacilitator: { id: Schema.Int },
});

export const ProposalFormProps = Schema.Struct({
  ...ProposalFormFlags.fields,
  locale: Locale,
});

export class CoverUnreadable extends Schema.TaggedError<
  CoverUnreadable,
  { readonly brand: unique symbol }
>()("CoverUnreadable", {
  reason: Schema.Literals(["NoFilePicked", "UnreadableFile"]),
}) {}

const readCover = Effect.callback<
  Readonly<{ dataUrl: string; name: string }>,
  CoverUnreadable
>((resume) => {
  const file = document.querySelector<HTMLInputElement>(`#${COVER_INPUT_ID}`)
    ?.files?.[0];

  if (file === undefined) {
    resume(Effect.fail(new CoverUnreadable({ reason: "NoFilePicked" })));

    return;
  }

  const reader = new FileReader();

  reader.addEventListener("load", () => {
    resume(
      Schema.decodeUnknownEffect(Schema.String)(reader.result).pipe(
        Effect.map((dataUrl) => ({ dataUrl, name: file.name })),
        Effect.mapError(() => new CoverUnreadable({ reason: "UnreadableFile" }))
      )
    );
  });

  reader.addEventListener("error", () => {
    resume(Effect.fail(new CoverUnreadable({ reason: "UnreadableFile" })));
  });

  reader.readAsDataURL(file);
});

export const ReadCover = Command.make("ReadCover", {}, () =>
  readCover.pipe(
    Effect.map(({ dataUrl, name }) =>
      ProposalFormMessage.ChosenCover({ dataUrl, name })
    ),
    Effect.orElseSucceed(() => ProposalFormMessage.FailedReadCover())
  )
);

const saveProposalModule = import("../panel/save-proposal.js");

export const SaveProposal = Command.make(
  "SaveProposal",
  {
    args: {
      coverImage: Schema.NullOr(
        Schema.Struct({ dataUrl: Schema.String, name: Schema.String })
      ),
      coverImageClear: Schema.Boolean,
      eventSlug: Schema.String,
      locale: Locale,
      next: Schema.String,
      proposalId: Schema.NullOr(Schema.Int),
      values: ProposalFormValues,
    },
  },
  ({ locale, ...request }) =>
    Effect.promise(() => saveProposalModule).pipe(
      Effect.flatMap(({ saveProposal }) =>
        saveProposal({ request, translator: translator(locale) })
      ),
      Effect.map(({ errors }) =>
        errors.length === 0
          ? ProposalFormMessage.Finished()
          : ProposalFormMessage.Failed({ errors })
      )
    )
);

const entriesOf = (
  entries: readonly (readonly [string, string])[],
  field: string
) => entries.flatMap(([name, value]) => (name === field ? [value] : []));

const entryOf = (
  entries: readonly (readonly [string, string])[],
  field: string
) => entriesOf(entries, field)[0] ?? "";

const idsOf = (
  entries: readonly (readonly [string, string])[],
  field: string
) => entriesOf(entries, field).map(Number);

export const proposalValuesOf = (
  entries: readonly (readonly [string, string])[],
  current: ProposalFormValues
) => ({
  categoryId: entryOf(entries, "category_id"),
  contactEmail: entryOf(entries, "contact_email"),
  description: entryOf(entries, "description"),
  duration: entryOf(entries, "duration"),
  durationHours: entryOf(entries, "duration_hours"),
  durationMinutes: entryOf(entries, "duration_minutes"),
  facilitatorIds: idsOf(entries, "facilitator_ids"),
  facilitatorName: entryOf(entries, "facilitator_name"),
  minAge: entryOf(entries, "min_age"),
  participantsLimit: entryOf(entries, "participants_limit"),
  timeSlotIds: current.timeSlotIds,
  title: entryOf(entries, "title"),
  trackIds: idsOf(entries, "track_ids"),
});

const DurationControl = <M>(
  h: Html.H<M>,
  options: Readonly<{
    errors: readonly FormError[];
    flags: ProposalFormFlags;
    offered: readonly string[];
    t: Translator;
  }>
) => {
  const { errors, flags, offered, t } = options;
  const hasPicker = offered.length > 0;
  const durationErrors = errorsFor(errors, "duration", t);

  return h.div.class("group").children(
    hasPicker &&
      h.div.class("flex flex-col gap-y-0.5 not-last:mb-4").children(
        FieldLabel(h, {
          forId: "id_duration",
          required: false,
          t,
          text: t.t("Duration"),
        }),
        h.select
          .id("id_duration")
          .attrs({
            ...describedAttrs({
              errors: durationErrors,
              help: undefined,
              id: "id_duration",
            }),
            name: "duration",
          })
          .class(selectLook)
          .children(
            [
              { label: "---", value: "" },
              ...offered.map((duration) => ({
                label: durationLabel(duration),
                value: duration,
              })),
              { label: t.t("Custom"), value: "custom" },
            ].map((choice) =>
              h.option
                .key(choice.value)
                .attr("value", choice.value)
                .attr(
                  "selected",
                  choice.value === flags.values.duration ? "" : undefined
                )
                .children(choice.label)
            )
          ),
        Messages(h, {
          errors: durationErrors,
          help: undefined,
          id: "id_duration",
        })
      ),
    h.fieldset
      .class(
        hasPicker ? "hidden group-has-[option:last-child:checked]:block" : ""
      )
      .children(
        h.legend
          .class(
            hasPicker
              ? "sr-only"
              : "block text-sm font-medium text-foreground-secondary mb-1"
          )
          .children(hasPicker ? t.t("Custom duration") : t.t("Duration")),
        h.div.class("grid grid-cols-2 gap-4").children(
          TextInput(h, {
            errors,
            label: t.t("Hours"),
            name: "duration_hours",
            t,
            type: "number",
            value: flags.values.durationHours,
          }),
          TextInput(h, {
            errors,
            label: t.t("Minutes"),
            name: "duration_minutes",
            t,
            type: "number",
            value: flags.values.durationMinutes,
          })
        )
      )
  );
};

type FormState = Readonly<{
  categoryId: string;
  categorySwaps: number;
  cover: Readonly<{ dataUrl: string; name: string }> | null;
  coverCleared: boolean;
  errors: readonly FormError[];
  facilitatorIds: readonly number[];
  facilitatorSearch: string;
  isSaving: boolean;
}>;

const DetailsCard = <M>(
  h: Html.H<M>,
  options: Readonly<{
    flags: ProposalFormFlags;
    messages: Readonly<{
      changedCategory: (value: string) => M;
      clearedCover: M;
      pickedCover: M;
    }>;
    state: FormState;
    t: Translator;
  }>
) => {
  const { flags, messages, state, t } = options;
  const { errors } = state;
  const categoryErrors = errorsFor(errors, "category_id", t);

  const shown: CoverView =
    state.cover === null
      ? Option.liftPredicate(
          { name: flags.coverName, url: flags.coverUrl },
          () => !state.coverCleared && flags.coverUrl !== ""
        )
      : Option.some({ name: state.cover.name, url: state.cover.dataUrl });

  return h.div.class("card").children(
    h.div.class("card-body").children(
      h.h3
        .class("text-lg font-semibold text-foreground mb-2")
        .children(t.t("Proposal Details")),
      h.div.class("space-y-6").children(
        h.div.children(
          TextInput(h, {
            errors,
            label: t.t("Title"),
            name: "title",
            required: true,
            t,
            value: flags.values.title,
          })
        ),
        h.div.children(
          h.div.class("flex items-center gap-1 mb-1").children(
            FieldLabel(h, {
              forId: "id_category_id",
              required: true,
              t,
              text: t.t("Category"),
            })
          ),
          h.select
            .id("id_category_id")
            .attrs({
              "aria-describedby":
                categoryErrors.length > 0 ? "id_category_id_errors" : undefined,
              "aria-invalid":
                categoryErrors.length > 0 ? ("true" as const) : undefined,
              name: "category_id",
            })
            .class(selectLook)
            .on("change", ({ value }) => messages.changedCategory(value))
            .children(
              h.option
                .key("")
                .attr("value", "")
                .attr("selected", state.categoryId === "" ? "" : undefined)
                .children(t.t("— Select category —")),
              flags.categories.map((category) =>
                h.option
                  .key(String(category.id))
                  .attr("value", String(category.id))
                  .attr(
                    "selected",
                    state.categoryId === String(category.id) ? "" : undefined
                  )
                  .children(category.name)
              )
            ),
          categoryErrors
            .slice(0, 1)
            .map((error) =>
              h.p
                .key(error)
                .id("id_category_id_errors")
                .class("text-xs mt-1 text-danger")
                .children(error)
            )
        ),
        h.div.children(
          CoverDropzone(h, {
            clear: messages.clearedCover,
            errors: errorsFor(errors, "cover_image", t),
            picked: messages.pickedCover,
            shown,
            t,
          })
        ),
        h.div.class("grid grid-cols-1 md:grid-cols-2 gap-4").children(
          h.div.children(
            TextInput(h, {
              errors,
              label: t.t("Presenter name"),
              name: "facilitator_name",
              required: true,
              t,
              value: flags.values.facilitatorName,
            })
          ),
          h.div.children(
            TextInput(h, {
              errors,
              label: t.t("Contact Email"),
              name: "contact_email",
              t,
              type: "email",
              value: flags.values.contactEmail,
            })
          )
        ),
        h.div.children(
          TextareaInput(h, {
            errors,
            help: t.t("Supports Markdown formatting."),
            label: t.t("Description"),
            name: "description",
            t,
            value: flags.values.description,
          })
        ),
        h.div.children(
          TextInput(h, {
            errors,
            label: t.t("Minimum Age"),
            name: "min_age",
            t,
            type: "number",
            value: flags.values.minAge,
          })
        )
      )
    )
  );
};

const FacilitatorCard = <M>(
  h: Html.H<M>,
  options: Readonly<{
    flags: ProposalFormFlags;
    onSearch: (value: string) => M;
    onToggle: (id: number) => M;
    state: FormState;
    t: Translator;
  }>
) => {
  const { flags, state, t } = options;
  const isNew = Option.isNone(flags.proposalId);
  const query = state.facilitatorSearch.toLowerCase().trim();

  const matching = flags.facilitators.filter(
    (facilitator) =>
      query !== "" && facilitator.name.toLowerCase().includes(query)
  );

  if (flags.facilitators.length === 0) {
    return (
      isNew &&
      h.div.class("card").children(
        h.div.class("card-body").children(
          h.h3
            .class("text-lg font-semibold text-foreground mb-2")
            .children(
              t.t("Facilitators"),
              h.span.class("text-danger ml-0.5").children("*")
            ),
          h.p.class("text-sm text-foreground-muted").children(
            t.t("This event has no facilitators yet."),
            h.a
              .attrs({
                href: `/panel/event/${flags.eventSlug}/facilitators/create/`,
                rel: "noopener",
                target: "_blank",
              })
              .class("text-primary underline hover:no-underline ml-1")
              .children(t.t("Create one first"))
          )
        )
      )
    );
  }

  return h.div.class("card").children(
    h.div.class("card-body").children(
      h.h3
        .class("text-lg font-semibold text-foreground mb-2")
        .children(
          t.t("Facilitators"),
          isNew && h.span.class("text-danger ml-0.5").children("*")
        ),
      h.div.class("mb-4").children(
        h.input
          .id("facilitator-search")
          .attrs({
            "aria-label": t.t("Search facilitators by name"),
            autocomplete: "off",
            placeholder: t.t("Search by name…"),
            type: "text",
          })
          .value(state.facilitatorSearch)
          .class(inputLook)
          .on("input", ({ value }) => options.onSearch(value))
      ),
      h.div
        .id("facilitator-list")
        .class("space-y-2")
        .children(
          flags.facilitators.map((facilitator) => {
            const checked = state.facilitatorIds.includes(facilitator.id);

            return CheckboxRow(h, {
              checked,
              hidden:
                !checked &&
                !matching.some((match) => match.id === facilitator.id),
              label: facilitator.name,
              name: "facilitator_ids",
              onClick: options.onToggle(facilitator.id),
              value: facilitator.id,
            });
          })
        ),
      query !== "" &&
        matching.length === 0 &&
        h.p
          .id("no-facilitators-found")
          .class("text-sm text-foreground-muted mt-2")
          .children(t.t("No facilitators match your search."))
    )
  );
};

const SessionCard = <M>(
  h: Html.H<M>,
  options: Readonly<{
    flags: ProposalFormFlags;
    state: FormState;
    t: Translator;
  }>
) => {
  const { flags, state, t } = options;

  const offered =
    flags.categories.find(
      (category) => String(category.id) === state.categoryId
    )?.durations ?? [];

  return h.div
    .key(`proposal-session-fields-${state.categorySwaps}`)
    .id("proposal-session-fields")
    .class("card")
    .children(
      h.div.class("card-body space-y-6").children(
        TextInput(h, {
          errors: state.errors,
          help: t.t("Empty or 0 = no enrollment"),
          label: t.t("Participants Limit"),
          name: "participants_limit",
          t,
          type: "number",
          value: flags.values.participantsLimit,
        }),
        DurationControl(h, { errors: state.errors, flags, offered, t })
      )
    );
};

const TracksCard = <M>(
  h: Html.H<M>,
  options: Readonly<{ flags: ProposalFormFlags; t: Translator }>
) => {
  const { flags, t } = options;

  return (
    flags.tracks.length > 0 &&
    h.div.class("card").children(
      h.div.class("card-body").children(
        h.h3
          .class("text-lg font-semibold text-foreground mb-2")
          .children(t.t("Tracks")),
        h.p
          .class("text-sm text-foreground-muted mb-4")
          .children(
            t.t("Assign this proposal to one or more programme tracks.")
          ),
        h.div.class("space-y-2").children(
          flags.tracks.map((track) =>
            CheckboxRow(h, {
              checked: flags.values.trackIds.includes(track.id),
              hidden: false,
              label: track.name,
              name: "track_ids",
              value: track.id,
            })
          )
        )
      )
    )
  );
};

const FormBody = <M>(
  h: Html.H<M>,
  options: Readonly<{
    flags: ProposalFormFlags;
    messages: Readonly<{
      changedCategory: (value: string) => M;
      changedSearch: (value: string) => M;
      clearedCover: M;
      pickedCover: M;
      submitted: (
        payload: Readonly<{
          entries: readonly (readonly [string, string])[];
        }>
      ) => M;
      toggledFacilitator: (id: number) => M;
    }>;
    state: FormState;
    t: Translator;
  }>
): View.Children<M, never> => {
  const { flags, messages, state, t } = options;
  const nonField = errorsFor(state.errors, "", t);

  return [
    nonField.length > 0 &&
      h.div
        .class("px-4 pt-4 lg:px-6 lg:pt-6")
        .children(
          nonField.map((error) =>
            h.div
              .key(error)
              .class("alert alert-danger text-sm mb-4")
              .children(error)
          )
        ),
    h.form
      .id("proposal-form")
      .attr("method", "post")
      .class(
        "p-4 lg:p-6 grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-6 items-start"
      )
      .on("submit", messages.submitted)
      .children(
        DetailsCard(h, { flags, messages, state, t }),
        SessionCard(h, { flags, state, t }),
        FacilitatorCard(h, {
          flags,
          onSearch: messages.changedSearch,
          onToggle: messages.toggledFacilitator,
          state,
          t,
        }),
        TracksCard(h, { flags, t })
      ),
  ];
};

export const ProposalFormIsland = Html.component({
  message: ProposalFormMessage,
  model: Schema.Struct({
    categoryId: Schema.String,
    categorySwaps: Schema.Int,
    cover: Schema.NullOr(
      Schema.Struct({ dataUrl: Schema.String, name: Schema.String })
    ),
    coverCleared: Schema.Boolean,
    errors: Schema.Array(FormError),
    facilitatorIds: Schema.Array(Schema.Int),
    facilitatorSearch: Schema.String,
    isSaving: Schema.Boolean,
  }),
  name: "ProposalFormIsland",
  props: ProposalFormProps,
}).make({
  init: ($) =>
    $.set({
      categoryId: $.props.values.categoryId,
      categorySwaps: 0,
      cover: null,
      coverCleared: false,
      errors: [],
      facilitatorIds: $.props.values.facilitatorIds,
      facilitatorSearch: "",
      isSaving: false,
    }),
  update: {
    ChangedCategory: ($, { value }) =>
      $.evolve({
        categoryId: value,
        categorySwaps: $.model.categorySwaps + 1,
      }),
    ChangedSearch: ($, { value }) => $.evolve({ facilitatorSearch: value }),
    ChosenCover: ($, { dataUrl, name }) =>
      $.evolve({ cover: { dataUrl, name }, coverCleared: false }),
    ClearedCover: ($) => $.evolve({ cover: null, coverCleared: true }),
    Failed: ($, { errors }) => $.evolve({ errors, isSaving: false }),
    FailedReadCover: ($) => $.model,
    Finished: ($) => $.model,
    PickedCover: ($) => $.evolve({}).run(ReadCover.make()),
    Submitted: ($, { entries }) =>
      $.model.isSaving
        ? $.evolve({})
        : $.evolve({ errors: [], isSaving: true }).run(
            SaveProposal.make({
              coverImage: $.model.cover,
              coverImageClear: $.model.coverCleared,
              eventSlug: $.props.eventSlug,
              locale: $.props.locale,
              next: $.props.next,
              proposalId: Option.getOrNull($.props.proposalId),
              values: proposalValuesOf(entries, $.props.values),
            })
          ),
    ToggledFacilitator: ($, { id }) =>
      $.evolve({
        facilitatorIds: $.model.facilitatorIds.includes(id)
          ? $.model.facilitatorIds.filter((known) => known !== id)
          : [...$.model.facilitatorIds, id],
      }),
  },
  view: (h, model) =>
    h.div.class("contents").children(
      FormBody(h, {
        flags: h.props,
        messages: {
          changedCategory: (value) =>
            ProposalFormMessage.ChangedCategory({ value }),
          changedSearch: (value) =>
            ProposalFormMessage.ChangedSearch({ value }),
          clearedCover: ProposalFormMessage.ClearedCover(),
          pickedCover: ProposalFormMessage.PickedCover(),
          submitted: ({ entries }) =>
            ProposalFormMessage.Submitted({ entries }),
          toggledFacilitator: (id) =>
            ProposalFormMessage.ToggledFacilitator({ id }),
        },
        state: model,
        t: translator(h.props.locale),
      })
    ),
});
