import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import { cx } from "../../../ui/cx.js";
import type { Translator } from "../../../ui/i18n.js";
import type { IconData } from "../../../ui/icon.js";
import { informationCircleOutline } from "../../../ui/icons.js";
import { Icon } from "./icon.js";

export type TableColumn = Readonly<{ align?: "right"; label: string }>;

export const TableHead = <M>(
  h: Html.H<M>,
  columns: readonly TableColumn[],
  options: Readonly<{ stacked?: boolean }> = {}
) =>
  h.thead
    .class(cx("bg-bg-tertiary", options.stacked === true && "max-sm:sr-only"))
    .attr("role", options.stacked === true ? "rowgroup" : undefined)
    .children(
      h.tr.attr("role", options.stacked === true ? "row" : undefined).children(
        columns.map((column) =>
          h.th
            .attr("scope", "col")
            .attr("role", options.stacked === true ? "columnheader" : undefined)
            .class(
              `px-6 py-3 ${column.align === "right" ? "text-right" : "text-left"} text-xs font-medium text-foreground-muted uppercase tracking-wider`
            )
            .children(column.label)
        )
      )
    );

export const TesseraTable = <M>(
  h: Html.H<M>,
  options: Readonly<{
    body: View.Children<M, never>;
    flush?: boolean;
    stacked?: boolean;
    tableClass?: string;
  }>
) =>
  h.div
    .class(
      options.flush === true
        ? "border-b border-border bg-bg-secondary"
        : "card overflow-hidden"
    )
    .children(
      h.div.class("overflow-x-auto").children(
        h.table
          .attr("role", options.stacked === true ? "table" : undefined)
          .class(cx("min-w-full divide-y divide-border", options.tableClass))
          .children(options.body)
      )
    );

export const EmptyCard = <M>(h: Html.H<M>, children: View.Children<M, never>) =>
  h.div
    .class("panel-bleed")
    .children(h.div.class("card p-8 text-center").children(children));

const pillLook =
  "bg-warm-200/80 dark:bg-neutral-700 text-warm-700 dark:text-neutral-300";

const visiblePills = 3;

export const Pill = <M>(
  h: Html.H<M>,
  options: Readonly<{ icon?: IconData | undefined; value: string }>
) =>
  h.span
    .class(
      cx(
        "inline-flex min-w-0 items-center gap-1 rounded-2xl font-medium max-w-[200px] text-xs px-2 py-0.5",
        pillLook
      )
    )
    .attr("title", options.value)
    .children(
      options.icon !== undefined &&
        Icon(h, options.icon, "size-3.5 shrink-0 opacity-80"),
      h.span.class("truncate").children(options.value)
    );

export const PillList = <M>(
  h: Html.H<M>,
  options: Readonly<{
    icon?: IconData;
    items: readonly string[];
    t: Translator;
  }>
) => {
  if (options.items.length === 0) {
    return h.span
      .class("text-foreground-muted")
      .children(
        h.span.attr("aria-hidden", "true").children("—"),
        h.span.class("sr-only").children(options.t.t("None"))
      );
  }

  const rest = options.items.slice(visiblePills);

  return h.ul.class("flex min-w-0 flex-wrap items-center gap-1").children(
    options.items.slice(0, visiblePills).map((value) =>
      h.li.class("flex min-w-0").children(
        Pill(h, {
          icon: options.icon,
          value,
        })
      )
    ),
    rest.length > 0 &&
      h.li.class("flex").children(
        h.span
          .class(
            cx(
              "inline-flex items-center rounded-2xl text-xs px-2 py-0.5 font-medium",
              pillLook
            )
          )
          .attr("title", rest.join(", "))
          .children(
            `+${rest.length}`,
            h.span.class("sr-only").children(`: ${rest.join(", ")}`)
          )
      )
  );
};

export const InfoPopover = <M>(
  h: Html.H<M>,
  options: Readonly<{ body: string; title: string }>
) =>
  h.details
    .attr("data-info-popover", "")
    .class("relative flex")
    .children(
      h.summary
        .class(
          "list-none cursor-pointer text-foreground-muted/70 hover:text-foreground-muted inline-flex p-1 -m-1 rounded-md focus-visible:outline-2 focus-visible:outline-primary"
        )
        .attrs({ "aria-label": options.title, title: options.title })
        .children(Icon(h, informationCircleOutline, "w-5 h-5")),
      h.div
        .class("absolute left-0 top-full w-80 z-30 pt-2")
        .children(
          h.div
            .class("card p-4 shadow-lg")
            .children(
              h.p
                .class("text-sm font-medium text-foreground")
                .children(options.title),
              h.p
                .class("text-sm mt-1 text-foreground-secondary")
                .children(options.body)
            )
        )
    );

export const ConfirmButton = <M>(
  h: Html.H<M>,
  options: Readonly<{
    class: string;
    confirmLabel: string;
    eventSlug: string;
    icon?: "bell-alert" | "exclamation-triangle";
    kind: string;
    label: string;
    message: string;
    next: string;
    status?: string;
    target: string;
  }>
) =>
  h.button
    .attrs({
      "data-confirm-icon": options.icon ?? "exclamation-triangle",
      "data-confirm-label": options.confirmLabel,
      "data-confirm-message": options.message,
      "data-event-slug": options.eventSlug,
      "data-next": options.next,
      "data-panel-confirm": options.kind,
      "data-status": options.status,
      "data-target": options.target,
      type: "button",
    })
    .class(options.class)
    .children(options.label);

export const RunButton = <M>(
  h: Html.H<M>,
  options: Readonly<{
    class: string;
    eventSlug: string;
    icon?: IconData;
    kind: string;
    label: string;
    next: string;
    status?: string;
    target: string;
  }>
) =>
  h.button
    .attrs({
      "data-event-slug": options.eventSlug,
      "data-next": options.next,
      "data-panel-run": options.kind,
      "data-status": options.status,
      "data-target": options.target,
      type: "button",
    })
    .class(options.class)
    .children(
      options.icon !== undefined && Icon(h, options.icon, "w-4 h-4"),
      h.span.class("btn-label").children(options.label)
    );
