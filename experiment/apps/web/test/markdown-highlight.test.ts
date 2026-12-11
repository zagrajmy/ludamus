import { describe, expect, it } from "@effect/vitest";

import { highlightMarkdown } from "../src/client/effect-ui/kit/markdown-highlight.js";
import type { MarkdownPiece } from "../src/client/effect-ui/kit/markdown-highlight.js";

const textOf = (pieces: readonly MarkdownPiece[]): string =>
  pieces
    .map((piece) =>
      piece.tag === "text" ? piece.text : textOf(piece.children)
    )
    .join("");

const marked = (
  pieces: readonly MarkdownPiece[]
): readonly (readonly [string, string])[] =>
  pieces.flatMap((piece) =>
    piece.tag === "text"
      ? []
      : [
          [piece.kind, textOf(piece.children)] as const,
          ...marked(piece.children),
        ]
  );

const sources = [
  "Bring **one-shots**",
  "# Heading\n\n- one\n- two *and* `code`\n\n```\nfenced\n```\n",
  "> quoted\n\n---\n\n    indented\n[link](https://example.com)",
  "unclosed ** and lone ` tick _under",
];

describe("Markdown highlighting", () => {
  it.each(sources)("keeps every character of %j in order", (source) => {
    expect(textOf(highlightMarkdown(source))).toBe(source);
  });

  it("marks strong text with its asterisks", () => {
    expect(marked(highlightMarkdown("Bring **one-shots**"))).toEqual([
      ["paragraph", "Bring **one-shots**"],
      ["strong", "**one-shots**"],
    ]);
  });

  it("marks a heading, list bullets, emphasis, code and fences", () => {
    const kinds = marked(
      highlightMarkdown("# Title\n\n- one *two* `three`\n\n```\nx\n```\n")
    ).flatMap(([kind, text]) => (text === "" ? [] : [kind]));

    expect(kinds).toEqual([
      "heading",
      "list",
      "bullet",
      "em",
      "inlineCode",
      "codeInFences",
    ]);
  });
});
