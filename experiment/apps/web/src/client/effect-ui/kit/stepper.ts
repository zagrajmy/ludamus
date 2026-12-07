import type { Html } from "effect/ui/html";

import { minusMini, plusMini } from "../../../ui/icons.js";
import { Icon } from "./icon.js";

export type StepperValue = Readonly<{
  max: number;
  min: number;
  text: string;
}>;

const parsed = (value: StepperValue) =>
  value.text.trim() === "" ? Number.NaN : Number(value.text);

export const clampedText = (value: StepperValue) => {
  const current = parsed(value);

  if (Number.isNaN(current)) {
    return "";
  }

  return String(Math.min(value.max, Math.max(value.min, Math.trunc(current))));
};

export const steppedText = (value: StepperValue, delta: number) => {
  const current = parsed(value);

  return clampedText({
    ...value,
    text: String((Number.isNaN(current) ? value.min : current) + delta),
  });
};

export const reachedMin = (value: StepperValue) => parsed(value) <= value.min;

export const reachedMax = (value: StepperValue) => parsed(value) >= value.max;

const buttonLook =
  "w-8 grid place-items-center bg-bg-tertiary text-foreground-secondary hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:text-foreground-secondary";

export const Stepper = <M>(
  h: Html.H<M>,
  options: Readonly<{
    decreaseLabel: string;
    describedBy: string | undefined;
    hasErrors: boolean;
    id: string;
    increaseLabel: string;
    name: string;
    onCommit: (text: string) => M;
    onEdge: (edge: "max" | "min") => M;
    onInput: (text: string) => M;
    onStep: (delta: number) => M;
    value: StepperValue;
  }>
) =>
  h.div
    .class(
      "inline-flex self-start items-stretch rounded-lg border overflow-hidden has-[input:focus-visible]:border-border-focus has-[input:focus-visible]:shadow-[0_0_0_2px_var(--color-background),0_0_0_4px_var(--color-primary)]",
      options.hasErrors ? "border-danger" : "border-border"
    )
    .children(
      h.button
        .attrs({
          "aria-controls": options.id,
          "aria-label": options.decreaseLabel,
          tabindex: "-1",
          type: "button",
        })
        .attr("disabled", reachedMin(options.value) ? "" : undefined)
        .class(buttonLook)
        .on("click", options.onStep(-1))
        .children(Icon(h, minusMini, "w-4 h-4")),
      h.input
        .id(options.id)
        .attrs({
          "aria-describedby": options.describedBy,
          "aria-invalid": options.hasErrors ? "true" : undefined,
          inputmode: "numeric",
          max: String(options.value.max),
          min: String(options.value.min),
          name: options.name,
          type: "number",
        })
        .value(options.value.text)
        .class(
          "w-10 py-1.5 text-center text-base sm:text-sm border-0 bg-bg-secondary text-foreground tabular-nums focus:ring-0 focus-visible:shadow-none! disabled:opacity-50 disabled:cursor-not-allowed [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        )
        .on("input", ({ value }) => options.onInput(value))
        .on("change", ({ value }) => options.onCommit(value))
        .on(
          "keydown",
          ({ key }) => {
            if (key === "Home") {
              return options.onEdge("min");
            }

            return key === "End" ? options.onEdge("max") : undefined;
          },
          { preventDefault: true }
        ),
      h.button
        .attrs({
          "aria-controls": options.id,
          "aria-label": options.increaseLabel,
          tabindex: "-1",
          type: "button",
        })
        .attr("disabled", reachedMax(options.value) ? "" : undefined)
        .class(buttonLook)
        .on("click", options.onStep(1))
        .children(Icon(h, plusMini, "w-4 h-4"))
    );
