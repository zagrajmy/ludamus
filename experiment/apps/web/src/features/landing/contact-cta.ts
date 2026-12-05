import type { HtmlBuilder } from "foldkit/html";

import { LandingMessage } from "../../client/landing/message.js";
import type { LandingModel } from "../../client/landing/model.js";
import { cx } from "../../ui/cx.js";
import { copyPopoverClass } from "../../ui/feed-card.js";
import { icon } from "../../ui/icon.js";
import { clipboardOutline } from "../../ui/icons.js";
import type { PageContext } from "../page-context.js";

type H = HtmlBuilder<LandingMessage>;

const copyPopover = (
  options: Readonly<{ context: PageContext; isCopied: boolean }>,
  h: H
) =>
  h.span(
    [
      h.Role("status"),
      h.AriaLive("polite"),
      h.DataAttribute("copy-popover", ""),
      ...(options.isCopied ? [h.DataAttribute("show", "")] : []),
      h.Class(copyPopoverClass),
    ],
    [options.isCopied ? options.context.translator.t("Copied!") : ""]
  );

export const contactCopyChip = (
  model: LandingModel,
  context: PageContext,
  h: H
) =>
  h.button(
    [
      h.Type("button"),
      h.Class("icon-btn gap-1.5 px-2 py-1 text-sm"),
      h.Title(context.translator.t("Copy to clipboard")),
      h.OnClick(LandingMessage.ClickedCopyContact()),
    ],
    [
      h.code(
        [h.Class("text-foreground text-box-trim-both")],
        [model.contactEmail]
      ),
      icon(clipboardOutline, { class: "size-4 text-foreground-muted" }, h),
      h.span([h.Class("sr-only")], [context.translator.t("Copy to clipboard")]),
      copyPopover({ context, isCopied: model.isContactCopied }, h),
    ]
  );

const shield = (h: H) =>
  h.svg(
    [
      h.Class("inline-block align-[-0.2em] mr-1"),
      h.Width("16"),
      h.Height("16"),
      h.ViewBox("0 0 16 16"),
      h.Fill("none"),
      h.AriaHidden(true),
    ],
    [
      h.path([
        h.D(
          "M8 1.5 13.5 4v4c0 3.2-2.3 5.7-5.5 6.5C4.8 13.7 2.5 11.2 2.5 8V4L8 1.5Z"
        ),
        h.Stroke("#2dd4b3"),
        h.StrokeWidth("1.5"),
        h.StrokeLinejoin("round"),
      ]),
      h.path([
        h.D("m5.8 8 1.6 1.6 2.8-3"),
        h.Stroke("#2dd4b3"),
        h.StrokeWidth("1.5"),
        h.StrokeLinecap("round"),
        h.StrokeLinejoin("round"),
      ]),
    ]
  );

export const contactCta = (
  options: Readonly<{ extraClass: string; noteClass: string }>,
  model: LandingModel,
  context: PageContext,
  h: H
) => {
  const { t } = context.translator;

  return h.div(
    [],
    [
      h.div(
        [h.Class(cx("flex flex-wrap items-stretch gap-3", options.extraClass))],
        [
          h.a(
            [
              h.Class("btn btn-primary max-sm:grow max-sm:min-h-12"),
              h.Href(
                `mailto:${model.contactEmail}?subject=${encodeURIComponent(t("My event in Zagrajmy"))}`
              ),
            ],
            [
              h.span(
                [h.Class("max-sm:hidden")],
                [t("Run your event with Zagrajmy")]
              ),
              h.span([h.Class("sm:hidden")], [t("Run your event")]),
            ]
          ),
          h.button(
            [
              h.Type("button"),
              h.Class(
                "btn btn-secondary text-sm w-auto! max-sm:grow max-sm:min-h-12"
              ),
              h.OnClick(LandingMessage.ClickedCopyContact()),
            ],
            [
              h.code(
                [h.Class("text-[0.9375rem] text-box-trim-both")],
                [model.contactEmail]
              ),
              icon(clipboardOutline, { class: "size-4 opacity-60" }, h),
              h.span([h.Class("sr-only")], [t("Copy the address")]),
              copyPopover({ context, isCopied: model.isContactCopied }, h),
            ]
          ),
        ]
      ),
      h.p(
        [
          h.Class(
            cx("mt-4 text-[0.95rem] text-foreground-muted", options.noteClass)
          ),
        ],
        [
          shield(h),
          t(
            "We reply with a concrete plan for your event, and asking commits you to nothing."
          ),
        ]
      ),
    ]
  );
};
