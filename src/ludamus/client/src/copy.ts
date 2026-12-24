import { closestTarget } from "./dom";

const FEEDBACK_MS = 1500;
const timers = new WeakMap<HTMLElement, number>();

const hidePopover = (popover: HTMLElement) => {
  delete popover.dataset.show;
  popover.addEventListener(
    "transitionend",
    () => {
      if (popover.dataset.show === undefined) popover.textContent = "";
    },
    { once: true },
  );
};

const confirmCopy = (button: HTMLElement) => {
  const popover = button.querySelector<HTMLElement>("[data-copy-popover]");
  if (!popover) return;
  popover.textContent = button.dataset.copiedLabel ?? "";
  popover.dataset.show = "";
  const pending = timers.get(button);
  if (pending !== undefined) globalThis.clearTimeout(pending);
  timers.set(
    button,
    globalThis.setTimeout(() => {
      hidePopover(popover);
      timers.delete(button);
    }, FEEDBACK_MS),
  );
};

document.addEventListener("click", (e) => {
  const button = closestTarget(e, "[data-copy]");
  if (!button) return;
  let text = button.dataset.copy;
  if (text == null) return;
  if (button.dataset.copyOrigin !== undefined) text = globalThis.location.origin + text;

  const written = navigator.clipboard?.writeText(text);
  if (written) {
    written
      .then(() => confirmCopy(button))
      .catch((error) => {
        console.error("Copy failed:", error);
      });
  } else {
    console.error("Clipboard API unavailable");
  }
});
