import { closestTarget } from "./dom";

const DEBOUNCE_MS = 1000;

const serialize = (form: HTMLFormElement) =>
  [...new FormData(form)].map(([key, value]) => `${key}=${String(value)}`).join("&");

const isSelfApplying = (event: Event) => closestTarget(event, "[data-autosubmit-ignore]") !== null;

for (const form of document.querySelectorAll<HTMLFormElement>("form[data-autosubmit]")) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastSubmitted = serialize(form);

  const submit = () => {
    const params = serialize(form);
    if (params === lastSubmitted) return;
    lastSubmitted = params;
    form.requestSubmit();
  };

  const schedule = (delay: number) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(submit, delay);
  };

  form.addEventListener("change", (event) => {
    if (!isSelfApplying(event)) schedule(0);
  });
  form.addEventListener("input", (event) => {
    if (event.target instanceof HTMLInputElement && !isSelfApplying(event)) {
      schedule(DEBOUNCE_MS);
    }
  });
  form.addEventListener("submit", () => {
    if (timer) clearTimeout(timer);
    lastSubmitted = serialize(form);
  });
}

for (const select of document.querySelectorAll<HTMLSelectElement>("select[data-navigate]")) {
  select.addEventListener("change", () => {
    const url = new URL(select.value, globalThis.location.href);
    if (url.origin === globalThis.location.origin) globalThis.location.assign(url);
  });
}
