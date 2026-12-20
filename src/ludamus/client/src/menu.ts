// Accessible disclosure menus: click/keyboard operable with a live
// aria-expanded, Esc to close, and click-outside to dismiss. Menus opting into
// data-menu-hover also open on hover-capable devices; their markup bridges the
// trigger-to-panel gap with a safe pointer corridor.

import { FOCUSABLE } from "./sheet-dialog";

const HOVER_QUERY = globalThis.matchMedia("(hover: hover)");

export type MenuHandle = { close: () => void; destroy: () => void };
// A root missing its button, panel or surface maps to null: it is never wired.
const wired = new WeakMap<HTMLElement, MenuHandle | null>();

// NOTE: a pinned panel no longer follows the page, so a resize or a scroll
// outside it closes it. One pair of listeners serves every menu and holds only
// the open pinned ones, so a menu that htmx swaps out leaves nothing behind.
const openPinned = new Set<(event: Event) => void>();
const closePinned = (event: Event): void => {
  for (const closeMenu of openPinned) closeMenu(event);
};
document.addEventListener("scroll", closePinned, { capture: true, passive: true });
window.addEventListener("resize", closePinned, { passive: true });

// NOTE: a panel sits `absolute` under its trigger, so a rounded card that hides
// its overflow cuts off whatever reaches past its edge: on a phone, a list's
// last "⋯" menu loses its bottom items. Such a panel moves to the top layer as a
// popover, pinned at the spot it already occupies, so neither the card's
// clipping nor a stacking context around it can cover it. It lifts above the
// trigger when it would run past the bottom of the screen. The inline styles
// undo the browser's default popover border, padding and background.
const clippedBy = (panel: HTMLElement): boolean => {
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

const pin = (panel: HTMLElement, button: HTMLElement): void => {
  const box = panel.getBoundingClientRect();
  const trigger = button.getBoundingClientRect();
  const top = box.bottom > window.innerHeight ? Math.max(0, trigger.top - box.height) : box.top;
  const { padding } = getComputedStyle(panel);
  const pinned: Record<string, string> = {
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

const isPinned = (panel: HTMLElement): boolean => panel.dataset.menuPinned !== undefined;

const unpin = (panel: HTMLElement): void => {
  if (panel.hasAttribute("popover")) {
    if (panel.matches(":popover-open")) panel.hidePopover();
    panel.removeAttribute("popover");
  }
  for (const prop of panel.dataset.menuPinned?.split(" ") ?? []) {
    panel.style.removeProperty(prop);
  }
  delete panel.dataset.menuPinned;
};

const wireMenu = (root: HTMLElement): MenuHandle | null => {
  const button = root.querySelector<HTMLElement>("[data-menu-button]");
  const panel = root.querySelector<HTMLElement>("[data-menu-panel]");
  const surface = panel?.querySelector<HTMLElement>("[data-menu-surface]");
  if (!button || !panel || !surface) return null;
  const listening = new AbortController();
  const { signal } = listening;
  const isOpen = (): boolean => button.getAttribute("aria-expanded") === "true";

  const closeIfPinned = (event: Event): void => {
    if (!isOpen() || !isPinned(panel)) return;
    // NOTE: a long panel scrolls its own items; only the page moving detaches it.
    if (event.target instanceof Node && panel.contains(event.target)) return;
    // NOTE: a manual popover hands focus back to nobody when it hides, so an
    // item that had it would leave keyboard users at the top of the page.
    if (panel.contains(document.activeElement)) button.focus({ preventScroll: true });
    close();
  };

  const release = (): void => {
    unpin(panel);
    openPinned.delete(closeIfPinned);
  };

  const setOpen = (open: boolean, animate = false): void => {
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

  const close = (animate = false): void => setOpen(false, animate);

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
        // NOTE: a pinned panel no longer moves with the page, so scrolling to the
        // focused item would leave it hanging away from its trigger.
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
      if (isOpen() && !root.contains(event.target as Node)) {
        close(event.detail > 0);
      }
    },
    { signal },
  );

  document.addEventListener(
    "focusin",
    (event: FocusEvent) => {
      if (isOpen() && !root.contains(event.target as Node)) {
        close();
      }
    },
    { signal },
  );

  return handle;
};

// Wires one menu, once; a second call returns the same handle. `destroy` removes
// its listeners, for a page that renders and removes menus itself.
export const initMenu = (root: HTMLElement): MenuHandle | null => {
  if (!wired.has(root)) wired.set(root, wireMenu(root));
  return wired.get(root) ?? null;
};

const wire = (scope: ParentNode = document): void => {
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
  const el = (evt as CustomEvent).detail?.elt;
  if (el instanceof Element) wire(el);
});
