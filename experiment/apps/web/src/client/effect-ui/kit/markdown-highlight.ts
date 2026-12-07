import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

export interface MarkdownMark {
  readonly children: readonly MarkdownPiece[];
  readonly kind: string;
  readonly tag: "b" | "i" | "span";
}

export interface MarkdownText {
  readonly tag: "text";
  readonly text: string;
}

export type MarkdownPiece = MarkdownMark | MarkdownText;

const plain = (text: string): MarkdownText => ({ tag: "text", text });

interface Rule {
  readonly kind: string;
  readonly pattern: RegExp;
}

const BLOCK_RULES: readonly Rule[] = [
  { kind: "space", pattern: /^\n+/u },
  { kind: "blockCode", pattern: /^(?: {4}[^\n]+\n*)+/u },
  {
    kind: "fences",
    pattern:
      /^(?<indent> {0,3})(?<fence>`{3,}(?=[^`\n]*\n)|~{3,})(?<info>[^\n]*)\n(?<code>|[\s\S]*?\n)(?<close> {0,3}\k<fence>[~`]* *(?:\n+|$)|$)/u,
  },
  { kind: "heading", pattern: /^#{1,6} [^\n]+(?:\n|$)/u },
  { kind: "lheading", pattern: /^[^\n]+\n {0,3}(?:=+|-+) *(?:\n+|$)/u },
  { kind: "hr", pattern: /^(?:[-_*] *){3,}(?:\n+|$)/u },
  {
    kind: "list",
    pattern:
      /^(?:[*+-]|\d{1,9}\.) [\s\S]+?(?:\n+(?! )(?!(?:[*+-]|\d{1,9}\.) )\n*|\s*$)/u,
  },
  { kind: "blockquote", pattern: /^(?: {0,3}> ?[^\n]*(?:\n|$))+/u },
  {
    kind: "html",
    pattern:
      /^ {0,3}(?:<(?<tag>script|pre|style)[\s>][\s\S]*?(?:<\/\k<tag>>[^\n]*\n+|$)|<!--(?!-?>)[\s\S]*?-->[^\n]*(?:\n+|$)|<\/?\w+(?: +|\n|\/?>)[\s\S]*?(?:\n{2,}|$))/u,
  },
  { kind: "paragraph", pattern: /^[^\n]+/u },
];

const INLINE_RULES: readonly Rule[] = [
  {
    kind: "strong",
    pattern: /^__(?=\S)[\s\S]*?\S__(?!_)|^\*\*(?=\S)[\s\S]*?\S\*\*(?!\*)/u,
  },
  {
    kind: "em",
    pattern: /^_(?=\S)[\s\S]*?\S_(?!_)|^\*(?=\S)[\s\S]*?\S\*(?!\*)/u,
  },
  {
    kind: "inlineCode",
    pattern: /^(?<ticks>`+)(?:[^`]|[^`][\s\S]*?[^`])\k<ticks>(?!`)/u,
  },
  {
    kind: "link",
    pattern: /^!?\[[\s\S]+\]\(\s*[\s\S]+(?:\s+[\s\S]+)?\s*\)/u,
  },
  {
    kind: "text",
    pattern:
      /^(?:`+|[^`])(?:[\s\S]*?(?:(?=[\\<![`*]|\b_|$)|[^ ](?= {2,}\n))|(?= {2,}\n))/u,
  },
];

interface Token {
  readonly groups: Readonly<Record<string, string | undefined>>;
  readonly kind: string;
  readonly text: string;
}

const firstMatch = (rules: readonly Rule[], rest: string) => {
  for (const rule of rules) {
    const match = rule.pattern.exec(rest);

    if (match !== null && match[0] !== "") {
      return { kind: rule.kind, match };
    }
  }

  return null;
};

const tokenize = (rules: readonly Rule[], source: string) => {
  const tokens: Token[] = [];
  let rest = source;

  while (rest !== "") {
    const found = firstMatch(rules, rest);

    if (found === null) {
      return null;
    }

    tokens.push({
      groups: found.match.groups ?? {},
      kind: found.kind,
      text: found.match[0],
    });
    rest = rest.slice(found.match[0].length);
  }

  return tokens;
};

const mark = (
  tag: MarkdownMark["tag"],
  kind: string,
  children: readonly MarkdownPiece[]
): MarkdownMark => ({ children, kind, tag });

const inlinePieces = (source: string): readonly MarkdownPiece[] => {
  const tokens = tokenize(INLINE_RULES, source);

  if (tokens === null) {
    return [plain(source)];
  }

  return tokens.map((token) => {
    const text = [plain(token.text)];

    if (token.kind === "text") {
      return plain(token.text);
    }

    if (token.kind === "strong") {
      return mark("b", "strong", text);
    }

    return token.kind === "em"
      ? mark("i", "em", text)
      : mark("span", token.kind, text);
  });
};

const listPieces = (text: string) =>
  text
    .split("\n")
    .flatMap((line, index): readonly MarkdownPiece[] => [
      ...(index === 0 ? [] : [plain("\n")]),
      mark("span", "bullet", [plain(line.slice(0, 1))]),
      ...inlinePieces(line.slice(1)),
    ]);

const fencePieces = (token: Token): readonly MarkdownPiece[] => [
  plain(
    `${token.groups.indent ?? ""}${token.groups.fence ?? ""}${token.groups.info ?? ""}\n`
  ),
  mark("span", "codeInFences", [plain(token.groups.code ?? "")]),
  plain(token.groups.close ?? ""),
];

const blockPieces = (token: Token): readonly MarkdownPiece[] => {
  switch (token.kind) {
    case "space": {
      return [plain(token.text)];
    }

    case "paragraph": {
      return [mark("span", "paragraph", inlinePieces(token.text))];
    }

    case "heading":
    case "lheading": {
      return [mark("b", "heading", inlinePieces(token.text))];
    }

    case "list": {
      return [mark("span", "list", listPieces(token.text))];
    }

    case "fences": {
      return fencePieces(token);
    }

    default: {
      return [mark("span", token.kind, [plain(token.text)])];
    }
  }
};

export const highlightMarkdown = (source: string): readonly MarkdownPiece[] => {
  const tokens = tokenize(BLOCK_RULES, source);

  return tokens === null ? [plain(source)] : tokens.flatMap(blockPieces);
};

const pieceView = <M>(
  h: Html.H<M>,
  piece: MarkdownPiece
): View.Content<M> | string => {
  if (piece.tag === "text") {
    return piece.text;
  }

  const children = piece.children.map((child) => pieceView(h, child));
  const className = `mdhl-${piece.kind}`;

  if (piece.tag === "b") {
    return h.b.class(className).children(children);
  }

  return piece.tag === "i"
    ? h.i.class(className).children(children)
    : h.span.class(className).children(children);
};

export const MarkdownHighlight = <M>(
  h: Html.H<M>,
  source: string
): View.Children<M, never> => [
  ...highlightMarkdown(source).map((piece) => pieceView(h, piece)),
  h.br,
];
