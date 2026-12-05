import { Effect, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";

import { Locale, translator } from "../../../ui/i18n.js";
import { ThemeChoice, themeGlyphs } from "../../../ui/theme.js";
import {
  applyTheme,
  darkSchemeQuery,
  readStoredTheme,
} from "../../shell/browser.js";

export const ThemeSwitcherMessage = UiSchema.TaggedEnum({
  AppliedTheme: {},
  ChangedSystemColorScheme: {},
  ChangedTheme: { theme: ThemeChoice },
  SucceededReadStoredTheme: { theme: ThemeChoice },
});

export const ReadStoredTheme = Command.make("ReadStoredTheme", {}, () =>
  readStoredTheme.pipe(
    Effect.map((theme) =>
      ThemeSwitcherMessage.SucceededReadStoredTheme({ theme })
    )
  )
);

export const ApplyTheme = Command.make(
  "ApplyTheme",
  { args: { persist: Schema.Boolean, theme: ThemeChoice } },
  (options) =>
    applyTheme(options).pipe(Effect.as(ThemeSwitcherMessage.AppliedTheme()))
);

const positions: Readonly<Record<ThemeChoice, number>> = {
  dark: 2,
  light: 1,
  system: 0,
};

const titles: Readonly<Record<ThemeChoice, string>> = {
  dark: "Dark theme",
  light: "Light theme",
  system: "System theme",
};

export const ThemeSwitcher = Html.component({
  message: ThemeSwitcherMessage,
  model: Schema.Struct({ isThemeRead: Schema.Boolean, theme: ThemeChoice }),
  name: "ThemeSwitcher",
  props: Schema.Struct({ locale: Locale }),
}).make({
  init: ($) =>
    $.set({ isThemeRead: false, theme: "system" }).run(ReadStoredTheme.make()),
  subscriptions: ($) => [
    $.model.isThemeRead &&
      $.model.theme === "system" &&
      HtmlSubscription.onMediaQuery(darkSchemeQuery, () =>
        ThemeSwitcherMessage.ChangedSystemColorScheme()
      ),
  ],
  update: {
    AppliedTheme: ($) => $.model,
    ChangedSystemColorScheme: ($) =>
      $.model.isThemeRead && $.model.theme === "system"
        ? $.run(ApplyTheme.make({ persist: false, theme: "system" }))
        : $.model,
    ChangedTheme: ($, { theme }) =>
      $.evolve({ isThemeRead: true, theme }).run(
        ApplyTheme.make({ persist: true, theme })
      ),
    SucceededReadStoredTheme: ($, { theme }) =>
      $.evolve({ isThemeRead: true, theme }),
  },
  view: (h, model) => {
    const t = translator(h.props.locale);

    return h.fieldset
      .class(
        "relative flex items-center gap-0.5 rounded-lg p-0.5 bg-bg-tertiary"
      )
      .children(
        h.legend.class("sr-only").children(t.t("Select a display theme:")),
        h.span
          .class(
            "theme-indicator absolute w-8 h-8 rounded-md transition-transform duration-200 ease-out bg-bg-secondary shadow-[0_1px_2px_rgba(0,0,0,0.05)]"
          )
          .style({ transform: `translateX(${positions[model.theme] * 34}px)` }),
        ThemeChoice.literals.map((theme) =>
          h.span
            .key(theme)
            .class("relative h-full z-10")
            .children(
              h.input
                .attrs({
                  id: `theme-${theme}`,
                  name: "theme",
                  type: "radio",
                  value: theme,
                })
                .class("sr-only peer")
                .checked(model.theme === theme)
                .on("change", ThemeSwitcherMessage.ChangedTheme({ theme })),
              h.label
                .attrs({ for: `theme-${theme}`, title: t.t(titles[theme]) })
                .class(
                  "flex items-center justify-center w-8 h-8 rounded-md cursor-pointer transition-colors text-foreground-muted"
                )
                .children(
                  h.span.class("sr-only").children(t.t(theme)),
                  h.svg
                    .attrs({
                      height: "16",
                      "stroke-linejoin": "round",
                      viewBox: "0 0 16 16",
                      width: "16",
                    })
                    .class("text-current")
                    .children(
                      h.path.attrs({
                        "clip-rule": "evenodd",
                        d: themeGlyphs[theme].d,
                        fill: "currentColor",
                        "fill-rule": "evenodd",
                        transform: themeGlyphs[theme].transform,
                      })
                    )
                )
            )
        )
      );
  },
});
