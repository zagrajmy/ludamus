import { closestTarget } from "./dom";
import { isNumber, isRecord, type Json, type JsonRecord } from "./json";

type BookmarkState = JsonRecord & { bookmarked: boolean; count: number };

const isBookmarkState = (data: Json): data is BookmarkState =>
  isRecord(data) && (data.bookmarked === true || data.bookmarked === false) && isNumber(data.count);

const BOOKMARKED_COLOR = ["text-coral-600", "dark:text-coral-400"];

const bookmarkUrl = (template: string, sessionId: string) =>
  template.replace(/0\/bookmark\/?$/, `${sessionId}/bookmark/`);

const bookmarkButtons = (sessionId: string) =>
  [...document.querySelectorAll<HTMLElement>("[data-bookmark-toggle]")].filter(
    (button) => button.dataset.sessionId === sessionId,
  );

const paint = (button: HTMLElement, bookmarked: boolean, count: number) => {
  const countEl = button.querySelector<HTMLElement>("[data-bookmark-count]");
  if (countEl) {
    countEl.textContent = String(count);
    countEl.classList.toggle("hidden", count === 0);
  }
  button.setAttribute("aria-pressed", String(bookmarked));
  button.classList.toggle(BOOKMARKED_COLOR[0], bookmarked);
  button.classList.toggle(BOOKMARKED_COLOR[1], bookmarked);
  button.querySelector("[data-bookmark-icon=outline]")?.classList.toggle("hidden", bookmarked);
  button.querySelector("[data-bookmark-icon=solid]")?.classList.toggle("hidden", !bookmarked);
  const card = button.closest<HTMLElement>(".session");
  if (card) card.dataset.bookmarked = String(bookmarked);
};

const paintSession = (sessionId: string, bookmarked: boolean, count: number) => {
  for (const button of bookmarkButtons(sessionId)) paint(button, bookmarked, count);
  document.dispatchEvent(new CustomEvent("session:bookmark-changed"));
};

const inFlight = new Set<string>();

const toggleBookmark = async (button: HTMLElement) => {
  const root = button.closest<HTMLElement>("[data-bookmark-url-template]");
  const { sessionId } = button.dataset;
  const template = root?.dataset.bookmarkUrlTemplate;
  const loginUrl = root?.dataset.loginUrl;
  if (!root || !sessionId || !template || !loginUrl || inFlight.has(sessionId)) return;

  const previous = button.getAttribute("aria-pressed") === "true";
  const previousCount = Number(button.querySelector("[data-bookmark-count]")?.textContent ?? 0);
  inFlight.add(sessionId);
  paintSession(sessionId, !previous, previousCount + (previous ? -1 : 1));
  try {
    const response = await fetch(bookmarkUrl(template, sessionId), {
      headers: { "X-CSRFToken": root.dataset.csrf ?? "" },
      method: "POST",
      signal: AbortSignal.timeout(8000),
    });
    if (response.status === 401) {
      paintSession(sessionId, previous, previousCount);
      const next = encodeURIComponent(globalThis.location.pathname + globalThis.location.search);
      globalThis.location.assign(`${loginUrl}?next=${next}`);
      return;
    }
    if (!response.ok) throw new Error(`Bookmark toggle failed: ${response.status}`);
    const data: Json = await response.json();
    if (!isBookmarkState(data)) {
      throw new TypeError("Bookmark toggle: unexpected response");
    }
    paintSession(sessionId, data.bookmarked, data.count);
  } catch (error) {
    paintSession(sessionId, previous, previousCount);
    console.error(error);
  } finally {
    inFlight.delete(sessionId);
  }
};

document.addEventListener("click", (event) => {
  const button = closestTarget(event, "[data-bookmark-toggle]");
  if (button) void toggleBookmark(button);
});
