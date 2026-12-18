// Django's `markdown-editor.ts` keys for a Markdown textarea: Ctrl/Cmd+B and Ctrl/Cmd+I wrap
// the selection (markdown-actions' toggleBold and toggleItalic), and Enter on a list item
// starts the next one.

const LIST_ITEM = /^(\s*)([-*+]|(\d+)([.)]))(\s+)(.*)$/;
const THEMATIC_BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const CODE_INDENT = 4;

/** Typed through the browser's editing, so undo keeps it and React hears the input. */
const insertText = (textarea: HTMLTextAreaElement, text: string): void => {
  if (document.execCommand("insertText", false, text)) return;
  textarea.setRangeText(text, textarea.selectionStart, textarea.selectionEnd, "end");
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
};

const insideFence = (text: string): boolean => {
  let open = "";
  for (const line of text.split("\n")) {
    const fence = FENCE.exec(line)?.[1];
    if (!fence) continue;
    if (!open) open = fence;
    else if (fence[0] === open[0] && fence.length >= open.length && line.trim() === fence) {
      open = "";
    }
  }
  return Boolean(open);
};

const leadingSpaces = (line: string): number => line.length - line.trimStart().length;

// NOTE: four spaces of indent start an indented code block, unless the line
// sits inside a list item above it, as a nested item does.
const nestsInList = (above: string[], indent: number): boolean => {
  let shallowest = indent;
  for (let index = above.length - 1; index >= 0; index -= 1) {
    const line = above[index];
    if (!line.trim()) continue;
    const item = LIST_ITEM.exec(line);
    if (item) {
      const content = item[1].length + item[2].length + item[5].length;
      if (content <= shallowest) return indent - content < CODE_INDENT;
    }
    shallowest = Math.min(shallowest, leadingSpaces(line));
    if (shallowest === 0) return false;
  }
  return false;
};

const continueList = (textarea: HTMLTextAreaElement): boolean => {
  const { selectionEnd, selectionStart, value } = textarea;
  if (selectionStart !== selectionEnd) return false;
  const lineStart = value.lastIndexOf("\n", selectionStart - 1) + 1;
  const lineEnd = value.indexOf("\n", selectionStart);
  const line = value.slice(lineStart, lineEnd === -1 ? undefined : lineEnd);
  const match = LIST_ITEM.exec(value.slice(lineStart, selectionStart));
  if (!match || THEMATIC_BREAK.test(line) || insideFence(value.slice(0, lineStart))) return false;
  const [, indent, bullet, number, delimiter, gap, content] = match;
  const codeIndented = indent.length >= CODE_INDENT;
  if (codeIndented && !nestsInList(value.slice(0, lineStart).split("\n"), indent.length)) {
    return false;
  }
  const rest = line.slice(selectionStart - lineStart);
  if (!content.trim() && !rest.trim()) {
    // NOTE: a blank line ends the list; without it Markdown reads the next
    // line as more of the last item.
    textarea.setSelectionRange(lineStart, selectionStart);
    insertText(textarea, "\n");
    return true;
  }
  const next = number ? `${Number(number) + 1}${delimiter}` : bullet;
  insertText(textarea, `\n${indent}${next}${gap}`);
  return true;
};

/** markdown-actions' toggle: wrap the selection, or unwrap it when the marks surround it. */
const toggleWrap = (textarea: HTMLTextAreaElement, mark: string): void => {
  const { selectionEnd, selectionStart, value } = textarea;
  const before = value.slice(selectionStart - mark.length, selectionStart);
  const after = value.slice(selectionEnd, selectionEnd + mark.length);
  if (before === mark && after === mark) {
    textarea.setSelectionRange(selectionStart - mark.length, selectionEnd + mark.length);
    insertText(textarea, value.slice(selectionStart, selectionEnd));
    textarea.setSelectionRange(selectionStart - mark.length, selectionEnd - mark.length);
    return;
  }
  const selected = value.slice(selectionStart, selectionEnd);
  insertText(textarea, `${mark}${selected}${mark}`);
  textarea.setSelectionRange(selectionStart + mark.length, selectionEnd + mark.length);
};

const shortcut = (event: KeyboardEvent, key: string): boolean =>
  (event.ctrlKey || event.metaKey) &&
  !event.altKey &&
  !event.shiftKey &&
  event.key.toLowerCase() === key;

const plainEnter = (event: KeyboardEvent): boolean =>
  event.key === "Enter" && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;

/** Handles one key in a Markdown textarea; true when it did, so the browser's own is cancelled. */
export function markdownKey(textarea: HTMLTextAreaElement, event: KeyboardEvent): boolean {
  // NOTE: WebKit can deliver the Enter that commits an IME candidate with
  // isComposing false; its key is still "Process".
  if (event.isComposing || event.key === "Process") return false;
  if (shortcut(event, "b")) {
    toggleWrap(textarea, "**");
    return true;
  }
  if (shortcut(event, "i")) {
    toggleWrap(textarea, "_");
    return true;
  }
  return plainEnter(event) && continueList(textarea);
}
