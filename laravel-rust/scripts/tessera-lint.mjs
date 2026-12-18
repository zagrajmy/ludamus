// The Tessera gate: a raw <button>, <input>, <select>, <textarea> or <dialog> in a page or
// component fails. Controls come from resources/js/tessera/, which is the one place the native
// elements may be written.
//
//   node scripts/tessera-lint.mjs            check
//   node scripts/tessera-lint.mjs --stats    also count raw controls and `bare` looks per file
//
// scripts/tessera-allowlist.txt names the files not migrated yet. It only shrinks: a file on
// it with no raw control left fails until its line is removed, a file that is gone fails, and
// a line the base branch does not have fails (TESSERA_LINT_BASE names the base, a git revision;
// `origin/laravel-rust` unless given, and the check says so when that revision is not there).
//
// NOTE: the parser is rolldown's, which Vite already brings; nothing is installed for this.
// Markup inside strings (the cover designer's dialog, the combobox's custom elements) is not
// JSX and is not seen here.

import { execFileSync } from "node:child_process";
import { existsSync, globSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseAst } from "rolldown/parseAst";

const root = path.resolve(import.meta.dirname, "..");
const sources = path.join(root, "resources", "js");
const listPath = path.join(root, "scripts", "tessera-allowlist.txt");
const RAW = new Set(["button", "input", "select", "textarea", "dialog"]);
const stats = process.argv.includes("--stats");

const walk = (node, visit) => {
  if (node === null || typeof node !== "object") {
    return;
  }
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit);
    return;
  }
  if (typeof node.type === "string") {
    visit(node);
  }
  for (const key of Object.keys(node)) {
    if (key !== "type" && key !== "start" && key !== "end") walk(node[key], visit);
  }
};

const lineOf = (text, offset) => text.slice(0, offset).split("\n").length;

const inspect = (file) => {
  const text = readFileSync(file, "utf8");
  const found = [];
  let bare = 0;
  walk(parseAst(text, { lang: "tsx" }), (node) => {
    if (node.type !== "JSXOpeningElement") {
      return;
    }
    if (node.name.type === "JSXIdentifier" && RAW.has(node.name.name)) {
      found.push({ element: node.name.name, line: lineOf(text, node.start) });
    }
    if (node.attributes.some((a) => a.type === "JSXAttribute" && a.name.name === "bare")) {
      bare += 1;
    }
  });
  return { found, bare };
};

const readList = (text) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));

const allowed = new Set(readList(readFileSync(listPath, "utf8")));
const files = globSync("**/*.tsx", { cwd: sources })
  .filter((file) => !file.startsWith("tessera/") && !file.startsWith("generated/"))
  .sort();

const problems = [];
const totals = { raw: 0, bare: 0, files: 0 };
for (const file of files) {
  const { found, bare } = inspect(path.join(sources, file));
  totals.raw += found.length;
  totals.bare += bare;
  totals.files += found.length > 0 ? 1 : 0;
  if (stats && (found.length > 0 || bare > 0)) {
    console.log(
      `${String(found.length).padStart(4)} raw ${String(bare).padStart(4)} bare  ${file}`,
    );
  }
  if (allowed.has(file)) {
    if (found.length === 0) {
      problems.push(`${file}: no raw control left; remove it from scripts/tessera-allowlist.txt`);
    }
    continue;
  }
  for (const { element, line } of found) {
    problems.push(
      `resources/js/${file}:${line}: raw <${element}>; use the component in resources/js/tessera/ (README there)`,
    );
  }
}
for (const file of allowed) {
  if (!existsSync(path.join(sources, file))) {
    problems.push(`${file}: on scripts/tessera-allowlist.txt but not in resources/js`);
  }
}

const base = process.env.TESSERA_LINT_BASE ?? "origin/laravel-rust";
let before = null;
try {
  before = execFileSync("git", ["show", `${base}:laravel-rust/scripts/tessera-allowlist.txt`], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
} catch {
  console.log(`tessera-lint: no allowlist at ${base}; growth of the list is not checked`);
}
if (before !== null) {
  const known = new Set(readList(before));
  for (const file of allowed) {
    if (!known.has(file)) {
      problems.push(`${file}: added to scripts/tessera-allowlist.txt; the list only shrinks`);
    }
  }
}

console.log(
  `tessera-lint: ${totals.raw} raw controls in ${totals.files} files (${allowed.size} on the allowlist), ${totals.bare} bare looks`,
);
if (problems.length > 0) {
  console.error(problems.join("\n"));
  console.error(`tessera-lint: ${problems.length} problem(s)`);
  process.exit(1);
}
