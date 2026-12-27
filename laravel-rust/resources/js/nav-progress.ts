import { type Locale, translator } from "./i18n";

const pageLocale = (): Locale => (document.documentElement.lang === "en" ? "en" : "pl");

const SHOW_DELAY_MS = 180;
const TRICKLE_MS = 250;
const FAILSAFE_MS = 30_000;

const reducedMotion = (): boolean =>
  globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches;

const HX_DRIVEN = "[hx-get],[hx-post],[hx-put],[hx-patch],[hx-delete],[hx-boost]";

let bar: HTMLElement | null = null;
let pending = 0;
let progress = 0;
let showTimer: ReturnType<typeof setTimeout> | undefined;
let trickleTimer: ReturnType<typeof setInterval> | undefined;
let failsafeTimer: ReturnType<typeof setTimeout> | undefined;

const render = (): void => {
  if (bar) bar.style.transform = `scaleX(${progress})`;
};

const show = (): void => {
  bar = document.createElement("div");
  bar.setAttribute("role", "progressbar");
  bar.setAttribute("aria-label", translator(pageLocale()).t("Page loading"));
  Object.assign(bar.style, {
    background: "var(--color-primary)",
    height: "3px",
    inset: "0 0 auto 0",
    pointerEvents: "none",
    position: "fixed",
    transform: "scaleX(0)",
    transformOrigin: "left",
    transition: reducedMotion() ? "opacity 200ms ease" : "transform 200ms ease, opacity 200ms ease",
    zIndex: "9999",
  });
  document.body.append(bar);
  progress = reducedMotion() ? 0.7 : 0.15;
  requestAnimationFrame(render);
  if (!reducedMotion()) {
    trickleTimer = setInterval(() => {
      progress += (0.9 - progress) * (0.05 + Math.random() * 0.1);
      render();
    }, TRICKLE_MS);
  }
};

const reset = (): void => {
  clearTimeout(showTimer);
  clearInterval(trickleTimer);
  clearTimeout(failsafeTimer);
  bar?.remove();
  bar = null;
  pending = 0;
  progress = 0;
};

const start = (): void => {
  if (!document.querySelector(".panel-shell")) return;
  pending += 1;
  if (pending > 1) return;
  showTimer = setTimeout(show, SHOW_DELAY_MS);
  failsafeTimer = setTimeout(reset, FAILSAFE_MS);
};

const done = (): void => {
  pending = Math.max(0, pending - 1);
  if (pending > 0) return;
  const finished = bar;
  bar = null;
  reset();
  if (!finished) return;
  finished.style.transform = "scaleX(1)";
  setTimeout(() => {
    finished.style.opacity = "0";
    setTimeout(() => finished.remove(), 250);
  }, 150);
};

const onClick = (event: MouseEvent): void => {
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const { target } = event;
  if (!(target instanceof Element)) return;
  const link = target.closest("a[href]");
  if (!(link instanceof HTMLAnchorElement)) return;
  if ((link.target && link.target !== "_self") || link.hasAttribute("download")) return;
  if (link.closest(HX_DRIVEN)) return;
  const url = new URL(link.href, globalThis.location.href);
  if (url.origin !== globalThis.location.origin) return;
  const samePage =
    url.pathname === globalThis.location.pathname && url.search === globalThis.location.search;
  if (samePage && url.hash) return;
  start();
};

const onSubmit = (event: SubmitEvent): void => {
  if (event.defaultPrevented) return;
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  if (form.target && form.target !== "_self") return;
  if (form.closest(HX_DRIVEN)) return;
  start();
};

const onPageShow = (event: PageTransitionEvent): void => {
  if (event.persisted) reset();
};

const htmxSource = (event: Event): Element | null => {
  const { detail } = event as CustomEvent<{ elt?: unknown }>;
  return detail?.elt instanceof Element ? detail.elt : null;
};

const onBefore = (event: Event): void => {
  if (htmxSource(event)?.closest("[hx-indicator]")) return;
  start();
};

const onAfter = (event: Event): void => {
  if (htmxSource(event)?.closest("[hx-indicator]")) return;
  done();
};

/** Django's panel nav-progress.ts, from the entry script on: a click may come before hydration. */
export function installNavProgress(): void {
  document.addEventListener("click", onClick);
  document.addEventListener("submit", onSubmit);
  globalThis.addEventListener("pageshow", onPageShow);
  document.addEventListener("htmx:beforeRequest", onBefore);
  document.addEventListener("htmx:afterRequest", onAfter);
}
