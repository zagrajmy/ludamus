import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import { cx } from "../../../ui/cx.js";

export type TabLink = Readonly<{
  active: boolean;
  href: string;
  key: string;
  label: string;
}>;

const underlineLink =
  "tab-nav-link inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-t-lg px-4 py-2 text-sm font-medium text-foreground-muted transition-colors aria-[selected=false]:hover:bg-warm-100 aria-[selected=false]:hover:text-foreground dark:aria-[selected=false]:hover:bg-bg-tertiary aria-selected:relative aria-selected:z-10 aria-selected:-mb-px aria-selected:bg-bg-secondary aria-selected:py-2.5 aria-selected:text-foreground aria-selected:shadow-[0_-1px_3px_0_rgba(0,0,0,0.06)]";

export const TabList = <M>(h: Html.H<M>, tabs: readonly TabLink[]) =>
  h.div.class("tab-nav-scroll").children(
    h.nav
      .class("tab-nav flex items-end gap-1")
      .attr("role", "tablist")
      .children(
        tabs.map((tab) =>
          h.a
            .key(tab.key)
            .class(underlineLink)
            .attrs({
              "aria-selected": tab.active ? "true" : "false",
              "data-tab": tab.key,
              href: tab.href,
              role: "tab",
            })
            .children(tab.label)
        )
      )
  );

export const TabShell = <M>(
  h: Html.H<M>,
  options: Readonly<{
    body: View.Children<M, never>;
    bodyClass?: string;
    tabs: readonly TabLink[];
  }>
) =>
  h.div
    .class(
      "tab-shell flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border"
    )
    .children(
      h.div
        .class(
          "tab-shell-bar bg-warm-150 px-3 pt-3 border-b border-border dark:bg-bg-tertiary [&_.tab-nav-link[aria-selected=true]]:border-border [&_.tab-nav-link[aria-selected=true]]:border-b-0 [&_.tab-nav-link[aria-selected=true]]:border"
        )
        .children(TabList(h, options.tabs)),
      h.div
        .class(
          cx(
            "tab-shell-body flex-1 bg-bg-secondary px-3 py-4 shadow-[0_-1px_16px_0_rgba(0,0,0,0.06)] sm:px-4 sm:py-6 lg:px-6",
            options.bodyClass
          )
        )
        .children(h.div.children(options.body))
    );
