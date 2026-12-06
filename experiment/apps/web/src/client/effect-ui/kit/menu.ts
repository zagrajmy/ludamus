import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import { cx } from "../../../ui/cx.js";
import { menuSurfaceClass } from "../../../ui/surfaces.js";

export const MenuSurface = <M, C extends View.Children<M>>(
  h: Html.H<M>,
  options: Readonly<{
    children: C;
    extraClass: string;
    isOpen: boolean;
    origin?: string;
  }>
) =>
  h.div
    .class(menuSurfaceClass(options))
    .attr("data-menu-surface", "")
    .attr("data-menu-visible", options.isOpen ? "" : undefined)
    .children(options.children);

export const DisclosureMenu = <M>(
  h: Html.H<M>,
  options: Readonly<{
    hover?: boolean;
    id: string;
    isOpen: boolean;
    onToggle: (isOpen: boolean) => M;
    panel: View.Input<M>;
    panelClass: string;
    trigger: View.Input<M>;
    triggerClass: string;
    triggerLabel?: string;
  }>
) => {
  const { isOpen, onToggle } = options;
  const isHover = options.hover === true;

  const menu = h.div
    .class("relative")
    .attr("data-menu", "")
    .attr("data-menu-hover", isHover ? "" : undefined)
    .on(
      "keydown",
      ({ key }) => (key === "Escape" && isOpen ? onToggle(false) : undefined),
      { preventDefault: true }
    )
    .on("focusout", ({ within }) => (within ? undefined : onToggle(false)));

  const hovered = isHover
    ? menu
        .on("pointerenter", ({ pointerType }) =>
          pointerType === "touch" ? undefined : onToggle(true)
        )
        .on("pointerleave", ({ pointerType }) =>
          pointerType === "touch" ? undefined : onToggle(false)
        )
    : menu;

  return hovered.children(
    h.button
      .attr("type", "button")
      .attr("data-menu-button", "")
      .attr("aria-controls", options.id)
      .attr("aria-expanded", isOpen ? "true" : "false")
      .attr("aria-label", options.triggerLabel)
      .class(cx(options.triggerClass))
      .on("click", onToggle(!isOpen))
      .children(options.trigger),
    h.div
      .id(options.id)
      .attr("data-menu-panel", "")
      .attr("hidden", isOpen ? undefined : "")
      .class(options.panelClass)
      .children(options.panel)
  );
};
