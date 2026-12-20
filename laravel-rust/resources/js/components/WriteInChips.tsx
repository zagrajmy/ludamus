import { type RefObject, useEffect } from "react";

import type { Translate } from "../i18n";

const escape = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const attributes = (pairs: Record<string, string | number | undefined>) =>
  Object.entries(pairs)
    .filter((pair): pair is [string, string | number] => pair[1] !== undefined)
    .map(([name, value]) => ` ${name}="${escape(String(value))}"`)
    .join("");

export type WriteIn = {
  /** The field's key; the input is named `<key>_custom`. */
  key: string;
  value: string;
  maxLength: number;
  label: string;
  errors: string[];
  describedBy: string | undefined;
  className: string;
};

/** A multi-value write-in as Django renders it, with the hint chips mode swaps in. */
function chipsHtml(t: Translate, field: WriteIn): string {
  const customId = `id_${field.key}_custom`;
  const errorId = field.errors.length > 0 ? `${customId}_error` : "";
  const input = `<input${attributes({
    type: "text",
    id: customId,
    name: `${field.key}_custom`,
    value: field.value,
    placeholder: t.t("Or type a custom value"),
    maxlength: field.maxLength > 0 ? field.maxLength : undefined,
    "aria-label": field.label,
    "aria-invalid": errorId ? "true" : undefined,
    "aria-describedby": [field.describedBy, errorId].filter(Boolean).join(" ") || undefined,
    "data-write-in-chips": "",
    "data-chips-remove-label": t.t("Remove"),
    "data-chips-limit-error": t.t("This value is too long to add here."),
    class: field.className,
  })}>`;
  const errors = errorId
    ? `<div id="${errorId}">${field.errors.map((error) => `<p class="text-sm text-danger">${escape(error)}</p>`).join("")}</div>`
    : "";
  const hint = `<span class="text-xs text-foreground-muted"${attributes({
    "data-chips-hint": t.t("Type a value and press Enter to add it."),
  })}>${escape(t.t("semicolon separated"))}</span>`;
  return input + errors + hint;
}

/**
 * Django's `dynamic-field.html` for a multi-value write-in. write-in-chips.ts rebuilds this
 * input around its chips. React would put the moved input's `name` back on a re-render, so the
 * markup is handed over as HTML it never diffs.
 */
export function WriteInChips({ t, field }: { t: Translate; field: WriteIn }) {
  return <div className="contents" dangerouslySetInnerHTML={{ __html: chipsHtml(t, field) }} />;
}

/** Turns the write-ins under `root` into chips; `step` says when the fields were drawn anew. */
export function useWriteInChips(root: RefObject<HTMLElement | null>, step?: unknown) {
  useEffect(() => {
    const element = root.current;
    if (!element || !element.querySelector("input[data-write-in-chips]")) return;
    // A separate file, so a write-in still works as plain text when it does not load.
    import("../write-in-chips").then(
      ({ initWriteInChips }) => initWriteInChips(element),
      () => undefined,
    );
  }, [root, step]);
}
