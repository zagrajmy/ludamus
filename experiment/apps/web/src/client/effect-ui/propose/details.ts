import type { View } from "effect/ui";

import { cx } from "../../../ui/cx.js";
import type { IconData } from "../../../ui/icon.js";
import {
  checkMini,
  chevronDownMini,
  clockMini,
  documentDuplicateMini,
  lockClosedMini,
  usersMini,
} from "../../../ui/icons.js";
import type { FieldView } from "../../propose/flags.js";
import { errorsOf, inplaceLook, lastValue } from "../../propose/look.js";
import { Avatar } from "../kit/avatar.js";
import { Icon } from "../kit/icon.js";
import { DisclosureMenu, MenuSurface } from "../kit/menu.js";
import { Textarea } from "../kit/textarea.js";
import { DETAILS_FORM_ID } from "./commands.js";
import { ChoiceList, DynamicField, flag } from "./fields.js";
import type { H } from "./fields.js";
import { ProposeMessage } from "./message.js";
import { Nav, ProposalDescription, RequestAlert, Stepper } from "./steps.js";
import type { Ctx } from "./steps.js";

const ControlErrors = (h: H, ctx: Ctx, key: string) =>
  errorsOf(ctx.model.errors, ctx.t, key).map((message) =>
    h.p.key(message).class("text-xs mt-1 text-danger").children(message)
  );

const SessionFact = (
  h: H,
  options: Readonly<{
    icon?: IconData;
    label?: string;
    labelFor?: string;
    value: View.Children<ProposeMessage, never>;
  }>
) => {
  const glyph =
    options.icon !== undefined &&
    Icon(h, options.icon, "size-4 shrink-0 text-foreground-muted/80");

  return options.label === undefined
    ? h.span
        .class("inline-flex items-center gap-1.5 min-w-0")
        .children(glyph, options.value)
    : h.div
        .class("grid gap-0.5 min-w-0")
        .children(
          h.label
            .attr("for", options.labelFor)
            .class("text-xs text-foreground-muted")
            .children(options.label),
          h.span
            .class("inline-flex items-center gap-3 min-w-0")
            .children(glyph, options.value)
        );
};

const NumberInput = (
  h: H,
  ctx: Ctx,
  options: Readonly<{
    max: number | null;
    min: number;
    name: string;
    placeholder?: string;
    required: boolean;
    typed?: boolean;
    unit?: string;
  }>
) => {
  const hasErrors = (ctx.model.errors[options.name] ?? []).length > 0;
  const value = lastValue(ctx.model.detailsDraft, options.name);
  const isTyped = options.typed === true;

  const control = h.input
    .attrs({
      "aria-invalid": hasErrors ? "true" : undefined,
      id: `id_${options.name}`,
      inputmode: "numeric",
      max: !isTyped && options.max !== null ? String(options.max) : undefined,
      min: isTyped ? undefined : String(options.min),
      name: options.name,
      placeholder: options.placeholder,
      required: flag(options.required),
      type: isTyped ? "text" : "number",
      value: value === "" ? undefined : value,
    })
    .class(inplaceLook("number", options.unit !== undefined));

  return [
    options.unit === undefined
      ? control
      : h.span
          .class("relative inline-flex")
          .children(
            control,
            h.span
              .attr("aria-hidden", "true")
              .class(
                "pointer-events-none absolute right-0 top-1/2 -translate-y-1/2"
              )
              .children(options.unit)
          ),
    ...ControlErrors(h, ctx, options.name),
  ];
};

const DurationFact = (h: H, ctx: Ctx) => {
  const choices = ctx.category?.durations ?? [];
  const label = ctx.t.t("Duration");
  const hasErrors = (ctx.model.errors.duration ?? []).length > 0;
  const [sole] = choices;

  if (choices.length === 0) {
    return false;
  }

  if (choices.length === 1 && sole !== undefined && !hasErrors) {
    return h.span.class("contents").children(
      h.input.attrs({ name: "duration", type: "hidden", value: sole.value }),
      SessionFact(h, {
        icon: clockMini,
        value: [h.span.class("sr-only").children(`${label}:`), sole.label],
      })
    );
  }

  const current = lastValue(ctx.model.detailsDraft, "duration");

  return SessionFact(h, {
    icon: clockMini,
    label,
    labelFor: "id_duration",
    value: [
      h.select
        .attrs({
          "aria-invalid": hasErrors ? "true" : undefined,
          id: "id_duration",
          name: "duration",
          required: "",
        })
        .class(inplaceLook("select"))
        .children(
          [{ label: "–", value: "" }, ...choices].map((choice) =>
            h.option
              .key(choice.value)
              .attrs({
                selected: flag(choice.value === current),
                value: choice.value,
              })
              .children(choice.label)
          )
        ),
      ...ControlErrors(h, ctx, "duration"),
    ],
  });
};

const seatsPlaceholder = (ctx: Ctx) => {
  const min = ctx.category?.minParticipantsLimit ?? 0;
  const max = ctx.category?.maxParticipantsLimit ?? 0;

  if (max) {
    return `${String(min)}–${String(max)}`;
  }

  return min ? `${String(min)}+` : ctx.t.t("no sign-up");
};

const Facts = (h: H, ctx: Ctx) => {
  const min = ctx.category?.minParticipantsLimit ?? 0;
  const max = ctx.category?.maxParticipantsLimit ?? 0;

  return h.div
    .class(
      "grid grid-flow-col auto-cols-auto items-end justify-between sm:justify-start gap-x-4 sm:gap-x-6 w-full"
    )
    .children(
      DurationFact(h, ctx),
      SessionFact(h, {
        icon: usersMini,
        label: ctx.t.tc("session capacity", "Seats"),
        labelFor: "id_participants_limit",
        value: NumberInput(h, ctx, {
          max: max || null,
          min,
          name: "participants_limit",
          placeholder: seatsPlaceholder(ctx),
          required: Boolean(min),
          typed: true,
        }),
      }),
      SessionFact(h, {
        label: ctx.t.t("Minimum age"),
        labelFor: "id_min_age",
        value: NumberInput(h, ctx, {
          max: 80,
          min: 0,
          name: "min_age",
          required: false,
          unit: "+",
        }),
      })
    );
};

const FieldsFor = (h: H, ctx: Ctx, fields: readonly FieldView[]) =>
  fields.map((field) =>
    DynamicField(h, {
      draft: ctx.model.detailsDraft,
      enhancedWriteIns: ctx.model.enhancedWriteIns,
      errors: ctx.model.errors,
      field,
      prefix: "session",
      t: ctx.t,
      visibilityBadge: false,
    })
  );

const TracksFieldset = (h: H, ctx: Ctx) => {
  const { tracks } = ctx.flags;
  const [trackError] = errorsOf(ctx.model.errors, ctx.t, "track_pks");
  const chosen = ctx.model.detailsDraft.track_pks ?? [];

  return (
    tracks.length > 0 &&
    h.fieldset
      .attr(
        "aria-describedby",
        trackError === undefined ? undefined : "propose-track-error"
      )
      .class("flex flex-col gap-y-1 mb-4")
      .children(
        h.legend
          .class("text-sm font-medium text-foreground-secondary")
          .children(
            h.span.children(
              ctx.t.t("Tracks"),
              h.span
                .class("text-danger")
                .attr("aria-hidden", "true")
                .children("*"),
              h.span.class("sr-only").children(`(${ctx.t.t("required")})`)
            )
          ),
        ChoiceList(h, {
          choices: tracks.map((track) => ({
            checked: chosen.includes(String(track.id)),
            id: `id_track_${String(track.id)}`,
            label: track.name,
            value: String(track.id),
          })),
          hasErrors: trackError !== undefined,
          name: "track_pks",
        }),
        trackError !== undefined &&
          h.p
            .id("propose-track-error")
            .class("text-sm text-danger")
            .children(trackError)
      )
  );
};

const PresenterRow = (h: H, ctx: Ctx) => {
  const { account } = ctx.flags;
  const draft = ctx.model.detailsDraft;
  const name = lastValue(draft, "facilitator_name");
  const nameInvalid = (ctx.model.errors.facilitator_name ?? []).length > 0;

  return h.div.class("flex items-center gap-3 mb-4 flex-wrap text-sm").children(
    account.signedIn &&
      account.person.name !== "" &&
      Avatar(h, {
        isImageBroken: ctx.model.isAvatarBroken,
        onImageError: ProposeMessage.BrokeAvatar(),
        person: account.person,
        size: "size-9",
      }),
    h.div.class("flex flex-1 min-w-0 font-medium text-foreground").children(
      h.label
        .attr("for", "id_facilitator_name")
        .class("sr-only")
        .children(ctx.t.t("Presenter name")),
      h.input
        .attrs({
          "aria-invalid": nameInvalid ? "true" : undefined,
          id: "id_facilitator_name",
          maxlength: "255",
          name: "facilitator_name",
          placeholder: ctx.t.t("Your name or nickname"),
          required: "",
          type: "text",
          value: name === "" ? undefined : name,
        })
        .class(inplaceLook("fit")),
      ControlErrors(h, ctx, "facilitator_name")
    )
  );
};

const DescriptionRow = (h: H, ctx: Ctx) => {
  const invalid = (ctx.model.errors.description ?? []).length > 0;

  return h.div.class("mb-6").children(
    h.h3
      .class("text-sm font-semibold mb-2 text-foreground-secondary")
      .attr("data-morph", "desc-label")
      .children(
        h.label
          .attr("for", "id_description")
          .children(ctx.t.t("About this session"))
      ),
    h.div.class("text-sm leading-5 text-foreground").children(
      Textarea(h, lastValue(ctx.model.detailsDraft, "description"))
        .attrs({
          "aria-invalid": invalid ? "true" : undefined,
          "data-ph-unmask": "",
          id: "id_description",
          name: "description",
          placeholder: ctx.t.t(
            "What awaits participants: what it is about, how it goes, what to expect."
          ),
          required: "",
          rows: "4",
        })
        .class(inplaceLook("textarea"))
        .on("input", ({ value }) =>
          ProposeMessage.ChangedDescription({ value })
        ),
      ControlErrors(h, ctx, "description")
    )
  );
};

const SessionInfo = (h: H, ctx: Ctx) => {
  const publicFields = (ctx.category?.sessionFields ?? []).filter(
    (field) => field.isPublic
  );

  return h.div.attr("data-session-info", "").children(
    PresenterRow(h, ctx),
    h.div
      .class("flex items-end gap-3 mb-6")
      .attr("data-session-facts", "")
      .children(
        h.div
          .class(
            "flex flex-1 min-w-0 flex-wrap items-end gap-x-5 gap-y-2 text-sm text-foreground-secondary"
          )
          .children(Facts(h, ctx))
      ),
    DescriptionRow(h, ctx),
    (publicFields.length > 0 || ctx.flags.tracks.length > 0) &&
      h.div
        .class("mb-6")
        .attr("data-session-fields", "")
        .children(
          h.div.children(
            FieldsFor(h, ctx, publicFields),
            TracksFieldset(h, ctx)
          )
        )
  );
};

const copyItemClass =
  "flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium whitespace-nowrap cursor-pointer text-foreground-secondary transition-colors duration-150 hover:bg-bg-tertiary hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary w-full text-left";

const CopyMenu = (h: H, ctx: Ctx) => {
  const { t } = ctx;

  return DisclosureMenu(h, {
    id: "propose-copy-menu",
    isOpen: ctx.model.isCopyMenuOpen,
    onToggle: (isOpen) => ProposeMessage.ToggledCopyMenu({ isOpen }),
    panel: MenuSurface(h, {
      children: [
        ...ctx.flags.reusableSessions.map((reusable) =>
          h.button
            .key(String(reusable.sessionId))
            .attrs({
              "data-propose-copy-from": String(reusable.sessionId),
              type: "button",
            })
            .class(copyItemClass)
            .on(
              "click",
              ProposeMessage.ClickedCopyFrom({ sessionId: reusable.sessionId })
            )
            .children(
              h.span
                .class("grid whitespace-normal")
                .children(
                  h.span.children(reusable.title),
                  h.span
                    .class("text-xs font-normal text-foreground-muted")
                    .children(reusable.eventName)
                )
            )
        ),
        h.p
          .class(
            "max-w-72 px-3 pt-2 pb-1 border-t border-border text-xs text-foreground-muted whitespace-normal"
          )
          .children(
            t.t(
              "Copies the title, description and answers. Time slots, tracks and the cover stay as they are."
            )
          ),
      ],
      extraClass:
        "min-w-52 p-1 rounded-xl border border-border bg-bg-secondary shadow-(--shadow-elevated)",
      isOpen: ctx.model.isCopyMenuOpen,
      origin: "origin-top",
    }),
    panelClass: "absolute top-full z-50 pt-2 right-0",
    trigger: [
      Icon(h, documentDuplicateMini, "size-4 shrink-0"),
      t.t("Copy from an earlier session"),
      Icon(h, chevronDownMini, "size-4 shrink-0"),
    ],
    triggerClass:
      "cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary inline-flex items-center gap-1 min-h-11 font-medium text-foreground-muted transition-colors duration-150 hover:duration-0 hover:text-foreground aria-expanded:text-foreground",
  });
};

const CopyFrom = (h: H, ctx: Ctx) => {
  const { t } = ctx;
  const copied = ctx.model.copiedSnapshot !== null;

  return (
    ctx.flags.reusableSessions.length > 0 &&
    h.div
      .attr("data-propose-copy", DETAILS_FORM_ID)
      .class(
        "flex flex-wrap items-center justify-end gap-x-3 gap-y-1 mb-2 text-sm"
      )
      .children(
        h.span
          .attr("data-propose-copied", "")
          .attr("hidden", flag(!copied))
          .class("inline-flex items-center gap-1 font-medium text-success-text")
          .children(
            Icon(h, checkMini, "size-3.5"),
            h.span.class("max-sm:sr-only").children(t.t("Copied"))
          ),
        h.button
          .attrs({
            "data-propose-copy-undo": "",
            hidden: flag(!copied),
            type: "button",
          })
          .class("font-medium text-primary underline underline-offset-3")
          .on("click", ProposeMessage.ClickedUndoCopy())
          .children(t.t("Undo")),
        CopyMenu(h, ctx),
        h.p
          .attrs({ "data-propose-copy-status": "", role: "status" })
          .class("sr-only")
          .children(copied ? t.t("Copied") : "")
      )
  );
};

const PrivateFields = (h: H, ctx: Ctx) => {
  const privateFields = (ctx.category?.sessionFields ?? []).filter(
    (field) => !field.isPublic
  );

  return (
    privateFields.length > 0 &&
    h.section
      .attr("aria-labelledby", "propose-private-heading")
      .class(
        "border-t border-border bg-proposal-surface dark:bg-black/25 px-6 py-4"
      )
      .children(
        h.h3
          .id("propose-private-heading")
          .class(
            "flex items-center gap-1.5 text-sm font-semibold text-foreground-secondary"
          )
          .children(
            Icon(h, lockClosedMini, "w-4 h-4"),
            ctx.t.t("Visible to organizers only")
          ),
        h.p
          .class("mb-4 text-sm text-foreground-muted")
          .children(ctx.t.t("Participants won't see this.")),
        FieldsFor(h, ctx, privateFields)
      )
  );
};

export const DetailsStep = (h: H, ctx: Ctx) => {
  const { model, t } = ctx;
  const titleInvalid = (model.errors.title ?? []).length > 0;
  const title = lastValue(model.detailsDraft, "title");

  return h.div
    .id("wizard-content")
    .class("flex justify-center")
    .children(
      h.div.class("w-full max-w-200 min-w-0").children(
        ProposalDescription(h, ctx),
        CopyFrom(h, ctx),
        h.form
          .key(`details-${String(model.formRevision)}`)
          .attrs({
            enctype: "multipart/form-data",
            id: DETAILS_FORM_ID,
            method: "post",
          })
          .class(
            cx(
              "bg-bg-secondary border border-border rounded-2xl shadow-lg text-foreground"
            )
          )
          .on("submit", ({ entries }) =>
            ProposeMessage.SubmittedStep({ entries, step: "details" })
          )
          .children(
            h.h2.class("sr-only").children(t.t("Session Details")),
            h.div
              .class("px-6 pt-6")
              .children(Stepper(h, ctx), RequestAlert(h, ctx)),
            h.div
              .class(
                "px-6 py-4 border-b border-border text-lg font-semibold text-foreground"
              )
              .children(
                h.label
                  .attr("for", "id_title")
                  .class("sr-only")
                  .children(t.t("Title")),
                h.input
                  .attrs({
                    "aria-invalid": titleInvalid ? "true" : undefined,
                    id: "id_title",
                    maxlength: "255",
                    name: "title",
                    placeholder: t.t("Session title"),
                    required: "",
                    type: "text",
                    value: title === "" ? undefined : title,
                  })
                  .class(inplaceLook("text")),
                ControlErrors(h, ctx, "title")
              ),
            h.div.class("px-6 py-4").children(SessionInfo(h, ctx)),
            PrivateFields(h, ctx),
            h.div
              .class("px-6 pb-6 border-t border-border")
              .children(Nav(h, ctx))
          )
      )
    );
};
