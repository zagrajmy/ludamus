import { type ReactNode, useEffect, useState } from "react";

import { highlightMarkdown, type MarkdownPiece } from "../markdown-highlight";

const LOOK =
  "w-full px-3 py-2 rounded-lg border border-border aria-invalid:border-danger bg-bg-secondary text-foreground placeholder:text-foreground-muted disabled:opacity-50 disabled:cursor-not-allowed text-base sm:text-sm leading-relaxed";

const MIRROR =
  "relative [grid-area:1/1] pointer-events-none invisible group-data-ready/markdown:visible [font-family:inherit] text-start whitespace-pre-wrap wrap-break-word break-keep bg-transparent! border-transparent! outline-none! peer-disabled:opacity-50 [&_b]:[font-weight:inherit] [&_.mdhl-heading]:[text-shadow:0.35px_0_0_currentColor] [&_.mdhl-strong]:[text-shadow:0.35px_0_0_currentColor] [&_.mdhl-link]:underline [&_.mdhl-link]:decoration-foreground-muted/60 [&_.mdhl-link]:underline-offset-2 [&_.mdhl-bullet]:text-foreground-muted [&_.mdhl-blockquote]:text-foreground-muted [&_.mdhl-hr]:text-foreground-muted [&_.mdhl-inlineCode]:bg-foreground/5 [&_.mdhl-inlineCode]:rounded-sm [&_.mdhl-codeInFences]:text-foreground-muted [&_.mdhl-blockCode]:text-foreground-muted";

function Piece({ piece }: { piece: MarkdownPiece }): ReactNode {
  if (piece.tag === "text") return piece.text;
  const children = piece.children.map((child, at) => <Piece key={at} piece={child} />);
  const className = `mdhl-${piece.kind}`;
  if (piece.tag === "b") return <b className={className}>{children}</b>;
  if (piece.tag === "i") return <i className={className}>{children}</i>;
  return <span className={className}>{children}</span>;
}

/** Django's `components/textarea.html` with `markdown`: the text painted highlighted in a
 * `<pre>` sharing the textarea's grid cell, the textarea's own glyphs gone transparent. */
export function MarkdownTextarea({
  id,
  name,
  defaultValue,
  rows = 4,
  describedBy,
  invalid,
}: {
  id: string;
  name: string;
  defaultValue: string;
  rows?: number;
  describedBy?: string;
  invalid?: boolean;
}) {
  const [text, setText] = useState(defaultValue);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return (
    <div className="group/markdown grid grid-cols-1" data-ready={ready ? "" : undefined}>
      <textarea
        id={id}
        name={name}
        rows={rows}
        defaultValue={defaultValue}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        onInput={(event) => setText(event.currentTarget.value)}
        className={`${LOOK} peer [grid-area:1/1] whitespace-pre-wrap wrap-break-word break-keep placeholder:[-webkit-text-fill-color:currentColor] group-data-ready/markdown:overflow-hidden group-data-ready/markdown:resize-none group-data-ready/markdown:[-webkit-text-fill-color:transparent]`}
      />
      <pre aria-hidden="true" translate="no" data-ph-mask className={`${LOOK} ${MIRROR}`}>
        {highlightMarkdown(text).map((piece, at) => (
          <Piece key={at} piece={piece} />
        ))}
        <br />
      </pre>
    </div>
  );
}
