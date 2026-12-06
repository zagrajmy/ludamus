import type { FormErrors } from "@zagrajmy/core/contracts";
import type { Html, HtmlBuilder } from "foldkit/html";

import { EnhanceWriteIn } from "../../client/propose/command.js";
import type { FieldView } from "../../client/propose/flags.js";
import {
  INPUT_LOOK,
  LABEL_LOOK,
  SELECT_LOOK,
  errorsOf,
  lastValue,
} from "../../client/propose/look.js";
import type { ProposeMessage } from "../../client/propose/message.js";
import type { PostedForm } from "../../client/propose/model.js";
import { cx } from "../../ui/cx.js";
import type { Translator } from "../../ui/i18n.js";
import { icon } from "../../ui/icon.js";
import { visibilityIcon } from "../../ui/visibility.js";

export type H = HtmlBuilder<ProposeMessage>;

export const optional = <A>(condition: boolean, value: A): readonly A[] =>
  condition ? [value] : [];

export const fieldLabel = (
  options: Readonly<{
    field: FieldView;
    withName: boolean;
    visibilityBadge: boolean;
    translator: Translator;
  }>,
  h: H
): readonly Html[] => {
  const { field, translator } = options;

  const shown =
    options.withName && field.name !== "" ? field.name : field.question;

  return [
    h.span(
      [],
      [
        field.icon === null
          ? h.empty
          : icon(
              field.icon,
              {
                class:
                  "inline size-[1.4cap] mr-1 align-[calc(-0.2cap_-_0.36px)] text-foreground-muted",
              },
              h
            ),
        shown,
        ...(field.isRequired
          ? [
              h.span([h.Class("text-danger"), h.AriaHidden(true)], ["*"]),
              h.span([h.Class("sr-only")], [`(${translator.t("required")})`]),
            ]
          : []),
        options.visibilityBadge
          ? visibilityIcon({ isPublic: field.isPublic, translator }, h)
          : h.empty,
      ]
    ),
    options.withName && field.name !== "" && field.name !== field.question
      ? h.span([h.Class("font-normal text-foreground-muted")], [field.question])
      : h.empty,
  ];
};

export const describedBy = (ids: readonly string[]) => {
  const joined = ids.filter((id) => id !== "").join(" ");

  return joined === "" ? [] : [joined];
};

export const choiceList = (
  options: Readonly<{
    name: string;
    hasErrors: boolean;
    choices: readonly Readonly<{
      id: string;
      label: string;
      value: string;
      checked: boolean;
    }>[];
  }>,
  h: H
) =>
  h.div(
    [
      h.Class("mt-2 space-y-1"),
      ...optional(options.hasErrors, h.AriaInvalid(true)),
    ],
    options.choices.map((choice) =>
      h.label(
        [h.Class("flex items-center cursor-pointer")],
        [
          h.input([
            h.Type("checkbox"),
            h.Id(choice.id),
            h.Name(options.name),
            h.Attribute("value", choice.value),
            h.Class(
              cx(
                "w-4 h-4 rounded border accent-primary focus:ring-1 focus:ring-offset-0",
                options.hasErrors ? "border-danger" : "border-border"
              )
            ),
            ...optional(choice.checked, h.Attribute("checked", "")),
          ]),
          h.span([h.Class("ml-2 text-sm text-foreground")], [choice.label]),
        ]
      )
    )
  );

const textControl = (
  options: Readonly<{
    name: string;
    id: string;
    value: string;
    maxLength: number | null;
    required: boolean;
    hasErrors: boolean;
    describedBy: readonly string[];
    placeholder?: string;
    ariaLabel?: string;
    chips: Readonly<{ remove: string; limit: string }> | null;
  }>,
  h: H
) =>
  h.input([
    h.Type("text"),
    h.Class(INPUT_LOOK),
    h.Name(options.name),
    h.Id(options.id),
    ...optional(
      options.placeholder !== undefined,
      h.Placeholder(options.placeholder ?? "")
    ),
    ...optional(options.value !== "", h.Attribute("value", options.value)),
    ...optional(
      options.maxLength !== null,
      h.Attribute("maxlength", String(options.maxLength))
    ),
    ...optional(options.required, h.Required(true)),
    ...optional(options.hasErrors, h.AriaInvalid(true)),
    ...optional(
      options.ariaLabel !== undefined,
      h.AriaLabel(options.ariaLabel ?? "")
    ),
    ...describedBy(options.describedBy).map((ids) => h.AriaDescribedBy(ids)),
    ...(options.chips === null
      ? []
      : [
          h.DataAttribute("write-in-chips", ""),
          h.DataAttribute("chips-remove-label", options.chips.remove),
          h.DataAttribute("chips-limit-error", options.chips.limit),
        ]),
  ]);

const errorBlock = (id: string, messages: readonly string[], h: H) =>
  messages.length === 0
    ? h.empty
    : h.div(
        [h.Id(id)],
        messages.map((message) =>
          h.p([h.Class("text-sm text-danger")], [message])
        )
      );

export const dynamicField = (
  options: Readonly<{
    field: FieldView;
    prefix: string;
    draft: PostedForm;
    errors: FormErrors;
    translator: Translator;
    visibilityBadge: boolean;
    enhancedWriteIns: readonly string[];
  }>,
  h: H
) => {
  const { field, translator } = options;
  const name = `${options.prefix}_${field.slug}`;
  const inputId = `id_${name}`;
  const customName = `${name}_custom`;
  const customId = `${inputId}_custom`;
  const selected = options.draft[name] ?? [];
  const errors = errorsOf(options.errors, translator, name);
  const customErrors = errorsOf(options.errors, translator, customName);
  const helpId = field.helpHtml === "" ? "" : `${inputId}_help`;
  const errorId = errors.length > 0 ? `${inputId}_error` : "";
  const customErrorId = customErrors.length > 0 ? `${customId}_error` : "";
  const fieldDescribedBy = [helpId, errorId];
  const hasErrors = errors.length > 0;

  const label = (withName: boolean) =>
    fieldLabel(
      { field, translator, visibilityBadge: options.visibilityBadge, withName },
      h
    );

  const main = (): readonly Html[] => {
    if (field.fieldType === "select" && field.isMultiple) {
      return [
        h.fieldset(
          describedBy(fieldDescribedBy).map((ids) => h.AriaDescribedBy(ids)),
          [
            h.legend([h.Class(LABEL_LOOK)], label(true)),
            choiceList(
              {
                choices: field.options.map((option, index) => ({
                  checked: selected.includes(option.value),
                  id: `${inputId}_${String(index)}`,
                  label: option.label,
                  value: option.value,
                })),
                hasErrors,
                name,
              },
              h
            ),
          ]
        ),
      ];
    }

    if (field.fieldType === "select") {
      const current = selected.at(-1) ?? "";

      return [
        h.label([h.For(inputId), h.Class(LABEL_LOOK)], label(true)),
        h.select(
          [
            h.Class(SELECT_LOOK),
            ...optional(hasErrors, h.AriaInvalid(true)),
            h.Id(inputId),
            h.Name(name),
            ...optional(field.controlRequired, h.Required(true)),
            ...describedBy(fieldDescribedBy).map((ids) =>
              h.AriaDescribedBy(ids)
            ),
          ],
          [{ label: "—", value: "" }, ...field.options].map((option) =>
            h.option(
              [
                h.Attribute("value", option.value),
                ...optional(
                  option.value === current,
                  h.Attribute("selected", "")
                ),
              ],
              [option.label]
            )
          )
        ),
      ];
    }

    if (field.fieldType === "checkbox") {
      const checked = selected.some(
        (value) => value !== "" && value !== "false"
      );

      return [
        h.label(
          [h.Class("inline-flex items-center cursor-pointer")],
          [
            h.input([
              h.Type("checkbox"),
              h.Class(
                "w-4 h-4 rounded border border-border accent-primary shrink-0 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:ring-offset-2"
              ),
              h.Id(inputId),
              h.Name(name),
              h.Attribute("value", "true"),
              ...describedBy(fieldDescribedBy).map((ids) =>
                h.AriaDescribedBy(ids)
              ),
              ...optional(checked, h.Attribute("checked", "")),
            ]),
            h.span(
              [h.Class("ml-2 text-sm text-foreground first-letter:uppercase")],
              label(false)
            ),
          ]
        ),
      ];
    }

    return [
      h.label([h.For(inputId), h.Class(LABEL_LOOK)], label(true)),
      textControl(
        {
          chips: null,
          describedBy: fieldDescribedBy,
          hasErrors,
          id: inputId,
          maxLength: field.maxLength,
          name,
          required: field.controlRequired,
          value: selected.at(-1) ?? "",
        },
        h
      ),
    ];
  };

  const isChips = field.offersCustom && field.isMultiple;

  const custom = (): readonly Html[] => {
    if (!field.offersCustom) {
      return [];
    }

    const control = textControl(
      {
        ariaLabel: translator.t("Custom value for: %(question)s", {
          question: field.question,
        }),
        chips: isChips
          ? {
              limit: translator.t("This value is too long to add here."),
              remove: translator.t("Remove"),
            }
          : null,
        describedBy: [helpId, customErrorId],
        hasErrors: customErrors.length > 0,
        id: customId,
        maxLength: field.maxLength,
        name: customName,
        placeholder: translator.t("Or type a custom value"),
        required: false,
        value: lastValue(options.draft, customName),
      },
      h
    );

    return [
      isChips
        ? h.div(
            [
              h.DataAttribute("write-in", name),
              h.OnMount(EnhanceWriteIn({ name })),
            ],
            [control]
          )
        : control,
      errorBlock(customErrorId, customErrors, h),
      isChips
        ? h.span(
            [
              h.Class("text-xs text-foreground-muted"),
              h.DataAttribute(
                "chips-hint",
                translator.t("Type a value and press Enter to add it.")
              ),
            ],
            [
              options.enhancedWriteIns.includes(name)
                ? translator.t("Type a value and press Enter to add it.")
                : translator.t("semicolon separated"),
            ]
          )
        : h.empty,
    ];
  };

  return h.div(
    [h.Class("flex flex-col gap-y-1 mb-4"), h.Key(name)],
    [
      ...main(),
      ...custom(),
      helpId === ""
        ? h.empty
        : h.div(
            [
              h.Id(helpId),
              h.Class("text-xs text-foreground-muted"),
              h.InnerHTML(field.helpHtml),
            ],
            []
          ),
      errorBlock(errorId, errors, h),
    ]
  );
};
