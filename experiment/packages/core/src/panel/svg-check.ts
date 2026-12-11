const XML_DECLARATION =
  /<\?xml\s+version\s*=\s*(?<versionQuote>["'])1\.[0-9]+\k<versionQuote>(?:\s+encoding\s*=\s*(?<encodingQuote>["'])(?:utf-8|utf8|us-ascii)\k<encodingQuote>)?(?:\s+standalone\s*=\s*(?<standaloneQuote>["'])(?:yes|no)\k<standaloneQuote>)?\s*\?>/iuy;

const DOCTYPE =
  /<!DOCTYPE\s+[A-Za-z_][A-Za-z0-9._:-]{0,999}(?:\s+(?:SYSTEM\s+(?:"[^"]*"|'[^']*')|PUBLIC\s+(?:"[^"]*"|'[^']*')\s+(?:"[^"]*"|'[^']*')))?\s*>/uy;

const WHITESPACE = /[ \t\r\n]+/uy;

const COMMENT = /<!--(?:(?!--)[\s\S])*-->/uy;

const PROCESSING_INSTRUCTION =
  /<\?(?<target>[A-Za-z_][A-Za-z0-9._:-]*)(?:[ \t\r\n][\s\S]*?)?\?>/uy;

const CDATA = /<!\[CDATA\[[\s\S]*?\]\]>/uy;

const TEXT = /[^<]+/uy;

const END_TAG =
  /<\/(?<name>[A-Za-z_][A-Za-z0-9._-]{0,999}(?::[A-Za-z_][A-Za-z0-9._-]{0,999})?)[ \t\r\n]*>/uy;

const START_TAG =
  /<(?<name>[A-Za-z_][A-Za-z0-9._-]{0,999}(?::[A-Za-z_][A-Za-z0-9._-]{0,999})?)/uy;

const ATTRIBUTE =
  /[ \t\r\n]+(?<name>[A-Za-z_][A-Za-z0-9._-]{0,999}(?::[A-Za-z_][A-Za-z0-9._-]{0,999})?)[ \t\r\n]*=[ \t\r\n]*(?:"(?<double>[^"<]*)"|'(?<single>[^'<]*)')/uy;

const TAG_CLOSE = /[ \t\r\n]*(?<slash>\/?)>/uy;

const REFERENCE =
  /&(?:#x(?<hex>[0-9a-fA-F]+)|#(?<decimal>[0-9]+)|(?<named>amp|lt|gt|quot|apos));/gu;

const BARE_AMPERSAND = /&(?!(?:#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);)/u;

const SCRIPT_SCHEME = /javascript:/u;

const LEADING_DECLARATION = /^<\?xml[ \t\r\n]/u;

const RAW_FORBIDDEN = [
  /<\s*(?:[\w-]+:)?script\b/iu,
  /<\s*(?:[\w-]+:)?foreignobject\b/iu,
  /<!ENTITY/iu,
];

const FORBIDDEN_ELEMENTS: ReadonlySet<string> = new Set([
  "script",
  "foreignobject",
]);

const PREDEFINED: ReadonlyMap<string, string> = new Map([
  ["amp", "&"],
  ["apos", "'"],
  ["gt", ">"],
  ["lt", "<"],
  ["quot", '"'],
]);

const MAX_DEPTH = 255;

const XML_NAMESPACE = "http://www.w3.org/XML/1998/namespace";

const isXmlCharacter = (code: number) =>
  code === 0x9 ||
  code === 0xa ||
  code === 0xd ||
  (code >= 0x20 && code <= 0xd7_ff) ||
  (code >= 0xe0_00 && code <= 0xff_fd) ||
  (code >= 0x1_00_00 && code <= 0x10_ff_ff);

const isPythonWhitespace = (char: string) => {
  const code = char.codePointAt(0) ?? 0;

  return /\s/u.test(char) || (code >= 0x1c && code <= 0x1f) || code === 0x85;
};

const hasOnlyXmlCharacters = (text: string) => {
  for (const char of text) {
    if (!isXmlCharacter(char.codePointAt(0) ?? 0)) {
      return false;
    }
  }

  return true;
};

const referencedCode = (hex: string | undefined, decimal: string | undefined) =>
  hex === undefined ? Number(decimal) : Number.parseInt(hex, 16);

const referencedText = (
  hex: string | undefined,
  decimal: string | undefined,
  named: string | undefined
) => {
  if (named !== undefined) {
    return PREDEFINED.get(named) ?? "";
  }

  const code = referencedCode(hex, decimal);

  return isXmlCharacter(code) ? String.fromCodePoint(code) : "";
};

const decodeAll = (raw: string) => {
  const pieces: string[] = [];
  let last = 0;

  for (const match of raw.matchAll(REFERENCE)) {
    pieces.push(
      raw.slice(last, match.index),
      referencedText(
        match.groups?.hex,
        match.groups?.decimal,
        match.groups?.named
      )
    );
    last = match.index + match[0].length;
  }

  pieces.push(raw.slice(last));

  return pieces.join("");
};

const decodeReferences = (raw: string): string | null => {
  if (BARE_AMPERSAND.test(raw)) {
    return null;
  }

  const valid = [...raw.matchAll(REFERENCE)].every(
    (match) =>
      match.groups?.named !== undefined ||
      isXmlCharacter(referencedCode(match.groups?.hex, match.groups?.decimal))
  );

  return valid ? decodeAll(raw) : null;
};

const localName = (qualified: string) =>
  qualified.slice(qualified.indexOf(":") + 1).toLowerCase();

const prefixOf = (qualified: string) =>
  qualified.includes(":") ? qualified.slice(0, qualified.indexOf(":")) : null;

const carriesScript = (value: string) => {
  const kept: string[] = [];

  for (const char of value.toLowerCase()) {
    if (!isPythonWhitespace(char)) {
      kept.push(char);
    }
  }

  return SCRIPT_SCHEME.test(kept.join(""));
};

type Scope = ReadonlyMap<string, string>;

interface Cursor {
  position: number;
}

interface Attribute {
  readonly name: string;
  readonly value: string;
}

interface OpenedElement {
  readonly name: string;
  readonly scope: Scope;
  readonly selfClosing: boolean;
}

const take = (text: string, pattern: RegExp, cursor: Cursor) => {
  pattern.lastIndex = cursor.position;

  const match = pattern.exec(text);

  if (match !== null) {
    cursor.position = pattern.lastIndex;
  }

  return match;
};

const skipInstruction = (text: string, cursor: Cursor) => {
  const instruction = take(text, PROCESSING_INSTRUCTION, cursor);

  if (instruction === null) {
    return "absent";
  }

  return instruction.groups?.target?.toLowerCase() === "xml"
    ? "invalid"
    : "skipped";
};

const skipMisc = (text: string, cursor: Cursor, allowDoctype: boolean) => {
  let doctypeAllowed = allowDoctype;

  for (;;) {
    const instruction = skipInstruction(text, cursor);

    if (instruction === "invalid") {
      return false;
    }

    if (doctypeAllowed && take(text, DOCTYPE, cursor) !== null) {
      doctypeAllowed = false;
      continue;
    }

    const skipped =
      instruction === "skipped" ||
      take(text, WHITESPACE, cursor) !== null ||
      take(text, COMMENT, cursor) !== null;

    if (!skipped) {
      return true;
    }
  }
};

const readAttributes = (text: string, cursor: Cursor) => {
  const attributes: Attribute[] = [];

  for (;;) {
    const attribute = take(text, ATTRIBUTE, cursor);
    const name = attribute?.groups?.name;
    const raw = attribute?.groups?.double ?? attribute?.groups?.single;

    if (name === undefined || raw === undefined) {
      return attributes;
    }

    const value = decodeReferences(raw);

    if (value === null) {
      return null;
    }

    attributes.push({ name, value });
  }
};

const declaredScope = (
  parentScope: Scope,
  attributes: readonly Attribute[]
) => {
  const scope = new Map(parentScope);

  for (const { name, value } of attributes) {
    if (name.startsWith("xmlns:")) {
      const prefix = name.slice("xmlns:".length);

      if (prefix === "xml" || prefix === "xmlns" || value === "") {
        return null;
      }

      scope.set(prefix, value);
    }
  }

  return scope;
};

const namespaceOf = (scope: Scope, name: string) => {
  const prefix = prefixOf(name);

  if (prefix === null || prefix === "xmlns") {
    return prefix ?? "";
  }

  return scope.get(prefix);
};

const attributesAreSafe = (scope: Scope, attributes: readonly Attribute[]) => {
  const expanded = new Set<string>();

  return attributes.every(({ name, value }) => {
    const namespace = namespaceOf(scope, name);
    const key = `${namespace ?? ""}|${name.slice(name.indexOf(":") + 1)}`;

    if (namespace === undefined || expanded.has(key)) {
      return false;
    }

    expanded.add(key);

    return !localName(name).startsWith("on") && !carriesScript(value);
  });
};

const openElement = (
  text: string,
  cursor: Cursor,
  parentScope: Scope
): OpenedElement | null => {
  const name = take(text, START_TAG, cursor)?.groups?.name;
  const attributes = name === undefined ? null : readAttributes(text, cursor);
  const close = attributes === null ? null : take(text, TAG_CLOSE, cursor);

  if (name === undefined || attributes === null || close === null) {
    return null;
  }

  const scope = declaredScope(parentScope, attributes);
  const prefix = prefixOf(name);

  if (
    scope === null ||
    (prefix !== null && !scope.has(prefix)) ||
    FORBIDDEN_ELEMENTS.has(localName(name)) ||
    !attributesAreSafe(scope, attributes)
  ) {
    return null;
  }

  return { name, scope, selfClosing: close.groups?.slash === "/" };
};

const skipText = (text: string, cursor: Cursor) => {
  const content = take(text, TEXT, cursor);

  if (content === null) {
    return "absent";
  }

  return content[0].includes("]]>") || decodeReferences(content[0]) === null
    ? "invalid"
    : "skipped";
};

const skipContent = (text: string, cursor: Cursor) => {
  for (;;) {
    const instruction = skipInstruction(text, cursor);

    const content =
      instruction === "absent" ? skipText(text, cursor) : "absent";

    if (instruction === "invalid" || content === "invalid") {
      return false;
    }

    const skipped =
      instruction === "skipped" ||
      content === "skipped" ||
      take(text, COMMENT, cursor) !== null ||
      take(text, CDATA, cursor) !== null;

    if (!skipped) {
      return true;
    }
  }
};

const parseRoot = (text: string, cursor: Cursor) => {
  const root = openElement(text, cursor, new Map([["xml", XML_NAMESPACE]]));

  if (root === null || localName(root.name) !== "svg") {
    return false;
  }

  const stack: OpenedElement[] = root.selfClosing ? [] : [root];

  while (stack.length > 0) {
    if (!skipContent(text, cursor)) {
      return false;
    }

    const end = take(text, END_TAG, cursor);

    if (end !== null) {
      if (stack.pop()?.name !== end.groups?.name) {
        return false;
      }

      continue;
    }

    const parent = stack.at(-1);

    const child =
      parent === undefined ? null : openElement(text, cursor, parent.scope);

    if (child === null || stack.length >= MAX_DEPTH) {
      return false;
    }

    if (!child.selfClosing) {
      stack.push(child);
    }
  }

  return true;
};

const isWellFormedSafeTree = (text: string) => {
  const cursor: Cursor = { position: 0 };

  if (
    LEADING_DECLARATION.test(text) &&
    take(text, XML_DECLARATION, cursor) === null
  ) {
    return false;
  }

  return (
    skipMisc(text, cursor, true) &&
    parseRoot(text, cursor) &&
    skipMisc(text, cursor, false) &&
    cursor.position === text.length
  );
};

export const isSafeSvg = (text: string): boolean =>
  hasOnlyXmlCharacters(text) &&
  !RAW_FORBIDDEN.some((pattern) => pattern.test(text)) &&
  !carriesScript(text) &&
  !carriesScript(decodeAll(text)) &&
  isWellFormedSafeTree(text);
