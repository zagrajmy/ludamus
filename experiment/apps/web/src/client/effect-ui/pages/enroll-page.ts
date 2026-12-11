import type { EnrollmentRow } from "@zagrajmy/core/enrollment/api";
import { SubmitEnrollmentsInput } from "@zagrajmy/core/enrollment/api";
import { DateTime, Effect, Option, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { cx } from "../../../ui/cx.js";
import type { Translator } from "../../../ui/i18n.js";
import { Locale, translator } from "../../../ui/i18n.js";
import {
  arrowLeftMini,
  clockMini,
  mapPinMini,
  usersMini,
} from "../../../ui/icons.js";
import { EnrollPageFlags } from "../../enroll-page/flags.js";
import { enrollPreview } from "../../enroll-page/model.js";
import type { SeatHint } from "../../enroll-page/model.js";
import { Icon } from "../kit/icon.js";
import { RawHtml } from "../kit/raw-html.js";
import { IslandSlot } from "../shell/islands.js";
import { PersonAvatar } from "./event-page/session-card.js";

export const ENROLL_DESCRIPTION = "enroll-description";

const DOT: Readonly<Record<EnrollmentRow["badge"]["variant"], string>> = {
  danger: "bg-danger",
  muted: "bg-foreground-muted",
  success: "bg-success",
  warning: "bg-warning",
};

const HINT: Readonly<
  Record<Exclude<SeatHint, null>, Readonly<{ msgid: string; tone: string }>>
> = {
  leave: { msgid: "Will leave the session", tone: "text-foreground-muted" },
  seat: { msgid: "Gets a seat", tone: "text-success-text" },
  wait: { msgid: "Joins the waiting list", tone: "text-warning-text" },
};

const SeatsPill = <M>(h: Html.H<M>, flags: EnrollPageFlags) => {
  const { seats } = flags.form;

  return (
    seats.effectiveParticipantsLimit > 0 &&
    h.span
      .class("inline-flex items-center gap-1.5")
      .children(
        h.span
          .class(
            cx(
              "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold tabular-nums",
              seats.seatsLeft === 0
                ? "bg-coral-100 dark:bg-coral-900 text-coral-700 dark:text-coral-400"
                : "bg-teal-100 dark:bg-teal-900 text-teal-700 dark:text-teal-400"
            )
          )
          .children(
            `${seats.enrolledCount}/${seats.effectiveParticipantsLimit}`
          ),
        seats.waitingCount > 0 &&
          h.span
            .class(
              "px-2 py-0.5 rounded-full text-xs font-semibold tabular-nums bg-warning-light text-warning-text"
            )
            .children(`+${seats.waitingCount}`)
      )
  );
};

const SessionCard = <M>(
  h: Html.H<M>,
  options: Readonly<{ flags: EnrollPageFlags; t: Translator }>
) => {
  const { flags, t } = options;
  const { form } = flags;
  const spaceName = form.agenda?.spaceName ?? null;

  return h.div.class("card overflow-hidden").children(
    Option.match(flags.coverUrl, {
      onNone: () => false,
      onSome: (url) =>
        h.img
          .attrs({ alt: "", height: "360", src: url, width: "640" })
          .class(
            "mx-1 mt-1 h-40 w-[calc(100%-0.5rem)] rounded-xl object-cover"
          ),
    }),
    h.div.class("card-body").children(
      h.p
        .class(
          "text-xs font-medium uppercase tracking-wide text-foreground-muted mb-1.5"
        )
        .children(t.t("Enrollment")),
      h.h1
        .class("text-2xl sm:text-3xl font-bold text-foreground text-balance")
        .children(form.title),
      h.div
        .class(
          "flex flex-wrap items-center gap-x-4 gap-y-1.5 mt-3 mb-6 text-sm text-foreground-secondary"
        )
        .children(
          h.span
            .class("inline-flex items-center gap-1.5")
            .children(
              Icon(h, clockMini, "size-4 shrink-0 opacity-80"),
              flags.whenLabel
            ),
          SeatsPill(h, flags)
        ),
      h.div.class("flex items-center gap-3 mb-6").children(
        Option.match(flags.presenterAvatar, {
          onNone: () => false,
          onSome: (person) =>
            h.span
              .class("shrink-0")
              .children(PersonAvatar(h, { person, size: "size-10" })),
        }),
        h.div
          .class("flex items-center gap-x-3 gap-y-0.5 flex-wrap min-w-0")
          .children(
            h.div
              .class("font-medium text-foreground")
              .children(form.facilitatorName),
            spaceName !== null &&
              h.span
                .class(
                  "flex items-center gap-1.5 text-sm min-w-0 text-foreground-muted"
                )
                .children(
                  Icon(h, mapPinMini, "size-4 shrink-0 opacity-80"),
                  h.span
                    .attr("title", spaceName)
                    .class("truncate")
                    .children(spaceName)
                )
          )
      ),
      flags.descriptionHtml !== "" &&
        h.div.class(form.minAge > 0 ? "mb-6" : "").children(
          h.h3
            .class("font-semibold mb-2 text-foreground-secondary")
            .children(t.t("About this session")),
          RawHtml(h, {
            className:
              "prose prose-sm dark:prose-invert max-w-none text-foreground prose-p:text-foreground",
            slot: ENROLL_DESCRIPTION,
          })
        ),
      form.minAge > 0 &&
        h.div
          .class("grid grid-cols-2 gap-3")
          .children(
            h.div
              .class("bg-warm-100 dark:bg-neutral-800 rounded-xl p-4")
              .children(
                h.div
                  .class("text-sm mb-1 text-foreground-muted")
                  .children(t.t("Minimum Age")),
                h.div
                  .class("font-medium text-foreground")
                  .children(`${form.minAge}+ ${t.t("years")}`)
              )
          )
    )
  );
};

const Warnings = <M>(
  h: Html.H<M>,
  options: Readonly<{ flags: EnrollPageFlags; t: Translator }>
) => {
  const { flags, t } = options;

  return (
    flags.form.shadowbanWarnings.length > 0 &&
    h.div.class("mb-6").children(
      h.h2
        .class("font-semibold mb-3")
        .children(t.t("Players you shadowbanned are already signed up here")),
      h.ul.class("flex flex-col gap-2").children(
        flags.form.shadowbanWarnings.map((warning, index) =>
          h.li
            .key(
              `${warning.person.name}-${DateTime.formatIso(warning.shadowbannedAt)}`
            )
            .class("flex flex-wrap items-center gap-2")
            .children(
              h.span
                .attr("data-ph-mask", "")
                .class("font-medium")
                .children(warning.person.name),
              h.span.class("text-sm text-foreground-muted").children(
                t.t("shadowbanned on %(date)s", {
                  date: flags.shadowbanDates[index] ?? "",
                })
              )
            )
        )
      )
    )
  );
};

export const EnrollContent = <M>(
  h: Html.H<M>,
  options: Readonly<{ flags: EnrollPageFlags; t: Translator }>
) => {
  const { flags, t } = options;

  return h.div
    .class("max-w-5xl mx-auto w-full")
    .children(
      h.div
        .class("grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-10 items-start")
        .children(
          SessionCard(h, { flags, t }),
          h.div
            .id("enrollment")
            .children(
              Warnings(h, { flags, t }),
              IslandSlot(h, "enroll-form"),
              h.p
                .class("mt-3 text-center text-xs text-foreground-muted")
                .children(
                  h.a
                    .attr("href", flags.partiesUrl)
                    .class("underline underline-offset-2 hover:text-foreground")
                    .children(t.t("Manage companions in your profile settings"))
                )
            )
        )
    );
};

export const EnrollMessage = UiSchema.TaggedEnum({
  ChangedGuests: { value: Schema.String },
  Left: {},
  Submitted: {},
  ToggledPerson: { userId: Schema.Int },
});

const {
  avatars,
  eventUrl,
  form: enrollmentForm,
  locale,
  partiesUrl,
  partyParam,
} = EnrollPageFlags.fields;

export const EnrollProps = Schema.Struct({
  avatars,
  eventUrl,
  form: enrollmentForm,
  locale,
  partiesUrl,
  partyParam,
});

type EnrollProps = typeof EnrollProps.Type;

const submitEnrollmentModule = import("../task/submit-enrollment.js");

export const SubmitEnroll = Command.make(
  "SubmitEnroll",
  {
    args: {
      eventSlug: Schema.String,
      input: SubmitEnrollmentsInput,
      locale: Locale,
    },
  },
  ({ eventSlug, input, locale: language }) =>
    Effect.promise(() => submitEnrollmentModule).pipe(
      Effect.flatMap(({ submitEnrollment }) =>
        submitEnrollment({ eventSlug, input, translator: translator(language) })
      ),
      Effect.as(EnrollMessage.Left())
    )
);

const choicesOf = (
  options: Readonly<{ included: readonly number[]; props: EnrollProps }>
) =>
  options.props.form.rows
    .filter((row) => !row.disabled)
    .map((row) => ({
      userId: row.userId,
      value: options.included.includes(row.userId) ? "include" : "",
    }));

const guestsOf = (
  options: Readonly<{ guests: string; props: EnrollProps }>
) => {
  if (options.props.form.guests === null || options.guests.trim() === "") {
    return null;
  }

  const value = Number(options.guests);

  return Number.isInteger(value) ? value : -1;
};

const rowName = (row: EnrollmentRow, t: Translator) => {
  if (!row.isViewer) {
    return row.person.name;
  }

  return row.person.name === ""
    ? t.t("You")
    : `${t.t("You")} · ${row.person.name}`;
};

const PersonRow = <M>(
  h: Html.H<M>,
  options: Readonly<{
    avatars: EnrollProps["avatars"];
    checked: boolean;
    hint: SeatHint;
    onToggle: M;
    row: EnrollmentRow;
    t: Translator;
  }>
) => {
  const { row, t } = options;
  const nameId = `enroll-name-${row.userId}`;
  const includeId = `enroll-include-${row.userId}`;
  const face = options.avatars.find((entry) => entry.userId === row.userId);
  const hint = options.hint === null ? null : HINT[options.hint];

  return h.li
    .key(String(row.userId))
    .attrs({
      "data-current-in": row.checked ? "1" : "0",
      "data-enroll-row": "",
      "data-occupies-seat": row.occupiesSeat ? "1" : "0",
    })
    .children(
      h.label
        .class(
          cx(
            "flex items-center gap-3 px-4 py-3 transition-colors",
            row.disabled
              ? "opacity-60 cursor-not-allowed"
              : "cursor-pointer hover:bg-bg-tertiary"
          )
        )
        .children(
          face !== undefined &&
            PersonAvatar(h, { person: face.avatar, size: "size-10" }),
          h.span.class("min-w-0 flex-1").children(
            h.span
              .id(nameId)
              .attr("data-ph-mask", "")
              .class("block font-medium truncate")
              .children(rowName(row, t)),
            h.span
              .class(
                "flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-0.5 text-xs text-foreground-secondary"
              )
              .children(
                h.span
                  .class("inline-flex items-center gap-1.5")
                  .children(
                    h.span.class(
                      cx(
                        "w-1.5 h-1.5 rounded-full shrink-0",
                        DOT[row.badge.variant]
                      )
                    ),
                    t.t(row.badge.label)
                  ),
                row.needsApproval &&
                  !options.checked &&
                  h.span
                    .class("text-foreground-muted")
                    .children(t.t("needs their approval")),
                row.disabled &&
                  row.reason !== "" &&
                  row.reason !== row.badge.label &&
                  h.span
                    .class("text-foreground-muted")
                    .children(t.t(row.reason)),
                h.span
                  .attrs({ "aria-live": "polite", "data-seat-hint": "" })
                  .attr("hidden", hint === null ? "" : undefined)
                  .class(cx("font-medium", hint?.tone))
                  .children(hint === null ? "" : t.t(hint.msgid))
              )
          ),
          h.span.id(includeId).class("sr-only").children(t.t("Include")),
          h.input
            .attrs({
              "aria-labelledby": `${includeId} ${nameId}`,
              name: `user_${row.userId}`,
              type: "checkbox",
              value: "include",
            })
            .attr("checked", options.checked ? "" : undefined)
            .attr("disabled", row.disabled ? "" : undefined)
            .class(
              "w-5 h-5 rounded border border-border accent-primary shrink-0 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:ring-offset-2"
            )
            .on("click", options.onToggle)
        )
    );
};

const GuestsRow = <M>(
  h: Html.H<M>,
  options: Readonly<{
    guests: string;
    max: number;
    onInput: (value: string) => M;
    t: Translator;
  }>
) =>
  h.div
    .class(
      "border-t border-border px-4 py-3 flex items-center justify-between gap-3"
    )
    .children(
      h.label
        .attr("for", "id_guests")
        .class("min-w-0")
        .children(
          h.span
            .class("block text-sm font-medium")
            .children(options.t.t("Guests without an account"))
        ),
      h.span.class("shrink-0").children(
        h.input
          .id("id_guests")
          .attrs({
            max: String(options.max),
            min: "0",
            name: "guests",
            type: "number",
          })
          .value(options.guests)
          .class(
            "w-20 px-3 py-2 text-sm rounded-lg border border-border bg-bg-secondary text-foreground tabular-nums"
          )
          .on("input", ({ value }) => options.onInput(value))
      )
    );

const Footer = <M>(
  h: Html.H<M>,
  options: Readonly<{
    eventUrl: string;
    isSubmitting: boolean;
    preview: ReturnType<typeof enrollPreview>;
    t: Translator;
  }>
) => {
  const { preview, t } = options;

  return h.div
    .class(
      "border-t border-border px-4 py-3 flex items-center justify-between gap-3"
    )
    .children(
      h.a
        .attr("href", options.eventUrl)
        .class(
          "inline-flex items-center gap-1.5 text-sm text-foreground-muted hover:text-foreground"
        )
        .children(Icon(h, arrowLeftMini, "w-4 h-4"), t.t("Back to event")),
      h.span
        .attrs({ "aria-hidden": "true", "data-enroll-tally": "" })
        .attr("hidden", preview.seated + preview.waiting === 0 ? "" : undefined)
        .class(
          "inline-flex items-center gap-x-2.5 text-xs text-foreground-muted tabular-nums"
        )
        .children(
          h.span
            .class("inline-flex items-center gap-1")
            .children(
              Icon(h, usersMini, "w-3.5 h-3.5"),
              h.span.class("font-medium").children(String(preview.seated))
            ),
          h.span
            .class("inline-flex items-center gap-1")
            .children(
              Icon(h, clockMini, "w-3.5 h-3.5"),
              h.span.class("font-medium").children(String(preview.waiting))
            )
        ),
      h.button
        .attrs({ "data-enroll-cta": "", type: "submit" })
        .attr("aria-disabled", options.isSubmitting ? "true" : undefined)
        .class("btn btn-primary")
        .children(t.t(preview.ctaLabel))
    );
};

type EnrollState = Readonly<{
  guests: string;
  included: readonly number[];
  submitting: boolean;
}>;

const EnrollFormBody = <M>(
  h: Html.H<M>,
  options: Readonly<{
    messages: Readonly<{
      changedGuests: (value: string) => M;
      submitted: M;
      toggledPerson: (userId: number) => M;
    }>;
    props: EnrollProps;
    state: EnrollState;
    t: Translator;
  }>
) => {
  const { messages, props, state, t } = options;
  const { form } = props;
  const preview = enrollPreview({ ...state, form });

  return h.form
    .attr("method", "post")
    .on("submit", messages.submitted)
    .children(
      h.div
        .attrs({
          "data-enroll-preview": "",
          "data-seats-left": String(form.seats.seatsLeft),
        })
        .class(
          "rounded-2xl border border-border bg-bg-secondary overflow-hidden shadow-xl"
        )
        .children(
          h.div
            .class("px-4 pt-4 pb-3")
            .children(
              h.h2
                .class("text-lg font-semibold")
                .children(t.t("Who should be in this session?"))
            ),
          h.ul.class("divide-y divide-border border-t border-border").children(
            form.rows.map((row) =>
              PersonRow(h, {
                avatars: props.avatars,
                checked: state.included.includes(row.userId),
                hint: preview.hints.get(row.userId) ?? null,
                onToggle: messages.toggledPerson(row.userId),
                row,
                t,
              })
            )
          ),
          form.guests !== null &&
            GuestsRow(h, {
              guests: state.guests,
              max: form.guests.max,
              onInput: messages.changedGuests,
              t,
            }),
          Footer(h, {
            eventUrl: props.eventUrl,
            isSubmitting: state.submitting,
            preview,
            t,
          })
        )
    );
};

export const EnrollForm = Html.component({
  message: EnrollMessage,
  model: Schema.Struct({
    guests: Schema.String,
    included: Schema.Array(Schema.Int),
    submitting: Schema.Boolean,
  }),
  name: "EnrollForm",
  props: EnrollProps,
}).make({
  init: ($) =>
    $.set({
      guests:
        $.props.form.guests === null ? "" : String($.props.form.guests.count),
      included: $.props.form.rows
        .filter((row) => row.boxChecked)
        .map((row) => row.userId),
      submitting: false,
    }),
  update: {
    ChangedGuests: ($, { value }) => $.evolve({ guests: value }),
    Left: ($) => $.model,
    Submitted: ($) =>
      $.model.submitting
        ? $.evolve({})
        : $.evolve({ submitting: true }).run(
            SubmitEnroll.make({
              eventSlug: $.props.form.eventSlug,
              input: {
                choices: choicesOf({
                  included: $.model.included,
                  props: $.props,
                }),
                guests: guestsOf({ guests: $.model.guests, props: $.props }),
                mode: "desired",
                party: $.props.partyParam,
                sessionId: $.props.form.sessionId,
              },
              locale: $.props.locale,
            })
          ),
    ToggledPerson: ($, { userId }) => {
      const row = $.props.form.rows.find(
        (candidate) => candidate.userId === userId
      );

      return row === undefined || row.disabled
        ? $.evolve({})
        : $.evolve({
            included: $.model.included.includes(userId)
              ? $.model.included.filter((id) => id !== userId)
              : [...$.model.included, userId],
          });
    },
  },
  view: (h, model) =>
    h.div.class("contents").children(
      EnrollFormBody(h, {
        messages: {
          changedGuests: (value) => EnrollMessage.ChangedGuests({ value }),
          submitted: EnrollMessage.Submitted(),
          toggledPerson: (userId) => EnrollMessage.ToggledPerson({ userId }),
        },
        props: h.props,
        state: model,
        t: translator(h.props.locale),
      })
    ),
});
