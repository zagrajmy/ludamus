import { FOCUSABLE } from "./sheet-dialog";
import { eventDetail, targetsInside } from "./dom";

const HOVER_QUERY = globalThis.matchMedia("(hover: hover)");

export type MenuHandle = { close: () => void; destroy: () => void };
const wired = new WeakMap<HTMLElement, MenuHandle | null>();

const openPinned = new Set<(event: Event) => void>();
const closePinned = (event: Event) => {
  for (const closeMenu of openPinned) closeMenu(event);
};
document.addEventListener("scroll", closePinned, { capture: true, passive: true });
window.addEventListener("resize", closePinned, { passive: true });

const clippedBy = (panel: HTMLElement) => {
  const box = panel.getBoundingClientRect();
  for (let node = panel.parentElement; node; node = node.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(node);
    if (![overflowX, overflowY].some((value) => value === "hidden" || value === "clip")) continue;
    const edge = node.getBoundingClientRect();
    if (
      box.bottom > edge.bottom ||
      box.top < edge.top ||
      box.right > edge.right ||
      box.left < edge.left
    ) {
      return true;
    }
  }
  return false;
};

const pin = (panel: HTMLElement, button: HTMLElement) => {
  const box = panel.getBoundingClientRect();
  const trigger = button.getBoundingClientRect();
  const top = box.bottom > window.innerHeight ? Math.max(0, trigger.top - box.height) : box.top;
  const { padding } = getComputedStyle(panel);
  const pinned = {
    background: "transparent",
    border: "0",
    color: "inherit",
    inset: "auto",
    left: `${box.left}px`,
    margin: "0",
    overflow: "visible",
    padding,
    position: "fixed",
    top: `${top}px`,
    translate: "none",
    width: `${box.width}px`,
  };
  Object.assign(panel.style, pinned);
  panel.dataset.menuPinned = Object.keys(pinned).join(" ");
  if ("showPopover" in panel) {
    panel.popover = "manual";
    panel.showPopover();
  }
};

const isPinned = (panel: HTMLElement) => panel.dataset.menuPinned !== undefined;

const unpin = (panel: HTMLElement) => {
  if (panel.hasAttribute("popover")) {
    if (panel.matches(":popover-open")) panel.hidePopover();
    panel.removeAttribute("popover");
  }
  for (const prop of panel.dataset.menuPinned?.split(" ") ?? []) {
    panel.style.removeProperty(prop);
  }
  delete panel.dataset.menuPinned;
};

const wireMenu = (root: HTMLElement) => {
  const button = root.querySelector<HTMLElement>("[data-menu-button]");
  const panel = root.querySelector<HTMLElement>("[data-menu-panel]");
  const surface = panel?.querySelector<HTMLElement>("[data-menu-surface]");
  if (!button || !panel || !surface) return null;
  const listening = new AbortController();
  const { signal } = listening;
  const isOpen = () => button.getAttribute("aria-expanded") === "true";

  const closeIfPinned = (event: Event) => {
    if (!isOpen() || !isPinned(panel)) return;
    if (event.target instanceof Node && panel.contains(event.target)) return;
    if (panel.contains(document.activeElement)) button.focus({ preventScroll: true });
    close();
  };

  const release = () => {
    unpin(panel);
    openPinned.delete(closeIfPinned);
  };

  const setOpen = (open: boolean, animate = false) => {
    button.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) {
      panel.hidden = false;
      release();
      if (clippedBy(panel)) {
        pin(panel, button);
        openPinned.add(closeIfPinned);
      }
    }

    if (animate) {
      surface.style.removeProperty("transition-duration");
      if (open) void surface.offsetWidth;
    } else {
      surface.style.transitionDuration = "0ms";
    }

    surface.toggleAttribute("data-menu-visible", open);

    if (!animate) {
      panel.hidden = !open;
      if (!open) release();
      requestAnimationFrame(() => surface.style.removeProperty("transition-duration"));
    } else if (!open) {
      surface.addEventListener(
        "transitionend",
        () => {
          if (!isOpen()) {
            panel.hidden = true;
            release();
            if (panel.contains(document.activeElement)) button.focus();
          }
        },
        { once: true },
      );
    }
  };

  const close = (animate = false) => setOpen(false, animate);

  setOpen(false);

  const handle: MenuHandle = {
    close: () => close(),
    destroy: () => {
      listening.abort();
      release();
      wired.delete(root);
    },
  };

  button.addEventListener(
    "click",
    (event: MouseEvent) => {
      const open = !isOpen();
      setOpen(open, event.detail > 0);
      if (open) {
        panel.querySelector<HTMLElement>(FOCUSABLE)?.focus({ preventScroll: isPinned(panel) });
      }
    },
    { signal },
  );

  if (Object.hasOwn(root.dataset, "menuHover")) {
    button.addEventListener(
      "pointerenter",
      () => {
        if (!HOVER_QUERY.matches || isOpen()) return;
        setOpen(true, true);
      },
      { signal },
    );

    root.addEventListener(
      "pointerleave",
      () => {
        if (HOVER_QUERY.matches && isOpen()) {
          close(true);
        }
      },
      { signal },
    );
  }

  document.addEventListener(
    "keydown",
    (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !isOpen()) return;
      const hadFocus = root.contains(document.activeElement);
      close(true);
      if (hadFocus) button.focus();
    },
    { signal },
  );

  document.addEventListener(
    "click",
    (event: MouseEvent) => {
      if (isOpen() && !targetsInside(event, root)) {
        close(event.detail > 0);
      }
    },
    { signal },
  );

  document.addEventListener(
    "focusin",
    (event: FocusEvent) => {
      if (isOpen() && !targetsInside(event, root)) {
        close();
      }
    },
    { signal },
  );

  return handle;
};

export const initMenu = (root: HTMLElement) => {
  if (!wired.has(root)) wired.set(root, wireMenu(root));
  return wired.get(root) ?? null;
};

const wire = (scope: ParentNode = document) => {
  if (scope instanceof HTMLElement && scope.matches("[data-menu]")) initMenu(scope);
  for (const root of scope.querySelectorAll<HTMLElement>("[data-menu]")) {
    initMenu(root);
  }
};

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => wire());
} else {
  wire();
}

document.addEventListener("htmx:load", (evt) => {
  const el = eventDetail(evt)?.elt;
  if (el instanceof Element) wire(el);
});
