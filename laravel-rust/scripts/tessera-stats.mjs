import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseAst } from "rolldown/parseAst";

import { tesseraVisitor } from "../lint/tessera.mjs";

const sources = path.resolve(import.meta.dirname, "../resources/js");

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

function inspect(file) {
  const text = readFileSync(file, "utf8");
  const ast = parseAst(text, { lang: "tsx" });
  const found = { raw: [], native: [], hand: [], bare: 0, looks: [] };
  let primitives = [];
  const visitor = tesseraVisitor(text.split("\n"), () => {}, {
    imports(values) {
      primitives = values;
    },
    native(entry) {
      (entry.reason ? found.native : found.raw).push(entry);
    },
    look({ bare, hand, classes }) {
      if (bare) found.bare++;
      if (hand) found.hand.push(classes);
      if (classes.trim()) found.looks.push(classes.trim().split(/\s+/).sort().join(" "));
    },
  });
  visitor.Program(ast);
  walk(ast, (node) => {
    if (node.type !== "JSXOpeningElement") return;
    visitor.JSXOpeningElement(node, lineOf(text, node.start));
  });
  return { found, primitives };
}
const files = globSync("**/*.tsx", { cwd: sources })
  .filter((file) => !file.startsWith("tessera/") && !file.startsWith("generated/"))
  .sort();

const totals = { raw: 0, native: 0, bare: 0, hand: 0, imports: 0 };
const looks = new Map();
for (const file of files) {
  const { found, primitives } = inspect(path.join(sources, file));
  totals.raw += found.raw.length;
  totals.native += found.native.length;
  totals.bare += found.bare;
  totals.hand += found.hand.length;
  totals.imports += primitives.length;
  for (const look of new Set(found.looks)) {
    looks.set(look, [...(looks.get(look) ?? []), file]);
  }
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
const shared = [...looks.entries()]
  .filter(([look, owners]) => owners.length > 1 && look.split(" ").length > 2)
  .sort((a, b) => b[1].length - a[1].length);
if (shared.length > 0) {
  console.log("\npromotion candidates (a local look in two or more files):");
  for (const [look, owners] of shared) {
    console.log(`  ${owners.length} files: ${look}\n    ${owners.join(", ")}`);
  }
}

console.log(
  `tessera-lint: ${totals.raw} raw controls, ${totals.native} native one-offs, ${totals.bare} bare looks, ${totals.hand} hand-written button looks, ${totals.imports} ui-sdk imports outside tessera/`,
);
