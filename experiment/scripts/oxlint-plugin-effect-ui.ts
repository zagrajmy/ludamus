import { definePlugin, defineRule } from "@oxlint/plugins";
import type { Context, ESTree, Scope } from "@oxlint/plugins";

type IdentifierNode = Extract<ESTree.Node, { type: "Identifier" }>;

type FunctionNode = ESTree.ArrowFunctionExpression | ESTree.Function;

const browserGlobals = new Set([
  "document",
  "globalThis",
  "history",
  "localStorage",
  "location",
  "matchMedia",
  "navigator",
  "sessionStorage",
  "window",
]);

const effectRunners = new Set([
  "runCallback",
  "runFork",
  "runPromise",
  "runPromiseExit",
  "runSync",
  "runSyncExit",
]);

const componentFunctionKeys = new Set(["init", "update", "view"]);

const rawHtmlProperties = new Set(["innerHTML", "outerHTML"]);

const rawHtmlMethods = new Set([
  "createContextualFragment",
  "insertAdjacentHTML",
  "setHTMLUnsafe",
  "write",
  "writeln",
]);

const isFunctionNode = (node: ESTree.Node): node is FunctionNode =>
  node.type === "ArrowFunctionExpression" ||
  node.type === "FunctionExpression" ||
  node.type === "FunctionDeclaration";

const unwrap = (node: ESTree.Expression): ESTree.Expression =>
  node.type === "ParenthesizedExpression" ||
  node.type === "ChainExpression" ||
  node.type === "TSAsExpression" ||
  node.type === "TSNonNullExpression" ||
  node.type === "TSSatisfiesExpression"
    ? unwrap(node.expression)
    : node;

const propertyName = (node: ESTree.MemberExpression): string | null => {
  if (!node.computed && node.property.type === "Identifier") {
    return node.property.name;
  }

  return node.property.type === "Literal" &&
    Object.is(String(node.property.value), node.property.value)
    ? String(node.property.value)
    : null;
};

const literalString = (node: ESTree.Node | undefined): string | null =>
  node?.type === "Literal" && Object.is(String(node.value), node.value)
    ? String(node.value)
    : null;

const memberCallName = (node: ESTree.CallExpression): string | null => {
  const callee = unwrap(node.callee);

  return callee.type === "MemberExpression" ? propertyName(callee) : null;
};

const isQualifiedCall = (
  node: ESTree.CallExpression,
  namespace: string,
  name: string
) => {
  const callee = unwrap(node.callee);

  return (
    callee.type === "MemberExpression" &&
    callee.object.type === "Identifier" &&
    callee.object.name === namespace &&
    propertyName(callee) === name
  );
};

const isDeclared = (name: string, scope: Scope | null): boolean =>
  scope !== null && (scope.set.has(name) || isDeclared(name, scope.upper));

const isGlobalRead = (context: Context, node: IdentifierNode) => {
  if (!browserGlobals.has(node.name)) {
    return false;
  }

  const { parent } = node;

  if (
    (parent.type === "MemberExpression" &&
      parent.property === node &&
      !parent.computed) ||
    (parent.type === "Property" && parent.key === node && !parent.shorthand) ||
    (parent.type === "UnaryExpression" && parent.operator === "typeof")
  ) {
    return false;
  }

  return !isDeclared(node.name, context.sourceCode.getScope(node));
};

const enclosingFunction = (node: ESTree.Node): FunctionNode | null => {
  let current = node.parent;

  while (current !== null) {
    if (isFunctionNode(current)) {
      return current;
    }

    ({ parent: current } = current);
  }

  return null;
};

const keyOf = (node: ESTree.Node | null): string | null =>
  node?.type === "Property" && !node.computed && node.key.type === "Identifier"
    ? node.key.name
    : null;

const isMakeOptions = (node: ESTree.Node | null) =>
  node?.type === "ObjectExpression" &&
  node.parent.type === "CallExpression" &&
  memberCallName(node.parent) === "make";

const isComponentFunction = (fn: FunctionNode): boolean => {
  const property = fn.parent;
  const name = keyOf(property);

  if (name === null) {
    return false;
  }

  const holder = property.parent;

  if (componentFunctionKeys.has(name) && isMakeOptions(holder)) {
    return true;
  }

  const updateProperty = holder?.parent ?? null;

  return (
    holder?.type === "ObjectExpression" &&
    keyOf(updateProperty) === "update" &&
    isMakeOptions(updateProperty?.parent ?? null)
  );
};

const isViewFunction = (fn: FunctionNode): boolean => {
  const [first] = fn.params;

  return first?.type === "Identifier" && first.name === "h";
};

const pureOwner = (node: ESTree.Node): FunctionNode | null => {
  let fn = enclosingFunction(node);

  while (fn !== null) {
    if (isComponentFunction(fn) || isViewFunction(fn)) {
      return fn;
    }

    fn = enclosingFunction(fn);
  }

  return null;
};

const isEffectRunner = (node: ESTree.CallExpression) => {
  const callee = unwrap(node.callee);

  return (
    callee.type === "MemberExpression" &&
    callee.object.type === "Identifier" &&
    callee.object.name === "Effect" &&
    effectRunners.has(propertyName(callee) ?? "")
  );
};

const pureComponentFunctions = defineRule({
  create(context) {
    return {
      CallExpression(node) {
        if (isEffectRunner(node) && pureOwner(node) !== null) {
          context.report({ messageId: "run", node });
        }
      },
      Identifier(node) {
        if (isGlobalRead(context, node) && pureOwner(node) !== null) {
          context.report({
            data: { name: node.name },
            messageId: "browser",
            node,
          });
        }
      },
    };
  },
  meta: {
    docs: {
      description:
        "Keep Effect UI init, update and view functions pure: no browser globals and no Effect.run* while rendering.",
    },
    messages: {
      browser:
        "`{{name}}` is read while a view, init or update runs. These functions are pure in Effect UI: the server renders them without a browser, and a Story or Scene replays them without a DOM. Fix: read it in a Command, Subscription or Mount, or let the server put it in the props.",
      run: "This runs an Effect while a view, init or update runs. Effect UI runs side effects for you. Fix: return a Command with `$.run(...)` or move the work into a Mount.",
    },
    type: "problem",
  },
});

const mapCallbackIndex = (node: ESTree.Node): string | null => {
  const fn = enclosingFunction(node);

  if (fn === null) {
    return null;
  }

  const { parent } = fn;
  const [, index] = fn.params;

  if (
    parent.type === "CallExpression" &&
    memberCallName(parent) === "map" &&
    parent.arguments.includes(fn) &&
    index?.type === "Identifier"
  ) {
    return index.name;
  }

  return mapCallbackIndex(fn);
};

const keyParts = (node: ESTree.Node | undefined): ESTree.Node[] => {
  if (node === undefined) {
    return [];
  }

  if (node.type === "TemplateLiteral") {
    return node.expressions.flatMap(keyParts);
  }

  if (node.type === "CallExpression") {
    return node.arguments.flatMap(keyParts);
  }

  if (node.type === "BinaryExpression") {
    return [...keyParts(node.left), ...keyParts(node.right)];
  }

  return [node];
};

const noPositionKey = defineRule({
  create(context) {
    return {
      CallExpression(node) {
        if (memberCallName(node) !== "key") {
          return;
        }

        const index = mapCallbackIndex(node);
        const [argument] = node.arguments;

        if (
          index !== null &&
          keyParts(argument).some(
            (part) => part.type === "Identifier" && part.name === index
          )
        ) {
          context.report({ messageId: "position", node });
        }
      },
    };
  },
  meta: {
    docs: {
      description:
        "Key Effect UI list rows by a stable identifier, never by the row's position.",
    },
    messages: {
      position:
        "This key uses the row's position in the list. When a row is inserted, removed or reordered, DOM state and child instances follow the position instead of the item. Fix: key by a stable identifier of the item.",
    },
    type: "problem",
  },
});

const unkeyedRow = (node: ESTree.Expression): boolean => {
  const value = unwrap(node);

  if (value.type === "CallExpression") {
    return unkeyedRow(value.callee);
  }

  if (value.type !== "MemberExpression") {
    return false;
  }

  if (value.object.type === "Identifier" && value.object.name === "h") {
    const tag = propertyName(value);

    return tag === "li" || tag === "tr";
  }

  return propertyName(value) !== "key" && unkeyedRow(value.object);
};

const isInsideComponentView = (node: ESTree.Node): boolean => {
  let fn = enclosingFunction(node);

  while (fn !== null) {
    if (isComponentFunction(fn) && keyOf(fn.parent) === "view") {
      return true;
    }

    fn = enclosingFunction(fn);
  }

  return false;
};

const keyedListRows = defineRule({
  create(context) {
    return {
      CallExpression(node) {
        const [callback] = node.arguments;

        if (
          memberCallName(node) === "map" &&
          callback !== undefined &&
          isFunctionNode(callback) &&
          callback.body !== null &&
          callback.body.type !== "BlockStatement" &&
          unkeyedRow(callback.body) &&
          isInsideComponentView(node)
        ) {
          context.report({ messageId: "missingKey", node: callback.body });
        }
      },
    };
  },
  meta: {
    docs: {
      description:
        "Key every list row a component's view maps from its Model or props.",
    },
    messages: {
      missingKey:
        "This row is mapped inside a component's view, which re-renders, and it has no key. Unkeyed siblings match by position, so a removed or inserted item hands its DOM state to its neighbour. Fix: add `.key(item.id)` with a stable, unique identifier.",
    },
    type: "problem",
  },
});

const domEvents = new Set([
  "abort",
  "afterprint",
  "animationcancel",
  "animationend",
  "animationiteration",
  "animationstart",
  "auxclick",
  "beforeinput",
  "beforematch",
  "beforeprint",
  "beforetoggle",
  "beforeunload",
  "blur",
  "cancel",
  "canplay",
  "canplaythrough",
  "change",
  "click",
  "close",
  "contextlost",
  "contextmenu",
  "contextrestored",
  "copy",
  "cuechange",
  "cut",
  "dblclick",
  "drag",
  "dragend",
  "dragenter",
  "dragleave",
  "dragover",
  "dragstart",
  "drop",
  "durationchange",
  "emptied",
  "ended",
  "error",
  "focus",
  "focusin",
  "focusout",
  "formdata",
  "gotpointercapture",
  "hashchange",
  "input",
  "invalid",
  "keydown",
  "keypress",
  "keyup",
  "languagechange",
  "load",
  "loadeddata",
  "loadedmetadata",
  "loadstart",
  "lostpointercapture",
  "message",
  "messageerror",
  "mousedown",
  "mouseenter",
  "mouseleave",
  "mousemove",
  "mouseout",
  "mouseover",
  "mouseup",
  "offline",
  "online",
  "pagehide",
  "pagereveal",
  "pageshow",
  "pageswap",
  "paste",
  "pause",
  "play",
  "playing",
  "pointercancel",
  "pointerdown",
  "pointerenter",
  "pointerleave",
  "pointermove",
  "pointerout",
  "pointerover",
  "pointerup",
  "popstate",
  "progress",
  "ratechange",
  "rejectionhandled",
  "reset",
  "resize",
  "scroll",
  "scrollend",
  "securitypolicyviolation",
  "seeked",
  "seeking",
  "select",
  "selectionchange",
  "selectstart",
  "slotchange",
  "stalled",
  "storage",
  "submit",
  "suspend",
  "timeupdate",
  "toggle",
  "touchcancel",
  "touchend",
  "touchmove",
  "touchstart",
  "transitioncancel",
  "transitionend",
  "transitionrun",
  "transitionstart",
  "unhandledrejection",
  "unload",
  "volumechange",
  "waiting",
  "wheel",
]);

const isEventAttribute = (name: string | null) =>
  name !== null &&
  name.toLowerCase().startsWith("on") &&
  domEvents.has(name.slice(2).toLowerCase());

const noRawEventAttribute = defineRule({
  create(context) {
    return {
      CallExpression(node) {
        const method = memberCallName(node);
        const [argument] = node.arguments;

        if (method === "attr" && isEventAttribute(literalString(argument))) {
          context.report({ messageId: "event", node: argument ?? node });
        }

        if (method === "attrs" && argument?.type === "ObjectExpression") {
          for (const property of argument.properties) {
            if (
              property.type === "Property" &&
              !property.computed &&
              isEventAttribute(
                property.key.type === "Identifier"
                  ? property.key.name
                  : literalString(property.key)
              )
            ) {
              context.report({ messageId: "event", node: property });
            }
          }
        }
      },
    };
  },
  meta: {
    docs: {
      description:
        "Dispatch DOM events through Effect UI's `.on(event, message)`, never raw on* attributes.",
    },
    messages: {
      event:
        "This sets an inline on* event attribute. It runs a string of script outside the component, so no Message reaches `update`, and a strict CSP blocks it. Fix: use `.on(event, message)`.",
    },
    type: "problem",
  },
});

const noRawHtmlSink = defineRule({
  create(context) {
    return {
      AssignmentExpression(node) {
        const target = node.left;

        if (
          target.type === "MemberExpression" &&
          rawHtmlProperties.has(propertyName(target) ?? "")
        ) {
          context.report({ messageId: "sink", node: target });
        }
      },
      CallExpression(node) {
        const method = memberCallName(node);
        const callee = unwrap(node.callee);

        if (
          method === null ||
          !rawHtmlMethods.has(method) ||
          callee.type !== "MemberExpression"
        ) {
          return;
        }

        if (
          (method === "write" || method === "writeln") &&
          !(
            callee.object.type === "Identifier" &&
            callee.object.name === "document"
          )
        ) {
          return;
        }

        context.report({ messageId: "sink", node });
      },
    };
  },
  meta: {
    docs: {
      description:
        "Write raw HTML into the page only through the one raw-HTML helper.",
    },
    messages: {
      sink: "This turns a string into DOM outside the raw-HTML helper. Markup that skips the helper skips its sanitising and its server splice, so it can inject script or disagree with the server's HTML at hydration. Fix: render the content as a view, or use `RawHtml` with `WriteRawHtml`.",
    },
    type: "problem",
  },
});

const isDecodedProps = (node: ESTree.Node | undefined) =>
  node?.type === "CallExpression" &&
  (isQualifiedCall(node, "HtmlHydrate", "decodeProps") ||
    isQualifiedCall(node, "Router", "props"));

const hydrateDecodedProps = defineRule({
  create(context) {
    return {
      CallExpression(node) {
        if (
          !isQualifiedCall(node, "HtmlHydrate", "hydrate") &&
          !isQualifiedCall(node, "HtmlHydrate", "hydrateEffect")
        ) {
          return;
        }

        const [, props] = node.arguments;

        if (!isDecodedProps(props)) {
          context.report({ messageId: "props", node: props ?? node });
        }
      },
    };
  },
  meta: {
    docs: {
      description:
        "Hydrate an island with props decoded from the server's state, or rebuilt from the route.",
    },
    messages: {
      props:
        "These hydration props are neither decoded from the shipped state nor read from the route. Props that differ from the ones the server rendered with make the first client render disagree with the server HTML. Fix: pass `HtmlHydrate.decodeProps(Component, state)` or `Router.props(routes)`.",
    },
    type: "problem",
  },
});

const isEffectConstruction = (node: ESTree.CallExpression) => {
  const callee = unwrap(node.callee);

  return (
    callee.type === "MemberExpression" &&
    ((callee.object.type === "Identifier" && callee.object.name === "Effect") ||
      propertyName(callee) === "pipe")
  );
};

const isEagerArgument = (child: ESTree.Node): boolean => {
  const current = child.parent;

  if (current === null || isFunctionNode(current)) {
    return false;
  }

  return (
    (current.type === "CallExpression" &&
      current.arguments.some((argument) => argument === child) &&
      isEffectConstruction(current)) ||
    isEagerArgument(current)
  );
};

const lazyBrowserReads = defineRule({
  create(context) {
    return {
      Identifier(node) {
        if (isGlobalRead(context, node) && isEagerArgument(node)) {
          context.report({
            data: { name: node.name },
            messageId: "eager",
            node,
          });
        }
      },
    };
  },
  meta: {
    docs: {
      description:
        "Read browser state when an Effect runs, not when it is built.",
    },
    messages: {
      eager:
        "`{{name}}` is read while this Effect is being built, so the value is fixed before the Effect runs, before any step ahead of it in the pipeline. Fix: read it inside `Effect.sync(() => ...)` or `Effect.suspend(() => ...)`.",
    },
    type: "problem",
  },
});

const textareaThroughKit = defineRule({
  create(context) {
    return {
      MemberExpression(node) {
        if (propertyName(node) === "textarea") {
          context.report({ messageId: "textarea", node });
        }
      },
    };
  },
  meta: {
    docs: {
      description: "Build every textarea through the kit's `Textarea`.",
    },
    messages: {
      textarea:
        "A raw `h.textarea` loses its server-rendered text when the island hydrates: hydration skips writing a value that already matches, then removes the textarea's text child, and the field reads empty. Fix: use `Textarea(h, value)` from `kit/textarea.ts`, which restores the value on mount.",
    },
    type: "problem",
  },
});

export default definePlugin({
  meta: { name: "effect-ui" },
  rules: {
    "hydrate-decoded-props": hydrateDecodedProps,
    "keyed-list-rows": keyedListRows,
    "lazy-browser-reads": lazyBrowserReads,
    "no-position-key": noPositionKey,
    "no-raw-event-attribute": noRawEventAttribute,
    "no-raw-html-sink": noRawHtmlSink,
    "pure-component-functions": pureComponentFunctions,
    "textarea-through-kit": textareaThroughKit,
  },
});
