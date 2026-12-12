// Django's command-menu.ts: the command menu's shortcut and navbar button. The menu itself
// (cmdk) loads on first use, so pages that never open it do not pay for it.

import type { CommandData } from "./command-menu/menu";

let menu: Promise<{ toggle: () => void } | undefined> | undefined;
let latest: CommandData | undefined;
/** A shortcut pressed before the shell hydrated, kept until it has rows to show. */
let pendingToggle = false;

/** The shell hands over its rows on every render; the menu reads them as it opens. */
export const setCommandData = (data: CommandData): void => {
  latest = data;
  if (!pendingToggle || typeof document === "undefined") return;
  pendingToggle = false;
  toggleCommandMenu();
};

export const loadCommandMenu = (): typeof menu => {
  if (latest === undefined) return undefined;
  menu ??= import("./command-menu/menu")
    .then(({ mountCommandMenu }) =>
      mountCommandMenu(() => {
        if (latest === undefined) throw new Error("Command menu opened before the shell rendered");
        return latest;
      }),
    )
    // A failed download must not be the answer for the rest of the page's
    // life: the next shortcut or click tries again.
    .catch((error: unknown): undefined => {
      menu = undefined;
      console.warn("Command menu: did not load.", error);
    });
  return menu;
};

export function toggleCommandMenu(): void {
  if (latest === undefined) {
    pendingToggle = true;
    return;
  }
  void loadCommandMenu()?.then((mounted) => mounted?.toggle());
}

const onKeyDown = (event: KeyboardEvent): void => {
  if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
  if (event.key.toLowerCase() !== "k") return;
  event.preventDefault();
  toggleCommandMenu();
};

/** The ⌘K / Ctrl+K shortcut, from the entry script on: a press may come before hydration. */
export function installCommandShortcut(): void {
  document.addEventListener("keydown", onKeyDown);
}
