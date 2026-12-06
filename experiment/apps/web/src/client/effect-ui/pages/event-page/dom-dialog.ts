export const SESSION_DIALOG_SELECTOR = "[data-session-dialog]";

const MORPH_CONTAINER = "session-morph";

const PAGE_LIVE = "vt-page-live";

const SESSION_MORPH = "vt-session-morph";

const SUPPRESSED = "session-suppressed";

const DIALOG_Z_INDEX = "2147483601";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

type Held = Readonly<{
  release: () => void;
  returnFocus: HTMLElement | undefined;
}>;

const holds = new Map<typeof SESSION_DIALOG_SELECTOR, Held>();

const scrollLock = { overflow: "", paddingRight: "" };

const lockScroll = () => {
  const { documentElement } = document;
  const { style } = documentElement;
  const scrollbarWidth = window.innerWidth - documentElement.clientWidth;

  scrollLock.overflow = style.overflow;
  scrollLock.paddingRight = style.paddingRight;
  style.overflow = "hidden";

  if (scrollbarWidth > 0) {
    style.paddingRight = `${scrollbarWidth}px`;
  }
};

const unlockScroll = () => {
  const { style } = document.documentElement;
  style.overflow = scrollLock.overflow;
  style.paddingRight = scrollLock.paddingRight;
};

const focusableWithin = (dialog: HTMLElement) =>
  [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (element) => element.closest("[hidden],[popover]") === null
  );

const trapTab = (dialog: HTMLElement) => (event: KeyboardEvent) => {
  if (event.key !== "Tab" || !dialog.hasAttribute("open")) {
    return;
  }

  const focusable = focusableWithin(dialog);
  const [first] = focusable;
  const last = focusable.at(-1);

  if (first === undefined || last === undefined) {
    event.preventDefault();
    dialog.focus();

    return;
  }

  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
};

export const sessionDialog = () => {
  const dialog = document.querySelector(SESSION_DIALOG_SELECTOR);

  return dialog instanceof HTMLDialogElement ? dialog : null;
};

const resetScroll = (dialog: Element) => {
  for (const element of dialog.querySelectorAll("*")) {
    if (element.scrollTop !== 0) {
      element.scrollTop = 0;
    }
  }
};

const present = (dialog: HTMLDialogElement) => {
  if (holds.has(SESSION_DIALOG_SELECTOR)) {
    resetScroll(dialog);

    return;
  }

  const active = document.activeElement;
  dialog.style.position = "fixed";
  dialog.style.inset = "0";
  dialog.style.zIndex = DIALOG_Z_INDEX;

  if (!dialog.open) {
    dialog.show();
  }

  const onKeydown = trapTab(dialog);
  document.addEventListener("keydown", onKeydown);
  lockScroll();

  holds.set(SESSION_DIALOG_SELECTOR, {
    release: () => {
      document.removeEventListener("keydown", onKeydown);
      unlockScroll();
    },
    returnFocus:
      active instanceof HTMLElement && active !== document.body
        ? active
        : undefined,
  });

  resetScroll(dialog);
  (focusableWithin(dialog)[0] ?? dialog).focus();
};

const release = () => {
  const current = holds.get(SESSION_DIALOG_SELECTOR);
  holds.delete(SESSION_DIALOG_SELECTOR);
  current?.release();
  current?.returnFocus?.focus({ preventScroll: true });
};

const sessionSurface = (sessionId: number) => {
  const surface = document.querySelector(
    `#schedule-region .session[data-session-id="${String(sessionId)}"]`
  );

  return surface instanceof HTMLElement ? surface : null;
};

const prefersReducedMotion = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const canAnimate = () =>
  "startViewTransition" in document && !prefersReducedMotion();

const canMorph = (surface: HTMLElement) =>
  surface.dataset.noMorph === undefined && canAnimate();

const setMorph = (root: HTMLElement, active: boolean) => {
  root.style.viewTransitionName = active ? MORPH_CONTAINER : "";

  for (const element of root.querySelectorAll<HTMLElement>("[data-morph]")) {
    element.style.viewTransitionName = active
      ? `morph-${element.dataset.morph ?? ""}`
      : "";
  }
};

const runTransition = async (
  options: Readonly<{ settle: () => void; swap: () => void }>
) => {
  const root = document.documentElement;
  root.classList.add(PAGE_LIVE, SESSION_MORPH);
  const transition = document.startViewTransition(options.swap);

  await Promise.allSettled([transition.ready, transition.finished]);
  root.classList.remove(SESSION_MORPH);
  options.settle();
  root.classList.remove(PAGE_LIVE);
};

export const showSessionDialog = async (
  options: Readonly<{ animate: boolean; sessionId: number }>
) => {
  const dialog = sessionDialog();

  if (dialog === null) {
    return;
  }

  const surface = sessionSurface(options.sessionId);

  if (!options.animate || surface === null || !canMorph(surface)) {
    surface?.classList.add(SUPPRESSED);
    present(dialog);

    return;
  }

  setMorph(surface, true);

  await runTransition({
    settle: () => {
      setMorph(dialog, false);
      surface.style.transition = "";
    },
    swap: () => {
      setMorph(surface, false);
      surface.classList.add(SUPPRESSED);
      surface.style.transition = "none";
      dialog.show();
      resetScroll(dialog);
      setMorph(dialog, true);
    },
  });

  present(dialog);
};

const isAppleTouch = () =>
  /iPhone|iPad|iPod/u.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

const fadeOut = async (dialog: HTMLDialogElement) => {
  const root = document.documentElement;
  root.classList.add(PAGE_LIVE);

  const transition = document.startViewTransition(() => {
    dialog.close();
  });

  await Promise.allSettled([transition.ready, transition.finished]);
  root.classList.remove(PAGE_LIVE);
};

export const closeSessionDialog = async (sessionId: number) => {
  const dialog = sessionDialog();
  const surface = sessionSurface(sessionId);

  if (dialog === null || isAppleTouch()) {
    surface?.classList.remove(SUPPRESSED);
    dialog?.close();
    release();

    return;
  }

  if (surface === null || !canMorph(surface)) {
    surface?.classList.remove(SUPPRESSED);

    if (canAnimate()) {
      await fadeOut(dialog);
    } else {
      dialog.close();
    }

    release();

    return;
  }

  setMorph(dialog, true);

  await runTransition({
    settle: () => {
      setMorph(surface, false);
    },
    swap: () => {
      dialog.close();
      setMorph(dialog, false);
      surface.classList.remove(SUPPRESSED);
      setMorph(surface, true);
    },
  });

  release();
};
