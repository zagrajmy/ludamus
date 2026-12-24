const POLL_MS = 3000;
const FRESH_MS = 2500;

const announce = (count: number) => {
  const region = document.querySelector<HTMLElement>("[data-inbox-announce]");
  if (!region || count === 0) return;
  region.textContent = (count === 1 ? region.dataset.one : region.dataset.many) ?? "";
};

const itemIds = (root: ParentNode) =>
  new Set(
    Array.from(
      root.querySelectorAll<HTMLElement>("[data-inbox-item]"),
      (item) => item.dataset.inboxItem ?? "",
    ),
  );

const markFresh = (root: ParentNode, before: Set<string>) => {
  const fresh = Array.from(
    root.querySelectorAll<HTMLElement>("[data-inbox-item]"),
    (item) => item,
  ).filter((item) => !before.has(item.dataset.inboxItem ?? ""));
  for (const item of fresh) item.dataset.fresh = "";
  globalThis.setTimeout(() => {
    for (const item of fresh) delete item.dataset.fresh;
  }, FRESH_MS);
  return fresh.length;
};

const swap = (current: HTMLElement, next: HTMLElement, followsNewest: boolean) => {
  const before = itemIds(current);
  const focusedId =
    document.activeElement?.closest<HTMLElement>("[data-inbox-item]")?.dataset.inboxItem;

  let root = current;
  if (followsNewest) {
    current.replaceWith(next);
    root = next;
  } else {
    const list = current.querySelector("[data-inbox-list]");
    const nextList = next.querySelector("[data-inbox-list]");
    if (!list || !nextList) return;
    list.replaceWith(nextList);
    current.dataset.inboxNewest = next.dataset.inboxNewest;
  }

  if (focusedId) {
    root.querySelector<HTMLElement>(`[data-inbox-item="${CSS.escape(focusedId)}"]`)?.focus();
  }
  announce(markFresh(root, before));
};

let inFlight = false;

const check = async () => {
  const current = document.querySelector<HTMLElement>("[data-inbox]");
  if (!current || document.hidden || inFlight) return;
  inFlight = true;
  try {
    const response = await fetch(globalThis.location.href, {
      cache: "no-store",
      credentials: "same-origin",
    });
    if (!response.ok) return;
    const page = new DOMParser().parseFromString(await response.text(), "text/html");
    const next = page.querySelector<HTMLElement>("[data-inbox]");
    if (!next || next.dataset.inboxNewest === current.dataset.inboxNewest) return;

    if (!current.dataset.inboxNewest) {
      globalThis.location.reload();
      return;
    }

    const count = page.querySelector("[data-inbox-count]")?.textContent;
    const counter = document.querySelector("[data-inbox-count]");
    if (counter && count) counter.textContent = count;

    const followsNewest = !new URL(globalThis.location.href).searchParams.has("m");
    swap(current, next, followsNewest);
  } catch (error) {
    console.warn("Inbox refresh failed:", error);
  } finally {
    inFlight = false;
  }
};

if (document.querySelector("[data-inbox]")) {
  const live = document.querySelector<HTMLElement>("[data-inbox-live]");
  if (live) live.hidden = false;
  globalThis.setInterval(() => void check(), POLL_MS);
  document.addEventListener("visibilitychange", () => void check());
}
