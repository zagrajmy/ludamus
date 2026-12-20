// The session-replay gate, as Django's rules/pii-text-needs-mask.yml: PostHog replay records
// every text node, so JSX text that shows a person's name, email or a staff note must sit
// inside an element that carries one of
//
//   data-ph-mask     replay shows the text as grey bars
//   data-ph-block    replay shows a same-size placeholder (also hides attributes)
//   data-ph-public   a name the page publishes on purpose (a host on the public schedule);
//                    replay records it, and this check reads it as meant
//
// The element may be the expression's own or any ancestor in the same file. A name handed to
// a child component as a prop is checked where that component renders it.
//
//   node scripts/replay-lint.mjs

import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseAst } from "rolldown/parseAst";

const root = path.resolve(import.meta.dirname, "..");
const sources = path.join(root, "resources", "js");
// Property and variable names that hold a person's name or address, or a note about a person.
// A bare `name` is mostly events, spaces and tracks, so it is not on the list.
const PERSONAL =
  /^(?:fullName|userName|organizerName|assigneeName|managerNames?|internalComment|email|contactEmail)$/;
const MARK = /^data-ph-(?:mask|block|public|no-capture)$/;

const marked = (element) =>
  element.openingElement.attributes.some(
    (attribute) => attribute.type === "JSXAttribute" && MARK.test(attribute.name.name ?? ""),
  );

const problems = [];
const visit = (node, file, text, covered) => {
  if (node === null || typeof node !== "object") {
    return;
  }
  if (Array.isArray(node)) {
    for (const child of node) visit(child, file, text, covered);
    return;
  }
  if (node.type === "JSXElement") {
    const inside = covered || marked(node);
    for (const child of node.children) visit(child, file, text, inside);
    // An attribute is not a text node, so only the elements passed in one (an icon, a render
    // prop) are checked, and where they land is not known here.
    const passed = [];
    collect(node.openingElement.attributes, passed);
    for (const element of passed) visit(element, file, text, false);
    return;
  }
  if (node.type === "JSXFragment") {
    for (const child of node.children) visit(child, file, text, covered);
    return;
  }
  if (node.type === "JSXExpressionContainer" && !covered) {
    const source = text.slice(node.start, node.end);
    const nested = [];
    visit(node.expression, file, text, covered);
    collect(node.expression, nested);
    const shown = [];
    leaves(node.expression, shown);
    if (nested.length === 0 && shown.some((name) => PERSONAL.test(name))) {
      const line = text.slice(0, node.start).split("\n").length;
      problems.push(`${file}:${line}: ${source.replace(/\s+/g, " ").slice(0, 100)}`);
    }
    return;
  }
  for (const key of Object.keys(node)) {
    if (key !== "type" && key !== "start" && key !== "end") visit(node[key], file, text, covered);
  }
};

// The names of the values an expression shows: `a.b.userName` shows `userName`, `{email}` and
// `t("…", { email })` show `email`. Words inside strings, a member's object and a callee are
// not shown.
const leaves = (node, found) => {
  if (node === null || typeof node !== "object") {
    return;
  }
  if (Array.isArray(node)) {
    for (const child of node) leaves(child, found);
    return;
  }
  switch (node.type) {
    case "Identifier":
      found.push(node.name);
      return;
    case "MemberExpression":
      if (!node.computed && node.property.type === "Identifier") found.push(node.property.name);
      return;
    case "CallExpression":
      leaves(node.arguments, found);
      return;
    case "Property":
      leaves(node.value, found);
      return;
    case "JSXElement":
    case "JSXFragment":
      return;
    default:
      for (const key of Object.keys(node)) {
        if (key !== "type" && key !== "start" && key !== "end") leaves(node[key], found);
      }
  }
};

// The JSX elements inside an expression: `{a && <span data-ph-mask>{a.userName}</span>}` is
// checked at the span, not at the outer braces.
const collect = (node, found) => {
  if (node === null || typeof node !== "object") {
    return;
  }
  if (Array.isArray(node)) {
    for (const child of node) collect(child, found);
    return;
  }
  if (node.type === "JSXElement" || node.type === "JSXFragment") {
    found.push(node);
    return;
  }
  for (const key of Object.keys(node)) {
    if (key !== "type" && key !== "start" && key !== "end") collect(node[key], found);
  }
};

for (const file of globSync("**/*.tsx", { cwd: sources })
  .filter((name) => !name.startsWith("generated/"))
  .sort()) {
  const text = readFileSync(path.join(sources, file), "utf8");
  visit(parseAst(text, { lang: "tsx" }), file, text, false);
}

if (problems.length > 0) {
  console.error(
    "Text that shows a person's name, email or a staff note needs data-ph-mask, data-ph-block,\n" +
      "or data-ph-public on its element or an ancestor (see scripts/replay-lint.mjs):",
  );
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}
