import { restoreCarriedSearchParams } from "./url-state";
import { numberWaitingPositions } from "./waiting-positions";

const { navigation } = globalThis;

const openingModals = new Set<string>();

const getDialog = (id: string) => {
  const element = document.getElementById(id);
  if (!(element instanceof HTMLDialogElement)) {
    throw new TypeError(`Modal "${id}" is not a <dialog> element`);
  }
  return element;
};

const updateQueryParam = (
  paramName: string,
  value: string | null,
  { replaceHistory = false } = {},
) => {
  const url = new URL(globalThis.location.href);
  const current = url.searchParams.get(paramName);

  if (value === null) {
    if (!current) return;
    url.searchParams.delete(paramName);
  } else {
    const next = String(value);
    if (current === next) return;
    url.searchParams.set(paramName, next);
  }

  if (replaceHistory) {
    globalThis.history.replaceState({}, "", url);
    return;
  }
  globalThis.history.pushState({}, "", url);
};

const getLinkableByModalId = (id: string) => {
  const link = document.querySelector(`a[href][aria-controls="${id}"]`);
  if (!link) return null;

  const href = link.getAttribute("href");
  if (!href) return null;

  const hrefUrl = new URL(href, globalThis.location.href);
  const first = hrefUrl.searchParams.entries().next();
  if (first.done) return null;

  const [paramName, paramValue] = first.value;
  return { paramName, paramValue };
};

const prefersReducedMotion = () =>
  globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

const isAppleTouchDevice = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

const closesWithoutTransition = () => prefersReducedMotion() || isAppleTouchDevice();

const ROOT_PAGE_LIVE = "vt-page-live";
const ROOT_SESSION_MORPH = "vt-session-morph";

const hasViewTransitions = () => "startViewTransition" in document;

const startViewTransition = (callback: () => void) => {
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

const isSkippedTransitionError = (cause: unknown) =>
  cause instanceof DOMException &&
  cause.name === "AbortError" &&
  cause.message.includes("Transition was skipped");

const ignoreSkippedTransition = (cause: unknown) => {
  if (isSkippedTransitionError(cause)) return;
  throw cause;
};

const MORPH_NAME = "session-morph";
const CARD_SUPPRESSED = "session-suppressed";

const sessionCardForModal = (id: string) => {
  if (!id.startsWith("session-")) return null;
  const card = document.querySelector(
    `.session[data-session-id="${CSS.escape(id.slice("session-".length))}"]`,
  );
  return card instanceof HTMLElement ? card : null;
};

const suppressSessionCard = (id: string) => {
  sessionCardForModal(id)?.classList.add(CARD_SUPPRESSED);
};

const releaseSessionCard = (id: string) => {
  sessionCardForModal(id)?.classList.remove(CARD_SUPPRESSED);
};

const canMorph = (card: HTMLElement | null): card is HTMLElement =>
  card !== null &&
  card.dataset.noMorph === undefined &&
  !prefersReducedMotion() &&
  hasViewTransitions();

const setSubMorph = (root: HTMLElement, active: boolean) => {
  for (const el of root.querySelectorAll<HTMLElement>("[data-morph]")) {
    el.style.viewTransitionName = active ? `morph-${el.dataset.morph}` : "";
  }
};

const setContainerMorph = (root: HTMLElement, active: boolean) => {
  root.style.viewTransitionName = active ? MORPH_NAME : "";
};

const setMorph = (root: HTMLElement, active: boolean) => {
  setContainerMorph(root, active);
  setSubMorph(root, active);
};

const morphTransition = (steps: { before: () => void; settle: () => void; swap: () => void }) => {
  const root = document.documentElement;
  const settle = () => {
    root.classList.remove(ROOT_SESSION_MORPH);
    steps.settle();
  };
  steps.before();
  root.classList.add(ROOT_SESSION_MORPH);
  const transition = startViewTransition(steps.swap);
  if (!transition) {
    settle();
    return Promise.resolve();
  }
  return transition.finished.catch(ignoreSkippedTransition).finally(settle);
};

const dismissDialog = (dialog: HTMLDialogElement) => {
  startViewTransition(() => {
    dialog.close();
  })?.finished.catch((error) => {
    try {
      ignoreSkippedTransition(error);
    } catch (error_) {
      console.error(error_);
    }
  });
};

const resetModalScroll = (dialog: HTMLDialogElement) => {
  for (const element of dialog.querySelectorAll<HTMLElement>("*")) {
    if (element.scrollTop !== 0) element.scrollTop = 0;
  }
};

const presentDialog = (dialog: HTMLDialogElement) => {
  dialog.showModal();
  resetModalScroll(dialog);
};

const openModal = async (
  id: string,
  { animate = true, replaceHistory = false, updateUrl = true } = {},
) => {
  const dialog = getDialog(id);
  let morphPromise: Promise<void> | null = null;
  if (!dialog.open && !openingModals.has(id)) {
    const card = sessionCardForModal(id);
    if (animate && canMorph(card)) {
      openingModals.add(id);
      morphPromise = morphTransition({
        before: () => {
          setMorph(card, true);
        },
        settle: () => {
          openingModals.delete(id);
          setMorph(dialog, false);
          card.style.transition = "";
        },
        swap: () => {
          setMorph(card, false);
          if (!dialog.isConnected) {
            const replacement = document.getElementById(id);
            if (!(replacement instanceof HTMLDialogElement && replacement.open)) {
              releaseSessionCard(id);
              const linkable = getLinkableByModalId(id);
              if (
                linkable &&
                new URLSearchParams(globalThis.location.search).get(linkable.paramName) ===
                  linkable.paramValue
              ) {
                updateQueryParam(linkable.paramName, null, { replaceHistory: true });
              }
            }
            return;
          }
          suppressSessionCard(id);
          card.style.transition = "none";
          presentDialog(dialog);
          setMorph(dialog, true);
        },
      });
    } else {
      presentDialog(dialog);
      suppressSessionCard(id);
    }
  }

  if (updateUrl) {
    const linkable = getLinkableByModalId(id);
    if (linkable) {
      updateQueryParam(linkable.paramName, linkable.paramValue, {
        replaceHistory,
      });
    }
  }

  if (morphPromise) await morphPromise;
};

/**
 * Fired on a dialog as closeModal starts to close it, whichever way the
 * person left: the close button, Escape, a backdrop click or a script. The
 * dialog itself closes later, after the view transition.
 */
const MODAL_CLOSING = "modal:closing";

const closeModal = (
  id: string,
  { animate = true, replaceHistory = true, updateUrl = true } = {},
) => {
  const dialog = getDialog(id);
  if (dialog.open) {
    dialog.dispatchEvent(new Event(MODAL_CLOSING));
    const card = sessionCardForModal(id);
    const animated = animate && !closesWithoutTransition();
    if (animated && canMorph(card)) {
      morphTransition({
        before: () => {
          setMorph(dialog, true);
        },
        settle: () => {
          setMorph(card, false);
        },
        swap: () => {
          dialog.close();
          setMorph(dialog, false);
          releaseSessionCard(id);
          setMorph(card, true);
        },
      });
    } else {
      if (animated) dismissDialog(dialog);
      else dialog.close();
      releaseSessionCard(id);
    }
  }

  if (updateUrl) {
    const linkable = getLinkableByModalId(id);
    if (!linkable) return;

    const current = new URLSearchParams(globalThis.location.search).get(linkable.paramName);
    if (current === linkable.paramValue) {
      updateQueryParam(linkable.paramName, null, { replaceHistory });
    }
  }
};

declare const htmx: { process(el: Element): void };

interface LazyModalSource {
  prefix: string;
  urlAttr: string;
  urlFor: (template: string, pk: string) => string;
}

const LAZY_MODAL_SOURCES: LazyModalSource[] = [
  {
    prefix: "session-",
    urlAttr: "data-session-modal-url",
    urlFor: (template, pk) => template.replace(/\/session\/0\//, `/session/${pk}/`),
  },
  {
    prefix: "notification-modal-",
    urlAttr: "data-notification-modal-url",
    urlFor: (template, pk) => template.replace(/\/notifications\/0\//, `/notifications/${pk}/`),
  },
];

const inflightModals = new Map<string, Promise<boolean>>();

const sourceForId = (id: string) =>
  LAZY_MODAL_SOURCES.find((source) => id.startsWith(source.prefix)) ?? null;

const lazyModalContainer = (source: LazyModalSource) =>
  document.querySelector<HTMLElement>(`[${source.urlAttr}]`);

const lazyModalUrl = (source: LazyModalSource, id: string) => {
  const template = lazyModalContainer(source)?.getAttribute(source.urlAttr);
  return template ? source.urlFor(template, id.slice(source.prefix.length)) : null;
};

const wireCloseButtons = (root: ParentNode) => {
  for (const trigger of root.querySelectorAll("[data-modal-close]")) {
    trigger.addEventListener("touchend", closeFromTrigger, { capture: true });
    trigger.addEventListener("click", closeFromTrigger, { capture: true });
  }
};

const wireInjectedModal = (dialog: HTMLElement) => {
  wireCloseButtons(dialog);
  numberWaitingPositions(dialog);
  htmx.process(dialog);
};

const fetchModal = async (id: string, url: string, source: LazyModalSource) => {
  const response = await fetch(url, {
    headers: { "X-Requested-With": "fetch" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`modal ${id}: HTTP ${response.status}`);
  const html = await response.text();
  const template = document.createElement("template");
  template.innerHTML = html.trim();
  const dialog = template.content.firstElementChild;
  if (!(dialog instanceof HTMLElement) || dialog.id !== id) {
    throw new Error(`modal ${id}: unexpected fragment`);
  }
  lazyModalContainer(source)?.append(dialog);
  wireInjectedModal(dialog);
  return true;
};

const ensureModalLoaded = async (id: string) => {
  if (document.getElementById(id)) return true;
  const source = sourceForId(id);
  if (!source) return false;
  const url = lazyModalUrl(source, id);
  if (!url) return false;

  let pending = inflightModals.get(id);
  if (!pending) {
    pending = fetchModal(id, url, source).catch((error) => {
      console.error(error);
      return false;
    });
    inflightModals.set(id, pending);
    void pending.finally(() => inflightModals.delete(id));
  }
  return pending;
};

const isLazyModal = (id: string) => {
  const source = sourceForId(id);
  return source !== null && lazyModalContainer(source) !== null;
};

const syncModalsFromUrl = () => {
  if (openingModals.size > 0) return;

  const searchParams = new URLSearchParams(globalThis.location.search);

  for (const dialog of document.querySelectorAll("dialog.modal[open]")) {
    closeModal(dialog.id, { animate: false, updateUrl: false });
  }

  for (const link of document.querySelectorAll("a[href][aria-controls]")) {
    const href = link.getAttribute("href");
    const modalId = link.getAttribute("aria-controls");
    if (!href || !modalId) continue;

    const target = document.getElementById(modalId);
    if (
      !isLazyModal(modalId) &&
      !(target instanceof HTMLDialogElement && target.classList.contains("modal"))
    )
      continue;

    const hrefUrl = new URL(href, globalThis.location.href);
    for (const [paramName, paramValue] of hrefUrl.searchParams) {
      if (searchParams.get(paramName) === paramValue) {
        void ensureModalLoaded(modalId).then((ok) => {
          if (ok) void openModal(modalId, { animate: false, updateUrl: false });
        });
        return;
      }
    }
  }
};

document.addEventListener(
  "cancel",
  (event) => {
    const { target } = event;
    if (!(target instanceof HTMLDialogElement) || !target.classList.contains("modal")) return;

    event.preventDefault();
    closeModal(target.id);
  },
  true,
);

const submitsForm = (e: NavigateEvent) =>
  e.formData instanceof FormData ||
  e.sourceElement instanceof HTMLFormElement ||
  e.sourceElement instanceof HTMLButtonElement ||
  e.sourceElement instanceof HTMLInputElement;

if (navigation) {
  navigation.addEventListener("navigate", (e) => {
    if (e.navigationType !== "push") return;
    if (!e.canIntercept || e.hashChange) return;
    if (submitsForm(e)) return;
    const url = new URL(e.destination.url);
    if (url.origin !== location.origin || url.pathname !== location.pathname) return;
    const reloadLink = [
      ...document.querySelectorAll<HTMLAnchorElement>("a[data-modal-reload]"),
    ].some((link) => new URL(link.href, location.href).href === url.href);
    if (reloadLink) return;

    for (const link of document.querySelectorAll<HTMLAnchorElement>("a[href][aria-controls]")) {
      if (Object.hasOwn(link.dataset, "modalReload")) continue;
      const href = link.getAttribute("href");
      const modalId = link.getAttribute("aria-controls");
      if (!href || !modalId) continue;

      const hrefUrl = new URL(href, location.href);
      if (hrefUrl.pathname !== url.pathname) continue;

      const matches =
        hrefUrl.searchParams.size > 0 &&
        [...hrefUrl.searchParams].every(([k, v]) => url.searchParams.get(k) === v);
      if (!matches) continue;

      const target = document.getElementById(modalId);
      if (
        !isLazyModal(modalId) &&
        !(target instanceof HTMLDialogElement && target.classList.contains("modal"))
      )
        continue;

      const carriedParams = new URLSearchParams(globalThis.location.search);
      e.intercept({
        focusReset: "manual",
        async handler() {
          restoreCarriedSearchParams(carriedParams);
          if (await ensureModalLoaded(modalId)) {
            await openModal(modalId, { updateUrl: false });
          } else {
            globalThis.location.assign(href);
          }
        },
        scroll: "manual",
      });
      return;
    }
  });
}

const stopModalCloseEvent = (event: Event) => {
  event.preventDefault();
  event.stopPropagation();
  if ("stopImmediatePropagation" in event) {
    event.stopImmediatePropagation();
  }
};

const closeFromTrigger = (event: Event) => {
  const eventTarget = event.target;
  if (!(eventTarget instanceof Element)) return;

  const closeTrigger = eventTarget.closest<HTMLElement>("[data-modal-close]");
  if (!closeTrigger) return;

  const id = closeTrigger.dataset.modalClose;
  if (!id) return;

  stopModalCloseEvent(event);
  closeModal(id);
};

const setupModalCloseTriggers = () => {
  wireCloseButtons(document);
};

document.addEventListener("click", (event) => {
  const eventTarget = event.target;
  if (!(eventTarget instanceof Element)) return;

  if (!(eventTarget instanceof HTMLDialogElement) || !eventTarget.classList.contains("modal"))
    return;

  const rect = eventTarget.getBoundingClientRect();
  const isInside =
    event.clientX >= rect.left &&
    event.clientX <= rect.right &&
    event.clientY >= rect.top &&
    event.clientY <= rect.bottom;

  if (!isInside) closeModal(eventTarget.id);
});

globalThis.addEventListener("popstate", syncModalsFromUrl);

syncModalsFromUrl();
setupModalCloseTriggers();

const opensInPlace = (href: string) => new URL(href, location.href).pathname !== location.pathname;

const setupModalLinkHandlers = () => {
  for (const link of document.querySelectorAll<HTMLAnchorElement>("a[href][aria-controls]")) {
    if (Object.hasOwn(link.dataset, "modalReload")) continue;
    if (Object.hasOwn(link.dataset, "modalClickBound")) continue;
    const modalId = link.getAttribute("aria-controls");
    const href = link.getAttribute("href");
    if (!modalId || !href) continue;

    const target = document.getElementById(modalId);
    if (
      !isLazyModal(modalId) &&
      !(target instanceof HTMLDialogElement && target.classList.contains("modal"))
    )
      continue;

    const inPlace = opensInPlace(href);
    if (navigation && !inPlace) continue;

    link.dataset.modalClickBound = "";
    link.addEventListener("click", (e) => {
      e.preventDefault();
      void ensureModalLoaded(modalId).then((ok) => {
        if (ok) void openModal(modalId, { updateUrl: !inPlace });
        else globalThis.location.assign(href);
      });
    });
  }
};

setupModalLinkHandlers();
document.body.addEventListener("htmx:afterSwap", setupModalLinkHandlers);

export { closeModal, MODAL_CLOSING, openModal, wireCloseButtons };
