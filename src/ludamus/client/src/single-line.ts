// A one-line value in a <textarea data-single-line>, so a long one wraps where
// it is read instead of scrolling out of sight. Enter submits the form, as in
// a text input, and pasted line breaks become spaces.

const singleLineField = (event: Event): HTMLTextAreaElement | null =>
  event.target instanceof HTMLTextAreaElement && event.target.dataset.singleLine !== undefined
    ? event.target
    : null;

document.addEventListener("keydown", (event) => {
  // An Enter that picks an input method's candidate is not a submit.
  if (event.key !== "Enter" || event.isComposing) return;
  const field = singleLineField(event);
  if (!field) return;
  event.preventDefault();
  field.form?.requestSubmit();
});

document.addEventListener("input", (event) => {
  const field = singleLineField(event);
  if (!field || !/[\r\n]/u.test(field.value)) return;
  const caret = field.selectionStart;
  field.value = field.value.replaceAll(/[\r\n]/gu, " ");
  field.setSelectionRange(caret, caret);
});
