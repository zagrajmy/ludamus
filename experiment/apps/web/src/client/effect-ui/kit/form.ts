import type { Html } from "effect/ui/html";

export const inputLook =
  "w-full px-3 py-2 text-base sm:text-sm rounded-lg border border-border aria-invalid:border-danger bg-bg-secondary text-foreground placeholder:text-foreground-muted disabled:opacity-50 disabled:cursor-not-allowed";

export const selectLook =
  "w-full px-3 py-2 text-base sm:text-sm rounded-lg border border-border aria-invalid:border-danger bg-bg-secondary text-foreground disabled:opacity-50 disabled:cursor-not-allowed";

export const labelLook =
  "block text-sm font-medium text-foreground-secondary first-letter:uppercase";

export const checkboxLook =
  "w-4 h-4 rounded border border-border accent-primary shrink-0 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:ring-offset-2";

export type SelectChoice = Readonly<{ label: string; value: string }>;

export const FieldLabel = <M>(
  h: Html.H<M>,
  options: Readonly<{ forId: string; text: string }>
) => h.label.attr("for", options.forId).class(labelLook).children(options.text);

export const SelectField = <M>(
  h: Html.H<M>,
  options: Readonly<{
    choices: readonly SelectChoice[];
    id: string;
    name: string;
    selected: string;
  }>
) =>
  h.select
    .id(options.id)
    .attr("name", options.name)
    .class(selectLook, "truncate")
    .children(
      options.choices.map((choice) =>
        h.option
          .key(choice.value)
          .attr("value", choice.value)
          .selected(choice.value === options.selected)
          .children(choice.label)
      )
    );

export const TextField = <M>(
  h: Html.H<M>,
  options: Readonly<{
    id: string;
    name: string;
    placeholder: string;
    value: string;
  }>
) =>
  h.input
    .id(options.id)
    .attrs({
      name: options.name,
      placeholder: options.placeholder,
      type: "text",
    })
    .value(options.value)
    .class(inputLook);

export const Checkbox = <M>(
  h: Html.H<M>,
  options: Readonly<{ ariaLabel: string; id?: string }>
) =>
  h.input
    .attrs({ "aria-label": options.ariaLabel, type: "checkbox" })
    .attr("id", options.id)
    .class(checkboxLook);

export const CsrfField = <M>(h: Html.H<M>, token: string) =>
  h.input.attrs({ name: "csrfmiddlewaretoken", type: "hidden", value: token });
