import { closestTarget } from "./dom";

const setDisplay = (id: string | undefined, display: string) => {
  const node = id ? document.getElementById(id) : null;
  if (node) node.style.display = display;
};

const swapVisibility = (el: HTMLElement) => {
  setDisplay(el.dataset.hide, "none");
  setDisplay(el.dataset.show, "block");
};

const DISMISS_COOKIE_MAX_AGE_S = 7 * 24 * 60 * 60;

const dismissBanner = (el: HTMLElement) => {
  const id = el.dataset.dismissTarget;
  const node = id ? document.getElementById(id) : null;
  if (node) node.hidden = true;
  const cookie = el.dataset.dismissCookie;
  if (!cookie) return;
  // oxlint-disable-next-line unicorn/no-document-cookie
  document.cookie = `${cookie}=1; path=/; max-age=${DISMISS_COOKIE_MAX_AGE_S}; samesite=lax`;
};

const submitFormOf = (el: HTMLElement) => {
  if ("form" in el && el.form instanceof HTMLFormElement) el.form.requestSubmit();
};

const syncExpandedRequired = (box: HTMLElement) => {
  if (!(box instanceof HTMLInputElement)) return;
  box.setAttribute("aria-expanded", box.checked ? "true" : "false");
  const id = box.dataset.requiredTarget;
  const field = id ? document.getElementById(id) : null;
  if (!field) return;
  if (box.checked) field.setAttribute("aria-required", "true");
  else field.removeAttribute("aria-required");
};

document.addEventListener("click", (e) => {
  const el = closestTarget(e, "[data-action]");
  if (!el) return;
  switch (el.dataset.action) {
    case "dismiss-banner":
      dismissBanner(el);
      break;
    case "history-back":
      globalThis.history.back();
      break;
    case "print":
      globalThis.print();
      break;
    case "swap-visibility":
      swapVisibility(el);
      break;
    default:
      break;
  }
});

document.addEventListener("change", (e) => {
  const el = closestTarget(e, "[data-action]");
  if (!el) return;
  switch (el.dataset.action) {
    case "submit-form":
      submitFormOf(el);
      break;
    case "sync-expanded-required":
      syncExpandedRequired(el);
      break;
    default:
      break;
  }
});

document.addEventListener("submit", (e) => {
  const form = e.target;
  if (!(form instanceof HTMLFormElement) || !form.matches("[data-submit-once]")) return;
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (button) button.disabled = true;
});
