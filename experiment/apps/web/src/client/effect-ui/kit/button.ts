import type { Html } from "effect/ui/html";

import { cx } from "../../../ui/cx.js";
import type { IconData } from "../../../ui/icon.js";
import { Icon } from "./icon.js";

export type ButtonVariant = "primary" | "secondary";

const variantClasses: Readonly<Record<ButtonVariant, string>> = {
  primary: "btn btn-primary",
  secondary: "btn btn-secondary",
};

const buttonClass = (variant: ButtonVariant, isFullWidthMobile: boolean) =>
  cx(
    variantClasses[variant],
    "px-4 py-2 text-sm",
    isFullWidthMobile && "max-md:w-full"
  );

const body = <M>(h: Html.H<M>, text: string, icon: IconData | undefined) => [
  icon !== undefined && Icon(h, icon, "w-4 h-4"),
  h.span.class("btn-label").children(text),
];

export const Button = <M>(
  h: Html.H<M>,
  options: Readonly<{ text: string; variant: ButtonVariant }>
) =>
  h.button
    .attr("type", "button")
    .class(buttonClass(options.variant, false))
    .children(body(h, options.text, undefined));

export const LinkButton = <M>(
  h: Html.H<M>,
  options: Readonly<{
    href: string;
    icon?: IconData;
    text: string;
    variant?: ButtonVariant;
  }>
) =>
  h.a
    .attr("href", options.href)
    .class(buttonClass(options.variant ?? "primary", false))
    .children(body(h, options.text, options.icon));
