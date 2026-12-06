export const confirmChoice = (question: string): boolean =>
  question === "" ||
  // oxlint-disable-next-line eslint/no-alert -- Django's hx-confirm and data-confirm use the native dialog, and the specs answer it through page.once("dialog").
  window.confirm(question);
