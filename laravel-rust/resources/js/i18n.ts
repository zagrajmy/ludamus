import { createContext, useContext } from "react";

import type { Locale } from "./generated/Locale";

export type { Locale };

type Catalog = { messages: Record<string, string>; plurals: Record<string, string[]> };

type Vars = Record<string, string | number>;

let polish: Catalog = { messages: {}, plurals: {} };

/** Load the Polish strings before the first render. English needs none: msgids are English. */
export async function loadCatalog(locale: Locale): Promise<void> {
  if (locale === "pl") {
    polish = (await import("./i18n/pl.json")).default;
  }
}

export const LocaleContext = createContext<Locale>("pl");

const normalize = (msgid: string) => msgid.replace(/\s+/g, " ").trim();

const interpolate = (message: string, vars: Vars = {}) =>
  message.replace(/%\((\w+)\)[sd]|\{(\w+)\}|%%/g, (token, python?: string, brace?: string) => {
    if (token === "%%") {
      return "%";
    }
    const name = python ?? brace ?? "";
    return Object.hasOwn(vars, name) ? String(vars[name]) : token;
  });

/** Polish has four plural forms; the catalog's Plural-Forms header picks them this way. */
const polishForm = (n: number) => {
  if (n === 1) {
    return 0;
  }
  if (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14)) {
    return 1;
  }
  if (
    (n % 10 >= 0 && n % 10 <= 1) ||
    (n % 10 >= 5 && n % 10 <= 9) ||
    (n % 100 >= 12 && n % 100 <= 14)
  ) {
    return 2;
  }
  return 3;
};

export type Translate = {
  locale: Locale;
  t: (msgid: string, vars?: Vars) => string;
  tc: (context: string, msgid: string, vars?: Vars) => string;
  n: (singular: string, plural: string, count: number, vars?: Vars) => string;
  nc: (context: string, singular: string, plural: string, count: number) => string;
};

function choosePlural(
  locale: Locale,
  {
    context,
    singular,
    plural,
    count,
    vars,
  }: { context?: string; singular: string; plural: string; count: number; vars?: Vars },
) {
  const key = normalize(singular);
  const catalogKey = context === undefined ? key : `${context}\u0004${key}`;
  const forms = locale === "pl" ? polish.plurals[catalogKey] : undefined;
  const chosen = forms?.[polishForm(count)] ?? (count === 1 ? key : normalize(plural));
  return interpolate(chosen, { counter: count, count, ...vars });
}

export function translator(locale: Locale): Translate {
  return {
    locale,
    t: (msgid, vars) => {
      const key = normalize(msgid);
      return interpolate(locale === "pl" ? (polish.messages[key] ?? key) : key, vars);
    },
    tc: (context, msgid, vars) => {
      const key = normalize(msgid);
      return interpolate(
        locale === "pl" ? (polish.messages[`${context}\u0004${key}`] ?? key) : key,
        vars,
      );
    },
    n: (singular, plural, count, vars) => choosePlural(locale, { singular, plural, count, vars }),
    nc: (context, singular, plural, count) =>
      choosePlural(locale, { context, singular, plural, count }),
  };
}

export function useT(): Translate {
  return translator(useContext(LocaleContext));
}
