// The Tessera gate, outside resources/js/tessera/ (the design system, the one place native
// controls are written):
//
// 1. A raw <button>, <input>, <select>, <textarea> or <dialog> fails, unless the line above it
//    carries `tessera-lint: native — <reason>`: a one-off that no ui-sdk primitive can be (the
//    bookmark on the hot schedule path, CSS-only radios). The reason is required.
// 2. A `@ui-sdk/react/*` import is allowed: a one-off component beside its page is built on the
//    primitive straight away. `--stats` lists these imports.
// 3. A `Pressable`, or a ui-sdk `Button`, whose class names Tessera's button looks (`btn`,
//    `btn-*`, `icon-btn`) fails: that is `Button`, `IconButton` or one of their looks.
//
//   node scripts/tessera-lint.mjs            check
//   node scripts/tessera-lint.mjs --stats    also list, per file, raw controls, native markers,
//                                            `bare` looks, hand-written button looks and ui-sdk
//                                            imports, and the local looks two files share
//
// Each rule's files not migrated yet are on a list that only shrinks: scripts/tessera-allowlist.txt
// (raw controls) and scripts/tessera-hand-looks.txt (button looks). A listed file with nothing
// left fails until its line is removed, a listed file that is gone fails, and a line the base
// branch does not have fails (TESSERA_LINT_BASE names the base, a git revision;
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
const RAW = new Set(["button", "input", "select", "textarea", "dialog"]);
const HAND_LOOK = /(?:^|\s)(?:btn|btn-[\w-]+|icon-btn)(?=\s|$)/;
const MARKER = /tessera-lint: native — (\S.{9,})/;
const COMMENT_LINE = /^\s*(?:\{?\/\*|\/\/|\*)|\*\/\}?\s*$/;
const stats = process.argv.includes("--stats");

const lists = {
  raw: {
    file: "scripts/tessera-allowlist.txt",
    left: (found) => found.raw.length > 0,
    done: "no raw control left",
  },
  hand: {
    file: "scripts/tessera-hand-looks.txt",
    left: (found) => found.hand.length > 0,
    done: "no hand-written button look left",
  },
};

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

/** The class names an expression can produce, as far as the file itself says. */
const classesOf = (node, consts) => {
  if (node === null || node === undefined) return "";
  switch (node.type) {
    case "Literal":
      return typeof node.value === "string" ? node.value : "";
    case "TemplateLiteral":
      return [
        ...node.quasis.map((quasi) => quasi.value.cooked ?? ""),
        ...node.expressions.map((expression) => classesOf(expression, consts)),
      ].join(" ");
    case "Identifier":
      return consts.get(node.name) ?? "";
    case "JSXExpressionContainer":
      return classesOf(node.expression, consts);
    case "CallExpression":
      return node.arguments.map((argument) => classesOf(argument, consts)).join(" ");
    case "ConditionalExpression":
      return `${classesOf(node.consequent, consts)} ${classesOf(node.alternate, consts)}`;
    case "LogicalExpression":
    case "BinaryExpression":
      return `${classesOf(node.left, consts)} ${classesOf(node.right, consts)}`;
    default:
      return "";
  }
};

/** The marker on the comment lines right above `line`, if any. */
const markerAbove = (lines, line) => {
  const comment = [];
  for (let at = line - 2; at >= 0 && COMMENT_LINE.test(lines[at]); at -= 1) {
    comment.unshift(lines[at]);
  }
  return MARKER.exec(comment.join(" ").replaceAll(/\s+/g, " "))?.[1] ?? null;
};

const inspect = (file) => {
  const text = readFileSync(file, "utf8");
  const lines = text.split("\n");
  const ast = parseAst(text, { lang: "tsx" });
  const consts = new Map();
  const primitives = new Map();
  for (const statement of ast.body) {
    const declaration =
      statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    if (declaration?.type === "VariableDeclaration") {
      for (const { id, init } of declaration.declarations) {
        if (id.type === "Identifier" && init) consts.set(id.name, classesOf(init, consts));
      }
    }
    if (
      statement.type === "ImportDeclaration" &&
      statement.source.value.startsWith("@ui-sdk/react/")
    ) {
      for (const specifier of statement.specifiers) {
        primitives.set(specifier.local.name, statement.source.value);
      }
    }
  }
  const found = { raw: [], native: [], hand: [], bare: 0, looks: [] };
  const used = new Set();
  walk(ast, (node) => {
    if (node.type !== "JSXOpeningElement" || node.name.type !== "JSXIdentifier") {
      return;
    }
    const name = node.name.name;
    const line = lineOf(text, node.start);
    const attribute = (key) =>
      node.attributes.find((a) => a.type === "JSXAttribute" && a.name.name === key);
    const classes = classesOf(attribute("className")?.value ?? null, consts);
    if (RAW.has(name)) {
      const reason = markerAbove(lines, line);
      if (reason === null) found.raw.push({ name, line });
      else found.native.push({ name, line, reason });
      used.add(line);
    }
    const bare = attribute("bare") !== undefined;
    if (bare) found.bare += 1;
    const pressable = name === "Pressable" || primitives.get(name) === "@ui-sdk/react/button";
    if (pressable && HAND_LOOK.test(classes)) found.hand.push({ name, line, classes });
    if ((bare || pressable || primitives.has(name)) && classes.trim() !== "") {
      found.looks.push(classes.trim().split(/\s+/).sort().join(" "));
    }
  });
  const strays = lines
    .map((content, at) => ({ content, line: at + 1 }))
    .filter(({ content }) => content.includes("tessera-lint: native"))
    .filter(({ line }) => ![...used].some((element) => element > line && element - line <= 4));
  return { found, primitives: [...new Set(primitives.values())], strays };
};

const readList = (text) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));

const base = process.env.TESSERA_LINT_BASE ?? "origin/laravel-rust";
const listed = Object.fromEntries(
  Object.entries(lists).map(([rule, { file }]) => [
    rule,
    new Set(
      existsSync(path.join(root, file))
        ? readList(readFileSync(path.join(root, file), "utf8"))
        : [],
    ),
  ]),
);

const files = globSync("**/*.tsx", { cwd: sources })
  .filter((file) => !file.startsWith("tessera/") && !file.startsWith("generated/"))
  .sort();

const problems = [];
const totals = { raw: 0, native: 0, bare: 0, hand: 0, imports: 0 };
const looks = new Map();
for (const file of files) {
  const where = `resources/js/${file}`;
  const { found, primitives, strays } = inspect(path.join(sources, file));
  totals.raw += found.raw.length;
  totals.native += found.native.length;
  totals.bare += found.bare;
  totals.hand += found.hand.length;
  totals.imports += primitives.length;
  for (const look of new Set(found.looks)) {
    looks.set(look, [...(looks.get(look) ?? []), file]);
  }
  if (stats) {
    const counts = [
      found.raw.length && `${found.raw.length} raw`,
      found.native.length && `${found.native.length} native`,
      found.bare && `${found.bare} bare`,
      found.hand.length && `${found.hand.length} hand-look`,
      primitives.length &&
        `ui-sdk: ${primitives.map((entry) => entry.replace("@ui-sdk/react/", "")).join(", ")}`,
    ].filter(Boolean);
    if (counts.length > 0) console.log(`${file}: ${counts.join(" · ")}`);
    for (const { name, line, reason } of found.native) {
      console.log(`  native <${name}> :${line}: ${reason.replace(/\s*\*\/\}?$/, "")}`);
    }
  }
  for (const { line } of strays) {
    problems.push(`${where}:${line}: a tessera-lint marker with no raw control under it`);
  }
  for (const [rule, { left, done, file: list }] of Object.entries(lists)) {
    if (!listed[rule].has(file)) continue;
    if (!left(found)) problems.push(`${file}: ${done}; remove it from ${list}`);
  }
  if (!listed.raw.has(file)) {
    for (const { name, line } of found.raw) {
      problems.push(
        `${where}:${line}: raw <${name}>; use the component in resources/js/tessera/ (README there), or a ui-sdk primitive, or mark a true one-off "tessera-lint: native — <reason>"`,
      );
    }
  }
  if (!listed.hand.has(file)) {
    for (const { name, line } of found.hand) {
      problems.push(
        `${where}:${line}: <${name}> draws Tessera's button look by hand; use Button, IconButton, TextAction or DragHandle`,
      );
    }
  }
}

for (const [rule, { file: list }] of Object.entries(lists)) {
  for (const file of listed[rule]) {
    if (!existsSync(path.join(sources, file))) {
      problems.push(`${file}: on ${list} but not in resources/js`);
    }
  }
  let before = null;
  try {
    before = execFileSync("git", ["show", `${base}:laravel-rust/${list}`], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    console.log(`tessera-lint: no ${list} at ${base}; growth of the list is not checked`);
  }
  if (before !== null) {
    const known = new Set(readList(before));
    for (const file of listed[rule]) {
      if (!known.has(file)) problems.push(`${file}: added to ${list}; the list only shrinks`);
    }
  }
}

if (stats) {
  const shared = [...looks.entries()]
    .filter(([look, owners]) => owners.length > 1 && look.split(" ").length > 2)
    .sort((a, b) => b[1].length - a[1].length);
  if (shared.length > 0) {
    console.log("\npromotion candidates (a local look in two or more files):");
    for (const [look, owners] of shared) {
      console.log(`  ${owners.length} files: ${look}\n    ${owners.join(", ")}`);
    }
  }
}

console.log(
  `tessera-lint: ${totals.raw} raw controls, ${totals.native} native one-offs, ${totals.bare} bare looks, ${totals.hand} hand-written button looks, ${totals.imports} ui-sdk imports outside tessera/ (lists: ${listed.raw.size} raw, ${listed.hand.size} hand-look)`,
);
if (problems.length > 0) {
  console.error(problems.join("\n"));
  console.error(`tessera-lint: ${problems.length} problem(s)`);
  process.exit(1);
}
