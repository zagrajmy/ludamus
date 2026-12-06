import type { FormErrors } from "@zagrajmy/core/contracts";
import { Mount } from "effect/ui";
import type { Html } from "effect/ui/html";

import { cx } from "../../../ui/cx.js";
import type { Translator } from "../../../ui/i18n.js";
import type { IconData } from "../../../ui/icon.js";
import { lockClosedMini } from "../../../ui/icons.js";
import type { FieldView } from "../../propose/flags.js";
import {
  INPUT_LOOK,
  LABEL_LOOK,
  SELECT_LOOK,
  errorsOf,
  lastValue,
} from "../../propose/look.js";
import type { PostedForm } from "../../propose/model.js";
import { Icon } from "../kit/icon.js";
import { RawHtml, WriteRawHtml } from "../kit/raw-html.js";
import { EnhanceWriteIn } from "./commands.js";
import { ProposeMessage } from "./message.js";

export type H = Html.H<ProposeMessage>;

export const eyeMini: IconData = {
  paths: [
    { d: "M10 12.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z" },
    {
      clipRule: "evenodd",
      d: "M.664 10.59a1.651 1.651 0 010-1.186A10.004 10.004 0 0110 3c4.257 0 7.893 2.66 9.336 6.41.147.381.146.804 0 1.186A10.004 10.004 0 0110 17c-4.257 0-7.893-2.66-9.336-6.41zM14 10a4 4 0 11-8 0 4 4 0 018 0z",
      fillRule: "evenodd",
    },
  ],
  variant: "mini",
};

export const flag = (condition: boolean) => (condition ? "" : undefined);

export const DESCRIPTION_KEY = "description";

export const helpKey = (inputId: string) => `help-${inputId}`;

export const RichBlock = (
  h: H,
  options: Readonly<{
    className: string;
    html: string;
    id?: string;
    key: string;
  }>
) =>
  RawHtml(h, {
    attrs: options.id === undefined ? {} : { id: options.id },
    className: options.className,
    slot: options.key,
  }).onMount(WriteRawHtml({ html: options.html }));

const joinIds = (ids: readonly string[]) => {
  const joined = ids.filter((id) => id !== "").join(" ");

  return joined === "" ? undefined : joined;
};

const VisibilityIcon = (
  h: H,
  options: Readonly<{ isPublic: boolean; t: Translator }>
) =>
  options.isPublic
    ? h.span
        .class("ml-1 inline-flex align-middle text-success")
        .attr("title", options.t.t("Shown publicly"))
        .children(
          Icon(h, eyeMini, "w-3 h-3"),
          h.span.class("sr-only").children(options.t.t("public"))
        )
    : h.span
        .class("ml-1 inline-flex align-middle text-foreground-muted")
        .attr("title", options.t.t("Visible to organizers only"))
        .children(
          Icon(h, lockClosedMini, "w-3 h-3"),
          h.span.class("sr-only").children(options.t.t("organizers only"))
        );

export const FieldLabelContent = (
  h: H,
  options: Readonly<{
    field: FieldView;
    t: Translator;
    visibilityBadge: boolean;
    withName: boolean;
  }>
) => {
  const { field, t } = options;

  const shown =
    options.withName && field.name !== "" ? field.name : field.question;

  return [
    h.span.children(
      field.icon !== null &&
        Icon(
          h,
          field.icon,
          "inline size-[1.4cap] mr-1 align-[calc(-0.2cap_-_0.36px)] text-foreground-muted"
        ),
      shown,
      field.isRequired && [
        h.span.class("text-danger").attr("aria-hidden", "true").children("*"),
        h.span.class("sr-only").children(`(${t.t("required")})`),
      ],
      options.visibilityBadge &&
        VisibilityIcon(h, { isPublic: field.isPublic, t })
    ),
    options.withName &&
      field.name !== "" &&
      field.name !== field.question &&
      h.span
        .class("font-normal text-foreground-muted")
        .children(field.question),
  ];
};

export const ChoiceList = (
  h: H,
  options: Readonly<{
    choices: readonly Readonly<{
      checked: boolean;
      id: string;
      label: string;
      value: string;
    }>[];
    hasErrors: boolean;
    name: string;
  }>
) =>
  h.div
    .class("mt-2 space-y-1")
    .attr("aria-invalid", options.hasErrors ? "true" : undefined)
    .children(
      options.choices.map((choice) =>
        h.label
          .key(choice.id)
          .class("flex items-center cursor-pointer")
          .children(
            h.input
              .attrs({
                checked: flag(choice.checked),
                id: choice.id,
                name: options.name,
                type: "checkbox",
                value: choice.value,
              })
              .class(
                cx(
                  "w-4 h-4 rounded border accent-primary focus:ring-1 focus:ring-offset-0",
                  options.hasErrors ? "border-danger" : "border-border"
                )
              ),
            h.span.class("ml-2 text-sm text-foreground").children(choice.label)
          )
      )
    );

const TextControl = (
  h: H,
  options: Readonly<{
    ariaLabel?: string;
    chips: Readonly<{ limit: string; remove: string }> | null;
    describedBy: readonly string[];
    hasErrors: boolean;
    id: string;
    maxLength: number | null;
    name: string;
    placeholder?: string;
    required: boolean;
    value: string;
  }>
) =>
  h.input
    .attrs({
      "aria-describedby": joinIds(options.describedBy),
      "aria-invalid": options.hasErrors ? "true" : undefined,
      "aria-label": options.ariaLabel,
      "data-chips-limit-error": options.chips?.limit,
      "data-chips-remove-label": options.chips?.remove,
      "data-write-in-chips": options.chips === null ? undefined : "",
      id: options.id,
      maxlength:
        options.maxLength === null ? undefined : String(options.maxLength),
      name: options.name,
      placeholder: options.placeholder,
      required: flag(options.required),
      type: "text",
      value: options.value === "" ? undefined : options.value,
    })
    .class(INPUT_LOOK);

const ErrorBlock = (h: H, id: string, messages: readonly string[]) =>
  messages.length > 0 &&
  h.div
    .id(id)
    .children(
      messages.map((message) =>
        h.p.key(message).class("text-sm text-danger").children(message)
      )
    );

export type DynamicFieldOptions = Readonly<{
  draft: PostedForm;
  enhancedWriteIns: readonly string[];
  errors: FormErrors;
  field: FieldView;
  prefix: string;
  t: Translator;
  visibilityBadge: boolean;
}>;

const MultipleChoice = (
  h: H,
  options: Readonly<{
    describedBy: readonly string[];
    field: FieldView;
    hasErrors: boolean;
    inputId: string;
    label: ReturnType<typeof FieldLabelContent>;
    name: string;
    selected: readonly string[];
  }>
) =>
  h.fieldset.attr("aria-describedby", joinIds(options.describedBy)).children(
    h.legend.class(LABEL_LOOK).children(options.label),
    ChoiceList(h, {
      choices: options.field.options.map((option, index) => ({
        checked: options.selected.includes(option.value),
        id: `${options.inputId}_${String(index)}`,
        label: option.label,
        value: option.value,
      })),
      hasErrors: options.hasErrors,
      name: options.name,
    })
  );

const SingleChoice = (
  h: H,
  options: Readonly<{
    describedBy: readonly string[];
    field: FieldView;
    hasErrors: boolean;
    inputId: string;
    label: ReturnType<typeof FieldLabelContent>;
    name: string;
    selected: readonly string[];
  }>
) => {
  const current = options.selected.at(-1) ?? "";

  return [
    h.label
      .attr("for", options.inputId)
      .class(LABEL_LOOK)
      .children(options.label),
    h.select
      .attrs({
        "aria-describedby": joinIds(options.describedBy),
        "aria-invalid": options.hasErrors ? "true" : undefined,
        id: options.inputId,
        name: options.name,
        required: flag(options.field.controlRequired),
      })
      .class(SELECT_LOOK)
      .children(
        [{ label: "—", value: "" }, ...options.field.options].map((option) =>
          h.option
            .key(option.value)
            .attrs({
              selected: flag(option.value === current),
              value: option.value,
            })
            .children(option.label)
        )
      ),
  ];
};

const CheckboxChoice = (
  h: H,
  options: Readonly<{
    describedBy: readonly string[];
    inputId: string;
    label: ReturnType<typeof FieldLabelContent>;
    name: string;
    selected: readonly string[];
  }>
) =>
  h.label.class("inline-flex items-center cursor-pointer").children(
    h.input
      .attrs({
        "aria-describedby": joinIds(options.describedBy),
        checked: flag(
          options.selected.some((value) => value !== "" && value !== "false")
        ),
        id: options.inputId,
        name: options.name,
        type: "checkbox",
        value: "true",
      })
      .class(
        "w-4 h-4 rounded border border-border accent-primary shrink-0 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:ring-offset-2"
      ),
    h.span
      .class("ml-2 text-sm text-foreground first-letter:uppercase")
      .children(options.label)
  );

export const DynamicField = (h: H, options: DynamicFieldOptions) => {
  const { field, t } = options;
  const name = `${options.prefix}_${field.slug}`;
  const inputId = `id_${name}`;
  const customName = `${name}_custom`;
  const customId = `${inputId}_custom`;
  const selected = options.draft[name] ?? [];
  const errors = errorsOf(options.errors, t, name);
  const customErrors = errorsOf(options.errors, t, customName);
  const helpId = field.helpHtml === "" ? "" : `${inputId}_help`;
  const errorId = errors.length > 0 ? `${inputId}_error` : "";
  const customErrorId = customErrors.length > 0 ? `${customId}_error` : "";
  const describedBy = [helpId, errorId];
  const hasErrors = errors.length > 0;

  const label = (withName: boolean) =>
    FieldLabelContent(h, {
      field,
      t,
      visibilityBadge: options.visibilityBadge,
      withName,
    });

  const main = () => {
    if (field.fieldType === "select" && field.isMultiple) {
      return MultipleChoice(h, {
        describedBy,
        field,
        hasErrors,
        inputId,
        label: label(true),
        name,
        selected,
      });
    }

    if (field.fieldType === "select") {
      return SingleChoice(h, {
        describedBy,
        field,
        hasErrors,
        inputId,
        label: label(true),
        name,
        selected,
      });
    }

    if (field.fieldType === "checkbox") {
      return CheckboxChoice(h, {
        describedBy,
        inputId,
        label: label(false),
        name,
        selected,
      });
    }

    return [
      h.label.attr("for", inputId).class(LABEL_LOOK).children(label(true)),
      TextControl(h, {
        chips: null,
        describedBy,
        hasErrors,
        id: inputId,
        maxLength: field.maxLength,
        name,
        required: field.controlRequired,
        value: selected.at(-1) ?? "",
      }),
    ];
  };

  const isChips = field.offersCustom && field.isMultiple;

  const custom = () => {
    if (!field.offersCustom) {
      return [];
    }

    const control = TextControl(h, {
      ariaLabel: t.t("Custom value for: %(question)s", {
        question: field.question,
      }),
      chips: isChips
        ? {
            limit: t.t("This value is too long to add here."),
            remove: t.t("Remove"),
          }
        : null,
      describedBy: [helpId, customErrorId],
      hasErrors: customErrors.length > 0,
      id: customId,
      maxLength: field.maxLength,
      name: customName,
      placeholder: t.t("Or type a custom value"),
      required: false,
      value: lastValue(options.draft, customName),
    });

    return [
      isChips
        ? h.div
            .attr("data-write-in", name)
            .onMount(
              EnhanceWriteIn({ name }).pipe(
                Mount.map((enhanced) =>
                  enhanced
                    ? ProposeMessage.EnhancedWriteIn({ name })
                    : ProposeMessage.FailedEnhanceWriteIn({ name })
                )
              )
            )
            .children(control)
        : control,
      ErrorBlock(h, customErrorId, customErrors),
      isChips &&
        h.span
          .class("text-xs text-foreground-muted")
          .attr(
            "data-chips-hint",
            t.t("Type a value and press Enter to add it.")
          )
          .children(
            options.enhancedWriteIns.includes(name)
              ? t.t("Type a value and press Enter to add it.")
              : t.t("semicolon separated")
          ),
    ];
  };

  return h.div
    .key(name)
    .class("flex flex-col gap-y-1 mb-4")
    .children(
      main(),
      custom(),
      helpId !== "" &&
        RichBlock(h, {
          className: "text-xs text-foreground-muted",
          html: field.helpHtml,
          id: helpId,
          key: helpKey(inputId),
        }),
      ErrorBlock(h, errorId, errors)
    );
};
