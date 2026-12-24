const singleLineField = (event: Event) =>
  event.target instanceof HTMLTextAreaElement && event.target.dataset.singleLine !== undefined
    ? event.target
    : null;

document.addEventListener("keydown", (event) => {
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
