import { type ReactNode, useEffect, useState } from "react";

import { markdownKey } from "../markdown-editor";
import { highlightMarkdown, type MarkdownPiece } from "../markdown-highlight";
import { Textarea } from "../tessera/Textarea";

const LOOK =
  "w-full px-3 py-2 rounded-lg border border-border aria-invalid:border-danger bg-bg-secondary text-foreground placeholder:text-foreground-muted disabled:opacity-50 disabled:cursor-not-allowed text-base sm:text-sm leading-relaxed";

/** What the field is: Django's `textarea.html` vars beyond the value. */
type FieldProps = {
  rows?: number;
  describedBy?: string;
  invalid?: boolean;
  required?: boolean;
  placeholder?: string;
  /** Django's `inplace_class`: the look of the text it writes, in place of the boxed field. */
  look?: string;
  /** Django's `unmask`: text shown to everyone, so session recordings keep it as typed. */
  published?: boolean;
};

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
 * `<pre>` sharing the textarea's grid cell, the textarea's own glyphs gone transparent. Inside a
 * `FieldScope` it is described by the field's help text and error, as any Tessera control. */
export function MarkdownTextarea({
  id,
  name,
  defaultValue,
  rows = 4,
  describedBy,
  invalid,
  required,
  placeholder,
  look = LOOK,
  published = false,
}: { id: string; name: string; defaultValue: string } & FieldProps) {
  const [text, setText] = useState(defaultValue);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return (
    <div className="group/markdown grid grid-cols-1" data-ready={ready ? "" : undefined}>
      <Textarea
        bare
        id={id}
        name={name}
        rows={rows}
        defaultValue={defaultValue}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        required={required}
        placeholder={placeholder}
        data-ph-unmask={published ? "" : undefined}
        onInput={(event) => setText(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (markdownKey(event.currentTarget, event.nativeEvent)) event.preventDefault();
        }}
        className={`${look} peer [grid-area:1/1] whitespace-pre-wrap wrap-break-word break-keep placeholder:[-webkit-text-fill-color:currentColor] group-data-ready/markdown:overflow-hidden group-data-ready/markdown:resize-none group-data-ready/markdown:[-webkit-text-fill-color:transparent]`}
      />
      <pre
        aria-hidden="true"
        translate="no"
        // SAFETY: recordings show only published text; the painted copy of anything else is
        // masked like the input it mirrors.
        data-ph-mask={published ? undefined : ""}
        className={`${look} ${MIRROR}`}
      >
        {highlightMarkdown(text).map((piece, at) => (
          <Piece key={at} piece={piece} />
        ))}
        <br />
      </pre>
    </div>
  );
}
