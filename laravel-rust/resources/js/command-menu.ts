// Django's command-menu.ts: the command menu's shortcut and navbar button. The menu itself
// (cmdk) loads on first use, so pages that never open it do not pay for it.

import type { CommandData, Fetched } from "./command-menu/menu";
import type { CommandEntries } from "./generated/CommandEntries";

let menu: Promise<{ toggle: () => void } | undefined> | undefined;
let latest: CommandData | undefined;
const dataListeners = new Set<() => void>();

/** The shell hands over its rows on every render; the menu reads them as it opens. */
export const setCommandData = (data: CommandData): void => {
  latest = data;
  // After the shell's render, not inside it: the listeners update another root.
  if (dataListeners.size > 0) {
    queueMicrotask(() => {
      for (const listener of dataListeners) listener();
    });
  }
};

/** A signed-in person's own entries: what they may create, their events and encounters. */
const loadEntries = async (): Promise<Fetched> => {
  const url = latest?.entriesUrl;
  if (url === undefined || url === null) return "none";
  try {
    const response = await fetch(url, { headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    return (await response.json()) as CommandEntries;
  } catch (error) {
    console.warn("Command menu: events and encounters did not load.", error);
    return "failed";
  }
};

// NOTE: the menu waits for its entries before it first shows, so "Create"
// does not push the rows under the pointer down a moment after opening.
export const loadCommandMenu = (): typeof menu => {
  menu ??= Promise.all([import("./command-menu/menu"), loadEntries()])
    .then(([{ mountCommandMenu }, fetched]) =>
      mountCommandMenu(
        {
          read: () => latest,
          subscribe: (listener) => {
            dataListeners.add(listener);
            return () => dataListeners.delete(listener);
          },
        },
        fetched,
      ),
    )
    // A failed download must not be the answer for the rest of the page's
    // life: the next shortcut or click tries again.
    .catch((error: unknown): undefined => {
      menu = undefined;
      console.warn("Command menu: did not load.", error);
    });
  return menu;
};

let hydrated = false;
let pendingToggle = false;

export const toggleCommandMenu = (): void => {
  // NOTE: a menu opened mid-hydration closes again when a hydrating effect
  // moves focus, so a press that early waits for the shell to settle.
  if (!hydrated) {
    pendingToggle = !pendingToggle;
    return;
  }
  void loadCommandMenu()?.then((mounted) => mounted?.toggle());
};

/** The shell's effects have run: a shortcut pressed before now takes effect. */
export const markShellHydrated = (): void => {
  if (hydrated) return;
  hydrated = true;
  if (!pendingToggle) return;
  pendingToggle = false;
  setTimeout(toggleCommandMenu);
};

const onKeyDown = (event: KeyboardEvent): void => {
  if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
  if (event.key.toLowerCase() !== "k") return;
  event.preventDefault();
  toggleCommandMenu();
};

/** The ⌘K / Ctrl+K shortcut, from the entry script on: a press may come before hydration. */
export function installCommandShortcut(): void {
  document.addEventListener("keydown", onKeyDown);
  // A press the page's head script kept before this script ran (app.html).
  const root = document.documentElement;
  root.setAttribute("data-command-menu-ready", "");
  if (root.hasAttribute("data-command-menu-pressed")) {
    root.removeAttribute("data-command-menu-pressed");
    toggleCommandMenu();
  }
}
