/**
 * Django's `modal.ts`: opening or closing an addressable dialog is a history entry, so Back
 * closes the dialog and leaves the page. Two entries that differ only in a dialog's parameter
 * hold the same page, so moving between them opens or shuts dialogs and nothing else; Inertia
 * would draw the page again from the entry's copy of it.
 */

type Listener = () => void;

const listeners = new Map<string, Set<Listener>>();
let last = "";

/** The address without the dialog parameters and the fragment. */
const pageOf = (href: string): string => {
  const url = new URL(href);
  for (const name of listeners.keys()) url.searchParams.delete(name);
  url.searchParams.sort();
  return `${url.origin}${url.pathname}?${url.searchParams.toString()}`;
};

let watching = false;

function watch() {
  if (watching || typeof window === "undefined") return;
  watching = true;
  last = window.location.href;
  // NOTE: a `popstate` event does not say where the visitor came from, so every change of
  // the address is noted as it happens.
  for (const method of ["pushState", "replaceState"] as const) {
    const original = window.history[method].bind(window.history);
    window.history[method] = (...args: Parameters<History["pushState"]>) => {
      original(...args);
      last = window.location.href;
    };
  }
  window.addEventListener(
    "popstate",
    (event) => {
      const here = window.location.href;
      const dialogOnly = here !== last && pageOf(here) === pageOf(last);
      last = here;
      if (!dialogOnly) return;
      event.stopImmediatePropagation();
      for (const group of listeners.values()) {
        for (const listener of group) listener();
      }
    },
    { capture: true },
  );
}

/** Calls `listener` when Back or Forward changed only dialog parameters; returns the undo. */
export function onDialogTraverse(name: string, listener: Listener): () => void {
  watch();
  const group = listeners.get(name) ?? new Set<Listener>();
  listeners.set(name, group);
  group.add(listener);
  return () => {
    group.delete(listener);
    if (group.size === 0) listeners.delete(name);
  };
}

/** Django's `updateQueryParam`: set or drop one parameter as a new history entry. */
export function pushParam(name: string, value: string | null) {
  watch();
  const url = new URL(window.location.href);
  const current = url.searchParams.get(name);
  if (value === null) {
    if (current === null) return;
    url.searchParams.delete(name);
  } else {
    if (current === value) return;
    url.searchParams.set(name, value);
  }
  window.history.pushState(window.history.state, "", url);
}
