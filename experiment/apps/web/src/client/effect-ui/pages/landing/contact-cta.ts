import type { Html } from "effect/ui/html";

import { cx } from "../../../../ui/cx.js";
import { clipboardOutline } from "../../../../ui/icons.js";
import { copyPopoverClass } from "../../../../ui/surfaces.js";
import type { LandingFlags } from "../../../landing/flags.js";
import { Icon } from "../../kit/icon.js";
import type { LandingContext } from "./context.js";

const copyPopover = <M>(h: Html.H<M>) =>
  h.span
    .attr("role", "status")
    .attr("aria-live", "polite")
    .attr("data-copy-popover", "")
    .class(copyPopoverClass);

const copyTarget = (
  key: string,
  model: LandingFlags,
  context: LandingContext
) =>
  ({
    "data-copy-done": context.translator.t("Copied!"),
    "data-copy-key": key,
    "data-copy-text": model.contactEmail,
  }) as const;

export const contactCopyChip = <M>(
  model: LandingFlags,
  context: LandingContext,
  h: Html.H<M>
) =>
  h.button
    .attr("type", "button")
    .class("icon-btn gap-1.5 px-2 py-1 text-sm")
    .attr("title", context.translator.t("Copy to clipboard"))
    .attrs(copyTarget("contact-chip", model, context))
    .children(
      h.code
        .class("text-foreground text-box-trim-both")
        .children(model.contactEmail),
      Icon(h, clipboardOutline, "size-4 text-foreground-muted"),
      h.span
        .class("sr-only")
        .children(context.translator.t("Copy to clipboard")),
      copyPopover(h)
    );

const shield = <M>(h: Html.H<M>) =>
  h.svg
    .class("inline-block align-[-0.2em] mr-1")
    .attr("width", "16")
    .attr("height", "16")
    .attr("viewBox", "0 0 16 16")
    .attr("fill", "none")
    .attr("aria-hidden", "true")
    .children(
      h.path
        .attr(
          "d",
          "M8 1.5 13.5 4v4c0 3.2-2.3 5.7-5.5 6.5C4.8 13.7 2.5 11.2 2.5 8V4L8 1.5Z"
        )
        .attr("stroke", "#2dd4b3")
        .attr("stroke-width", "1.5")
        .attr("stroke-linejoin", "round"),
      h.path
        .attr("d", "m5.8 8 1.6 1.6 2.8-3")
        .attr("stroke", "#2dd4b3")
        .attr("stroke-width", "1.5")
        .attr("stroke-linecap", "round")
        .attr("stroke-linejoin", "round")
    );

export const contactCta = <M>(
  options: Readonly<{ extraClass: string; noteClass: string }>,
  model: LandingFlags,
  context: LandingContext,
  h: Html.H<M>
) => {
  const { t } = context.translator;

  return h.div.children(
    h.div
      .class(cx("flex flex-wrap items-stretch gap-3", options.extraClass))
      .children(
        h.a
          .class("btn btn-primary max-sm:grow max-sm:min-h-12")
          .attr(
            "href",
            `mailto:${model.contactEmail}?subject=${encodeURIComponent(t("My event in Zagrajmy"))}`
          )
          .children(
            h.span
              .class("max-sm:hidden")
              .children(t("Run your event with Zagrajmy")),
            h.span.class("sm:hidden").children(t("Run your event"))
          ),
        h.button
          .attr("type", "button")
          .class(
            "btn btn-secondary text-sm w-auto! max-sm:grow max-sm:min-h-12"
          )
          .attrs(copyTarget("contact-cta", model, context))
          .children(
            h.code
              .class("text-[0.9375rem] text-box-trim-both")
              .children(model.contactEmail),
            Icon(h, clipboardOutline, "size-4 opacity-60"),
            h.span.class("sr-only").children(t("Copy the address")),
            copyPopover(h)
          )
      ),
    h.p
      .class(cx("mt-4 text-[0.95rem] text-foreground-muted", options.noteClass))
      .children(
        shield(h),
        t(
          "We reply with a concrete plan for your event, and asking commits you to nothing."
        )
      )
  );
};
