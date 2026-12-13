/**
 * Django's `modal.ts` for session dialogs: the card grows into the dialog and back. The card and
 * the dialog carry `data-morph` groups; this names them for the lifetime of one view transition.
 */

const MORPH_NAME = "session-morph";
const CARD_SUPPRESSED = "session-suppressed";
const ROOT_PAGE_LIVE = "vt-page-live";
const ROOT_SESSION_MORPH = "vt-session-morph";

const opening = new Set<string>();

const prefersReducedMotion = (): boolean =>
  globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

// iPadOS reports itself as a Mac, hence the touch-point check behind the UA match.
const isAppleTouchDevice = (): boolean =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

// Apple touch devices close with no transition: its capture alone holds every tap for about a
// second in WebKit.
const closesWithoutTransition = (): boolean => prefersReducedMotion() || isAppleTouchDevice();

const hasViewTransitions = (): boolean => typeof document.startViewTransition === "function";

const startViewTransition = (callback: () => void): ViewTransition | null => {
  if (!hasViewTransitions()) {
    callback();
    return null;
  }
  document.documentElement.classList.add(ROOT_PAGE_LIVE);
  const transition = document.startViewTransition(callback);
  void transition.ready.catch(() => null);
  void transition.finished
    .catch(() => null)
    .finally(() => document.documentElement.classList.remove(ROOT_PAGE_LIVE));
  return transition;
};

const ignoreSkippedTransition = (error: unknown): void => {
  if (
    error instanceof DOMException &&
    error.name === "AbortError" &&
    error.message.includes("Transition was skipped")
  ) {
    return;
  }
  throw error;
};

export const sessionCard = (sessionId: number): HTMLElement | null => {
  const card = document.querySelector(`.session[data-session-id="${sessionId}"]`);
  return card instanceof HTMLElement ? card : null;
};

export const suppressCard = (sessionId: number): void => {
  sessionCard(sessionId)?.classList.add(CARD_SUPPRESSED);
};

export const releaseCards = (): void => {
  for (const card of document.querySelectorAll(`.${CARD_SUPPRESSED}`)) {
    card.classList.remove(CARD_SUPPRESSED);
  }
};

const canMorph = (card: HTMLElement | null): card is HTMLElement =>
  card !== null &&
  card.dataset.noMorph === undefined &&
  !prefersReducedMotion() &&
  hasViewTransitions();

const setMorph = (root: HTMLElement, active: boolean): void => {
  root.style.viewTransitionName = active ? MORPH_NAME : "";
  for (const element of root.querySelectorAll<HTMLElement>("[data-morph]")) {
    element.style.viewTransitionName = active ? `morph-${element.dataset.morph}` : "";
  }
};

const morphTransition = (steps: {
  before: () => void;
  settle: () => void;
  swap: () => void;
}): void => {
  const root = document.documentElement;
  const settle = () => {
    root.classList.remove(ROOT_SESSION_MORPH);
    steps.settle();
  };
  steps.before();
  root.classList.add(ROOT_SESSION_MORPH);
  const transition = startViewTransition(steps.swap);
  if (transition === null) {
    settle();
    return;
  }
  void transition.finished.catch(ignoreSkippedTransition).finally(settle);
};

const dialogOf = (sessionId: number): HTMLDialogElement | null => {
  const element = document.getElementById(`session-${sessionId}`);
  return element instanceof HTMLDialogElement ? element : null;
};

/**
 * Opens a session's dialog. `present` renders it open and calls `showModal()` synchronously; it
 * runs inside the transition when the card can morph, so the card is the old state and the open
 * dialog the new one. A dialog taken out of the page while the transition waits is not opened:
 * `abandon` runs instead, unless a dialog under the same id is already open, as Django's
 * `openModal` leaves a swapped-in one.
 */
export function openSessionDialog(
  sessionId: number,
  dialog: HTMLDialogElement | null,
  present: () => void,
  abandon: () => void,
): void {
  const key = String(sessionId);
  const card = sessionCard(sessionId);
  if (opening.has(key)) {
    return;
  }
  if (!canMorph(card)) {
    present();
    suppressCard(sessionId);
    return;
  }
  opening.add(key);
  morphTransition({
    before: () => setMorph(card, true),
    settle: () => {
      opening.delete(key);
      if (dialog !== null) {
        setMorph(dialog, false);
      }
      card.style.transition = "";
    },
    swap: () => {
      setMorph(card, false);
      if (dialog !== null && !dialog.isConnected) {
        if (!dialogOf(sessionId)?.open) {
          card.classList.remove(CARD_SUPPRESSED);
          abandon();
        }
        return;
      }
      suppressCard(sessionId);
      card.style.transition = "none";
      present();
      if (dialog !== null) {
        setMorph(dialog, true);
      }
    },
  });
}

/** Closes the dialog the way Django does: back into its card where it can, else a plain exit. */
export function closeSessionDialog(dialog: HTMLDialogElement): void {
  if (!dialog.open) {
    return;
  }
  const sessionId = Number(dialog.id.replace("session-", ""));
  const card = sessionCard(sessionId);
  const animated = !closesWithoutTransition();
  if (animated && canMorph(card)) {
    morphTransition({
      before: () => setMorph(dialog, true),
      settle: () => setMorph(card, false),
      swap: () => {
        dialog.close();
        setMorph(dialog, false);
        releaseCards();
        setMorph(card, true);
      },
    });
    return;
  }
  if (animated) {
    startViewTransition(() => dialog.close())?.finished.catch(ignoreSkippedTransition);
  } else {
    dialog.close();
  }
  releaseCards();
}

/** A fetched dialog keeps its DOM, so a reopen would inherit the last visit's scroll offset. */
export function resetScroll(dialog: HTMLElement): void {
  for (const element of dialog.querySelectorAll<HTMLElement>("*")) {
    if (element.scrollTop !== 0) {
      element.scrollTop = 0;
    }
  }
}
