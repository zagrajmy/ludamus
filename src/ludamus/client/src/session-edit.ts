import { eventDetail, targetElement } from "./dom";

const EDIT_ERROR_TIMEOUT_MS = 6000;

const setSessionEditMode = (dialog: HTMLElement | null, editing: boolean) => {
  if (!dialog) return;
  const body = dialog.querySelector<HTMLElement>("[data-session-body]");
  const editform = dialog.querySelector<HTMLElement>('[id$="-editform"]');
  const footer = dialog.querySelector<HTMLElement>("[data-session-footer]");
  if (body) body.hidden = editing;
  if (footer) footer.hidden = editing;
  if (editform) {
    editform.hidden = !editing;
    if (!editing) editform.innerHTML = "";
  }
  if (editing) dialog.querySelector("[data-edit-error]")?.remove();
};

const showSessionEditError = (dialog: HTMLElement | null) => {
  const body = dialog?.querySelector<HTMLElement>("[data-session-body]");
  if (!dialog || !body || dialog.querySelector("[data-edit-error]")) return;
  const alert = document.createElement("div");
  alert.dataset.editError = "";
  alert.setAttribute("role", "alert");
  alert.className = "mx-6 mt-4 alert alert-danger text-sm shrink-0";
  alert.textContent = dialog.dataset.editErrorLabel ?? "";
  body.parentNode?.insertBefore(alert, body);
  globalThis.setTimeout(() => alert.remove(), EDIT_ERROR_TIMEOUT_MS);
};

document.addEventListener("click", (e) => {
  const target = targetElement(e);
  const openBtn = target?.closest("[data-edit-open]");
  if (openBtn) {
    setSessionEditMode(openBtn.closest("dialog"), true);
    return;
  }
  const cancelBtn = target?.closest("[data-edit-cancel]");
  if (cancelBtn) setSessionEditMode(cancelBtn.closest("dialog"), false);
});

const rollbackSessionEdit = (e: Event) => {
  const elt = eventDetail(e)?.elt;
  if (!(elt instanceof Element) || !elt.matches("[data-edit-open]")) return;
  const dialog = elt.closest("dialog");
  setSessionEditMode(dialog, false);
  showSessionEditError(dialog);
};
document.body.addEventListener("htmx:responseError", rollbackSessionEdit);
document.body.addEventListener("htmx:sendError", rollbackSessionEdit);

document.body.addEventListener("htmx:afterSwap", (e) => {
  const root = e.target;
  if (!(root instanceof Element)) return;
  const form =
    root instanceof HTMLFormElement && root.matches('form[id$="-edit-form"]')
      ? root
      : root.querySelector<HTMLFormElement>('form[id$="-edit-form"]');
  form?.querySelector<HTMLElement>('[name="title"]')?.focus();
});

const refreshSessionCard = (sessionId: string) => {
  const key = `[data-session-card="${sessionId}"]`;
  for (const card of document.querySelectorAll<HTMLElement>(key)) {
    const start = card.querySelector<HTMLElement>("[data-start]")?.dataset.start;
    const selector = start ? `${key}:has([data-start="${start}"])` : key;
    htmx.ajax("GET", globalThis.location.href, {
      select: selector,
      swap: "outerHTML",
      target: selector,
    });
  }
};

document.body.addEventListener("session-saved", (e) => {
  const sessionId = String(eventDetail(e)?.id ?? "");
  const dialog = document.getElementById(`session-${sessionId}`);
  if (!(dialog instanceof HTMLDialogElement)) return;
  const finish = () => {
    dialog.remove();
    refreshSessionCard(sessionId);
  };
  if (!dialog.open) {
    finish();
    return;
  }
  dialog.addEventListener("close", finish, { once: true });
  dialog.querySelector<HTMLElement>("[data-modal-close]")?.click();
});

for (const dialog of document.querySelectorAll<HTMLDialogElement>('dialog[id^="session-"]')) {
  dialog.addEventListener("close", () => setSessionEditMode(dialog, false));
}
