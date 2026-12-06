import { FormError } from "@zagrajmy/core/panel/form-error";
import { heldBetween } from "@zagrajmy/core/placement";
import { Effect, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import type { Translator } from "../../../ui/i18n.js";
import { translator } from "../../../ui/i18n.js";
import type { IconData } from "../../../ui/icon.js";
import {
  arrowLeftOutline,
  calendarDaysMini,
  calendarDaysOutline,
  mapPinOutline,
} from "../../../ui/icons.js";
import { ProposalAcceptFlags } from "../../accept/flags.js";
import type { AcceptChoice } from "../../accept/flags.js";
import { errorsFor } from "../../panel/errors.js";
import { LinkButton } from "../kit/button.js";
import { inputLook, labelLook, selectLook } from "../kit/form.js";
import { Icon } from "../kit/icon.js";
import { RawHtml } from "../kit/raw-html.js";
import { IslandSlot } from "../shell/islands.js";

export const ACCEPT_DESCRIPTION = "accept-description";

const FactRow = <M>(
  h: Html.H<M>,
  options: Readonly<{ glyph: IconData; label: string; value: string }>
) =>
  h.div
    .class(
      "flex gap-3 border-t border-border pt-3 mt-3 first:border-t-0 first:mt-0 first:pt-0"
    )
    .children(
      h.span
        .class(
          "shrink-0 inline-flex items-center justify-center w-8 h-8 rounded-lg bg-bg-tertiary text-foreground-secondary"
        )
        .children(Icon(h, options.glyph, "w-4 h-4")),
      h.div
        .class("min-w-0")
        .children(
          h.dt
            .class(
              "text-xs font-medium uppercase tracking-wide text-foreground-muted"
            )
            .children(options.label),
          h.dd
            .class("mt-0.5 text-sm text-foreground-secondary")
            .children(options.value)
        )
    );

const Presenter = <M>(h: Html.H<M>, flags: ProposalAcceptFlags) =>
  h.div
    .class("flex items-center gap-3 mb-6 flex-wrap")
    .children(
      h.span
        .attrs({ "aria-label": flags.facilitatorName, role: "img" })
        .class(
          "size-9 shrink-0 rounded-full bg-warm-200 dark:bg-neutral-700 flex items-center justify-center text-xs font-semibold text-warm-700 dark:text-neutral-300"
        )
        .children(flags.facilitatorName.slice(0, 2).toUpperCase()),
      h.div
        .class("font-medium text-foreground")
        .children(flags.facilitatorName),
      flags.contactEmail !== "" &&
        h.a
          .attr("href", `mailto:${flags.contactEmail}`)
          .class("text-sm text-primary hover:underline truncate")
          .children(flags.contactEmail)
    );

const ProposalCard = <M>(
  h: Html.H<M>,
  options: Readonly<{ flags: ProposalAcceptFlags; t: Translator }>
) => {
  const { flags, t } = options;

  return h.div.class("card").children(
    flags.coverUrl !== "" &&
      h.div.class("p-1").children(
        h.img
          .attrs({
            alt: "",
            "data-session-cover": "",
            height: "540",
            src: flags.coverUrl,
            width: "960",
          })
          .class("aspect-video w-full rounded-xl object-cover")
      ),
    h.div.class("card-body").children(
      h.h2
        .class("text-xl font-semibold text-foreground mb-4")
        .children(flags.title),
      Presenter(h, flags),
      flags.descriptionHtml !== "" &&
        h.div.class("mb-6").children(
          h.h3
            .class("font-semibold mb-2 text-foreground-secondary")
            .children(t.t("About this session")),
          RawHtml(h, {
            className:
              "prose prose-sm dark:prose-invert max-w-none text-foreground",
            slot: ACCEPT_DESCRIPTION,
          })
        ),
      flags.fieldValues.length > 0 &&
        h.dl
          .class("mb-6 space-y-2")
          .children(
            flags.fieldValues.map((fact) =>
              h.div
                .key(fact.label)
                .children(
                  h.dt
                    .class("text-xs text-foreground-muted")
                    .children(fact.label),
                  h.dd.class("text-sm text-foreground").children(fact.value)
                )
            )
          ),
      h.div
        .class("grid grid-cols-2 gap-3")
        .children(
          flags.facts.map((fact) =>
            h.div
              .key(fact.label)
              .class("bg-warm-100 dark:bg-neutral-800 rounded-xl p-4")
              .children(
                h.div
                  .class("text-sm mb-1 text-foreground-muted")
                  .children(fact.label),
                h.div.class("font-medium text-foreground").children(fact.value)
              )
          )
        ),
      flags.availability.length > 0 &&
        h.div
          .class("mt-6")
          .children(
            h.h4
              .class("text-sm font-semibold mb-1 text-foreground-secondary")
              .children(
                Icon(h, calendarDaysMini, "w-4 h-4 inline mr-1"),
                t.t("When the facilitator could host")
              ),
            h.div
              .class("flex flex-wrap gap-1.5")
              .children(
                flags.availability.map((slot) =>
                  h.span
                    .key(slot)
                    .class(
                      "inline-flex items-center gap-1 rounded-2xl font-medium px-2.5 py-1 text-sm bg-warm-200/80 dark:bg-neutral-700 text-warm-700 dark:text-neutral-300"
                    )
                    .children(slot)
                )
              )
          )
    )
  );
};

export const AcceptContent = <M>(
  h: Html.H<M>,
  options: Readonly<{ flags: ProposalAcceptFlags; t: Translator }>
) => {
  const { flags, t } = options;

  return h.div.children(
    h.div
      .class("mb-6")
      .children(
        h.h1
          .class("text-2xl sm:text-3xl font-bold text-foreground mb-2")
          .children(t.t("Accept Proposal")),
        h.p
          .class("text-foreground-secondary")
          .children(t.t("Review the proposal, then add it to the agenda."))
      ),
    h.div
      .class(
        "max-w-5xl mx-auto grid gap-6 lg:grid-cols-[1fr_22rem] lg:items-start"
      )
      .children(ProposalCard(h, { flags, t }), IslandSlot(h, "accept-form"))
  );
};

export const AcceptMessage = UiSchema.TaggedEnum({
  ChangedSpace: { value: Schema.String },
  ChangedStart: { value: Schema.String },
  Failed: { errors: Schema.Array(FormError) },
  Finished: {},
  Submitted: {},
});

const {
  blocker,
  busy,
  durationMinutes,
  eventSlug,
  locale,
  offeredHint,
  sessionId,
  spaceRequired,
  spaces,
  startTime,
  title,
} = ProposalAcceptFlags.fields;

export const AcceptProps = Schema.Struct({
  blocker,
  busy,
  durationMinutes,
  eventSlug,
  locale,
  offeredHint,
  sessionId,
  spaceRequired,
  spaces,
  startTime,
  title,
});

type AcceptProps = typeof AcceptProps.Type;

const acceptProposalModule = import("../panel/accept-proposal.js");

export const AcceptProposal = Command.make(
  "AcceptProposal",
  {
    args: {
      eventSlug,
      locale,
      sessionId,
      spaceId: Schema.NullOr(Schema.Int),
      startTime,
      title,
    },
  },
  ({
    eventSlug: slug,
    locale: language,
    sessionId: proposalId,
    spaceId,
    startTime: start,
    title: proposalTitle,
  }) =>
    Effect.promise(async () => await acceptProposalModule).pipe(
      Effect.flatMap(({ acceptProposal }) =>
        acceptProposal({
          request: {
            eventSlug: slug,
            proposalId,
            spaceId,
            startTime: start,
            title: proposalTitle,
          },
          translator: translator(language),
        })
      ),
      Effect.map(({ errors }) =>
        errors.length === 0
          ? AcceptMessage.Finished()
          : AcceptMessage.Failed({ errors })
      )
    )
);

const groupsOf = (choices: readonly AcceptChoice[]) =>
  [...new Set(choices.map((choice) => choice.group))].map((group) => ({
    choices: choices.filter((choice) => choice.group === group),
    label: group,
  }));

const ChoiceOption = <M>(
  h: Html.H<M>,
  options: Readonly<{ choice: AcceptChoice; selected: string }>
) =>
  h.option
    .key(String(options.choice.id))
    .attr("value", String(options.choice.id))
    .attr(
      "selected",
      String(options.choice.id) === options.selected ? "" : undefined
    )
    .children(options.choice.label);

const Messages = <M>(
  h: Html.H<M>,
  options: Readonly<{
    errors: readonly string[];
    help: string;
    id: string;
  }>
) => [
  options.errors.length === 0 &&
    h.p
      .id(`${options.id}_help`)
      .class("text-xs mt-1 text-foreground-muted")
      .children(options.help),
  ...options.errors.map((error) =>
    h.p.key(error).class("text-xs mt-1 text-danger").children(error)
  ),
];

const Label = <M>(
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
    .class(labelLook)
    .children(
      options.text,
      options.required && [
        h.span.attr("aria-hidden", "true").class("text-danger").children("*"),
        h.span.class("sr-only").children(`(${options.t.t("required")})`),
      ]
    );

const SpaceChooser = <M>(
  h: Html.H<M>,
  options: Readonly<{
    errors: readonly string[];
    onChange: (value: string) => M;
    placed: readonly AcceptChoice[];
    props: AcceptProps;
    selected: string;
    t: Translator;
  }>
) => {
  const { errors, placed, props, selected, t } = options;
  const grouped = placed.some((choice) => choice.group !== "");

  return h.div.class("flex flex-col gap-y-0.5 not-last:mb-4").children(
    Label(h, {
      forId: "id_space",
      required: props.spaceRequired,
      t,
      text: t.t("Space"),
    }),
    h.select
      .id("id_space")
      .attrs({
        "aria-describedby": errors.length > 0 ? undefined : "id_space_help",
        "aria-invalid": errors.length > 0 ? ("true" as const) : undefined,
        name: "space",
      })
      .attr("required", props.spaceRequired ? "" : undefined)
      .class(selectLook)
      .on("change", ({ value }) => options.onChange(value))
      .children(
        h.option
          .key("")
          .attr("value", "")
          .attr("selected", selected === "" ? "" : undefined)
          .children(
            props.spaceRequired ? t.t("Select a space...") : t.t("No space")
          ),
        grouped
          ? groupsOf(placed).map((group) =>
              h.optgroup
                .key(group.label)
                .attr("label", group.label)
                .children(
                  group.choices.map((choice) =>
                    ChoiceOption(h, { choice, selected })
                  )
                )
            )
          : placed.map((choice) => ChoiceOption(h, { choice, selected }))
      ),
    Messages(h, {
      errors,
      help: t.t("Select the space where this session will take place"),
      id: "id_space",
    })
  );
};

type AcceptState = Readonly<{
  errors: readonly FormError[];
  isSaving: boolean;
  spaceId: string;
  startTime: string;
}>;

const Decision = <M>(
  h: Html.H<M>,
  options: Readonly<{
    messages: Readonly<{
      changedSpace: (value: string) => M;
      changedStart: (value: string) => M;
      submitted: M;
    }>;
    props: AcceptProps;
    state: AcceptState;
    t: Translator;
  }>
) => {
  const { messages, props, state, t } = options;

  const taken = translatorTaken(t);

  const placed = props.spaces.map((space) => ({
    ...space,
    label: heldBetween({
      minutes: props.durationMinutes,
      start: state.startTime,
      windows: props.busy[String(space.id)] ?? [],
    })
      ? `${space.label} · ${taken}`
      : space.label,
  }));

  const hasSpaceField = props.spaces.length > 0 || props.spaceRequired;

  const soleSpace =
    props.spaceRequired && props.spaces.length === 1 ? placed[0] : undefined;

  const startErrors = errorsFor(state.errors, "start_time", t);

  return h.form
    .id("accept-proposal-form")
    .attr("method", "post")
    .class("space-y-5")
    .on("submit", messages.submitted)
    .children(
      errorsFor(state.errors, "", t).map((error) =>
        h.div
          .key(error)
          .class("alert alert-danger text-sm mb-4")
          .children(error)
      ),
      soleSpace !== undefined &&
        h.dl.children(
          FactRow(h, {
            glyph: mapPinOutline,
            label: t.t("Space"),
            value: soleSpace.label,
          })
        ),
      hasSpaceField &&
        (soleSpace === undefined
          ? SpaceChooser(h, {
              errors: errorsFor(state.errors, "space", t),
              onChange: messages.changedSpace,
              placed,
              props,
              selected: state.spaceId,
              t,
            })
          : h.input.attrs({
              name: "space",
              type: "hidden",
              value: state.spaceId,
            })),
      h.div.class("flex flex-col gap-y-0.5 not-last:mb-4").children(
        Label(h, {
          forId: "id_start_time",
          required: true,
          t,
          text: t.t("Starts at"),
        }),
        h.input
          .id("id_start_time")
          .attrs({
            "aria-describedby":
              startErrors.length > 0 ? undefined : "id_start_time_help",
            "aria-invalid":
              startErrors.length > 0 ? ("true" as const) : undefined,
            name: "start_time",
            required: "",
            type: "datetime-local",
            value: state.startTime,
          })
          .class(inputLook)
          .on("input", ({ value }) => messages.changedStart(value)),
        Messages(h, {
          errors: startErrors,
          help:
            props.offeredHint === ""
              ? t.t(
                  "When this session starts. It runs for %(minutes)s minutes.",
                  { minutes: props.durationMinutes }
                )
              : props.offeredHint,
          id: "id_start_time",
        })
      )
    );
};

const translatorTaken = (t: Translator) => t.tc("placement option", "taken");

const Actions = <M>(
  h: Html.H<M>,
  options: Readonly<{ isSaving: boolean; props: AcceptProps; t: Translator }>
) => {
  const { props, t } = options;

  return h.div.class("[&_.btn]:w-full space-y-3 pt-5").children(
    props.blocker === "none"
      ? h.button
          .attrs({ form: "accept-proposal-form", type: "submit" })
          .attr("disabled", options.isSaving ? "" : undefined)
          .class("btn btn-primary px-4 py-2 text-sm")
          .children(
            Icon(h, calendarDaysOutline, "w-4 h-4"),
            h.span.class("btn-label").children(t.t("Accept and add to agenda"))
          )
      : LinkButton(h, {
          href: `/panel/event/${props.eventSlug}/venues/create/`,
          icon: mapPinOutline,
          text: t.t("Add a space"),
        }),
    h.div
      .class("flex items-center gap-3 text-xs text-foreground-muted")
      .children(
        h.hr.class("flex-1"),
        h.span.children(t.t("or")),
        h.hr.class("flex-1")
      ),
    LinkButton(h, {
      href: `/event/${props.eventSlug}/`,
      icon: arrowLeftOutline,
      text: t.t("Back to event"),
      variant: "secondary",
    })
  );
};

const soleId = (choices: readonly Readonly<{ id: number }>[]) =>
  choices.length === 1 && choices[0] !== undefined ? String(choices[0].id) : "";

export const AcceptForm = Html.component({
  message: AcceptMessage,
  model: Schema.Struct({
    errors: Schema.Array(FormError),
    isSaving: Schema.Boolean,
    spaceId: Schema.String,
    startTime: Schema.String,
  }),
  name: "AcceptForm",
  props: AcceptProps,
}).make({
  init: ($) =>
    $.set({
      errors: [],
      isSaving: false,
      spaceId: $.props.spaceRequired ? soleId($.props.spaces) : "",
      startTime: $.props.startTime,
    }),
  update: {
    ChangedSpace: ($, { value }) => $.evolve({ spaceId: value }),
    ChangedStart: ($, { value }) => $.evolve({ startTime: value }),
    Failed: ($, { errors }) => $.evolve({ errors, isSaving: false }),
    Finished: ($) => $.model,
    Submitted: ($) => {
      const { spaceId, startTime: start } = $.model;

      const missing = [
        ...(spaceId === "" && $.props.spaceRequired
          ? [{ field: "space", msgid: "This field is required.", vars: {} }]
          : []),
        ...(start.trim() === ""
          ? [
              {
                field: "start_time",
                msgid: "This field is required.",
                vars: {},
              },
            ]
          : []),
      ];

      if ($.model.isSaving) {
        return $.evolve({});
      }

      return missing.length > 0
        ? $.evolve({ errors: missing })
        : $.evolve({ errors: [], isSaving: true }).run(
            AcceptProposal.make({
              eventSlug: $.props.eventSlug,
              locale: $.props.locale,
              sessionId: $.props.sessionId,
              spaceId: spaceId === "" ? null : Number(spaceId),
              startTime: start.trim(),
              title: $.props.title,
            })
          );
    },
  },
  view: (h, model) => {
    const t = translator(h.props.locale);

    return h.div.class("card lg:sticky lg:top-20").children(
      h.div.class("card-body").children(
        h.h3
          .class("text-base font-semibold text-foreground mb-5")
          .children(t.t("Schedule it")),
        h.props.blocker === "none"
          ? Decision(h, {
              messages: {
                changedSpace: (value) => AcceptMessage.ChangedSpace({ value }),
                changedStart: (value) => AcceptMessage.ChangedStart({ value }),
                submitted: AcceptMessage.Submitted(),
              },
              props: h.props,
              state: model,
              t,
            })
          : h.p
              .class("text-sm text-foreground-muted")
              .children(
                t.t(
                  "This event has no spaces yet, so nothing can go on the agenda. Add a space, then come back to accept this proposal."
                )
              ),
        Actions(h, { isSaving: model.isSaving, props: h.props, t })
      )
    );
  },
});
