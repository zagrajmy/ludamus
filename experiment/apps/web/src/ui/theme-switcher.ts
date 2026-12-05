import type { HtmlBuilder } from "foldkit/html";

import type { Translator } from "./i18n.js";
import {
  ThemeChoice,
  themeColors,
  themeGlyphs,
  themeStorageKey,
} from "./theme.js";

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

export const themeSwitcher = <Message>(
  options: Readonly<{
    current: ThemeChoice;
    onChange: (theme: ThemeChoice) => Message;
    translator: Translator;
  }>,
  h: HtmlBuilder<Message>
) =>
  h.fieldset(
    [
      h.Class(
        "relative flex items-center gap-0.5 rounded-lg p-0.5 bg-bg-tertiary"
      ),
    ],
    [
      h.legend(
        [h.Class("sr-only")],
        [options.translator.t("Select a display theme:")]
      ),
      h.span([
        h.Class(
          "theme-indicator absolute w-8 h-8 rounded-md transition-transform duration-200 ease-out bg-bg-secondary shadow-[0_1px_2px_rgba(0,0,0,0.05)]"
        ),
        h.Style({
          transform: `translateX(${positions[options.current] * 34}px)`,
        }),
      ]),
      ...ThemeChoice.literals.map((theme) =>
        h.span(
          [h.Key(theme), h.Class("relative h-full z-10")],
          [
            h.input([
              h.Type("radio"),
              h.Name("theme"),
              h.Value(theme),
              h.Id(`theme-${theme}`),
              h.Class("sr-only peer"),
              h.Checked(options.current === theme),
              h.OnChange(() => options.onChange(theme)),
            ]),
            h.label(
              [
                h.For(`theme-${theme}`),
                h.Class(
                  "flex items-center justify-center w-8 h-8 rounded-md cursor-pointer transition-colors text-foreground-muted"
                ),
                h.Title(options.translator.t(titles[theme])),
              ],
              [
                h.span([h.Class("sr-only")], [options.translator.t(theme)]),
                h.svg(
                  [
                    h.Height("16"),
                    h.Width("16"),
                    h.StrokeLinejoin("round"),
                    h.ViewBox("0 0 16 16"),
                    h.Class("text-current"),
                  ],
                  [
                    h.path([
                      h.FillRule("evenodd"),
                      h.ClipRule("evenodd"),
                      h.D(themeGlyphs[theme].d),
                      h.Fill("currentColor"),
                      h.Transform(themeGlyphs[theme].transform),
                    ]),
                  ]
                ),
              ]
            ),
          ]
        )
      ),
    ]
  );

export const themeInitScript = `(function(){var c=document.documentElement.classList;var t=null;try{t=localStorage.getItem(${JSON.stringify(themeStorageKey)})}catch(e){}if(t==="light"){c.add("light")}else if(t==="dark"||(t!=="light"&&window.matchMedia("(prefers-color-scheme: dark)").matches)){c.add("dark")}var m=document.querySelector('meta[name="theme-color"]');if(m){m.content=c.contains("dark")?${JSON.stringify(themeColors.dark)}:${JSON.stringify(themeColors.light)}}})();`;
