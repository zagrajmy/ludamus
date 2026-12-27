let live = false;
let pending: number | null = null;

const sessionOf = (link: Element): number | null => {
  const id = Number(link.getAttribute("aria-controls")?.slice("session-".length));
  return Number.isInteger(id) && id > 0 ? id : null;
};

const onClick = (event: MouseEvent): void => {
  if (
    live ||
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey ||
    !(event.target instanceof Element)
  ) {
    return;
  }
  const link = event.target.closest("a.session-link[aria-controls^='session-']");
  if (link === null) return;
  event.preventDefault();
  pending = sessionOf(link);
};

/** From the entry script on: a card clicked before the page hydrates waits for it. */
export function noteEarlySessionClicks(): void {
  document.addEventListener("click", onClick, { capture: true });
  const root = document.documentElement;
  root.setAttribute("data-session-clicks-ready", "");
  const pressed = root.getAttribute("data-session-pressed");
  root.removeAttribute("data-session-pressed");
  const id = Number(pressed);
  if (pressed !== null && Number.isInteger(id) && id > 0) pending = id;
}

/**
 * The shell has hydrated: React answers clicks from now on. A kept click the event page does not
 * claim in this same commit opens its session the way the link does without script.
 */
export function releaseEarlySessionClicks(): void {
  live = true;
  setTimeout(() => {
    const id = pending;
    pending = null;
    if (id !== null) globalThis.location.assign(`?session=${id}`);
  });
}

/** The event page claims the session a reader clicked before it hydrated, if any. */
export function takeEarlySessionClick(): number | null {
  const id = pending;
  pending = null;
  return id;
}
