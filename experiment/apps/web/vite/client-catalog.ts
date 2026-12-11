import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { Predicate, Schema } from "effect";
import { Visitor, parseSync } from "vite";
import type { Plugin } from "vite";

const CONTEXT_SEPARATOR = "\u0004";

const CATALOG_ID = /\/packages\/i18n\/(?:src|dist)\/catalog\.generated\.json$/u;

const CatalogFile = Schema.fromJsonString(
  Schema.Struct({
    language: Schema.String,
    messages: Schema.Record(Schema.String, Schema.String),
    pluralForms: Schema.String,
    plurals: Schema.Record(Schema.String, Schema.Array(Schema.String)),
  })
);

const decodeCatalog = Schema.decodeUnknownSync(CatalogFile);

const sourceFiles = (directory: string): readonly string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);

    if (entry.isDirectory()) {
      return sourceFiles(file);
    }

    return entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")
      ? [file]
      : [];
  });

const stringLiterals = (directories: readonly string[]) => {
  const literals = new Set<string>();

  const visitor = new Visitor({
    Literal: (node) => {
      if (Predicate.isString(node.value)) {
        literals.add(node.value);
      }
    },
    TemplateElement: (node) => {
      if (node.value.cooked !== null) {
        literals.add(node.value.cooked);
      }
    },
  });

  for (const file of directories.flatMap(sourceFiles)) {
    visitor.visit(
      parseSync(file, readFileSync(file, "utf-8"), { lang: "ts" }).program
    );
  }

  return literals;
};

const pruneCatalog = (source: string, literals: ReadonlySet<string>) => {
  const catalog = decodeCatalog(source);

  const isKept = ([key]: readonly [string, unknown]) =>
    key.split(CONTEXT_SEPARATOR).every((part) => literals.has(part));

  return JSON.stringify({
    ...catalog,
    messages: Object.fromEntries(
      Object.entries(catalog.messages).filter(isKept)
    ),
    plurals: Object.fromEntries(Object.entries(catalog.plurals).filter(isKept)),
  });
};

export const clientCatalog = (options: {
  readonly sourceDirectories: readonly string[];
}): Plugin => {
  let literals: ReadonlySet<string> = new Set();

  return {
    apply: "build",
    applyToEnvironment: (environment) => environment.name === "client",
    buildStart() {
      literals = stringLiterals(options.sourceDirectories);
    },
    enforce: "pre",
    name: "zagrajmy:client-catalog",
    transform: {
      filter: { id: CATALOG_ID },
      handler(code) {
        return { code: pruneCatalog(code, literals), map: null };
      },
    },
  };
};
