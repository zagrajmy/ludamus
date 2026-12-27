import { controls } from "./tessera.mjs";

const PERSONAL =
  /^(?:fullName|userName|organizerName|assigneeName|managerNames?|internalComment|email|contactEmail)$/;
const MARK = /^data-ph-(?:mask|block|public|no-capture)$/;

const marked = (element) =>
  element.openingElement.attributes.some(
    (attribute) => attribute.type === "JSXAttribute" && MARK.test(attribute.name.name ?? ""),
  );

function protectedText(node) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.type === "JSXAttribute") return false;
    if (parent.type === "JSXElement" && marked(parent)) return true;
  }
  return false;
}

function rendersJsx(node) {
  if (!node || typeof node !== "object") return false;
  if (node.type === "JSXElement" || node.type === "JSXFragment") return true;
  return children(node, rendersJsx);
}

function children(node, predicate) {
  return Object.keys(node).some(
    (key) => key !== "parent" && key !== "loc" && key !== "range" && predicate(node[key]),
  );
}

function personal(node) {
  if (!node || typeof node !== "object") return false;
  if (Array.isArray(node)) return node.some(personal);
  switch (node.type) {
    case "Identifier":
      return PERSONAL.test(node.name);
    case "MemberExpression":
      return !node.computed && personal(node.property);
    case "CallExpression":
      return personal(node.arguments);
    case "Property":
      return personal(node.value);
    case "JSXElement":
    case "JSXFragment":
      return false;
    default:
      return children(node, personal);
  }
}

const replayMask = {
  create(context) {
    return {
      JSXExpressionContainer(node) {
        if (!["JSXElement", "JSXFragment"].includes(node.parent.type)) return;
        if (!protectedText(node) && personal(node.expression) && !rendersJsx(node.expression)) {
          context.report({
            node,
            message:
              "Mask personal text in session replay with data-ph-mask or data-ph-block. Use data-ph-public only for deliberately public text.",
          });
        }
      },
    };
  },
};

export default {
  meta: { name: "ludamus" },
  rules: { "tessera-controls": controls, "replay-mask": replayMask },
};
