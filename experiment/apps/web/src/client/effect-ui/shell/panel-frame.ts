import { Option } from "effect";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import type { Translator } from "../../../ui/i18n.js";
import type { PanelChromeFlags } from "../../panel/chrome.js";
import type { ShellFlags } from "../../shell/flags.js";
import { Footer, Navbar } from "./frame.js";
import { IslandSlot, shellIslandsOf } from "./islands.js";

export type PanelHeaderView<M> = Readonly<{
  actions?: View.Input<M>;
  adornment?: View.Input<M>;
  subtitle: View.Children<M, never>;
  title: string;
}>;

const DefaultActions = <M>(
  h: Html.H<M>,
  options: Readonly<{ chrome: PanelChromeFlags; t: Translator }>
) => {
  const { t } = options.t;

  return h.div
    .class("hidden sm:flex items-center space-x-4 shrink-0")
    .children(
      Option.isSome(options.chrome.currentEvent) && [
        h.span
          .class("text-sm text-foreground-muted hidden md:inline")
          .children(
            `${t("Event:")} `,
            h.strong.children(options.chrome.currentEvent.value.dateLabel)
          ),
        options.chrome.currentEvent.value.isProposalActive
          ? h.span
              .class(
                "px-3 py-1 bg-success-bg text-success-text text-sm rounded-full whitespace-nowrap"
              )
              .children(t("Proposals Open"))
          : h.span
              .class(
                "px-3 py-1 bg-bg-tertiary text-foreground-secondary text-sm rounded-full whitespace-nowrap"
              )
              .children(t("Proposals Closed")),
      ]
    );
};

const Header = <M>(
  h: Html.H<M>,
  options: Readonly<{
    chrome: PanelChromeFlags;
    header: PanelHeaderView<M>;
    t: Translator;
  }>
) =>
  h.header
    .class(
      "btn-strip-compact bg-bg-secondary border-border border-b px-3 sm:px-4 py-2 sm:py-3 sticky top-0 z-10"
    )
    .children(
      h.div
        .class("flex flex-wrap items-center justify-between gap-2")
        .children(
          IslandSlot(h, "panel-opener"),
          h.div
            .class("min-w-0 grow basis-48")
            .children(
              h.div
                .class("flex items-center gap-2 min-w-0")
                .children(
                  h.h2
                    .class(
                      "text-[1.0625rem]/tight sm:text-xl font-bold text-foreground line-clamp-2 wrap-anywhere"
                    )
                    .children(options.header.title),
                  options.header.adornment
                ),
              h.p
                .class(
                  "mt-1 text-foreground-muted text-sm lg:text-base text-box-trim-start text-pretty"
                )
                .children(options.header.subtitle)
            ),
          options.header.actions ?? DefaultActions(h, options)
        )
    );

export const PanelFrame = <M>(
  h: Html.H<M>,
  options: Readonly<{
    chrome: PanelChromeFlags;
    content: View.Children<M, never>;
    header: PanelHeaderView<M>;
    shell: ShellFlags;
    t: Translator;
  }>
) => {
  const { chrome, shell, t } = options;
  const islands = shellIslandsOf(shell);

  return h.div
    .class(
      "panel-shell app-shell relative font-sans antialiased bg-background text-foreground"
    )
    .children(
      h.div
        .id("app-scroll")
        .class("app-scroll relative")
        .children(
          h.a
            .attr("href", "#main-content")
            .class(
              "sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[70] focus:rounded-lg focus:bg-bg-secondary focus:px-4 focus:py-2 focus:shadow-lg"
            )
            .children(t.t("Skip to main content")),
          Navbar(h, shell, t),
          h.div.class("flex flex-1").children(
            IslandSlot(h, "panel-sidebar"),
            h.main
              .attr("data-ph-mask", "")
              .class(
                "flex min-h-0 min-w-0 flex-1 flex-col [&_.tab-shell]:rounded-t-none [&_.tab-shell-bar]:pt-1.5 max-sm:[&_.tab-shell-bar]:px-1.5 max-sm:[&_.tab-shell-body]:px-1.5"
              )
              .children(
                Header(h, { chrome, header: options.header, t }),
                islands.flashes && IslandSlot(h, "flashes"),
                h.div
                  .class(
                    "relative z-0 flex min-h-0 flex-1 flex-col [&>.tab-shell]:border-0"
                  )
                  .children(options.content)
              )
          ),
          Footer(h, shell, t),
          islands.consent && IslandSlot(h, "consent")
        )
    );
};

export const panelCrumbs = <M>(
  h: Html.H<M>,
  options: Readonly<{
    backHref: string;
    backLabel: string;
    eventName: string;
    eventSlug: string;
  }>
) => [
  h.a
    .attr("href", `/panel/event/${options.eventSlug}/`)
    .class(
      "underline underline-offset-3 decoration-foreground-muted/50 hover:text-foreground hover:decoration-foreground/50"
    )
    .children(options.eventName),
  " ",
  h.span.attr("aria-hidden", "true").children("·"),
  " ",
  h.a
    .attr("href", options.backHref)
    .class(
      "underline underline-offset-3 decoration-foreground-muted/50 hover:text-foreground hover:decoration-foreground/50"
    )
    .children(options.backLabel),
];
