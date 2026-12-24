// Django's `src/bottom-sheet.ts` and `bottom-sheet-head.html`: drag, dismiss and dialog
// semantics for the profile's section. Below `lg` the element is a modal sheet; from `lg` up
// it is a card and all of this stays idle. The page asks before discarding a half-filled form
// through `confirmDiscard`, which the layout answers with its own dialog.
//
// NOTE: no `inert` on the page behind the sheet: the confirm dialog and the flash region live
// there, and a modal inside an inert subtree stays inert.

const TYPING_FIELD = 'input:not([type="radio"], [type="checkbox"], [type="hidden"]), textarea';
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled], [type="hidden"]),' +
  ' select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const DRAG_THRESHOLD_PX = 60;
const DRAG_TO_HALF_LIMIT_PX = 360;
const TAP_SLOP_PX = 4;
const CLOSE_MS = 280;

type Snap = "full" | "half";

export type SheetParts = {
  el: HTMLElement;
  backdrop: HTMLElement;
  closeLink: HTMLAnchorElement;
  handle: HTMLElement;
  title: HTMLElement;
  confirmDiscard: (discard: () => void) => void;
};

type Sheet = SheetParts & { dirty: boolean; openedInThisDocument: boolean; wasModal: boolean };

const root = () => document.documentElement;
const snapKey = () => `bottom-sheet-snap:${globalThis.location.pathname}`;
const sheetWidth = () => globalThis.matchMedia("(width < 64rem)");

const rememberSnap = (snap: Snap): void => {
  root().dataset.bottomSheetSnap = snap;
  try {
    globalThis.sessionStorage.setItem(snapKey(), snap);
  } catch {
    // Blocked storage only costs the height surviving a reload.
  }
};

const isModal = (sheet: Sheet): boolean =>
  sheetWidth().matches && (sheet.el.dataset.open !== undefined || sheet.el.matches(":target"));

const currentSnap = (sheet: Sheet): Snap =>
  (root().dataset.bottomSheetSnap ?? sheet.el.dataset.height) === "full" ? "full" : "half";

const syncHandleLabel = (sheet: Sheet): void => {
  const { labelGrow, labelShrink } = sheet.handle.dataset;
  const label = currentSnap(sheet) === "full" ? labelShrink : labelGrow;
  if (label) sheet.handle.setAttribute("aria-label", label);
};

const setSnap = (sheet: Sheet, snap: Snap): void => {
  rememberSnap(snap);
  syncHandleLabel(sheet);
};

const setModal = (panel: HTMLElement, modal: boolean): void => {
  if (modal) {
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
  } else {
    panel.removeAttribute("role");
    panel.removeAttribute("aria-modal");
  }
};

const syncModal = (sheet: Sheet): void => {
  const modal = isModal(sheet);
  sheet.el.toggleAttribute("data-closing", false);
  sheet.backdrop.hidden = !modal;
  setModal(sheet.el, modal);
  if (modal && !sheet.wasModal) sheet.title.focus({ preventScroll: true });
  sheet.wasModal = modal;
};

const cameFrom = (target: URL): boolean =>
  document.referrer === target.href && target.pathname !== globalThis.location.pathname;

const leave = (sheet: Sheet): void => {
  const target = new URL(sheet.closeLink.href);
  const back = sheet.openedInThisDocument || cameFrom(target);
  sheet.openedInThisDocument = false;
  if (back) globalThis.history.back();
  else globalThis.location.replace(target);
};

const close = (sheet: Sheet): void => {
  sheet.el.toggleAttribute("data-closing", true);
  globalThis.setTimeout(() => leave(sheet), CLOSE_MS);
};

const dismiss = (sheet: Sheet): void => {
  sheet.el.style.removeProperty("height");
  if (!sheet.dirty) {
    close(sheet);
    return;
  }
  sheet.confirmDiscard(() => {
    sheet.dirty = false;
    close(sheet);
  });
};

// A dialog that leaves focus behind it is a dialog only to the eye, so Tab wraps at the ends
// rather than walking out into the page underneath.
const onKey = (sheet: Sheet, event: KeyboardEvent): void => {
  const owns =
    sheet.el.getAttribute("aria-modal") === "true" &&
    !event.defaultPrevented &&
    event.target instanceof Element &&
    event.target.closest('dialog, [aria-modal="true"]') === sheet.el;
  if (!owns) return;
  if (event.key === "Escape") {
    dismiss(sheet);
  } else if (event.key === "Tab") {
    const items = [...sheet.el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (item) => item.offsetParent !== null,
    );
    const [edge, wrapTo] = event.shiftKey
      ? [items.at(0), items.at(-1)]
      : [items.at(-1), items.at(0)];
    if (!wrapTo || document.activeElement !== edge) return;
    event.preventDefault();
    wrapTo.focus();
  }
};

const shrinkOrDismiss = (sheet: Sheet, delta: number): void => {
  if (currentSnap(sheet) === "full" && delta < DRAG_TO_HALF_LIMIT_PX) setSnap(sheet, "half");
  else dismiss(sheet);
};

const snapAfterDrag = (sheet: Sheet, delta: number): void => {
  if (delta < -DRAG_THRESHOLD_PX) setSnap(sheet, "full");
  else if (delta > DRAG_THRESHOLD_PX) shrinkOrDismiss(sheet, delta);
};

type Listen = (
  target: EventTarget,
  type: string,
  handler: (event: never) => void,
  capture?: boolean,
) => void;

const wireDrag = (sheet: Sheet, listen: Listen): void => {
  const { el, handle } = sheet;
  let startY: number | null = null;
  let startHeight = 0;
  let dragged = false;
  listen(handle, "pointerdown", (event: PointerEvent) => {
    startY = event.clientY;
    startHeight = el.getBoundingClientRect().height;
    dragged = false;
    handle.setPointerCapture(event.pointerId);
    el.toggleAttribute("data-dragging", true);
  });
  listen(handle, "pointermove", (event: PointerEvent) => {
    if (startY === null) return;
    const delta = event.clientY - startY;
    dragged ||= Math.abs(delta) > TAP_SLOP_PX;
    if (dragged) el.style.height = `${startHeight - delta}px`;
  });
  const endDrag = (event: PointerEvent): void => {
    if (startY === null) return;
    const delta = event.clientY - startY;
    startY = null;
    el.toggleAttribute("data-dragging", false);
    if (!dragged) return;
    el.style.removeProperty("height");
    snapAfterDrag(sheet, delta);
  };
  listen(handle, "pointerup", endDrag);
  listen(handle, "pointercancel", endDrag);
  // A drag ends in a click too; only a tap or Enter toggles.
  listen(handle, "click", () => {
    if (!dragged) setSnap(sheet, currentSnap(sheet) === "full" ? "half" : "full");
    dragged = false;
  });
};

const wireForm = (sheet: Sheet, listen: Listen): void => {
  // Half a screen minus the keyboard leaves no room to see what is being typed.
  listen(sheet.el, "focusin", ({ target }: FocusEvent) => {
    if (isModal(sheet) && target instanceof Element && target.matches(TYPING_FIELD)) {
      setSnap(sheet, "full");
    }
  });
  listen(sheet.el, "input", () => {
    sheet.dirty = true;
  });
  listen(
    sheet.el,
    "submit",
    () => {
      sheet.dirty = false;
    },
    true,
  );
  listen(globalThis, "beforeunload", (event: BeforeUnloadEvent) => {
    if (sheet.dirty) event.preventDefault();
  });
};

const wireViewport = (sheet: Sheet, listen: Listen): void => {
  const fitKeyboard = (): void => {
    const viewport = globalThis.visualViewport;
    if (!viewport) return;
    const keyboard = Math.max(0, globalThis.innerHeight - viewport.height - viewport.offsetTop);
    sheet.el.style.setProperty("--bottom-sheet-keyboard", `${keyboard}px`);
  };
  if (globalThis.visualViewport) {
    listen(globalThis.visualViewport, "resize", fitKeyboard);
    listen(globalThis.visualViewport, "scroll", fitKeyboard);
  }
  listen(globalThis, "hashchange", () => {
    if (sheet.el.matches(":target")) sheet.openedInThisDocument = true;
    syncModal(sheet);
  });
  // Back-forward cache restores a sheet that left mid-close.
  listen(globalThis, "pageshow", () => syncModal(sheet));
  listen(sheetWidth(), "change", () => syncModal(sheet));
};

/** Wires the sheet; returns what undoes it. */
export function wireBottomSheet(parts: SheetParts): () => void {
  const sheet: Sheet = { ...parts, dirty: false, openedInThisDocument: false, wasModal: false };
  const undo: (() => void)[] = [];
  const listen: Listen = (target, type, handler, capture = false) => {
    const listener = handler as EventListener;
    target.addEventListener(type, listener, capture);
    undo.push(() => target.removeEventListener(type, listener, capture));
  };
  const html = root();
  try {
    const snap = globalThis.sessionStorage.getItem(snapKey());
    if (snap === "full" || snap === "half") html.dataset.bottomSheetSnap = snap;
  } catch {
    // Blocked storage: the sheet opens at its own height.
  }
  listen(sheet.closeLink, "click", (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    dismiss(sheet);
  });
  listen(sheet.backdrop, "click", () => dismiss(sheet));
  listen(sheet.el, "keydown", (event: KeyboardEvent) => onKey(sheet, event));
  wireForm(sheet, listen);
  wireDrag(sheet, listen);
  wireViewport(sheet, listen);
  syncHandleLabel(sheet);
  syncModal(sheet);
  return () => {
    for (const step of undo) step();
    setModal(sheet.el, false);
    delete html.dataset.bottomSheetSnap;
  };
}

/** A form sent back with errors opens at full height, whatever height the sheet was left at. */
export function reopenInvalid(parts: SheetParts): void {
  const invalid = parts.el.querySelector('[aria-invalid="true"]');
  if (invalid === null) return;
  rememberSnap("full");
  const { labelShrink } = parts.handle.dataset;
  if (labelShrink) parts.handle.setAttribute("aria-label", labelShrink);
  if (sheetWidth().matches) invalid.scrollIntoView({ block: "center" });
}
