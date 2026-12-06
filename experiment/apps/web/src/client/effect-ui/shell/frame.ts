import { Option } from "effect";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import type { Translator } from "../../../ui/i18n.js";
import {
  licenseUrl,
  PRIVACY_POLICY_PATH,
  sourceUrl,
  TERMS_OF_SERVICE_PATH,
} from "../../../ui/paths.js";
import type { ShellFlags } from "../../shell/flags.js";
import { LogoLockup, LogoMark } from "../kit/brand.js";
import { LinkedText } from "../kit/text.js";
import { IslandSlot, shellIslandsOf } from "./islands.js";

export const mainContentId = "main-content";

export type FrameLayout = "bleed" | "contained";

const mainClasses: Readonly<Record<FrameLayout, string>> = {
  bleed: "grow flex flex-col w-full mb-8",
  contained:
    "grow flex flex-col max-w-7xl mx-auto px-4 md:px-6 lg:px-8 py-6 w-full mb-8",
};

export const Navbar = <M>(h: Html.H<M>, shell: ShellFlags, t: Translator) => {
  const { links } = shell;

  return h.nav
    .class(
      "sticky top-0 z-50 border-b bg-bg-secondary border-border panel:static print:hidden"
    )
    .children(
      h.div
        .class(
          "max-w-7xl mx-auto px-4 md:px-6 lg:px-8 panel:max-w-none lg:panel:px-4"
        )
        .children(
          h.div.class("flex justify-between h-14").children(
            h.div.class("flex items-center gap-6").children(
              h.div
                .class(
                  "flex items-center gap-1 text-neutral-800 dark:text-neutral-200"
                )
                .children(
                  h.a
                    .attr("href", links.home)
                    .class("flex items-center gap-1")
                    .attr("data-brand-hover", "tuck-in")
                    .children(
                      LogoMark(h, "size-6 sm:hidden w-auto"),
                      h.span.class("sr-only sm:hidden").children("zagrajmy"),
                      LogoLockup(h, "hidden sm:block h-8 w-auto")
                    ),
                  !shell.isRootSphere &&
                    h.a
                      .attr("href", links.sphere)
                      .class(
                        "flex items-center gap-2 text-xl font-semibold tracking-tight"
                      )
                      .children(
                        h.span
                          .class("text-foreground-muted")
                          .attr("aria-hidden", "true")
                          .children("/"),
                        Option.isSome(shell.sphere.logoUrl) &&
                          h.img
                            .attrs({
                              alt: "",
                              height: "24",
                              src: shell.sphere.logoUrl.value,
                              width: "24",
                            })
                            .class("h-6 w-[35px] rounded object-contain"),
                        h.span
                          .class(
                            Option.isSome(shell.sphere.logoUrl) &&
                              "max-sm:hidden"
                          )
                          .children(shell.sphere.name)
                      )
                )
            ),
            h.div
              .class("flex items-center gap-2 -translate-y-px")
              .children(
                Option.isSome(shell.viewer)
                  ? IslandSlot(h, "viewer-menus")
                  : h.span
                      .class("inline-flex -translate-y-[.5px]")
                      .children(
                        h.a
                          .attr("href", links.login)
                          .class("btn btn-primary text-sm")
                          .children(t.t("Log in"))
                      )
              )
          )
        )
    );
};

export const Footer = <M>(h: Html.H<M>, shell: ShellFlags, t: Translator) =>
  h.footer
    .class("border-t py-6 bg-bg-secondary border-border print:hidden")
    .children(
      h.div
        .class(
          "max-w-7xl mx-auto px-4 md:px-6 lg:px-8 panel:max-w-none lg:panel:px-4"
        )
        .children(
          h.div
            .class("flex justify-end items-center gap-2 mb-4")
            .children(IslandSlot(h, "theme")),
          h.div
            .class(
              "flex flex-col sm:flex-row justify-between sm:items-center gap-4 text-sm text-foreground-secondary [&_a]:underline [&_a]:decoration-foreground-muted/50 [&_a:hover]:text-primary [&_a:hover]:decoration-primary/50"
            )
            .children(
              h.p
                .class("text-pretty")
                .children(
                  `© 2025–${shell.year} `,
                  h.a
                    .attr("href", "https://fancysnake.dev/")
                    .children("fancysnake"),
                  " & ",
                  h.a.attr("href", "https://haspar.us/").children("hasparus"),
                  ". ",
                  h.br.class("sm:hidden"),
                  LinkedText(
                    h,
                    t.t(
                      '<a href="%(source_url)s">Source code</a> available under&nbsp;<a href="%(license_url)s">AGPL-3.0</a>.',
                      { license_url: licenseUrl, source_url: sourceUrl }
                    )
                  )
                ),
              h.div
                .class(
                  "flex flex-col items-start sm:flex-row sm:flex-wrap sm:justify-end gap-x-4 gap-y-2"
                )
                .children(
                  h.a
                    .attr("href", shell.links.about)
                    .children(t.t("About Zagrajmy")),
                  h.a.attr("href", shell.links.brand).children(t.t("Brand")),
                  h.a
                    .attr("href", `mailto:${shell.supportEmail}`)
                    .children(t.t("Contact")),
                  h.a
                    .attr("href", PRIVACY_POLICY_PATH)
                    .children(t.t("Privacy Policy")),
                  h.a
                    .attr("href", TERMS_OF_SERVICE_PATH)
                    .children(t.t("Terms of Service"))
                )
            )
        )
    );

export const Frame = <M, C extends View.Children<M>>(
  h: Html.H<M>,
  options: Readonly<{
    content: C;
    layout?: FrameLayout;
    shell: ShellFlags;
    t: Translator;
  }>
) => {
  const { shell, t } = options;
  const islands = shellIslandsOf(shell);

  return h.div
    .class(
      "app-shell font-sans antialiased bg-background text-foreground print:bg-white"
    )
    .children(
      h.div
        .id("app-scroll")
        .class("app-scroll relative")
        .children(
          h.a
            .attr("href", `#${mainContentId}`)
            .class(
              "sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[70] focus:rounded-lg focus:bg-bg-secondary focus:px-4 focus:py-2 focus:shadow-lg"
            )
            .children(t.t("Skip to main content")),
          Navbar(h, shell, t),
          islands.flashes && IslandSlot(h, "flashes"),
          h.main
            .id(mainContentId)
            .attr("tabindex", "-1")
            .class(mainClasses[options.layout ?? "contained"], "outline-none")
            .children(options.content),
          Footer(h, shell, t),
          islands.consent && IslandSlot(h, "consent")
        )
    );
};
