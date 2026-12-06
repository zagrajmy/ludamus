import { Effect, Option, Schema } from "effect";

import { ThemeChoice, themeColors, themeStorageKey } from "../../ui/theme.js";

export const consentStorageKey = "prologue.consent";

export const ConsentChoice = Schema.Literals(["accepted", "declined"]);

export const darkSchemeQuery = "(prefers-color-scheme: dark)";

export class BrowserApiFailed extends Schema.TaggedError<
  BrowserApiFailed,
  { readonly brand: unique symbol }
>()("BrowserApiFailed", {
  api: Schema.Literals(["clipboard", "localStorage"]),
  cause: Schema.Defect(),
}) {}

export const writeClipboard = (text: string) =>
  Effect.tryPromise({
    catch: (cause) => new BrowserApiFailed({ api: "clipboard", cause }),
    try: () => navigator.clipboard.writeText(text),
  });

export const readStorage = (key: string) =>
  Effect.try({
    catch: (cause) => new BrowserApiFailed({ api: "localStorage", cause }),
    try: () => Option.fromNullishOr(window.localStorage.getItem(key)),
  }).pipe(Effect.orElseSucceed(() => Option.none<string>()));

export const writeStorage = (key: string, value: Option.Option<string>) =>
  Effect.try({
    catch: (cause) => new BrowserApiFailed({ api: "localStorage", cause }),
    try: () => {
      Option.match(value, {
        onNone: () => {
          window.localStorage.removeItem(key);
        },
        onSome: (stored) => {
          window.localStorage.setItem(key, stored);
        },
      });
    },
  }).pipe(Effect.ignore);

const decodeTheme = Schema.decodeUnknownOption(ThemeChoice);

export const readStoredTheme = readStorage(themeStorageKey).pipe(
  Effect.map((stored) =>
    stored.pipe(
      Option.flatMap(decodeTheme),
      Option.getOrElse((): ThemeChoice => "system")
    )
  )
);

const resolveTheme = (theme: ThemeChoice) => {
  if (theme !== "system") {
    return theme;
  }

  return window.matchMedia(darkSchemeQuery).matches ? "dark" : "light";
};

export const paintTheme = (theme: ThemeChoice) =>
  Effect.sync(() => {
    const root = document.documentElement;
    const resolved = resolveTheme(theme);
    const pause = document.createElement("style");
    pause.append(
      document.createTextNode("*,*::before,*::after{transition:none!important}")
    );
    document.head.append(pause);
    root.classList.remove("light", "dark");
    root.classList.add(resolved);
    root.style.colorScheme = resolved;
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute(
        "content",
        resolved === "dark" ? themeColors.dark : themeColors.light
      );
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        pause.remove();
      });
    });
  });

export const applyTheme = (options: {
  readonly persist: boolean;
  readonly theme: ThemeChoice;
}) =>
  Effect.gen(function* applyChosenTheme() {
    if (options.persist) {
      yield* writeStorage(
        themeStorageKey,
        options.theme === "system" ? Option.none() : Option.some(options.theme)
      );
    }

    yield* paintTheme(options.theme);
  });
