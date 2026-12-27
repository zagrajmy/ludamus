const RAW = new Set(["button", "input", "select", "textarea", "dialog"]);
const HAND_LOOK = /(?:^|\s)(?:btn|btn-[\w-]+|icon-btn)(?=\s|$)/;
const MARKER = /tessera-lint: native — (\S.{9,})/;
const COMMENT_LINE = /^\s*(?:\{?\/\*|\/\/|\*)|\*\/\}?\s*$/;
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

export function tesseraVisitor(lines, report, stats) {
  const consts = new Map();
  const primitives = new Map();
  const used = new Set();
  return {
    Program(node) {
      for (const statement of node.body) {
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

      stats?.imports([...new Set(primitives.values())]);
    },
    JSXOpeningElement(node, line = node.loc.start.line) {
      if (node.name.type !== "JSXIdentifier") return;
      const name = node.name.name;
      if (RAW.has(name)) {
        const reason = markerAbove(lines, line);
        if (!reason)
          report(
            node,
            `Raw <${name}>. Use a Tessera control or a ui-sdk primitive. For a native exception, explain why with "tessera-lint: native — <reason>".`,
          );
        used.add(line);
        stats?.native({ name, line, reason });
      }
      const pressable = name === "Pressable" || primitives.get(name) === "@ui-sdk/react/button";
      const attr = (key) =>
        node.attributes.find((a) => a.type === "JSXAttribute" && a.name.name === key);
      const bare = !!attr("bare");
      if (!pressable && !bare && !primitives.has(name)) return;
      const classes = classesOf(attr("className")?.value, consts);
      const hand = pressable && HAND_LOOK.test(classes);
      if (hand)
        report(
          node,
          `<${name}> draws a Tessera button by hand. Use Button, IconButton, TextAction or DragHandle.`,
        );
      stats?.look({ bare, hand, classes });
    },
    "Program:exit"() {
      for (const [i, line] of lines.entries()) {
        if (
          line.includes("tessera-lint: native") &&
          ![1, 2, 3, 4].some((n) => used.has(i + 1 + n))
        ) {
          report(null, "Tessera marker has no raw control under it.", i + 1);
        }
      }
    },
  };
}

export const controls = {
  create(context) {
    return tesseraVisitor(context.sourceCode.lines, (node, message, line) => {
      if (node) context.report({ node, message });
      else context.report({ loc: { line, column: 0 }, message });
    });
  },
};
