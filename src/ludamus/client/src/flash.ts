import { eventDetail } from "./dom";

const AUTO_DISMISS_MS = 5000;
const EXIT_MS = 260;
const EXIT_FALLBACK_MS = EXIT_MS + 100;
const STACK_GAP = 8;
const VISIBLE_TOASTS = 3;

const prefersReducedMotion = () =>
  globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

const activeFlashes = (region: HTMLElement) =>
  Array.from(region.querySelectorAll<HTMLElement>("[data-flash]"), (flash) => flash).filter(
    (flash) => flash.dataset.flashClosing !== "true",
  );

const layoutRegion = (region: HTMLElement) => {
  const flashes = activeFlashes(region);
  if (flashes.length === 0) {
    region.style.height = "0px";
    return;
  }

  const expanded = region.dataset.flashExpanded === "true";
  for (const flash of flashes) flash.style.height = "";

  const heights = flashes.map((flash) => flash.offsetHeight);
  const frontHeight = heights[0] ?? 0;
  const visibleCount = Math.min(flashes.length, VISIBLE_TOASTS);
  let offset = 0;

  for (const [index, flash] of flashes.entries()) {
    const mounted = flash.dataset.flashMounted === "true";
    const visible = index < VISIBLE_TOASTS;
    const height = heights[index] ?? frontHeight;

    flash.dataset.flashFront = String(index === 0);
    flash.dataset.flashVisible = String(visible);
    flash.dataset.flashExpanded = String(expanded);
    flash.style.zIndex = String(flashes.length - index);

    if (!mounted || !visible) {
      flash.style.height = "";
      flash.style.transform = "";
      continue;
    }

    if (expanded) {
      flash.style.height = `${height}px`;
      flash.style.transform = `translateY(${offset}px) scale(1)`;
      offset += height + STACK_GAP;
    } else if (index === 0) {
      flash.style.height = `${height}px`;
      flash.style.transform = "translateY(0) scale(1)";
    } else {
      flash.style.height = `${frontHeight}px`;
      flash.style.transform = `translateY(${STACK_GAP * index}px) scale(${1 - index * 0.05})`;
    }
  }

  region.style.height = expanded
    ? `${Math.max(0, offset - STACK_GAP)}px`
    : `${frontHeight + STACK_GAP * (visibleCount - 1)}px`;
};

const setExpanded = (region: HTMLElement, expanded: boolean) => {
  region.dataset.flashExpanded = String(expanded);
  layoutRegion(region);
};

const wireRegion = (region: HTMLElement) => {
  if (region.dataset.flashStackWired === "true") return;
  region.dataset.flashStackWired = "true";
  region.dataset.flashExpanded = "false";
  region.addEventListener("pointerenter", () => setExpanded(region, true));
  region.addEventListener("pointerleave", () => setExpanded(region, false));
  region.addEventListener("focusin", () => setExpanded(region, true));
  region.addEventListener("focusout", (event) => {
    if (event.relatedTarget instanceof Node && region.contains(event.relatedTarget)) return;
    setExpanded(region, false);
  });
};

const finishRemoval = (flash: HTMLElement) => {
  const region = flash.closest<HTMLElement>(".flash-region");
  flash.remove();
  if (region) layoutRegion(region);
};

const remove = (flash: HTMLElement) => {
  if (flash.dataset.flashClosing === "true") return;
  const region = flash.closest<HTMLElement>(".flash-region");
  const wasFront = flash.dataset.flashFront === "true";
  flash.dataset.flashClosing = "true";

  if (region) {
    layoutRegion(region);
    flash.style.transform = wasFront
      ? "translateY(-100%) scale(0.98)"
      : "translateY(40%) scale(0.95)";
  }

  if (prefersReducedMotion()) {
    finishRemoval(flash);
    return;
  }

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    finishRemoval(flash);
  };
  const onTransitionEnd = (event: TransitionEvent) => {
    if (event.target !== flash || event.propertyName !== "transform") return;
    flash.removeEventListener("transitionend", onTransitionEnd);
    finish();
  };
  flash.addEventListener("transitionend", onTransitionEnd);
  globalThis.setTimeout(() => {
    flash.removeEventListener("transitionend", onTransitionEnd);
    finish();
  }, EXIT_FALLBACK_MS);
};

const reveal = (flash: HTMLElement) => {
  const region = flash.closest<HTMLElement>(".flash-region");
  if (region) wireRegion(region);
  flash.dataset.flashMounted = "false";
  if (region) layoutRegion(region);

  if (prefersReducedMotion()) {
    flash.dataset.flashMounted = "true";
    if (region) layoutRegion(region);
    return;
  }

  globalThis.requestAnimationFrame(() => {
    globalThis.requestAnimationFrame(() => {
      flash.dataset.flashMounted = "true";
      if (region) layoutRegion(region);
    });
  });
};

const initFlash = (flash: HTMLElement) => {
  if (flash.dataset.flashInitialized === "true") return;
  flash.dataset.flashInitialized = "true";
  reveal(flash);

  const dismiss = flash.querySelector<HTMLElement>("[data-flash-dismiss]");
  dismiss?.addEventListener("click", () => {
    remove(flash);
  });

  if (flash.dataset.flash !== "transient") return;

  let timer: ReturnType<typeof setTimeout> | undefined;
  const start = () => {
    timer = setTimeout(() => {
      remove(flash);
    }, AUTO_DISMISS_MS);
  };
  const pause = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };

  flash.addEventListener("pointerenter", pause);
  flash.addEventListener("focusin", pause);
  flash.addEventListener("pointerleave", start);
  flash.addEventListener("focusout", start);

  start();
};

const wire = () => {
  for (const flash of document.querySelectorAll<HTMLElement>("[data-flash]")) {
    initFlash(flash);
  }
};

const cloneTemplate = (id: string) => {
  const node = document
    .querySelector<HTMLTemplateElement>(`#${id}`)
    ?.content.firstElementChild?.cloneNode(true);
  return node instanceof HTMLElement ? node : undefined;
};

export const pushFlash = (level: "error" | "success", message: string) => {
  let region = document.querySelector<HTMLElement>(".flash-region") ?? undefined;
  if (!region) {
    region = cloneTemplate("flash-region-template");
    if (!region) return;
    document.body.append(region);
  }
  const alert = cloneTemplate(`flash-${level}-template`);
  if (!alert) return;
  const text = alert.querySelector<HTMLElement>("[data-flash-text]");
  if (text) text.textContent = message;
  region.prepend(alert);
  initFlash(alert);
};

const SERVER_ERROR_STATUS = 500;

const serverErrorMessage = () =>
  document.body.dataset.serverErrorMessage ?? "Something went wrong.";

document.body.addEventListener("htmx:responseError", (event) => {
  const xhr: XMLHttpRequest | undefined = eventDetail(event)?.xhr;
  if (xhr && xhr.status >= SERVER_ERROR_STATUS) pushFlash("error", serverErrorMessage());
});
document.body.addEventListener("htmx:sendError", () => {
  pushFlash("error", serverErrorMessage());
});

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", wire);
} else {
  wire();
}
