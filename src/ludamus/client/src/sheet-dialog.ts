export const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled], [type="hidden"]),' +
  ' select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export const focusableIn = (panel: HTMLElement) =>
  [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((item) => item.offsetParent !== null);

export const setModal = (panel: HTMLElement, modal: boolean) => {
  if (modal) {
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
  } else {
    panel.removeAttribute("role");
    panel.removeAttribute("aria-modal");
  }
};

const ownsKey = (panel: HTMLElement, event: KeyboardEvent) =>
  panel.getAttribute("aria-modal") === "true" &&
  !event.defaultPrevented &&
  event.target instanceof Element &&
  event.target.closest('dialog, [aria-modal="true"]') === panel;

const wrapTab = (panel: HTMLElement, event: KeyboardEvent) => {
  const items = focusableIn(panel);
  const [edge, wrapTo] = event.shiftKey ? [items.at(0), items.at(-1)] : [items.at(-1), items.at(0)];
  if (!wrapTo || document.activeElement !== edge) return;
  event.preventDefault();
  wrapTo.focus();
};

export const holdFocus = (panel: HTMLElement, onEscape?: () => void) => {
  const press = (event: KeyboardEvent) => {
    if (event.key === "Escape") onEscape?.();
    if (event.key === "Tab") wrapTab(panel, event);
  };
  panel.addEventListener("keydown", (event) => {
    if (ownsKey(panel, event)) press(event);
  });
};
