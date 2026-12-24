let menu: Promise<{ toggle: () => void } | undefined> | undefined;
let mountedFrom: HTMLElement | undefined;

const loadEntries = async (source: HTMLElement) => {
  const url = source.dataset.entriesUrl;
  const holder = source.querySelector("[data-command-entries]");
  if (!url || !holder) return true;
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    holder.innerHTML = await response.text();
    return true;
  } catch (error) {
    console.warn("Command menu: events and encounters did not load.", error);
    return false;
  }
};

const mount = async (source: HTMLElement) => {
  try {
    const [{ mountCommandMenu }, loaded] = await Promise.all([
      import("./command-menu/menu"),
      loadEntries(source),
    ]);
    return mountCommandMenu(source, { entriesFailed: !loaded });
  } catch (error) {
    menu = undefined;
    console.warn("Command menu: did not load.", error);
  }
};

const load = () => {
  const source = document.querySelector<HTMLElement>("[data-command-menu]");
  if (!source) return;
  if (source !== mountedFrom) menu = undefined;
  mountedFrom = source;
  menu ??= mount(source);
  return menu;
};

const toggle = () => void load()?.then((mounted) => mounted?.toggle());

document.addEventListener("keydown", (event) => {
  if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
  if (event.key.toLowerCase() !== "k") return;
  event.preventDefault();
  toggle();
});

document.addEventListener("click", (event) => {
  if (event.target instanceof Element && event.target.closest("[data-command-menu-open]")) toggle();
});

document.addEventListener("DOMContentLoaded", () => {
  const isApple = /Mac|iPhone|iPad/.test(navigator.userAgent);
  for (const opener of document.querySelectorAll("[data-command-menu-open]")) {
    opener.addEventListener("pointerenter", load, { once: true });
    opener.addEventListener("focus", load, { once: true });
    const hint = opener.querySelector("[data-command-menu-shortcut]");
    if (hint && isApple) hint.textContent = "⌘K";
  }
});
