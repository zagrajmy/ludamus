// Writes resources/js/i18n/pl.json: the Polish strings from Django's catalog
// (src/ludamus/locale/pl/LC_MESSAGES/django.po, read by scripts/po.mjs)
// that the pages and the Rust handlers name in t(...) and n(...) calls.
// The server reads the same file for page titles.
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

import { PoSyntaxError, parsePo } from "./po.mjs";

const root = path.resolve(import.meta.dirname, "..");
const source = path.resolve(root, "../src/ludamus/locale/pl/LC_MESSAGES/django.po");
// Texts of Django's own catalog, and those only the Rust app says.
const extra = path.resolve(root, "resources/js/i18n/extra.pl.po");
const target = path.resolve(root, "resources/js/i18n/pl.json");

const normalize = (msgid) => msgid.replace(/\s+/g, " ").trim();

const files = (directory) =>
  readdirSync(directory).flatMap((name) => {
    const full = path.join(directory, name);
    if (statSync(full).isDirectory()) {
      return files(full);
    }
    return /\.(tsx?|rs)$/.test(name) ? [full] : [];
  });

const literal = String.raw`(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')`;
const call = new RegExp(String.raw`\b[tn]\(\s*${literal}`, "g");
const contextual = new RegExp(String.raw`\b(?:tc|nc)\(\s*["']([^"']*)["'],\s*${literal}`, "g");
const text = (double, single) =>
  double === undefined ? single.replaceAll("\\'", "'") : JSON.parse(`"${double}"`);
const sources = [...files(path.resolve(root, "resources/js")), ...files(path.resolve(root, "src"))];
const used = new Set();
// The Rust mails name some texts with their line breaks, which the pages never see.
const broken = new Set();
for (const file of sources) {
  const code = readFileSync(file, "utf-8");
  for (const match of code.matchAll(call)) {
    const msgid = text(match[1], match[2]);
    used.add(normalize(msgid));
    if (file.endsWith(".rs") && msgid.includes("\n")) broken.add(msgid);
  }
  for (const match of code.matchAll(contextual)) {
    used.add(`${match[1]}\u0004${normalize(text(match[2], match[3]))}`);
  }
}

// A text often reaches t(...) through a constant, a match arm or a table. So every string literal
// that is a msgid counts as named, wherever it stands.
const doubled = String.raw`"((?:[^"\\]|\\[\s\S])*)"`;
const comment = String.raw`//[^\n]*|/\*[\s\S]*?\*/`;
const tokens = {
  // A Rust character ('"') or lifetime ('a) opens no string.
  rust: new RegExp(String.raw`${comment}|'(?:[^'\\\n]|\\[^\n]+?)'|'\w+|${doubled}`, "g"),
  script: new RegExp(String.raw`${comment}|${doubled}|'((?:[^'\\\n]|\\.)*)'`, "g"),
};
const literals = new Set();
for (const file of sources) {
  const token = file.endsWith(".rs") ? tokens.rust : tokens.script;
  for (const [, double, single] of readFileSync(file, "utf-8").matchAll(token)) {
    const literal = double ?? single;
    if (literal !== undefined) {
      literals.add(normalize(literal.replaceAll(/\\\n\s*/g, "").replaceAll(/\\(["'\\])/g, "$1")));
    }
  }
}
const named = (shown) =>
  used.has(shown) || (shown !== "" && shown.split("\u0004").every((part) => literals.has(part)));

const readCatalog = (file) => {
  try {
    return parsePo(readFileSync(file, "utf-8"));
  } catch (error) {
    if (error instanceof PoSyntaxError) {
      console.error(`${file}: ${error.message}`);
      process.exit(1);
    }
    throw error;
  }
};
const catalog = readCatalog(source);
// Django matches a template's msgid exactly; where two msgids differ only in
// whitespace, the one already trimmed is the one an exact lookup finds.
const trimmedLast = (record) =>
  Object.entries(record).toSorted(
    ([left], [right]) => Number(left === normalize(left)) - Number(right === normalize(right)),
  );
const messages = {};
const plurals = {};
for (const [key, value] of trimmedLast(catalog.messages)) {
  const [context, msgid] = key.includes("\u0004") ? key.split("\u0004") : [null, key];
  const shown = context === null ? normalize(msgid) : `${context}\u0004${normalize(msgid)}`;
  if (named(shown)) {
    messages[shown] = normalize(value);
    if (broken.has(key)) messages[key] = value;
  }
}
for (const [key, forms] of trimmedLast(catalog.plurals)) {
  if (named(normalize(key))) {
    plurals[normalize(key)] = forms.map(normalize);
  }
}

const extras = readCatalog(extra);
for (const [msgid, value] of Object.entries(extras.messages)) {
  messages[msgid] ??= value;
}
for (const [msgid, forms] of Object.entries(extras.plurals)) {
  plurals[msgid] ??= forms;
}

const missing = [...used].filter((key) => !(key in messages) && !(key in plurals));
mkdirSync(path.dirname(target), { recursive: true });
writeFileSync(target, `${JSON.stringify({ messages, plurals }, null, 1)}\n`);
console.log(
  `catalog: ${Object.keys(messages).length} messages, ${Object.keys(plurals).length} plurals`,
);
if (missing.length > 0) {
  console.error(
    `No Polish text for:\n${missing.join("\n")}\nAdd it to django.po, or to resources/js/i18n/extra.pl.po if Django never says it.`,
  );
  process.exit(1);
}
