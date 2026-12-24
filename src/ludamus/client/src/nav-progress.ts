import { eventDetail } from "./dom";

const SHOW_DELAY_MS = 180;
const TRICKLE_MS = 250;
const FAILSAFE_MS = 30_000;

const reducedMotion = globalThis.matchMedia("(prefers-reduced-motion: reduce)");

const HX_DRIVEN = "[hx-get],[hx-post],[hx-put],[hx-patch],[hx-delete],[hx-boost]";

let bar: HTMLElement | null = null;
let pending = 0;
let progress = 0;
let showTimer: ReturnType<typeof setTimeout> | undefined;
let trickleTimer: ReturnType<typeof setInterval> | undefined;
let failsafeTimer: ReturnType<typeof setTimeout> | undefined;

const render = () => {
  if (bar) bar.style.transform = `scaleX(${progress})`;
};

const show = () => {
  bar = document.createElement("div");
  bar.setAttribute("role", "progressbar");
  bar.setAttribute(
    "aria-label",
    document.querySelector('meta[name="nav-progress-label"]')?.getAttribute("content") ??
      "Page loading",
  );
  Object.assign(bar.style, {
    background: "var(--color-primary)",
    height: "3px",
    inset: "0 0 auto 0",
    pointerEvents: "none",
    position: "fixed",
    transform: "scaleX(0)",
    transformOrigin: "left",
    transition: reducedMotion.matches
      ? "opacity 200ms ease"
      : "transform 200ms ease, opacity 200ms ease",
    zIndex: "9999",
  });
  document.body.append(bar);
  progress = reducedMotion.matches ? 0.7 : 0.15;
  requestAnimationFrame(render);
  if (!reducedMotion.matches) {
    trickleTimer = setInterval(() => {
      progress += (0.9 - progress) * (0.05 + Math.random() * 0.1);
      render();
    }, TRICKLE_MS);
  }
};

const reset = () => {
  clearTimeout(showTimer);
  clearInterval(trickleTimer);
  clearTimeout(failsafeTimer);
  bar?.remove();
  bar = null;
  pending = 0;
  progress = 0;
};

const start = () => {
  pending += 1;
  if (pending > 1) return;
  showTimer = setTimeout(show, SHOW_DELAY_MS);
  failsafeTimer = setTimeout(reset, FAILSAFE_MS);
};

const done = () => {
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

document.addEventListener("click", (event) => {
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
});

document.addEventListener("submit", (event) => {
  if (event.defaultPrevented) return;
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  if (form.target && form.target !== "_self") return;
  if (form.closest(HX_DRIVEN)) return;
  start();
});

globalThis.addEventListener("pageshow", (event) => {
  if (event.persisted) reset();
});

const htmxSource = (event: Event) => {
  const elt = eventDetail(event)?.elt;
  return elt instanceof Element ? elt : null;
};

document.addEventListener("htmx:beforeRequest", (event) => {
  if (htmxSource(event)?.closest("[hx-indicator]")) return;
  start();
});

document.addEventListener("htmx:afterRequest", (event) => {
  if (htmxSource(event)?.closest("[hx-indicator]")) return;
  done();
});
