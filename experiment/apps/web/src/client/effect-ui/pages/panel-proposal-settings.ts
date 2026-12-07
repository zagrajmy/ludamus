import { FormError } from "@zagrajmy/core/panel/form-error";
import { Effect, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import type { View } from "effect/ui";
import { Html } from "effect/ui/html";

import type { Translator } from "../../../ui/i18n.js";
import { Locale, translator } from "../../../ui/i18n.js";
import { checkOutline } from "../../../ui/icons.js";
import type { PanelCurrentEvent } from "../../panel/chrome.js";
import { errorsFor } from "../../panel/errors.js";
import { ProposalSettingsFlags } from "../../panel/settings/flags.js";
import { inputLook, labelLook } from "../kit/form.js";
import { Icon } from "../kit/icon.js";
import { MarkdownHighlight } from "../kit/markdown-highlight.js";
import { TabShell } from "../kit/tabs.js";
import { RestoreTextareaValue } from "../kit/textarea-value.js";
import { IslandSlot } from "../shell/islands.js";
import { CheckboxInput, settingsTabs } from "./panel-event-settings.js";
import type { PanelPageView } from "./panel-view.js";

const FORM_ID = "proposal-settings-form";

const DESCRIPTION_ID = "id_proposal_description";

const markdownLook =
  "w-full px-3 py-2 rounded-lg border border-border aria-invalid:border-danger bg-bg-secondary text-foreground placeholder:text-foreground-muted disabled:opacity-50 disabled:cursor-not-allowed text-base sm:text-sm leading-relaxed";

const markdownPreLook =
  "relative [grid-area:1/1] pointer-events-none invisible group-data-ready/markdown:visible [font-family:inherit] text-start whitespace-pre-wrap wrap-break-word break-keep bg-transparent! border-transparent! outline-none! peer-disabled:opacity-50 [&_b]:[font-weight:inherit] [&_.mdhl-heading]:[text-shadow:0.35px_0_0_currentColor] [&_.mdhl-strong]:[text-shadow:0.35px_0_0_currentColor] [&_.mdhl-link]:underline [&_.mdhl-link]:decoration-foreground-muted/60 [&_.mdhl-link]:underline-offset-2 [&_.mdhl-bullet]:text-foreground-muted [&_.mdhl-blockquote]:text-foreground-muted [&_.mdhl-hr]:text-foreground-muted [&_.mdhl-inlineCode]:bg-foreground/5 [&_.mdhl-inlineCode]:rounded-sm [&_.mdhl-codeInFences]:text-foreground-muted [&_.mdhl-blockCode]:text-foreground-muted";

const markdownTextareaLook =
  "peer [grid-area:1/1] whitespace-pre-wrap wrap-break-word break-keep placeholder:[-webkit-text-fill-color:currentColor] group-data-ready/markdown:overflow-hidden group-data-ready/markdown:resize-none group-data-ready/markdown:[-webkit-text-fill-color:transparent]";

export const proposalSettingsView = <M>(
  h: Html.H<M>,
  options: Readonly<{ event: PanelCurrentEvent; t: Translator }>
): PanelPageView<M> => {
  const { event, t } = options;

  return {
    content: [
      TabShell(h, {
        body: [IslandSlot(h, "proposal-settings")],
        tabs: settingsTabs(event.slug, t, "proposals"),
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

const ErrorLines = <M>(h: Html.H<M>, errors: readonly string[]) =>
  errors.map((error) =>
    h.p.key(error).class("text-xs mt-1 text-danger").children(error)
  );

const Section = <M>(h: Html.H<M>, body: View.Children<M, never>) =>
  h.div.class("card").children(h.div.class("card-body").children(body));

const TimeField = <M>(
  h: Html.H<M>,
  options: Readonly<{
    errors: readonly string[];
    label: string;
    name: string;
    value: string;
  }>
) =>
  h.div.children(
    h.label
      .attr("for", `id_${options.name}`)
      .class("block text-sm font-medium text-foreground-secondary mb-1")
      .children(options.label),
    h.input
      .id(`id_${options.name}`)
      .attrs({
        "aria-invalid": options.errors.length > 0 ? "true" : undefined,
        name: options.name,
        type: "datetime-local",
        value: options.value,
      })
      .class(inputLook),
    ErrorLines(h, options.errors)
  );

type DescriptionEdited<M> = (value: string) => M;

const DescriptionField = <M>(
  h: Html.H<M>,
  options: Readonly<{
    edited: DescriptionEdited<M>;
    errors: readonly string[];
    t: Translator;
    value: string;
  }>
) => {
  const { t } = options;

  return h.div.class("flex flex-col gap-y-0.5").children(
    h.label
      .attr("for", DESCRIPTION_ID)
      .class(`${labelLook} mb-1`)
      .children(t.t("Proposal Description")),
    h.div
      .class("group/markdown grid grid-cols-1")
      .attrs({ "data-markdown-editor": "", "data-ready": "" })
      .children(
        h.textarea
          .id(DESCRIPTION_ID)
          .attrs({
            "aria-describedby": `${DESCRIPTION_ID}_help`,
            "aria-invalid": options.errors.length > 0 ? "true" : undefined,
            "data-ph-unmask": "",
            name: "proposal_description",
            rows: "4",
          })
          .value(options.value)
          .onMount(RestoreTextareaValue({ value: options.value }))
          .class(`${markdownLook} ${markdownTextareaLook}`)
          .on("input", ({ value }) => options.edited(value)),
        h.pre
          .attrs({ "aria-hidden": "true", translate: "no" })
          .class(`${markdownLook} ${markdownPreLook}`)
          .children(MarkdownHighlight(h, options.value))
      ),
    h.p
      .id(`${DESCRIPTION_ID}_help`)
      .class("text-xs mt-1 text-foreground-muted")
      .children(t.t("Shown above every step of the proposal form.")),
    ErrorLines(h, options.errors)
  );
};

const SettingsForm = <M>(
  h: Html.H<M>,
  options: Readonly<{
    description: string;
    edited: DescriptionEdited<M>;
    errors: readonly FormError[];
    flags: ProposalSettingsFlags;
    submitted: (
      payload: Readonly<{ entries: readonly (readonly [string, string])[] }>
    ) => M;
    t: Translator;
  }>
) => {
  const { errors, flags, t } = options;
  const { values } = flags;
  const base = { errors, t };

  return h.form
    .id(FORM_ID)
    .attrs({ method: "post" })
    .class("max-w-2xl")
    .on("submit", options.submitted)
    .children(
      errors
        .filter((error) => error.field === "")
        .map((error) =>
          h.div
            .key(error.msgid)
            .class("alert alert-danger text-sm mb-4")
            .children(t.t(error.msgid, error.vars))
        ),
      h.div.class("space-y-6").children(
        Section(h, [
          DescriptionField(h, {
            edited: options.edited,
            errors: errorsFor(errors, "proposal_description", t),
            t,
            value: options.description,
          }),
        ]),
        Section(h, [
          h.h3
            .class("text-lg font-semibold text-foreground mb-6")
            .children(t.t("Proposal Period")),
          h.div.class("space-y-6").children(
            h.div.class("grid grid-cols-1 sm:grid-cols-2 gap-6").children(
              TimeField(h, {
                errors: errorsFor(errors, "proposal_start_time", t),
                label: t.t("Proposals Open"),
                name: "proposal_start_time",
                value: values.proposalStartTime,
              }),
              TimeField(h, {
                errors: errorsFor(errors, "proposal_end_time", t),
                label: t.t("Proposals Close"),
                name: "proposal_end_time",
                value: values.proposalEndTime,
              })
            ),
            h.p
              .class("text-sm text-foreground-muted")
              .children(t.t("Leave both empty to disable proposals.")),
            CheckboxInput(h, {
              ...base,
              checked: false,
              label: t.t("Apply these dates to all proposal categories"),
              name: "apply_dates_to_categories",
            })
          ),
        ]),
        Section(h, [
          h.h3
            .class("text-lg font-semibold text-foreground mb-2")
            .children(t.t("Anonymous proposals")),
          h.p
            .class("text-sm text-foreground-muted mb-6")
            .children(
              t.t(
                "Let people submit proposals without logging in. They provide a contact email instead of an account."
              )
            ),
          CheckboxInput(h, {
            ...base,
            checked: values.allowAnonymousProposals,
            label: t.t("Allow anonymous proposal submissions"),
            name: "allow_anonymous_proposals",
          }),
        ])
      )
    );
};

export const ProposalSettingsMessage = UiSchema.TaggedEnum({
  Edited: { value: Schema.String },
  Failed: { errors: Schema.Array(FormError) },
  Finished: {},
  Submitted: {
    entries: Schema.Array(Schema.Tuple([Schema.String, Schema.String])),
  },
});

export const ProposalSettingsProps = Schema.Struct({
  ...ProposalSettingsFlags.fields,
  locale: Locale,
});

const saveModule = import("../panel/save-proposal-settings.js");

export const SaveProposalSettings = Command.make(
  "SaveProposalSettings",
  {
    args: {
      allowAnonymousProposals: Schema.Boolean,
      applyDatesToCategories: Schema.Boolean,
      description: Schema.String,
      eventSlug: Schema.String,
      locale: Locale,
      proposalEndTime: Schema.String,
      proposalStartTime: Schema.String,
    },
  },
  ({ locale, ...request }) =>
    Effect.promise(() => saveModule).pipe(
      Effect.flatMap(({ saveProposalSettings }) =>
        saveProposalSettings({ request, translator: translator(locale) })
      ),
      Effect.map(({ errors }) =>
        errors.length === 0
          ? ProposalSettingsMessage.Finished()
          : ProposalSettingsMessage.Failed({ errors })
      )
    )
);

const entryOf = (
  entries: readonly (readonly [string, string])[],
  field: string
) => entries.find(([name]) => name === field)?.[1] ?? "";

const isTicked = (
  entries: readonly (readonly [string, string])[],
  field: string
) => entries.some(([name]) => name === field);

export const ProposalSettingsIsland = Html.component({
  message: ProposalSettingsMessage,
  model: Schema.Struct({
    description: Schema.String,
    errors: Schema.Array(FormError),
    isSaving: Schema.Boolean,
  }),
  name: "ProposalSettingsIsland",
  props: ProposalSettingsProps,
}).make({
  init: ($) => ({
    description: $.props.values.description,
    errors: [],
    isSaving: false,
  }),
  update: {
    Edited: ($, { value }) => $.evolve({ description: value }),
    Failed: ($, { errors }) => $.evolve({ errors, isSaving: false }),
    Finished: ($) => $.model,
    Submitted: ($, { entries }) =>
      $.model.isSaving
        ? $.evolve({})
        : $.evolve({ errors: [], isSaving: true }).run(
            SaveProposalSettings.make({
              allowAnonymousProposals: isTicked(
                entries,
                "allow_anonymous_proposals"
              ),
              applyDatesToCategories: isTicked(
                entries,
                "apply_dates_to_categories"
              ),
              description: $.model.description,
              eventSlug: $.props.eventSlug,
              locale: $.props.locale,
              proposalEndTime: entryOf(entries, "proposal_end_time"),
              proposalStartTime: entryOf(entries, "proposal_start_time"),
            })
          ),
  },
  view: (h, model) =>
    SettingsForm(h, {
      description: model.description,
      edited: (value) => ProposalSettingsMessage.Edited({ value }),
      errors: model.errors,
      flags: h.props,
      submitted: ({ entries }) =>
        ProposalSettingsMessage.Submitted({ entries }),
      t: translator(h.props.locale),
    }),
});
