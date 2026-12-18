// Writes resources/js/i18n/pl.json: the Polish strings from Django's catalog
// (src/ludamus/locale/pl/LC_MESSAGES/django.po, read by scripts/po.mjs)
// that the pages and the Rust handlers name in t(...) and n(...) calls.
// The server reads the same file for page titles.
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

import { PoSyntaxError, parsePo } from "./po.mjs";

const root = path.resolve(import.meta.dirname, "..");
const source = path.resolve(root, "../src/ludamus/locale/pl/LC_MESSAGES/django.po");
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
const used = new Set();
for (const file of [
  ...files(path.resolve(root, "resources/js")),
  ...files(path.resolve(root, "src")),
]) {
  const code = readFileSync(file, "utf-8");
  for (const match of code.matchAll(call)) {
    used.add(normalize(text(match[1], match[2])));
  }
  for (const match of code.matchAll(contextual)) {
    used.add(`${match[1]}\u0004${normalize(text(match[2], match[3]))}`);
  }
}

const catalog = (() => {
  try {
    return parsePo(readFileSync(source, "utf-8"));
  } catch (error) {
    if (error instanceof PoSyntaxError) {
      console.error(`${source}: ${error.message}`);
      process.exit(1);
    }
    throw error;
  }
})();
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
  if (used.has(shown)) {
    messages[shown] = normalize(value);
  }
}
for (const [key, forms] of trimmedLast(catalog.plurals)) {
  if (used.has(normalize(key))) {
    plurals[normalize(key)] = forms.map(normalize);
  }
}

const missing = [...used].filter((key) => !(key in messages) && !(key in plurals));
mkdirSync(path.dirname(target), { recursive: true });
writeFileSync(target, `${JSON.stringify({ messages, plurals }, null, 1)}\n`);
console.log(
  `catalog: ${Object.keys(messages).length} messages, ${Object.keys(plurals).length} plurals, ${missing.length} not in Django's catalog`,
);
if (process.argv.includes("--missing")) {
  console.log(missing.join("\n"));
}
